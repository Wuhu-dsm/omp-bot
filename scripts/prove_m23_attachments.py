"""在隔离的 Rune 窗口和同一 OMP 根中比较草稿、模型实际请求和历史。"""
import json
from base64 import b64decode
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from threading import Event

from PIL import Image

from prove_desktop import Desktop, fixture, journal
from prove_m2 import controls, replace


def menu_paste(ui, text):
    ui.action('clipboard', text=text)
    ui.action('click', key='attachBtn')
    controls(ui, ['picker-choice'])
    ui.action('click', key='picker-choice')


def choose_file(ui, name):
    ui.action('click', key='attachBtn')
    controls(ui, ['picker-files'])
    ui.action('click', key='picker-files')
    state = controls(ui, ['picker-item-0'])
    available = [path for path in state['files'] if path not in state['attachments']]
    key = f'picker-item-{available.index(name)}'
    controls(ui, [key])
    ui.action('click', key=key)


def paste_cases(ui, server, profile):
    body = '\n'.join(f'原稿第 {i} 行' for i in range(100))
    ui.action('clipboard', text=body)
    ui.action('key', key='v', ctrl=True, shift=True)
    pasted = ui.wait(lambda s: s['draft'] == body, 6)
    assert pasted['range'] == [len(body.encode())] * 2
    assert controls(ui, ['paste-strip'])['geometry']['paste-strip'][3] == 0
    assert replace(ui, '')['draft'] == ''
    menu_paste(ui, body)
    ui.wait(lambda s: s['draft'] == '#1', 6)
    ui.action('click', key='paste-strip', offset=[30, 20])
    controls(ui, ['paste-preview', 'paste-inspector-edit'])
    ui.action('click', key='paste-inspector-edit')
    controls(ui, ['paste-edit', 'paste-save'])
    ui.action('key', key='a', ctrl=True)
    edited = '改过的第一行\n第二行'
    ui.action('text', text=edited)
    ui.action('click', key='paste-save')
    controls(ui, ['paste-preview', 'paste-expand'], missing=['paste-edit'])
    ui.action('click', key='paste-expand')
    ui.wait(lambda s: s['draft'] == edited, 6)
    assert replace(ui, '')['draft'] == ''
    ui.action('text', text=body)
    choose_file(ui, 'info.txt')
    state = ui.wait(lambda s: s['attachments'] == ['info.txt'], 6)
    assert state['draft'] == '#1#2', state['draft']
    assert ui.action('text', text=body)['draft'] == '#1#2#3'
    ui.action('shot', name='mixed')
    ui.action('click', key='remove-attachment-0')
    assert ui.wait(lambda s: not s['attachments'], 6)['draft'] == '#1#3'
    ui.action('click', key='paste-strip', offset=[30, 20])
    controls(ui, ['paste-preview', 'paste-remove'])
    ui.action('click', key='paste-remove')
    ui.wait(lambda s: s['draft'] == '#3', 6)
    assert replace(ui, '')['draft'] == ''
    for mode in ('temporary', 'named', 'plain'):
        value = f'demo-{mode}-8vrP6qZ-fake'
        text = f'password="{value}"'
        if mode == 'temporary':
            menu_paste(ui, text)
        else:
            ui.action('text', text=text)
        ready = controls(ui, ['paste-popup', 'paste-name', 'paste-plain', 'paste-confirm', 'composer'])
        assert not ready['draft'] and ready['focus'] == 'paste-name'
        card, button, composer = (ready['geometry'][k] for k in ('paste-popup', 'paste-confirm', 'composer'))
        assert card[1] + card[3] + 8 == composer[1] and card[3] == 196
        assert button[0] + button[2] + 12 == card[0] + card[2]
        assert value not in json.dumps(ready) and not server.calls
        if mode == 'named':
            ui.action('commit', text='m23-sample')
        if mode == 'plain':
            ui.action('escape')
            ui.wait(lambda s: s['draft'] == text, 6)
        else:
            ui.action('enter')
            token = '@s:m23-sample' if mode == 'named' else '临时密钥 #'
            protected = ui.wait(lambda s: token in s['draft'], 6)
            assert value not in json.dumps(protected) and not server.calls
        controls(ui, ['editor'], missing=['paste-popup'])
        assert replace(ui, '')['draft'] == ''
        assert not any(value.encode() in path.read_bytes() for path in (profile / 'sessions').rglob('*.jsonl'))
    assert not server.calls
    print('M2.3 粘贴菜单、原样快捷键、编辑展开、混排序号及临时、命名和明文选择通过。', flush=True)


