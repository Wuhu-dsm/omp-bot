"""兼容转发入口；实现已迁至 scripts/desktop/native_package.py。"""
import argparse
from pathlib import Path
import sys

sys.dont_write_bytecode = True
_SCRIPTS = str(Path(__file__).resolve().parents[3] / 'scripts')
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)
from desktop import native_package as _impl  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--prepare', nargs=2, type=Path, metavar=('Rune源码', '新目录'))
    mode.add_argument('--demo', type=Path, metavar='已构建目录')
    mode.add_argument('--check-demo', type=Path, metavar='已构建目录')
    args = parser.parse_args()
    _impl.dispatch(args)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        if sys.stderr is not None:
            raise
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, '本地演示出现异常。请核对程序包和本轮清理记录。', 'omp-bot', 16)
        sys.exit(1)
else:
    sys.modules[__name__] = _impl
