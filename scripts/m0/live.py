"""可选的本地真实模型冒烟。只传合成算术题，密钥经环境变量交给 OMP。"""
import json
import os
import secrets
from harness import Lab


def run():
    name = os.environ.get('M0_MODEL', 'cn:deepseek-v4-flash')
    token = os.environ['M0_LOCAL_KEY']
    a, b = 100 + secrets.randbelow(900), 100 + secrets.randbelow(900)
    expected = str(a + b)
    with Lab() as lab:
        (lab.agent / 'models.yml').write_text(f"""providers:
  localtest:
    baseUrl: http://127.0.0.1:7863/v1
    api: openai-completions
    apiKey: M0_LOCAL_KEY
    models:
      - id: {json.dumps(name)}
        name: M0
        reasoning: false
""")
        (lab.agent / 'config.yml').write_text('composer:\n  predictions: false\n')
        with lab.start('--no-tools', tools=None, model='localtest/' + name,
                       env={'M0_LOCAL_KEY': token}) as h:
            h.send(f'请计算 {a} 加 {b}。不要调用工具，只返回十进制整数。')
            try:
                h.wait(lambda: any(n['k'] == 'md' and n['p'].get('text', '').strip() == expected
                                   for n in h.nodes.values()), timeout=65)
            except TimeoutError:
                raise RuntimeError('未收到预期的真实模型回答，请核对本地服务和模型') from None
        path, = lab.sessions.glob('*.jsonl')
        messages = [row['message'] for row in map(json.loads, path.read_text().splitlines())
                    if row['type'] == 'message']
        assert [m['role'] for m in messages] == ['user', 'assistant']
        assert messages[-1]['model'] == name and expected in str(messages[-1]['content'])
        assert not lab.requests
        print('真实模型通过', name, f'{a} + {b} = {expected}', '结构化回复与会话记录一致')


if __name__ == '__main__':
    run()
