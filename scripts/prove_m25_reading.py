"""在隔离的 OMP 和 Rune 离屏包里复验 R8 搜索与阅读。"""
import argparse
import json
from pathlib import Path
import time

from PIL import Image

from prove_desktop import Desktop, fixture, journal, read
from prove_m2 import ROOT, controls, replace

QUERY = 'quartzmarker'
MISS = 'no-match-z731'
DRAFT = '未发送的阅读草稿'
QUESTIONS = (
    '记录第一段',
    '记录第二段',
    '检查[第一处链接](https://first.example.invalid/r8)和[第二处链接](https://second.example.invalid/r8)',
)
PADDING = '\n\n'.join(f'留出定位间隔：第 {n:02} 段记录。' for n in range(1, 23))
ANSWERS = (
    f'# 第一份记录\n\n较早的 {QUERY}。\n\n[历史链接](https://history.example.invalid/r8)\n\n{PADDING}',
    f'# 第二份记录\n\n较晚的 {QUERY}。\n\n{PADDING}',
    '这段对话已经记录完毕。',
)
FIELD = 'reading-search-field'
SEARCH = 'reading-search'
RESULTS = 'reading-result-list'
LOAD = 'reading-search-loading'
EMPTY = 'reading-search-empty'
TRAIL = 'reading-search-trail'
SCOPE = tuple(f'reading-scope-{n}' for n in range(7))
HEADING = tuple(f'reading-heading-{n}' for n in range(1, 7))
# The result key includes a generation; request both ordinals across this scenario's queries.
ROWS = tuple(f'reading-result-{n}-{i}' for n in range(1, 33) for i in range(2))
BASE = ('stream', 'line-5', 'composer')
HINTS = 'm25-links-history'
DRAWER = 'm25-links'
DOCUMENT = 'm25-link-document'
POPUP = 'm25-link-popup'
EXTERNAL = 'm25-link-external'
DENY = 'm25-link-deny'
CONFIRM = 'm25-link-confirm'
CONFIRM_WEBVIEW = 'm25-link-confirm-webview'
CANCEL = 'm25-link-cancel-external'
CONFIRM_CONTROLS = (POPUP, DENY, CONFIRM, CONFIRM_WEBVIEW, CANCEL)


def inside(rect, viewport):
    return viewport[1] <= rect[1] + rect[3] / 2 < viewport[1] + viewport[3]


def contains(outer, inner):
    ox, oy, ow, oh = outer
    ix, iy, iw, ih = inner
    return (iw > 0 and ih > 0 and ix >= ox - 1e-3 and iy >= oy - 1e-3
            and ix + iw <= ox + ow + 1e-3 and iy + ih <= oy + oh + 1e-3)


