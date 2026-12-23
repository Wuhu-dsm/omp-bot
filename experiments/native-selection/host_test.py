"""对同一个 Rust 启动入口分别验证空配置首启和空闲断连。只接本机回环模型。"""
import ctypes as c
import json
import msvcrt
import os
import shutil
import subprocess
import time

from agents import has_input
from harness import Host, Lab, PACKAGED, ROOT, SRC
from observe import Tree, family_members, kernel
from session import cancel_login, open_providers, skip_setup

TEXT = '原生中文输入🎯'


def test_tree_identity():
    """同名同父的 PID 再用不接管新子树；父进程退出后仍跟踪原守护进程。"""
    snapshot = {10: (0, 'app'), 11: (10, 'prior'), 12: (11, 'other'),
                13: (10, 'bun'), 14: (13, 'daemon'), 15: (10, 'unknown'), 18: (10, 'after snapshot')}
    births = {10: 100, 11: 82, 12: 86, 13: 102, 14: 103, 18: 106}
    starts = {10: 100}
    family = family_members(snapshot, {10}, starts, births.get, 105)
    assert family == {10, 13, 14}
    del snapshot[18]
    births.update({13: 110, 16: 119})
    snapshot[16] = (13, 'late')
    family = family_members(snapshot, family, starts, births.get, 120)
    assert family == {10, 14}
    births.update({10: 140, 17: 145})
    snapshot[17] = (10, 'other')
    assert family_members(snapshot, family, starts, births.get, 150) == {14}


def request_kind(request):
    """只接受精确用户输入和锁定版 OMP 对应的辅助提示词，未知请求保留为失败。"""
    if has_input(request, TEXT):
        return 'message'
    messages = request['messages']
    content = messages[-1]['content']
    if isinstance(content, list):
        content = content[0]['text']
    if content.startswith('<title-request>'):
        return 'title'
    if content.startswith('<composer-prediction>'):
        return 'prediction'
    if str(messages[0]['content']).startswith('You are a title function for a coding agent.'):
        return 'title-fallback'
    return 'unknown'


class WindowsHost(Host):
    """沿用 M0 的 TSP 解码、输入和逐帧确认，只更换启动与 Windows 管道等待。"""

    def __init__(self, lab, exe, directory, case, *, extra_flags=(), timeout=None, driver=None):
        self.init_views(lab)
        self.case = case
        self.directory = directory
        self.trace = directory / 'channels.jsonl'
        self.roles = {}
        self.sent = 0
        self.received = bytearray()
        self.started = time.monotonic()
        env = {k: os.environ[k] for k in ('PATH', 'SystemRoot', 'COMSPEC', 'PATHEXT')}
        env.update(HOME=lab.home, USERPROFILE=lab.home, APPDATA=lab.home / 'roaming',
                   LOCALAPPDATA=lab.home / 'local', TEMP=lab.temp, TMP=lab.temp, TMPDIR=lab.temp,
                   XDG_CACHE_HOME=lab.temp, BUN_INSTALL_CACHE_DIR=lab.temp / 'bun',
                   PI_CODING_AGENT_DIR=lab.agent, OMP_DAEMON_DIR=getattr(lab, 'daemon', lab.root / 'daemon'),
                   WIN_PROOF_TRACE=self.trace, TERM='xterm-256color', TERM_PROGRAM='omp-m0')
        flags = ['--offline', '--session-dir', lab.sessions]
        if os.environ.get('OMP_CONTROL_LEGACY_ENV') == '1':
            env['OMP_CONTROL_LEGACY_ENV'] = '1'
        if timeout is not None:
            env['WIN_PROOF_TIMEOUT_SECS'] = str(timeout)
        if case in ('switch', 'ownership'):
            env['OMP_SKIP_SETUP'] = '1'
            flags.extend(['--model', getattr(lab, 'model', 'fake/fake-model')])
            if hasattr(lab, 'model'):
                # 原生真实模型复验沿用 M0 的环境变量入口。其他宿主不继承凭据。
                env['M0_LOCAL_KEY'] = os.environ['M0_LOCAL_KEY']
        else:
            config = lab.agent / 'models.yml'
            self.model = config.read_bytes()
            config.unlink()
        flags.extend(extra_flags)
        if driver:
            env.update(driver.env())
        if PACKAGED:
            entry = [ROOT / 'omp.exe']
            env.update(PI_NATIVES_DIR=ROOT, BUN_RUNTIME_TRANSPILER_CACHE_PATH='0')
        else:
            entry = [shutil.which('bun'), SRC / 'cli.ts']
        try:
            with (lab.root / 'stderr').open('wb') as err:
                self.proc = subprocess.Popen([exe, *entry, *flags],
                                             cwd=lab.cwd, env={k: str(v) for k, v in env.items()},
                                             stdin=-1, stdout=-1, stderr=err,
                                             creationflags=subprocess.CREATE_NO_WINDOW,
                                             **(driver.popen() if driver else {}))
        finally:
            if driver:
                driver.after_spawn()
        self.tree = Tree(self.proc.pid)
        self.handle = c.c_void_p(msvcrt.get_osfhandle(self.proc.stdout.fileno()))

    def read_chunk(self, timeout):
        # Windows select 只接受套接字。保留本轮全部字节，覆盖分块和退出尾帧。
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if time.monotonic() - self.tree.last >= 0.06:
                self.tree.sample()
            available = c.c_ulong()
            if not kernel.PeekNamedPipe(self.handle, None, 0, None, c.byref(available), None):
                if c.get_last_error() == 109:  # ERROR_BROKEN_PIPE
                    return b''
                raise c.WinError(c.get_last_error())
            if available.value:
                data = os.read(self.proc.stdout.fileno(), 65536)
                self.received.extend(data)
                return data
            time.sleep(0.005)
        return b''

    def raw(self, data):
        super().raw(data)
        self.sent += len(data)

    def events(self):
        if not self.trace.exists():
            return []
        # Rust 每条记录以换行结束，只观察已写完整的行。
        rows = self.trace.read_bytes().split(b'\n')[:-1]
        return [json.loads(line) for line in rows]

    def connect(self):
        # 空配置下模型发现可能慢于普通会话，放宽首次握手等待，保持操作时限不变。
        self.wait(lambda: self.frames, timeout=45)
        self.first_frame_ms = round((time.monotonic() - self.started) * 1000)
        if self.case in ('setup', 'chat'):
            open_providers(self)
            if self.case == 'setup':
                skip_setup(self)
            else:
                # 原生模型页挂载时会重新读取配置。此时才提供回环模型，不重启宿主。
                (self.lab.agent / 'models.yml').write_bytes(self.model)
                self.raw(b'\x1b')
                self.wait(lambda: 'fake/fake-model' in str(self.nodes), timeout=35)
                self.raw(b'\r')
                self.wait(lambda: any('body:auto-update' in i for i in self.nodes))
                self.raw(b'\x1b')
                self.wait(lambda: self.editor() and self.sf == self.opens[0]['id'])
            cancel_login(self)
            self.at_cancel = len(self.lab.requests)
            assert self.at_cancel == 0
        self.ready()
        self.wait(lambda: any(e['event'] == 'list' for e in self.events()))
        self.roles = self.tree.roles()

    def __exit__(self, kind, error, trace):
        proc = self.proc
        try:
            if error is None and not proc.stdin.closed:
                self.send('/quit')
            if error and not proc.stdin.closed:
                proc.stdin.close()
            deadline = time.monotonic() + 16
            while proc.poll() is None and time.monotonic() < deadline:
                self.read_chunk(0.04)
            proc.wait(timeout=1)
            while self.read_chunk(0.01):
                pass
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stdout.close()
            proc.stdin.close()
            self.observed = self.tree.finish(self.directory / 'tree.json', self.roles)
            shutil.copyfile(self.lab.root / 'stderr', self.directory / 'stderr.txt')

    def check_exit(self, disconnect):
        """以计数、实际子树和系统管道表交叉核验，防止误把超时收尾算作正常退出。"""
        events = self.events()
        expected = ['spawn', 'list'] + (['disconnect'] if disconnect else []) + ['exit']
        assert [e['event'] for e in events] == expected, events
        spawn, rpc, end = events[0], events[1], events[-1]
        assert self.proc.returncode == end['code'] == 0 and not end['forced'], end
        assert self.roles.get(spawn['pid']) == 'cli' and list(self.roles.values()).count('cli') == 1, self.roles
        assert self.tree.seen[spawn['pid']][0] == self.proc.pid
        assert rpc['pid'] == spawn['pid'] and rpc['root'] and rpc['agents'] == [], rpc
        assert not self.observed['visible'] and not self.observed['remaining'], self.observed
        assert spawn['pipe'].split('\\')[-1] not in os.listdir('\\\\.\\pipe\\')
        assert end['tsp_in'] == self.sent and end['tsp_out'] == len(self.received) > 0
        assert b'"agents":' not in self.received, 'RPC 回执混入 TSP'
        return rpc['root']


