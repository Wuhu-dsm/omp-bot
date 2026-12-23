"""用隔离的 OMP、Rune 离屏窗口和回环模型验证补全不发送。"""
import argparse
import hashlib
import json
from pathlib import Path

from prove_desktop import Desktop, fixture, journal, read
from prove_m2 import controls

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
                     models=[{'id': m, 'reasoning': True} for m in ('fake-model', 'reasoner')])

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

        editor_layout = ('composer', 'editor-viewport', 'editor')

        def prediction_position(name, accept, expected):
            before = controls(ui, (*editor_layout, 'composer-ghost'))
            shot(f'{name}-before')
            key(accept)
            accepted = ready(lambda s: s['draft'] == expected)
            after = controls(ui, editor_layout, missing=['composer-ghost'])
            shot(f'{name}-after')
            for node in editor_layout:
                a, b = before['geometry'][node], after['geometry'][node]
                assert all(abs(x - y) < 0.1 for x, y in zip(a, b)), (name, node, a, b)
            caret = len(expected.encode('utf8'))
            assert accepted['range'] == [caret, caret]
            assert accepted['completion']['cursor'] == len(expected.encode('utf-16-le')) // 2
            assert before['focus'] == after['focus'] == 'editor'
            return accepted

        def open_models():
            if 'picker-choice' not in ui.action('inspect')['controls']:
                ui.action('click', key='modelTrigger')
                ui.wait(lambda s: 'picker-choice' in s['controls'], timeout=8)
            ui.action('click', key='picker-choice')
            return ui.wait(lambda s: not s['awaiting'] and 'model-effort' in s['controls']
                           and s['modelLevel']['detail'] == s['selectedModel'], timeout=12)

        def adjust(state):
            current = state['modelLevel']['value']
            steps = [step['id'] for step in state['modelLevel']['steps']]
            index = steps.index(current)
            direction = 1 if index + 1 < len(steps) else -1
            target = steps[index + direction]
            key('ArrowRight' if direction == 1 else 'ArrowLeft')
            staged = ui.wait(lambda s: s['effortPreview'] == [state['selectedModel'], target], timeout=5)
            assert staged['modelLevel']['value'] == current and staged['root'] == origin
            return target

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
            preedit = ui.action('preedit', text='zhong', measure=['completions', 'completion-list'])
            assert preedit['composing'] and not offered(preedit)
            assert not preedit['geometry'], ('slash-preedit', preedit['geometry'])
            assert preedit['draft'] == '/compac' and preedit['focus'] == 'editor'
            entered = key('Enter')
            assert entered['composing'] and entered['draft'] == '/compac'
            assert not entered['awaiting'] and not server.calls
            ui.action('preedit', text='')
            ready(lambda s: offered(s) and not s['composing'])
            key('Tab')
            assert ready(lambda s: s['draft'].strip() == '/compact')['root'] == origin
            print('动态指令、Esc 和 Tab 插入通过', len(commands), flush=True)

            replace('@')
            categories = ready(lambda s: 'mention-scope-files' in s['controls'])
            displayed = [name for name in categories['controls'] if name.startswith('mention-scope-')]
            scopes = ['files', 'models', 'chat', 'git', 'integrations', 'ssh', 'secrets']
            assert set(displayed) == {'mention-scope-' + name for name in scopes}
            assert categories['completion']['scopes'] == len(scopes)
            shot('mentions')
            cycles = []
            for shift, sequence in [(False, scopes + ['files']), (True, reversed(scopes))]:
                for target in sequence:
                    key('Tab', shift=shift)
                    active = ready(lambda s: s['completion']['scope'] == target)
                    assert active['root'] == origin and not active['users'] and not server.calls
                    cycles.append((shift, active['completion']['scope'], ui.n))
            ui.action('click', key='mention-scope-git')
            ready(lambda s: s['completion']['scope'] == 'git')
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
            level = ready(lambda s: s['completion']['level'] not in (None, 'auto'))['completion']['level']
            shot('effort')
            key('Enter')
            chosen = ready(lambda s: not offered(s) and 'reasoner' in s['draft'] and level in s['draft'])
            assert chosen['model'] == 'fake-model' and not server.calls
            print('单次指定未切换会话模型', level, flush=True)

            replace('保留模型窗口下的草稿')
            initial = open_models()
            adjust(initial)
            shot('model-preview')
            key('Escape')
            cancelled = ready(lambda s: not s['picker'] and s['focus'] == 'picker-choice')
            assert cancelled['draft'] == '保留模型窗口下的草稿' and cancelled['model'] == 'fake-model'
            again = open_models()
            assert again['modelLevel']['value'] == initial['modelLevel']['value'] and not again['effortPreview']
            target_level = adjust(again)
            key('Enter')
            ready(lambda s: not s['picker'])
            confirmed = open_models()
            assert confirmed['modelLevel']['value'] == target_level
            key('ArrowDown')
            other = ui.wait(lambda s: not s['awaiting'] and s['selectedModel'] != confirmed['selectedModel']
                            and s['modelLevel'] and s['modelLevel']['detail'] == s['selectedModel'], timeout=8)
            other_level = adjust(other)
            ui.action('click', key='model-effort-confirm')
            switched = ready(lambda s: not s['picker'] and s['model'] == 'reasoner')
            assert switched['draft'] == '保留模型窗口下的草稿' and not server.calls
            reopened = open_models()
            assert reopened['selectedModel'] == 'localtest/reasoner' and reopened['modelLevel']['value'] == other_level
            shot('model-confirmed')
            key('Escape')
            ready(lambda s: not s['picker'] and s['focus'] == 'picker-choice')
            key('Escape')
            ui.action('click', key='editor')
            print('取消不写入，键盘确认当前档位，鼠标确认跨模型档位，重开一致', target_level, other_level, flush=True)

            replace('please check the zq')
            ready(lambda s: s['completion']['ghost'])
            key('Escape')
            rejected = ready(lambda s: not s['completion']['offeredGhost'])
            assert rejected['draft'] == 'please check the zq' and not rejected['notice']
            replace('please check the z')

            replace('please check the zq')
            ready(lambda s: s['completion']['ghost'])
            preedit = ui.action('preedit', text='zhong', measure=['composer-ghost'])
            assert preedit['composing'] and not preedit['completion']['ghost']
            assert not preedit['geometry'], ('word-preedit', preedit['geometry'])
            moved = key('ArrowRight')
            assert moved['composing'] and moved['draft'] == 'please check the zq'
            assert not moved['awaiting'] and not server.calls
            ui.action('preedit', text='')
            replace('please check the z')
            replace('please check the zq')
            ready(lambda s: s['completion']['ghost'] and not s['composing'])
            prediction_position('word', 'ArrowRight', 'please check the zqorbit')
            replace('please check the zq')
            ready(lambda s: s['completion']['ghost'])
            key('Tab')
            ready(lambda s: s['draft'] == 'please check the zqorbit ')
            replace('首行 ab\n甲乙\U0001f431丙丁\n尾行')
            key('PageUp')
            key('Home')
            key('End')
            ready(lambda s: s['completion']['ghost'] and s['completion']['cursor'] == 5)
            key('f', ctrl=True)
            accepted = ready(lambda s: s['draft'] == '首行 about\n甲乙\U0001f431丙丁\n尾行')
            assert accepted['completion']['cursor'] == 8
            key('a', ctrl=True)
            key('Backspace')
            ready(lambda s: not s['draft'])
            assert not server.calls
            print('词尾向右、Ctrl+F 行末采纳与 Tab 补空格通过，模型请求为零', flush=True)

            replace('只提交本条回环请求')
            ui.action('enter')
            ready(lambda s: s['answers'] == 1 and s['completion']['ghost'])
            probe = (ROOT / 'vendor/oh-my-pi/packages/ai/src/prompts/thinking-probe.md').read_text(encoding='utf8')
            probes = 0
            for call in server.calls:
                if call != [{'role': 'user', 'content': probe}]:
                    break
                probes += 1
            assert len(server.calls) == probes + 2
            assert '只提交本条回环请求' in str(server.calls[probes][-1])
            assert '<composer-prediction>' in str(server.calls[-1][-1])
            accepted = prediction_position('sentence', 'Tab', '收到，可以继续。')
            assert accepted['root'] == origin and len(server.calls) == probes + 2
            print('一次对话和一次整句预测，采纳未追加请求', flush=True)
            replace('第二条明确请求')
            ui.action('enter')
            ready(lambda s: s['answers'] == 2 and s['completion']['ghost'])
            assert len(server.calls) == probes + 4
            assert '第二条明确请求' in str(server.calls[-2][-1])
            assert '<composer-prediction>' in str(server.calls[-1][-1])
            key('Escape')
            dismissed = ready(lambda s: not s['completion']['offeredGhost'])
            assert not dismissed['draft'] and not dismissed['notice'] and len(server.calls) == probes + 4
            print('两次明确提交、两次整句预测。拒绝词与整句后原稿不变', flush=True)

            for direction, expected in [('ArrowUp', '第二条明确请求'), ('ArrowUp', '只提交本条回环请求'),
                                        ('ArrowDown', '第二条明确请求'), ('ArrowDown', '')]:
                key(direction)
                recalled = ready(lambda s: s['draft'] == expected)
                assert not recalled['notice'] and recalled['root'] == origin and len(server.calls) == probes + 4
            print('上下召回两条历史并返回空稿，未发送新消息', flush=True)

            session, = (profile / 'sessions').glob('*.jsonl')
            local = session.with_suffix('') / 'local'
            if len(str(local)) >= 180:
                local = profile / 'tmp/omp-local' / origin
            local.parent.mkdir(parents=True, exist_ok=True)
            with local.open('x', encoding='utf8') as f:
                f.write('仅用于观测目录读取失败')
            replace('local://')
            failed = ready(lambda s: 'completion-retry' in s['controls'])
            assert failed['completion']['state'] == 'error' and not offered(failed)
            shot('retry')
            local.rename(local.with_name('blocked-fixture'))
            local.mkdir()
            (local / 'retry-evidence.txt').write_text('未确认的引用不得读取正文', encoding='utf8')
            ui.action('click', key='completion-retry')
            retry = ready(offered)
            assert retry['draft'] == 'local://' and 'completion-retry' not in retry['controls']
            key('Tab')
            ready(lambda s: s['draft'].strip() == 'local://retry-evidence.txt')
            assert len(server.calls) == probes + 4
            print('local:// 读取失败后原位重试，插入成功且未提交', flush=True)
        finally:
            ui.close()
    root, messages = journal(profile)
    users = [m['content'] for m in messages if m['role'] == 'user']
    assert root == origin and len(users) == 2 and '只提交本条回环请求' in str(users[0])
    assert '第二条明确请求' in str(users[1]) and len(server.calls) == probes + 4
    assert '未确认的引用不得读取正文' not in str(server.calls)
    processes = read(output / 'window/processes.json')
    result = dict(files=manifest['files'], fork=manifest['omp_fork'], commands=len(commands),
                  scopes=displayed, cycles=cycles, mounted_scopes=categories['completion']['scopes'],
                  confirmed=[target_level, other_level], retry_state=failed['completion']['state'],
                  level=level, calls=len(server.calls), capability_probes=probes, user_messages=len(users),
                  visible=processes['visible'], remaining=processes['remaining'])
    (output / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
    print('M2.2 输入路径回环验证通过', output, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve())
