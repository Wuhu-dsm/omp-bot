"""用回环增量和离屏 Rune 验证 M2.4，截图保留原生排版结果。"""
import argparse
import base64
import hashlib
from io import BytesIO
from itertools import groupby
import json
from pathlib import Path
import threading
import time

from PIL import Image, ImageChops, ImageStat

from prove_desktop import Desktop, fixture, read
from prove_m2 import ROOT, controls, replace

QUESTION = '检查流式富内容'
DRAFT = '请保留这份未发送草稿 🌱'
THOUGHT = '先核对分式，再核对两段代码和图像。'
START = ('分段起点\n\n| 通道 | 读数 |\n| :--- | ---: |\n| 温度 | 42 |\n| 速度 | 7 |\n\n'
         '$$\n\\frac{60}{1+2} = 20\n$$\n\n'
         '```rust\nfn first() -> u32 { 42 }\n```\n\n'
         '```python\ndef second():\n')
CODE_END = '    return "第二段 🐍"\n```\n\n'
SVG_COLOR = (235, 22, 143)
PNG_COLOR = (18, 209, 123)
DELAY = 8
REQUEST_ID = 'native-rich-01'
DIAGNOSTIC_HEAD = 'request-diagnostic-head'
DIAGNOSTIC_DETAILS = 'request-diagnostic-details'
DIAGNOSTIC_COPY = 'request-diagnostic-copy'
DIAGNOSTIC_KEYS = (DIAGNOSTIC_HEAD, DIAGNOSTIC_DETAILS, DIAGNOSTIC_COPY)
BLOCK_KEYS = tuple(f'b{i}' for i in range(11))


def media_source(port):
    data = BytesIO()
    Image.new('RGB', (92, 30), PNG_COLOR).save(data, format='PNG')
    png = base64.b64encode(data.getvalue()).decode('ascii')
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="116" height="30" viewBox="0 0 116 30">'
            '<rect width="116" height="30" rx="3" fill="#eb168f"/></svg>\n\n'
            f'<img alt="绿色栅格块" src="data:image/png;base64,{png}">\n\n'
            '<iframe title="网页只显示为卡片" src="https://example.invalid/never-embed"></iframe>\n\n'
            f'<iframe title="不读取回环页面" src="http://127.0.0.1:{port}/never-embed"></iframe>\n\n')


def shot(ui, name, *, measure=()):
    return ui.action('shot', name=name, measure=measure)


def pixels(image, colors):
    channels = image.convert('RGB').split()
    marks = {}
    for color in colors:
        red, green, blue = (channel.point([255 if i == target else 0 for i in range(256)])
                            for channel, target in zip(channels, color, strict=True))
        mask = ImageChops.darker(ImageChops.darker(red, green), blue)
        box = mask.getbbox()
        if box is not None:
            ink = mask.crop(box)
            marks[color] = (box, ink.histogram()[-1], hashlib.sha256(ink.tobytes()).hexdigest())
    return marks


def clip(rect):
    x, y, w, h = rect
    return tuple(round(v) for v in (x, y, x + w, y + h))


