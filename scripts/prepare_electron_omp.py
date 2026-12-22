"""独立于 Electron 应用构建锁定版本 OMP 运行包与 SHA-256 清单。"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from omp.omp_bundle import CACHE, LOCAL, inventory, prepare_omp
from omp.omp_source import OMP_VERSION, revision


def configure():
    temp = Path('D:/Codex/tmp/omp-3.0/omp-build')
    for path in (temp, CACHE, LOCAL):
        path.mkdir(parents=True, exist_ok=True)
    os.environ.update(
        TMP=str(temp), TEMP=str(temp), TMPDIR=str(temp), XDG_CACHE_HOME=str(CACHE),
        BUN_INSTALL_CACHE_DIR=str(CACHE / 'bun'), npm_config_cache=str(CACHE / 'npm'),
        PYTHONDONTWRITEBYTECODE='1', PYTHONUTF8='1',
    )
    tempfile.tempdir = str(temp)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='D 盘仓库外尚不存在的输出目录')
    args = parser.parse_args()
    output = args.output.resolve()
    repo = Path(__file__).resolve().parents[1]
    if output.is_relative_to(repo) or output.drive.lower() != 'd:':
        parser.error('请选择 D 盘仓库外的输出目录')
    if output.exists():
        parser.error('输出目录必须尚不存在')
    configure()
    if subprocess.check_output(['bun', '-v'], text=True).strip() != '1.4.5':
        parser.error('需要 Bun 1.4.5')
    output.mkdir(parents=True)
    prepare_omp(output)
    runtime = output / 'omp'
    manifest = {'omp_version': OMP_VERSION, 'omp_revision': revision(), 'files': inventory(runtime)}
    (runtime / 'bundle.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print('OMP 运行包', runtime)


if __name__ == '__main__':
    main()
