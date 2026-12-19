"""验证原计划工具、文档编辑、审阅动作和跨进程恢复。"""
import json
from harness import Lab


PROMPT = '请为中文交互制定验收计划'
DRAFT = '# 验收计划\n\n## 任务\n核对原始输入。\n'
EDIT = '确认审阅内容M0'
URI = 'local://m0-plan.md'
DONE = '已收到修订后的计划'


def reply(request):
    """只提供模型侧的工具调用。写入、审阅和审批后的提示均由 OMP 执行。"""
    messages = request['messages']
    tools = {tool['function']['name'] for tool in request.get('tools', [])}
    last = messages[-1]
    if EDIT in str(last) and URI in str(last) and 'write' in tools:
        return DONE
    if last['role'] == 'tool' and URI in str(last) and 'propose' in tools:
        return 'propose', {'title': 'm0'}
    if PROMPT in str(last) and 'write' in tools:
        return 'write', {'path': URI, 'content': DRAFT}
    return 'pong'


def read_journal(path):
    """仅在进程退出后读取完整记录，不参与状态变更。"""
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def doc(h):
    return next((n for n in h.nodes.values() if n['p'].get('role') == 'omp.plan.doc'), None)


def button(h, action):
    return next((i for i, n in h.nodes.items()
                 if n['p'].get('actions', {}).get('click') == action), None)


def edit_and_cancel(h):
    """真实回传文档编辑和批注，取消后保留草稿，不执行。"""
    node = h.wait(lambda: doc(h))
    key, text = node['id'], node['p']['text']
    assert '核对原始输入' in text
    edited = text.replace('核对原始输入', EDIT)
    h.event(ev='change', id=key, text=edited)
    h.wait(lambda: doc(h)['p']['text'] == edited)
    h.event(ev='comment', id=key, quote=EDIT, at=edited.index(EDIT), note='请补充边界')
    notes = h.wait(lambda: doc(h)['p'].get('comments'))
    assert notes[0]['note'] == '请补充边界'
    h.wait(lambda: button(h, 'refine'))
    h.event(ev='uncomment', id=key, comment=notes[0]['id'])
    h.wait(lambda: button(h, 'approve') and not doc(h)['p'].get('comments'))
    # 原保存弹窗会再次请求文件名，明确指定工作区内的目标，并验证审阅仍然打开。
    h.event(ev='action', id=button(h, 'save'), act='save')
    field = h.wait(lambda: next((i for i, n in h.nodes.items() if n['k'] == 'input'), None))
    filename = 'm0-saved.md'
    h.event(ev='edit', id=field, **{'from': 0, 'to': 0, 'text': filename, 'len': 0, 'cursor': len(filename)})
    h.wait(lambda: h.nodes[field]['p'].get('text') == filename)
    h.raw(b'\r')
    saved = h.lab.cwd / filename
    h.wait(lambda: saved.is_file() and EDIT in saved.read_text() and field not in h.nodes)
    assert doc(h)
    h.event(ev='action', id=button(h, 'cancel'), act='cancel')
    h.wait(lambda: not doc(h))


def run():
    with Lab(reply) as lab:
        with lab.start() as h:
            h.send('/plan ' + PROMPT)
            edit_and_cancel(h)
            path, = lab.sessions.glob('*.jsonl')
            h.send('/new')
            h.wait(lambda: PROMPT not in str(h.nodes) and h.editor())
            h.send('此消息只属于新会话')
            h.wait(lambda: '此消息只属于新会话' in str(h.nodes) and 'pong' in str(h.nodes))
        other, = set(lab.sessions.glob('*.jsonl')) - {path}
        assert '此消息只属于新会话' in other.read_text()
        assert '此消息只属于新会话' not in path.read_text()
        assert not any(r.get('mode') == 'plan' for r in read_journal(other))
        before = read_journal(path)
        changes = [row for row in before if row['type'] == 'mode_change']
        assert changes[-1]['mode'] == 'plan' and changes[-1]['data']['planFilePath'] == URI
        calls = [row['data']['toolName'] for row in before if row.get('customType') == 'tool_execution_start']
        assert calls == ['write', 'propose'], calls
        with lab.start('--resume', str(path)) as h:
            h.send('/plan-review')
            node = h.wait(lambda: doc(h))
            assert EDIT in node['p']['text']
            menu = h.wait(lambda: next((n for n in h.nodes.values() if n['k'] == 'menu'
                                        and any(i.get('id') == 'keep' for i in n['p'].get('items', []))), None))
            h.event(ev='action', id=menu['id'], act='keep')
            h.wait(lambda: not doc(h) and DONE in str(h.nodes))
        after = read_journal(path)
        added = after[len(before):]
        # 原版先退出计划，再记录已批准的路径，所以有两个 none。
        assert after[:len(before)] == before
        assert [r['mode'] for r in added if r['type'] == 'mode_change'] == ['plan', 'none', 'none']
        assert any(r.get('data', {}).get('approvedPlanFilePath') == URI for r in added)
        history = [r['message'] for r in added if r['type'] == 'message']
        assert sum(m['role'] == 'assistant' and DONE in str(m) for m in history) == 1
        assert sum(m['role'] == 'developer' and EDIT in str(m) for m in history) == 1
        print('计划通过', calls, '编辑、增删批注、另存、取消、切换会话、恢复、保留上下文并批准')


if __name__ == '__main__':
    run()
