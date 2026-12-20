"""受保护的原生窗口动作。界面只返回操作意图，当前绑定和实际 OMP 结果分开核对。"""
import hashlib
import json
from contextlib import closing

from agents import has_input
from approval import reply
from harness import Lab
from ownership_test import captured, counts, journal
from rpc_driver import RpcDriver
from workflow_idle import cleanup
from workflow_live import Flow, save, session

LATE = '旧窗口待发'
REFUSED = '失权窗口禁止发送'


def hold(h):
    """窗口捕获意图后即本地取消。旧包保留原根、授权代次和目标控件，不得重新绑定。"""
    grant, surface, editor = h.grant, h.sf, h.ready()
    value = h.notify('capture', text=LATE) if h.ui is not None else LATE
    assert value == LATE
    return captured(grant, dict(ev='send', sf=surface, id=editor, text=value))


def transfer(h, window):
    """只允许当前写窗口交接，交接前的授权不能取回输入权。"""
    previous = h.grant
    now = h.transfer(window)
    assert (now['root'], now['host']) == (previous['root'], previous['host'])
    assert now['epoch'] != previous['epoch'] and now['window'] == window
    assert 'error' in h.call(dict(op='transfer', binding=previous, next=previous['window']))
    h.notify('transfer', window=window)
    return now


def refresh(h):
    """用原生 gone 重建，会话不变，授权轮换。旧文本、粘贴和回车都不得生效。"""
    old = hold(h)
    paste = captured(h.grant, '\x1b[200~失效粘贴\x1b[201~', 'raw')
    h.rebuild()
    h.wait(h.editor)
    h.notify('refresh')
    h.reject(old, paste)
    assert not h.nodes[h.editor()]['p'].get('text')
    return h.grant


def deliver(h, text, name, *, enter=False):
    """核对新请求和新显示的正文，不能用上一轮遗留的 pong 代替本轮回复。"""
    def replies():
        return sum(n['k'] == 'md' and n['p'].get('text') == 'pong' for n in h.nodes.values())

    previous = replies()
    if enter:
        h.input('enter', '\r')
    else:
        h.input('send', text)
    h.wait(lambda: any(has_input(r, text) for r in h.lab.requests))
    h.wait(lambda: h.message(text) and replies() == previous + 1 and h.editor())
    h.pump(0.4)
    assert not h.nodes[h.editor()]['p'].get('text')
    h.snapshot(name, root=h.grant['root'], window=h.grant['window'], text=text)


def switching(exe, folder, ui):
    """F02、F08。先切根和切回，再刷新、移交、带原草稿提交并交还。"""
    first, fresh, back, draft, after, returned = (
        '原会话标记', '当前会话验证', '返回后发送', '接手窗口的草稿', '刷新后发送', '交还主窗后发送')
    texts = [first, fresh, back, draft, after, returned, LATE, REFUSED, '失效粘贴']
    with Lab() as lab:
        with session(lab, exe, folder, ui) as h:
            a = h.grant
            deliver(h, first, 'initial')
            delayed = hold(h)
            assert h.bind() == a
            h.input('send', '/new')
            b = h.bind(lambda g: g['root'] != a['root'])
            h.wait(lambda: not h.message(first) and h.editor())
            h.snapshot('root-b', root=b['root'])
            h.reject(delayed)
            deliver(h, fresh, 'sent-b')
            assert h.bind() == b
            h.input('send', '/resume ' + a['root'])
            resumed = h.bind(lambda g: g['root'] == a['root'])
            h.wait(lambda: h.message(first) and not h.message(fresh) and h.editor())
            h.snapshot('root-a', root=resumed['root'])
            h.reject(delayed)
            deliver(h, back, 'sent-a')
            reloaded = refresh(h)
            old = hold(h)
            h.input('paste', draft)
            h.wait(lambda: h.editor() and h.nodes[h.editor()]['p'].get('text') == draft)
            h.snapshot('before-transfer', draft=draft)
            current = transfer(h, 'second')
            h.snapshot('second', window=current['window'], draft=draft)
            assert h.notify('readonly', window='main', text=REFUSED) is None
            send = dict(ev='send', sf=h.sf, id=h.ready(), text=REFUSED)
            h.reject(old, captured(reloaded, '\x1b[200~失效粘贴\x1b[201~', 'raw'),
                     captured(reloaded, '\r', 'raw'), captured(dict(current, window='main'), send),
                     captured(dict(current, host='retired'), send), b'\r', captured({}, send))
            assert h.nodes[h.editor()]['p'].get('text') == draft
            deliver(h, draft, 'sent-draft', enter=True)
            reconnected = refresh(h)
            deliver(h, after, 'sent-reconnected')
            stale = hold(h)
            owner = transfer(h, 'main')
            h.reject(stale)
            deliver(h, returned, 'sent-main')
            grants = [a, b, resumed, reloaded, current, reconnected, owner]
            epochs = [g['epoch'] for g in grants]
            assert len(set(epochs)) == len(grants) and {g['host'] for g in grants} == {a['host']}
            rejected = h.call({'op': 'binding'})['rejected']
            assert rejected == 16
        logs = {key: counts(log, texts) for key, log in map(journal, lab.sessions.glob('*.jsonl'))}
        targets = [sum(has_input(r, text) for r in lab.requests) for text in texts]
        assert logs == {a['root']: [1, 0, 1, 1, 1, 1, 0, 0, 0], b['root']: [0, 1, 0, 0, 0, 0, 0, 0, 0]}, logs
        assert targets == [1, 1, 1, 1, 1, 1, 0, 0, 0] and not list(lab.cwd.glob('*.txt'))
        return dict(inputs=texts, logs=logs, targets=targets, epochs=epochs, rejected=rejected,
                    windows=[g['window'] for g in grants], roots=[g['root'] for g in grants], files=[])


