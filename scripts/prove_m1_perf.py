"""同一 Windows 发布包测量 W0。默认仅作隔离桌面诊断，正式轮次须显式授权前台。"""
import argparse
import _winapi
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
import ctypes
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
from statistics import median
import subprocess
import sys
import tempfile
from threading import Event
import time
import uuid

import pywintypes
import win32api
import win32con
import win32gui
import win32job
import win32process
import win32service

HERE = Path(__file__).resolve().parent
NATIVE = HERE.parent / 'experiments/native-selection'
sys.path[:0] = [str(NATIVE / 'rune'), str(HERE / 'm0')]
import native_input as ui
from desktop import omp_source
from process_sample import STEP, members, monitor, query, summarize
from prove_desktop import journal

PROMPT = '你好'
CASES = ('reference', 'empty', 'chat')
CLOCK = time.perf_counter


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


@contextmanager
def reference(package, path):
    """只替换管道对端。锁、启动器、清单与预编译 OMP 目录保持原样。"""
    binary = Path(os.environ['CARGO_TARGET_DIR']) / 'release/examples/w0.exe'
    subprocess.run(['cargo', 'build', '--locked', '--release', '--offline',
                    '--manifest-path', NATIVE / 'Cargo.toml', '--example', 'w0'], check=True)
    (path / 'rune-bin').mkdir(parents=True)
    shutil.copyfile(binary, path / 'rune-bin/rune-window.exe')
    for name in ('desktop.json', 'omp-bot.exe'):
        shutil.copyfile(package / name, path / name)
    # 在专用临时目录映射同一份只读预编译宿主与原生插件。
    _winapi.CreateJunction(str(package / 'omp'), str(path / 'omp'))
    assert (path / 'omp').resolve() == (package / 'omp').resolve()
    try:
        yield digest(binary)
    finally:
        (path / 'omp').rmdir()


def editor_row(frame, scale):
    def bright(bounds, level):
        rect = tuple(round(v * scale) for v in bounds)
        return sum(frame.crop(rect).convert('L').histogram()[level:]) > 50 * scale**2

    if bright((60, 139, 105, 158), 150):
        # R8 的模型名在左侧工具栏，欢迎页和对话页的文字基线不同。
        for y in (434, 681):
            if bright((374, y-9, 444, y+9), 180):
                return y - 33
    return None


class FocusLost(RuntimeError):
    """只有已取得前台且仍存活的 Rune 被其他窗口接管时才允许核实外因。"""


def load(path):
    return json.loads(path.read_bytes())


def evidence_hashes(directory):
    paths = [*directory.glob('[0-6]-*/*'), directory/'reason.json']
    return {p.relative_to(directory).as_posix(): digest(p) for p in paths if p.is_file()}


def package_manifest(package):
    manifest = load(package / 'desktop.json')
    locked = omp_source.revision()
    if manifest['headless'] or manifest['omp_fork'] != locked:
        raise ValueError('需要父仓库锁定的原生发布包')
    required = {'omp-bot.exe', 'omp/omp.exe', 'rune-bin/rune-window.exe',
                'omp/19.8.6/pi_natives.win32-x64.node', 'omp/package-lock.json'}
    if not required.issubset(manifest['files']):
        raise ValueError('发布包清单不完整')
    for name, expected in manifest['files'].items():
        if digest(package / name) != expected:
            raise ValueError(f'发布包文件与清单不符 {name}')
    protected = {}
    for name, _, blob in omp_source.source_files(omp_source.UPSTREAM, locked):
        path = package / 'verification' / name
        if path.read_bytes() != omp_source.git('cat-file', 'blob', blob):
            raise ValueError(f'预编译输入与锁定对象不符 {name}')
        protected[name] = blob
    if not protected:
        raise ValueError('没有受保护的 OMP 源码')
    return dict(manifest, omp_sources=protected)


def check_display(recorded, expected):
    if recorded != expected or ui.display() != expected:
        raise RuntimeError('本场显示模式与初始机器记录不一致')


def settings(machine, manifest):
    files = [Path(__file__), NATIVE / 'rune/native_input.py', NATIVE / 'rune/process_sample.py',
             HERE / 'm0/harness.py', HERE / 'desktop/omp_source.py', HERE / 'prove_desktop.py']
    return dict(machine=machine, package=manifest, harness={p.name: digest(p) for p in files})


