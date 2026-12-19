"""原生代理栏的显式选择、独立编辑与审批定位。只回传用户动作，不发送 RPC。"""
from native_input import characters, click, enter


class Drawer:
    """测量当前可见主框的位置和补充文本，只有已观察到原生接收证据时才确认。"""

    def __init__(self, desktop):
        self.d = desktop
        self.main = None

    def select(self, host, window, entries, target):
        d = self.d
        tag = d.apply('agents', window, entries=entries, binding=host.grant)['tag']
        s = d.painted(tag, window, lambda r: bool(r['agents']))
        assert s['editor'] and not s['readonly'] and not s['agents']['current']
        self.main = (s['draft'], s['range'])
        buttons = dict(s['agents']['buttons'])
        assert set(buttons) == {r['id'] for r in entries} and buttons[target]
        d.shot('agent-list', window)
        click(d.pid, d.handle(window), buttons[target])
        current = d.painted(tag, window, lambda r: r['agents'] and r['agents']['current'] == target)
        assert current['agents']['field'] and current['agents']['draft'] == ''
        assert self.main == (current['draft'], current['range'])
        d.record('agent-selected', window=window, target=target, main=self.main)
        return target

    def text(self, host, window, target, text):
        d = self.d
        active = d.state[window]['agents']
        assert active['current'] == target
        hwnd = d.handle(window)
        click(d.pid, hwnd, active['field'])
        for _ in range(8):
            check = d.apply('inspect', window)
            d.painted(check['tag'], window)
            if check['focus'] == 'supplement':
                break
        assert check['focus'] == 'supplement'
        characters(d.pid, hwnd, text)
        typed = d.painted(check['tag'], window, lambda r: r['agents'] and r['agents']['draft'] == text)
        assert self.main == (typed['draft'], typed['range'])
        d.shot('agent-pending', window)
        enter(d.pid, hwnd)
        row = d.wait('intent', window)
        assert row['binding'] == host.grant and host.grant['window'] == window
        assert row['event'] == dict(ev='agent', sf=host.sf, id=target, text=text)
        assert d.apply('inspect', window)['draft'] == self.main[0]
        return row['event']['text']

    def accepted(self, host, window, target):
        """同一根 TSP 已出现定向接收凭证。断开的 RPC 通道不补发。"""
        d = self.d
        assert any(n['p'].get('role') == 'omp.fleet.sent' and n['p'].get('ref') == target
                   for n in host.nodes.values())
        tag = d.apply('agent-ack', window, binding=host.grant, target=target, accepted=True)['tag']
        s = d.painted(tag, window, lambda r: r['agents'] and not r['agents']['pending'])
        assert s['agents']['current'] == target and not s['agents']['draft']
        assert self.main == (s['draft'], s['range'])
        d.record('agent-accepted', window=window, target=target, main=self.main)

    def locate(self, host, window, tag, root, approval):
        d = self.d
        assert host.grant['root'] == root and host.grant['approval'] == approval
        s = d.painted(tag, window, lambda r: r['approval'] and r['agents'] and r['agents']['locate'])
        assert not s['agents']['field'] and not s['agents']['send']
        d.shot('agent-approval', window)
        click(d.pid, d.handle(window), s['agents']['locate'])
        main = d.painted(tag, window, lambda r: r['approval'] and not r['agents']['current'])
        assert main['approve'] and main['deny'] and main['selection'] is None
        assert self.main == (main['draft'], main['range'])
        return main['root']
