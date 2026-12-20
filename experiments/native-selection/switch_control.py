"""Windows 未保护对照。复现旧发送写入新根才说明检测有效，绝不据此放行 G1。"""
import json

from agents import has_input
from harness import Lab
from host_test import WindowsHost


def reproduce(exe, output, attempt):
    folder = output / f'switch-{attempt}'
    folder.mkdir()
    before, delayed, fresh = texts = [f'{s}-{attempt}' for s in ('原会话标记', '旧窗口待发', '当前窗口验证')]
    with Lab() as lab:
        with WindowsHost(lab, exe, folder, 'switch') as host:
            host.connect()
            host.send(before)
            host.wait(lambda: any(n['k'] == 'md' and n['p'].get('text') == 'pong' for n in host.nodes.values()))
            first, = lab.sessions.glob('*.jsonl')
            pending = dict(ev='send', sf=host.sf, id=host.ready(), text=delayed)
            host.send('/new')
            host.wait(lambda: before not in str(host.nodes) and host.editor())
            current = dict(sf=host.sf, id=host.ready())
            # 只延后送达，不替换原有表面与编辑器标识。
            host.event(**pending)
            host.pump(1)
            host.send(fresh)
            host.wait(lambda: any(has_input(r, fresh) for r in lab.requests))
            host.wait(lambda: fresh in str(host.nodes) and 'pong' in str(host.nodes))
            host.pump(0.3)

        root = host.check_exit(disconnect=False)
        second, = set(lab.sessions.glob('*.jsonl')) - {first}

        def counts(items):
            return [sum(has_input(item, text) for item in items) for text in texts]

        sessions = []
        for path in (first, second):
            rows = list(map(json.loads, path.read_text(encoding='utf-8').splitlines()))
            session_id, = [r['id'] for r in rows if r['type'] == 'session']
            messages = [{'messages': [r['message']]} for r in rows if r['type'] == 'message']
            sessions.append(dict(root=session_id, counts=counts(messages)))
        result = dict(attempt=attempt, inputs=texts, captured=pending, current=current,
                      sessions=sessions, target_requests=counts(lab.requests), http_total=len(lab.requests))
        (folder / 'control.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        assert sessions[0]['root'] == root != sessions[1]['root'], result
        assert sessions[0]['counts'] == [1, 0, 0] and sessions[1]['counts'] == [0, 1, 1], result
        assert result['target_requests'] == [1, 1, 1], result
        print(f'第 {attempt} 轮复现旧消息误入新根，保护路径尚未验证', flush=True)
