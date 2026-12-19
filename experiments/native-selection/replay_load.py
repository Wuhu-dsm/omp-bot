"""只生成可重算的 W2、W3 表面输入和检查点预期，不制造 OMP 历史。"""
import hashlib
import json
import struct
import zlib

# 固定合成负载，换生成器或压缩库导致字节变化时须重新确认版本。
LOCK = {
    'W2.jsonl': 'bc86e1e94e44e7e2a1cef265c13458092da02fad5cf52e65d3af60fd093c9ca1',
    'W3.jsonl': 'af29e70b316711b819376e0526e308337d4e8669d6f18b1afcabd8b789014a4b',
}


def encode(value):
    """稳定键序、换行和字符编码，让不同机器生成相同的合成样本。"""
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode()


def sha(data):
    """轨迹、资源和检查点统一使用 SHA-256。"""
    return hashlib.sha256(data).hexdigest()


def write_trace(path, events):
    """按消费顺序写入事件，同一微秒内由全局序号区分顺序。"""
    with path.open('wb') as stream:
        for n, (us, verb, payload) in enumerate(events, 1):
            stream.write(encode(dict(n=n, us=us, verb=verb, payload=payload)) + b'\n')


def _add(key, kind, parent='main', **props):
    return ['add', key, parent, None, dict(id=key, k=kind, p=props)]


def _root(sf):
    yield 0, 'o', dict(id=sf, mode='inline', role='omp.session', title=sf)
    yield 0, 'f', dict(sf=sf, s=1, ops=[_add(key, 'col', sf) for key in ('main', 'dock', 'layer')])


def _paragraph(i):
    return f'**消息 {i:05d}** 🎯\n\n' + '\n'.join(
        f'- 第 {j + 1} 行。' + ('中英文 mixed **code**。' * (1 + (i + j) % 5)) for j in range(i % 7 + 1))


def history():
    """W2 加载后每秒 30 次，按 UTF-16 位置修订第 900 次刚追加的尾段。"""
    yield from _root('W2')
    for group in range(100):
        start = 100 * group + 1
        ops = [_add(f'm{i}', 'md', text=_paragraph(i)) for i in range(start, start + 100)]
        yield 0, 'f', dict(sf='W2', s=group + 2, ops=ops)

    units = len(_paragraph(10000).encode('utf-16-le')) // 2
    for tick in range(1, 1801):
        tail = f' 片段{tick:04d}'
        ops = [['text', 'm10000', 'append', tail]]
        if tick == 900:
            ops.append(['splice', 'm10000', units, len(tail), ' 修订0900'])
        units += len(tail)
        yield tick * 1_000_000 // 30, 'f', dict(sf='W2', s=101 + tick, ops=ops)


def check_history(player):
    """校验全部正文、顺序及修订，给出后续滚动、跨块选择及搜索的预期。"""
    ids = player.children['main']
    assert ids == [f'm{i}' for i in range(1, 10001)]
    rows = [player.nodes[key]['p']['text'] for key in ids]
    expected = [_paragraph(i) for i in range(1, 10001)]
    expected[-1] += ''.join(' 修订0900' if i == 900 else f' 片段{i:04d}' for i in range(1, 1801))
    assert rows == expected
    query = '消息 05000'
    matches = [key for key, text in zip(ids, rows) if query in text]
    assert matches == ['m5000']
    selection = '\n'.join(rows[4899:5100]).encode()
    return dict(messages=len(rows), bytes=sum(len(text.encode()) for text in rows), ticks=1800,
                revision=900, duration_us=60_000_000, rate=30, search=dict(query=query, matches=matches),
                selection=dict(first='m4900', last='m5100', bytes=len(selection), sha256=sha(selection)),
                scroll=['m1', 'm5000', 'm10000', 'm5000', 'm1', 'm10000'],
                anchors={ids[i]: sha(rows[i].encode()) for i in (0, 4999, 9999)})


def _png(index):
    """确定性 RGB 测试纹理，每份解码到 2048 × 2048。"""
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    header = struct.pack('>IIBBBBB', 2048, 2048, 8, 2, 0, 0, 0)
    pixels = b''.join(b'\x00' + bytes((index * 56, y % 256, y // 8)) * 2048 for y in range(2048))
    compressed = zlib.compress(pixels, level=6)
    assert zlib.decompress(compressed) == pixels
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', compressed) + chunk(b'IEND', b'')


def _code():
    return ''.join(f'const key{i:05d} = {i:05d};\n' for i in range(43690)) + '// end\n' + ' ' * 9


def _diff():
    pairs = ''.join(f'-old {i}\n+new {i}\n' for i in range(4998))
    return '--- a/test\n+++ b/test\n@@ -1,4999 +1,4999 @@\n' + pairs + ' context\n'


def heavy(folder):
    """W3 各项独立挂载、卸载和等待，之后连续挂载全部资源。"""
    yield from _root('W3')
    items = [_add('code', 'code', text=_code(), lang='js'), _add('diff', 'diff', text=_diff())]
    for i in range(1, 5):
        image = _png(i)
        address = sha(image)
        (folder / address).write_bytes(image)
        items.append(_add(f'img{i}', 'image', blob=address, w=2048, h=2048))

    us = 0
    for i, op in enumerate(items):
        if i >= 2:
            address = op[4]['p']['blob']
            yield us, 'b', dict(id=address, mime='image/png', size=(folder / address).stat().st_size)
        yield us, 'f', dict(sf='W3', s=2 * i + 2, ops=[op])
        us += 1_000_000
        yield us, 'f', dict(sf='W3', s=2 * i + 3, ops=[['del', op[1]]])
        us += 60_000_000
    yield us, 'f', dict(sf='W3', s=14, ops=items)


def check_heavy(player):
    """逐项核对重放得到的内容、原始字节数和图像文件地址。"""
    names = ['code', 'diff', 'img1', 'img2', 'img3', 'img4']
    assert player.children['main'] == names
    code = player.nodes['code']['p']['text'].encode()
    diff = player.nodes['diff']['p']['text'].encode()
    assert len(code) == 1048576 and code == _code().encode()
    assert len(diff.splitlines()) == 10000 and diff == _diff().encode()
    images = [player.nodes[key]['p']['blob'] for key in names[2:]]
    assert len(set(images)) == 4 and set(images) == player.blobs.keys()
    for address in images:
        image = (player.folder / address).read_bytes()
        assert struct.unpack('>II', image[16:24]) == (2048, 2048)
    return dict(code=dict(bytes=len(code), sha256=sha(code)), images=images, width=2048, height=2048,
                diff=dict(bytes=len(diff), sha256=sha(diff), lines=10000), post_close_us=60_000_000)
