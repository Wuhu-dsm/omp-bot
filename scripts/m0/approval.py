"""在第二次审批时重放前一张卡的原始点击，所有写入限制在临时工作区。"""
import sys
from harness import Lab
from agents import has_input


def reply(data):
    last = data['messages'][-1]
    if last['role'] == 'user' and data.get('tools'):
        for filename in ('first.txt', 'second.txt'):
            if has_input(data, "写入 " + filename):
                return 'write', dict(path=filename, content='M0')
    return '已完成'


def run(control=False):
    with Lab(reply) as lab, lab.start('--approval-mode', 'always-ask') as h:
        def button(action):
            return next((i for i, n in h.nodes.items() if n['p'].get('actions', {}).get('click') == action), None)

        def results():
            return [r['messages'][-1] for r in lab.requests if r['messages'][-1]['role'] == 'tool']

        h.send('写入 first.txt')
        old = h.wait(lambda: button('approve'))
        h.event(ev='action', id=button('deny'), act='deny')
        h.wait(lambda: not button('deny') and results())
        h.pump(0.35)
        assert not (lab.cwd / 'first.txt').exists()
        h.send('写入 second.txt')
        current = h.wait(lambda: button('approve'))
        h.pump(1.2)
        h.event(ev='action', id=old, act='approve')
        target = lab.cwd / 'second.txt'
        if control:
            h.wait(lambda: target.exists())
            assert old == current and target.read_text().strip() == 'M0'
            print('对照组复现，旧按钮命中第二次审批，仅写入临时文件')
            return
        assert old != current
        # 等待当前展开动作往返，证明原始过期事件已经经过分派器。
        expand = h.wait(lambda: button('expand'))
        at = len(h.frames)
        h.event(ev='action', id=expand, act='expand')
        h.wait(lambda: len(h.frames) > at and button('deny'))
        assert button('approve') == current and not target.exists() and len(results()) == 1
        h.event(ev='action', id=button('deny'), act='deny')
        h.wait(lambda: not button('deny') and len(results()) == 2)
        assert not target.exists() and all('denied' in str(msg).lower() for msg in results()), results()
        print('审批通过，旧点击未结算新审批，两次拒绝均送达模型，写入数为 0')


if __name__ == '__main__':
    run('--control' in sys.argv)
