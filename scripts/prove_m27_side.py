"""以离屏 Rune、OMP 和真实回环流核对 M2.7 侧问隔离。"""
import json
from pathlib import Path
from threading import Event
from time import monotonic, sleep

from prove_desktop import Desktop, fixture, read
from prove_m2 import controls, replace

MAIN = 'M27-MAIN 核对当前资料'
ASIDE = 'M27-ASIDE 解释一个细节'
FOLLOW = 'M27-FOLLOW 只看侧问附件'
NOTE = 'M27-NOTE 新建独立便笺'
FAILED = 'M27-RETRY 只重试侧问'
MAIN_DRAFT = 'M27-MAIN-DRAFT'
ASIDE_DRAFT = 'M27-ASIDE-DRAFT'
NOTE_DRAFT = 'M27-NOTE-DRAFT'
FILE = 'm27-attachment.txt'
BODY = 'M27-FILE-BODY 附件取自实际工作区'
REPLACEMENT = 'M27-FILE-CHANGED 后续替换不能进入既有侧问'
MAIN_ANSWER = 'M27-MAIN-ANSWER 已正常完成。'
SIDE_HEAD = 'M27-ASIDE-PARTIAL 正在回答。'
SIDE_TAIL = 'M27-ASIDE-TAIL 非停止路径才会收到。'
TRANSFER = 'M27-FOLLOW-ANSWER 只在确认时带回。'
NOTE_ANSWER = 'M27-NOTE-ANSWER 可单独转分支。'
RETRY_ANSWER = 'M27-RETRY-ANSWER 重试完成。'


def entries(path):
    return [json.loads(line) for line in path.read_text(encoding='utf8').splitlines()]


def find_topic(main, question):
    for path in (main.with_suffix('') / 'btw-history').glob('entry-*.json'):
        record = read(path)
        if record['question'] == question:
            return path, record
    return None


def wait_for(probe, what, timeout=5):
    end = monotonic() + timeout
    while True:
        try:
            result = probe()
        except (FileNotFoundError, PermissionError):
            result = None
        if result:
            return result
        if monotonic() >= end:
            raise AssertionError(f'未等到：{what}')
        sleep(.04)


def turn(path, status, number=0):
    def probe():
        record = read(path)
        turns = [record, *record.get('followUps', [])]
        return turns[number] if len(turns) > number and turns[number]['status'] == status else None

    return wait_for(probe, f'{path.name} turn {number} {status}')


def content(message):
    body = message['content']
    return body if isinstance(body, str) else ''.join(p['text'] for p in body if p['type'] == 'text')


def request(server, number, prompt):
    call = wait_for(lambda: server.calls[number - 1] if len(server.calls) >= number else None,
                    f'回环 #{number} {prompt}')
    texts = [content(m) for m in call if m['role'] == 'user']
    assert sum(prompt in text for text in texts) == 1, (number, prompt, texts)
    return call


def count_body(call, body):
    return sum(content(m).count(body) for m in call)


def main_path(profile, root):
    def probe():
        for path in (profile / 'sessions').glob('*.jsonl'):
            if any(e['type'] == 'session' and e['id'] == root for e in entries(path)):
                return path
        return None

    return wait_for(probe, root)


def hit(ui, key):
    return ui.action('click', key=key)


def detail(ui, topic, *keys):
    return controls(ui, ['side-drawer', f'side-edit-scroll-{topic}', *keys], missing=['side-overview'])


def side_text(ui, topic, text):
    key = f'side-edit-scroll-{topic}'
    assert hit(ui, key)['focus'] == f'side-editor-{topic}'
    ui.action('text', text=text)


def open_topic(ui, topic):
    key = f'side-overview-{topic}'
    controls(ui, ['side-overview', key], missing=['side-drawer'])
    hit(ui, key)
    state = detail(ui, topic)
    assert state['focus'] == f'side-editor-{topic}', state['focus']
    return state


