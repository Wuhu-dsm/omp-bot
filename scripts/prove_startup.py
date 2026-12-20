"""M1.1 用第二条路径进入同一真实客户端，密码只在测试进程内生成并比较。"""
import json
import secrets


def first_run(opened, output, profile, server):
    phases = []
    credentials = []
    token = 'loopback-only-startup-fixture'

    def check_auth(value, model):
        credentials.append((secrets.compare_digest(value, 'Bearer ' + token), model))

    server.check_auth = check_auth
    server.short_reply = True
    port = server.server_port
    with opened('startup', '', port) as ui:
        def click(key):
            name = 'setup-' + key
            assert name in ui.action('inspect')['controls'], name
            return ui.action('click', key=name)

        def page(*names, login=None):
            def matches(state):
                view = state.get('setup')
                return (view and not view['busy'] and view['page'] in names
                        and (login is None or view['canLogin'] == login))
            state = ui.wait(matches)
            view = state['setup']
            steps = ('providers', 'model', 'updates')
            assert view['progress'] == ([steps.index(view['page']) + 1, len(steps)]
                                        if view['page'] in steps else None), view['page']
            if view['page'] == 'updates':
                assert view['names'] == 2 and view['selected'] in ('auto', 'notify')
                assert {'setup-auto', 'setup-notify', 'setup-skip'} <= set(state['controls'])
                assert state['focus'] == 'setup-' + view['selected']
            assert state['readonly'] and not state['draft'] and not state['attached']
            assert not profile.exists() and not server.calls
            assert not phases or phases[-1]['rev'] < view['rev']
            phases.append(view)
            print('首启', view['rev'], view['page'], view['names'], flush=True)
            return view

        page('ready', login=False)
        ui.action('shot', name='welcome')
        click('open')
        ui.action('shot', name='providers')
        click('custom')
        assert not ui.action('text', text='  ')['setup']['canConnect']
        assert not ui.action('enter')['setup']['busy']
        click('key')
        assert ui.action('fixture-key')['setup']['canConnect']
        ui.action('shot', name='masked')
        assert not ui.action('escape')['setup']['canConnect']
        click('custom')
        assert not ui.action('inspect')['setup']['canConnect']
        ui.action('click', key='settings-close')
        assert not profile.exists() and not server.calls
        click('open')
        click('begin')
        page('loading')
        click('cancel')
        page('ready', login=False)
        click('begin')
        first = page('start', 'providers')
        if first['page'] == 'start':
            click('start')
            first = page('providers')
        assert first['names'] > 0
        ui.action('shot', name='choices')
        click('search')
        filtered = ui.action('text', text='openrouter')
        assert 'setup-option-0' in filtered['controls'] and 'setup-option-1' not in filtered['controls']
        assert not filtered['draft'] and not server.calls
        for target in ('model', 'updates', 'ready'):
            click('skip')
            page(target, login=True if target == 'ready' else None)
            if target != 'ready':
                ui.action('shot', name=target)
        click('login')
        assert page('login')['names'] > 0
        ui.action('shot', name='login')
        click('cancel')
        page('ready', login=True)
        click('custom')
        click('key')
        state = ui.action('fixture-key')
        assert state['setup']['canConnect'] and not state['draft']
        ui.action('enter')
        state = ui.wait(lambda s: s['editable'] and s['focus'] == 'editor')
        assert state['attached'] and state['setup'] is None and not server.calls
        assert 'setup-open' not in state['controls'] and not state['draft']
        root = state['root']
        ui.ask('第一条消息，请回复收到。')
        state = ui.wait(lambda s: s['editable'] and not s['stop'] and '收到，可以继续。' in s['texts'])
        assert state['root'] == root and len(server.calls) == 1
        assert credentials == [(True, 'fake-model')]
        if state['overview']:
            ui.action('click', key='overview')
        ui.action('shot', name='first-message')
    with opened('reopen', '', port) as ui:
        state = ui.wait(lambda s: 'setup-open' in s['controls'])
        assert not state['attached'] and state['readonly'] and not state['setup']['canConnect']
    assert len(server.calls) == 1 and len(list((profile / 'sessions').glob('*.jsonl'))) == 1
    for path in output.rglob('*'):
        if path.is_file():
            data = path.read_bytes()
            assert token.encode() not in data and token.encode('utf-16le') not in data, path.name
    print('取消未发请求，密码未落盘，首条请求命中本机模型，重开须重新配置', flush=True)
    return dict(pages=phases, authenticated=True, requests=len(server.calls), persisted=False, root=root)


def update_preferences(opened, home, server):
    """三个新进程验证键盘、鼠标、冷启动、跳过。首次不创建资料。"""
    path = home / 'omp-bot-updates.yml'

    def persisted():
        if not home.exists():
            return None
        assert sorted(p.name for p in home.iterdir()) == ['.omp-bot.lock', path.name]
        assert (home / '.omp-bot.lock').stat().st_size == 0
        data = json.loads(path.read_bytes())
        flag = data['update']['auto']
        assert type(flag) is bool and data == {'update': {'auto': flag}}
        return flag

    values = []
    for mode, before, after in [('keyboard', None, True), ('pointer', True, False), ('skip', False, False)]:
        assert persisted() is before
        with opened('options-' + mode, '', server.server_port, home) as ui:
            def page(*names):
                return ui.wait(lambda s: s['setup'] and not s['setup']['busy']
                               and s['setup']['page'] in names and not s['attached'])

            def click(button):
                return ui.action('click', key='setup-' + button)

            page('ready')
            click('open')
            click('begin')
            if page('start', 'providers')['setup']['page'] == 'start':
                click('start')
                page('providers')
            click('skip')
            page('model')
            click('skip')
            state = page('updates')
            expected = 'auto' if before else 'notify'
            assert state['focus'] == 'setup-' + expected and state['setup']['selected'] == expected
            assert not state['draft'] and state['readonly'] and not server.calls
            if mode == 'pointer':
                click('notify')
            else:
                state = ui.action('key', key='ArrowUp')
                assert state['setup']['selected'] == 'auto' and state['focus'] == 'setup-auto'
                assert persisted() is before and not server.calls
                ui.action('shot', name='highlight')
                ui.action('enter' if mode == 'keyboard' else 'escape')
            assert page('ready')['setup']['canLogin']
            assert persisted() is after and not server.calls
        assert persisted() is after and not server.calls
        values.append(after)
        print('更新偏好', mode, before, '→', after, '仅偏好落盘，无模型请求', flush=True)
    return dict(values=values, requests=len(server.calls))
