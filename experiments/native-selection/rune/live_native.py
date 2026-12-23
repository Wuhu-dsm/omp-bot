"""F06 和 F08。系统按键前逐次核对本轮 HWND、前台和修饰键。"""
import time

from agents import has_input
from harness import Lab
from live_flow import Interact
from native_input import focused, press, win32gui
from native_window import Desktop
from ownership_test import captured, verify_log
from workflow_live import save, session


class Dual(Interact):
    """系统窗口可获得焦点，与是否有权输入是两件独立的事。"""

    def transfer(self, host, owner):
        super().transfer(host, owner)
        d = self.d
        hwnd = d.activate(owner, target=None if d.state[owner]['approval'] else 'editor')
        assert focused(d.pid, hwnd)
        d.record('handoff', window=owner, root=host.grant['root'], active=True, hwnd=hwnd)

    def __call__(self, host, phase, **payload):
        if phase != 'readonly':
            return super().__call__(host, phase, **payload)
        d = self.d
        key = payload['window']
        hwnd = d.activate(key, target=None)
        assert d.apply('inspect', key)['readonly']
        press(d.pid, hwnd, char='读')
        press(d.pid, hwnd, 13)
        d.shot('readonly', key)
        assert focused(d.pid, hwnd)
        d.record('readonly_key', window=key, active=True, hwnd=hwnd)
        super().__call__(host, phase, **payload)
        d.activate(self.owner)


def candidates():
    """只取本机拼音候选窗的临时矩形，不读取窗口标题、文字或其他应用的像素。"""
    result = {}

    def match(hwnd, _):
        if win32gui.IsWindowVisible(hwnd) and win32gui.GetClassName(hwnd) == 'SoPY_Comp':
            result[hwnd] = win32gui.GetWindowRect(hwnd)
        return True

    win32gui.EnumWindows(match, None)
    return result


def check_text(d, expected, selection=None):
    """TextEdit 的编辑位置为 UTF-8 字节，独立核对文本与两端。"""
    end = len(expected.encode())
    bounds = [end, end] if selection is None else selection
    state = d.painted(d.tag, condition=lambda s: s['draft'] == expected and s['range'] == bounds)
    assert not state['composing'] and state['focused'] and state['editor']
    return state


def preedit(h, d, hwnd, draft, vk, suffix):
    """对照候选出现和消失、输入法上下文、Rune 光标位置、业务请求和按键后的结果。"""
    assert focused(d.pid, hwnd)
    handle = d.apply('ime')
    state = check_text(d, draft)
    context = handle['ime']
    assert context and context['hwnd'] == hwnd and context['language'] == 2052, context
    caret = state['caret']
    form = next(v for v in context['candidate'] if v['index'] == 0)
    scale = context['dpi'] / 96
    x, y = (round(caret[0] * scale), round((caret[1] + caret[3]) * scale))
    assert all(abs(a - b) <= 2 for a, b in zip((x, y), form['point'], strict=True))
    screen = win32gui.ClientToScreen(hwnd, (x, y))
    previous = candidates()
    for ch in 'NIHAO':
        press(d.pid, hwnd, ord(ch))
        time.sleep(.075)
    h.pump(.24)
    during = d.apply('ime')
    assert during['draft'] == draft and not any(row['kind'] == 'intent' for row in d.saved)
    assert not any(r['messages'][-1]['role'] == 'user' for r in h.lab.requests)
    d.shot(f'input-{vk}')
    assert focused(d.pid, hwnd)
    shown = candidates()
    press(d.pid, hwnd, vk)
    h.pump(.32)
    current = candidates()
    rectangles = [shown[k] for k in shown.keys() - previous.keys() - current.keys()]
    assert len(rectangles) == 1, rectangles
    rect = rectangles[0]
    assert rect[0] < rect[2] and rect[1] < rect[3]
    assert all(abs(a - b) < 40 for a, b in zip(screen, rect[:2], strict=True))
    after = d.apply('ime')
    check_text(d, draft + suffix)
    assert not any(row['kind'] == 'intent' for row in d.saved)
    result = dict(before=draft, during=during['draft'], after=after['draft'], key=vk, caret=caret,
                  preedit_bytes=during['ime']['preedit_bytes'], composing=during['composing'],
                  screen=screen, candidate=rect, form=form, dpi=context['dpi'])
    d.record('candidate', **result)
    return result


def edit(h, ui):
    """取消、确认、选择、撤销、换行和粘贴都不能提前发起用户请求。"""
    d = ui.d
    hwnd = d.activate()
    ui.focus_editor('main')
    prefix = '往右移动光标测试'
    cancel = preedit(h, d, hwnd, '', 27, '')
    for ch in prefix:
        press(d.pid, hwnd, char=ch)
        time.sleep(.03)
    check_text(d, prefix)
    commit = preedit(h, d, hwnd, prefix, 32, '你好')
    moved = {key: commit[key][0] - cancel[key][0] for key in ('screen', 'candidate')}
    assert moved['screen'] > 100 and abs(moved['candidate'] - moved['screen']) <= 3
    body = prefix + '你好'
    target = body + '🎯'
    press(d.pid, hwnd, char='🎯')
    check_text(d, target)
    press(d.pid, hwnd, 0x25, shift=True)
    bounds = [len(target.encode()), len(body.encode())]
    check_text(d, target, bounds)
    d.shot('emoji-selected')
    press(d.pid, hwnd, 8)
    check_text(d, body)
    # OMP 3057c1a 默认键位下 Windows Ctrl+Z 为挂起无操作，不得撤销；撤销使用 Ctrl+-（VK_OEM_MINUS）。
    press(d.pid, hwnd, ord('Z'), ctrl=True)
    h.pump(.15)
    after_z = d.apply('inspect')
    body_end = len(body.encode())
    assert after_z['draft'] == body and after_z['range'] == [body_end, body_end] and not after_z['composing'], after_z
    press(d.pid, hwnd, 0xBD, ctrl=True)
    check_text(d, target, bounds)
    press(d.pid, hwnd, 0x23)
    check_text(d, target)
    press(d.pid, hwnd, 13, shift=True)
    check_text(d, target + '\n')
    extra = '第二行\n第三行'
    text = target + '\n' + extra
    changed = d.apply('paste', text=extra)
    check_text(d, text)
    d.shot('multiline')
    h.pump(.3)
    assert changed['draft'] == text and not any(x['kind'] == 'intent' for x in d.saved)
    assert not any(r['messages'][-1]['role'] == 'user' for r in h.lab.requests)
    grant = h.grant
    press(d.pid, hwnd, 13)
    row = ui.result(h, 'main', 'send')
    assert row['event']['text'] == text
    h.raw(captured(grant, row['event']))
    h.wait(lambda: h.editor() and h.message(text) and h.message('pong'))
    h.snapshot('ime-sent', text=text)
    return dict(cancel=cancel, commit=commit, moved=moved, text=text, selection=bounds, early=0)


def ime(host, exe, folder):
    """真实宿主、隔离模型和系统输入在同一轮进行。必须核对最终日志和意图总数。"""
    with Lab() as lab, Desktop(exe, folder / 'native', env={'OMP_FOCUS': '1'}) as d:
        d.ready()
        ui = Interact(d)
        with session(lab, host, folder / 'ime', ui) as h:
            result = edit(h, ui)
        root = h.grant['root']
        verify_log(lab.sessions, root, [result['text']])
        total = sum(has_input(r, result['text']) for r in lab.requests)
        assert total == 1 and not any(r['kind'] == 'intent' for r in d.saved)
        result.update(root=root, requests=total)
    save(folder / 'ime.json', result)
    return result
