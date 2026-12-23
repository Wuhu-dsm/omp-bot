"""F04。只操作调用方已加载的单窗 W2 初始页，不启动窗口或访问系统剪贴板。"""
import ctypes
import hashlib
import json
from pathlib import Path

from native_input import characters, click, enter, focused, press, user, win32gui
from replay_load import LOCK


def reference(replay):
    """按冻结输入独立计算两个端点之间的完整源文与局部可见文本。"""
    digest = hashlib.sha256()
    rows = []
    with (replay / 'W2.jsonl').open('rb') as source:
        for line in source:
            digest.update(line)
            if len(rows) == 202 or (not rows and b'"m4900"' not in line):
                continue
            for op in json.loads(line)['payload']['ops']:
                if len(rows) < 202 and op[:3] == ['add', f'm{4900 + len(rows)}', 'main']:
                    rows.append(op[4]['p']['text'])
    assert digest.hexdigest() == LOCK['W2.jsonl'] and len(rows) == 202
    full = '\n'.join(rows[:-1])
    visible = '\n\n'.join(text.replace('**', '') for text in rows)
    start = visible.index('- 第 1 行')
    end = visible.index('- 第 2 行', visible.index('消息 05101')) + len('- 第 2 行')
    return full, visible[start:end]


def guard(d, hwnd):
    if not focused(d.pid, hwnd):
        raise RuntimeError('阅读验证期间原生窗口已失焦，停止输入')


def focus_control(d, hwnd, key):
    """焦点请求在绘制时生效。查找和编辑使用真实控件，文档区不点击任何文本。"""
    guard(d, hwnd)
    if key == 'stream':
        d.apply('reader')
    else:
        click(d.pid, hwnd, d.state['main'][key])
    for _ in range(8):
        row = d.apply('inspect')
        state = d.painted(row['tag'])
        guard(d, hwnd)
        if row['focus'] == key and state['focused']:
            return state
    raise AssertionError(('焦点未到达', key, row['focus']))


def visible(s, key):
    rect = s[key]
    top, height = s['stream'][1::2]
    return rect and top <= rect[1] < top + height


def at_end(s):
    return s['last'] and not s['far'] and not s['bottom'] and not s['m5000']


def point(d, hwnd, target):
    """在当前已排版的 Markdown 子块上取点。首次布局时目标行可能尚未挂载。"""
    key, dx, dy = target
    tag = d.apply('locate', text=f'消息 {int(key[1:]):05d}', select=True)['tag']
    state = d.painted(tag)
    if not visible(state, key):
        state = d.painted(d.apply('inspect')['tag'], condition=lambda s: visible(s, key))
    x, y, width, height = state[key]
    sx, sy, sw, sh = state['stream']
    assert 0 <= dx < width and 0 <= dy < height and sx <= x + dx < sx + sw and sy <= y + dy < sy + sh
    guard(d, hwnd)
    scale = user.GetDpiForWindow(ctypes.c_void_p(hwnd)) / 96
    assert scale > 0
    return state, (round((x + dx) * scale), round((y + dy) * scale))


def selection(d, hwnd, name, start, end, expected):
    """只向自有 HWND 投递拖动序列。跨屏定位时保留按下端点，不需要系统 Shift 或 Ctrl+C。"""
    def mouse(message, flags, pos):
        guard(d, hwnd)
        win32gui.PostMessage(hwnd, message, flags, pos[0] | pos[1] << 16)

    _, origin = point(d, hwnd, start)
    cursor = origin
    mouse(0x200, 0, cursor)
    mouse(0x201, 1, cursor)
    try:
        mouse(0x200, 1, (cursor[0] + 12, cursor[1]))
        d.painted(d.apply('inspect')['tag'])
        state, cursor = point(d, hwnd, end)
        assert not state[start[0]], '起点仍然挂载，未覆盖跨屏选择'
        mouse(0x200, 1, cursor)
    finally:
        mouse(0x202, 0, cursor)
    # 只核对抬起后的新版本，过滤跳转途中的临时选区。Desktop 会保留先于 applied 到达的 selected。
    d.painted(d.apply('inspect')['tag'])
    tag = d.apply('inspect')['tag']
    d.painted(tag)
    event = d.wait('selected', tag=tag)
    actual = event['text'].encode()
    result = dict(case=name, tag=tag, start=origin, end=cursor, backward=event['backward'],
                  paths=event['paths'], offsets=event['byte_offsets'], bytes=len(actual),
                  sha256=hashlib.sha256(actual).hexdigest(), expected=hashlib.sha256(expected.encode()).hexdigest())
    d.record('reading_selection', **result)
    assert (event['first'], event['end']) == (4899, 5100) and not event['truncated'], result
    assert result['backward'] == (start[0] == 'm5101') and actual == expected.encode(), result
    d.shot('reading-' + name)
    d.painted(d.apply('bottom')['tag'], condition=at_end)
    focus_control(d, hwnd, 'editor')
    return result