def overlaps(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return (ax < bx + bw - 1e-3 and bx < ax + aw - 1e-3
            and ay < by + bh - 1e-3 and by < ay + ah - 1e-3)


def query(ui, value, *, select=False):
    if select:
        ui.action('key', key='a', ctrl=True)
    state = ui.action('text', text=value, measure=[LOAD, EMPTY, RESULTS])
    assert LOAD in state['geometry'] and EMPTY not in state['geometry'] and RESULTS not in state['geometry'], state
    return state


def compact_title(ui, origin):
    tools = ('toggle', 'mountain', 'minimize', 'reading-search-trigger', 'm25-links-toggle')
    pinned = ('search', 'crumb-title', 'theme', 'maximize', 'close')
    ui.action('resize', width=601, height=720)
    controls(ui, [*pinned, *tools])
    ui.action('resize', width=600, height=720)
    narrow = controls(ui, [*pinned, *BASE], missing=tools)
    assert narrow['geometry']['maximize'] == [536, 0, 32, 44]
    assert narrow['geometry']['theme'] == [500, 8, 28, 28]
    assert narrow['geometry']['crumb-title'][0] == 92
    for action, key in [('切换左侧栏', 'sidebar'), ('搜索当前对话', FIELD), ('查看链接', HINTS)]:
        ui.action('click', key='search')
        controls(ui, ['search-field'])
        ui.action('text', text=action)
        controls(ui, ['result-0'], missing=['result-1'])
        ui.action('click', key='result-0')
        opened = controls(ui, [key], missing=['global-search'])
        if key == 'sidebar':
            assert opened['focus'] == 'sidebar'
            ui.action('text', text='不得写入遮挡中的草稿')
        elif key == FIELD:
            # Wait past modal fade-in before capturing the settled frosted frame.
            time.sleep(0.35)
        ui.action('shot', name=f'narrow-{key}')
        ui.action('escape')
        restored = controls(ui, [*pinned, *BASE], missing=['sidebar', FIELD, HINTS, DRAWER])
        assert restored['focus'] == 'editor' and restored['draft'] == DRAFT
        assert restored['range'] == origin['range'] and restored['geometry'] == narrow['geometry']


def search(ui, origin):
    ui.action('key', key='/', alt=True)
    opened = controls(ui, [SEARCH, FIELD, *SCOPE, *BASE])
    assert opened['focus'] == FIELD and opened['draft'] == DRAFT
    # The modal spans the middle of the available window, not the reading toolbar.
    modal, stream = (opened['geometry'][key] for key in (SEARCH, 'stream'))
    assert modal[0] < stream[0] + stream[2] / 2 < modal[0] + modal[2], opened['geometry']
    query(ui, QUERY)
    controls(ui, [RESULTS], missing=[LOAD, EMPTY])
    query(ui, MISS, select=True)
    controls(ui, [EMPTY], missing=[LOAD, RESULTS])
    query(ui, QUERY, select=True)
    interrupted = query(ui, MISS, select=True)
    controls(ui, [EMPTY], missing=[LOAD, RESULTS])
    ui.action('shot', name='no-match')
    assert interrupted['draft'] == DRAFT

    ui.action('key', key='a', ctrl=True)
    ui.action('key', key='Backspace')
    controls(ui, [RESULTS], missing=[LOAD, EMPTY])
    for scope in range(1, 7):
        ui.action('click', key=SCOPE[scope])
        # Recent passages in 聊天 can appear before its session heading.
        groups = {HEADING[scope - 1]}
        if scope == 1:
            groups.add(HEADING[4])
        state = controls(ui, [RESULTS, *sorted(groups)],
                         missing=[LOAD, EMPTY, *(heading for heading in HEADING if heading not in groups)])
        assert state['focus'] == FIELD and state['draft'] == DRAFT
    ui.action('click', key=SCOPE[0])
    query(ui, QUERY)
    controls(ui, [RESULTS, 'reading-heading-5'], missing=[LOAD, EMPTY])
    found = ui.action('inspect', measure=ROWS)['geometry']
    first, second = sorted(found)
    assert first.rsplit('-', 1)[0] == second.rsplit('-', 1)[0], found
    ui.action('shot', name='search-results')

    def position():
        state = controls(ui, [TRAIL, 'stream'], missing=[FIELD])
        assert state['focus'] == 'stream' and state['draft'] == DRAFT
        return ui.action('inspect', measure=['stream', 'line-1', 'line-3'])['geometry']

    def at(geometry, line):
        assert line in geometry, geometry
        _, top, _, height = geometry['stream']
        assert top <= geometry[line][1] < top + height / 2, geometry

    ui.action('key', key='ArrowDown')
    ui.action('enter')
    later = position()
    at(later, 'line-3')
    ui.action('key', key='Enter', shift=True)
    early = position()
    at(early, 'line-1')
    ui.action('enter')
    assert position() == later
    ui.action('escape')
    restored = controls(ui, BASE, missing=[TRAIL, FIELD, 'bottom'])
    assert restored['geometry'] == origin['geometry'] and restored['focus'] == 'editor', restored
    assert restored['draft'] == DRAFT and restored['range'] == origin['range']

    ui.action('click', key='reading-search-trigger')
    controls(ui, [FIELD, *SCOPE])
    query(ui, QUERY)
    controls(ui, [RESULTS], missing=[LOAD, EMPTY])
    first, _ = sorted(ui.action('inspect', measure=ROWS)['geometry'])
    ui.action('click', key=first)
    assert position() == early
    ui.action('key', key='Enter', ctrl=True)
    stayed = controls(ui, ['bottom', 'stream', 'line-1'], missing=[TRAIL, FIELD])
    assert stayed['focus'] == 'stream' and stayed['draft'] == DRAFT and stayed['range'] == origin['range']
    assert stayed['geometry']['line-1'] == early['line-1'], stayed['geometry']
    ui.action('shot', name='search-stay')

    ui.action('key', key='/', alt=True)
    controls(ui, [FIELD])
    query(ui, QUERY)
    controls(ui, [RESULTS], missing=[LOAD, EMPTY])
    ui.action('key', key='ArrowDown')
    ui.action('enter')
    assert position() == later
    ui.action('escape')
    restored = controls(ui, ['stream', 'line-1', 'bottom'], missing=[TRAIL, FIELD])
    assert restored['focus'] == 'stream' and restored['draft'] == DRAFT
    assert restored['geometry']['line-1'] == early['line-1'], restored['geometry']


def confirmation(ui, name):
    controls(ui, CONFIRM_CONTROLS)
    state = ui.action('shot', name=name, measure=CONFIRM_CONTROLS)
    geometry = state['geometry']
    assert set(geometry) == set(CONFIRM_CONTROLS) and state['focus'] == CANCEL, state
    popup = geometry[POPUP]
    buttons = (CANCEL, DENY, CONFIRM, CONFIRM_WEBVIEW)
    for key in buttons:
        assert contains(popup, geometry[key]), (name, key, popup, geometry[key])
    for index, left in enumerate(buttons):
        for right in buttons[index + 1:]:
            assert not overlaps(geometry[left], geometry[right]), (name, left, right, geometry)
    ui.tree.sample()
    return geometry


def confirmation_content(ui, name, geometry):
    x, y, width, height = geometry[POPUP]
    left, top, right, bottom = map(round, (x, y, x + width, y + height))
    # The blurred backdrop shows through the 10 px rounded corners. Compare every other
    # pixel exactly, including the full destination, title, buttons and straight edges.
    corner = 10
    with Image.open(ui.folder / f'{name}.png') as shot:
        regions = ((left + corner, top, right - corner, top + corner),
                   (left, top + corner, right, bottom - corner),
                   (left + corner, bottom - corner, right - corner, bottom))
        return shot.size, shot.mode, tuple(shot.crop(area).tobytes() for area in regions)


def links(ui, origin):
    # Use the pointer to open history from the first match, where the tail is no longer visible.
    ui.action('click', key='editor-viewport')
    anchor = ['stream', 'line-1', 'bottom']
    away = controls(ui, anchor)
    ui.action('click', key='m25-links-toggle')
    history = 'm25-history-line-4-1'
    controls(ui, [DRAWER, HINTS, history], missing=[DOCUMENT])
    ui.action('click', key=history)
    controls(ui, [DRAWER, DOCUMENT, 'm25-tab-0', 'stream', 'line-1'])
    ui.tree.sample()
    ui.action('click', key='m25-link-close')
    restored = controls(ui, anchor, missing=[DRAWER, DOCUMENT])
    assert restored['geometry'] == away['geometry'] and restored['focus'] == 'editor'
    assert restored['draft'] == DRAFT and restored['range'] == away['range']

    ui.action('click', key='bottom')
    buttons = ['m25-link-line-4-0', 'm25-link-line-4-1']
    tail = controls(ui, [*BASE, *buttons], missing=['bottom'])
    assert all(inside(tail['geometry'][key], tail['geometry']['stream']) for key in buttons), tail['geometry']
    assert all(tail['geometry'][key] == origin['geometry'][key] for key in BASE)
    # The first visible letter must open the first URL, not another row in the history list.
    ui.action('key', key='o', alt=True)
    controls(ui, [DRAWER, 'm25-links-close', HINTS, 'm25-history-line-1-0'], missing=[DOCUMENT])
    ui.action('key', key='a')
    wide = controls(ui, [DRAWER, DOCUMENT, 'm25-tab-0', 'm25-tab-1', 'm25-link-prev', *BASE])
    chat, drawer = (wide['geometry'][key] for key in ('stream', DRAWER))
    # Wide window docks the right drawer side-by-side, squeezing the middle pane without overlay.
    assert chat[0] + chat[2] <= drawer[0] + 0.5, wide['geometry']
    assert chat[2] < tail['geometry']['stream'][2], wide['geometry']
    assert wide['focus'] == DOCUMENT and wide['draft'] == DRAFT
    ui.action('shot', name='reading-overlay')

    ui.tree.sample()
    ui.action('click', key=EXTERNAL)
    controls(ui, [DRAWER, DOCUMENT])
    keyboard = confirmation(ui, 'external-confirm')
    ui.action('click', key=DENY)
    cancelled = controls(ui, [DRAWER, DOCUMENT, EXTERNAL], missing=[POPUP, DENY, CONFIRM, CONFIRM_WEBVIEW])
    assert cancelled['focus'] == EXTERNAL and cancelled['draft'] == DRAFT
    ui.tree.sample()
    ui.action('click', key=EXTERNAL)
    controls(ui, [POPUP, DENY, CONFIRM, CONFIRM_WEBVIEW])
    ui.action('escape')
    controls(ui, [DRAWER, DOCUMENT, EXTERNAL], missing=[POPUP, DENY, CONFIRM, CONFIRM_WEBVIEW])
    ui.tree.sample()
    ui.action('escape')
    after = controls(ui, [*BASE, *buttons], missing=[DRAWER, DOCUMENT, 'bottom'])
    assert after['geometry'] == tail['geometry'] and after['focus'] == tail['focus']
    assert after['draft'] == DRAFT and after['range'] == tail['range']

    # Clicking the same visible link must select the existing tab, with the same URL and no duplicate.
    ui.action('click', key=buttons[0])
    controls(ui, [DOCUMENT, 'm25-tab-0', 'm25-tab-1'], missing=[HINTS, 'm25-tab-2'])
    ui.action('click', key=EXTERNAL)
    mouse = confirmation(ui, 'pointer-link-confirm')
    assert keyboard == mouse, (keyboard, mouse)
    content = confirmation_content(ui, 'external-confirm', keyboard)
    assert content == confirmation_content(ui, 'pointer-link-confirm', mouse), '键鼠确认框内容不同'
    ui.action('click', key=DENY)
    controls(ui, [DOCUMENT], missing=[POPUP, CONFIRM, CONFIRM_WEBVIEW])
    # The adjacent tab has the other URL. Its dialog must not compare equal.
    ui.action('click', key='m25-link-prev')
    ui.action('click', key=EXTERNAL)
    other = confirmation(ui, 'second-link-confirm')
    assert other == keyboard, other
    assert content != confirmation_content(ui, 'second-link-confirm', other), '不同链接显示了相同确认框内容'
    ui.action('escape')
    controls(ui, [DOCUMENT], missing=[POPUP, CONFIRM, CONFIRM_WEBVIEW])
    ui.action('click', key='m25-link-close')
    final = controls(ui, [*BASE, *buttons], missing=[DRAWER, 'bottom'])
    assert final['geometry'] == tail['geometry'] and final['draft'] == DRAFT


def search_link(ui):
    # Search results must keep the source message and the original editor when opening a drawer.
    ui.action('click', key='editor-viewport')
    origin = controls(ui, BASE)
    ui.action('key', key='/', alt=True)
    controls(ui, [FIELD, SCOPE[3]])
    ui.action('click', key=SCOPE[3])
    query(ui, 'history.example.invalid')
    controls(ui, [RESULTS, 'reading-heading-3'], missing=[LOAD, EMPTY])
    ui.action('enter')
    blocks = ['m25-source', *(f'm25-source/b{i}' for i in range(3))]
    state = controls(ui, [DRAWER, DOCUMENT, *blocks], missing=[FIELD, 'm25-tab-3'])
    assert state['focus'] == DOCUMENT and state['draft'] == DRAFT, state
    assert all(inside(state['geometry'][key], state['geometry'][DOCUMENT]) for key in blocks[1:]), state
    ui.tree.sample()
    ui.action('shot', name='search-link-source')
    ui.action('click', key='m25-link-toc')
    heading = 'm25-heading-0'
    controls(ui, [POPUP, heading])
    ui.action('click', key=heading)
    controls(ui, [DOCUMENT, *blocks], missing=[POPUP])
    ui.action('click', key=EXTERNAL)
    confirmation(ui, 'search-link-confirm')
    ui.action('click', key=DENY)
    controls(ui, [DOCUMENT, *blocks], missing=[POPUP, CONFIRM, CONFIRM_WEBVIEW])
    ui.action('click', key='m25-link-close')
    restored = controls(ui, BASE, missing=[DRAWER, DOCUMENT])
    assert restored['focus'] == origin['focus'] == 'editor', restored
    assert restored['geometry'] == origin['geometry'] and restored['draft'] == DRAFT
    assert restored['range'] == origin['range'], restored


def history_tools(ui):
    ui.action('click', key='editor-viewport')
    ui.action('key', key='End')
    ui.action('key', key='ArrowLeft', shift=True)
    origin = controls(ui, BASE, missing=['bottom'])
    assert origin['range'][0] != origin['range'][1]
    ui.action('key', key='o', alt=True)
    bar = ('reading-top', 'reading-search-trigger', 'm25-links-toggle')
    geometry = controls(ui, [*bar, 'reading-total', HINTS, 'stream'])['geometry']
    assert geometry['reading-top'][1:] == [44, geometry['stream'][2], 44]
    assert 88 <= geometry[HINTS][1] < geometry['stream'][1]
    ui.action('click', key='reading-search-trigger')
    controls(ui, [FIELD], missing=[HINTS])
    query(ui, '历史链接')
    controls(ui, [RESULTS, 'reading-heading-5', 'reading-heading-3', 'reading-heading-2'])
    ui.action('shot', name='reading-mixed-results')
    ui.action('enter')
    anchor = controls(ui, [TRAIL, 'stream', 'line-1', 'reading-hits'], missing=[DOCUMENT, FIELD])
    box = anchor['geometry'][TRAIL]
    assert box[1] + box[3] <= anchor['geometry']['stream'][1]
    ui.action('shot', name='reading-first-match')
    for key in ('reading-next', 'reading-prev'):
        ui.action('click', key=key)
        same = controls(ui, list(anchor['geometry']), missing=[DOCUMENT, FIELD])
        assert same['geometry'] == anchor['geometry']
    ui.action('click', key='reading-restore')
    restored = controls(ui, BASE, missing=[HINTS, TRAIL, FIELD, 'bottom'])
    assert restored['geometry'] == origin['geometry'] and restored['focus'] == 'editor'
    assert restored['draft'] == DRAFT and restored['range'] == origin['range']

    for name, target in [('查看历史链接', HINTS), ('打开文档预览', DOCUMENT)]:
        ui.action('key', key='/', alt=True)
        controls(ui, [FIELD, SCOPE[2]])
        ui.action('click', key=SCOPE[2])
        query(ui, name)
        controls(ui, [RESULTS, 'reading-heading-2'])
        ui.action('enter')
        controls(ui, [target], missing=[FIELD, EXTERNAL if target == HINTS else HINTS, POPUP])
        ui.action('escape')
        restored = controls(ui, BASE, missing=[DRAWER, HINTS, FIELD, 'bottom'])
        assert restored['focus'] == 'editor' and restored['geometry'] == origin['geometry']
        assert restored['range'] == origin['range'] and restored['draft'] == DRAFT


def verify(package: Path, output: Path):
    if (not __debug__ or read(package / 'desktop.json')['headless'] is not True
            or output.drive.lower() != 'd:' or output.exists()
            or output.is_relative_to(ROOT) or output.is_relative_to(package)):
        raise ValueError('需要启用断言、离屏包和仓库及安装包之外的 D 盘新目录')
    profile = output / 'profile'
    workspace = profile / 'workspace'
    workspace.mkdir(parents=True)
    (workspace / 'reading-fixture.md').write_text('隔离资料。', encoding='utf8')
    (profile / '.omp-bot.lock').touch()
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text('composer:\n  predictions: false\n', encoding='utf8')

    with fixture() as server:
        server.respond = lambda n, emit: emit(dict(role='assistant', content=ANSWERS[n - 1]))
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port)
        try:
            ui.wait(lambda s: s['editable'] and 'reading-fixture.md' in s['files'])
            for n, question in enumerate(QUESTIONS, 1):
                ui.ask(question)
                ui.wait(lambda s: s['answers'] == n and not s['awaiting'] and not s['stop'])
            root, log = journal(profile)
            assert [m['role'] for m in log] == ['user', 'assistant'] * len(QUESTIONS)
            assert [m['content'][0]['text'] for m in log if m['role'] == 'user'] == list(QUESTIONS)
            assert [m['content'][0]['text'] for m in log if m['role'] == 'assistant'] == list(ANSWERS)
            assert len(server.calls) == len(QUESTIONS)
            for call, question in zip(server.calls, QUESTIONS, strict=True):
                message = call[-1]
                assert message['role'] == 'user' and question in str(message['content'])
            assert replace(ui, DRAFT)['draft'] == DRAFT
            ui.action('key', key='ArrowLeft', shift=True)
            origin = controls(ui, BASE, missing=['bottom'])
            assert origin['range'][0] != origin['range'][1]
            assert origin['root'] == root and origin['focus'] == 'editor'
            search(ui, origin)
            ui.tree.sample()
            processes = set(ui.tree.seen)
            links(ui, origin)
            search_link(ui)
            history_tools(ui)
            ui.action('key', key='End')
            ui.action('key', key='ArrowLeft', shift=True)
            before = controls(ui, ['editor'])
            assert before['range'][0] != before['range'][1]
            compact_title(ui, before)
            ui.tree.sample()
            assert not set(ui.tree.seen).difference(processes), '预览链接或取消确认时出现了新的子进程'
            assert len(server.calls) == len(QUESTIONS) and journal(profile) == (root, log)
        finally:
            ui.close()
    result = dict(root=root, calls=len(server.calls), messages=len(log),
                  images=sorted(path.name for path in ui.folder.glob('*.png')))
    (output / 'verified.json').write_text(json.dumps(result, indent=2), encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve())
