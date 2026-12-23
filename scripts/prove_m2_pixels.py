"""比较应用原图，默认仅作诊断：同尺寸退出码 0，尺寸不符退出码 2。加 --strict-identical 时有像素差退出码 1。"""

import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops


def frame(path):
    with path.open('rb') as source:
        digest = hashlib.file_digest(source, 'sha256').hexdigest()
        source.seek(0)
        with Image.open(source, formats=['PNG']) as image:
            if image.is_animated:
                raise ValueError(f'需要单帧原图 {path}')
            return image.convert('RGBA'), dict(path=str(path.resolve()), sha256=digest, size=image.size)


def compare(target, actual, output, *, strict_identical=False):
    expected, reference = frame(target)
    observed, capture = frame(actual)
    evidence = dict(reference=reference, capture=capture)
    output.mkdir(parents=True, exist_ok=False)
    if expected.size != observed.size:
        evidence['verdict'] = 'size-mismatch'
        code = 2
    else:
        channel_delta = ImageChops.difference(expected, observed)
        # RGBA 的 getbbox 默认只看透明度，直接使用会漏掉不透明区域的色差。
        red, green, blue, alpha = channel_delta.split()
        magnitude = ImageChops.lighter(ImageChops.lighter(red, green), ImageChops.lighter(blue, alpha))
        total = expected.width * expected.height
        delta = total - magnitude.histogram()[0]
        magnitude.save(output / 'diff.png')
        evidence.update(verdict='different' if delta else 'identical', pixels=total, changed=delta,
                        bounds=magnitude.getbbox(), maximum=magnitude.getextrema()[1])
        code = int(delta != 0) if strict_identical else 0
    (output / 'result.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
    summary = {k: evidence[k] for k in ('verdict', 'pixels', 'changed', 'maximum') if k in evidence}
    summary['result'] = str((output / 'result.json').resolve())
    print(json.dumps(summary, ensure_ascii=False))
    return code


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', type=Path, help='定稿的 PNG 原图')
    parser.add_argument('actual', type=Path, help='同尺寸的 Rune PNG 原图')
    parser.add_argument('output', type=Path, help='尚不存在的证据目录')
    parser.add_argument('--strict-identical', action='store_true', help='像素存在任何差异时退出码为 1')
    args = parser.parse_args()
    raise SystemExit(compare(args.target, args.actual, args.output, strict_identical=args.strict_identical))
