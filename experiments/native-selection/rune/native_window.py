"""只管理本次试验启动的 Rune 实例。通过匿名管道记录原生窗口实际呈现和意图。"""
import json
import os
from pathlib import Path
import queue
import subprocess
import tempfile
import threading
import time

from native_input import belongs, focused, own_window, focus, capture, display, place, win32gui


class Desktop:
    """窗口收发和控制端时刻共用 QPC。原生日志逐条落盘，内存仅保留待核对的事件。"""

    def __init__(self, exe, folder, *, second=False, env=None):
        self.exe = Path(exe).resolve(strict=True)
        self.folder = Path(folder).resolve()
        self.folder.mkdir(parents=True, exist_ok=True)
        self.profile = tempfile.TemporaryDirectory(dir=os.environ['TEMP'], prefix='rune-native-',
                                                   ignore_cleanup_errors=True)
        self.env = {k: os.environ[k] for k in ('PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'XDG_CACHE_HOME')}
        self.env.update({k: self.profile.name for k in ('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA')})
        if second:
            self.env['OMP_SECOND'] = '1'
        self.env.update(env or {})
        self.demo = self.env.get('OMP_DEMO') == '1'
        self.events = queue.Queue()
        self.saved = []
        self.state = {}
        self.tag = 0
        self.clock = threading.Lock()
        self.mode = display()
        self.dst = self.folder / 'native.jsonl'

    def __enter__(self):
        assert self.folder.drive.lower() == 'd:' and (self.demo or self.mode['hz'] == 240), self.mode
        # 演示中的事件和宿主标识只通过匿名管道传递，不记录原文。
        self.log = open(os.devnull, 'w', encoding='utf8') if self.demo else self.dst.open('x', encoding='utf8')
        self.errors = open(os.devnull, 'wb') if self.demo else (self.folder / 'native.err').open('wb')
        self.start = time.perf_counter()
        self.proc = subprocess.Popen([self.exe, '--native'], cwd=self.profile.name, env=self.env,
                                     stdin=-1, stdout=-1, stderr=self.errors,
                                     creationflags=subprocess.CREATE_NO_WINDOW)
        self.pid = self.proc.pid
        self.reader = threading.Thread(target=self.read, daemon=True)
        self.reader.start()
        self.record('launched', pid=self.pid, display=self.mode, t=self.start)
        return self

    def read(self):
        try:
            for line in self.proc.stdout:
                value = json.loads(line)
                with self.clock:
                    self.log.write(line.decode('utf8'))
                if value['kind'] not in ('draw', 'key', 'present', 'attempt'):
                    self.events.put(value)
        finally:
            self.events.put(None)

    def record(self, kind, **fields):
        row = {'kind': kind, 't': time.perf_counter(), 'window': 'main', **fields}
        with self.clock:
            self.log.write(json.dumps(row, ensure_ascii=False) + '\n')
            self.log.flush()

    def command(self, op, window='main', **fields):
        self.tag += 1
        msg = dict(op=op, tag=self.tag, window=window, **fields)
        self.proc.stdin.write((json.dumps(msg, ensure_ascii=False) + '\n').encode('utf8'))
        self.proc.stdin.flush()
        return self.tag

    def wait(self, kind, window='main', timeout=10, condition=None, tag=None):
        end = time.perf_counter() + timeout

        def matches(row):
            return (row['kind'] == kind and row['window'] == window and
                    (tag is None or row['tag'] == tag) and (condition is None or condition(row)))

        for i, event in enumerate(self.saved):
            if matches(event):
                return self.saved.pop(i)
        while time.perf_counter() < end:
            try:
                row = self.events.get(timeout=max(0, end - time.perf_counter()))
            except queue.Empty:
                break
            if row is None:
                raise RuntimeError('原生程序提前退出', self.proc.poll(), self.dst)
            if row['kind'] == 'error':
                raise RuntimeError(row)
            if row['kind'] == 'state':
                self.state[row['window']] = row
            if matches(row):
                return row
            if row['kind'] in ('intent', 'closed', 'motion', 'report', 'loaded', 'selected', 'inventory'):
                self.saved.append(row)
        info = '' if self.demo else str(self.state.get(window))[:350]
        raise TimeoutError(f'{kind} {window} {tag} {info}')

    def apply(self, op, window='main', **fields):
        tag = self.command(op, window, **fields)
        return self.wait('applied', window, tag=tag)

    def ready(self, window='main'):
        state = self.wait('state', window, timeout=25)
        place(self.pid, self.handle(window), window == 'second')
        self.record('first_state', window=window, elapsed=time.perf_counter() - self.start)
        return state

    def painted(self, tag, window='main', condition=None, timeout=8):
        """至少出现这一版控件。已由事件循环读过的最近一帧也要核对。"""
        def matches(s):
            return s['tag'] >= tag and (condition is None or condition(s))
        if window in self.state and matches(self.state[window]):
            return self.state[window]
        try:
            return self.wait('state', window, timeout=min(1.1, timeout), condition=matches)
        except TimeoutError:
            # 遮挡期间 Windows 可能合并绘制。只对本进程窗口请求一次真实重绘。
            target = self.handle(window)
            if not target or not belongs(self.pid, target) or win32gui.IsIconic(target):
                raise
            self.record('redraw', window=window, tag=tag, foreground=focused(self.pid, target))
            if not focused(self.pid, target):
                win32gui.RedrawWindow(target, None, 0, 0x141)
            else:
                win32gui.InvalidateRect(target, None, False)
            return self.wait('state', window, timeout=timeout, condition=matches)

    def identities(self):
        """只登记本驱动拥有且尚存活的 Rune 进程。"""
        if hasattr(self, 'proc') and self.proc.poll() is None:
            return {self.pid: 'ui'}
        return {}

    def handle(self, window='main'):
        return own_window(self.pid, window)

    def activate(self, window='main', target='editor'):
        hwnd = self.handle(window)
        self.command('focus', window)
        focus(self.pid, hwnd)
        if target:
            self.apply(target, window)
        return hwnd

    def shot(self, name, window='main'):
        dest = self.folder / (name + '.png')
        # 等待之前的绘制进入合成器。显示计分只取 DXGI 时间。
        time.sleep(0.09)
        capture(self.pid, self.handle(window), dest)
        return dest

    def __exit__(self, kind, error, trace):
        try:
            if self.proc.poll() is None:
                self.command('quit')
            self.proc.wait(timeout=12)
            self.reader.join(timeout=3)
            self.record('exit', code=self.proc.returncode, display=display())
            if error is None:
                assert self.proc.returncode == 0 and not self.reader.is_alive()
                if not self.demo:
                    assert display() == self.mode, '测试期间显示模式发生了变化'
        finally:
            if self.proc.poll() is None:
                self.proc.kill()
                self.proc.wait()
            self.proc.stdin.close()
            self.proc.stdout.close()
            self.errors.close()
            self.log.close()
            self.profile.cleanup()
            if Path(self.profile.name).exists():
                (self.folder / 'profile-residue.txt').write_text(self.profile.name, encoding='utf8')
