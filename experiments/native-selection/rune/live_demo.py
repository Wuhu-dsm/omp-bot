"""显式启动的临时 Rune 单对话。只记录计数，真实正文和授权只留在本轮隔离环境。"""
import json
import queue
import re
import shutil
import tempfile
from contextlib import closing
from pathlib import Path

from agents import has_input
from harness import Lab
from live_flow import Interact
from native_window import Desktop
from ownership_test import captured
from rpc_driver import RpcDriver
from workflow_idle import cleanup
from workflow_live import Flow, save

TRIGGER = '演示审批'
BODY = '本次写入由本地演示审批允许。'
FLAGS = ('--approval-mode', 'always-ask', '--tools', 'write', '--no-extensions',
         '--no-skills', '--no-context-files', '--no-prewalk', '--no-rules', '--no-lsp', '--no-title')
CONFIG = """input:
  bareExitOnEmptySession: false
  bareSlashCommands: false
  continueShortcuts: []
spelling:
  autocomplete: "off"
composer:
  predictions: false
"""


class DemoDriver(RpcDriver):
    def env(self):
        # 现有宿主的测试默认期限为 90 秒。让本窗口的关闭动作决定何时断开。
        return dict(super().env(), WIN_PROOF_TIMEOUT_SECS=str(2**32 - 1))


def plain(text):
    """仅此演示阻止进入本地命令、队列、代理和自动文件读取。普通邮箱和变量仍是正文。"""
    value = re.sub(r'^[\s\ufeff]+', '', text)
    return bool(value and not value.startswith(('/', '!', '->', '=>', 'agent://'))
                and not re.match(r'(?:\${1,2}[ \t\r\n]|\?(?!\?).)', value, re.S)
                and not re.search(r"""(?:^|[\s\ufeff([{<"'\x60])@[^\s@]""", value))


def reply(request):
    """回环模型只提供固定工具调用。是否执行和实际结果都由 OMP 确定。"""
    if request['messages'][-1]['role'] == 'tool':
        return '本次审批流程已结束，可以继续对话。'
    if request.get('tools') and has_input(request, TRIGGER):
        return 'write', dict(path='demo.txt', content=BODY)
    return '收到。这是本机的回环回复。发送“演示审批”可以试用一次临时文件写入。'


def take(desktop):
    """保留 Desktop.wait 期间到达的意图和关闭通知，按实际到达顺序只读一次。"""
    while True:
        if desktop.saved:
            row = desktop.saved.pop(0)
        else:
            try:
                row = desktop.events.get_nowait()
            except queue.Empty:
                return None
        if row is None or row['kind'] == 'error':
            raise RuntimeError('窗口连接中断')
        if row.get('window') != 'main':
            continue
        if row['kind'] == 'state':
            desktop.state['main'] = row
        if row['kind'] in ('intent', 'closed'):
            return row


def answers(h):
    """只取原生回复节点，排除用户消息和工具显示。"""
    items = {}
    for key, n in h.nodes.items():
        if n['k'] != 'md' or not n['p'].get('text'):
            continue
        parent = h.nodes.get(n.get('parent'))
        while parent:
            if parent['p'].get('role') in ('omp.thinking', 'omp.thinking.live', 'omp.thinking.extension'):
                break
            if parent['p'].get('role') == 'omp.assistant':
                items[key] = n['p']['text']
                break
            parent = h.nodes.get(parent.get('parent'))
    return items


def prompt(h):
    return any(n['p'].get('actions', {}).get('click') in ('approve', 'deny')
               for n in h.nodes.values())


def permitted(h, row):
    """原授权和原目标均须匹配。不要用新的绑定补填意图。"""
    event, grant = row['event'], row['binding']
    if (grant != h.grant or grant['window'] != 'main' or row['window'] != 'main'
            or event.get('sf') != h.sf or event.get('target') is not None):
        return False
    if event.get('ev') == 'send':
        return (not grant['approval'] and h.editor() and event['id'] == h.editor()
                and plain(event['text']))
    if event.get('ev') == 'action' and grant['approval'] and event['act'] in ('approve', 'deny'):
        node = h.nodes.get(event['id'])
        return node and node['p'].get('actions', {}).get('click') == event['act']
    return False


