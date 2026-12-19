"""模拟最后一个窗口消失，主进程维持连接，原生后台作业完成后重建表面。"""
import json
import re

from harness import Lab


PROMPT = '在隔离目录启动一次短时后台作业'
DONE = '已收到后台作业完成事件'


def reply(request):
    """仅在指定用户输入时请求原版 Bash 执行固定命令，忽略标题和预测请求。"""
    last = request['messages'][-1]
    content = last.get('content')
    if not request.get('tools') or last['role'] != 'user' or not isinstance(content, list):
        return 'pong'
    text = content[-1].get('text', '')
    if text == PROMPT:
        return 'bash', {'command': '(sleep 2; echo M0-DONE >> m0-proof.txt; cat m0-proof.txt) &'}
    if '\nexit 0\nM0-DONE\n' in text:
        return DONE
    return 'pong'


def run():
    """从原生工具结果提取作业身份，丢弃窗口缓存后只核对重建的节点和持久日志。"""
    with Lab(reply) as lab, lab.start('--approval-mode', 'yolo', tools='bash') as h:
        proof = lab.cwd / 'm0-proof.txt'
        h.send(PROMPT)
        output = h.wait(lambda: next((n['p']['text'] for n in h.nodes.values()
                                      if n['p'].get('role') == 'omp.tool.bash.output'
                                      and 'proc://' in n['p'].get('text', '')), None))
        job = re.search(r'proc://([^/`\s]+)', output)[1]
        assert not proof.exists()
        surface, opens = h.sf, len(h.opens)
        h.event(ev='visible', visible=False)

        # 窗口离开时主进程继续接收并确认帧，作业由原宿主执行。
        journal, = lab.sessions.glob('*.jsonl')
        h.wait(lambda: proof.exists() and DONE in journal.read_text())
        assert h.proc.poll() is None and proof.read_text() == 'M0-DONE\n'
        assert len(h.opens) == opens and h.sf == surface

        # 主进程仍需确认旧表面的在途帧。收到新 open 后，测试端会从空节点表重建。
        previous = h.nodes
        h.event(ev='gone', ids=[surface])
        h.event(ev='visible', visible=True)
        h.wait(lambda: len(h.opens) > opens and h.nodes is not previous
               and h.editor() and DONE in str(h.nodes))
        receipts = [n['p'] for n in h.nodes.values()
                    if n['p'].get('role') == 'omp.fleet.receipt' and n['p'].get('ref') == job]
        assert len(receipts) == 1 and receipts[0]['status'] == 'done', receipts
        logs = [json.loads(line) for line in journal.read_text().splitlines()]
        assert sum(row.get('customType') == 'tool_execution_start' for row in logs) == 1
        notice, = [row for row in logs if row.get('customType') == 'async-result']
        assert f'proc://{job}/' in notice['content'] and '\nexit 0\nM0-DONE\n' in notice['content']
        print('后台作业通过，隐藏期间完成 1 次，整面重建后有对应的完成回执和模型回复')


if __name__ == '__main__':
    run()
