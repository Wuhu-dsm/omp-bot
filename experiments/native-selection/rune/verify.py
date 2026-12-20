"""只比较锁定负载的内容与交互规则。真实渲染须另测。"""
import argparse
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from prove import ROOT, command, configure
from replay_load import LOCK


def verify(replay, output):
    """从独立参考端的清单校验源内容、所有图片及跨屏复制字节。"""
    manifest = json.loads((replay / 'manifest.json').read_bytes())
    assert manifest['version'] == 1
    for filename, sha in LOCK.items():
        assert hashlib.sha256((replay / filename).read_bytes()).hexdigest() == sha
    for address, image in manifest['traces']['W3']['blobs'].items():
        assert len(address) == 64 and image['id'] == address
        assert hashlib.sha256((replay / address).read_bytes()).hexdigest() == address
    for args in ('fmt --check', 'check --locked --all-targets', 'clippy --locked --all-targets -- -D warnings',
                 'test --locked', 'run --locked --bin check --'):
        extra = [replay, output] if args.startswith('run') else []
        command(output, ['cargo', *args.split(), *extra], ROOT / 'apps/desktop/rune')
    w2 = manifest['traces']['W2']['expected']
    w3 = manifest['traces']['W3']['expected']
    expected = {**w2['anchors'], 'selection': w2['selection']['sha256'],
                'code': w3['code']['sha256'], 'diff': w3['diff']['sha256']}
    results = {}
    for stem, digest in expected.items():
        data = (output / (stem + '.txt')).read_bytes()
        assert hashlib.sha256(data).hexdigest() == digest, stem
        results[stem] = dict(bytes=len(data), sha256=digest)
    result = dict(input=str(replay), locked=LOCK, actual=results, rendered=False)
    (output / 'content.json').write_text(json.dumps(result, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('replay', type=Path)
    args = parser.parse_args()
    output = configure()
    print('证据目录', output, flush=True)
    verify(args.replay.resolve(), output)
    print('内容校验通过，未启动窗口。')