def submit(h, ui, row, status, counts):
    """提交一次并等待上游回显。若窗口先关闭，停止操作，由退出流程核对最终记录。"""
    d = ui.d
    h.bind()
    grant = row['binding']
    if not permitted(h, row):
        d.apply('ack', binding=grant, blocked=True)
        ui.bind(h, sync=False)
        counts['blocked'] += 1
        status('blocked')
        return True
    event = row['event']
    before, start = answers(h), len(h.lab.requests)
    h.raw(captured(grant, event))

    closed = False

    def closing_now():
        nonlocal closed
        update = take(d)
        if update:
            if update['kind'] != 'closed':
                raise RuntimeError('等待回显时收到另一条意图')
            closed = True
        return closed

    def observed():
        closing_now()
        if len(h.lab.requests) <= start:
            return None
        if event['ev'] == 'send' and prompt(h):
            return 'approval'
        if not prompt(h) and h.editor() and any(before.get(k) != v for k, v in answers(h).items()):
            return 'reply'
        return None

    phase = h.wait(observed, timeout=30)
    if phase == 'approval' and not closed:
        # OMP 的 APPROVE_ARM_MS 是 500。先等上游允许点击，不能重试过早提交的操作。
        h.pump(0.5)
    h.bind(lambda g: bool(g['approval']) == (phase == 'approval'))
    if closing_now():
        return False
    d.apply('ack', binding=grant)
    bound = ui.bind(h, sync=False)
    if bound['readonly']:
        raise RuntimeError('输入已失效')
    if event['ev'] == 'send':
        counts['sent'] += 1
    else:
        counts['approved' if event['act'] == 'approve' else 'denied'] += 1
        d.command('editor')
    status(phase)
    return True


def smoke_run(h, ui, folder, status, counts):
    """只在烟测模式向本次 HWND 定向发字符和点击，手动演示永不调用。"""
    d = ui.d

    def screen(name, approval):
        d.painted(d.tag, condition=lambda s: s['approval'] == approval and
                  (s['approve'] and s['deny'] if approval else s['editor']))
        shutil.copyfile(d.shot(name), folder / (name + '.png'))

    def send(text):
        assert ui.text(text) == text
        assert submit(h, ui, ui.submit(h), status, counts)

    send('你好，Rune')
    screen('dialog', False)
    for act in ('deny', 'approve'):
        send(TRIGGER)
        screen('prompt-' + act, True)
        assert submit(h, ui, ui.choose(h, act), status, counts)
        screen('after-' + act, False)
        target = h.lab.cwd / 'demo.txt'
        if act == 'deny':
            assert not target.exists()
        else:
            assert target.read_text(encoding='utf8').strip() == BODY
    send('审批之后继续对话')
    screen('continued', False)
    from native_package import runtime
    runtime(d)
    assert (counts['sent'], counts['approved'], counts['denied'], counts['blocked']) == (4, 1, 1, 0)
    ui.close_view()


def interact(h, exe, folder, status, counts):
    env = {'OMP_DEMO': '1'}
    if not counts['smoke']:
        env['OMP_FOCUS'] = '1'
    with Desktop(exe, h.lab.root / 'window', env=env) as desktop:
        desktop.ready()
        ui = Interact(desktop)
        current = ui.bind(h)
        desktop.painted(current['tag'], condition=lambda s: s['editor'] and not s['readonly'])
        desktop.apply('editor')
        status('ready')
        if counts['smoke']:
            smoke_run(h, ui, folder, status, counts)
        else:
            while True:
                n = len(h.frames)
                h.pump(0.025)
                if h.proc.poll() is not None:
                    raise RuntimeError('宿主提前退出')
                if len(h.frames) != n:
                    h.bind()
                    ui.bind(h, sync=False)
                row = take(desktop)
                if row and (row['kind'] == 'closed' or not submit(h, ui, row, status, counts)):
                    break
    if Path(desktop.profile.name).exists():
        raise RuntimeError('临时窗口目录未回收')


