"""真实模型只走本机指定入口。随机合成算术题不涉及用户工程或会话。"""
import json
import os
import secrets

from agents import has_input
from harness import Lab
from live_flow import Interact
from native_window import Desktop
from ownership_test import journal
from workflow_live import session, save

FLAGS = ('--no-tools', '--no-extensions', '--no-skills', '--no-context-files', '--no-prewalk',
         '--no-rules', '--no-lsp', '--no-title')


def local(lab):
    """配置与 M0 一致，模型密钥的值只存在专用宿主的进程环境中。"""
    if not os.environ.get('M0_LOCAL_KEY'):
        raise RuntimeError('本地模型验证需要 M0_LOCAL_KEY')
    name = os.environ.get('M0_MODEL', 'cn:deepseek-v4-flash')
    lab.model = 'localtest/' + name
    (lab.agent / 'models.yml').write_text(f"""providers:
  localtest:
    baseUrl: http://127.0.0.1:7863/v1
    api: openai-completions
    apiKey: M0_LOCAL_KEY
    models:
      - id: {json.dumps(name)}
        name: Rune
        reasoning: false
""", encoding='utf8')
    (lab.agent / 'config.yml').write_text('composer:\n  predictions: false\n', encoding='utf8')
    return name


def verify(host, exe, folder):
    """对照实际 TSP 画面和模型日志。模型错误不重发，敏感日志留在临时会话。"""
    a, b = 100 + secrets.randbelow(900), 100 + secrets.randbelow(900)
    expected = str(a + b)
    text = f'请计算 {a} 加 {b}。不要调用工具，只返回十进制整数。'
    folder.mkdir(parents=True, exist_ok=True)
    with Lab() as lab, Desktop(exe, folder / 'native') as d:
        name = local(lab)
        d.ready()
        ui = Interact(d)
        with session(lab, host, lab.root / 'real', ui, FLAGS) as h:
            h.input('send', text)
            try:
                h.wait(lambda: h.editor() and h.message(text) and any(
                    n['k'] == 'md' and n['p'].get('text', '').strip() == expected
                    for n in h.nodes.values()), timeout=65)
            except TimeoutError:
                raise RuntimeError('本机模型未返回预期的算术结果') from None
            h.pump(.4)
            h.snapshot('answer', text=text)
            assert d.state['main']['line-1'] and d.state['main']['answers'] == 1
        path, = lab.sessions.glob('*.jsonl')
        root, rows = journal(path)
        assert root == h.grant['root'] and [r['role'] for r in rows] == ['user', 'assistant']
        assert has_input({'messages': rows[:1]}, text)
        reply = rows[-1]
        assert reply['model'] == name
        body = ''.join(item['text'] for item in reply['content'] if item['type'] == 'text')
        assert body.strip() == expected and not lab.requests
        result = dict(root=root, model=name, operands=[a, b], answer=expected, roles=['user', 'assistant'],
                      frames=len(h.frames), acks=len(h.acks), loopback=0, remaining=h.observed['remaining'])
    events = [json.loads(line) for line in d.dst.read_bytes().splitlines()]
    assert len([r for r in events if r['kind'] == 'intent']) == 1
    save(folder / 'provider.json', result)
    return result
