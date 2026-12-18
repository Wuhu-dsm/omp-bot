/** 普通隔离数据必须删除；仅精确命中的 Windows 搜狗输入法日志可延期。 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdir, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const rootName = /^omp-s2-desktop-live-[\w-]{6}$/i;
const tree = 'home/appdata/locallow/sogoupy';
const firstLog = `${tree}/log/app`;
const secondLog = `${tree}/logs/sgtool`;
const logFolders = new Set([firstLog, secondLog].flatMap(path => path.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
const safeMissing = error => { if (error.code !== 'ENOENT') throw error; };
const pending = temp => join(temp, 'omp-s2-ime-cleanup');
const ownedRoot = root => rootName.test(basename(root));

/** 用锁定 SDK 管理本场景的守护根；只在 Electron 完全退出后释放其关联文件。 */
export async function ownS2Daemon(bun, root) {
  const runtime = join(root, 'runtime');
  const entry = fileURLToPath(new URL('../../../packages/worker/src/adapter/verification/desktop.mjs', import.meta.url));
  const env = { ...process.env, TEMP: runtime, TMP: runtime, TMPDIR: runtime };
  delete env.OMP_DAEMON_DIR;
  delete env.OMP_DAEMON_TCP;
  const child = spawn(bun, ['--no-env-file', entry, 's2-daemon-owner', root], {
    env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  const exited = once(child, 'close');
  child.stdin.on('error', () => { /* 退出情况由 close 报告。 */ });
  const lines = createInterface({ input: child.stdout });
  const close = async () => {
    child.stdin.end();
    const timer = new AbortController();
    try {
      const result = await Promise.race([exited, delay(15000, null, { signal: timer.signal })]);
      if (!result) {
        child.kill();
        await exited;
        throw new Error('隔离守护进程退出超时');
      }
      if (result[0] !== 0) throw new Error('隔离守护进程未正常清理');
    } finally {
      timer.abort();
      lines.close();
    }
  };
  try {
    const [line] = await Promise.race([once(lines, 'line', { signal: AbortSignal.timeout(8000) }),
      exited.then(() => { throw new Error('隔离守护进程提早退出'); })]);
    const { root: daemon } = JSON.parse(line);
    if (typeof daemon !== 'string' || !isAbsolute(daemon) || !/^omp-daemon-smoke-[\w-]{6}$/.test(relative(runtime, daemon))) {
      throw new Error('守护目录不属于本次隔离根');
    }
    return { directory: daemon, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

function logFile(path, name) {
  return (path === firstLog && /^sgtool_\d+\.log$/i.test(name)) ||
    (path.startsWith(`${secondLog}/`) && /^\d+$/.test(path.slice(secondLog.length + 1)) && /^log\.txt$/i.test(name));
}

async function cleanBranch(path, relative = '', resume = false) {
  const entries = await readdir(path, { withFileTypes: true }).catch(safeMissing);
  if (!entries) return 0;
  let remaining = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    const key = relative ? `${relative}/${entry.name.toLowerCase()}` : entry.name.toLowerCase();
    if (entry.isDirectory() && (logFolders.has(key) || relative === secondLog && /^\d+$/.test(entry.name))) {
      remaining += await cleanBranch(child, key, resume);
    } else if (entry.isFile() && logFile(relative, entry.name)) {
      try { await unlink(child); }
      catch (error) {
        if (error.code === 'EBUSY' || error.code === 'EPERM') remaining++;
        else safeMissing(error);
      }
    } else if (resume) {
      // 已移交的目录只应含已知日志，不会清除重试时意外出现的其他资料。
      throw Object.assign(new Error('延期目录含非输入法日志'), { code: 'UNEXPECTED_DEFERRED_DATA' });
    } else {
      // Electron 已退出时 Windows 仍可能短暂占用配置目录；超过重试上限仍阻断。
      await rm(child, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    }
  }
  if (!remaining) await rmdir(path).catch(safeMissing);
  return remaining;
}

/** 只重试明确记录过的测试根，不枚举或删除其它系统临时目录。 */
export async function reclaimImeLogs(temp) {
  if (process.platform !== 'win32') return;
  const index = pending(temp);
  const entries = await readdir(index, { withFileTypes: true }).catch(safeMissing);
  if (!entries?.length) return;
  const audit = { recovered: 0, locked: 0 };
  for (const record of entries) {
    if (!record.isFile() || !rootName.test(record.name)) continue;
    const root = join(temp, record.name);
    const node = await lstat(root).catch(safeMissing);
    if (node && !node.isDirectory()) {
      throw Object.assign(new Error('延期隔离根不是普通目录'), { code: 'UNEXPECTED_DEFERRED_ROOT' });
    }
    if (node && await cleanBranch(root, '', true)) audit.locked++;
    else {
      await unlink(join(index, record.name)).catch(safeMissing);
      audit.recovered++;
    }
  }
  return audit;
}

/** 删除所有非系统临时日志，记录仍由系统进程持有的精确白名单叶文件。 */
export async function removeS2Root(temp, root) {
  if (process.platform !== 'win32') { await rm(root, { recursive: true, force: true }); return; }
  if (!ownedRoot(root)) throw Object.assign(new Error('不是本次桌面隔离根'), { code: 'UNEXPECTED_PROFILE_ROOT' });
  const files = await cleanBranch(root);
  if (!files) return;
  const index = pending(temp);
  await mkdir(index, { recursive: true });
  const name = basename(root);
  await writeFile(join(index, name), '', { flag: 'wx' });
  return { root: name, files, reason: 'Windows 输入法占用独立临时日志；下次离屏门禁启动时补扫' };
}