def check_reading(d, replay: Path):
    """单窗 W2 功能段。完成后留在底部，焦点回到空编辑器，原 101 帧页面继续可用。"""
    full, partial = reference(replay)
    hwnd = d.handle()
    guard(d, hwnd)
    first = d.painted(d.state['main']['tag'], condition=at_end)
    assert not first['draft'] and not first['query_text'] and not first['readonly']
    query = '消息 05000'
    hits = []
    for mode in ('find', 'enter'):
        state = focus_control(d, hwnd, 'query')
        if mode == 'find':
            characters(d.pid, hwnd, query)
            state = d.painted(state['tag'], condition=lambda s: s['query_text'] == query)
            guard(d, hwnd)
            click(d.pid, hwnd, state['find'])
        else:
            assert state['query_text'] == query
            enter(d.pid, hwnd)
        hit = d.painted(state['tag'], condition=lambda s: s['far'] and not s['last'] and
                        s['bottom'] and visible(s, 'm5000'))
        inventory = d.wait('inventory', tag=d.command('inventory'))
        assert inventory['frame'] == 101 and 'm5000' in dict(inventory['rows']), inventory
        hits.append(hit['m5000'])
        d.record('reading_search', method=mode, query=query, target=hit['m5000'], anchors=inventory['rows'])
        if mode == 'find':
            d.shot('reading-search')
            guard(d, hwnd)
            click(d.pid, hwnd, hit['bottom'])
            d.painted(inventory['tag'], condition=at_end)
    editor = focus_control(d, hwnd, 'editor')
    characters(d.pid, hwnd, 'abc')
    state = d.painted(editor['tag'], condition=lambda s: s['draft'] == 'abc' and s['range'] == [3, 3])
    for vk, caret in ((0x24, 0), (0x23, 3)):
        press(d.pid, hwnd, vk, ctrl=True)
        state = d.painted(state['tag'], condition=lambda s: s['range'] == [caret, caret])
        assert visible(state, 'm5000') and state['far'] and state['draft'] == 'abc'
    d.painted(d.apply('reset')['tag'], condition=lambda s: not s['draft'])
    reader = focus_control(d, hwnd, 'stream')
    press(d.pid, hwnd, 0x24, ctrl=True)
    top = d.painted(reader['tag'], condition=lambda s: s['far'] and visible(s, 'm1') and not s['last'])
    d.shot('reading-first')
    press(d.pid, hwnd, 0x23, ctrl=True)
    tail = d.painted(top['tag'], condition=at_end)
    d.record('reading_navigation', first=top['m1'], last=tail['last'])
    start, end = ('m4900', 25, 52), ('m5101', 67, 77)
    checks = [
        selection(d, hwnd, 'whole', ('m4900', 1, 19), ('m5101', 1, 19), full),
        selection(d, hwnd, 'forward', start, end, partial),
        selection(d, hwnd, 'backward', end, start, partial),
    ]
    final = d.state['main']
    assert at_end(final) and not final['draft'] and final['focused']
    d.shot('reading-bottom')
    return dict(hits=hits, selections=checks, first=top['m1'], last=final['last'])
