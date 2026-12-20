"""实验阶段。共用受保护 Windows 宿主，核对主对话生成、代理投递与主审批的交叉时序。"""
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

from agents import has_input
from harness import Lab
from owner_window import action
from ownership_test import captured, counts, journal
from workflow_live import save, session

MAIN = '主对话正在生成，请稍后提出文件审批'
DRAFT = '这份主草稿还没有发送'
TARGET = '仅发给第二个代理'
ANSWER = '第二个代理已收到定向消息'
DONE = '主对话的审批操作已经结束'
STALE = '过期根消息'
MISSING = '错误代理消息'
LATE = '审批前的普通插话'
BLOCKED = '主审批期间暂停的代理消息'
TEXTS = [MAIN, TARGET, DRAFT, STALE, MISSING, LATE, BLOCKED]
FILE = 'concurrent.txt'
BODY = '本轮隔离审批写入'


def rpc(h, **fields):
    """同一时间仅有一个独立请求，收取回执期间仍确认所有 TSP 帧。"""
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(h.call, fields)
        h.wait(pending.done, timeout=18)
        return pending.result()


def agents(h):
    """按两次原生创建的差集选出第二个代理，不能按名字或返回数组的顺序猜。"""
    root = h.grant['root']
    assert rpc(h, op='list') == dict(root=root, agents=[])
    previous = set()
    created = []
    for number in (1, 2):
        h.input('send', f'/tan 核验子任务 {number}')
        h.wait(lambda: sum(n['p'].get('role') == 'omp.tan.note.report'
                           for n in h.nodes.values()) >= number, timeout=30)
        listing = rpc(h, op='list')
        assert listing['root'] == root
        current = {a['id'] for a in listing['agents'] if a['status'] == 'parked'}
        assert len(current) == number and previous < current
        new, = current - previous
        created.append(new)
        previous = current
    return created


def draft(h):
    field = h.editor()
    p = h.nodes[field]['p']
    assert p['text'] == DRAFT
    return dict(editor=field, cursor=p['cursor'], text=p['text'])


def deliver(h, ids, original, saved):
    """当前主根模型仍在等待，定向投递绝不借主编辑器提交。"""
    roster = rpc(h, op='list')
    target = ids[1]
    assert roster['root'] == original['root']
    assert {a['id'] for a in roster['agents']} == set(ids)
    if h.ui is not None:
        assert h.notify('agents', agents=roster['agents'], target=target) == target
    assert h.bind() == original and draft(h) == saved
    assert 'error' in rpc(h, op='send', id=target, binding=dict(original, root='expired'), text=STALE)
    assert 'error' in rpc(h, op='send', id='unknown-agent', binding=original, text=MISSING)
    grant = h.grant
    value = h.notify('target', target=target, text=TARGET) if h.ui is not None else TARGET
    assert value == TARGET
    accepted = rpc(h, op='send', id=target, binding=grant, text=value)
    assert accepted == dict(root=original['root'], accepted=target)
    h.wait(lambda: any(n['p'].get('role') == 'omp.fleet.sent' and n['p'].get('ref') == target
                       for n in h.nodes.values()))
    h.wait(lambda: any(has_input(r, TARGET) for r in h.lab.requests))
    assert h.bind() == original and draft(h) == saved
    h.notify('accepted', target=target)
    h.snapshot('sent-agent', accepted=accepted, agents=roster['agents'], draft=saved)
    return accepted


def decide(h, target, original, late, decision):
    """拒绝旧普通输入和审批占用期间的定向投递，再只结算当前挂载一次。"""
    h.wait(lambda: action(h, 'approve') and action(h, 'deny'))
    grant = h.bind(lambda g: bool(g['approval']))
    assert grant == dict(original, approval=grant['approval'])
    h.pump(0.6)
    h.reject(late)
    assert 'error' in rpc(h, op='send', id=target, binding=grant, text=BLOCKED)
    assert h.bind() == grant and not (h.lab.cwd / FILE).exists()
    assert not any(r['messages'][-1]['role'] == 'tool' for r in h.lab.requests)
    root = grant['root']
    if h.ui is not None:
        assert h.notify('locate', root=root, approval=grant['approval']) == root
    key = action(h, decision)
    assert key
    packet = captured(grant, dict(ev='action', sf=h.sf, id=key, act=decision))
    h.snapshot('approval', root=root, approval=grant['approval'], action=key)
    if h.ui is not None:
        assert h.notify(decision, target=key) == key
    h.raw(packet)
    h.wait(lambda: not action(h, 'approve') and not action(h, 'deny'))
    assert h.bind(lambda g: not g['approval']) == original
    h.reject(packet)
    h.wait(lambda: h.message(DONE) and h.editor())
    h.pump(0.35)
    return grant['approval']


