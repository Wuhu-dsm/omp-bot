"""离线核验 M2 P04/P05/P06/P08 真机证据。此入口不会启动进程、采屏或发送输入。"""
import argparse
from bisect import bisect_left, bisect_right
import csv
from decimal import Decimal, InvalidOperation
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median
import sys

NATIVE = Path(__file__).resolve().parents[1] / 'experiments/native-selection'
sys.path.insert(0, str(NATIVE))
from replay_load import LOCK

MIB = 2**20
DISPLAY_TOLERANCE_MS = Decimal('2.0')
RESUME_SCHEMA = 'm2-perf-resume-v1'
METRICS = ('private_ws', 'private_bytes', 'gpu_dedicated', 'gpu_shared')
UI = {'launcher', 'rune', 'ui_console'}
HOST = {'cli', 'host_console', 'daemon', 'agent', 'tool'}
ROUTE = ('m1', 'm5000', 'm10000', 'm5000', 'm1', 'm10000')

PROTOCOL = '''\
M2 原生证据协议 m2-perf-v2（离线，不会使用当前桌面）

现场先取得用户对测试窗口和采集范围的前台授权。使用同机 Windows x64 原生发布包、
相同驱动/电源/字体/DPI/窗口尺寸。记录本机当前显示模式，不切换刷新率或关闭 VRR。
预热一对，再采至少六对。每对的顺序 reference-w2、reference-w4、rune-w2、rune-w4。
每场新进程/隔离新配置与缓存，先正常退出并确认没有残留，再开下一场。纯宿主保留相同
OMP、工作量和 TSP 消费/ACK，不加载 Rune；轻量参考端和回环模型不计入宿主账。

目录 manifest.json: schema='m2-perf-v2', platform='windows-x64', qpc_hz=原机 QPF,
package_sha256=发布包 desktop.json 原始文件摘要, short_sha256=冻结短会话原始文件摘要,
image_sha256=从冻结 W3 选定的图片文件摘要, machine={host,boot,driver,power,fonts,config},
operator=现场复核人, authorization_id=授权记录编号, pairs=含预热的总对数,
artifacts={相对 POSIX 路径: sha256}。manifest 自身不入清单；下列各文件都须入清单。
authorization.txt 留授权范围及记录；display.raw 保留 QueryDisplayConfig 活跃路径记录。
display.json: source='QueryDisplayConfig', target=当前显示目标标识, refresh=[分子,分母]（模式标称值）,
pixels=[宽,高], remote=false, virtual=false（仅显式传 --allow-virtual-diagnostic 时允许 true 并标记 diagnostic=true）, vrr=是否启用可变刷新率。
short.json 是冻结的已完成短对话：
{messages:[{role='user',text},{role='assistant',text}]}。--package 指原生发布包，
--replay 指冻结的 W2/W3 目录。
所有 qpc 字段用同一系统 QueryPerformanceCounter 整数时钟，不使用 UTC 或应用相对时钟。

第 i 对（0 为预热）的 <i>-<reference|rune>-<w2|w4>/ ：
  case.json: pair, mode, workload, start_qpc, exit_qpc, sample_origin_qpc, machine,
    package_sha256, profile_id（独立配置及缓存实例）, release=true, isolated=true,
    cold（是否是首次冷启）, debugger=false, exit_code=0, remaining=[], trace_lost=0,
    processes=[{pid,born,role}]。role 使用 launcher/rune/ui_console/cli/host_console/
    daemon/agent/tool/reference/model，按 PID+创建时间记账，含已脱离父进程的相关进程。
    launcher/rune/cli 另记从实际进程映像核取的 image_sha256，须与发布包一致。
    Rune 另有 window={pid,tid,hwnd,dpi,rect=[左,上,右,下],swapchain='0x...'}；矩形为目标
    显示器相对物理像素，参考端无窗口。
  samples.jsonl: process_sample.py 的 PDH 原始格式 t/rows/missing/visible；t 相对
    sample_origin_qpc，行保留 pid/born/parent/name/cpu 及四种原始字节计数。
    参考端没有可见窗口，visible 不参与判定。各稳态段完整、>=4 Hz；缺样不插值。
  workload.json: 以下分场的归一化宿主/窗口记录；保留原始运行日志 native.log。
  可另附 trace.etl 复核 Windows 系统事件。

Rune 两场另需 windows.jsonl、present.csv、vision.jsonl：
  windows.jsonl: 起止快照及所有中间 WinEvent 变化 qpc/pid/hwnd/tid/foreground/visible/
    cloaked/minimized/occluded/target/refresh/dpi/rect；覆盖计量区间，不只采初末两点。
  present.csv: PresentMon 1.10 实时导出或从 ETL 导出，使用 -process_id <pid> -qpc_time。
    保留 dropped，使用 Dropped/msUntilDisplayed/msBetweenDisplayChange，不用 msBetweenPresents。
    以进程、HWND 绑定的 swapchain 和显示目标核对；不得在合成段间切换链。
  vision.jsonl: 按系统实际呈现顺序关联窗口帧内容。seq 对应 native.log 主窗口同序号的
    draw 和 present。draw.t 不得晚于 CSV 的提交时刻 present_qpc（QPCTime），present.t
    必须有值且与该次系统显示时间相差不超过 2.0 ms。原生 t 为同源 QPC 秒数。
    W2 P04 逐显示帧记录 editor 和 composition（无组合时 null），不得跳过未改变帧。
    其余字段按下述场景记录，用真机截图和原始日志复核。无需外部录像或光学对时。

W2 workload.json:
  load_qpc, first={qpc,anchor, present_qpc}, scroll=[start_qpc,end_qpc], stream=[start,end],
  stop_qpc, scroll_route=[{qpc,anchor,present_qpc}]；轨迹依次 m1,m5000,m10000,m5000,m1,m10000。
  reading={qpc,search='消息 05000',hit='m5000',selection_sha256,restored='m10000',present_qpc}；
    跨屏选 m4900..m5100，取源文（含 Markdown）以 LF 连接。阅读与输入在流式开始前完成。
  checkpoints=[{seq,qpc,messages,bytes,anchors,anchor,present_qpc}]，seq=101/1001/1901；
    anchors 是 m1/m5000/m10000 的 UTF-8 源文摘要，流式时 Rune 尾部须可见。
  resources={qpc,visible_rows,resident_resources}：停流后 60 秒起的 10 秒稳态期间取实际驻留数。
  stream.jsonl（两侧皆须）: 1800 条 {seq,send_qpc,ack_qpc,sha256}，seq=102..1901，
    sha256 是各条冻结 W2.jsonl 记录原始字节（含 LF）的摘要，900 次处带真实尾段修订。
  Rune vision 的 first/route/reading/checkpoints 呈现记录须有对应画面 anchor；scroll 和
    stream 段每个相交显示帧标注 motion：scroll 为实际视口绝对偏移，stream 为可见尾段的
    末次增量编号（初始为 0）；卡顿时值可以重复，两段各采 60 秒，不裁长间隔。
    修订检查点的实景帧标注 motion>=900 以及 revision_visible=true（实际看到「修订0900」）；
    允许显示合并帧。最后的实景帧须标注 motion=1800。
  Rune scroll.jsonl：覆盖 60 秒段的真实 Windows 滚轮事件 {qpc,handled_qpc,pid,tid,hwnd,
    source='win32-wheel',delta}。以固定路线连续输入，间隔不大于 250 ms，主线程处理可滞后。
  Rune input.jsonl: {id,qpc,handled_qpc,pid,tid,hwnd,source,kind,before,after}。
    qpc 来自 OS 键盘/TSF 记录，handled_qpc 是 Rune 窗口主线程真正处理该输入的标记。
    text/keyboard 逐键追加单字符（同一可见草稿），每轮至少 100 次；另采 ime_commit、
    ime_cancel（source=tsf，含 composition 非空的真实预编辑）。禁止 WM_CHAR 直投及
    回调/离屏替代。延迟从 OS 事件算到首个包含实际变化的系统显示帧；组合和取消另报。
  参考端的 first/reading/checkpoints/scroll_route 不填 present_qpc，留 TSP 消费和内容位置记录；
    resources 的 visible_rows/resident_resources 都为 0。参考端不提供输入或显示分数。

W4 workload.json: short_root（不变的短会话 ID）, start_short（预热前实际短会话，字段同
  close_long，Rune 画面 scene='short'），cycles（0 预热，1..20 正式），每项为
  {index,events:[{kind,qpc,present_qpc,...}]}，顺序 open_long、scroll、open_image、
  close_image、close_long。open_long 留 messages/bytes/anchors（同 W2 初始 101 帧），
  scroll 留 anchor='m5000'，open_image/close_image 留 image_sha256=锁定图片摘要。
  close_long 留 short_root、short_sha256 和 open_images=0。Rune 的原生打开/关闭必须对应
  一个实际显示画面；vision 对应行留 scene=kind，并留 anchor/image_sha256/short_root
  （该步骤有此字段时）；参考端记录相同工作量但无 present_qpc。
  第 0、5、10、15、20 次 close_long 后等待 60 秒，连续采 10 秒再继续/退出。

核验器重算数值、时间关联和包/负载/证据摘要。G5 仍须人工核对授权、真机截图、原始输入、
进程记录与帧内容。缺记录、被遮挡/失焦、显示模式中途改变或样本不足均不能计分。
可选 --resume 目录在 manifest/package/replay 摘要及模式匹配时复用已完成且通过预算的配对；不匹配即拒绝，不重试失败或超预算轮次。另存异常轮原档及核实的外因，不得挑除失败样本或用诊断输出计分。
'''


