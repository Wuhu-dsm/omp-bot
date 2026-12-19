"""真实 Windows TSP 录制。明文仅来自 M0 的临时配置、固定扩展和回环模型。"""
import base64
import json
import re
import time

from extensions import FIXTURE
from harness import Host, Lab
from host_test import WindowsHost
from queue_reload import PNG
from replay_load import encode, sha, write_trace

TEXT = '闭环样本🎯'


def _check_sample(data):
    assert not re.search(rb'(?i)sk-[a-z0-9_-]{20,}|bearer\s+\S+|api[_-]?key["\s]*[:=]', data)


def _decode(params, body):
    data = base64.b64decode(body, validate=True)
    address = sha(data)
    assert address.encode() == params[b'id'] and params[b'mime'] == b'image/webp'
    return data, dict(id=address, mime='image/webp', size=len(data))


class Capture(WindowsHost):
    """在 M0 解码边界记录实际方向和时刻，不向 OMP 加装录制逻辑。"""

    def record(self, verb, payload):
        us = int((time.monotonic() - self.started) * 1_000_000)
        self.records.append((us, verb, payload))

    def receive(self, verb, data):
        self.record(verb.decode(), data)
        super().receive(verb, data)
        if verb == b'f':
            self.snapshots.append(sha(encode(self.views)))

    def raw(self, data):
        _check_sample(data)
        self.record('i', base64.b64encode(data).decode())
        super().raw(data)

    def blob(self, params, body):
        data, meta = _decode(params, body)
        self.record('b', meta)
        (self.directory / meta['id']).write_bytes(data)


def check_wire(folder, records):
    """对原始管道重新分包，确认规范化轨迹没有遗漏或改写宿主输出。"""
    decoded = []

    class Reader(Host):
        def __init__(self):
            self.init_views(None)

        def read_chunk(self, timeout):
            return stream.read(4096)

        def receive(self, verb, data):
            decoded.append((verb.decode(), data))

        def blob(self, params, body):
            decoded.append(('b', _decode(params, body)[1]))

    with (folder / 'live.bin').open('rb') as stream:
        reader = Reader()
        reader.pump(5)
    assert not reader.chunks
    assert decoded == [(row['verb'], row['payload']) for row in records if row['verb'] != 'i']


def _interact(host, image):
    host.connect()
    host.send('/mzerorows')
    host.wait(lambda: any(n['k'] == 'rows' for n in host.nodes.values()))
    host.raw(b'q')
    host.wait(lambda: not any(n['k'] == 'rows' for n in host.nodes.values()) and host.editor())

    key = host.editor()
    host.event(ev='edit', id=key, text=TEXT, cursor=len(TEXT.encode('utf-16-le')) // 2,
               len=0, **{'from': 0, 'to': 0})
    host.wait(lambda: host.nodes[key]['p'].get('text') == TEXT)
    host.event(ev='undo', id=key)
    host.wait(lambda: not host.nodes[key]['p'].get('text'))

    host.raw(TEXT.encode())
    host.raw(b'\x1b[200~' + str(image).encode() + b'\x1b[201~')
    host.wait(lambda: any(n['p'].get('role') == 'omp.composer.chip' and n['p'].get('kind') == 'image'
                          for n in host.nodes.values()))
    host.raw(b'\r')

    def replied():
        return any(n['k'] == 'md' and n['p'].get('text') == 'pong' for n in host.nodes.values())

    host.wait(replied)
    previous = host.nodes
    host.event(ev='gone', ids=[host.sf])
    host.wait(lambda: host.nodes is not previous and replied() and host.editor())


def capture(exe, folder):
    """只录到重建完成，另用原生会话文件核对唯一提交、回环回复和进程退出。"""
    with Lab() as lab:
        extension = lab.cwd / 'fallback.ts'
        extension.write_text(FIXTURE, encoding='utf-8')
        # 默认本地补全会按 predict 单元策略留驻 15 分钟，录制不测它。
        (lab.agent / 'config.yml').write_text('spelling:\n  autocomplete: "off"\n')
        models = lab.agent / 'models.yml'
        models.write_text(models.read_text() + '        input: [text, image]\n')
        image = lab.cwd / 'm0.png'
        image.write_bytes(base64.b64decode(PNG))
        with Capture(lab, exe, folder, 'switch', extra_flags=('-e', extension)) as host:
            host.records, host.snapshots = [], []
            _interact(host, image)
            assert not host.chunks
            raw = bytes(host.received)
            _check_sample(raw)
            (folder / 'live.bin').write_bytes(raw)
            write_trace(folder / 'live.jsonl', host.records)

        root = host.check_exit(False)
        path, = lab.sessions.glob('*.jsonl')
        rows = list(map(json.loads, path.read_text(encoding='utf-8').splitlines()))
        assert [row['id'] for row in rows if row['type'] == 'session'] == [root]
        messages = [row['message'] for row in rows if row['type'] == 'message']
        assert [m['role'] for m in messages] == ['user', 'assistant']
        assert TEXT in str(messages[0]['content']) and 'pong' in str(messages[1]['content'])
        return dict(root=root, snapshots=host.snapshots, history=['user', 'assistant'],
                    requests=len(lab.requests), spelling_autocomplete='off')
