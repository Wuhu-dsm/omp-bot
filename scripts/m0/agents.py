"""同一宿主内由原版 /tan 创建两个代理，主会话忙时向其中之一投递。"""
import json
import select
from threading import Event

from harness import Lab


def rpc(h, **request):
    """等待独立连接回执期间仍持续接收并确认 TSP 帧。"""
    h.rpc.sendall((json.dumps(request) + '\n').encode())
    buf = b''
    while not buf.endswith(b'\n'):
        h.wait(lambda: select.select([h.rpc], [], [], 0)[0])
        part = h.rpc.recv(4096)
        assert part, '代理连接提前关闭'
        buf += part
    return json.loads(buf)


def has_input(data, text):
    last = data['messages'][-1]
    content = last.get('content')
    return last['role'] == 'user' and (
        content == text or isinstance(content, list) and any(p.get('text') == text for p in content)
    )


def run():
    hold, release = Event(), Event()
    main = '主会话继续生成'
    target = '仅发送给第二个子代理'
    rejected = '错误目标不应被投递'

    def reply(request):
        if has_input(request, main):
            hold.set()
            if not release.wait(25):
                return '等待超时'
            return '主对话结束'
        return '代理答复' if has_input(request, target) else 'pong'

    with Lab(reply) as lab:
        with lab.start() as h:
            h.ready()
            listing = rpc(h, op='list')
            root = listing['root']
            assert not listing['agents']
            ids = set()
            for count in (1, 2):
                h.send(f'/tan 核验子任务 {count}')
                h.wait(lambda: sum(n['p'].get('role') == 'omp.tan.note.report'
                                   for n in h.nodes.values()) >= count)
                result = rpc(h, op='list')
                assert result['root'] == root
                roster = {agent['id'] for agent in result['agents'] if agent['status'] == 'parked'}
                assert len(roster) == count and ids < roster, result
                agent_id, = roster - ids
                ids = roster

            h.send(main)
            try:
                h.wait(hold.is_set)
                assert 'error' in rpc(h, op='send', root='过期会话', id=agent_id, text=rejected)
                assert 'error' in rpc(h, op='send', root=root, id='未知代理', text=rejected)
                receipt = rpc(h, op='send', root=root, id=agent_id, text=target)
                assert receipt == dict(root=root, accepted=agent_id), receipt
                h.wait(lambda: any(n['p'].get('role') == 'omp.fleet.sent' and n['p'].get('ref') == agent_id
                                   for n in h.nodes.values()))
                h.wait(lambda: any(has_input(r, target) for r in lab.requests))
            finally:
                release.set()
            h.wait(lambda: '主对话结束' in str(h.frames))
            h.wait(lambda: any(a['id'] == agent_id and a['status'] == 'idle'
                               for a in rpc(h, op='list')['agents']))

        # 仅检查真实用户消息，不把主会话中的发送回执当作重复提交。
        assert not any(has_input(r, rejected) for r in lab.requests)
        assert sum(has_input(r, target) for r in lab.requests) == 1
        files = list(lab.sessions.rglob('*.jsonl'))
        assert len(files) == 3
        for path in files:
            messages = [e['message'] for e in map(json.loads, path.read_text().splitlines())
                        if e.get('type') == 'message']
            expected = int(path.stem == agent_id)
            sent = sum(has_input({'messages': [m]}, target) for m in messages)
            replies = sum(m['role'] == 'assistant' and '代理答复' in str(m['content']) for m in messages)
            assert sent == replies == expected, (path.name, sent, replies)
        print('代理通过：真实子代理 2 个，主会话生成期间定向发送 1 次，错误目标拒绝 2 次，三份日志无串发。')


if __name__ == '__main__':
    run()