def evidence(h, counts):
    """只对原生日志和临时文件做计数。原始内容不进入输出目录。"""
    paths = list(h.lab.sessions.glob('*.jsonl'))
    if len(paths) > 1:
        raise RuntimeError('不应出现第二根会话')
    rows = [json.loads(line) for path in paths for line in path.read_text(encoding='utf8').splitlines()]
    answers = [r['data'] for r in rows if r.get('customType') == 'tool_approval_resolved']
    tools = [r['message'] for r in rows if r.get('message', {}).get('role') == 'toolResult']
    users = sum(r.get('message', {}).get('role') == 'user' for r in rows)
    writes = sum(not r['isError'] for r in tools)
    assert all(r['toolName'] == 'write' for r in tools)
    approved = {r['toolCallId'] for r in answers if r['approved']}
    assert all(r['toolCallId'] in approved for r in tools if not r['isError'])
    assert not writes or (h.lab.cwd / 'demo.txt').read_text(encoding='utf8').strip() == BODY
    assert h.acks == [(f['sf'], f['s']) for f in h.frames]
    if counts['smoke']:
        assert users == 4 and [r['approved'] for r in answers] == [False, True]
        assert [r['toolCallId'] for r in tools] == [r['toolCallId'] for r in answers]
        assert [r['isError'] for r in tools] == [True, False] and writes == 1
        assert [p.name for p in h.lab.cwd.glob('*.txt')] == ['demo.txt']
    counts.update(users=users, writes=writes, frames=len(h.frames), acks=len(h.acks))


def stop_pending(h):
    """只在临时演示退出且原审批仍然挂载时中断本轮，不替用户决定审批。"""
    if not h.grant['approval'] or not prompt(h):
        return
    previous = h.grant
    if h.call({'op': 'binding'})['binding'] != previous:
        return
    for role in ('omp.composer.stop', 'omp.working.stop'):
        for key, node in h.nodes.items():
            props = node['p']
            if props.get('role') == role and props.get('actions', {}).get('click') == 'interrupt':
                h.raw(captured(previous, dict(ev='action', sf=h.sf, id=key, act='interrupt')))
                h.wait(lambda: not prompt(h), timeout=5)
                return


def run_host(lab, host, exe, folder, status, counts):
    (lab.agent / 'config.yml').write_text(CONFIG, encoding='utf8')
    with closing(DemoDriver()) as driver:
        directory = lab.root / 'host'
        directory.mkdir()
        h = Flow(lab, host, directory, driver, None, FLAGS)
        try:
            with h:
                h.connect()
                status('opening')
                interact(h, exe, folder, status, counts)
                status('closing')
                stop_pending(h)
                h.proc.stdin.close()
        except Exception:
            # 若发送时连接丢失，只查询现有会话记录，保留初始故障。
            try:
                evidence(h, counts)
            except (AssertionError, KeyError, OSError, ValueError):
                counts['reconciled'] = False
            else:
                counts['reconciled'] = True
            raise
        finally:
            if hasattr(h, 'observed'):
                counts['remaining'] = len(h.observed['remaining'])
                cleanup(h)
                counts['remaining'] = len(h.observed['remaining'])
        assert h.check_exit(True) == h.ready_sample['root']
        evidence(h, counts)


def demo(host: Path, exe: Path, folder: Path, *, smoke=False, on_status=None):
    """手动演示仅在用户关闭时返回。失败不回显原生事件、日志、文件路径或异常正文。"""
    if not __debug__:
        raise RuntimeError('演示必须保留宿主验证断言')
    folder = Path(folder).resolve()
    if any(p.drive.lower() != 'd:' for p in (folder, Path(tempfile.gettempdir()).resolve())):
        raise ValueError('演示需要 D 盘输出与临时目录')
    folder.mkdir(parents=True, exist_ok=True)
    counts = dict(smoke=bool(smoke), sent=0, approved=0, denied=0, blocked=0, remaining=None)

    def status(phase):
        counts['phase'] = phase
        if on_status:
            on_status(counts.copy())

    lab = None
    try:
        status('starting')
        with Lab(reply) as lab:
            run_host(lab, host, exe, folder, status, counts)
        if lab.root.exists():
            raise RuntimeError('会话临时目录未回收')
        counts['clean'] = True
        status('closed')
    except (Exception, KeyboardInterrupt) as error:
        counts.update(failed_at=counts.get('phase'), error=type(error).__name__,
                      clean=bool(lab and not lab.root.exists() and counts['remaining'] == 0),
                      phase='failed')
        save(folder / 'demo.json', counts)
        if on_status:
            on_status(counts.copy())
        message = '临时演示结束异常，未自动重发。'
        if counts['remaining']:
            message += f"检测到 {counts['remaining']} 个宿主进程仍未退出。"
        if not counts['clean']:
            message += '请检查本次临时环境的回收情况。'
        raise RuntimeError(message) from None
    save(folder / 'demo.json', counts)
    return counts.copy()
