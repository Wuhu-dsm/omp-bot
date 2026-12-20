"""Windows 受保护的会话验证。编辑、队列、后台作业和持久化均由同一 OMP 实例执行。"""
import hashlib
import json
import time
from contextlib import closing, contextmanager

from workflow_idle import cleanup
from ownership_test import Writer, captured
from rpc_driver import RpcDriver


def save(path, value):
    """只保留合成输入与断言所需的证据，无请求头和用户配置。"""
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


class Flow(Writer):
    """每个动作先冻结授权，再取得界面返回的意图。没有界面时复用同一 TSP 输入作对照。"""

    def __init__(self, lab, exe, folder, driver, ui, flags):
        self.ui = ui
        self.acks = []
        self.features = ()
        super().__init__(lab, exe, folder, driver, *flags)

    def receive(self, verb, data):
        if verb == b'q' and data['q'] == 'hello':
            self.features = data.get('features', ())
        super().receive(verb, data)

    def notify(self, phase, **payload):
        """同步过渡点。测试回调只返回输入或记录画面，不得直接向 OMP 提交。"""
        if self.ui is not None:
            return self.ui(self, phase, **payload)

    def connect(self, history=()):
        """角色查询会额外创建监测进程，故在编辑器、授权和目标历史全部就绪后再取样。"""
        self.wait(lambda: self.frames, timeout=45)
        self.first_frame_ms = self.elapsed()
        self.wait(lambda: self.editor() and all(self.message(t) for t in history))
        self.wait(lambda: any(e['event'] == 'list' for e in self.events()))
        self.bind()
        assert not self.grant['approval']
        native_ms = self.elapsed()
        self.notify('ready', resume=bool(history))
        self.ready_sample = dict(root=self.grant['root'], first_frame_ms=self.first_frame_ms,
                                 native_ms=native_ms, ready_ms=self.elapsed(), resume=bool(history))
        save(self.directory / 'ready.json', self.ready_sample)
        self.roles = self.tree.roles()

    def elapsed(self):
        return round((time.monotonic() - self.started) * 1000, 2)

    def event(self, **fields):
        super().event(**fields)
        if fields['ev'] == 'ack':
            self.acks.append((fields['sf'], fields['s']))

    def message(self, text):
        """只认真实显示的 Markdown 节点，不在调试元数据里查找。"""
        return any(n['k'] == 'md' and n['p'].get('text') == text for n in self.nodes.values())

    def input(self, phase, text):
        """原始粘贴须整包交给 OMP 的输入解码器，文本发送仍走原编辑器动作。"""
        binding, surface = self.grant, self.sf
        target = self.ready() if phase == 'send' else None
        fields = {} if phase == 'enter' else dict(text=text)
        actual = self.notify(phase, **fields) if self.ui is not None else text
        assert actual == text, f'界面返回的 {phase} 意图不符'
        if phase == 'send':
            self.raw(captured(binding, dict(ev='send', sf=surface, id=target, text=actual)))
        else:
            assert phase in ('paste', 'enter')
            body = '\x1b[200~' + actual + '\x1b[201~' if phase == 'paste' else actual
            self.raw(captured(binding, body, 'raw'))

    def snapshot(self, name, **details):
        """由当前完整表面取证。窗口与模型证据分别生成。"""
        self.notify('snapshot', name=name)
        row = dict(name=name, frames=len(self.frames), acks=len(self.acks),
                   surface=self.sf, opens=len(self.opens), **details)
        save(self.directory / (name + '.json'), row)

    def rebuild(self):
        """刷新先轮换写入权。新表面必须来自新 open，不能继续使用旧节点表。"""
        old, surface, opens = self.nodes, self.sf, len(self.opens)
        previous = self.grant
        new = self.transfer(previous['window'])
        assert new['root'] == previous['root'] and new['epoch'] != previous['epoch']
        self.event(ev='gone', ids=[surface])
        self.wait(lambda: len(self.opens) > opens and self.sf == surface and self.nodes is not old)
        self.reject(captured(previous, '\r', 'raw'))


@contextmanager
def session(lab, exe, folder, ui=None, flags=(), history=()):
    """单根、单连接、显式退出。仅在原生退出和管道、进程检查全部完成后返回成功。"""
    folder.mkdir()
    with closing(RpcDriver()) as driver:
        host = Flow(lab, exe, folder, driver, ui, flags)
        try:
            with host:
                host.connect(history)
                yield host
                assert host.acks == [(frame['sf'], frame['s']) for frame in host.frames]
                assert host.editor() and not host.grant['approval']
                host.notify('quit')
        finally:
            if hasattr(host, 'observed'):
                cleanup(host)
        assert host.check_exit(False) == host.ready_sample['root']
        save(folder / 'exit.json', dict(ack=len(host.acks), frames=len(host.frames),
                                       remaining=host.observed['remaining'], forced=False,
                                       visible=host.observed['visible'], pipe_removed=True))


def verify(exe, output, cases=('queue', 'background', 'restore'), ui=None):
    """在已装入保护差异的隔离副本运行。宿主结果与实际窗口证据分开判断。"""
    from workflow_queue import queue
    from workflow_jobs import background
    from workflow_restore import restore

    tests = dict(queue=queue, background=background, restore=restore)
    result = dict(host_sha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
                  ui_connected=ui is not None, cases={})
    output.mkdir(parents=True, exist_ok=True)
    for name in cases:
        result['cases'][name] = tests[name](exe, output, ui)
        print('通过', name, result['cases'][name], flush=True)
    save(output / 'workflows.json', result)
    return result
