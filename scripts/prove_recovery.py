"""仅在本轮隔离的私有进程树中模拟失联。不会按进程名称终止程序。"""
import ctypes
from ctypes import wintypes
import json
from pathlib import Path
import time


def stop_writer(ui):
    roles = ui.tree.roles()
    pid, = [pid for pid, role in roles.items() if role == 'cli']
    assert pid in ui.tree.sample() and ui.tree.seen[pid] == (ui.proc.pid, 'omp.exe')
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.restype = wintypes.HANDLE
    handle = wintypes.HANDLE(kernel.OpenProcess(0x1001, False, pid))
    if not handle.value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        image = ctypes.create_unicode_buffer(32768)
        length = wintypes.DWORD(len(image))
        if not kernel.QueryFullProcessImageNameW(handle, 0, image, ctypes.byref(length)):
            raise ctypes.WinError(ctypes.get_last_error())
        if Path(image.value).resolve() != (Path(ui.proc.args[0]).parent / 'omp/omp.exe').resolve():
            raise RuntimeError('写进程未从本次测试包启动')
        if ui.proc.poll() is not None or pid not in ui.tree.sample() or ui.tree.seen[pid] != (ui.proc.pid, 'omp.exe'):
            raise RuntimeError('测试宿主已退出，拒绝操作')
        if not kernel.TerminateProcess(handle, 1):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        kernel.CloseHandle(handle)
    return pid


def connect(ui):
    ui.wait(lambda s: 'setup-open' in s['controls'])
    ui.action('click', key='setup-open')
    ui.action('click', key='setup-local')
    ui.action('click', key='setup-key')
    assert ui.action('fixture-key')['setup']['canConnect']
    ui.action('click', key='setup-connect')