def model(ui, name):
    ui.action('click', key='modelTrigger')
    controls(ui, ['picker-choice'])
    ui.action('click', key='picker-choice')
    choices = controls(ui, ['picker-item-1'])
    ui.action('click', key=f'picker-item-{choices["models"].index("localtest/" + name)}')
    return ui.wait(lambda s: s['model'] == name and not s['picker'] and s['editable'], 12)


def file_cases(ui, server):
    incoming = ui.folder / 'input'
    incoming.mkdir()
    Image.new('RGB', (45, 27), (25, 112, 165)).save(incoming / 'clipboard.png')
    (incoming / 'readme.txt').write_text('仅拖入的内容', encoding='utf8')
    (incoming / 'bad.png').write_bytes(b'not an image')
    with (incoming / 'large.png').open('wb') as file:
        file.truncate(20 * 1024 * 1024 + 1)
    replace(ui, '文件草稿 ')
    for width in (500, 430, 431, 960):
        ui.action('resize', width=width, height=760)
        if width == 430:
            controls(ui, ['modelTrigger'], missing=['model-vision'])
        else:
            shown = controls(ui, ['modelTrigger', 'model-vision'])
            icon = shown['geometry']['model-vision']
            button = shown['geometry']['modelTrigger']
            assert icon[2:] == [12, 12] and button[0] < icon[0] < button[0] + button[2] - icon[2]
        assert not server.calls
    ui.action('drag', paths=['clipboard.png'])
    controls(ui, ['file-drop-highlight'])
    ui.action('drag-leave')
    left = controls(ui, ['editor'], missing=['file-drop-highlight'])
    assert left['draft'] == '文件草稿 ' and not left['attachments']
    ui.action('drop', paths=['bad.png', 'large.png', 'readme.txt', 'clipboard.png'])
    mixed = controls(ui, ['attachment-errors', 'attachment-0', 'view-attachment-1'])
    assert len(mixed['attachments']) == 2 and mixed['draft'].count('#') == 2
    assert ui.action('text', text='尾')['draft'] == mixed['draft'] + '尾'
    assert ui.action('key', key='Backspace')['draft'] == mixed['draft']
    ui.action('shot', name='file-errors')
    ui.action('click', key='view-attachment-1')
    controls(ui, ['image-preview', 'close-image-preview'])
    ui.action('shot', name='image')
    ui.action('escape')
    assert controls(ui, ['view-attachment-1'], missing=['image-preview'])['focus'] == 'view-attachment-1'
    model(ui, 'fake-text')
    retained = controls(ui, ['nonvisual-image', 'keep-image-draft', 'choose-vision-model'])
    assert retained['attachments'] == mixed['attachments'] and retained['draft'] == mixed['draft']
    assert retained['focus'] == 'keep-image-draft'
    keep, switch = (retained['geometry'][k] for k in ('keep-image-draft', 'choose-vision-model'))
    assert keep[0] + keep[2] + 10 == switch[0] and keep[1] + keep[3] / 2 == switch[1] + switch[3] / 2
    ui.action('click', key='keep-image-draft')
    visible = controls(ui, ['editor-viewport', 'image-notice', 'commands'], missing=['nonvisual-image', 'model-vision'])
    editor, notice, bar = (visible['geometry'][k] for k in ('editor-viewport', 'image-notice', 'commands'))
    assert editor[1] + editor[3] + 4 == notice[1] and notice[1] + notice[3] <= bar[1]
    ui.action('click', key='editor-viewport')
    ui.action('enter')
    blocked = ui.action('key', key='q', ctrl=True)
    assert blocked['draft'] == mixed['draft'] and blocked['attachments'] == mixed['attachments']
    assert not blocked['awaiting'] and not server.calls
    ui.action('click', key='remove-attachment-1')
    controls(ui, ['attachment-0'], missing=['image-notice'])
    ui.action('click', key='remove-attachment-0')
    ui.wait(lambda s: not s['attachments'] and s['draft'] == '文件草稿 ', 6)
    ui.action('drop', paths=['clipboard.png', 'readme.txt', 'clipboard.png'])
    blocked = controls(ui, ['keep-image-draft', 'nonvisual-image', 'attachment-errors'])
    assert len(blocked['attachments']) == 1
    ui.action('shot', name='nonvisual')
    ui.action('click', key='keep-image-draft')
    ui.action('drop', paths=['readme.txt'])
    ui.wait(lambda s: len(s['attachments']) == 2, 6)
    controls(ui, ['editor'], missing=['nonvisual-image'])
    assert not server.calls
    assert replace(ui, '')['draft'] == ''
    ui.wait(lambda s: not s['attachments'], 6)
    model(ui, 'fake-model')
    controls(ui, ['model-vision'], missing=['image-notice'])
    ui.action('click', key='editor-viewport')
    ui.action('clipboard', png=True)
    ui.action('key', key='v', ctrl=True)
    chosen = controls(ui, ['view-attachment-0'])
    assert len(chosen['attachments']) == 1 and chosen['draft'].startswith('#')
    ui.action('click', key='remove-attachment-0')
    ui.wait(lambda s: not s['draft'] and not s['attachments'], 6)
    assert not server.calls
    print('M2.3 拖放与离开、混合无效文件、预览、剪贴板图片和非视觉模型保护通过。', flush=True)