def check_rich_blocks(ui):
    name = 'stream-code-table-math'
    # Rune can paint the source before the lazy wasmi math worker finishes cold start. Wait for the rendered fraction.
    deadline = time.monotonic() + 20
    while True:
        state = shot(ui, name, measure=('b1', 'b2', 'b3', 'b4', 'th', 'r0', 'r1', 'stream'))
        assert state['stop'] and state['texts'] == [START]
        layout = state['geometry']
        with Image.open(ui.folder / f'{name}.png') as image:
            fraction = image.crop(clip(layout['b2'])).convert('L')
            center = fraction.width // 2
            math = fraction.crop((center - 42, 0, center + 6, fraction.height))
        bar = []
        for y in range(math.height):
            # Sub-pixel fraction rule coverage can sit around lum ~143 over light bg (~224) while glyphs stay < 100.
            line = (math.getpixel((x, y)) < 160 for x in range(math.width))
            if any(ink and sum(1 for _ in run) >= 26 for ink, run in groupby(line)):
                bar.append(y)
        if bar:
            break
        assert time.monotonic() < deadline, ('分式未完成排版', layout['b2'])
    assert math.crop((0, 0, math.width, bar[0])).getextrema()[0] < 100
    assert math.crop((0, bar[-1] + 1, math.width, math.height)).getextrema()[0] < 100
    table, fraction, rust, python = (layout[f'b{i}'] for i in range(1, 5))
    heading, warm, fast = (layout[k] for k in ('th', 'r0', 'r1'))
    assert heading[1] < warm[1] < fast[1] < fraction[1] < rust[1] < python[1], layout
    assert abs(heading[2] - warm[2]) < 1 and abs(warm[2] - fast[2]) < 1
    assert table[0::2] == rust[0::2] == python[0::2] == fraction[0::2], layout
    assert python[1] + python[3] <= layout['stream'][1] + layout['stream'][3]

    with Image.open(ui.folder / f'{name}.png') as image:
        # Both fenced blocks paint keyword and function colors. The second fence is still open.
        for code in (rust, python):
            x, y, _, _ = clip(code)
            colors = image.crop((x + 8, y + 8, x + 190, y + 36)).convert('RGB').getcolors(182 * 28)
            for tone in ((135, 71, 109), (45, 96, 132)):
                count = sum(n for n, color in colors
                            if all(abs(a - b) <= 16 for a, b in zip(color, tone, strict=True)))
                assert count >= 8, (code, tone, count)
    return layout


def snapshot_media(ui, name):
    deadline = time.monotonic() + 12
    while True:
        state = shot(ui, name, measure=(*DIAGNOSTIC_KEYS, *BLOCK_KEYS, 'stream'))
        with Image.open(ui.folder / f'{name}.png') as image:
            marks = pixels(image, (SVG_COLOR, PNG_COLOR))
        if len(marks) == 2:
            layout = state['geometry']
            for color, key in ((SVG_COLOR, 'b5'), (PNG_COLOR, 'b6')):
                bounds, count, _ = marks[color]
                assert count > 1500 and abs(bounds[1] - layout[key][1]) <= 2, (marks, layout)
            assert abs(layout['b5'][2] - 116) <= 1 and abs(layout['b5'][3] - 30) <= 1, layout['b5']
            assert abs(layout['b6'][2] - 92) <= 1 and abs(layout['b6'][3] - 30) <= 1, layout['b6']
            assert marks[SVG_COLOR][0][3] <= marks[PNG_COLOR][0][1] <= layout['b7'][1] < layout['b8'][1]
            assert layout['b7'][3] > layout['b8'][3] + 40, layout
            return state, marks
        assert time.monotonic() < deadline, (name, marks, state['geometry'])


def media_shape(marks):
    return {color: (x1 - x0, y1 - y0, count, digest)
            for color, ((x0, y0, x1, y1), count, digest) in marks.items()}


def session_rows(profile, root):
    path, = (profile / 'sessions').glob(f'*_{root}.jsonl')
    return path.read_bytes()


def session_messages(log):
    return [e['message'] for e in map(json.loads, log.splitlines()) if e['type'] == 'message']


def preserved(before, after):
    for field in ('root', 'draft', 'range', 'users', 'texts', 'stop'):
        assert before[field] == after[field], field


def shortcuts(ui):
    initial = ui.wait(lambda s: s['thoughts'] and s['thoughtBodies'], timeout=12)
    thought_key = initial['thoughts'][0]
    body_key = initial['thoughtBodies'][0]
    keys = (thought_key, body_key, 'editor', 'status-close', 'settings-close', 'theme')
    present = controls(ui, [thought_key, 'editor'], missing=[body_key, 'status-close'])
    assert present['stop']
    before = shot(ui, 'thought-open', measure=keys)
    ui.action('key', key='t', ctrl=True)
    shown = shot(ui, 'thought-after-ctrl-t', measure=keys)
    preserved(before, shown)
    assert shown['focus'] == before['focus'] == 'editor'
    ui.action('key', key='l', alt=True)
    redrawn = shot(ui, 'thought-after-alt-l', measure=keys)
    preserved(shown, redrawn)
    assert redrawn['focus'] == 'editor' and redrawn['overview'] == before['overview']
    ui.action('key', key='t', ctrl=True)
    closed = shot(ui, 'thought-after-second-ctrl-t', measure=keys)
    preserved(before, closed)
    assert closed['focus'] == 'editor'
    # The isolated profile starts dark. Rune's offscreen system theme is light.
    def icon(name, state):
        x, y, width, height = state['geometry']['theme']
        bounds = tuple(round(v) for v in (x + 5, y + 5, x + width - 5, y + height - 5))
        with Image.open(ui.folder / f'{name}.png') as image:
            return ImageStat.Stat(image.convert('L').crop(bounds)).mean[0]

    assert icon('thought-after-alt-l', redrawn) > icon('thought-after-ctrl-t', shown) + 30
    return thought_key, body_key, [(name, sorted(set(state['geometry']) - {'theme'})) for name, state in
            [('collapsed', before), ('Ctrl+T', shown), ('Alt+L', redrawn), ('Ctrl+T', closed)]]