def open_overview_command(ui, *topics):
    assert replace(ui, '/btw')['draft'] == '/btw'
    ui.wait(lambda s: 'btw' in s['completion']['commands'])
    assert ui.action('enter')['draft'] == '/btw '
    ui.action('enter')
    controls(ui, ['side-overview', *(f'side-overview-{topic}' for topic in topics)],
             missing=['side-drawer'])


def history(path):
    return [e for e in entries(path) if e['type'] in ('session', 'message', 'custom_message')]


def transfer_entries(main):
    return [e for e in history(main) if e['type'] == 'custom_message' and e.get('details', {}).get('btwTopic')]


def compact_panel(ui, topic):
    if 'side-drawer' in ui.action('inspect', measure=['side-drawer'])['geometry']:
        hit(ui, 'drawer')
    controls(ui, ['editor'], missing=['side-drawer', 'side-overview'])
    draft = 'M27-COMPACT-DRAFT'
    assert replace(ui, draft)['draft'] == draft
    ui.action('resize', width=500, height=620)
    hit(ui, 'overview')
    assert open_topic(ui, topic)['draft'] == draft
    narrow = controls(ui, ['workbench', 'top', 'body', 'side-drawer'], missing=['side-overview'])['geometry']
    assert narrow['workbench'][2:] == [500, 620] and narrow['top'][2] == 500, narrow
    assert all(abs(a - b) < 1 for a, b in zip(narrow['body'], narrow['side-drawer'])), narrow
    ui.action('shot', name='side-compact')
    hit(ui, 'side-history')
    controls(ui, ['side-overview', f'side-overview-{topic}'], missing=['side-drawer'])
    open_topic(ui, topic)
    ui.action('escape')
    closed = controls(ui, ['editor'], missing=['side-drawer', 'side-overview'])
    assert closed['focus'] == 'editor' and closed['draft'] == draft, closed
    ui.action('resize', width=1440, height=880)
    hit(ui, 'overview')
    assert open_topic(ui, topic)['draft'] == draft
    wide = controls(ui, ['workbench', 'top', 'sidebar', 'body', 'side-drawer', 'side-title-tabs'],
                    missing=['side-overview'])['geometry']
    assert wide['workbench'][2:] == [1440, 880] and wide['sidebar'] == [0, 0, 264, 880], wide
    assert wide['body'] == [264, 44, 1176, 806], wide
    assert wide['top'] == [264, 0, 640, 44] and wide['side-title-tabs'] == [904, 0, 536, 44], wide
    assert wide['side-drawer'] == [904, 44, 536, 806], wide
    ui.action('shot', name='side-wide-restored')
    return narrow['side-drawer'], wide['side-drawer']