def file_edits(ui, server):
    replace(ui, '前文 ')
    choose_file(ui, 'info.txt')
    original = controls(ui, ['attachment-0'])
    assert original['attachments'] == ['info.txt']
    assert 0 < original['geometry']['attachment-0'][2] <= 235
    assert ui.action('text', text=' 尾')['draft'] == original['draft'] + ' 尾'
    tail = ui.action('key', key='-', ctrl=True)
    assert tail['draft'] == original['draft'] and tail['attachments'] == ['info.txt']
    removed = ui.action('key', key='-', ctrl=True)
    assert removed['draft'] == '前文 ' and not removed['attachments']
    controls(ui, ['editor'], missing=['attachment-0'])
    redo = ui.action('key', key='6', ctrl=True, shift=True)
    assert redo['draft'] == original['draft'] and not redo['attachments']
    choose_file(ui, 'info.txt')
    fresh = controls(ui, ['attachment-0'])
    new_number = int(original['draft'].removeprefix('前文 #')) + 1
    assert fresh['draft'] == f"{redo['draft']}#{new_number}" and fresh['attachments'] == ['info.txt']
    copied = ui.action('key', key='c', ctrl=True)
    assert copied['draft'] == fresh['draft'] and copied['attachments'] == ['info.txt']
    ui.action('key', key='a', ctrl=True)
    empty = ui.action('key', key='Backspace')
    assert not empty['draft'] and not empty['attachments']
    choose_file(ui, 'image.png')
    image = controls(ui, ['view-attachment-0', 'attachment-0'])
    assert 110 <= image['geometry']['attachment-0'][2] <= 235
    ui.action('key', key='a', ctrl=True)
    deleted = ui.action('key', key='k', ctrl=True)
    assert not deleted['draft'] and not deleted['attachments'] and not server.calls
    controls(ui, ['editor'], missing=['attachment-0'])
    print('M2.3 撤销、重做、重新选取、清空和删除至行尾均未复活旧附件或发出请求。', flush=True)


