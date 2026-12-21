"""同一 Rust 入口连接真实 OMP 和 Rune。默认离屏，仅明确授权后使用 --foreground。"""
import argparse
from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'experiments/native-selection'))
from observe import Tree


def read(path):
    return json.loads(path.read_bytes())


class Desktop:
    def __init__(self, package, folder, profile, key, port, *, models=None, approve=False):
        self.folder = folder
        folder.mkdir()
        self.n = 0
        env = dict(os.environ, OMP_HEADLESS=str(folder), OMP_BOT_API_KEY=key, OMP_BOT_HOME=str(profile),
                   OMP_BOT_PORT=str(port), OMP_BOT_MODEL='cn:deepseek-v4-flash' if port == 7863 else 'fake-model')
        env.update(USERPROFILE=str(folder), LOCALAPPDATA=str(folder / 'local'),
                   APPDATA=str(folder / 'roaming'), TEMP=str(folder), TMP=str(folder))
        for name in ('OMP_BOT_MODELS', 'OMP_BOT_APPROVAL'):
            env.pop(name, None)
        if models is not None:
            env['OMP_BOT_MODELS'] = json.dumps(models)
        if approve:
            env['OMP_BOT_APPROVAL'] = 'write'
        self.proc = subprocess.Popen([package / 'omp-bot.exe'], cwd=package, env=env,
                                     creationflags=subprocess.CREATE_NO_WINDOW)
        self.tree = Tree(self.proc.pid)
        self.tree.sample()

    def action(self, kind, **kwargs):
        self.n += 1
        src = self.folder / 'tmp.json'
        src.write_bytes(json.dumps(dict(type=kind, **kwargs), ensure_ascii=False).encode())
        src.rename(self.folder / f'test-{self.n}.json')
        out = self.folder / f'result-{self.n}.json'
        end = time.monotonic() + 25
        while True:
            try:
                return read(out)
            except (FileNotFoundError, PermissionError):
                # NTFS 的重命名可能先于写句柄关闭可见。只重读结果，操作不重送。
                pass
            if self.proc.poll() is not None or time.monotonic() > end:
                raise RuntimeError(f'窗口未返回 {kind}，退出码 {self.proc.poll()}')
            time.sleep(.025)

    def wait(self, expected, timeout=90):
        end = time.monotonic() + timeout
        while True:
            state = self.action('inspect')
            if expected(state):
                self.tree.sample()
                return state
            if time.monotonic() > end or '断开' in state['notice']:
                raise RuntimeError(f'窗口状态不符 {self.folder.name} {state["notice"]} '
                                   f'已连接={state["attached"]} 回复数={state["answers"]}')
            time.sleep(.24)

    def ask(self, question, button=False):
        assert self.action('text', text=question)['draft'] == question
        self.action('click', key='send') if button else self.action('enter')

    def close(self):
        if self.proc.poll() is None:
            self.action('quit')
        assert self.proc.wait(timeout=25) == 0
        result = self.tree.finish(self.folder / 'processes.json', {})
        assert not result['remaining'] and not result['visible'], result


