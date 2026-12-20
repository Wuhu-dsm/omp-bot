"""把当前 OMP 表面交给持续运行的 Rune 窗口，测试驱动不提供审批结果或替代编辑框。"""
import json
import time
from live_agents import Drawer
from native_input import belongs, characters, click, enter, place, win32gui


class Interact:
    """用于真实窗口的定向操作。宿主持有已提交文本和授权，动作仅在原绑定下回传。"""

    def __init__(self, desktop):
        self.d = desktop
        self.visible = {'main'}
        self.owner = 'main'
        self.drawer = Drawer(desktop)

    def bind(self, host, window='main', *, sync=True):
        """保留完整控制目标，不将屏幕坐标当作写入身份。"""
        return self.d.apply('bind', window, binding=host.grant, sf=host.sf,
                            nodes=list(host.nodes.values()), sync_draft=sync)

    def focus_editor(self, window):
        """原生草稿更新可能重建编辑器，操作前核对新焦点。"""
        self.d.apply('editor', window)
        # update 回调返回时焦点请求可能尚未在下一帧提交。只查询焦点，不重复输入。
        for attempt in range(75):
            current = self.d.apply('inspect', window)
            if current['focus'] == 'editor' or current['readonly']:
                break
            if attempt in (1, 8, 24, 48) and self.d.state[window]['editor']:
                # 长时间不活跃时需要一个真实点击唤醒输入路由。定向投给编辑器，不夺取系统前台。
                click(self.d.pid, self.d.handle(window), self.d.state[window]['editor'])
            time.sleep(0.012 if attempt < 10 else 0.04)
        assert current['focus'] == 'editor' and not current['readonly'], current
        return current['draft']

    def text(self, text, window='main'):
        """确认编辑框收到真实字符。追加文本仅取控件产生的变更。"""
        hwnd = self.d.handle(window)
        before = self.focus_editor(window)
        characters(self.d.pid, hwnd, text)
        row = self.d.wait('state', window, condition=lambda s: s['draft'] == before + text)
        assert not row['composing']
        return row['draft'][len(before):]

    def submit(self, host, window='main', *, button=False):
        hwnd = self.d.handle(window)
        if button:
            click(self.d.pid, hwnd, self.d.state[window]['send'])
        else:
            self.focus_editor(window)
            enter(self.d.pid, hwnd)
        return self.result(host, window, 'send')

    def result(self, host, window, verb):
        result = self.d.wait('intent', window)
        assert result['binding'] == host.grant and host.grant['window'] == window, result
        event = result['event']
        assert event['sf'] == host.sf and event['ev'] == verb, result
        if verb == 'send':
            assert event['id'] == host.editor()
        else:
            assert host.nodes[event['id']]['p']['actions']['click'] == event['act']
        return result

    def choose(self, host, action, window='main'):
        """点击只选中，随后另行提交。对照宿主上同一个控件的操作。"""
        hwnd = self.d.handle(window)
        state = self.d.state[window]
        if not state['approval']:
            state = self.d.wait('state', window, condition=lambda s: s['approval'])
        assert state[action] and state['selection'] is None, state
        click(self.d.pid, hwnd, state[action])
        chosen = self.d.wait('state', window, condition=lambda s: s['selection'] is not None)
        assert not any(row['kind'] == 'intent' for row in self.d.saved)
        click(self.d.pid, hwnd, chosen['submit'])
        row = self.result(host, window, 'action')
        assert row['event']['act'] == action
        return row

    def close_view(self, window='main'):
        """要求窗口真正关闭或不再可见，不能用状态变量冒充隐藏。"""
        hwnd = self.d.handle(window)
        self.d.command('close', window)
        self.d.wait('closed', window)
        for _ in range(100):
            if not belongs(self.d.pid, hwnd) or not win32gui.IsWindowVisible(hwnd):
                self.visible.remove(window)
                return
            time.sleep(0.02)
        raise RuntimeError('窗口仍然可见')

    def show_view(self, window='main'):
        self.d.command('show', window)
        place(self.d.pid, self.d.handle(window), window == 'second')
        self.visible.add(window)

    def transfer(self, host, owner):
        """移交由 OMP 决定。原窗口保留内容且失去编辑器。"""
        assert owner == host.grant['window']
        if owner not in self.visible:
            self.show_view(owner)
        for key in sorted(self.visible):
            row = self.bind(host, key)
            assert row['readonly'] == (key != owner), row
            state = self.d.painted(row['tag'], key)
            assert state['root'] == host.grant['root'] and state['readonly'] == row['readonly']
            assert state['approval'] or bool(state['editor']) == (key == owner), state
        self.owner = owner

    def shot(self, host, name, window):
        return self.d.shot(name, window)

    def __call__(self, host, phase, **payload):
        """F07、F09、F10 与宿主对照共用同一场景。粘贴返回编辑框增量，入队由原控制器执行。"""
        self.d.record('step', phase=phase, case=host.directory.name)
        window = self.owner
        if phase == 'ready':
            if 'main' not in self.visible:
                self.show_view()
            row = self.bind(host)
            assert not row['readonly']
            state = self.d.painted(row['tag'], condition=lambda s: bool(s['editor']))
            if payload.get('resume'):
                assert state['line-0'] and state['line-1'], state
            self.focus_editor('main')
        elif phase == 'agents':
            self.bind(host, window)
            return self.drawer.select(host, window, payload['agents'], payload['target'])
        elif phase == 'target':
            return self.drawer.text(host, window, payload['target'], payload['text'])
        elif phase == 'accepted':
            self.drawer.accepted(host, window, payload['target'])
        elif phase == 'locate':
            row = self.bind(host, window)
            return self.drawer.locate(host, window, row['tag'], payload['root'], payload['approval'])
        elif phase in ('paste', 'send', 'capture'):
            # 驱动仅在上一次操作已经在宿主出现后才进入下个交互点。
            self.d.apply('ack', window, binding=host.grant)
            row = self.bind(host, window)
            if not self.d.state[window]['editor']:
                self.d.painted(row['tag'], window, condition=lambda s: bool(s['editor']))
            actual = self.text(payload['text'], window)
            if phase == 'paste':
                return actual
            result = self.submit(host, window)
            if phase == 'capture':
                self.d.apply('reset', window)
            return result['event']['text']
        elif phase == 'enter':
            self.bind(host, window)
            result = self.submit(host, window)
            assert result['event']['text'] == host.nodes[host.editor()]['p']['text']
            return '\r'
        elif phase == 'snapshot':
            self.d.apply('ack', window, binding=host.grant)
            row = self.bind(host, window)
            self.d.painted(row['tag'], window)
            name = payload['name']
            if name == 'returned':
                state = self.d.state[window]
                assert state['editor'] and self.drawer.main == (state['draft'], state['range'])
                assert not state['agents']['current'] and not state['approval']
            self.shot(host, name, window)
            summary = self.d.apply('inspect', window)
            path = host.directory / (name + '-ui.json')
            path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf8')
        elif phase in ('approve', 'deny'):
            row = self.choose(host, phase, window)
            return row['event']['id']
        elif phase == 'transfer':
            self.transfer(host, payload['window'])
        elif phase == 'refresh':
            self.transfer(host, window)
        elif phase == 'readonly':
            key = payload['window']
            row = self.bind(host, key)
            assert row['readonly'] and not self.d.painted(row['tag'], key)['editor']
            hwnd = self.d.handle(key)
            characters(self.d.pid, hwnd, payload['text'])
            enter(self.d.pid, hwnd)
            time.sleep(.12)
            after = self.d.apply('inspect', key)
            assert after['draft'] == row['draft'] and after['readonly']
            assert not any(x['kind'] == 'intent' for x in self.d.saved)
        elif phase == 'hide':
            self.close_view()
        elif phase == 'show':
            self.show_view()
        elif phase == 'quit':
            if 'second' in self.visible:
                self.close_view('second')
            self.owner='main'
            self.d.apply('reset')
        else:
            raise ValueError(phase)
