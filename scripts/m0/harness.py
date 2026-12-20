"""以真实管道启动 OMP，测试端只提供模型、协议对端和隔离目录。"""
import json
import os
import re
import select
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(os.environ['M0_ROOT']).resolve()
PACKAGED = ROOT.name == 'omp' and (ROOT.parent / 'desktop.json').is_file()
PI = ROOT.parent / 'verification' if PACKAGED else ROOT / 'node_modules/@oh-my-pi'
SRC = PI / 'pi-coding-agent/src'
WIRE = (PI / 'pi-wire/src/tsp.ts').read_text(encoding='utf-8')
KINDS = re.findall(r'"([\w-]+)"', WIRE.split('export const TSP_KINDS = [')[1].split('] as const')[0])
assert len(KINDS) == 52, KINDS
START = b'\x1b_tsp;'
END = b'\x1b\\'


class Model(BaseHTTPRequestHandler):
    """确定性回环服务，保留真实模型请求用于核对工具返回和会话归属。"""

    def log_message(self, *args):
        pass

    def do_POST(self):
        lab = self.server.lab
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        lab.requests.append(data)
        index = len(lab.requests)
        reply = lab.reply(data)
        msg = {'role': 'assistant'}
        if isinstance(reply, str):
            msg['content'] = reply
            reason = 'stop'
        else:
            name, args = reply
            msg['tool_calls'] = [dict(index=0, id=f'call_{index}', type='function',
                                      function=dict(name=name, arguments=json.dumps(args)))]
            reason = 'tool_calls'
        base = dict(id=f'chatcmpl-M0-{index}', created=int(time.time()), model='fake-model')
        usage = dict(prompt_tokens=50, completion_tokens=10, total_tokens=60)
        if data.get('stream'):
            def chunk(delta, end=None):
                body = dict(**base, object='chat.completion.chunk',
                            choices=[dict(index=0, delta=delta, finish_reason=end)])
                if end:
                    body['usage'] = usage
                return 'data: ' + json.dumps(body) + '\n\n'
            out = chunk(msg) + chunk({}, reason) + 'data: [DONE]\n\n'
            mime = 'text/event-stream'
        else:
            out = json.dumps(dict(**base, object='chat.completion', usage=usage,
                                  choices=[dict(index=0, message=msg, finish_reason=reason)]))
            mime = 'application/json'
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(out.encode())))
        self.end_headers()
        self.wfile.write(out.encode())


class Lab:
    """同一用例可在相同隔离配置下多次启动宿主。"""

    def __init__(self, reply=lambda request: 'pong'):
        self.reply, self.requests = reply, []
        self.tmp = tempfile.TemporaryDirectory(prefix='omp-m0-')
        self.root = Path(self.tmp.name).resolve()
        for name in ('home', 'agent', 'sessions', 'cwd', 'temp'):
            setattr(self, name, self.root / name)
            (self.root / name).mkdir()

    def __enter__(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Model)
        self.server.lab = self
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()
        (self.agent / 'models.yml').write_text(f"""providers:
  fake:
    baseUrl: http://127.0.0.1:{self.server.server_port}/v1
    auth: none
    api: openai-completions
    models:
      - id: fake-model
        name: Fake Model
        reasoning: false
""")
        return self

    def start(self, *args, tools='read,ask,write', setup=False, env=None, model='fake/fake-model'):
        return Host(self, args, tools, setup, env, model)

    def __exit__(self, *args):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()


