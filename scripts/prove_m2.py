"""用隔离发布目录中的 OMP、Rune 和回环流验证 M2 的跨切片交互。"""
import argparse
import hashlib
import json
from pathlib import Path
import threading
import time

from prove_desktop import Desktop, fixture, journal, read

ROOT = Path(__file__).resolve().parents[1]
ANSWER = ('# 读数\n\n**绿洲** 和 `rust`。\n\n|项目|值|\n|---|---|\n|读数|42|\n\n'
          '```rust\nlet value = 42;\n```\n\n[离线地址](https://example.invalid/m2)')


def controls(ui, names, *, missing=(), timeout=12):
    pending = (*names, *missing)
    end = time.monotonic() + timeout
    while True:
        state = ui.action('inspect', measure=pending)
        shown = state['geometry']
        if all(k in shown for k in names) and all(k not in shown for k in missing):
            return state
        if time.monotonic() >= end:
            raise AssertionError((names, missing, list(shown), state['focus'], state['notice']))
        time.sleep(.06)


def replace(ui, text):
    view = ui.action('click', key='editor-viewport', measure=['editor-viewport', 'editor'])
    assert view['focus'] == 'editor', view['geometry']
    ui.action('key', key='a', logo=True)
    if text:
        return ui.action('text', text=text)
    return ui.action('key', key='Backspace')


def paste(ui, server, profile):
    for n in (99, 100, 999, 1000):
        body = '\n'.join(f'样本第 {i} 行' for i in range(1, n + 1))
        state = replace(ui, body)
        assert state['draft'] == body if n < 100 else state['draft'].startswith('#') and len(state['draft']) < 12
        tray = controls(ui, ['paste-strip'])['geometry']['paste-strip']
        assert (tray[3] > 0) == (n >= 100)
        saved = list((profile / 'sessions').glob('*/local/paste-*.md'))
        if n == 1000:
            path, = saved
            assert path.read_bytes() == body.encode('utf8')
        else:
            assert not saved
        ui.action('shot', name=f'paste-{n}')
        assert not server.calls
        assert replace(ui, '')['draft'] == ''
    print('M2.3  99 行为正文。100、999、1000 行生成附件。移除后未调用模型。', flush=True)


def growth(ui, welcome):
    baseline = None
    for n, expected in ((1, 26), (2, 44), (12, 264), (13, 264), (1, 26)):
        body = '\n'.join(str(i) for i in range(n))
        assert replace(ui, body)['draft'] == body
        state = controls(ui, ['editor', 'composer', 'status'])
        x, y, width, height = state['geometry']['composer']
        if baseline is None:
            baseline = y if welcome else y + height
        assert abs(height - 59 - expected) <= 1, (n, height)
        assert abs((y if welcome else y + height) - baseline) <= 1, (n, y, baseline)
        assert x >= 0 and width > 0 and y + height <= state['geometry']['status'][1]
        assert state['focus'] == 'editor' and not state['composing']
    assert replace(ui, '')['draft'] == ''
    print('R8', '欢迎页' if welcome else '聊天页', '上下锚点、1/2/12/13 行与收缩通过。', flush=True)


def read_and_search(ui, server):
    before = len(server.calls)
    for trigger, panel in [('usageTrigger', 'usage-view'), ('memoryTrigger', 'memory-view'),
                           ('contextTrigger', 'context-view')]:
        ui.action('click', key=trigger)
        controls(ui, [panel, 'status-close'])
        ui.action('shot', name=panel)
        ui.action('click', key='status-close')
        controls(ui, ['editor'], missing=[panel])
    ui.action('click', key='editor')
    ui.action('key', key='/', alt=True)
    controls(ui, ['reading-search-field'])
    ui.action('text', text='绿洲')
    controls(ui, ['reading-result-list'])
    ui.action('shot', name='search')
    ui.action('enter')
    controls(ui, ['reading-search-trail'])
    ui.action('escape')
    controls(ui, ['editor'], missing=['reading-search-field'])
    ui.action('key', key='o', alt=True)
    controls(ui, ['m25-links'])
    ui.action('shot', name='links')
    ui.action('escape')
    controls(ui, ['editor'], missing=['m25-links'])
    assert len(server.calls) == before
    print('M2.4/M2.5  用量、内存、上下文、正文搜索和链接抽屉均未发请求。', flush=True)


def queue(ui, server, release):
    try:
        ui.ask('保持主会话运行')
        ui.wait(lambda s: s['stop'] and not s['awaiting'], 15)
        assert len(server.calls) == 1
        ui.ask('/usage')
        open_usage = controls(ui, ['usage-view'], missing=['queue-area'])
        assert open_usage['stop'] and len(server.calls) == 1
        ui.action('escape')
        controls(ui, ['editor'], missing=['usage-view'])
        assert replace(ui, '')['draft'] == ''
        ui.ask('下一项')
        controls(ui, ['queue-area'])
        ui.wait(lambda s: not s['awaiting'] and not s['draft'], 10)
        assert len(server.calls) == 1
        ui.action('shot', name='queued')
        ui.action('key', key='ArrowUp', alt=True)
        ui.wait(lambda s: '下一项' in s['draft'] and not s['awaiting'], 10)
        assert '下一项' not in str(server.calls)
        assert replace(ui, '')['draft'] == ''
    finally:
        release.set()
    ui.wait(lambda s: not s['stop'] and s['answers'] == 1 and not s['awaiting'], 18)
    assert len(server.calls) == 1
    ui.action('shot', name='rich')
    print('M2.6  忙时入队并撤回原文。停流后没有补发。', flush=True)


