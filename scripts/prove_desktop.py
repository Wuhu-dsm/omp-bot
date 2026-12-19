"""同一 Rust 入口连接真实 OMP 和 Rune 离屏构建。测试只使用独立资料目录与合成问题。"""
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
    def __init__(self, package, folder, profile, key, port):
        self.folder = folder
        folder.mkdir()
        self.n = 0
        env = dict(os.environ, OMP_HEADLESS=str(folder), OMP_BOT_API_KEY=key, OMP_BOT_HOME=str(profile),
                   OMP_BOT_PORT=str(port), OMP_BOT_MODEL='cn:deepseek-v4-flash' if port == 7863 else 'fake-model')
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
        self.server.calls.append(req['messages'])
        n = len(self.server.calls)
        body = {'model': 'fake-model', 'id': f'c{n}', 'created': int(time.time()), 'object': 'chat.completion.chunk'}

        def chunk(delta, finish=None):
            part = dict(body, choices=[dict(index=0, delta=delta, finish_reason=finish)])
            self.wfile.write(('data: ' + json.dumps(part) + '\n\n').encode())
            self.wfile.flush()

        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            chunk(dict(role='assistant', content='正在生成' if n == 1 else '收到'))
            if n == 1:
                for _ in range(35):
                    time.sleep(.4)
                    chunk(dict(content='。'))
            else:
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


def verify(package, output, live):
    manifest = read(package / 'desktop.json')
    if not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:':
        raise ValueError('仅使用离屏包、启用断言和 D 盘新目录')
    for name, expected in manifest['files'].items():
        with (package / name).open('rb') as f:
            assert hashlib.file_digest(f, 'sha256').hexdigest() == expected, name
    output.mkdir(parents=True)
    profile = output / 'profile'
    log = dict(fork=manifest['omp_fork'], files=manifest['files'], live=live)

    @contextmanager
    def opened(name, key, port):
        ui = Desktop(package, output / name, profile, key, port)
        try:
            yield ui
        finally:
            ui.close()

    if live:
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
    (output / 'result.json').write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--live', action='store_true', help='对本机 7863 模型发起三次合成算术请求')
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve(), args.live)
