"""Windows 第 3 步参考端。复用 M0 的节点挂载和文本操作，离线时只读文件。"""
import base64
import json
import re

from harness import Host
from replay_capture import TEXT, capture, check_wire
from replay_load import LOCK, check_heavy, check_history, encode, heavy, history, sha, write_trace


class FrameGap(ValueError):
    """与文件校验、输入序号及检查点失败区分，单独报告 TSP 缺帧。"""


class Reference(Host):
    """限定单个根表面，可原地重新打开。按 TSP 的 before 字段保存同级节点顺序。"""

    def __init__(self, folder, live):
        self.init_views(None)
        self.folder = folder
        self.live = live
        self.s = 0
        self.pending = None
        self.focus = None
        self.children = {}
        self.blobs = {}

    def raw(self, data):
        # 真实轨迹中的握手和确认必须与参考端重新生成的字节完全相同。
        if self.live:
            assert self.pending is None
            self.pending = data

    def mount(self, node, parent):
        assert parent == self.sf or parent in self.nodes
        assert node['id'] not in self.nodes
        self.children.setdefault(parent, []).append(node['id'])
        super().mount(node, parent)

    def remove(self, key):
        self.children[self.nodes[key]['parent']].remove(key)
        super().remove(key)
        self.children.pop(key, None)

    def apply(self, op):
        kind, key = op[:2]
        if kind == 'focus':
            self.focus = key
        elif kind == 'move':
            self.children[self.nodes[key]['parent']].remove(key)
            self.children.setdefault(op[2], []).append(key)
        super().apply(op)
        if kind in ('add', 'move') and op[3] is not None:
            siblings = self.children[op[2]]
            assert siblings[-1] == key
            siblings.pop()
            siblings.insert(siblings.index(op[3]), key)

    def consume(self, verb, data):
        """按录制顺序处理一条输入、资源或控制帧，重建不重置帧号。"""
        if verb == 'i':
            raw = base64.b64decode(data, validate=True)
            if self.pending is not None:
                assert self.pending == raw
                self.pending = None
            return
        assert self.pending is None
        if verb == 'b':
            key = data['id']
            assert re.fullmatch('[0-9a-f]{64}', key)
            image = (self.folder / key).read_bytes()
            assert len(image) == data['size'] and sha(image) == key
            self.blobs[key] = data
            return
        if verb == 'o':
            assert self.sf in (None, data['id'])
            self.focus = None
            self.children.clear()
        if verb == 'f':
            assert self.sf == data['sf']
            if data['s'] != self.s + 1:
                raise FrameGap(f"{self.sf} 预期帧 {self.s + 1}，收到 {data['s']}")
            self.s = data['s']
        assert verb in ('q', 'o', 'f', 'x')
        self.receive(verb.encode(), data)

    def checkpoint(self):
        """除节点内容外，核对焦点、可见资源以及所有同级顺序。"""
        assert self.focus is None or self.focus in self.nodes
        refs = {n['p']['blob'] for n in self.nodes.values() if n['p'].get('blob')}
        assert refs <= self.blobs.keys()
        state = dict(nodes=sha(encode(self.views)), order=sha(encode(self.children)),
                     focus=self.focus, refs=sorted(refs), resources=sha(encode(self.blobs)))
        return dict(s=self.s, **state)


def _live(player, points):
    assert len(player.opens) == 2 and all(o['role'] == 'omp.session' for o in player.opens)
    assert player.focus == player.editor() and player.focus
    assert any(p['focus'] is None for p in points)
    assert len(player.blobs) == len(points[-1]['refs']) == 1
    assert any(n['k'] == 'md' and n['p'].get('text') == 'pong' for n in player.nodes.values())
    assert TEXT in str(player.nodes)
    return dict(opens=len(player.opens), input=TEXT, reply='pong', rows_cols=132, rebuilt=True)