def queue_picture(ui, server, profile, release):
    ui.action('click', key='editor-viewport')
    ui.ask('保持主会话运行')
    ui.wait(lambda s: s['stop'] and not s['awaiting'], 15)
    ui.action('text', text='第二轮带图 ')
    choose_file(ui, 'image.png')
    chosen = ui.wait(lambda s: s['attachments'] == ['image.png'], 8)
    assert chosen['stop'] and chosen['draft'].startswith('第二轮带图 #')
    ui.action('text', text=' 对照 ')
    choose_file(ui, 'info.txt')
    chosen = ui.wait(lambda s: s['attachments'] == ['image.png', 'info.txt'], 8)
    assert ' 对照 #' in chosen['draft']
    workspace = profile / 'workspace'
    original = (workspace / 'info.txt').read_text(encoding='utf8')
    ui.action('shot', name='busy-draft')
    ui.action('enter')
    queued = controls(ui, ['queue-card'])
    assert not queued['draft'] and not queued['attachments'] and len(server.calls) == 1
    ui.action('shot', name='busy-queued')
    ui.action('lose-view')
    (workspace / 'info.txt').write_text('已替换，不能重读', encoding='utf8')
    Image.new('RGB', (61, 62), (20, 30, 200)).save(workspace / 'image.png')
    restored = ui.wait(lambda s: s['attached'] and s['editable'] and s['stop'], 12)
    assert restored['root'] == queued['root']
    controls(ui, ['queue-card'])
    ui.action('shot', name='busy-restored')
    assert len(server.calls) == 1
    release.set()
    ui.wait(lambda s: s['answers'] == 2 and not s['stop'] and not s['awaiting'], 25)
    controls(ui, ['editor'], missing=['queue-card'])
    assert len(server.calls) == 2
    root, messages = journal(profile)
    users = [m for m in messages if m['role'] == 'user']
    assert root == queued['root'] and len(users) == 2
    model = [part for message in server.calls[1] if isinstance(message['content'], list)
             for part in message['content']]
    sent = [part['image_url']['url'].split(',', 1)[1] for part in model if part['type'] == 'image_url']
    saved = [block['data'] for item in messages for block in item.get('content', [])
             if isinstance(block, dict) and block.get('type') == 'image']
    for body in [server.calls[1], users[1]['content']]:
        text = json.dumps(body, ensure_ascii=False)
        assert text.count('第二轮带图') == 1 and text.count('对照') == 1
        assert text.count(original) == 1 and '已替换，不能重读' not in text
    assert len(sent) == len(saved) == 1
    assert sent == saved
    digests = {}
    for channel, encoded in [('model', sent[0]), ('history', saved[0])]:
        data = b64decode(encoded, validate=True)
        digests[channel] = sha256(data).hexdigest()
        with Image.open(BytesIO(data)) as picture:
            # OMP raises the short edge of small images to DEFAULT_MIN_DIMENSION.
            assert picture.size == (round(38 * 200 / 33), 200)
            pixel = picture.convert('RGB').getpixel((picture.width // 2, picture.height // 2))
            assert max(abs(a - b) for a, b in zip(pixel, (174, 67, 61))) <= 6
    print('M2.3/F07 忙时选择图文后替换源文件。原根重建后请求与历史仅含一次原始图文。', flush=True)
    return digests


def verify(package: Path, output: Path):
    profile = output / 'profile'
    workspace = profile / 'workspace'
    workspace.mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text('composer:\n  predictions: false\n', encoding='utf8')
    (workspace / 'info.txt').write_text('文件附件试验内容，来源已知', encoding='utf8')
    Image.new('RGB', (38, 33), (174, 67, 61)).save(workspace / 'image.png')
    release = Event()

    def respond(n, emit):
        emit(dict(role='assistant', content='第一部分。'))
        if n == 1:
            assert release.wait(50)
        emit(dict(content='已完成。'))

    with fixture() as server:
        server.respond = respond
        models = [{'id': 'fake-model', 'input': ['text', 'image']}, 'fake-text']
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port, models=models)
        try:
            ui.wait(lambda s: s['editable'] and 'image.png' in s['files'], 15)
            paste_cases(ui, server, profile)
            file_cases(ui, server)
            file_edits(ui, server)
            digests = queue_picture(ui, server, profile, release)
        finally:
            release.set()
            ui.close()
    summary = dict(calls=len(server.calls), users=2, images=1, image_sha256=digests,
                   screenshots=sorted(p.name for p in ui.folder.glob('*.png')))
    (output / 'verified.json').write_text(json.dumps(summary, indent=2), encoding='utf8')