def action(h, key):
    return next((i for i, n in h.nodes.items() if n['p'].get('actions', {}).get('click') == key), None)


def check_approval(path, log, decisions):
    """按同一个原生调用 ID 串起审批、实际决策和工具结果，拒绝不能产生成功写入。"""
    records = list(map(json.loads, path.read_text(encoding='utf-8').splitlines()))
    keys = ('tool_execution_start', 'tool_approval_requested', 'tool_approval_resolved')
    rows = {key: [r['data'] for r in records if r.get('customType') == key] for key in keys}
    started, asked, answered = rows.values()
    jobs = [r['toolCallId'] for r in started]
    assert len(jobs) == len(set(jobs)) == 3
    assert all(r['toolName'] == 'write' for group in rows.values() for r in group)
    assert all([r['toolCallId'] for r in group] == jobs for group in (asked, answered))
    assert all(r['by'] == 'local' for r in answered)
    approved = [r['approved'] for r in answered]
    assert approved == [choice == 'approve' for choice in decisions]
    tools = [m for m in log if m['role'] == 'toolResult']
    assert [m['toolCallId'] for m in tools] == jobs
    assert [m['isError'] for m in tools] == [not answer for answer in approved]
    return dict(events={key: len(v) for key, v in rows.items()}, jobs=jobs, approved=approved,
                written=[r['toolCallId'] for r in tools if not r['isError']])


def approvals(exe, folder, ui):
    """F03。每张卡先同步实际控件，动作只在本次审批身份下提交一次。"""
    prompts = ['写入 first.txt', '写入 second.txt']
    decisions = ['deny', 'deny', 'approve']
    ids, replay = [], []
    with Lab(reply) as lab:
        def tools():
            return [r['messages'][-1] for r in lab.requests if r['messages'][-1]['role'] == 'tool']

        with session(lab, exe, folder, ui, ('--approval-mode', 'always-ask')) as h:
            for index, choice in enumerate(decisions, 1):
                h.input('send', prompts[0 if index == 1 else 1])
                h.wait(lambda: action(h, 'approve') and action(h, 'deny'))
                grant = h.bind(lambda v: bool(v['approval']))
                h.pump(1.2)
                ids.append(grant['approval'])
                buttons = {k: action(h, k) for k in ('approve', 'deny')}
                packets = {k: captured(grant, dict(ev='action', sf=h.sf, id=v, act=k))
                           for k, v in buttons.items()}
                h.snapshot(f'prompt-{index}', approval=grant['approval'], buttons=buttons)
                if index == 1:
                    replay = [*packets.values(), captured(grant, '\r', 'raw')]
                else:
                    h.reject(*replay)
                    assert h.bind() == grant and len(tools()) == index - 1
                    assert action(h, choice) == buttons[choice] and not list(lab.cwd.glob('*.txt'))
                if h.ui is not None:
                    assert h.notify(choice, target=buttons[choice]) == buttons[choice]
                h.raw(packets[choice])
                h.wait(lambda: not action(h, 'approve') and len(tools()) == index)
                h.bind(lambda g: not g['approval'])
                h.pump(0.5)
                h.reject(packets[choice])
                if choice == 'deny':
                    assert not list(lab.cwd.glob('*.txt')) and 'denied' in str(tools()[-1]).lower()
                h.snapshot(f'decided-{index}', choice=choice, tool_results=len(tools()))
            assert len(set(ids)) == 3 and len(tools()) == 3
            rejected = h.call({'op': 'binding'})['rejected']
            assert rejected == 9
        files = {p.name: p.read_text(encoding='utf-8').strip() for p in lab.cwd.glob('*.txt')}
        assert files == {'second.txt': 'M0'}
        path, = lab.sessions.glob('*.jsonl')
        root, log = journal(path)
        assert root == h.grant['root'] and counts(log, prompts) == [1, 2]
        return dict(root=root, ids=ids, decisions=decisions, tool_results=len(tools()), files=files,
                    rejected=rejected, **check_approval(path, log, decisions))


