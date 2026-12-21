"""兼容转发入口；实现已迁至 scripts/desktop/native_build.py。"""
import argparse
from pathlib import Path
import sys

sys.dont_write_bytecode = True
_SCRIPTS = str(Path(__file__).resolve().parents[3] / 'scripts')
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)
from desktop import native_build as _impl  # noqa: E402

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    print('已审查窗口', _impl.build_native(args.source, args.output, args.cache))
else:
    sys.modules[__name__] = _impl