def interruption(directory, index, case, config):
    folder = directory / f'{index}-{case}'
    window = load(folder / 'window.json')
    if (case not in ('empty', 'chat') or window['case'] != case or window.get('aborted') != 'focus'
            or window['display'] != config['machine']['display'] or (folder / 'result.json').exists()
            or (folder / 'samples.jsonl').stat().st_size == 0
            or not window.get('external_focus') or not window['foreground']
            or window['focus_lost_ms'] < window['focused_ms']
            or window['remaining'] or window['exit_code'] != 0):
        raise ValueError('无法证实外部失焦或正常退出，禁止补测')
    return dict(index=index, case=case, config=config, files=evidence_hashes(directory))


def resume(out, config, reason):
    if not reason.strip() or any((out / f).exists() for f in ('costs.json', 'scores.json')):
        raise ValueError('须说明外部干扰，计分结束后不得补测')
    if load(out / 'manifest.json') != config['package'] or load(out / 'machine.json') != config['machine']:
        raise ValueError('前后程序、对照端或机器不一致')
    runs = []
    directory = out
    number = 0
    while True:
        record = load(directory / 'interrupted.json')
        index = record['index']
        if (not len(runs) <= index <= 6
                or record != interruption(directory, index, record['case'], config)):
            raise ValueError('原配对、采样配置或证据已发生变化')
        for i in range(len(runs), index):
            runs.append({case: restore_case(directory / f'{i}-{case}', case, config['machine']['display'])
                         for case in CASES})
        number += 1
        directory = out / f'resume-{number}'
        if not directory.exists():
            directory.mkdir()
            write(directory / 'reason.json', dict(reason=reason.strip(), restart=index))
            return runs, directory


