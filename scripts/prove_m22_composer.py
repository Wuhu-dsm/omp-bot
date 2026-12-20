"""用隔离的 OMP、Rune 离屏窗口和回环模型验证补全不发送。"""
import argparse
import hashlib
import json
from pathlib import Path

from prove_desktop import Desktop, fixture, journal, read

ROOT = Path(__file__).resolve().parents[1]


def verify(package, output):
    manifest = read(package / 'desktop.json')
    if (not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:'
            or output.is_relative_to(ROOT) or output.is_relative_to(package)):
        raise ValueError('需要启用断言、离屏包和仓库及安装包之外的 D 盘新目录')
    for name, digest in manifest['files'].items():
        with (package / name).open('rb') as file:
            assert hashlib.file_digest(file, 'sha256').hexdigest() == digest, name
    output.mkdir(parents=True)
    profile = output / 'profile'
    workspace = profile / 'workspace'
    workspace.mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (workspace / '指南 notes.md').write_text('未确认的引用不得读取正文', encoding='utf8')
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text('composer:\n  predictions: true\nretry:\n  enabled: false\n  modelFallback: false\n', encoding='utf8')
    (profile / '.codex').mkdir()
    prompts = ['please check the zqorbit value', 'now check the zqorbit value again',
               'can you check the zqorbit value once more', 'check the zqorbit value before the release']
    (profile / '.codex/history.jsonl').write_text(''.join(json.dumps({'text': p}) + '\n' for p in prompts), encoding='utf8')
    with fixture() as server:
        server.short_reply = True
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port,
                     models=[{'id': 'reasoner', 'reasoning': True}])

        def key(name, **mods):
            return ui.action('key', key=name, **mods)

        def replace(text):
            key('Home')
            key('End', shift=True)
            if text:
                ui.action('text', text=text)
            else:
                key('Backspace')
            return ready(lambda s: s['draft'] == text)

        def ready(condition):
            return ui.wait(lambda s: not s['awaiting'] and not s['editing']
                           and s['completion']['synced'] and condition(s), timeout=12)

        def offered(state):
            return 'completion-0' in state['controls']

        def shot(name):
            ui.action('shot', name=name)

        try:
            origin = ui.wait(lambda s: s['editable'])['root']
            ui.action('click', key='editor')
            replace('/')
            commands = ready(offered)['completion']['commands']
            assert len(commands) >= 13 and 'model' in commands and 'new' in commands, commands
            shot('commands')
            hovered = ui.action('hover', key='completion-3')
            assert hovered['completion']['highlight'] == 3 and hovered['draft'] == '/'
            assert key('ArrowUp')['completion']['highlight'] == 2
            ui.action('escape')
            assert ready(lambda s: not offered(s))['draft'] == '/'
            replace('/compac')
            ready(lambda s: offered(s) and s['completion']['commands'][0] == 'compact')
            key('Tab')
            assert ready(lambda s: s['draft'].strip() == '/compact')['root'] == origin
            print('动态指令、Esc 和 Tab 插入通过', len(commands), flush=True)

            replace('@')
            categories = ready(lambda s: 'mention-scope-files' in s['controls'])
            displayed = [name for name in categories['controls'] if name.startswith('mention-scope-')]
            assert len(displayed) == 7 and categories['completion']['scopes'] >= 2
            shot('mentions')
            key('Tab')
            entered = ready(lambda s: s['completion']['scope'] is not None)
            key('Tab', shift=True)
            ready(lambda s: s['completion']['scope'] != entered['completion']['scope'])
            ui.action('escape')
            replace('请读 @指南')
            ready(offered)
            ui.action('click', key='completion-0')
            path = ready(lambda s: 'notes.md' in s['draft'])
            assert path['draft'].strip() == '请读 @"指南 notes.md"' and not path['attachments'], path['draft']
            print('七类切换、带空格路径和中文插入通过', flush=True)

            replace('^reasoner')
            ready(offered)
            key('ArrowRight', shift=True)
            level = ready(lambda s: s['completion']['level'] is not None)['completion']['level']
            shot('effort')
            key('Enter')
            chosen = ready(lambda s: not offered(s) and 'reasoner' in s['draft'] and level in s['draft'])
            assert chosen['model'] == 'fake-model' and not server.calls
            print('单次指定未切换会话模型', level, flush=True)

            replace('please check the zq')
            ready(lambda s: s['completion']['ghost'])
            shot('word-before')
            key('ArrowRight')
            ready(lambda s: s['draft'] == 'please check the zqorbit')
            shot('word-after')
            replace('please check the zq')
            ready(lambda s: s['completion']['ghost'])
            key('Tab')
            ready(lambda s: s['draft'] == 'please check the zqorbit ')
            assert not server.calls
            print('词尾向右采纳与 Tab 补空格通过，模型请求为零', flush=True)

            replace('只提交本条回环请求')
            ui.action('enter')
            ready(lambda s: s['answers'] == 1 and s['completion']['ghost'])
            shot('sentence-before')
            assert len(server.calls) == 2
            key('Tab')
            accepted = ready(lambda s: s['draft'] == '收到，可以继续。')
            shot('sentence-after')
            assert accepted['root'] == origin and len(server.calls) == 2
            print('一次对话和一次整句预测，采纳未追加请求', flush=True)
        finally:
            ui.close()
    root, messages = journal(profile)
    users = [m['content'] for m in messages if m['role'] == 'user']
    assert root == origin and len(users) == 1 and '只提交本条回环请求' in str(users[0])
    assert '未确认的引用不得读取正文' not in str(server.calls)
    processes = read(output / 'window/processes.json')
    result = dict(files=manifest['files'], fork=manifest['omp_fork'], commands=len(commands),
                  scopes=displayed, mounted_scopes=categories['completion']['scopes'],
                  level=level, calls=len(server.calls), user_messages=len(users),
                  visible=processes['visible'], remaining=processes['remaining'])
    (output / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
    print('M2.2 输入路径回环验证通过', output, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve())
