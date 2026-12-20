"""F09。原生后台任务在视图消失后仍需交付一次，并保留本轮审批和输入框内容。"""
import json
import re

from agents import has_input
from background import DONE, PROMPT
from harness import Lab
from ownership_test import captured
from workflow_live import session


DRAFT = '回到原来的草稿'
# 由实际原生工具运行。窗口同步完成前不允许程序先结束，超出实验时限则自行退出。
JOB = """const fs = require('node:fs');
Bun.sleepSync(2000);
for (let n = 0; n < 1000 && !fs.existsSync('release.flag'); n++) Bun.sleepSync(50);
if (!fs.existsSync('release.flag')) process.exit(4);
fs.appendFileSync('result.txt', 'M0-DONE\\n');
console.log('M0-DONE');
"""


def reply(req):
    """模型只请求当前测试脚本，完成通知与辅助请求分开计数。"""
    if req.get('tools') and has_input(req, PROMPT):
        return 'bash', {'command': 'bun job.cjs &'}
    if req.get('tools') and req['messages'][-1]['role'] == 'user':
        for item in req['messages'][-1]['content']:
            if isinstance(item, dict) and '\nexit 0\nM0-DONE\n' in item.get('text', ''):
                return DONE
    return 'pong'


def close_view(h):
    h.notify('hide')
    h.transfer(h.grant['window'])
    h.event(ev='visible', visible=False)
    h.pump(0.12)


def return_view(h):
    h.rebuild()
    h.event(ev='visible', visible=True)
    h.notify('show')


def approve(h, path):
    """隐藏不能回答未决审批。回来后仅使用当前绑定提交一次，拒绝延迟的同意。"""
    def button():
        return next((k for k, n in h.nodes.items() if n['p'].get('actions', {}).get('click') == 'approve'), None)

    original = h.wait(button)
    first = h.bind(lambda g: bool(g['approval']))
    h.pump(0.7)
    h.snapshot('pending', approval=first['approval'])
    close_view(h)
    h.reject(captured(first, dict(ev='action', id=original, sf=h.sf, act='approve')))
    assert not path.exists() and not any(r['messages'][-1]['role'] == 'tool' for r in h.lab.requests)
    return_view(h)
    key = h.wait(button)
    current = h.bind(lambda g: bool(g['approval']))
    assert current['approval'] == first['approval'] and current['epoch'] != first['epoch']
    h.snapshot('reprompt', approval=current['approval'])
    action = dict(ev='action', id=key, sf=h.sf, act='approve')
    if h.ui is not None:
        assert h.notify('approve', target=key) == key
    h.raw(captured(current, action))
    h.wait(lambda: not button())
    h.bind(lambda g: not g['approval'])
    return first['approval']


def background(exe, output, ui):
    """完整走一遍实际 Bash、守护和 OMP 通知链路，核验作业、模型和日志归属。"""
    with Lab(reply) as lab:
        (lab.cwd / 'job.cjs').write_text(JOB, encoding='utf-8')
        proof = lab.cwd / 'result.txt'
        with session(lab, exe, output / 'background', ui, ('--approval-mode', 'always-ask')) as h:
            h.input('send', PROMPT)
            approval = approve(h, proof)
            value = h.wait(lambda: next((n['p']['text'] for n in h.nodes.values()
                                         if n['p'].get('role') == 'omp.tool.bash.output'
                                         and 'proc://' in n['p'].get('text', '')), None))
            job = re.search(r'proc://([^/`\s]+)', value)[1]
            assert not proof.exists()
            h.input('paste', DRAFT)
            h.wait(lambda: h.editor() and h.nodes[h.editor()]['p'].get('text') == DRAFT)
            h.snapshot('running', job=job, draft=DRAFT)
            close_view(h)
            start, opens = len(h.acks), len(h.opens)
            (lab.cwd / 'release.flag').touch()
            path, = lab.sessions.glob('*.jsonl')
            h.wait(lambda: proof.exists() and DONE in path.read_text(encoding='utf-8'), timeout=25)
            assert proof.read_text(encoding='utf-8') == 'M0-DONE\n'
            assert h.proc.poll() is None and len(h.opens) == opens
            hidden = len(h.acks) - start
            assert hidden > 0
            return_view(h)
            h.wait(lambda: h.editor() and h.message(DONE))
            assert h.nodes[h.editor()]['p'].get('text') == DRAFT
            receipts = [n['p'] for n in h.nodes.values()
                        if n['p'].get('role') == 'omp.fleet.receipt' and n['p'].get('ref') == job]
            assert len(receipts) == 1 and receipts[0]['status'] == 'done', receipts
            h.snapshot('completed', job=job, draft=DRAFT, hidden_acks=hidden)
            length = len(DRAFT.encode('utf-16-le')) // 2
            h.event(ev='edit', id=h.editor(), text='', cursor=0, len=length, **{'from': 0, 'to': length})
            h.wait(lambda: not h.nodes[h.editor()]['p'].get('text'))
        records = list(map(json.loads, path.read_text(encoding='utf-8').splitlines()))
        root, = [r['id'] for r in records if r['type'] == 'session']
        assert root == h.grant['root']
        assert sum(row.get('customType') == 'tool_execution_start' for row in records) == 1
        notice, = [r for r in records if r.get('customType') == 'async-result']
        assert f'proc://{job}/' in notice['content'] and '\nexit 0\nM0-DONE\n' in notice['content']
        assert sum(has_input(req, PROMPT) for req in lab.requests) == 1
        assert not any(has_input(req, DRAFT) for req in lab.requests)
        assert sum(reply(req) == DONE for req in lab.requests) == 1
        return dict(root=root, job=job, approval=approval, hidden_acks=hidden,
                    tool_starts=1, done_notices=1, result_lines=1, receipts=1,
                    draft=DRAFT, draft_deliveries=0)