class Window:
    def __init__(self, job, case, foreground):
        self.job, self.case, self.foreground = job, case, foreground
        self.name = 'omp-w0-' + uuid.uuid4().hex
        self.desk = (win32service.GetThreadDesktop(win32api.GetCurrentThreadId()) if foreground else
                     win32service.CreateDesktop(self.name, 0, win32con.GENERIC_ALL, None))
        self.hwnd = None
        self.pid = None
        self.evidence = {}

    def external_focus(self):
        # 仅核验接管者是否属于本轮作业，窗口归属不明时不能判作外部打断。
        target = win32gui.GetForegroundWindow()
        if not target or target == self.hwnd:
            return False
        try:
            pid = win32process.GetWindowThreadProcessId(target)[1]
            group = members(self.job)
            return bool(pid and pid not in group and self.pid in group
                        and ui.belongs(self.pid, self.hwnd) and win32gui.IsWindowVisible(self.hwnd)
                        and win32gui.GetForegroundWindow() == target)
        except pywintypes.error:
            return False

    def visible(self):
        if self.case == 'reference':
            return True
        if not self.hwnd or 'focus_lost_ms' in self.evidence:
            return False
        if not self.foreground:
            return ui.belongs(self.pid, self.hwnd) and win32gui.IsWindowVisible(self.hwnd)
        if ui.focused(self.pid, self.hwnd):
            return True
        if 'focused_ms' in self.evidence:
            self.evidence.setdefault('external_focus', self.external_focus())
            self.evidence.setdefault('focus_lost_ms', (CLOCK()-self.started)*1000)
        return False

    def require_visible(self):
        if not self.visible():
            if self.evidence.get('external_focus'):
                raise FocusLost('本轮 Rune 已失去前台，停止输入')
            raise RuntimeError('本轮窗口消失或焦点无法确认')

    def own(self):
        self.require_visible()
        if self.pid not in members(self.job):
            raise RuntimeError('本轮 Rune 已失去窗口或前台，停止输入')
        return self.pid, self.hwnd

    def locate(self, start):
        self.started = start
        while CLOCK() - start < 12:
            try:
                windows = self.desk.EnumDesktopWindows()
            except pywintypes.error as e:
                if e.winerror:
                    raise
                windows = []
            for hwnd in windows:
                pid = win32process.GetWindowThreadProcessId(hwnd)[1]
                if (pid in members(self.job) and win32gui.IsWindowVisible(hwnd)
                        and win32gui.GetWindowText(hwnd) == 'omp-bot · 对话'):
                    self.pid, self.hwnd = pid, int(hwnd)
                    self.dpi = ui.user.GetDpiForWindow(ctypes.c_void_p(self.hwnd)) / 96
                    self.evidence.update(visible_ms=(CLOCK()-start)*1000, dpi=self.dpi,
                                         rect=win32gui.GetClientRect(self.hwnd))
                    if self.foreground:
                        ui.focus(pid, self.hwnd)
                        self.evidence['focused_ms'] = (CLOCK()-start)*1000
                    return
            time.sleep(0.01)
        raise TimeoutError('未检测到本轮 Rune 窗口')

    def mark(self, bounds, on, timeout=5):
        rect = tuple(round(v*self.dpi) for v in bounds)
        end = CLOCK() + timeout
        while CLOCK() < end:
            frame = ui.pixels(*self.own(), rect[2:])
            area = frame.crop(rect).convert('L')
            count = sum(area.histogram()[180:])
            if (on and count > 50 * self.dpi**2) or (not on and count == 0 and area.getextrema()[0] > 0):
                return frame, count
            time.sleep(0.02 if timeout < 10 else 0.4)
        raise TimeoutError('界面标记未按预期变化')

    def interact(self, start, folder):
        # 侧栏展开时，“新建会话”区域有亮色文字，收起后同一区域仅有深色背景。
        marker = (20, 54, 144, 84)
        before, n1 = self.mark(marker, True)
        ui.click(*self.own(), (186, 18, 8, 8))
        after, n2 = self.mark(marker, False)
        self.evidence.update(interactive_ms=(CLOCK()-start)*1000)
        # 保持原窗口尺寸，等待标题栏完成切换，避免第二次点击被识别为双击。
        time.sleep(1)
        ui.click(*self.own(), (58, 18, 8, 8))
        restored, n3 = self.mark(marker, True)
        self.evidence.update(marker_counts=[n1, n2, n3])
        for name, image in [('before', before), ('after', after), ('restored', restored)]:
            image.save(folder / (name + '.png'))

    def send(self, folder):
        # OMP 的首条通知可能已把输入框从欢迎页移到底部。项目和模型均就绪后只发一次。
        deadline = CLOCK() + 105
        while CLOCK() < deadline:
            frame = ui.pixels(*self.own(), (round(446*self.dpi), round(710*self.dpi)))
            y = editor_row(frame, self.dpi)
            if y:
                self.evidence['editor_y'] = y
                ui.click(*self.own(), (518, y-4, 8, 8))
                ui.characters(*self.own(), PROMPT)
                ui.enter(*self.own())
                return
            time.sleep(0.4)
        frame.save(folder / 'missing-editor.png')
        raise TimeoutError('未检测到回环项目和模型')

    def close(self, profile):
        if self.case == 'reference':
            (profile / 'close').touch()
        elif self.hwnd and self.pid in members(self.job) and ui.belongs(self.pid, self.hwnd):
            win32gui.PostMessage(self.hwnd, win32con.WM_CLOSE, 0, 0)
        until = CLOCK() + 32
        while members(self.job) and CLOCK() < until:
            time.sleep(0.04)
        self.evidence.update(remaining=sorted(members(self.job)))
        if not self.foreground:
            self.desk.CloseDesktop()


def exchange(window, model, profile, folder):
    if window.case == 'chat':
        window.send(folder)
    deadline = CLOCK() + 115
    while CLOCK() < deadline:
        if window.case == 'chat':
            window.own()
        if len(model.requests) > 1:
            raise RuntimeError('同一条输入触发了重复模型请求')
        if model.requests and (window.case == 'chat' or (profile / 'replied').exists()):
            paths = list((profile / 'home/sessions').glob('*.jsonl'))
            if len(paths) == 1:
                try:
                    root, rows = journal(profile / 'home')
                except (json.JSONDecodeError, ValueError):
                    rows = []
                if [r['role'] for r in rows] == ['user', 'assistant']:
                    assert PROMPT in str(rows[0]['content']) and 'pong' in str(rows[1]['content'])
                    assert PROMPT in str(model.requests[0]['messages'][-1])
                    window.evidence.update(root=root, roles=['user', 'assistant'])
                    return
        time.sleep(0.1)
    raise TimeoutError('没有取得唯一的用户请求和完整的 OMP 回复')