def run(ui, server, profile, release_main, release_side, evidence):
    seen_models = server.seen_models
    def prove(label, **facts):
        evidence['verified'][label] = facts
        print(f'M2.7 {label}: {json.dumps(facts, ensure_ascii=False)}', flush=True)

    def fail(label, exc, **facts):
        evidence['failures'][label] = dict(error=str(exc), **facts)
        print(f'M2.7 未通过 {label}: {json.dumps(evidence["failures"][label], ensure_ascii=False)}', flush=True)

    initial = ui.wait(lambda s: s['editable'] and FILE in s['files'])
    root = initial['root']
    ui.ask(MAIN)
    request(server, 1, MAIN)
    ui.wait(lambda s: s['stop'])
    ui.ask(ASIDE)
    request(server, 2, ASIDE)
    main = main_path(profile, root)
    streaming_journal = history(main)
    assert ASIDE not in json.dumps(streaming_journal, ensure_ascii=False)
    aside_path, aside = wait_for(lambda: find_topic(main, ASIDE), ASIDE)
    topic = aside['id']
    assert aside_path.with_suffix('.aside').exists(), aside_path
    concurrent = detail(ui, topic, 'side-stop', 'side-a-0')
    assert concurrent['stop'] and concurrent['focus'] == 'editor', concurrent
    assert history(main) == streaming_journal and len(server.calls) == 2
    ui.action('shot', name='main-and-aside')
    prove('并行与旁支焦点', root=root, requests=[1, 2], record=aside_path.name)

    hit(ui, 'side-stop')
    try:
        controls(ui, ['side-retry', 'side-status-0'], missing=['side-stop'], timeout=4)
        cancelled = turn(aside_path, 'cancelled')
        assert SIDE_HEAD in cancelled['answer'] and SIDE_TAIL not in cancelled['answer']
        assert ui.action('inspect')['stop'] and history(main) == streaming_journal
        assert len(server.calls) == 2
        prove('停止只影响侧问', root=root, requests=[1, 2], record=aside_path.name, status=cancelled['status'])
    except AssertionError as exc:
        fail('停止只影响侧问', exc, request=2, record=aside_path.name, status=read(aside_path)['status'],
             main_still_running=ui.action('inspect')['stop'])
    finally:
        release_side.set()
        release_main.set()
    ui.wait(lambda s: not s['awaiting'] and not s['stop'] and MAIN_ANSWER in s['texts'])
    controls(ui, ['side-send'], missing=['side-stop'])
    baseline = history(main)
    main_messages = [e['message'] for e in baseline if e['type'] == 'message']
    assert [content(m) for m in main_messages if m['role'] == 'user'] == [MAIN]
    assert [content(m) for m in main_messages if m['role'] == 'assistant'] == [MAIN_ANSWER]

    assert replace(ui, MAIN_DRAFT)['draft'] == MAIN_DRAFT
    side_text(ui, topic, FOLLOW)
    hit(ui, 'side-files')
    file_key = f'side-file-{FILE}'
    controls(ui, ['side-file-picker', file_key])
    picked = hit(ui, file_key)
    assert picked['draft'] == MAIN_DRAFT and not picked['attachments']
    remove = f'side-remove-{FILE}'
    selected = controls(ui, [remove, 'side-drawer'], missing=['side-file-picker'])
    assert 0 < selected['geometry'][remove][2] <= 148 + 11 + 10 + 2 * (6 + 4)
    ui.action('shot', name='side-file-selected')
    hit(ui, 'side-send')
    follow = request(server, 3, FOLLOW)
    saved = turn(aside_path, 'complete', 1)
    detail(ui, topic, 'side-q-1', 'side-a-1', 'side-inject')
    assert saved['answer'] == TRANSFER and FOLLOW in saved['question']
    assert any(ASIDE in content(m) for m in follow if m['role'] == 'user')
    assert history(main) == baseline and len(server.calls) == 3
    assert any(FILE in content(m) for m in follow)
    prove('追问和文件引用只走侧问', root=root, request=3, record=aside_path.name, attachment=FILE)
    bodies = count_body(follow, BODY)
    if bodies == 1:
        prove('回环请求收到附件正文一次', request=3, record=aside_path.name, attachment=FILE)
    else:
        fail('回环请求收到附件正文一次', f'附件正文出现 {bodies} 次', request=3, record=aside_path.name, attachment=FILE)
    (profile / 'workspace' / FILE).write_text(REPLACEMENT, encoding='utf8')

    side_text(ui, topic, ASIDE_DRAFT)
    assert hit(ui, 'side-close')['focus'] == 'editor'
    controls(ui, ['editor'], missing=['side-drawer', 'side-overview'])
    assert replace(ui, f'? {NOTE}')['draft'] == f'? {NOTE}'
    ui.action('enter')
    request(server, 4, NOTE)
    note_path, note = wait_for(lambda: find_topic(main, NOTE), NOTE)
    note_id = note['id']
    assert turn(note_path, 'complete')['answer'] == NOTE_ANSWER
    detail(ui, note_id, 'side-a-0')
    assert replace(ui, MAIN_DRAFT)['draft'] == MAIN_DRAFT
    side_text(ui, note_id, NOTE_DRAFT)
    hit(ui, 'side-history')
    open_topic(ui, topic)
    controls(ui, [f'side-tab-{topic}', f'side-tab-{note_id}', 'side-a-1'])
    assert hit(ui, f'side-tab-{topic}')['focus'] == f'side-tab-{topic}'
    ui.action('key', key='ArrowLeft')
    assert detail(ui, note_id, 'side-a-0')['focus'] == f'side-tab-{note_id}'
    ui.action('key', key='ArrowRight')
    assert detail(ui, topic, 'side-a-1')['focus'] == f'side-tab-{topic}'
    assert history(main) == baseline and len(server.calls) == 4
    ui.action('shot', name='reopened-history')
    prove('关闭、概览重开和标签互斥', root=root, requests=[2, 3, 4], records=[aside_path.name, note_path.name])

    hit(ui, 'side-inject')
    controls(ui, ['side-confirm', 'side-confirm-cancel', 'side-confirm-send'])
    hit(ui, 'side-confirm-cancel')
    assert controls(ui, ['side-drawer'], missing=['side-confirm'])['draft'] == MAIN_DRAFT
    assert history(main) == baseline and len(server.calls) == 4
    hit(ui, 'side-inject')
    controls(ui, ['side-confirm-send'])
    hit(ui, 'side-confirm-send')
    controls(ui, ['side-drawer'], missing=['side-confirm'])
    ui.wait(lambda s: not s['awaiting'])
    transfer, = transfer_entries(main)
    assert transfer['details']['btwTopic'] == topic and transfer['content'] == TRANSFER
    transferred = history(main)
    assert [e for e in transferred if e != transfer] == baseline
    prove('取消零写入、确认仅一次', root=root, topic=topic, entry=transfer['id'], requests=4)

    hit(ui, 'side-history')
    assert open_topic(ui, note_id)['draft'] == MAIN_DRAFT
    hit(ui, 'side-close')
    hit(ui, 'new-chat')
    ui.wait(lambda s: s['root'] != root and s['editable'] and root in s['sessions'])
    hit(ui, f'session-{root}')
    restored = ui.wait(lambda s: s['root'] == root and s['editable'] and not s['awaiting'])
    assert restored['draft'] == MAIN_DRAFT
    hit(ui, 'overview')
    open_topic(ui, topic)
    detail(ui, topic, 'side-a-1', 'side-inject')
    hit(ui, 'side-inject')
    controls(ui, ['side-drawer'], missing=['side-confirm'])
    ui.wait(lambda s: not s['awaiting'])
    assert history(main) == transferred and len(server.calls) == 4
    assert transfer_entries(main) == [transfer]
    prove('重新加载宿主历史不重复注入', root=root, record=aside_path.name, entry=transfer['id'], requests=4)

    # Hold the original drafts through tab close, root switch and disk-history reopen.
    hit(ui, 'side-send')
    replay = request(server, 5, ASIDE_DRAFT)
    assert turn(aside_path, 'complete', 2)['question'] == ASIDE_DRAFT
    original, replacement = count_body(replay, BODY), count_body(replay, REPLACEMENT)
    if (original, replacement) == (1, 0):
        prove('历史追问复用原附件正文、不重读', requests=[3, 5], record=aside_path.name, attachment=FILE)
    else:
        fail('历史追问复用原附件正文、不重读', f'原始正文 {original} 次，替换正文 {replacement} 次',
             requests=[3, 5], record=aside_path.name, attachment=FILE)
    hit(ui, 'side-history')
    open_topic(ui, note_id)
    assert ui.action('inspect')['draft'] == MAIN_DRAFT
    hit(ui, 'side-send')
    call = request(server, 6, NOTE_DRAFT)
    assert count_body(call, ASIDE_DRAFT) == count_body(call, MAIN_DRAFT) == 0
    assert count_body(call, BODY) == count_body(call, REPLACEMENT) == 0
    assert turn(note_path, 'complete', 1)['question'] == NOTE_DRAFT
    assert history(main) == transferred
    prove('主草稿与两个侧问草稿独立恢复', root=root, requests=[5, 6], records=[aside_path.name, note_path.name])

    open_overview_command(ui, topic, note_id)
    assert history(main) == transferred and len(server.calls) == 6
    prove('/btw 只打开概览', root=root, requests=6, records=[aside_path.name, note_path.name])
    hit(ui, 'side-overview-close')
    replace(ui, f'/btw {FAILED}')
    ui.action('enter')
    request(server, 7, FAILED)
    failed_path, failed = wait_for(lambda: find_topic(main, FAILED), FAILED)
    failed_id = failed['id']
    failed_turn = turn(failed_path, 'error')
    detail(ui, failed_id, 'side-retry')
    earlier_records = {path: read(path) for path in (aside_path, note_path)}
    hit(ui, 'side-retry')
    try:
        request(server, 8, FAILED)
        retried = turn(failed_path, 'complete')
        assert retried['id'] == failed_id and retried['answer'] == RETRY_ANSWER and not retried.get('followUps')
        assert retried['createdAt'] == failed_turn['createdAt'] and 'error' not in retried
        detail(ui, failed_id, 'side-a-0', 'side-inject')
        assert {path: read(path) for path in earlier_records} == earlier_records
        assert history(main) == transferred and len(server.calls) == 8
        prove('重试复用原侧问记录、不动主历史', root=root, requests=[7, 8], record=failed_path.name)
    except AssertionError as exc:
        fail('重试复用原侧问记录、不动主历史', exc, request=7, record=failed_path.name,
             calls=len(server.calls), status=read(failed_path)['status'])

    hit(ui, 'side-history')
    try:
        controls(ui, ['side-overview', *(f'side-overview-{key}' for key in (topic, note_id, failed_id))],
                 missing=['side-drawer'])
        prove('重试后同根概览保留全部主题', root=root, records=[path.name for path in (*earlier_records, failed_path)])
    except AssertionError as exc:
        fail('重试后同根概览保留全部主题', exc, root=root,
             persisted=[path.name for path in (*earlier_records, failed_path) if path.is_file()])

    calls = len(server.calls)
    hit(ui, 'side-overview-close')
    open_overview_command(ui, topic, note_id, failed_id)
    assert open_topic(ui, note_id)['root'] == root
    detail(ui, note_id, 'side-branch')
    assert history(main) == transferred and len(server.calls) == calls
    prove('/btw 重开同根记录', root=root, record=note_path.name, requests=calls)
    hit(ui, 'side-branch')
    try:
        branch = ui.wait(lambda s: s['attached'] and s['editable'] and s['root'] != root
                         and root in s['sessions'] and not s['awaiting'], timeout=5)
        branch_path = main_path(profile, branch['root'])
        branch_messages = [e['message'] for e in entries(branch_path) if e['type'] == 'message']
        assert [(m['role'], content(m)) for m in branch_messages[-4:]] == [
            ('user', NOTE), ('assistant', NOTE_ANSWER), ('user', NOTE_DRAFT), ('assistant', NOTE_ANSWER)]
        assert history(main) == transferred and len(server.calls) == calls
        assert transfer_entries(main) == [transfer]
        assert {path: read(path) for path in earlier_records} == earlier_records
        prove('转分支复制侧问、不发送请求或写原根', root=root, branch=branch['root'], record=note_path.name,
              requests=calls)
    except (AssertionError, RuntimeError) as exc:
        transfers = {e['details']['btwTopic']: e['id'] for e in transfer_entries(main)}
        fail('转分支复制侧问、不发送请求或写原根', exc, root=ui.action('inspect')['root'],
             record=note_path.name, calls=len(server.calls), transfers=transfers)

    if ui.action('inspect')['root'] != root:
        hit(ui, f'session-{root}')
        ui.wait(lambda s: s['root'] == root and not s['awaiting'] and s['editable'])
    assert history(main) == transferred
    narrow, wide = compact_panel(ui, topic)
    assert history(main) == transferred and len(server.calls) == calls
    prove('窄窗覆盖、互斥及恢复', root=root, record=aside_path.name, requests=calls, narrow=narrow, wide=wide)

    # M2.7 独立模型与权限（不影响主会话）+ 删除历史主题（概览与详情双入口，取消零写入）
    prefs_path = main.with_suffix('') / 'btw-history' / 'settings.prefs'
    hit(ui, 'side-model')
    controls(ui, ['side-model-menu', 'side-model-follow', 'side-model-localtest/side-alt'])
    hit(ui, 'side-model-localtest/side-alt')
    ui.wait(lambda s: not s['awaiting'])
    controls(ui, ['side-drawer'], missing=['side-model-menu'])
    prefs = read(prefs_path)
    assert prefs['model'] == {'provider': 'localtest', 'id': 'side-alt'}, prefs

    hit(ui, 'side-permission')
    controls(ui, ['side-permission-menu', 'side-permission-readonly', 'side-permission-none'])
    hit(ui, 'side-permission-none')
    ui.wait(lambda s: not s['awaiting'])
    controls(ui, ['side-drawer'], missing=['side-permission-menu'])
    prefs = read(prefs_path)
    assert prefs['allowReadTools'] is False and prefs['model'] == {'provider': 'localtest', 'id': 'side-alt'}, prefs
    ui.action('shot', name='side-independent-settings')

    ALT_Q = 'M27-ALT-MODEL 独立模型且无工具'
    side_text(ui, topic, ALT_Q)
    models_before = len(seen_models)
    hit(ui, 'side-send')
    alt_call = request(server, calls + 1, ALT_Q)
    calls += 1
    assert seen_models[models_before:] == ['side-alt'], seen_models[models_before:]
    alt_text = ' '.join(content(m) for m in alt_call)
    assert 'read, grep, glob' not in alt_text, '无工具模式不应注入只读工具提示'
    assert history(main) == transferred

    MAIN_CHECK = 'M27-MAIN-MODEL-STILL-DEFAULT'
    assert replace(ui, MAIN_CHECK)['draft'] == MAIN_CHECK
    models_before = len(seen_models)
    ui.action('enter')
    request(server, calls + 1, MAIN_CHECK)
    calls += 1
    assert seen_models[models_before:] == ['fake-model'], seen_models[models_before:]
    ui.wait(lambda s: not s['stop'] and not s['awaiting'])
    post_main_check = history(main)

    # 重置回跟随主会话 + 只读工具，确认持久化。
    hit(ui, 'side-model')
    hit(ui, 'side-model-follow')
    ui.wait(lambda s: not s['awaiting'])
    hit(ui, 'side-permission')
    hit(ui, 'side-permission-readonly')
    ui.wait(lambda s: not s['awaiting'])
    prefs = read(prefs_path)
    assert 'model' not in prefs and prefs['allowReadTools'] is True, prefs
    prove('独立侧问模型与权限隔离', root=root, side_model='side-alt', main_model='fake-model', prefs=prefs)

    # 详情抽屉删除 failed_id：先取消零副作用，再确认删除。
    hit(ui, 'side-history')
    open_topic(ui, failed_id)
    detail(ui, failed_id, 'side-delete')
    hit(ui, 'side-delete')
    controls(ui, ['side-delete-confirm', 'side-delete-cancel', 'side-delete-confirm-send'])
    hit(ui, 'side-delete-cancel')
    controls(ui, ['side-drawer'], missing=['side-delete-confirm'])
    assert failed_path.is_file() and history(main) == post_main_check
    hit(ui, 'side-delete')
    hit(ui, 'side-delete-confirm-send')
    wait_for(lambda: not failed_path.exists(), f'删除 {failed_path.name}')
    assert not failed_path.with_suffix('.title').exists() and not failed_path.with_suffix('.aside').exists()
    assert aside_path.is_file() and note_path.is_file() and history(main) == post_main_check

    # 概览删除 note_id：先取消零副作用，再确认删除，且不误伤 topic 或主线历史。
    hit(ui, 'side-history')
    controls(ui, ['side-overview', f'side-overview-delete-{note_id}', f'side-overview-{topic}'],
             missing=[f'side-overview-{failed_id}'])
    hit(ui, f'side-overview-delete-{note_id}')
    controls(ui, ['side-delete-confirm', 'side-delete-cancel', 'side-delete-confirm-send'])
    hit(ui, 'side-delete-cancel')
    assert note_path.is_file()
    hit(ui, f'side-overview-delete-{note_id}')
    hit(ui, 'side-delete-confirm-send')
    wait_for(lambda: not note_path.exists(), f'删除 {note_path.name}')
    controls(ui, ['side-overview', f'side-overview-{topic}'], missing=[f'side-overview-{note_id}'])
    assert aside_path.is_file() and history(main) == post_main_check
    ui.action('shot', name='side-after-delete')
    prove('详情与概览删除侧问历史隔离', root=root, deleted=[failed_path.name, note_path.name], kept=aside_path.name)