def receipt(exe, folder, ui):
    """F08。刻意关掉回执读端。之后只读仍连接的 TSP、原生历史与回环记录，不重试。"""
    folder.mkdir()
    text = '只给目标代理一次'
    with Lab() as lab, closing(RpcDriver()) as driver:
        h = Flow(lab, exe, folder, driver, ui, ())
        try:
            with h:
                h.connect()
                original = h.grant
                h.input('send', '/tan 核验代理任务')
                h.wait(lambda: any(n['p'].get('role') == 'omp.tan.note.report'
                                   for n in h.nodes.values()), 30)
                listing = h.call({'op': 'list'})
                agent, = [a['id'] for a in listing['agents'] if a['status'] == 'parked']
                h.snapshot('agent-ready', target=agent)
                grant = transfer(h, 'second')
                stale = h.call(dict(op='send', id=agent, binding=original, text=REFUSED))
                assert 'error' in stale
                if ui is not None:
                    assert h.notify('agents', agents=listing['agents'], target=agent) == agent
                actual = h.notify('target', target=agent, text=text) if ui is not None else text
                assert actual == text
                payload = dict(op='send', id=agent, binding=grant, text=actual)
                data = (json.dumps(payload, ensure_ascii=False) + '\n').encode()
                driver.replies.close()
                sent = driver.requests.write(data)
                assert sent == len(data)
                h.wait(lambda: any(n['p'].get('role') == 'omp.fleet.sent' and n['p'].get('ref') == agent
                                   for n in h.nodes.values()))
                h.wait(lambda: any(has_input(r, text) for r in lab.requests))
                h.wait(lambda: any(p.stem == agent and text in p.read_text(encoding='utf-8')
                                   for p in lab.sessions.rglob('*.jsonl')))
                h.pump(0.6)
                h.notify('accepted', target=agent)
                h.snapshot('reconciled', target=agent, receipt_read=False)
                assert h.acks == [(frame['sf'], frame['s']) for frame in h.frames]
                assert h.editor() and not h.grant['approval']
                h.notify('quit')
        finally:
            if hasattr(h, 'observed'):
                cleanup(h)
        root = h.check_exit(False)
        assert root == listing['root'] == original['root']
        save(folder / 'exit.json', dict(ack=len(h.acks), frames=len(h.frames),
                                       remaining=h.observed['remaining'], forced=False,
                                       visible=h.observed['visible'], pipe_removed=True))
        logs = {}
        for path in lab.sessions.rglob('*.jsonl'):
            key, messages = journal(path)
            assert key not in logs
            logs[key] = counts(messages, [REFUSED, text])
            if path.stem == agent:
                assert logs[key] == [0, 1] and key != root
        assert len(logs) == 2 and logs[root] == [0, 0] and [0, 1] in logs.values(), logs
        requests = [sum(has_input(r, item) for r in lab.requests) for item in (REFUSED, text)]
        assert requests == [0, 1]
        return dict(root=root, agent=agent, receipt_read=False, retries=0, targets=requests, logs=logs)


def verify(exe, output, cases=('switch', 'approval', 'receipt'), ui=None):
    """各场景都针对一个新目录运行。未连接 UI 时仅报告宿主测试结果。"""
    if not __debug__:
        raise RuntimeError('验收必须开启断言')
    tests = dict(switch=switching, approval=approvals, receipt=receipt)
    result = dict(host_sha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
                  ui_connected=ui is not None, cases={})
    output.mkdir(parents=True, exist_ok=True)
    for name in cases:
        folder = output / ('owner-' + name)
        record = tests[name](exe, folder, ui)
        save(folder / 'result.json', record)
        result['cases'][name] = record
        save(output / 'owner-window.json', result)
        print('通过', name, record, flush=True)
    return result