def classify(leader, window):
    # 沿用 observe.Tree 的角色规则。仅统计作业中的预编译宿主，不保存命令行。
    ids = ','.join(str(pid) for pid in members(window.job))
    script = r"""
    $ErrorActionPreference='Stop'
    $ids=@(%s)
    Get-CimInstance Win32_Process -Filter "Name='omp.exe'" |
      Where-Object { $_.ProcessId -in $ids } | ForEach-Object {
        $role=if ($_.CommandLine -match '__omp_worker_daemon') {'daemon'}
          elseif ($_.CommandLine -match '--offline') {'cli'} else {'tool'}
        Write-Output "$($_.ProcessId) $role"
      }
    """ % ids
    roles = {}
    if window.case != 'empty':
        lines = subprocess.check_output(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script],
                                        creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
        roles = {int(pid): kind for pid, kind in (line.split() for line in lines.decode().splitlines())}
        assert list(roles.values()).count('cli') == 1
    window.evidence['bun_roles'] = roles
    return roles_for(leader, window.case, window.pid, roles)


def roles_for(leader, case, rune, roles):
    def role(p):
        if p['pid'] == leader:
            return 'launcher'
        if p['name'] == 'rune-window':
            return 'test' if case == 'reference' else 'rune'
        if p['name'] == 'conhost':
            return 'ui_console' if p['parent'] == rune else 'host_console'
        return roles.get(p['pid'], 'tool')
    return role


def restore_case(folder, case, display):
    window = load(folder / 'window.json')
    if (window.get('aborted') or window['remaining'] or window['exit_code'] != 0
            or window['case'] != case or window['foreground'] != (case != 'reference')
            or window['display'] != display):
        raise ValueError('已完成轮次的窗口或终态不一致')
    rows = [json.loads(s) for s in (folder / 'samples.jsonl').read_bytes().splitlines()]
    final = rows[-1]['rows']
    leader, = (p['pid'] for p in final if p['name'] == 'omp-bot')
    rune, = (p['pid'] for p in final if p['name'] == 'rune-window')
    role = roles_for(leader, case, None if case == 'reference' else rune, {int(k): v for k, v in window['bun_roles'].items()})
    ready = window['ready_s']
    result = summarize(rows, ready + 60, 60, role, ready)
    result.update(window)
    if load(folder / 'result.json') != result:
        raise ValueError('已完成配对的原始样本与记录不符')
    return result


def measure(package, folder, profile, case, config, model, display):
    folder.mkdir()
    env = {k: os.environ[k] for k in ('SystemRoot', 'PATH', 'COMSPEC', 'PATHEXT')}
    env.update(TEMP=str(profile), TMP=str(profile), USERPROFILE=str(profile), OMP_BOT_HOME=str(profile / 'home'),
               APPDATA=str(profile / 'roaming'), LOCALAPPDATA=str(profile / 'local'))
    if model:
        env.update(OMP_BOT_API_KEY='fixture', OMP_BOT_MODEL='fake-model',
                   OMP_BOT_PORT=str(model.server.server_port))
    if case == 'reference':
        env.update(OMP_HEADLESS=str(profile))
        (profile / 'prompt').write_text(PROMPT, encoding='utf8')
    job = win32job.CreateJobObject(None, uuid.uuid4().hex)
    info = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
    info['BasicLimitInformation']['LimitFlags'] = win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, info)
    window = Window(job, case, config.foreground and case != 'reference')
    startup = win32process.STARTUPINFO()
    if not window.foreground:
        startup.lpDesktop = window.name
    done = Event()
    proc = None
    wait, duration = (8, 6) if config.quick else (60, 60)
    window.evidence.update(case=case, foreground=window.foreground, display=ui.display())
    try:
        counters = query()
        with ThreadPoolExecutor(max_workers=1) as pool:
            started = CLOCK()
            proc, thread, leader, _ = win32process.CreateProcess(
                str(package / 'omp-bot.exe'), None, None, None, False, subprocess.CREATE_NO_WINDOW | 4,
                env, str(package), startup)
            win32job.AssignProcessToJobObject(job, proc)
            win32process.ResumeThread(thread)
            thread.Close()
            track = pool.submit(monitor, job, folder, started, done, window.visible, *counters)
            try:
                if case != 'reference':
                    window.locate(started)
                if case == 'empty':
                    window.interact(started, folder)
                else:
                    exchange(window, model, profile, folder)
                ready = CLOCK() - started
                window.evidence.update(ready_s=ready)
                role = classify(leader, window)
                until = started + ready + wait + duration + 3*STEP
                while CLOCK() < until:
                    if window.hwnd and win32gui.GetClientRect(window.hwnd) != window.evidence["rect"]:
                        raise RuntimeError("采样期间窗口大小发生变化")
                    if track.done():
                        track.result()
                    window.require_visible()
                    if not members(job):
                        raise RuntimeError('采样时窗口或进程消失')
                    time.sleep(0.1)
                check_display(window.evidence['display'], display)
            finally:
                done.set()
                track.result()
            if case == 'chat':
                ui.capture(*window.own(), folder / 'chat.png')
            window.require_visible()
    except BaseException as error:
        window.evidence['aborted'] = 'focus' if isinstance(error, FocusLost) else type(error).__name__
        raise
    finally:
        try:
            window.close(profile)
            if proc is not None:
                window.evidence['exit_code'] = win32process.GetExitCodeProcess(proc)
            write(folder / 'window.json', window.evidence)
        finally:
            job.Close()
    assert not window.evidence['remaining'] and win32process.GetExitCodeProcess(proc) == 0
    if model:
        assert len(model.requests) == 1
        root, rows = journal(profile / 'home')
        assert root == window.evidence['root'] and [r['role'] for r in rows] == window.evidence['roles']
    samples = [json.loads(s) for s in (folder / 'samples.jsonl').read_bytes().splitlines()]
    names = {row['name'] for s in samples for row in s['rows']}
    if case == 'empty':
        assert names <= {'omp-bot', 'rune-window', 'conhost'} and 'rune-window' in names
    result = summarize(samples, ready + wait, duration, role, ready)
    result.update(window.evidence)
    write(folder / 'result.json', result)
    print(folder.name, result['groups']['all']['private_ws']['median_mib'], 'MiB', flush=True)
    return result