def both_drafts(ui):
    state = ui.wait(lambda s: (s['focus'] or '').startswith('side-editor-'))
    editor = state['focus']
    scroll = editor.replace('side-editor-', 'side-edit-scroll-', 1)
    main = '主会话保留的草稿'
    assert replace(ui, main)['draft'] == main
    assert ui.action('click', key=scroll)['focus'] == editor
    top = None
    for n, height in ((1, 26), (2, 44), (12, 264), (13, 264), (1, 26)):
        ui.action('key', key='a', ctrl=True)
        ui.action('text', text='\n'.join(str(i) for i in range(n)))
        state = ui.action('shot', name=f'side-{n}', measure=[scroll, 'composer', 'side-compose'])
        assert state['focus'] == editor and state['draft'] == main
        metrics = state['geometry']
        assert abs(metrics[scroll][3] - height) < 1, (n, metrics)
        if top is None:
            top = metrics['composer'][1]
        assert abs(metrics['composer'][1] - top) < 1
    ui.action('key', key='a', ctrl=True)
    ui.action('key', key='Backspace')
    assert replace(ui, '')['draft'] == ''


def send_paste(ui, server, profile):
    calls = len(server.calls)
    ui.action('click', key='side-close')
    controls(ui, ['editor'], missing=['side-drawer'])
    body = '\n'.join(f'片段 {i}' for i in range(100))
    replace(ui, '前置。')
    ui.action('text', text=body)
    state = ui.action('text', text='后置。')
    assert state['draft'] == '前置。#1后置。'
    ui.action('enter')
    ui.wait(lambda s: s['answers'] == 2 and not s['stop'] and not s['awaiting'], 18)
    assert len(server.calls) == calls + 1
    question = server.calls[-1][-1]
    assert question['role'] == 'user'
    text = question['content']
    if isinstance(text, list):
        text = ''.join(part['text'] for part in text if part.get('type') == 'text')
    assert text.count(body) == 1 and text.index('前置。') < text.index(body) < text.index('后置。')
    assert len([m for m in journal(profile)[1] if m['role'] == 'user']) == 2
    print('M2.3  100 行胶囊在原位置展开，回环请求包含一次完整正文。', flush=True)


def side(ui, server, profile):
    before, main = journal(profile)
    calls = len(server.calls)
    ui.ask('? 侧问样本')
    controls(ui, ['side-drawer', 'side-a-0', 'side-inject'], timeout=20)
    ui.wait(lambda s: not s['awaiting'] and not s['draft'], 10)
    ui.action('shot', name='side')
    both_drafts(ui)
    assert len(server.calls) == calls + 1 and '侧问样本' in str(server.calls[-1])
    assert journal(profile) == (before, main)
    ui.action('click', key='side-inject')
    controls(ui, ['side-confirm', 'side-confirm-send'])
    ui.action('click', key='side-confirm-cancel')
    assert len(server.calls) == calls + 1 and journal(profile) == (before, main)
    ui.action('click', key='side-inject')
    ui.action('click', key='side-confirm-send')
    controls(ui, ['side-drawer'], missing=['side-confirm'])
    ui.wait(lambda s: not s['awaiting'] and not s['stop'], 10)
    after, log = journal(profile)
    assert after == before and len(server.calls) == calls + 1
    path, = (profile / 'sessions').glob('*.jsonl')
    entries = (json.loads(row) for row in path.read_text(encoding='utf8').splitlines())
    transfer, = [e for e in entries if e['type'] == 'custom_message' and e.get('details', {}).get('btwTopic')]
    assert '独立回答' in transfer['content']
    assert [m for m in log if m['role'] == 'user'] == [m for m in main if m['role'] == 'user']
    print('M2.7  侧问和取消不写主线。确认后只注入一次。', flush=True)


def verify(package, output, case=None):
    manifest = read(package / 'desktop.json')
    if (not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:'
            or output.exists() or output.is_relative_to(ROOT) or output.is_relative_to(package)):
        raise ValueError('需要启用断言、离屏包和仓库及安装包之外的 D 盘新目录')
    for name, digest in manifest['files'].items():
        with (package / name).open('rb') as file:
            assert hashlib.file_digest(file, 'sha256').hexdigest() == digest, name
    if case in (None, 'combined'):
        combined(package, output, manifest)
    if case == 'combined':
        return
    from prove_m23_attachments import verify as attachments
    from prove_m24_rich import verify as rich
    from prove_m25_reading import verify as reading
    from prove_m26_delivery import verify as delivery
    from prove_m27_side import verify as side_topics

    for name, check in [('attachments', attachments), ('rich', rich), ('reading', reading),
                        ('delivery', delivery), ('side', side_topics)]:
        if case in (None, name):
            check(package, output / name)


def combined(package, output, manifest):
    profile = output / 'profile'
    (profile / 'workspace').mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text('composer:\n  predictions: false\n', encoding='utf8')
    release = threading.Event()

    def respond(n, emit):
        emit(dict(role='assistant', content='开始\n\n'))
        if n == 1:
            assert release.wait(55)
        emit(dict(content=ANSWER if n == 1 else '独立回答' if n == 2 else '已经带回'))

    with fixture() as server:
        server.respond = respond
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port)
        try:
            ui.wait(lambda s: s['editable'])
            growth(ui, True)
            paste(ui, server, profile)
            queue(ui, server, release)
            growth(ui, False)
            read_and_search(ui, server)
            side(ui, server, profile)
            send_paste(ui, server, profile)
        finally:
            release.set()
            ui.close()
        result = dict(files=manifest['files'], calls=len(server.calls), images=sorted(p.name for p in ui.folder.glob('*.png')))
        (output / 'verified.json').write_text(json.dumps(result, indent=2), encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--case', choices=('combined', 'attachments', 'rich', 'reading', 'delivery', 'side'))
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve(), args.case)
