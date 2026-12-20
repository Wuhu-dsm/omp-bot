"""在实际 Windows 宿主上延迟原始输入包。模型、原生日志和文件共同判定副作用。"""
import json
import uuid
from contextlib import closing

from agents import has_input
from harness import END, START, Lab
from host_test import WindowsHost
from rpc_driver import RpcDriver


def captured(grant, payload, verb='e'):
    """事件产生时一次性封包，传输和重放都不得改写授权。"""
    params = ''.join(f'{k}={v};' for k, v in grant.items())
    return START + (verb + ';' + params + json.dumps(payload)).encode() + END


class Writer(WindowsHost):
    """模拟 Rust 窗口持有的不可变授权快照。窗口无权为延迟输入重新请求授权。"""

    def __init__(self, lab, exe, folder, driver, *flags):
        self.call = driver.call
        super().__init__(lab, exe, folder, 'ownership', driver=driver, extra_flags=flags)

    def bind(self, predicate=lambda grant: True):
        def current():
            item = self.call({'op': 'binding'})['binding']
            return item if item and predicate(item) else None
        self.grant = self.wait(current)
        return self.grant

    def transfer(self, window):
        self.grant = self.call(dict(op='transfer', binding=self.grant, next=window))['binding']
        return self.grant

    def event(self, **fields):
        if fields['ev'] == 'ack':
            return super().event(**fields)
        fields.setdefault('sf', self.sf)
        self.raw(captured(self.grant, fields))

    def pending(self, text):
        return captured(self.grant, dict(ev='send', sf=self.sf, id=self.ready(), text=text))

    def reject(self, *packets):
        """从独立管道确认旧事件已被拒绝，不能用等待几秒没有变化充当证据。"""
        start = self.call({'op': 'binding'})['rejected']
        for packet in packets:
            self.raw(packet)
        self.wait(lambda: self.call({'op': 'binding'})['rejected'] == start + len(packets), 5)

    def submit(self, text):
        self.send(text)
        self.wait(lambda: any(has_input(r, text) for r in self.lab.requests))
        self.wait(lambda: text in str(self.nodes) and any(n['k'] == 'md' and n['p'].get('text') == 'pong'
                                                      for n in self.nodes.values()))


def first_run(exe, output, setup, ui=None):
    """空配置向导只接受本次启动按键，首个根绑定后立即验证旧包已失效。"""
    from host_test import verify as check

    token = str(uuid.uuid4())

    class StartupDriver(RpcDriver):
        def env(self):
            return dict(super().env(), WIN_PROOF_WIZARD=token)

    class Startup(Writer):
        grant = None

        def __init__(self, lab, exe, directory, case):
            self.call = driver.call
            WindowsHost.__init__(self, lab, exe, directory, case, driver=driver)

        def raw(self, data):
            if data in (b'\r', b'\x1b'):
                if ui:
                    key = ui(self, 'guide', request=data.decode())
                    assert key == data.decode()
                    data = key.encode()
                if self.grant is None:
                    data = captured({'wizard': token}, data.decode(), 'setup')
                else:
                    data = captured(self.grant, data.decode(), 'raw')
            super().raw(data)

        def event(self, **fields):
            if self.grant is None and fields['ev'] != 'ack':
                self.wait(lambda: any(e['event'] == 'list' for e in self.events()))
                self.bind()
                self.reject(captured({'wizard': token}, '\r', 'setup'))
            if ui and fields['ev'] == 'send' and fields['text'] != '/quit':
                actual = ui(self, 'send', text=fields['text'])
                assert actual == fields['text']
                fields['text'] = actual
            super().event(**fields)

        def check_exit(self, disconnect):
            if ui:
                from workflow_idle import cleanup
                cleanup(self)
            return super().check_exit(disconnect)

    with closing(StartupDriver()) as driver:
        check(exe, output, setup, Startup, ui)


def journal(path):
    rows = list(map(json.loads, path.read_text(encoding='utf-8').splitlines()))
    root, = [r['id'] for r in rows if r['type'] == 'session']
    return root, [r['message'] for r in rows if r['type'] == 'message']


def verify_log(folder, root, inputs):
    """核对恢复和输入法用例的目标根、完整轮次和回环答复。"""
    for path in folder.glob('*.jsonl'):
        current, messages = journal(path)
        if current != root:
            continue
        assert [m['role'] for m in messages] == ['user', 'assistant'] * len(inputs)
        for text, user, reply in zip(inputs, messages[::2], messages[1::2]):
            assert has_input({'messages': [user]}, text)
            assert ''.join(part.get('text', '') for part in reply['content']).strip() == 'pong'
        return path
    raise AssertionError(f'找不到根日志 {root}')


