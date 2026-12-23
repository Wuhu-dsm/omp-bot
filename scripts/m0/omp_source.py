"""兼容转发入口；实现已迁至 scripts/desktop/omp_source.py。"""
from pathlib import Path
import sys

_SCRIPTS = str(Path(__file__).resolve().parents[1])
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)
from desktop import omp_source as _impl  # noqa: E402

sys.modules[__name__] = _impl