def verify(exe, output, setup, host_class=WindowsHost, on_result=None):
    """在进程结束后核对回环请求和原生日志，避免最后一帧之后的重复写入被漏掉。"""
    if setup:
        test_tree_identity()
    name = 'setup' if setup else 'chat'
    directory = output / name
    directory.mkdir()
    with Lab() as lab:
        with host_class(lab, exe, directory, name) as host:
            host.connect()
            assert any(o.get('role') == 'omp.app.setup' for o in host.opens)
            if not setup:
                assert host.opens[0]['role'] == 'omp.session'
                host.send(TEXT)
                host.wait(lambda: any(n['k'] == 'md' and n['p'].get('text') == 'pong'
                                      for n in host.nodes.values()))
            if on_result:
                on_result(host, 'snapshot', name=name + '-finished')
            if not setup:
                host.proc.stdin.close()

        root = host.check_exit(disconnect=not setup)
        calls = [request_kind(r) for r in lab.requests]
        paths = list(lab.sessions.glob('*.jsonl'))
        messages = []
        for path in paths:
            rows = list(map(json.loads, path.read_text(encoding='utf-8').splitlines()))
            assert [r['id'] for r in rows if r['type'] == 'session'] == [root]
            messages.extend(r['message'] for r in rows if r['type'] == 'message')
        if setup:
            assert not messages and not lab.requests
        else:
            assert calls.count('message') == len(paths) == 1 and 'unknown' not in calls, calls
            assert [m['role'] for m in messages] == ['user', 'assistant']
            assert has_input({'messages': messages[:1]}, TEXT) and 'pong' in str(messages[1]['content'])
        result = dict(case=name, root=root, frames=len(host.frames), first_frame_ms=host.first_frame_ms,
                      requests_at_cancel=host.at_cancel, request_kinds=calls, target_requests=calls.count('message'),
                      surfaces=[o.get('role') for o in host.opens], requests=len(lab.requests),
                      history=[m['role'] for m in messages], files=len(paths), pipe_removed=True,
                      input=TEXT if not setup else None, exit=host.proc.returncode)
        (directory / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        print('通过', name, result, flush=True)