def aggregate(runs):
    scored = runs[1:]
    if len(scored) < 6:
        raise ValueError('至少需要预热一轮，再完成六组配对')
    outputs = [r[c] for r in runs for c in CASES if c != 'reference']
    if (not all(v['foreground'] for v in outputs)
            or len({(x['dpi'], tuple(x['rect'])) for x in outputs}) != 1):
        raise ValueError('正式测量必须在相同 DPI 和尺寸的前台窗口完成')
    out = {}
    for code, limit, metric in [
        ('P01', 100, lambda r: r['groups']['ui']['private_ws']['median_mib']),
        ('P02', 1000, lambda r: r['interactive_ms']),
        ('P03', 2, lambda r: r['groups']['ui']['cpu_core_pct']),
    ]:
        values = [metric(r['empty']) for r in scored]
        out[code] = dict(cold=metric(runs[0]['empty']), values=values, min=min(values), max=max(values),
                         median=median(values), limit=limit, passed=median(values) <= limit)
    costs = {}
    for case in CASES:
        for group in ('ui', 'all'):
            values = [r[case]['groups'][group] for r in scored]
            series = {'cpu_core_pct': [g['cpu_core_pct'] for g in values]}
            for key, entry in values[0].items():
                if isinstance(entry, dict):
                    for k in entry:
                        series[f'{key}_{k}'] = [g[key][k] for g in values]
            costs[f'{case}.{group}'] = {k: dict(median=median(v), min=min(v), max=max(v), values=v)
                                        for k, v in series.items()}
    return out, costs