def verify_history(lab, root, ids, decision):
    """主回执不计入用户投递。核对三份原生日志，并逐个匹配唯一写入的工具调用。"""
    logs, changes = {}, []
    main_path, = lab.sessions.glob('*.jsonl')
    for path in lab.sessions.rglob('*.jsonl'):
        if path == main_path.with_suffix('') / 'changes.jsonl':
            changes = list(map(json.loads, path.read_text(encoding='utf8').splitlines()))
            continue
        key, messages = journal(path)
        assert (path == main_path) == (key == root)
        name = 'root' if key == root else path.stem
        assert name in ('root', *ids) and name not in logs
        logs[name] = counts(messages, TEXTS)
        replies = sum(m['role'] == 'assistant' and ANSWER in str(m['content']) for m in messages)
        assert replies == int(name == ids[1])
        if key == root:
            entries = list(map(json.loads, path.read_text(encoding='utf8').splitlines()))
            results = [m for m in messages if m['role'] == 'toolResult']
            assert sum(m['role'] == 'assistant' and DONE in str(m['content']) for m in messages) == 1
        else:
            assert not any(m['role'] == 'toolResult' for m in messages)
    none = [0] * len(TEXTS)
    assert logs == {'root': [1, *none[1:]], ids[0]: none, ids[1]: [0, 1, *none[2:]]}, logs
    requests = [sum(has_input(r, t) for r in lab.requests) for t in TEXTS]
    assert requests == [1, 1, *none[2:]], requests
    events = ('tool_execution_start', 'tool_approval_requested', 'tool_approval_resolved')
    records = []
    for event in events:
        record, = [r['data'] for r in entries if r.get('customType') == event]
        assert record['toolName'] == 'write'
        records.append(record)
    result, = results
    model, = [r['messages'][-1] for r in lab.requests if r['messages'][-1]['role'] == 'tool']
    call = result['toolCallId']
    assert all(r['toolCallId'] == call for r in records) and model['tool_call_id'] == call
    approved = decision == 'approve'
    assert records[-1]['by'] == 'local' and records[-1]['approved'] == approved
    assert result['isError'] != approved
    assert len(changes) == int(approved)
    if changes:
        change, = changes
        assert (change['type'], change['agent'], change['tool']) == ('change', 'Main', 'write')
        assert Path(change['path']) == lab.cwd / FILE and change['base'] is None
        assert change['edit'] == [[0, 0, [BODY]]]
    files = {p.name: p.read_text(encoding='utf8').strip() for p in lab.cwd.glob('*.txt')}
    assert files == ({FILE: BODY} if approved else {})
    return dict(inputs=TEXTS, logs=logs, requests=requests, tool_call=call, approved=approved,
                changes=len(changes), tool_results=len(results), files=files)


def verify(exe, output, ui=None, *, decision='approve'):
    """每次独立启动。生成期由回环服务器阻挡主请求，无须暂停 TSP 或模拟 OMP 业务状态。"""
    if not __debug__ or decision not in ('approve', 'deny'):
        raise ValueError('须开启断言且使用当前审批动作')
    held, release, expired = Event(), Event(), Event()
    output.mkdir(parents=True, exist_ok=True)
    folder = output / ('concurrent-' + decision)

    def reply(data):
        if data.get('tools') and has_input(data, MAIN):
            held.set()
            if not release.wait(45):
                expired.set()
                return '回环等待超时'
            return 'write', dict(path=FILE, content=BODY)
        if data['messages'][-1]['role'] == 'tool':
            return DONE
        return ANSWER if has_input(data, TARGET) else 'pong'

    with Lab(reply) as lab:
        with session(lab, exe, folder, ui, ('--approval-mode', 'always-ask')) as h:
            original = h.grant
            ids = agents(h)
            assert h.bind() == original
            try:
                h.input('send', MAIN)
                h.wait(held.is_set)
                h.wait(lambda: h.editor() and h.message(MAIN))
                h.input('paste', DRAFT)
                h.wait(lambda: h.editor() and h.nodes[h.editor()]['p'].get('text') == DRAFT)
                saved = draft(h)
                late = h.pending(LATE)
                h.snapshot('main-draft', draft=saved)
                sent = deliver(h, ids, original, saved)
                assert not expired.is_set() and not action(h, 'approve')
                busy_acks = len(h.acks)
            finally:
                release.set()
            approval = decide(h, ids[1], original, late, decision)
            h.wait(lambda: any(a['id'] == ids[1] and a['status'] == 'idle'
                               for a in h.call({'op': 'list'})['agents']))
            assert h.bind() == original and draft(h) == saved
            rejected = h.call({'op': 'binding'})['rejected']
            assert rejected == 2 and not expired.is_set()
            h.snapshot('returned', draft=saved, approval=approval, decision=decision)
            length = len(DRAFT.encode('utf-16-le')) // 2
            h.event(ev='edit', id=h.editor(), text='', cursor=0, len=length, **{'from': 0, 'to': length})
            h.wait(lambda: not h.nodes[h.editor()]['p'].get('text'))
        result = dict(host_sha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
                      ui_connected=ui is not None, root=original['root'], agents=ids, receipt=sent,
                      draft=saved, approval=approval, decision=decision, rejected_tsp=rejected,
                      rejected_rpc=3, ack_before_release=busy_acks, frames=len(h.frames),
                      **verify_history(lab, original['root'], ids, decision))
        save(folder / 'result.json', result)
        print('通过', decision, result, flush=True)
        return result
