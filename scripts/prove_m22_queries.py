"""通过真实 OMP 和 Rune 离屏窗口验证补全、草稿边界和零发送。"""
import argparse
import hashlib
import json
from pathlib import Path

from prove_desktop import Desktop, fixture, journal, read

ROOT = Path(__file__).resolve().parents[1]
FILE_BODY = 'M22_QUERY_FIXTURE_FILE_BODY_72C5'
SKILL_BODY = 'M22_QUERY_FIXTURE_SKILL_BODY_38E1'


def offered(state):
    return 'completion-0' in state['controls']


def queries(ui):
    origin = ui.wait(lambda s: s['editable'] and s['root'])['root']

    def key(name, **mods):
        return ui.action('key', key=name, **mods)

    def ready(condition):
        def settled(state):
            assert state['root'] == origin, '补全切换了会话'
            assert not (state['users'] or state['answers'] or state['stop']), '补全触发了对话'
            assert not state['attachments'], '补全添加了附件'
            return (not state['awaiting'] and not state['editing']
                    and state['completion']['synced'] and condition(state))

        return ui.wait(settled, timeout=15)

    def at(before, after='', *, when=lambda s: True):
        end_byte = len(before.encode('utf8'))
        end_utf16 = len(before.encode('utf-16-le')) // 2
        return ready(lambda s: s['draft'] == before + after and s['range'] == [end_byte, end_byte]
                     and s['completion']['cursor'] == end_utf16 and when(s))

    def replace(text):
        key('Home')
        key('End', shift=True)
        ui.action('text', text=text)
        return at(text)

    def inside(before, after):
        end = replace(before + after)
        for _ in after:
            key('ArrowLeft')
        return end

    def dismiss(before, after=''):
        key('Escape')
        return at(before, after, when=lambda s: not offered(s) and s['focus'] == 'editor')

    def hotkeys_query():
        replace('/hotke')
        at('/hotke', when=lambda s: offered(s) and s['completion']['commands'][:1] == ['hotkeys'])

    ui.action('click', key='editor')
    replace('/')
    commands = at('/', when=lambda s: offered(s) and len(s['completion']['commands']) >= 13)['completion']['commands']
    assert {'model', 'new', 'hotkeys', 'reload', 'move'} <= set(commands)
    ui.action('shot', name='commands')
    assert ui.action('hover', key='completion-3')['completion']['highlight'] == 3
    assert key('ArrowUp')['completion']['highlight'] == 2
    dismiss('/')
    key('Escape')
    at('/', when=lambda s: s['focus'] is None and not offered(s))
    ui.action('click', key='editor')

    replace('/unknownzzq')
    empty = at('/unknownzzq', when=lambda s: 'completion-notice' in s['controls'])
    assert 'completion-retry' not in empty['controls'] and 'mention-scope-files' not in empty['controls']
    ui.action('shot', name='empty')
    for k in ('Tab', 'Enter'):
        key(k)
        at('/unknownzzq', when=lambda s: 'completion-notice' in s['controls'])
    dismiss('/unknownzzq')
    hotkeys_query()
    key('Tab')
    at('/hotkeys ', when=lambda s: s['hotkeysSheet'] is None)
    hotkeys_query()
    ui.action('click', key='completion-0')
    at('/hotkeys ', when=lambda s: s['hotkeysSheet'] is None)
    for action in ('enter', 'double-click'):
        hotkeys_query()
        if action == 'enter':
            key('Enter')
        else:
            ui.action(action, key='completion-0')
        opened = at('', when=lambda s: s['hotkeysSheet'] is not None)
        assert 'hotkeys-close' in opened['controls']
        ui.action('shot', name=f'hotkeys-{action}')
        key('Escape')
        at('', when=lambda s: s['hotkeysSheet'] is None and s['editable'] and not offered(s))
        ui.action('click', key='editor')

    # `refresh` is the registered alias of `reload`; its own argument provider offers tree and keep.
    replace('/refres')
    at('/refres', when=lambda s: offered(s) and s['completion']['commands'][:1] == ['refresh'])
    key('Tab')
    at('/refresh ', when=lambda s: offered(s) and s['completion']['count'] == 2)
    assert key('ArrowDown')['completion']['highlight'] == 1
    dismiss('/refresh ')
    replace('/refresh k')
    at('/refresh k', when=lambda s: offered(s) and s['completion']['count'] == 1)
    replace('/refresh ')
    at('/refresh ', when=lambda s: offered(s) and s['completion']['count'] == 2)
    assert key('ArrowDown')['completion']['highlight'] == 1
    key('Tab')
    at('/refresh keep ')
    replace('/refresh ')
    at('/refresh ', when=lambda s: offered(s) and s['completion']['count'] == 2)
    assert ui.action('hover', key='completion-1')['completion']['highlight'] == 1
    ui.action('click', key='completion-1')
    at('/refresh keep ')

    replace('/move 目录')
    at('/move 目录', when=offered)
    key('Tab')
    at('/move 目录 box/')

    prefix, suffix = '🎯 请读 ./指南', ' 后文'
    assert not offered(inside(prefix, suffix))
    state = at(prefix, suffix, when=offered)
    assert state['completion']['count'] == 1
    selected = key('ArrowRight', shift=True)
    lo = len(prefix.encode('utf8'))
    assert selected['range'] == [lo, lo + 1] and not offered(selected)
    assert selected['draft'] == prefix + suffix
    key('ArrowLeft')
    at(prefix, suffix, when=offered)
    ui.action('shot', name='path-before')
    key('Tab')
    at('🎯 请读 "./指南 notes.md"', suffix)
    ui.action('shot', name='path-after')

    # A mention is a draft reference, not an attachment. Its own insertion adds one space.
    inside('请读 @指南', suffix)
    at('请读 @指南', suffix, when=offered)
    ui.action('click', key='completion-0')
    at('请读 @"指南 notes.md" ', suffix)

    # A quoted directory stays open after Tab; its child appears without another edit.
    inside('浏览 ./目录', suffix)
    at('浏览 ./目录', suffix, when=offered)
    key('Tab')
    at('浏览 "./目录 box/', suffix, when=offered)
    ui.action('shot', name='inside-directory')
    key('Tab')
    at('浏览 "./目录 box/子页.md"', suffix)

    inside('请看 /edg', suffix)
    at('请看 /edg', suffix, when=offered)
    key('Tab')
    at('请看 技能 edgecase ', suffix)
    key('Backspace')
    at('请看 技能 edgecase', suffix)
    key('Backspace')
    at('请看 ', suffix)

    inside('查阅 omp:/tools/read.m', suffix)
    at('查阅 omp:/tools/read.m', suffix, when=offered)
    key('Tab')
    at('查阅 omp://tools/read.md ', suffix)

    inside('定位 #movecursortolinestart', suffix)
    at('定位 #movecursortolinestart', suffix, when=offered)
    key('Tab')
    at('', '定位 ' + suffix)

    for literal in (r'\/hotkeys', r'保留 \@指南', '/refresh #copy'):
        assert not offered(replace(literal)), '字面文本打开了补全'
        key('Escape')
        at(literal, when=lambda s: s['focus'] is None and not offered(s))
        ui.action('click', key='editor')
    escaped = r'保留 \:rocket'
    assert not offered(replace(escaped))
    key(':')
    at(escaped + ':', when=lambda s: not offered(s))
    inside('发射 :rocket', suffix)
    at('发射 :rocket', suffix, when=offered)
    key('Tab')
    at('发射 🚀', suffix)
    return origin, len(commands)