def fingerprint():
    data = subprocess.check_output([
        'powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "
        "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress"
    ], creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
    power = subprocess.check_output(['powercfg.exe', '/getactivescheme'],
                                    creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
    font_dir = Path(os.environ['SystemRoot']) / 'Fonts'
    fonts = '\n'.join(f'{p.name} {p.stat().st_size} {p.stat().st_mtime_ns}' for p in sorted(font_dir.iterdir()))
    host = '|'.join(os.environ[k] for k in ('COMPUTERNAME', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS'))
    return dict(display=ui.display(), windows=sys.getwindowsversion().build, gpu=json.loads(data),
                host=hashlib.sha256(host.encode()).hexdigest(),
                power=re.search(rb'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}', power, re.I)[0].decode(),
                fonts=hashlib.sha256(fonts.encode()).hexdigest())


FOCUS_LOST_EXIT = 75


def run_child(package, folder, profile, case, args, display):
    cmd = [sys.executable, '-X', 'utf8', str(Path(__file__).resolve()), str(package), str(folder),
           '--case', case, '--foreground', '--single-case', str(profile), json.dumps(display)]
    if args.quick:
        cmd.append('--quick')
    proc = subprocess.run(cmd, check=False)
    if proc.returncode == FOCUS_LOST_EXIT:
        raise FocusLost('本轮 Rune 已失去前台，停止输入')
    if proc.returncode != 0:
        raise RuntimeError(f'前台子进程失败 {case} exit={proc.returncode}')
    return load(folder / 'result.json')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--case', choices=CASES, help='诊断时只运行指定场景')
    parser.add_argument('--foreground', action='store_true', help='经授权使用本轮的真实前台窗口')
    parser.add_argument('--resume', metavar='REASON', help='核实前台被接管的外因，保留完整配对并重测中断组')
    parser.add_argument('--single-case', nargs=2, metavar=('PROFILE', 'DISPLAY'), help=argparse.SUPPRESS)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--quick', action='store_true', help='仅验证采集和输入，等待 8 秒再采 6 秒')
    mode.add_argument('--formal', action='store_true', help='预热后六轮正式配对，需 --foreground')
    args = parser.parse_args()
    if args.single_case is not None:
        if not args.case or not args.foreground:
            parser.error('子进程模式需要单个前台场景')
        package, folder = args.package.resolve(strict=True), args.output.resolve()
        profile, display = Path(args.single_case[0]).resolve(), json.loads(args.single_case[1])
        os.environ['M0_ROOT'] = str(package / 'omp')
        from harness import Lab
        try:
            with (nullcontext() if args.case == 'empty' else Lab()) as model:
                measure(package, folder, profile, args.case, args, model, display)
        except FocusLost:
            raise SystemExit(FOCUS_LOST_EXIT)
        return
    if args.formal and (args.case or not args.foreground):
        parser.error('正式计分需要全部场景和前台授权')
    if args.resume is not None and (not args.formal or not args.resume.strip()):
        parser.error('仅正式测量可续测，须说明可复核的外因')
    package, out = args.package.resolve(strict=True), args.output.resolve()
    if not __debug__ or sys.platform != 'win32' or sys.maxsize < 2**32:
        parser.error('请使用启用断言的 Windows x64 Python')
    paths = (package, out, Path(os.environ['TEMP']), Path(os.environ['CARGO_TARGET_DIR']))
    if any(p.resolve().drive.lower() != 'd:' for p in paths) or out.is_relative_to(HERE.parent):
        parser.error('包、输出、临时目录与缓存须在 D 盘，输出须在仓库外')
    manifest = package_manifest(package)
    os.environ['M0_ROOT'] = str(package / 'omp')
    from harness import Lab
    if not args.resume:
        out.mkdir(parents=True)
    cases = [args.case] if args.case else CASES
    runs = []
    machine = fingerprint()
    if not args.resume:
        write(out / 'machine.json', machine)
    with tempfile.TemporaryDirectory(prefix='w0-', dir=os.environ['TEMP']) as work:
        control = Path(work) / 'ref'
        with (reference(package, control) if 'reference' in cases else nullcontext()) as control_hash:
            manifest['reference'] = control_hash
            config = settings(machine, manifest)
            directory = out
            if args.resume:
                runs, directory = resume(out, config, args.resume)
            else:
                write(out / 'manifest.json', manifest)
            for i in range(len(runs), 7 if args.formal else 1):
                pair = {}
                for case in cases:
                    folder = directory / f'{i}-{case}'
                    with tempfile.TemporaryDirectory(dir=work) as tmp:
                        try:
                            if args.foreground and case != 'reference':
                                # Windows 会消耗进程的前台激活资格，每个前台场景独立子进程运行。
                                pair[case] = run_child(package, folder, Path(tmp), case, args, machine['display'])
                            else:
                                path = control if case == 'reference' else package
                                with (nullcontext() if case == 'empty' else Lab()) as model:
                                    pair[case] = measure(path, folder, Path(tmp), case,
                                                         args, model, machine['display'])
                        except FocusLost:
                            if args.formal:
                                record = interruption(directory, i, case, config)
                                write(directory / 'interrupted.json', record)
                            raise
                runs.append(pair)
                if dict(package_manifest(package), reference=control_hash) != manifest:
                    raise RuntimeError('采样时发布包或源码锁定对象发生变化')
                if fingerprint() != machine:
                    raise RuntimeError('机器、显示或电源配置变化，停止计分')
    if args.formal:
        result, costs = aggregate(runs)
        write(out / 'costs.json', costs)
        write(out / 'scores.json', result)
        if not all(v['passed'] for v in result.values()):
            raise SystemExit('性能预算未通过')
    else:
        print('诊断结束，未作正式计分')


if __name__ == '__main__':
    main()
