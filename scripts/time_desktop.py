"""离屏启动对照。每组新建资料目录，退出后立即用原目录重开，不发送模型请求。"""
import argparse
import json
from pathlib import Path
import time

from prove_desktop import Desktop, read


def measure(package, output):
    manifest = read(package / 'desktop.json')
    if not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:':
        raise ValueError('仅使用离屏包、启用断言和 D 盘新目录')
    output.mkdir(parents=True)
    profile = output / 'profile'
    results = []
    for name in ('first', 'second'):
        start = time.perf_counter()
        ui = Desktop(package, output / name, profile, 'fixture', 1)
        try:
            state = ui.action('inspect')
            first = time.perf_counter() - start
            while not state['editable']:
                if '断开' in state['notice'] or time.perf_counter() - start > 90:
                    raise RuntimeError(state['notice'])
                time.sleep(.03)
                state = ui.action('inspect')
            elapsed = time.perf_counter() - start
            ui.tree.sample()
            assert state['attached'] and not state['readonly']
            row = dict(run=name, response_ms=round(first*1000), editable_ms=round(elapsed*1000),
                       caches=len(list(profile.rglob('*.pile'))))
            print(output.name, row, flush=True)
            results.append(row)
        finally:
            ui.close()
    (output / 'timing.json').write_text(json.dumps(dict(manifest=manifest, results=results), indent=2),
                                        encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    measure(args.package.resolve(), args.output.resolve())