class Host:
    """管理一个进程。TSP 和独立 RPC 分用标准流及继承的私有套接字。"""

    def init_views(self, lab):
        """初始挂载状态与传输方式无关。"""
        self.lab = lab
        self.views, self.frames, self.opens, self.chunks = {}, [], [], {}
        self.nodes = {}
        self.sf, self.buffer, self.noise = None, b'', b''

    def __init__(self, lab, args, tools, setup, extra, model):
        self.init_views(lab)
        self.rpc, child = socket.socketpair()
        self.rpc.settimeout(5)
        env = dict(PATH=os.environ['PATH'], HOME=str(lab.home), TMPDIR=str(lab.temp),
                   PI_CODING_AGENT_DIR=str(lab.agent), LANG='en_US.UTF-8',
                   TERM='xterm-256color', TERM_PROGRAM='omp-m0', M0_RPC_FD=str(child.fileno()))
        flags = ['--offline', '--no-extensions', '--no-skills', '--no-context-files',
                 '--no-prewalk', '--no-rules', '--no-lsp', '--session-dir', str(lab.sessions)]
        if not setup:
            env['OMP_SKIP_SETUP'] = '1'
            flags += ['--model', model]
        if tools:
            flags += ['--tools', tools]
        env.update(extra or {})
        self.err = (lab.root / 'stderr').open('w+b')
        with child:
            self.proc = subprocess.Popen([shutil.which('bun'), str(SRC / 'cli.ts'), *flags, *args],
                                         cwd=lab.cwd, env=env, pass_fds=(child.fileno(),),
                                         stdin=-1, stdout=-1, stderr=self.err, start_new_session=True)
        assert not self.proc.stdin.isatty() and not self.proc.stdout.isatty()

    def __enter__(self):
        return self

    def __exit__(self, kind, error, trace):
        try:
            if self.proc.poll() is None and self.editor():
                self.send('/quit')
                self.wait(lambda: self.proc.poll() is not None, 5)
            elif self.proc.poll() is None:
                self.proc.terminate()
            self.proc.wait(timeout=4)
        except (TimeoutError, BrokenPipeError, subprocess.TimeoutExpired):
            if not error:
                raise
        finally:
            if self.proc.poll() is None:
                self.proc.kill()
            self.proc.wait()
            self.proc.stdin.close()
            self.proc.stdout.close()
            self.err.close()
            self.rpc.close()

    def raw(self, data):
        self.proc.stdin.write(data)
        self.proc.stdin.flush()

    def packet(self, verb, **fields):
        self.raw(START + verb.encode() + b';' + json.dumps(fields).encode() + END)

    def event(self, **fields):
        fields.setdefault('sf', self.sf)
        self.packet('e', **fields)

    def editor(self):
        return next((i for i, n in self.nodes.items() if n['p'].get('sendable')), None)

    def ready(self):
        return self.wait(self.editor)

    def send(self, text):
        self.event(ev='send', id=self.ready(), text=text)

    def wait(self, condition, timeout=15):
        until = time.monotonic() + timeout
        while True:
            result = condition()
            if result:
                return result
            if self.proc.poll() is not None or time.monotonic() > until:
                result = condition()
                if result:
                    return result
                err = (self.lab.root / 'stderr').read_text(errors='replace')
                raise TimeoutError(f'code={self.proc.poll()}, frames={len(self.frames)}, '
                                   f'last={str(self.frames[-1:])[-380:]}, {self.noise[-260:]}, {err[-950:]}')
            self.pump(0.04)

    def read_chunk(self, timeout):
        """POSIX 管道可直接用 select 等待，Windows 实验替换这一处收包入口。"""
        if select.select([self.proc.stdout], [], [], timeout)[0]:
            return os.read(self.proc.stdout.fileno(), 65536)
        return b''

    def pump(self, seconds):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            data = self.read_chunk(max(0, until - time.monotonic()))
            if not data:
                return
            self.buffer += data
            while START in self.buffer:
                skip, _, rest = self.buffer.partition(START)
                if END not in rest:
                    break
                self.noise = (self.noise + skip)[-500:]
                body, _, self.buffer = rest.partition(END)
                verb, _, body = body.partition(b';')
                params = {}
                while re.match(rb'^\w+=', body):
                    pair, _, body = body.partition(b';')
                    k, v = pair.split(b'=', 1)
                    params[k] = v
                key = params.get(b'c')
                body = self.chunks.pop(key, b'') + body
                if b'm' in params:
                    self.chunks[key] = body
                elif verb == b'b':
                    self.blob(params, body)
                elif verb in (b'q', b'o', b'f', b'x'):
                    self.receive(verb, json.loads(body))

    def blob(self, params, body):
        """普通交互测试不保留资源，录制端按原始字节核对资源摘要。"""

    def receive(self, verb, data):
        if verb == b'q':
            if data['q'] == 'hello':
                self.packet('r', r='hello', v=1, term='omp-m0', kinds=KINDS, features=['settle'],
                            credits=12, cols=132, dark=True)
            elif data['q'] == 'blobs':
                self.packet('r', r='blobs', have=[])
        elif verb == b'o':
            self.opens.append(data)
            self.sf = data['id']
            self.nodes = self.views[self.sf] = {}
        elif verb == b'x':
            self.views.pop(data['id'], None)
            self.sf = next(reversed(self.views), None)
            self.nodes = self.views.get(self.sf, {})
        elif verb == b'f':
            self.frames.append(data)
            self.nodes = self.views[data['sf']]
            for op in data['ops']:
                self.apply(op)
            self.nodes = self.views[self.sf]
            self.event(ev='ack', sf=data['sf'], s=data['s'])

    def mount(self, node, parent):
        self.nodes[node['id']] = dict(id=node['id'], k=node['k'], p=node.get('p', {}).copy(), parent=parent)
        for child in node.get('c', []):
            self.mount(child, node['id'])

    def remove(self, key):
        self.nodes.pop(key, None)
        for i in [i for i, n in self.nodes.items() if n['parent'] == key]:
            self.remove(i)

    def apply(self, op):
        kind, i = op[:2]
        if kind == 'add':
            self.mount(op[4], op[2])
        elif kind == 'del':
            self.remove(i)
        elif kind == 'move':
            self.nodes[i]['parent'] = op[2]
        elif kind == 'set':
            self.nodes[i]['p'].update(op[2])
        elif kind == 'text':
            p = self.nodes[i]['p']
            p['text'] = (p.get('text', '') if op[2] == 'append' else '') + op[3]
        elif kind == 'splice':
            p = self.nodes[i]['p']
            b = p.get('text', '').encode('utf-16-le')
            p['text'] = b[:2*op[2]].decode('utf-16-le') + op[4] + b[2*(op[2]+op[3]):].decode('utf-16-le')