class Model(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if hasattr(self.server, 'check_auth'):
            self.server.check_auth(self.headers.get('Authorization', ''), req['model'])
        self.server.calls.append(req['messages'])
        n = len(self.server.calls)
        if n == getattr(self.server, 'offline_at', None):
            self.close_connection = True
            return
        if n in getattr(self.server, 'echo_errors', {}):
            # 只回显隔离包的合成凭据，断言失败时也不打印输入。
            assert self.headers.get('Authorization') == 'Bearer loopback-only-startup-fixture'
            error = {'error': {'message': 'fixture-echo ' + self.headers['Authorization'],
                               'type': 'invalid_request_error', 'code': 'invalid_api_key'}}
            stream = self.server.echo_errors[n] == 'sse'
            data = json.dumps(error).encode()
            if stream:
                data = b'data: ' + data + b'\n\ndata: [DONE]\n\n'
            self.send_response(200 if stream else 401)
            self.send_header('Content-Type', 'text/event-stream' if stream else 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        body = {'model': 'fake-model', 'id': f'c{n}', 'created': int(time.time()), 'object': 'chat.completion.chunk'}

        def chunk(delta, finish=None):
            part = dict(body, choices=[dict(index=0, delta=delta, finish_reason=finish)])
            self.wfile.write(('data: ' + json.dumps(part) + '\n\n').encode())
            self.wfile.flush()

        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            stream = n == getattr(self.server, 'stream_at', 1) and not getattr(self.server, 'short_reply', False)
            if handler := getattr(self.server, 'respond', None):
                handler(n, chunk)
            elif stream:
                chunk(dict(role='assistant', content='正在生成'))
                for _ in range(35):
                    time.sleep(.4)
                    chunk(dict(content='。'))
            else:
                chunk(dict(role='assistant', content='收到'))
                chunk(dict(content='，可以继续。'))
            chunk({}, 'stop')
            self.wfile.write(b'data: [DONE]\n\n')
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


@contextmanager
def fixture():
    with ThreadingHTTPServer(('127.0.0.1', 0), Model) as server:
        server.calls = []
        worker = threading.Thread(target=server.serve_forever, args=(.05,))
        worker.start()
        try:
            yield server
        finally:
            server.shutdown()
            worker.join()


def journal(profile):
    path, = (profile / 'sessions').glob('*.jsonl')
    entries = [json.loads(row) for row in path.read_text(encoding='utf8').splitlines()]
    root, = [e['id'] for e in entries if e['type'] == 'session']
    return root, [e['message'] for e in entries if e['type'] == 'message']


def native_controls(package, output):
    '''从 Rune 按下真实控件。只使用 OMP 的隔离目录、固定回环和合成附件。'''
    import base64
    sys.path.insert(0, str(Path(__file__).resolve().parent / 'm0'))
    os.environ['M0_ROOT'] = str(package / 'omp')
    from harness import Lab
    from approval import reply
    from queue_reload import PNG

    profile = output / 'selection'
    workspace = profile / 'workspace'
    workspace.mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (workspace / 'document.txt').write_text('附件内容 DOC-728', encoding='utf8')
    (workspace / 'photo.png').write_bytes(base64.b64decode(PNG))
    (workspace / 'secret.txt').write_text('NOT-TO-SEND', encoding='utf8')
    models = ['fake-model', {'id': 'fake-2', 'input': ['text', 'image']}]
    with Lab() as model:
        ui = Desktop(package, output / 'select', profile, 'fixture', model.server.server_port, models=models)
        try:
            def hit(name):
                return ui.action('click', key=name)

            def visible(name):
                return ui.wait(lambda state: name in state['controls'], timeout=10)

            initial = ui.wait(lambda s: s['editable'])
            assert initial['files'] == ['document.txt']
            ui.action('shot', name='welcome')
            assert ui.action('text', text='/ne')['draft'] == '/ne'
            visible('completion-0')
            ui.action('shot', name='suggest')
            hit('completion-0')
            selected = ui.wait(lambda s: s['draft'].strip() == '/new' and not s['awaiting'], timeout=10)
            assert not model.requests and selected['root'] == initial['root'] and selected['focus'] == 'editor'
            assert ui.action('key', key='a', ctrl=True)['range'] == [0, 0]
            ui.action('key', key='a', logo=True)
            ui.ask('只发送这条消息')
            ui.wait(lambda s: not s['stop'] and 'pong' in s['texts'], timeout=18)
            assert len(model.requests) == 1 and '/new' not in str(model.requests[0]['messages'][-1])
            print('原生补全仅插入，覆盖草稿后只发送确认过的正文', flush=True)
            hit('overview')
            assert 'side-overview' in ui.action('inspect', measure=['side-overview'])['geometry']
            assert ui.action('escape')['focus'] == 'editor'
            restored = ui.action('shot', name='closed-overview', measure=['side-overview'])
            assert 'side-overview' not in restored['geometry'] and restored['root'] == initial['root']
            hit('modelTrigger')
            visible('picker-choice')
            hit('picker-choice')
            choices = visible('picker-item-1')
            assert choices['picker'] and len(choices['models']) == 2
            ui.action('shot', name='models')
            hit('picker-item-' + str(choices['models'].index('localtest/fake-2')))
            ready = ui.wait(lambda s: s['model'] == 'fake-2' and not s['picker'] and s['editable'], timeout=12)
            assert sorted(ready['files']) == ['document.txt', 'photo.png']
            assert len(model.requests) == 1
            ui.action('text', text='@"secret.txt"')
            hit('send')
            refused = ui.wait(lambda s: '未发送' in s['notice'] and not s['awaiting'])
            assert refused['draft'] == '@"secret.txt"' and len(model.requests) == 1
            ui.action('key', key='a', logo=True)
            ui.action('text', text='读附件 ')
            hit('attachBtn')
            visible('picker-files')
            hit('picker-files')
            visible('picker-item-0')
            ui.action('shot', name='picker')
            hit('picker-item-0')
            selected = ui.wait(lambda s: s['attachments'], timeout=8)
            assert selected['attachments'] == ['document.txt'] and selected['draft'] == '读附件 #1'
            ui.action('text', text=' 并对照 @pho')
            visible('completion-0')
            hit('completion-0')
            state = ui.wait(lambda s: len(s['attachments']) == 2, timeout=8)
            assert state['draft'] == '读附件 #1 并对照 #2'
            assert state['attachments'] == ['document.txt', 'photo.png']
            ui.action('text', text=' 核对。')
            ui.action('shot', name='files')
            visible('view-attachment-1')
            hit('view-attachment-1')
            visible('close-image-preview')
            ui.action('shot', name='preview')
            state = ui.action('escape')
            assert state['focus'] == 'view-attachment-1'
            (workspace / 'document.txt').write_text('附件内容 DOC-728 核验后', encoding='utf8')
            hit('send')
            denied = ui.wait(lambda s: '未通过核验' in s['notice'] and not s['awaiting'])
            assert denied['attachments'] == ['document.txt', 'photo.png']
            assert denied['draft'] == '读附件 #1 并对照 #2 核对。' and len(model.requests) == 1
            visible('view-attachment-0')
            hit('view-attachment-0')
            ui.wait(lambda s: 'view-attachment-0' not in s['controls'])
            hit('send')
            state = ui.wait(lambda s: s['answers'] == 2 and not s['stop'] and not s['awaiting'], timeout=18)
            assert not state['attachments'] and not state['draft']
            assert len(model.requests) == 2 and model.requests[-1]['model'] == 'fake-2'
            content = str(model.requests[-1]['messages'])
            assert 'DOC-728 核验后' in content and 'image_url' in content and 'NOT-TO-SEND' not in content
            print('模型切换和工作区显式图文附件均由 OMP 回环请求确认', flush=True)
            origin = state['root']
            assert ui.action('text', text='保留本会话草稿')['draft'] == '保留本会话草稿'
            hit('new-chat')
            new = ui.wait(lambda s: s['root'] != origin and s['editable'] and origin in s['sessions'], timeout=18)
            assert not new['draft'] and not new['texts']
            hit('session-' + origin)
            restored = ui.wait(lambda s: s['root'] == origin and s['editable'] and s['answers'] == 2, timeout=18)
            assert restored['draft'] == '保留本会话草稿' and len(model.requests) == 2
            ui.action('shot', name='returned')
            print('新建后恢复原会话，原稿和两轮回复完好，未触发追加请求', flush=True)
            for button, name in [('memoryTrigger', 'resources'), ('usageTrigger', 'quota')]:
                hit(button)
                active = ui.action('shot', name=name)
                assert active['focus'] == 'status-close' and active['root'] == origin
                if name == 'resources':
                    hit('memory-sort')
                    rows = ui.action('inspect', measure=['memory-client', 'memory-host'])['geometry']
                    assert rows['memory-client'][1] != rows['memory-host'][1]
                    ui.action('shot', name='ascending')
                else:
                    hit('usage-details')
                    hit('usage-refresh')
                    updated = visible('usage-updated')
                    assert updated['root'] == origin and updated['draft'] == '保留本会话草稿'
                    assert updated['range'] == active['range'] and not updated['awaiting']
                    ui.action('shot', name='usage-details')
                restored = ui.action('escape')
                assert restored['focus'] == button and restored['draft'] == '保留本会话草稿'
                assert restored['root'] == origin and len(model.requests) == 2
            print('资源排序、使用量与 Esc 恢复原按钮及草稿，无额外请求', flush=True)
            ui.action('hover', key='session-' + origin)
            hit('session-more-' + origin)
            menu = ui.action('shot', name='session-menu')
            assert menu['focus'] == 'sidebar-copy' and menu['root'] == origin
            ui.action('escape')
            hit('editor')
            ui.action('key', key='Home')
            edited = ui.action('key', key='d', ctrl=True)
            assert edited['draft'] == '留本会话草稿' and edited['root'] == origin
            ui.action('key', key='a', logo=True)
            assert not ui.action('key', key='Backspace')['draft']
            ui.action('key', key='d', ctrl=True)
            assert ui.proc.wait(timeout=20) == 0 and len(model.requests) == 2
            print('会话菜单取消不切换，Ctrl+D 非空前删、空稿原生退出，无额外请求', flush=True)
        finally:
            ui.close()
    with Lab(reply) as model:
        home = output / 'approval-profile'
        ui = Desktop(package, output / 'approval', home, 'fixture', model.server.server_port, approve=True)
        try:
            ui.wait(lambda s: s['editable'])
            for index, (name, action) in enumerate([('first.txt', 'deny'), ('second.txt', 'approve')]):
                path = home / 'workspace' / name
                ui.ask('写入 ' + name)
                state = ui.wait(lambda s: s['approval'] and action in s['controls'], timeout=15)
                assert not path.exists() and len(model.requests) == 1 + index*2
                time.sleep(.55)
                ui.action('click', key=action)
                ui.action('shot', name=action)
                assert not path.exists()
                ui.action('click', key='submit')
                ui.wait(lambda s: not s['approval'] and not s['stop'] and len(model.requests) == (index+1)*2, timeout=20)
                assert path.exists() == (action == 'approve')
                if action == 'approve':
                    assert path.read_text(encoding='utf8').strip() == 'M0'
            assert not (home / 'workspace' / 'first.txt').exists()
            print('两次独立审批实测，拒绝零写入，允许只写入 second.txt', flush=True)
        finally:
            ui.close()
    return dict(model='fake-2', attachments=2, new_and_resume=True, refused_writes=0, approved_writes=1)


def foreground_input(package, output, *, source=None, harness=None):
    """使用交付窗口（或同提交的 native,test-harness 窗口）和独立回环宿主。系统按键前逐次校验 HWND、前台和修饰键。"""
    root = Path(__file__).resolve().parents[1]
    native = root / 'experiments/native-selection'
    for extra in (native / 'rune', native, root / 'scripts/m0'):
        if str(extra) not in sys.path:
            sys.path.insert(0, str(extra))
    from desktop.native_package import configure
    configure()
    os.environ.update(M0_ROOT=str(package / 'omp'), M0_TYPES_ROOT=str(package / 'omp'))
    if source is not None:
        os.environ['OMP_DAEMON_SOURCE'] = str(source.resolve())
    from workflow_idle import daemon_source
    daemon_source()
    from live_native import Dual, ime
    from native_input import display
    from native_window import Desktop as Window
    from owner_window import switching
    mode = display()
    subprocess.run(['cargo', 'build', '--locked', '--offline', '--release'], cwd=native, check=True)
    host = Path(os.environ['CARGO_TARGET_DIR']) / 'release/host.exe'
    if harness is not None:
        hdir = harness.resolve()
        hmanifest = read(hdir / 'harness.json')
        pmanifest = read(package / 'desktop.json')
        if hmanifest.get('harness') is not True or hmanifest.get('omp_fork') != pmanifest.get('omp_fork'):
            raise ValueError('harness 窗口与生产包 OMP 提交不一致或缺少 harness.json')
        for name, expected in hmanifest['files'].items():
            with (hdir / name).open('rb') as f:
                assert hashlib.file_digest(f, 'sha256').hexdigest() == expected, name
        exe = hdir / 'harness-bin/rune-window-harness.exe'
    else:
        exe = package / 'rune-bin/rune-window.exe'
    text = ime(host, exe, output)
    print('系统候选窗、表情选区、撤销和多行单次发送通过', flush=True)
    with Window(exe, output / 'dual', second=True, env={'OMP_FOCUS': '1'}) as window:
        window.ready()
        result = switching(host, output / 'switching', Dual(window))
    assert display() == mode
    print('双窗移交、失权只读和过期输入拦截通过', flush=True)
    return dict(display=mode, ime=text, dual=result, harness=harness is not None, window_exe=exe.name)


def verify(package, output, live, *, foreground=False, startup=False, recovery=False, source=None, harness=None):
    manifest = read(package / 'desktop.json')
    headless = not foreground
    if not __debug__ or manifest['headless'] is not headless or output.drive.lower() != 'd:':
        raise ValueError('需要启用断言和 D 盘新目录。仅 --foreground 使用原生包，其他检查使用离屏包')
    for name, expected in manifest['files'].items():
        with (package / name).open('rb') as f:
            assert hashlib.file_digest(f, 'sha256').hexdigest() == expected, name
    output.mkdir(parents=True)
    profile = output / 'profile'
    log = dict(fork=manifest['omp_fork'], files=manifest['files'], live=live)

    @contextmanager
    def opened(name, key, port, home=profile):
        ui = Desktop(package, output / name, home, key, port)
        try:
            yield ui
        finally:
            ui.close()

    if recovery:
        from prove_recovery import recover
        with fixture() as server:
            log['recovery'] = recover(opened, output, profile, server)
    elif startup:
        from prove_startup import first_run, update_preferences
        with fixture() as server:
            log['startup'] = first_run(opened, output, profile, server)
        with fixture() as server:
            log['updates'] = update_preferences(opened, output / 'preferences', server)
    elif foreground:
        log['foreground'] = foreground_input(package, output, source=source, harness=harness)
    elif live:
        key = os.environ['OMP_BOT_API_KEY']
        a, b = 100 + secrets.randbelow(800), 10 + secrets.randbelow(80)
        answer = a + b
        questions = [(f'请算出 {a} 加 {b} 的结果，只回答数字。', answer),
                     ('把刚才的结果再加 7，只回答数字。', answer + 7),
                     ('把上一个结果乘以 2，只回答数字。', (answer + 7) * 2)]
        for session, turns in [('chat', (0, 1)), ('resume', (2,))]:
            with opened(session, key, 7863) as ui:
                state = ui.wait(lambda s: s['editable'] and s['answers'] == turns[0])
                if session == 'resume':
                    assert state['root'] == log['root']
                log['root'] = state['root']
                for n in turns:
                    q, expected = questions[n]
                    ui.ask(q, button=n == 1)
                    state = ui.wait(lambda s: s['answers'] == n+1 and s['editable'] and not s['stop'])
                    assert state['texts'][-1].strip() == str(expected), n
                    print('真实问答通过', n+1, q, expected, flush=True)
                ui.action('shot', name=session)
                if session == 'resume':
                    ui.action('click', key='overview')
                    ui.action('shot', name='conversation')
            root, rows = journal(profile)
            assert root == log['root']
            assert [r['role'] for r in rows] == ['user', 'assistant'] * (turns[-1]+1)
            for i, r in enumerate(rows[1::2]):
                assert r['model'] == 'cn:deepseek-v4-flash'
                text = ''.join(part.get('text', '') for part in r['content'] if part['type']=='text')
                assert text.strip() == str(questions[i][1])
        log['questions'] = questions
    else:
        with fixture() as server:
            with opened('empty', '', server.server_port) as ui:
                state = ui.wait(lambda s: 'OMP_BOT_API_KEY' in s['notice'])
                assert state['readonly'] and not state['editable']
                ui.action('shot', name='empty')
            assert not profile.exists() and not server.calls
            print('无配置可退出，未发请求', flush=True)
            with opened('control', 'fixture', server.server_port) as ui:
                state = ui.wait(lambda s: s['editable'])
                with opened('duplicate', 'fixture', server.server_port) as other:
                    assert other.wait(lambda s: '已打开' in s['notice'])['readonly']
                assert not server.calls
                assert ui.action('preedit', text='qing')['composing']
                assert not ui.action('enter')['awaiting']
                cancelled = ui.action('preedit', text='')
                assert not cancelled['composing'] and cancelled['draft'] == '' and not server.calls
                assert ui.action('preedit', text='qing')['composing']
                assert ui.action('commit', text='请')['draft'] == '请'
                ui.action('text', text='分段')
                ui.action('newline')
                assert ui.action('text', text='回复')['draft'] == '请分段\n回复'
                assert not server.calls
                ui.action('enter')
                ui.wait(lambda s: s['stop'] and s['editable'] and any('正在生成' in t for t in s['texts']))
                ui.action('shot', name='stream')
                assert ui.action('text', text='继续')['draft'] == '继续'
                ui.action('click', key='send')
                state = ui.wait(lambda s: not s['stop'] and s['editable'], timeout=10)
                assert state['draft'] == '继续' and len(server.calls) == 1 and state['focus'] == 'editor'
                ui.action('enter')
                state = ui.wait(lambda s: not s['stop'] and '收到，可以继续。' in s['texts'])
                ui.action('shot', name='after-stop')
            root, rows = journal(profile)
            assert len(server.calls) == 2 and [r['role'] for r in rows].count('user') == 2
            assert any(r.get('stopReason') == 'aborted' for r in rows)
            log.update(root=root, requests=len(server.calls), stop=[r.get('stopReason') for r in rows])
            print('重复启动、合成取消、换行、流式、停止保稿及再发通过', flush=True)
        log['controls'] = native_controls(package, output)
    (output / 'result.json').write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--source', type=Path, help='OMP 源码目录，仅 --foreground 使用预编译包时用于定位 daemon/client.ts')
    parser.add_argument('--harness', type=Path, help='同提交的 native,test-harness 目录（含 harness.json），用于 --foreground 而不污染生产 native 包')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--live', action='store_true', help='对本机 7863 模型发起三次合成算术请求')
    mode.add_argument('--startup', action='store_true', help='空配置引导、取消、进程内凭据与首轮对话')
    mode.add_argument('--recovery', action='store_true', help='资料归属、模型失联、写进程异常退出及重连')
    mode.add_argument('--foreground', action='store_true', help='仅限明确授权。原生包测试中文输入法和双窗焦点')
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve(), args.live, foreground=args.foreground,
           startup=args.startup, recovery=args.recovery, source=args.source, harness=args.harness)