def counts(messages, texts):
    return [sum(has_input({'messages': [m]}, text) for m in messages) for text in texts]


def save(folder, result):
    (folder / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print('通过', folder.name, result, flush=True)


def switching(exe, folder, attempt):
    """连续验证跨根、切回、刷新、移交和只读窗口，另验原生按键及粘贴可用。"""
    folder.mkdir()
    texts = [f'{t}-{attempt}' for t in ('原会话标记', '旧窗口待发', '当前窗口验证', '返回后发送', '接手窗口')]
    before, old, fresh, back, active = texts
    with Lab() as lab, closing(RpcDriver()) as driver:
        with Writer(lab, exe, folder, driver) as h:
            h.connect()
            a = h.bind()
            h.submit(before)
            pending = h.pending(old)
            h.send('/new')
            b = h.bind(lambda v: v['root'] != a['root'])
            h.wait(lambda: before not in str(h.nodes) and h.editor())
            h.reject(pending)
            h.submit(fresh)
            h.send('/resume ' + a['root'])
            again = h.bind(lambda v: v['root'] == a['root'])
            h.wait(lambda: before in str(h.nodes) and h.editor())
            assert a['epoch'] != again['epoch']
            h.reject(pending)
            h.submit(back)

            def delayed():
                return (h.pending(old), captured(h.grant, '\x1b[200~失效粘贴\x1b[201~', 'raw'),
                        captured(h.grant, '\r', 'raw'))

            stale = delayed()
            reload = h.transfer('main')
            assert reload['epoch'] != again['epoch']
            opened = len(h.opens)
            h.event(ev='gone', ids=[h.sf])
            h.wait(lambda: len(h.opens) > opened and h.editor())
            h.reject(*stale)
            h.raw(captured(h.grant, '\x1b[200~' + active + '\x1b[201~', 'raw'))
            h.wait(lambda: h.nodes[h.editor()]['p'].get('text') == active)
            stale = delayed()
            owner = h.transfer('second')
            assert owner['epoch'] != reload['epoch'] and owner['window'] == 'second'
            denied = h.call(dict(op='transfer', binding=reload, next='main'))
            assert 'error' in denied
            other = dict(owner, window='main')
            h.reject(*stale, captured(other, dict(ev='send', sf=h.sf, id=h.ready(), text=old)),
                     captured(dict(owner, host='retired'), dict(ev='send', sf=h.sf, id=h.ready(), text=old)),
                     b'\r', captured({}, dict(ev='send', sf=h.sf, id=h.ready(), text=old)))
            assert h.nodes[h.editor()]['p'].get('text') == active
            h.raw(captured(owner, '\r', 'raw'))
            h.wait(lambda: any(has_input(r, active) for r in lab.requests))
            h.wait(lambda: not h.nodes[h.editor()]['p'].get('text') and active in str(h.nodes))
            h.pump(0.4)
            rejects = h.call({'op': 'binding'})['rejected']

        assert h.check_exit(False) == a['root']
        logs = {key: counts(messages, texts) for key, messages in map(journal, lab.sessions.glob('*.jsonl'))}
        requests = [sum(has_input(r, text) for r in lab.requests) for text in texts]
        assert logs == {a['root']: [1, 0, 0, 1, 1], b['root']: [0, 0, 1, 0, 0]}, logs
        assert requests == [1, 0, 1, 1, 1], requests
        assert not list(lab.cwd.glob('*.txt'))
        save(folder, dict(inputs=texts, roots=logs, targets=requests, rejected=rejects, http=len(lab.requests),
                          epochs=[v['epoch'] for v in (a, b, again, reload, owner)], draft=active))


def approvals(exe, folder, attempt):
    """重放原审批点击及按键，原控件分别拒绝两次、允许一次。"""
    from approval import reply
    folder.mkdir()
    with Lab(reply) as lab, closing(RpcDriver()) as driver:
        with Writer(lab, exe, folder, driver, '--approval-mode', 'always-ask') as h:
            h.connect()
            h.bind()

            def button(action):
                return next((k for k, n in h.nodes.items() if n['p'].get('actions', {}).get('click') == action), None)

            def tools():
                return [r['messages'][-1] for r in lab.requests if r['messages'][-1]['role'] == 'tool']

            def prompt(filename):
                h.send('写入 ' + filename)
                h.wait(lambda: button('approve'))
                value = h.bind(lambda g: bool(g['approval']))
                h.pump(1.2)
                return value

            def click(action):
                return captured(h.grant, dict(ev='action', sf=h.sf, id=button(action), act=action))

            def settle(n):
                h.wait(lambda: not button('approve') and len(tools()) == n)
                h.bind(lambda g: not g['approval'])
                h.pump(0.4)

            one = prompt('first.txt')
            approve, deny = click('approve'), click('deny')
            h.raw(deny)
            settle(1)
            two = prompt('second.txt')
            h.reject(approve, deny, captured(one, '\r', 'raw'))
            assert button('approve') and len(tools()) == 1 and not list(lab.cwd.glob('*.txt'))
            h.raw(click('deny'))
            settle(2)
            assert not list(lab.cwd.glob('*.txt')) and all('denied' in str(r).lower() for r in tools())
            three = prompt('second.txt')
            ok = click('approve')
            h.raw(ok)
            settle(3)
            h.reject(ok)
            assert len(tools()) == 3 and len({v['approval'] for v in (one, two, three)}) == 3

        root = h.check_exit(False)
        files = {p.name: p.read_text(encoding='utf-8').strip() for p in lab.cwd.glob('*.txt')}
        assert files == {'second.txt': 'M0'}, files
        path, = lab.sessions.glob('*.jsonl')
        key, msgs = journal(path)
        assert key == root and counts(msgs, ['写入 first.txt', '写入 second.txt']) == [1, 2]
        save(folder, dict(root=root, prompts=[v['approval'] for v in (one, two, three)],
                          denied=2, approved=1, tool_results=len(tools()), files=files))


def lost_receipt(exe, folder, attempt):
    """投递前断开驱动的回执端。仅用原生回显、目标历史与模型计数确认结果。"""
    folder.mkdir()
    target = f'只给目标代理一次-{attempt}'
    refused = f'失权窗口禁止发送-{attempt}'
    with Lab() as lab, closing(RpcDriver()) as driver:
        with Writer(lab, exe, folder, driver) as h:
            h.connect()
            original = h.bind()
            h.send('/tan 核验代理任务')
            h.wait(lambda: any(n['p'].get('role') == 'omp.tan.note.report' for n in h.nodes.values()), 30)
            listing = h.call({'op': 'list'})
            agent, = [ref['id'] for ref in listing['agents'] if ref['status'] == 'parked']
            grant = h.transfer('second')
            stale = h.call(dict(op='send', id=agent, binding=original, text=refused))
            assert 'error' in stale
            data = (json.dumps(dict(op='send', id=agent, binding=grant, text=target)) + '\n').encode()
            driver.replies.close()
            assert driver.requests.write(data) == len(data)
            h.wait(lambda: any(n['p'].get('role') == 'omp.fleet.sent' and n['p'].get('ref') == agent
                               for n in h.nodes.values()))
            h.wait(lambda: any(has_input(r, target) for r in lab.requests))
            h.wait(lambda: any(p.stem == agent and target in p.read_text(encoding='utf-8')
                               for p in lab.sessions.rglob('*.jsonl')))
            h.pump(0.6)

        root = h.check_exit(False)
        assert root == listing['root'] == original['root']
        logs = {}
        for path in lab.sessions.rglob('*.jsonl'):
            key, messages = journal(path)
            logs[key] = counts(messages, [refused, target])
        assert len(logs) == 2 and logs[root] == [0, 0] and [0, 1] in logs.values(), logs
        requests = [sum(has_input(r, t) for r in lab.requests) for t in (refused, target)]
        assert requests == [0, 1]
        save(folder, dict(root=root, agent=agent, receipt_read=False, targets=requests, logs=logs))


def verify(exe, output):
    """每项三轮。实验之间互不共享配置、守护进程或会话。"""
    from concurrent.futures import ThreadPoolExecutor

    startup = output / 'protected'
    startup.mkdir()
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda setup: first_run(exe, startup, setup), (True, False)))
    for attempt in range(1, 4):
        with ThreadPoolExecutor(max_workers=3) as pool:
            pending = [pool.submit(test, exe, output / f'{test.__name__}-{attempt}', attempt)
                       for test in (switching, approvals, lost_receipt)]
            for item in pending:
                item.result()
