/** Windows 取专用工作集，macOS 取物理内存足迹。 */
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';
import { promisify } from 'node:util';
import { parseDarwinMemory } from './darwin-memory';
import type { ProcessSample, Resources, TabDescriptor } from '../shared/desktop';

const run = promisify(execFile);
const labels: Record<string, string> = {
  Browser: '主进程', Tab: '渲染进程', GPU: '图形加速', Utility: '实用进程', 'GPU Process': '图形加速',
};

/** 一次采样覆盖所有内核和 Chromium 进程，缺失数据保留空值。 */
export async function sampleResources(tabs: TabDescriptor[]): Promise<Resources> {
  const byPid = new Map<number, ProcessSample>();
  for (const { pid, type } of app.getAppMetrics()) {
    byPid.set(pid, { pid, name: labels[type] ?? '辅助进程', bytes: null,
      group: type === 'Browser' || type === 'Tab' ? 'workbench' : 'helper' });
  }
  for (const { pid, tabId } of tabs) {
    if (pid) byPid.set(pid, { pid, name: '会话内核', bytes: null, group: 'worker', tabId });
  }
  if (process.platform === 'win32') {
    const filter = [...byPid.keys()].map(pid => `IDProcess=${pid}`).join(' OR ');
    const script = `Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter '${filter}' | ForEach-Object { "$($_.IDProcess) $($_.WorkingSetPrivate)" }`;
    const output = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10_000 }).then(r => r.stdout, () => '');
    for (const row of output.trim().split(/\r?\n/)) {
      const [pid, bytes] = row.split(' ').map(Number);
      const item = byPid.get(pid);
      if (item && Number.isFinite(bytes)) item.bytes = bytes;
    }
  } else if (process.platform === 'darwin' && byPid.size) {
    const args = ['-l', '1', '-stats', 'pid,mem'];
    for (const pid of byPid.keys()) args.push('-pid', String(pid));
    const output = await run('/usr/bin/top', args, { timeout: 10_000, env: { ...process.env, LC_ALL: 'C' } })
      .then(result => result.stdout, () => '');
    for (const [pid, bytes] of parseDarwinMemory(output)) {
      const item = byPid.get(pid);
      if (item) item.bytes = bytes;
    }
  }
  return { total: totalmem(), processes: [...byPid.values()] };
}