def recover(opened, output, profile, server):
    profile.mkdir()
    unrelated = profile / 'keep.txt'
    unrelated.write_bytes(b'unrelated')
    with opened('untrusted', '', server.server_port) as ui:
        connect(ui)
        state = ui.wait(lambda s: '请检查' in s['notice'])
        assert state['readonly'] and not state['setup'] and not server.calls
        ui.action('shot', name='denied')
    assert list(profile.iterdir()) == [unrelated] and unrelated.read_bytes() == b'unrelated'
    print('非本应用目录未接管，保留原文件，错误可见', flush=True)

    # 用全新目录作为实际资料根，保留上面被拒绝的完整目录。
    profile.rename(output / 'kept')
    work = profile / 'workspace'
    work.mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (work / 'AGENTS.md').write_text('FIXTURE-CONTEXT-MUST-NOT-LEAK', encoding='utf8')
    server.offline_at = 1
    server.stream_at = 3
    with opened('recover', '', server.server_port) as ui:
        connect(ui)
        state = ui.wait(lambda s: s['editable'] and s['focus'] == 'editor')
        root = state['root']
        assert root and not server.calls
        preserved = '保留未发送草稿'
        ui.action('text', text=preserved)
        before = ui.wait(lambda s: not s['editing'] and s['draft'] == preserved)
        ui.action('lose-view')
        restored = ui.wait(lambda s: s['editable'] and s['frame'] and s['frame'] > before['frame'], timeout=20)
        assert restored['draft'] == preserved and restored['root'] == root and not server.calls
        print('挂载树丢失后原生重建，草稿保留，0 请求', before['frame'], restored['frame'], flush=True)
        ui.action('click', key='editor')
        ui.action('key', key='a', logo=True)
        assert ui.action('key', key='Backspace')['draft'] == ''
        ui.ask('测试模型连接中断')
        state = ui.wait(lambda s: (s['requestFailed'] or 'error-banner' in s['controls'])
                        and not s['stop'] and not s['awaiting'], timeout=25)
        assert len(server.calls) == 1 and state['root'] == root
        if state['overview']:
            ui.action('click', key='overview')
        ui.action('shot', name='offline')
        if 'error-dismiss' in state['controls']:
            ui.action('click', key='error-dismiss')
        print('模型失联，未自动重发', flush=True)
        ui.action('click', key='editor')
        ui.ask('手动再试一次')
        state = ui.wait(lambda s: not s['stop'] and '收到，可以继续。' in s['texts'])
        assert len(server.calls) == 2 and state['root'] == root
        ui.ask('写进程异常退出期间的输入')
        ui.wait(lambda s: s['stop'] and any('正在生成' in text for text in s['texts']))
        interrupted = stop_writer(ui)
        state = ui.wait(lambda s: s['readonly'] and '断开' in s['notice'], timeout=10)
        assert state['root'] == root and len(server.calls) == 3
        ui.action('shot', name='disconnected')
        deadline = time.monotonic() + 90
        while not (state['editable'] and state['root'] == root):
            if time.monotonic() > deadline:
                raise RuntimeError('未能重新连接原根')
            time.sleep(.2)
            state = ui.action('inspect')
        assert len(server.calls) == 3
        assert interrupted not in ui.tree.sample()
        roles = ui.tree.roles()
        assert list(roles.values()).count('cli') == 1
        ui.action('shot', name='restored')
        print('异常退出后已核对原根，只有一个写进程，模型请求保持三次', flush=True)
        ui.action('click', key='editor')
        ui.action('key', key='a', logo=True)
        assert ui.action('key', key='Backspace')['draft'] == ''
        ui.ask('恢复后继续')
        ui.wait(lambda s: s['editable'] and not s['stop'] and not s['requestFailed']
                and s['texts'].count('收到，可以继续。') == 2)
        assert len(server.calls) == 4
        server.echo_errors = {5: 'http', 6: 'sse'}
        for number, kind in server.echo_errors.items():
            ui.action('click', key='editor')
            question = '拒绝回显 ' + kind
            ui.ask(question)
            # OMP 在当前用户消息下挂错误行，只有另一个独立面板才含关闭按钮。
            state = ui.wait(lambda s: s['editable'] and not s['stop'] and not s['awaiting']
                            and s['users'][-1:] == [question] and s['requestFailed'], timeout=25)
            assert len(server.calls) == number and state['root'] == root
            ui.action('shot', name=kind + '-refused')
            if 'error-dismiss' in state['controls']:
                ui.action('click', key='error-dismiss')
                ui.wait(lambda s: 'error-banner' not in s['controls'])
    for file in output.rglob('*'):
        if file.is_file():
            data = file.read_bytes()
            for marker in ('loopback-only-startup-fixture', 'fixture-echo'):
                assert marker.encode() not in data and marker.encode('utf-16le') not in data, file.name
    print('401 与流内错误各一次，检索输出及持久化目录无密钥或错误回显', flush=True)
    for command in ('/exit', '/quit', '/q'):
        with opened('command-' + command[1:], 'fixture', server.server_port) as ui:
            state = ui.wait(lambda s: s['editable'] and s['focus'] == 'editor')
            assert state['root'] == root
            ui.ask(command + ' ')
            assert ui.proc.wait(timeout=20) == 0 and len(server.calls) == 6
        print(command, '含尾空格，原根重开与只退出，无请求和遗留进程', flush=True)
    log, = (profile / 'sessions').glob('*.jsonl')
    rows = [json.loads(line) for line in log.read_text(encoding='utf8').splitlines()]
    session, = [r for r in rows if r['type'] == 'session']
    assert session['id'] == root and Path(session['cwd']).resolve() == work.resolve()
    errors = [row['message']['errorMessage'] for row in rows if row.get('message', {}).get('stopReason') == 'error']
    assert len(errors) == 3 and '检查密钥' in errors[1] and all(text.startswith('本机模型') for text in errors)
    assert 'FIXTURE-CONTEXT-MUST-NOT-LEAK' not in json.dumps(server.calls)
    assert all(sum(question in json.dumps(r, ensure_ascii=False) for r in rows if r.get('type') == 'message') == 1
               for question in ('手动再试一次', '恢复后继续'))
    print('工作目录与原根指向隔离资料，未加载工作区指令，恢复后可继续', flush=True)
    return dict(root=root, interrupted=interrupted, requests=len(server.calls), working_directory='profile/workspace')
