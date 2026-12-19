"""实测首启、输入、聊天及原生设置写入。"""
import json
from harness import Lab


def open_providers(h):
    """在首次启动的向导中进入提供商选择。"""
    h.wait(lambda: any(n['p'].get('keys') == ['enter'] for n in h.nodes.values())
           and h.opens[-1].get('role') == 'omp.app.setup')
    h.raw(b'\r')
    h.wait(lambda: any(n['k'] == 'picker' and any(a['id'] == 'skip'
                       for a in n['p'].get('actions', [])) for n in h.nodes.values()))


def skip_setup(h):
    """空配置下依次跳过提供商、模型和自动更新设置。"""
    for step in ('body:model', 'body:auto-update'):
        h.raw(b'\x1b')
        h.wait(lambda: any(step in i for i in h.nodes))
    h.raw(b'\x1b')
    h.wait(lambda: h.editor() and h.sf == h.opens[0]['id'] and 'No default model' in str(h.nodes))


def cancel_login(h):
    """在当前会话打开登录选择器并取消。"""
    h.send('/login')
    h.wait(lambda: any(n['k'] == 'picker' for n in h.nodes.values()))
    h.raw(b'\x1b')
    h.wait(lambda: not any(n['k'] == 'picker' for n in h.nodes.values()) and h.editor())


def first_run():
    """空目录跳过供应商和模型。禁止在测试中启动浏览器登录。"""
    with Lab() as lab:
        (lab.agent / 'models.yml').unlink()
        with lab.start(setup=True) as h:
            open_providers(h)
            skip_setup(h)
            cancel_login(h)
        assert not lab.requests and h.proc.returncode == 0
    print('首启通过，空配置进入向导，跳过登录，再次打开登录并取消，无模型请求')


def run():
    first_run()
    with Lab() as lab:
        with lab.start() as h:
            text = '原生中文输入🎯'
            key = h.ready()
            assert h.opens[0]['role'] == 'omp.session'
            h.event(ev='edit', id=key, text=text, cursor=len(text) + 1, len=0, **{'from': 0, 'to': 0})
            h.wait(lambda: h.nodes[key]['p'].get('text') == text)
            h.event(ev='undo', id=key)
            h.wait(lambda: not h.nodes[key]['p'].get('text'))
            h.send(text)
            h.wait(lambda: any(n['k'] == 'md' and n['p'].get('text') == 'pong' for n in h.nodes.values()))
            h.send('/model')
            h.wait(lambda: any(n['k'] == 'picker' for n in h.nodes.values()))
            h.raw(b'\x1b')
            h.wait(lambda: not any(n['k'] == 'picker' for n in h.nodes.values()))
            h.send('/settings')
            panel = h.wait(lambda: prefs(h))
            old = theme(panel)
            value = next(v['value'] for v in old['options'] if v['value'] != old['value'])
            h.event(ev='change', id=panel['id'], item='theme.dark', value=value)
            h.wait(lambda: theme(prefs(h))['value'] == value)
            close(h)
        path, = lab.sessions.glob('*.jsonl')
        messages = [r['message'] for r in map(json.loads, path.read_text().splitlines()) if r['type'] == 'message']
        assert [m['role'] for m in messages] == ['user', 'assistant']
        assert text in str(messages[0]['content']) and 'pong' in str(messages[1]['content'])
        with lab.start('--resume', str(path)) as h:
            h.send('/settings')
            assert theme(h.wait(lambda: prefs(h)))['value'] == value
            close(h)
        print('会话通过，中文及表情编辑与撤销，单轮聊天，模型选择器，主题持久化', old['value'], '→', value)


def prefs(h):
    return next((n for n in h.nodes.values() if n['k'] == 'prefs'), None)


def theme(node):
    return next(r['control'] for section in node['p']['sections'] for r in section['rows']
                if r['id'] == 'theme.dark')


def close(h):
    h.event(ev='action', id=prefs(h)['id'], act='close')
    h.wait(lambda: not prefs(h))


if __name__ == '__main__':
    run()