def _play(folder, name, rows):
    player = Reference(folder, name == 'live')
    points = []
    last = 0
    fallback = False
    for n, row in enumerate(rows, 1):
        assert row['n'] == n and last <= row['us']
        last = row['us']
        verb, data = row['verb'], row['payload']
        if verb == 'q' and data['q'] == 'hello':
            assert data['ver'] == '19.8.6'
        player.consume(verb, data)
        if verb != 'f':
            continue
        if name == 'live':
            for node in player.nodes.values():
                if node['k'] == 'rows':
                    assert node['p']['cols'] == 132 and node['p']['lines'][1] == 'A' * 132
                    assert player.focus is None
                    fallback = True
        if name == 'W2':
            if player.s > 101:
                assert last == (player.s - 101) * 1_000_000 // 30
            if player.s not in (101, 1001, 1901):
                continue
        if name == 'W3' and player.s < 14:
            assert len(player.children.get('main', [])) == int(player.s % 2 == 0)
        points.append(player.checkpoint())

    assert player.pending is None
    if name == 'live':
        assert fallback
        expected = _live(player, points)
    elif name == 'W2':
        assert player.s == 1901
        expected = check_history(player)
    else:
        assert player.s == 14
        expected = check_heavy(player)
    return dict(frames=player.s, us=last, expected=expected, checkpoints=points, blobs=player.blobs)


def _read(folder, name):
    with (folder / f'{name}.jsonl').open('rb') as stream:
        return list(map(json.loads, stream))


def _missing(folder):
    # 移除真实编辑增量及对应确认，重新编号外层记录，绕过文件摘要以直测内部帧序。
    rows = _read(folder, 'live')
    index = next(i for i, row in enumerate(rows) if row['verb'] == 'f' and any(
        op[0] == 'text' and op[3] == TEXT for op in row['payload']['ops']))
    removed = rows[index]['payload']['s']
    surface = rows[index]['payload']['sf']
    assert rows[index + 1]['verb'] == 'i'
    del rows[index:index + 2]
    for n, row in enumerate(rows, 1):
        row['n'] = n
    try:
        _play(folder, 'live', rows)
    except FrameGap as error:
        assert str(error) == f"{surface} 预期帧 {removed}，收到 {removed + 1}"
        return dict(removed=removed, error=str(error))
    raise AssertionError('丢弃增量后仍通过')


def _files(folder):
    files = {}
    for path in sorted(folder.iterdir()):
        if path.name in ('live.bin', 'live.jsonl', 'W2.jsonl', 'W3.jsonl') or re.fullmatch('[a-f0-9]{64}', path.name):
            data = path.read_bytes()
            files[path.name] = dict(bytes=len(data), sha256=sha(data))
    for path, expected in LOCK.items():
        assert files[path]['sha256'] == expected, f'{path} 与冻结版本不一致'
    return files


def _pass(folder):
    check_wire(folder, _read(folder, 'live'))
    return {name: _play(folder, name, _read(folder, name)) for name in ('live', 'W2', 'W3')}


def verify_saved(folder):
    """从磁盘重新读取冻结清单和三条轨迹，独立回放，无需重启宿主。"""
    manifest = json.loads((folder / 'manifest.json').read_bytes())
    assert manifest['version'] == 1 and _files(folder) == manifest['files']
    assert _pass(folder) == manifest['traces'], '检查点与冻结清单不一致'
    assert _missing(folder) == manifest['negative']


def verify(exe, output):
    """录制真实 OMP，另生成合成负载。第一轮冻结检查点，第二轮复查。"""
    folder = output / 'replay'
    folder.mkdir()
    recorded = capture(exe, folder)
    write_trace(folder / 'W2.jsonl', history())
    write_trace(folder / 'W3.jsonl', heavy(folder))
    result = _pass(folder)
    assert [p['nodes'] for p in result['live']['checkpoints']] == recorded.pop('snapshots')
    manifest = dict(version=1, omp='19.8.6', clock='us', files=_files(folder), capture=recorded,
                    traces=result, negative=_missing(folder))
    (folder / 'manifest.json').write_bytes(encode(manifest) + b'\n')
    verify_saved(folder)
    print('通过两轮回放', {key: value['frames'] for key, value in result.items()}, manifest['negative'], flush=True)
