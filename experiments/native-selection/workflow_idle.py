"""仅在受跟踪的单宿主实验退出之后，显式回收锁定版空闲词补全。"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


DAEMON_CLIENT = Path('node_modules/@oh-my-pi/pi-coding-agent/src/daemon/client.ts')


def daemon_source():
    """定位包含 daemon/client.ts 的 OMP 源码目录，优先读取 OMP_DAEMON_SOURCE，其次 M0_ROOT。"""
    raw = os.environ.get('OMP_DAEMON_SOURCE') or os.environ.get('M0_ROOT')
    if not raw:
        raise RuntimeError('缺少 daemon/client.ts 源码目录，请通过 OMP_DAEMON_SOURCE 或 --source 指定')
    source = Path(raw).resolve()
    if not (source / DAEMON_CLIENT).is_file():
        raise RuntimeError(f'未找到 {DAEMON_CLIENT.as_posix()}：{source}；请通过 OMP_DAEMON_SOURCE 或 --source 指定源码目录')
    return source


def clean_predict(lab, pid):
    """仅向本轮临时目录中的原生守护发送探测请求。父进程环境不得改变其寻址。"""
    root = lab.root.resolve()
    if root.parent != Path(tempfile.gettempdir()).resolve() or not root.name.startswith('omp-m0-'):
        raise RuntimeError('需要本次隔离会话的临时目录')
    daemon = getattr(lab, 'daemon', root / 'daemon').resolve()
    if daemon != root / 'daemon' or not daemon.is_dir():
        raise RuntimeError('仅支持临时会话独占的守护')
    source = daemon_source()
    env = {k: os.environ[k] for k in ('PATH', 'SystemRoot', 'COMSPEC', 'PATHEXT', 'M0_ROOT')}
    env.update(HOME=lab.home, USERPROFILE=lab.home, APPDATA=lab.home / 'roaming',
               LOCALAPPDATA=lab.home / 'local', TEMP=lab.temp, TMP=lab.temp, TMPDIR=lab.temp,
               XDG_CACHE_HOME=lab.temp, BUN_INSTALL_CACHE_DIR=lab.temp / 'bun',
               PI_CODING_AGENT_DIR=lab.agent, OMP_DAEMON_DIR=daemon,
               OMP_DAEMON_SOURCE=source)
    tool = Path(__file__).with_suffix('.mts')
    data = subprocess.check_output([shutil.which('bun'), tool, str(pid)], timeout=15, cwd=lab.cwd,
                                   env={k: str(v) for k, v in env.items()},
                                   creationflags=subprocess.CREATE_NO_WINDOW)
    return json.loads(data)


def cleanup(host):
    """保留 tree.json 自然回收结果，另外核对主动收尾结果。其他残留进程必须继续判失败。"""
    if host.observed['remaining']:
        pid, = host.observed['remaining']
        if host.proc.poll() is None or host.roles.get(pid) != 'daemon':
            raise RuntimeError('非独占的空闲守护，不能回收')
        record = clean_predict(host.lab, pid)
        (host.directory / 'idle.json').write_text(json.dumps(record, indent=2), encoding='utf-8')
        host.observed = host.tree.finish(host.directory / 'cleanup.json', host.roles)