def verify(package: Path, output: Path):
    if (not __debug__ or read(package / 'desktop.json')['headless'] is not True
            or output.drive.lower() != 'd:' or output.exists() or output.is_relative_to(package)
            or output.is_relative_to(Path(__file__).resolve().parents[1])):
        raise ValueError('需要启用断言、离屏包和仓库及安装包之外的 D 盘新目录')
    profile = output / 'profile'
    workspace = profile / 'workspace'
    workspace.mkdir(parents=True)
    (workspace / FILE).write_text(BODY, encoding='utf8')
    (profile / '.omp-bot.lock').touch()
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text('steeringTarget: aside\ncomposer:\n  predictions: false\n'
                                             'retry:\n  enabled: false\n  modelFallback: false\n', encoding='utf8')
    release_main, release_side = Event(), Event()
    evidence = dict(verified={}, failures={})

    def respond(n, emit):
        if n == 1:
            emit(dict(role='assistant', content=MAIN_ANSWER[:8]))
            assert release_main.wait(50), '主流未放行'
            emit(dict(content=MAIN_ANSWER[8:]))
        elif n == 2:
            emit(dict(role='assistant', content=SIDE_HEAD))
            assert release_side.wait(45), '侧流未放行'
            emit(dict(content=SIDE_TAIL))
        else:
            answers = {3: TRANSFER, 4: NOTE_ANSWER, 5: 'M27-ASIDE-DRAFT-ANSWER', 6: NOTE_ANSWER, 8: RETRY_ANSWER}
            emit(dict(role='assistant', content=answers.get(n, 'M27-EXTRA-ANSWER')))

    with fixture() as server:
        server.seen_models = []
        server.check_auth = lambda _auth, model: server.seen_models.append(model)
        server.respond = respond
        server.offline_at = 7
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port,
                     models=['fake-model', 'side-alt'])
        try:
            run(ui, server, profile, release_main, release_side, evidence)
        except (AssertionError, RuntimeError) as exc:
            evidence['failures']['执行中断'] = str(exc)
            raise
        finally:
            release_main.set()
            release_side.set()
            try:
                ui.close()
            finally:
                requests = [[m for m in call if m['role'] not in ('system', 'developer')
                             or BODY in content(m) or REPLACEMENT in content(m)] for call in server.calls]
                for name, data in [('requests', requests), ('result', evidence)]:
                    (output / f'{name}.json').write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf8')
    if evidence['failures']:
        raise AssertionError(f'M2.7 未通过：{", ".join(evidence["failures"])}；证据：{output / "result.json"}')