def verify(package, output):
    manifest = read(package / 'desktop.json')
    if (not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:'
            or output.exists() or output.is_relative_to(ROOT) or output.is_relative_to(package)):
        raise ValueError('需要启用断言、离屏包和仓库及安装包之外的 D 盘新目录')
    for name, digest in manifest['files'].items():
        with (package / name).open('rb') as file:
            assert hashlib.file_digest(file, 'sha256').hexdigest() == digest, name
    output.mkdir(parents=True)
    profile = output / 'profile'
    workspace = profile / 'workspace'
    directory = workspace / '目录 box'
    directory.mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (workspace / '指南 notes.md').write_text(FILE_BODY, encoding='utf8')
    (directory / '子页.md').write_text(FILE_BODY, encoding='utf8')
    skill = profile / 'agent/skills/edgecase/SKILL.md'
    skill.parent.mkdir(parents=True)
    skill.write_text('---\nname: edgecase\ndescription: Synthetic composer completion fixture\n---\n'
                     + SKILL_BODY + '\n', encoding='utf8')
    (profile / 'agent/config.yml').write_text('composer:\n  predictions: false\n', encoding='utf8')

    with fixture() as server:
        server.short_reply = True
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port)
        try:
            origin, commands = queries(ui)
        finally:
            ui.close()
    assert not server.calls, '补全向回环模型发起了请求'

    paths = tuple((profile / 'sessions').glob('*.jsonl'))
    # OMP may leave a session with no assistant turn unmaterialized.
    if paths:
        root, messages = journal(profile)
        assert root == origin and not messages, '补全写入了会话消息'
    for path in (*paths, *(output / 'window').glob('result-*.json')):
        data = path.read_bytes()
        assert FILE_BODY.encode() not in data and SKILL_BODY.encode() not in data, '补全披露了文件正文'

    processes = read(output / 'window/processes.json')
    assert not processes['visible'] and not processes['remaining']
    result = dict(files=manifest['files'], fork=manifest['omp_fork'], commands=commands,
                  journal_files=len(paths), user_messages=0, calls=len(server.calls),
                  visible=processes['visible'], remaining=processes['remaining'])
    (output / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
    print('M2.2 指令与补全离屏验证通过，零发送、零附件、零残留进程', output, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve())