def within_stream(layout, key):
    x, y, w, h = layout[key]
    sx, sy, sw, sh = layout['stream']
    assert sx <= x < x + w <= sx + sw and sy <= y < y + h <= sy + sh, (key, layout)


def check_diagnostic(ui, initial, sent_at):
    keys = (*DIAGNOSTIC_KEYS, 'stream')
    assert time.monotonic() - sent_at < DELAY, '重挂媒体截图必须早于诊断阈值'
    assert not initial['geometry'].keys() & DIAGNOSTIC_KEYS
    last_hidden = None
    while True:
        inspected_at = time.monotonic() - sent_at
        state = ui.action('inspect', measure=keys)
        elapsed = time.monotonic() - sent_at
        assert elapsed < DELAY + 8, (elapsed, state['geometry'])
        if DIAGNOSTIC_HEAD in state['geometry']:
            break
        assert not state['geometry'].keys() & DIAGNOSTIC_KEYS
        if elapsed < DELAY:
            last_hidden = inspected_at
        time.sleep(.06)
    assert last_hidden is not None and DELAY - 1 <= last_hidden < DELAY <= elapsed and state['stop'], (
        last_hidden, elapsed)
    preserved(initial, state)

    collapsed = shot(ui, 'diagnostic-closed', measure=keys)
    closed = collapsed['geometry']
    assert closed.keys() & DIAGNOSTIC_KEYS == {DIAGNOSTIC_HEAD}, closed
    assert closed[DIAGNOSTIC_HEAD][3] >= 30
    within_stream(closed, DIAGNOSTIC_HEAD)

    ui.action('click', key=DIAGNOSTIC_HEAD)
    expanded = shot(ui, 'diagnostic-open', measure=keys)
    layout = expanded['geometry']
    for key in DIAGNOSTIC_KEYS:
        within_stream(layout, key)
    _, hy, _, hh = layout[DIAGNOSTIC_HEAD]
    _, dy, _, dh = layout[DIAGNOSTIC_DETAILS]
    assert dy >= hy + hh and dy + dh - hy >= closed[DIAGNOSTIC_HEAD][3] + 55, layout
    preserved(collapsed, expanded)

    ui.action('click', key=DIAGNOSTIC_COPY)
    copied = ui.action('inspect', readClipboard=True)
    preserved(expanded, copied)
    assert copied['clipboardContents'], copied['notice']
    report = copied['clipboardContents'].splitlines()
    assert report[0].startswith('已 ') and '未收到数据' in report[0], report
    assert f'请求 {REQUEST_ID}' in report, report
    assert any('fake-model' in row and 'HTTP' in row and '第 1 次尝试' in row for row in report), report
    assert any(' 前发出' in row and '上次事件在 ' in row for row in report), report
    return last_hidden, elapsed, report


def rebuild(ui, before):
    ui.action('lose-view')
    restored = ui.wait(lambda s: s['attached'] and s['frame'] and s['frame'] > before['frame'], timeout=15)
    preserved(before, restored)
    return restored['frame']