def need(condition, message):
    if not condition:
        raise ValueError(message)


def integer(value, label, minimum=0):
    need(type(value) is int and value >= minimum, f'{label} 不是有效整数')
    return value


def text(value):
    return isinstance(value, str) and bool(value.strip())


def sha(value):
    return hashlib.sha256(value).hexdigest()


def sha_file(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def is_sha(value):
    return isinstance(value, str) and re.fullmatch('[0-9a-f]{64}', value) is not None


def inside(directory, name):
    path = (directory / name).resolve(strict=True)
    need(path.is_relative_to(directory) and path.is_file(), f'文件不在证据目录内：{name}')
    return path


def no_duplicate_keys(items):
    result = dict(items)
    need(len(result) == len(items), 'JSON 含重复字段')
    return result


def decode(value):
    return json.loads(value, object_pairs_hook=no_duplicate_keys)


def json_file(path):
    return decode(path.read_bytes())


def json_lines(path):
    with path.open('rb') as stream:
        for row in stream:
            yield decode(row)


class Evidence:
    def __init__(self, directory):
        self.directory = directory
        data = inside(directory, 'manifest.json').read_bytes()
        self.manifest_sha256 = sha(data)
        self.manifest = decode(data)
        self.files = self.manifest['artifacts']
        self.used = set()
        for name, digest in self.files.items():
            need(is_sha(digest) and name == Path(name).as_posix() and not Path(name).is_absolute()
                 and not {'..', '.'}.intersection(Path(name).parts) and '\\' not in name
                 and ':' not in name and name != 'manifest.json', '证据清单路径或摘要无效')

    def file(self, name):
        need(name in self.files, f'未归档证据：{name}')
        path = inside(self.directory, name)
        need(path.stat().st_size > 0, f'空证据：{name}')
        if name not in self.used:
            need(sha_file(path) == self.files[name], f'证据已变化：{name}')
            self.used.add(name)
        return path


def package_inventory(package):
    data = inside(package, 'desktop.json').read_bytes()
    manifest = decode(data)
    required = {'omp-bot.exe', 'omp/omp.exe', 'rune-bin/rune-window.exe',
                'omp/19.8.6/pi_natives.win32-x64.node', 'omp/package-lock.json'}
    need(manifest['headless'] is False and re.fullmatch('[0-9a-f]{40}', manifest['omp_fork'])
         and required <= manifest['files'].keys(), '需要完整原生发布包，不接受离屏包')
    for name, digest in manifest['files'].items():
        need(is_sha(digest) and sha_file(inside(package, name)) == digest, f'发布包已变化：{name}')
    return sha(data), manifest['files']


def fixtures(replay, image):
    for filename, digest in LOCK.items():
        need(sha_file(inside(replay, filename)) == digest, f'{filename} 与冻结负载不符')
    need(is_sha(image) and any(row['verb'] == 'b' and row['payload']['id'] == image
                              for row in json_lines(replay / 'W3.jsonl')), '图片不属于冻结 W3')
    path = inside(replay, image)
    with path.open('rb') as stream:
        header = stream.read(24)
    need(header == b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x08\x00\x00\x00\x08\x00'
         and sha_file(path) == image, '冻结图片摘要或尺寸不符')
    initial = {}
    tail = b''
    points = {}
    sequence = []
    with (replay / 'W2.jsonl').open('rb') as stream:
        for line in stream:
            event = decode(line)
            if event['verb'] != 'f':
                continue
            frame = event['payload']
            seq = frame['s']
            if seq <= 101:
                initial.update((op[1], op[4]['p']['text'].encode()) for op in frame['ops'] if op[4]['k'] == 'md')
                if seq != 101:
                    continue
                tail = bytearray(initial['m10000'])
                size = sum(map(len, initial.values())) - len(tail)
            else:
                sequence.append(sha(line))
                # 冻结第 900 增量在同帧将刚追加尾段替换为修订文本。
                tail.extend(frame['ops'][-1][-1].encode())
            if seq in (101, 1001, 1901):
                points[seq] = dict(messages=len(initial), bytes=size + len(tail),
                                   anchors=dict(m1=sha(initial['m1']), m5000=sha(initial['m5000']), m10000=sha(tail)))
    selection = sha(b'\n'.join(initial[f'm{i}'] for i in range(4900, 5101)))
    return points, sequence, selection


def check_display(display, *, allow_virtual_diagnostic=False):
    numerator, denominator = display['refresh']
    width, height = display['pixels']
    virtual_ok = display['virtual'] is False or (allow_virtual_diagnostic and display['virtual'] is True)
    need(display['source'] == 'QueryDisplayConfig' and text(display['target'])
         and display['remote'] is False and virtual_ok and type(display['vrr']) is bool,
         '需要本机原生窗口的实际显示模式')
    integer(numerator, '刷新率分子', 1)
    integer(denominator, '刷新率分母', 1)
    integer(width, '显示器宽度', 1)
    integer(height, '显示器高度', 1)


def time_range(value, label, start, stop, minimum=0):
    a, b = (integer(x, label, 1) for x in value)
    need(start <= a < b <= stop and b - a >= minimum, f'{label} 时间窗不完整')
    return a, b


def same(row, expected):
    return all(row.get(k) == value for k, value in expected.items())


def strictly(times, label):
    need(all(a < b for a, b in zip(times, times[1:])), f'{label} 时间乱序或重复')


def ranks(values):
    values = sorted(values)
    need(bool(values), '无时间样本')
    return dict(count=len(values), p95_ms=values[(95*len(values)+99)//100-1],
                p99_ms=values[(99*len(values)+99)//100-1], max_ms=values[-1])


class Presents:
    def __init__(self, path, pid, swapchain, hz):
        self.hz = hz
        self.submitted = {}
        self.dropped = []
        self.shown = []
        required = {'Application', 'ProcessID', 'SwapChainAddress', 'QPCTime', 'Dropped',
                    'PresentMode', 'msUntilDisplayed', 'msBetweenDisplayChange'}
        with path.open(encoding='utf-8-sig', newline='') as stream:
            reader = csv.DictReader(stream)
            need(reader.fieldnames and required <= set(reader.fieldnames)
                 and len(set(reader.fieldnames)) == len(reader.fieldnames), '缺 PresentMon 原始 QPC/显示列')
            for row in reader:
                need(None not in row and None not in row.values(), 'PresentMon 行不完整')
                if int(row['ProcessID']) != pid or int(row['SwapChainAddress'], 16) != swapchain:
                    continue
                qpc = integer(int(row['QPCTime']), 'QPCTime', 1)
                need(row['Application'].lower() == 'rune-window.exe' and row['Dropped'] in {'0', '1'}
                     and qpc not in self.submitted, 'PresentMon 进程身份、丢帧标记或 QPC 无效')
                if row['Dropped'] == '1':
                    self.submitted[qpc] = None
                    self.dropped.append(qpc)
                    continue
                latency = Decimal(row['msUntilDisplayed'])
                delta = Decimal(row['msBetweenDisplayChange'])
                need(latency.is_finite() and latency > 0 and delta.is_finite() and delta >= 0
                     and row['PresentMode'].startswith(('Hardware:', 'Hardware Composed:', 'Composed:')),
                     'PresentMon 无有效系统显示时刻')
                displayed = qpc + round(latency * hz / 1000)
                self.submitted[qpc] = displayed
                self.shown.append((displayed, qpc, delta))
        self.shown.sort()
        self.times = [row[0] for row in self.shown]
        need(len(self.shown) >= 2, '未找到目标窗口交换链的实际显示帧')
        strictly(self.times, '显示帧')
        measured_sum = delta_sum = Decimal(0)
        for (before, _, _), (after, _, delta) in zip(self.shown, self.shown[1:]):
            measured = Decimal((after-before)*1000) / hz
            need(abs(measured - delta) <= DISPLAY_TOLERANCE_MS, '显示序列缺行或与系统帧间隔不符')
            measured_sum += measured
            delta_sum += delta
        drift_limit = max(DISPLAY_TOLERANCE_MS, Decimal(len(self.shown)) * Decimal('0.1'))
        need(abs(measured_sum - delta_sum) <= drift_limit, '显示帧间隔累计漂移超限')

    def display_time(self, qpc):
        row = self.submitted.get(qpc)
        need(row is not None, '帧未实际显示，不能当作显示证据')
        return row

    def span(self, start, end):
        # 两端取包含边界的完整间隔，不能把长卡顿剪在计量窗之外。
        first = bisect_right(self.times, start) - 1
        last = bisect_left(self.times, end)
        need(first >= 0 and last < len(self.times) and last > first, '系统呈现未覆盖完整 60 秒运动段')
        return self.shown[first:last+1]

    def cadence(self, start, end):
        times = [row[0] for row in self.span(start, end)]
        gaps = [b-a for a, b in zip(times, times[1:])]
        result = ranks([gap*1000/self.hz for gap in gaps])
        return dict(result, over_50_ms=sum(gap*1000 > 50*self.hz for gap in gaps),
                    dropped=sum(start <= qpc < end for qpc in self.dropped),
                    passed=result['p95_ms'] <= 18 and result['p99_ms'] <= 34)


def displayed_content(rows, frames, events):
    """按窗口帧序号核对内容，延迟只取系统呈现时间。"""
    observed, submissions = {}, {}
    previous_seq, previous_time = -1, 0
    for row in rows:
        present = integer(row['present_qpc'], '帧内容对应的呈现 QPC', 1)
        displayed = frames.display_time(present)
        seq = integer(row['seq'], '原生窗口帧序号')
        need(seq > previous_seq and displayed > previous_time, '帧内容重复或与系统呈现顺序不符')
        previous_seq, previous_time = seq, displayed
        submissions[seq] = present
        observed[present] = row
    need(observed, '没有可对应系统呈现的实景帧')

    # 回调可乱序；同一窗口的 draw 和 present 必须按 seq 配对。
    seen = {'draw': set(), 'present': set()}
    tolerance = math.ceil(DISPLAY_TOLERANCE_MS * frames.hz / 1000)
    for event in events:
        kind = event['kind']
        if event.get('window') != 'main' or kind not in seen:
            continue
        seq = integer(event['seq'], '原生事件帧序号')
        if seq not in submissions:
            continue
        stamp = event['t']
        need(seq not in seen[kind] and type(stamp) in (float, int) and math.isfinite(stamp) and stamp > 0,
             f'主窗口 {kind} 时间缺失、重复或无效')
        seen[kind].add(seq)
        at = round(stamp * frames.hz)
        present = submissions[seq]
        if kind == 'present':
            need(at >= present and abs(at - frames.display_time(present)) <= tolerance,
                 '主窗口同序号的呈现时间与系统显示不符')
            continue
        need(0 < at <= present, '主窗口绘制晚于该帧提交')
        row = observed[present]
        if 'editor' in row:
            draft, composition = editor_state(row)
            need(event['editor'] is True and event['revision'] == len(draft)
                 and event['composing'] is (composition is not None), '编辑器内容与原生绘制帧不符')
    need(all(len(ids) == len(submissions) for ids in seen.values()), '缺同序号的主窗口绘制或呈现记录')
    return observed


def shown_at(event, frames, vision, **expected):
    if frames is None:
        need('present_qpc' not in event, '纯宿主不应有 UI 呈现证据')
        return event['qpc']
    present = integer(event['present_qpc'], '里程碑呈现 QPC', 1)
    display = frames.display_time(present)
    need(event['qpc'] <= present and present in vision and same(vision[present], expected),
         '实际显示帧没有对应工作负载的可见变化')
    return display


def editor_state(row):
    need(isinstance(row['editor'], str) and (row['composition'] is None or text(row['composition'])),
         '缺可见编辑器文本或预编辑标注')
    return row['editor'], row['composition']


def input_latency(rows, window, frames, vision, start, stop):
    samples, ime = [], {}
    seen = set()
    previous_end = start - 1
    previous_draft = None
    for event in rows:
        system = integer(event['qpc'], '系统输入 QPC', 1)
        handled = integer(event['handled_qpc'], '主线程输入 QPC', 1)
        need(start <= system <= handled < stop and previous_end < system
             and text(event['id']) and event['id'] not in seen
             and same(event, {k: window[k] for k in ('pid', 'tid', 'hwnd')}), '输入未对应本轮可见窗口主线程')
        seen.add(event['id'])
        before, after = event['before'], event['after']
        need(isinstance(before, str) and isinstance(after, str), '缺输入前后的实际草稿')
        action = event['kind']
        if action == 'text':
            need(event['source'] == 'keyboard' and after.startswith(before) and len(after) == len(before)+1
                 and (previous_draft is None or before == previous_draft), 'P04 必须是同一草稿上的真实逐键输入')
            initial = (before, None)
            previous_draft = after
        else:
            need(action in {'ime_commit', 'ime_cancel'} and event['source'] == 'tsf'
                 and action not in ime and text(event['composition'])
                 and (after == before if action == 'ime_cancel' else
                      after.startswith(before) and any('\u3400' <= ch <= '\u9fff' for ch in after[len(before):])),
                 '中文组合必须使用 Windows 输入法，并分别验证提交与取消')
            initial = (before, event['composition'])
            previous_draft = None
        i = bisect_left(frames.times, system) - 1
        need(i >= 0 and frames.shown[i][1] in vision and editor_state(vision[frames.shown[i][1]]) == initial,
             '缺输入前一实际显示帧，或文字已出现')
        for j in range(i+1, len(frames.shown)):
            display, present, _ = frames.shown[j]
            need(display < stop and present in vision, '未逐帧记录到对应文字首次显示')
            state = editor_state(vision[present])
            if state == initial:
                continue
            need(state == (after, None) and handled <= present, '首个变化帧与该次主线程输入不符')
            previous_end = display
            delay = (display-system)*1000/frames.hz
            if action == 'text':
                samples.append(delay)
            else:
                ime[action] = delay
            break
        else:
            raise ValueError('没有找到实际显示对应变化的首帧')
    need(len(samples) >= 100 and ime.keys() == {'ime_commit', 'ime_cancel'}, 'P04 普通输入不足 100 次或缺中文合成证据')
    result = ranks(samples)
    return dict(result, ime_ms=ime, passed=result['p95_ms'] <= 50 and result['p99_ms'] <= 100)


def scroll_input(rows, window, hz, start, stop):
    identity = {k: window[k] for k in ('pid', 'tid', 'hwnd')}
    times, directions = [], set()
    for row in rows:
        at = integer(row['qpc'], '滚轮系统 QPC', 1)
        handled = integer(row['handled_qpc'], '滚轮主线程 QPC', 1)
        delta = row['delta']
        need(same(row, identity) and row['source'] == 'win32-wheel' and start <= at <= stop
             and at <= handled and type(delta) is int and delta != 0, '滚动未经过目标窗口的原生主线程')
        times.append(at)
        directions.add(delta > 0)
    strictly(times, '滚轮')
    need(directions == {True, False} and all((b-a)*4 <= hz for a, b in zip([start, *times], [*times, stop])),
         '滚轮事件未持续覆盖整个采样段或未按轨迹往返')


def check_motion(frames, vision, start, stop, phase):
    span = frames.span(start, stop)
    need(all(p in vision and 'motion' in vision[p] for _, p, _ in span), f'{phase} 缺连续运动的实景帧')
    values = [integer(vision[p]['motion'], '运动位置') for _, p, _ in span]
    if phase == 'stream':
        need(values[0] == 0 and values[-1] > 0 and values[-1] <= 1800
             and all(a <= b for a, b in zip(values, values[1:])), '显示内容未跟随流式尾段')
    # 卡顿不剔除。没有一次实际运动则不是本场景，即使交换链仍提交帧。
    need(any(a != b for a, b in zip(values, values[1:])), f'{phase} 实景内容未运动')
    return frames.cadence(start, stop)


def memory_rows(rows, process_roles, origin, hz):
    samples = []
    for row in rows:
        t = row['t']
        need(type(t) in (int, float) and math.isfinite(t) and t >= 0 and type(row['visible']) is bool
             and row['missing'] == [], '进程原始采样异常或有漏记 PID')
        groups = dict(ui=[0]*len(METRICS), host=[0]*len(METRICS))
        keys = set()
        accounts = set()
        for proc in row['rows']:
            identity = (integer(proc['pid'], 'PID', 1), proc['born'])
            role = process_roles.get(identity)
            need(role is not None and identity[0] not in keys, '采样进程未归属或 PID 重复')
            keys.add(identity[0])
            accounts.add(identity)
            for i, metric in enumerate(METRICS):
                value = integer(proc[metric], metric)
                if role in UI:
                    groups['ui'][i] += value
                elif role in HOST:
                    groups['host'][i] += value
        samples.append((origin+round(t*hz), row['visible'], accounts, groups))
    need(samples, '没有 PDH 进程样本')
    strictly([s[0] for s in samples], 'PDH 样本')
    return samples


def stable(samples, beginning, boundary, hz, required, rune):
    times = [s[0] for s in samples]
    first = bisect_left(times, beginning+60*hz)
    need(first < len(times), '等待 60 秒后无稳态样本')
    last = bisect_left(times, times[first]+10*hz)
    need(last < len(times) and times[last] < boundary and (times[first]-beginning-60*hz)*4 <= hz,
         '未在下一次操作前覆盖完整 10 秒稳态段')
    steady = samples[first:last+1]
    keys = steady[0][2]
    gaps = [b[0]-a[0] for a, b in zip(steady, steady[1:])]
    need(len(steady) >= 41 and required <= keys and max(gaps)*4 <= hz
         and all((s[1] or not rune) and s[2] == keys for s in steady)
         and all(sum(s[3]['ui' if rune else 'host']) > 0 for s in steady),
         '稳态焦点、PID 归属或采样间隔异常（需要至少 4 Hz）')
    return steady, dict(samples=len(steady), max_gap_ms=max(gaps)*1000/hz,
                        missed=sum(max(0, round(gap/(.16*hz))-1) for gap in gaps))


def memory_summary(steady, active, group):
    return {metric: dict(steady_bytes=median(s[3][group][i] for s in steady),
                         peak_bytes=max(s[3][group][i] for s in active)) for i, metric in enumerate(METRICS)}


def recovery(checkpoints):
    result = {}
    for metric in METRICS:
        if not all(metric in c['ui'] for c in checkpoints):
            continue
        values = [c['ui'][metric]['steady_bytes'] for c in checkpoints]
        base = values[0]
        growth, limit = values[-1]-base, max(base*.05, 8*MIB)
        steps_rising = sum(a < b for a, b in zip(values, values[1:]))
        rising = steps_rising == len(values) - 1
        rising_fail = rising and growth >= MIB
        result[metric] = dict(values=values, growth_bytes=growth, limit_bytes=limit,
                              continuous_growth=rising,
                              continuous_growth_warning=(rising and not rising_fail) or (not rising and steps_rising >= 3 and growth > MIB),
                              passed=growth <= limit and not rising_fail)
    return result


def validate_w2(w, case, file, fixtures, hz, samples, required, frames, vision):
    points, sequence, selection = fixtures
    load = integer(w['load_qpc'], 'W2 打开 QPC', 1)
    end = case['exit_qpc']
    scroll = time_range(w['scroll'], 'W2 滚动', load, end, 60*hz)
    stream = time_range(w['stream'], 'W2 流式', scroll[1], end, 60*hz)
    need(case['start_qpc'] <= load, 'W2 打开时间早于进程启动')
    first = w['first']
    opened = shown_at(first, frames, vision, anchor=first['anchor'])
    need(first['anchor'] in ('m1', 'm10000') and load <= first['qpc'] <= opened < scroll[0], 'W2 首屏没有显示有效消息')
    route = w['scroll_route']
    need(tuple(r['anchor'] for r in route) == ROUTE, 'W2 未执行冻结滚动轨迹')
    track = [shown_at(r, frames, vision, anchor=r['anchor']) for r in route]
    strictly(track, 'W2 滚动锚点')
    need(scroll[0] <= route[0]['qpc'] <= track[0] <= track[-1] <= scroll[1], 'W2 滚动锚点超出计量段')
    reading = w['reading']
    read_at = shown_at(reading, frames, vision, anchor='m5000')
    need(scroll[1] <= reading['qpc'] <= read_at < stream[0]
         and same(reading, dict(search='消息 05000', hit='m5000', selection_sha256=selection, restored='m10000')),
         'W2 搜索、跨屏选择或还原不符合冻结源文')
    records = list(json_lines(file('stream.jsonl')))
    need(len(records) == len(sequence) == 1800, 'W2 缺 1800 条实际增量')
    sends = [integer(row['send_qpc'], '流式发送 QPC', 1) for row in records]
    acks = [integer(row['ack_qpc'], '流式 ACK QPC', 1) for row in records]
    strictly(sends, 'W2 增量发送')
    strictly(acks, 'W2 增量 ACK')
    for i, (row, send, ack, digest) in enumerate(zip(records, sends, acks, sequence), 1):
        deadline = stream[0] + i*hz//30
        need(same(row, dict(seq=101+i, sha256=digest)) and stream[0] < send <= ack
             and abs(send-deadline)*30 <= hz, f'W2 第 {i} 条增量字节、序号或 30 Hz 轨迹不符')
    stop = integer(w['stop_qpc'], 'W2 停流 QPC', 1)
    need(max(stream[1], acks[-1]) <= stop < end, 'P06 稳态计时早于停流或最终 ACK')
    need(stream[1] - stream[0] <= max(62 * hz, (acks[-1] - stream[0]) + 2 * hz),
         'W2 流式计量窗尾段过长，不得用空闲帧稀释运动段')
    checkpoints = w['checkpoints']
    need([p['seq'] for p in checkpoints] == list(points), 'W2 首、修订、尾检查点不齐')
    for point, earliest, latest in zip(checkpoints, (load, acks[899], acks[-1]), (scroll[0], acks[-1], stop)):
        seq = point['seq']
        need(same(point, points[seq]) and point['anchor'] in point['anchors']
             and (seq == 101 or point['anchor'] == 'm10000'), 'W2 检查点消息、字节、锚点或修订不符')
        fields = dict(anchor=point['anchor'])
        if seq == 1001:
            fields['revision_visible'] = True
        elif seq == 1901:
            fields['motion'] = 1800
        at = shown_at(point, frames, vision, **fields)
        if frames and seq == 1001:
            need(900 <= integer(vision[point['present_qpc']]['motion'], '尾段修订呈现编号') < 1800,
                 '尾段修订不在对应可见窗口的流式画面中')
        need(earliest <= point['qpc'] <= at <= latest, 'W2 检查点不在对应负载时间窗')
    steady, timing = stable(samples, stop, end, hz, required, frames is not None)
    resources = w['resources']
    rows = integer(resources['visible_rows'], '实际可见行')
    count = integer(resources['resident_resources'], '实际驻留资源')
    need(steady[0][0] <= resources['qpc'] <= steady[-1][0]
         and (0 < rows <= 10_000 if frames else rows == count == 0), 'P06 缺稳态实际可见行和驻留资源数')
    active = sampled_span(samples, load, steady[-1][0], hz)
    answer = dict(P06=dict(first_screen_ms=(opened-load)*1000/hz, visible_rows=rows, resident_resources=count,
                           checkpoints=checkpoints, timing=timing, **account(steady, active, frames)))
    if frames:
        answer['P04'] = input_latency(json_lines(file('input.jsonl')), case['window'], frames, vision, read_at, stream[0])
        scroll_input(json_lines(file('scroll.jsonl')), case['window'], hz, *scroll)
        answer['P05'] = dict(scroll=check_motion(frames, vision, *scroll, 'scroll'),
                             stream=check_motion(frames, vision, *stream, 'stream'))
    return answer, (load, steady[-1][0])


def sampled_span(samples, start, stop, hz):
    times = [s[0] for s in samples]
    first = bisect_right(times, start) - 1
    last = bisect_left(times, stop)
    need(0 <= first < last < len(times) and max(b-a for a, b in zip(times[first:last], times[first+1:last+1]))*4 <= hz,
         '未连续采集全负载，不能判定内存峰值')
    return samples[first:last+1]


def account(steady, active, frames):
    result = {'host': memory_summary(steady, active, 'host')}
    if frames:
        result['ui'] = memory_summary(steady, active, 'ui')
    return result


def validate_w4(w, case, points, manifest, hz, samples, required, frames, vision):
    cycles = w['cycles']
    need([c['index'] for c in cycles] == list(range(21)) and text(w['short_root']), 'W4 缺预热或 20 次实际重开')
    short = dict(short_root=w['short_root'], short_sha256=manifest['short_sha256'], open_images=0)
    expected = [('open_long', points[101]), ('scroll', dict(anchor='m5000')),
                ('open_image', dict(image_sha256=manifest['image_sha256'])),
                ('close_image', dict(image_sha256=manifest['image_sha256'])),
                ('close_long', short)]
    checkpoints = []
    initial = w['start_short']
    need(case['start_qpc'] <= initial['qpc'] and same(initial, short), 'W4 预热起点不是锁定的短会话')
    last = shown_at(initial, frames, vision, scene='short', short_root=w['short_root'])
    for i, cycle in enumerate(cycles):
        events = cycle['events']
        need([e['kind'] for e in events] == [kind for kind, _ in expected], 'W4 缺打开/滚动/图片/关闭真实动作')
        for event, (kind, fields) in zip(events, expected):
            qpc = integer(event['qpc'], 'W4 操作 QPC', 1)
            need(last < qpc and same(event, fields), 'W4 对话或图片与冻结负载不符，或尚未关闭就开始下一动作')
            visual = {k: fields[k] for k in ('anchor', 'image_sha256', 'short_root') if k in fields}
            last = shown_at(event, frames, vision, scene=kind, **visual)
            need(last < case['exit_qpc'], 'W4 操作晚于进程退出')
        if i % 5 == 0:
            boundary = cycles[i+1]['events'][0]['qpc'] if i < 20 else case['exit_qpc']
            steady, timing = stable(samples, last, boundary, hz, required, frames is not None)
            active = sampled_span(samples, events[0]['qpc'], steady[-1][0], hz)
            checkpoints.append(dict(index=i, timing=timing, **account(steady, active, frames)))
    result = dict(checkpoints=checkpoints)
    if frames:
        result.update(recovery(checkpoints))
    return {'P08': result}, (initial['qpc'], steady[-1][0])


def window_evidence(rows, window, display, start, stop):
    expected = {k: window[k] for k in ('pid', 'tid', 'hwnd', 'dpi', 'rect')}
    expected.update(foreground=True, visible=True, cloaked=False, minimized=False, occluded=False,
                    target=display['target'], refresh=display['refresh'])
    times = [integer(row['qpc'], '窗口 QPC', 1) for row in rows]
    strictly(times, '窗口记录')
    need(len(times) >= 2 and times[0] <= start <= stop <= times[-1]
         and all(same(row, expected) for row in rows)
         and all(type(row[key]) is bool for row in rows for key in ('foreground', 'visible', 'cloaked', 'minimized', 'occluded')),
         '窗口不在原实体显示器前台，曾失焦/被遮挡或未覆盖负载全段')


def verify_case(evidence, prefix, pair, mode, workload, manifest, binaries, fixtures, display):
    hz = manifest['qpc_hz']
    rune = mode == 'rune'

    def file(name):
        return evidence.file(f'{prefix}/{name}')

    case = json_file(file('case.json'))
    need(same(case, dict(pair=pair, mode=mode, workload=workload, machine=manifest['machine'],
                         package_sha256=manifest['package_sha256']))
         and case['release'] is True and case['isolated'] is True and case['debugger'] is False
         and type(case['cold']) is bool and text(case['profile_id']) and case['exit_code'] == 0
         and case['trace_lost'] == 0 and case['remaining'] == [], '场次配置、原始跟踪或进程退出不合格')
    start, end = time_range((case['start_qpc'], case['exit_qpc']), '场次', 1, sys.maxsize)
    origin = integer(case['sample_origin_qpc'], 'PDH 起始 QPC', 1)
    need(origin <= start, 'PDH 没有覆盖进程启动')
    if f'{prefix}/trace.etl' in evidence.files:
        file('trace.etl')
    native = file('native.log')
    roles = {}
    executable = {'launcher': 'omp-bot.exe', 'rune': 'rune-bin/rune-window.exe', 'cli': 'omp/omp.exe'}
    for row in case['processes']:
        key = (integer(row['pid'], 'PID', 1), row['born'])
        role = row['role']
        need(text(key[1]) and key not in roles and role in UI | HOST | {'reference', 'model'}, '无效进程分类')
        if role in executable:
            need(row['image_sha256'] == binaries[executable[role]], f'实际运行的 {role} 映像与发布包不符')
        roles[key] = role
    labels = list(roles.values())
    required_roles = {'cli', 'launcher', 'rune'} if rune else {'cli', 'reference'}
    need(all(labels.count(role) == 1 for role in required_roles)
         and ('reference' not in labels if rune else not set(labels) & UI), '缺原生 UI 或纯宿主进程对照')
    required = {key for key, role in roles.items() if role in required_roles}
    samples = memory_rows(json_lines(file('samples.jsonl')), roles, origin, hz)
    need(all(s[0] <= end for s in samples) and set().union(*(s[2] for s in samples)) == roles.keys(),
         '样本超出场次或进程分类没有对应原始样本')
    frames = vision = None
    if rune:
        window = case['window']
        pid, _, _ = (integer(window[k], k, 1) for k in ('pid', 'tid', 'hwnd'))
        need((pid, 'rune') in {(pid, role) for (pid, _), role in roles.items()}
             and integer(window['dpi'], '窗口 DPI', 1), '记录的窗口不属于 Rune')
        left, top, right, bottom = (integer(v, '窗口区域') for v in window['rect'])
        width, height = display['pixels']
        need(left < right <= width and top < bottom <= height, '窗口必须完整位于实体目标上')
        swapchain = integer(int(window['swapchain'], 16), '窗口交换链', 1)
        frames = Presents(file('present.csv'), pid, swapchain, hz)
        need(start <= frames.times[0] <= frames.times[-1] < end, '呈现样本超出目标进程的生命周期')
        vision = displayed_content(json_lines(file('vision.jsonl')), frames, json_lines(native))
    else:
        need('window' not in case, '纯宿主加载了窗口')
    work = json_file(file('workload.json'))
    if workload == 'w2':
        result, span = validate_w2(work, case, file, fixtures, hz, samples, required, frames, vision)
    else:
        result, span = validate_w4(work, case, fixtures[0], manifest, hz, samples, required, frames, vision)
    if rune:
        windows = list(json_lines(file('windows.jsonl')))
        window_evidence(windows, case['window'], display, *span)
        need(start <= windows[0]['qpc'] <= windows[-1]['qpc'] <= end, '窗口记录超出目标进程生命周期')
    return case, roles.keys(), result


def spread(values):
    return dict(values=values, min=min(values), max=max(values), median=median(values))


def aggregate(pairs):
    need(len(pairs) >= 7, '至少一轮预热及六组正式配对')
    scored = [dict(pair['rune-w2'], **pair['rune-w4']) for pair in pairs[1:]]
    p04 = [r['P04'] for r in scored]
    p05 = [r['P05'] for r in scored]
    p06 = spread([r['P06']['ui']['private_ws']['steady_bytes'] for r in scored])
    p08 = [r['P08'] for r in scored]
    return dict(P04=dict(p95_ms=spread([r['p95_ms'] for r in p04]), p99_ms=spread([r['p99_ms'] for r in p04]),
                        max_ms=spread([r['max_ms'] for r in p04]), passed=all(r['passed'] for r in p04)),
                P05=dict(**{phase: {key: spread([r[phase][key] for r in p05])
                                   for key in ('p95_ms', 'p99_ms', 'max_ms', 'over_50_ms')}
                            for phase in ('scroll', 'stream')},
                         passed=all(r['scroll']['passed'] and r['stream']['passed'] for r in p05)),
                P06=dict(steady_bytes=p06, first_screen_ms=spread([r['P06']['first_screen_ms'] for r in scored]),
                         peak_bytes=spread([r['P06']['ui']['private_ws']['peak_bytes'] for r in scored]),
                         passed=p06['median'] <= 200*MIB),
                P08=dict(**{metric: spread([r[metric]['growth_bytes'] for r in p08]) for metric in METRICS[:2]},
                         passed=all(r[k]['passed'] for r in p08 for k in METRICS[:2])))


def replay_digest(replay):
    """绑定冻结 W2/W3 回放目录的实际文件摘要。"""
    entries = [(name, sha_file(inside(replay, name))) for name in sorted(LOCK)]
    return sha(json.dumps(entries, separators=(',', ':')).encode('utf-8'))


def _rank_passed(row, p95_limit, p99_limit):
    if 'p95_ms' in row and 'p99_ms' in row:
        return bool(row.get('passed')) and row['p95_ms'] <= p95_limit and row['p99_ms'] <= p99_limit
    return bool(row.get('passed'))


def _recovery_passed(row):
    if 'growth_bytes' in row and 'limit_bytes' in row:
        rising = bool(row.get('continuous_growth'))
        return (bool(row.get('passed')) and row['growth_bytes'] <= row['limit_bytes']
                and not (rising and row['growth_bytes'] >= MIB))
    return bool(row.get('passed'))


def pair_budget_passed(pair):
    w2, w4 = pair['rune-w2'], pair['rune-w4']
    return (_rank_passed(w2['P04'], 50, 100)
            and _rank_passed(w2['P05']['scroll'], 18, 34)
            and _rank_passed(w2['P05']['stream'], 18, 34)
            and all(_recovery_passed(w4['P08'][metric]) for metric in METRICS[:2]))


def _atomic_json(path, payload):
    tmp = path.with_name(f'{path.name}.tmp')
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    tmp.replace(path)


def _open_resume(resume_dir, identity):
    resume_dir.mkdir(parents=True, exist_ok=True)
    state_path = resume_dir / 'state.json'
    if state_path.exists():
        saved = json_file(state_path)
        need(saved == identity, 'resume 目录与当前 manifest/package/replay 或诊断模式不匹配')
    else:
        existing = sorted(p.name for p in resume_dir.glob('pair-*.json'))
        need(not existing, 'resume 目录缺少 state.json，拒绝复用未签名轮次')
        _atomic_json(state_path, identity)


def _load_resumed_pair(path, index, identity):
    record = json_file(path)
    need(record.get('pair') == index and record.get('manifest_sha256') == identity['manifest_sha256']
         and record.get('package_sha256') == identity['package_sha256']
         and record.get('replay_sha256') == identity['replay_sha256']
         and record.get('diagnostic') == identity['diagnostic'],
         f'第 {index} 对 resume 记录摘要或模式不匹配')
    need(record.get('verified') is True, f'第 {index} 对此前校验失败，--resume 禁止重试')
    pair = record['result']
    if index >= 1:
        need(record.get('budget_passed') is True and pair_budget_passed(pair),
             f'第 {index} 对此前未通过预算，--resume 禁止重试')
    return record


def verify(root, package, replay, *, allow_virtual_diagnostic=False, resume_dir=None):
    evidence = Evidence(root)
    m = evidence.manifest
    need(m['schema'] == 'm2-perf-v2' and m['platform'] == 'windows-x64'
         and text(m['operator']) and text(m['authorization_id']), '缺 Windows x64 正式协议或现场前台授权记录')
    integer(m['qpc_hz'], '原机 QPF', 1)
    need(all(text(m['machine'][k]) for k in ('host', 'boot', 'driver', 'power', 'fonts', 'config')),
         '机器、驱动、电源、字体或测量配置未锁定')
    need(text(evidence.file('authorization.txt').read_text(encoding='utf-8')), '缺现场授权原始记录')
    package_sha256, binaries = package_inventory(package)
    need(package_sha256 == m['package_sha256'], '本次成绩不属于指定原生发布包')
    display = json_file(evidence.file('display.json'))
    raw_display = evidence.file('display.raw').read_text(encoding='utf-8', errors='replace')
    need(re.search(r'(?:querydisplayconfig|displayconfig)', raw_display, re.I),
         'display.raw 缺少 QueryDisplayConfig 原始标识')
    check_display(display, allow_virtual_diagnostic=allow_virtual_diagnostic)
    short = json_file(evidence.file('short.json'))['messages']
    need(evidence.files['short.json'] == m['short_sha256'] and [m['role'] for m in short] == ['user', 'assistant']
         and all(text(m['text']) for m in short), '缺冻结的已完成短对话')
    frozen = fixtures(replay, m['image_sha256'])
    diagnostic = bool(allow_virtual_diagnostic)
    identity = dict(schema=RESUME_SCHEMA, manifest_sha256=evidence.manifest_sha256,
                    package_sha256=package_sha256, replay_sha256=replay_digest(replay),
                    diagnostic=diagnostic)
    if resume_dir is not None:
        _open_resume(resume_dir, identity)
    pairs, sessions, profiles, processes = [], [], set(), set()
    reused_pairs = []
    last_exit = 0
    shape = None
    for i in range(integer(m['pairs'], '配对轮次', 7)):
        cache_path = resume_dir / f'pair-{i}.json' if resume_dir is not None else None
        if cache_path is not None and cache_path.exists():
            cached = _load_resumed_pair(cache_path, i, identity)
            pair_profiles = set(cached['profiles'])
            pair_processes = {(pid, born) for pid, born in cached['processes']}
            pair_shape = (cached['shape'][0], tuple(cached['shape'][1]))
            need(last_exit < cached['first_start_qpc'] and not profiles.intersection(pair_profiles)
                 and not processes.intersection(pair_processes), '未按纯宿主在前独立配对，或复用了进程/配置/缓存')
            if shape is None:
                shape = pair_shape
            need(pair_shape == shape, '轮次之间 DPI、尺寸或窗口位置变化')
            need(set(cached['used']) <= evidence.files.keys(), 'resume 缓存引用了不在当前清单内的文件')
            need(all(name.startswith(f'{i}-') for name in cached['used']), 'resume 缓存引用了不属于本轮次的文件')
            for name in cached['used']:
                evidence.file(name)
            last_exit = cached['last_exit_qpc']
            profiles.update(pair_profiles)
            processes.update(pair_processes)
            pairs.append(cached['result'])
            sessions.append(cached['session'])
            reused_pairs.append(i)
            continue
        pair, session = {}, {}
        pair_profiles, pair_processes = set(), set()
        pair_first_start = None
        pair_shape = None
        used_before = set(evidence.used)
        try:
            for mode in ('reference', 'rune'):
                for workload in ('w2', 'w4'):
                    name = f'{mode}-{workload}'
                    prefix = f'{i}-{name}'
                    try:
                        case, keys, pair[name] = verify_case(evidence, prefix, i, mode, workload, m, binaries, frozen, display)
                        need(last_exit < case['start_qpc'] and case['profile_id'] not in profiles
                             and not processes.intersection(keys), '未按纯宿主在前独立配对，或复用了进程/配置/缓存')
                        if pair_first_start is None:
                            pair_first_start = case['start_qpc']
                        last_exit = case['exit_qpc']
                        profiles.add(case['profile_id'])
                        processes.update(keys)
                        pair_profiles.add(case['profile_id'])
                        pair_processes.update(keys)
                        session[name] = {'cold': case['cold'], 'evidence': prefix}
                        if mode == 'rune':
                            dims = (case['window']['dpi'], tuple(case['window']['rect']))
                            if shape is None:
                                shape = dims
                            need(dims == shape, '轮次之间 DPI、尺寸或窗口位置变化')
                            pair_shape = dims
                    except (ValueError, KeyError, IndexError, TypeError, OSError, OverflowError, InvalidOperation, csv.Error) as exc:
                        raise ValueError(f'{prefix}: {exc}') from exc
        except (ValueError, KeyError, IndexError, TypeError, OSError, OverflowError, InvalidOperation, csv.Error) as exc:
            if cache_path is not None:
                _atomic_json(cache_path, dict(pair=i, verified=False, budget_passed=False, error=str(exc),
                                              manifest_sha256=identity['manifest_sha256'],
                                              package_sha256=identity['package_sha256'],
                                              replay_sha256=identity['replay_sha256'],
                                              diagnostic=diagnostic))
            raise
        if cache_path is not None:
            _atomic_json(cache_path, dict(pair=i, verified=True, budget_passed=pair_budget_passed(pair),
                                          manifest_sha256=identity['manifest_sha256'],
                                          package_sha256=identity['package_sha256'],
                                          replay_sha256=identity['replay_sha256'],
                                          diagnostic=diagnostic,
                                          result=pair, session=session,
                                          first_start_qpc=pair_first_start, last_exit_qpc=last_exit,
                                          profiles=sorted(pair_profiles),
                                          processes=sorted([pid, born] for pid, born in pair_processes),
                                          shape=[pair_shape[0], list(pair_shape[1])],
                                          used=sorted(evidence.used - used_before)))
        pairs.append(pair)
        sessions.append(session)
    need(evidence.used == evidence.files.keys(), '证据清单包含未核验场次或文件，不能忽略异常样本')
    review = ('仅作虚拟显示诊断，不可作为正式实体显示器 G4 放行依据；正式验收仍须实体显示及 G5 人工复核'
              if diagnostic else '须由 G5 人工复核真机截图、系统呈现、窗口/输入来源与授权')
    output = dict(scores=aggregate(pairs), rounds=pairs, sessions=sessions, warmup_pair=0,
                  package_sha256=m['package_sha256'], manifest_sha256=evidence.manifest_sha256,
                  display=display, diagnostic=diagnostic, manual_review=review)
    if resume_dir is not None:
        output['reused_pairs'] = reused_pairs
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', nargs='?', type=Path)
    parser.add_argument('--package', type=Path, help='本次采样的原生发行包目录')
    parser.add_argument('--replay', type=Path, help='冻结 W2/W3 回放目录')
    parser.add_argument('--foreground', action='store_true', help='确认采集时已有明确前台授权；不操作当前桌面')
    parser.add_argument('--allow-virtual-diagnostic', action='store_true',
                        help='允许 virtual=true 仅作诊断输出（结果标记 diagnostic=true，不可用于正式 G4）')
    parser.add_argument('--resume', type=Path, help='复用匹配摘要且已通过校验与预算的配对摘要目录；不重试失败轮次')
    parser.add_argument('--protocol', action='store_true', help='打印外部采集与档案协议')
    args = parser.parse_args()
    if args.protocol:
        print(PROTOCOL)
        return 0
    if not args.foreground or not all((args.evidence, args.package, args.replay)):
        parser.error('正式核验需要 --foreground、证据目录、--package 和 --replay；先用 --protocol 查看现场要求')
    try:
        resume_dir = args.resume.resolve() if args.resume is not None else None
        result = verify(*(p.resolve(strict=True) for p in (args.evidence, args.package, args.replay)),
                        allow_virtual_diagnostic=args.allow_virtual_diagnostic, resume_dir=resume_dir)
    except (ValueError, KeyError, IndexError, TypeError, OSError, OverflowError, InvalidOperation, csv.Error) as exc:
        print(f'M2 证据不可计分：{exc}', file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
    if result.get('diagnostic'):
        return 3
    return 0 if all(row['passed'] for row in result['scores'].values()) else 1


if __name__ == '__main__':
    sys.exit(main())
