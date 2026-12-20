"""从同一个受保护的真实 Windows 宿主采集短对话与待审批动作。"""
import json
from contextlib import closing

QUESTION = '为什么打开五个会话后，内存占用会明显增加？'
ANSWER = ('大部分增量来自每个活跃会话的 OMP 进程。\n\n'
          '同一轮测试里，单个会话约占 447 MiB，五个会话合计约占 1,930 MiB。'
          '其中约 1,441 MiB 的增量来自 Bun 交互进程。\n\n'
          '同一个会话打开多个窗口时，可以共用原来的宿主。历史列表只在打开会话时加载正文。')
REQUEST = '把本轮的内存数据保存到 memory.txt。'


def answer(data):
    """固定短回答用于对照文字及排版，绝不调用外部模型。"""
    from agents import has_input
    if data.get('tools') and data['messages'][-1]['role'] == 'user':
        if has_input(data, REQUEST):
            return 'write', dict(path='memory.txt', content='1 / 3 / 5：447.49 / 1205.86 / 1930.06 MiB')
        if has_input(data, QUESTION):
            return ANSWER
    return '内存基线'


def record(exe, directory, render):
    """每次编辑和审批前均冻结原始绑定。原生日志和模型请求共同确认写入。"""
    from agents import has_input
    from harness import Lab
    from ownership_test import Writer, captured, counts, journal, save
    from rpc_driver import RpcDriver

    directory.mkdir()
    with Lab(answer) as lab, closing(RpcDriver()) as driver:
        with Writer(lab, exe, directory, driver, '--approval-mode', 'always-ask') as host:
            host.connect()
            path = directory / 'sample.json'
            sample = {}

            def send(text, button):
                binding = host.bind(lambda grant: not grant['approval'])
                target = dict(ev='send', sf=host.sf, id=host.ready())
                path.write_text(json.dumps(sample, ensure_ascii=False), encoding='utf-8')
                intent = render(path, draft=text, button=button)
                assert intent == text
                host.raw(captured(binding, dict(target, text=intent)))

            def body(value):
                return next(n['p']['text'] for n in host.nodes.values()
                            if n['k'] == 'md' and n['p'].get('text') == value)

            send(QUESTION, False)
            host.wait(lambda: any(n['p'].get('text') == ANSWER for n in host.nodes.values()))
            host.pump(0.6)
            sample.update(question=body(QUESTION), answer=body(ANSWER))
            send(REQUEST, True)

            def controls():
                return {n['p']['actions']['click']: key for key, n in host.nodes.items()
                        if n['p'].get('actions', {}).get('click') in ('approve', 'deny')}

            host.wait(lambda: len(controls()) == 2)
            binding = host.bind(lambda grant: grant['approval'])
            host.pump(1.2)
            nodes = host.nodes
            (directory / 'nodes.json').write_text(json.dumps(nodes, ensure_ascii=False), encoding='utf-8')
            text = [n['p'].get('text', '') for n in nodes.values()]
            assert all(any(value in t for t in text) for value in (QUESTION, ANSWER, REQUEST, 'memory.txt'))
            actions = controls()
            sample.update(request=body(REQUEST), file='memory.txt', actions=actions)
            path.write_text(json.dumps(sample, ensure_ascii=False, indent=2), encoding='utf-8')
            target = render(path)
            assert target == actions['deny']
            host.raw(captured(binding, dict(ev='action', sf=host.sf, id=target, act='deny')))
            host.wait(lambda: not controls() and any(r['messages'][-1]['role'] == 'tool' for r in lab.requests))
            host.bind(lambda grant: not grant['approval'])
            host.pump(0.6)
        log, = lab.sessions.glob('*.jsonl')
        root, messages = journal(log)
        assert host.check_exit(False) == binding['root'] == root
        inputs = [QUESTION, REQUEST]
        requests = [sum(has_input(r, text) for r in lab.requests) for text in inputs]
        history = counts(messages, inputs)
        tools = sum(r['messages'][-1]['role'] == 'tool' for r in lab.requests)
        assert history == requests == [1, 1] and tools == 1, (history, requests, tools)
        assert not (lab.cwd / 'memory.txt').exists()
        save(directory, dict(root=root, history=history, requests=requests, tools=tools,
                             action=target, files=[]))