def verify(package: Path, output: Path):
    manifest = read(package / 'desktop.json')
    if (not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:'
            or output.exists() or output.is_relative_to(ROOT) or output.is_relative_to(package)):
        raise ValueError('需要启用断言、离屏包和软件包及仓库之外的 D 盘新目录')
    profile = output / 'profile'
    (profile / 'workspace').mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text(
        f'composer:\n  predictions: false\ndisplay:\n  requestStatusDelaySeconds: {DELAY}\n', encoding='utf8')
    gates = [threading.Event() for _ in range(5)]
    checkpoints = []
    long_start = '```text\nLONG-HEAD 🌱\n'
    long_middle = ''.join(f'{i:03} {"abcdefghij" * 8}\n' for i in range(240))
    long_head = long_start + long_middle
    long_end = 'LONG-TAIL 🧭\n```\n\n分段终点。\n'

    with fixture() as server:
        embedded_visits = []

        class RichFixture(server.RequestHandlerClass):
            def do_GET(self):
                if self.path == '/never-embed':
                    embedded_visits.append(self.path)
                self.send_error(404)

            def end_headers(self):
                if self.command == 'POST':
                    self.send_header('x-request-id', REQUEST_ID)
                super().end_headers()

        server.RequestHandlerClass = RichFixture
        media = media_source(server.server_port)
        response = START + CODE_END + media + long_head + long_end

        def respond(n, emit):
            assert n == 1
            emit(dict(role='assistant', reasoning_content=THOUGHT))
            for gate, part in zip(gates, (START, CODE_END + media, long_start, long_middle, long_end), strict=True):
                assert gate.wait(65), '未放行下一段回环增量'
                checkpoints.append(time.monotonic())
                emit(dict(content=part))

        server.respond = respond
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port)
        try:
            root = ui.wait(lambda s: s['editable'])['root']
            ui.ask(QUESTION)
            ui.wait(lambda s: s['stop'] and not s['awaiting'])
            assert replace(ui, DRAFT)['draft'] == DRAFT
            thought_key, body_key, shortcut_controls = shortcuts(ui)
            assert len(server.calls) == 1
            gates[0].set()
            ui.wait(lambda s: s['texts'] == [START], timeout=15)
            rich = check_rich_blocks(ui)

            gates[1].set()
            prefix = START + CODE_END + media
            ui.wait(lambda s: s['texts'] == [prefix], timeout=15)
            before, original_marks = snapshot_media(ui, 'stream-before-rebuild')
            assert not before['geometry'].keys() & DIAGNOSTIC_KEYS
            media_frame = rebuild(ui, before)
            rebuilt, restored_marks = snapshot_media(ui, 'stream-after-rebuild')
            preserved(before, rebuilt)
            assert rebuilt['draft'] == DRAFT and rebuilt['texts'] == [prefix]
            assert media_shape(original_marks) == media_shape(restored_marks)
            assert not embedded_visits and len(server.calls) == 1
            diagnostic_hidden, diagnostic_delay, diagnostic_report = check_diagnostic(ui, rebuilt, checkpoints[1])

            gates[2].set()
            ui.wait(lambda s: s['texts'] == [prefix + long_start], timeout=15)
            flowing = controls(ui, ['editor', 'b9'], missing=DIAGNOSTIC_KEYS)
            assert flowing['draft'] == DRAFT and flowing['stop']
            absent = shot(ui, 'diagnostic-after-resume', measure=(*DIAGNOSTIC_KEYS, 'b9', 'stream'))
            assert not absent['geometry'].keys() & DIAGNOSTIC_KEYS
            within_stream(absent['geometry'], 'b9')
            preserved(flowing, absent)

            gates[3].set()
            ui.wait(lambda s: s['texts'] == [prefix + long_head], timeout=15)
            long = controls(ui, ['editor'], missing=DIAGNOSTIC_KEYS)
            assert long['draft'] == DRAFT and long['stop']
            long_keys = ('b9', 'stream')
            long = shot(ui, 'stream-long-before-rebuild', measure=long_keys)
            long_frame = rebuild(ui, long)
            long_restored = shot(ui, 'stream-long-after-rebuild', measure=long_keys)
            preserved(long, long_restored)
            assert long_restored['geometry'] == long['geometry']
            assert long_restored['geometry']['b9'][3] >= long_restored['geometry']['stream'][3] * 6
            gates[4].set()
            final = ui.wait(lambda s: not s['stop'] and not s['awaiting'] and s['texts'] == [response], timeout=20)
            assert final['users'] == [QUESTION] and final['answers'] == 1 and final['draft'] == DRAFT
            settled = shot(ui, 'stream-settled', measure=(*DIAGNOSTIC_KEYS, *BLOCK_KEYS))
            assert not settled['geometry'].keys() & DIAGNOSTIC_KEYS

            journal = session_rows(profile, root)
            user, assistant = session_messages(journal)
            assert user['role'] == 'user' and assistant['role'] == 'assistant'
            assert ''.join(part['text'] for part in user['content'] if part['type'] == 'text') == QUESTION
            assert ''.join(part['text'] for part in assistant['content'] if part['type'] == 'text') == response
            assert [part['thinking'] for part in assistant['content'] if part['type'] == 'thinking'] == [THOUGHT]
            assert server.calls[0][-1]['role'] == 'user' and QUESTION in str(server.calls[0][-1]['content'])

            ui.action('click', key='new-chat')
            new = ui.wait(lambda s: s['root'] != root and s['editable'] and root in s['sessions'], timeout=18)
            assert not new['draft'] and not new['texts']
            ui.action('click', key='session-' + root)
            resumed = ui.wait(lambda s: s['root'] == root and s['editable'] and s['texts'] == [response], timeout=18)
            preserved(final, resumed)
            assert session_messages(session_rows(profile, root)) == [user, assistant]
            restored = shot(ui, 'history-resumed', measure=(*DIAGNOSTIC_KEYS, *BLOCK_KEYS, 'stream'))
            assert not restored['geometry'].keys() & DIAGNOSTIC_KEYS
            ui.action('click', key='stream')
            ui.action('key', key='Home', ctrl=True)
            top = shot(ui, 'history-rich-start', measure=(*BLOCK_KEYS, 'stream'))
            assert top['geometry']['b0'][1] >= top['geometry']['stream'][1], top['geometry']
            ui.action('key', key='PageDown')
            page = shot(ui, 'history-next-page', measure=('b5', 'stream'))['geometry']
            assert top['geometry']['b5'][1] - page['b5'][1] > page['stream'][3] / 2, page
            for _ in range(4):
                ui.action('key', key='ArrowUp', ctrl=True)
            history, history_marks = snapshot_media(ui, 'history-rich-media')
            assert abs(history['geometry']['b5'][1] - page['b5'][1] - 4 * 14 * 1.46) < 1
            assert media_shape(restored_marks) == media_shape(history_marks), history_marks
            assert history['texts'] == [response] and history['draft'] == DRAFT
            assert len(server.calls) == 1 and not embedded_visits
        finally:
            for gate in gates:
                gate.set()
            ui.close()

    collapsed_keys = sorted(['editor', thought_key])
    expanded_keys = sorted(['editor', thought_key, body_key])
    shortcut_ok = [shown for _, shown in shortcut_controls] == [
        collapsed_keys, expanded_keys, expanded_keys, collapsed_keys]
    proof = dict(package=manifest['omp_fork'], window=manifest['files']['rune-bin/rune-window.exe'],
                 requests=len(server.calls), iframe_fetches=embedded_visits,
                 rebuild_frames=[[before['frame'], media_frame], [long['frame'], long_frame]],
                 diagnostic_delay_seconds=diagnostic_delay, diagnostic_last_hidden_seconds=diagnostic_hidden,
                 diagnostic_report=diagnostic_report, response_bytes=len(response.encode()),
                 response_sha256=hashlib.sha256(response.encode()).hexdigest(),
                 media={str(k): value for k, value in restored_marks.items()}, rich_layout=rich,
                 shortcuts=shortcut_controls, shortcuts_passed=shortcut_ok,
                 screenshots=sorted(path.name for path in ui.folder.glob('*.png')))
    result = 'verified.json' if shortcut_ok else 'failed.json'
    (output / result).write_text(json.dumps(proof, indent=2), encoding='utf8')
    assert shortcut_ok, shortcut_controls
    print('M2.4 原生富内容、流中重挂、诊断、快捷键及历史恢复通过。', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve())
