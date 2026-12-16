/** 用 Windows 的专用工作集度量物理内存，而非进程的提交量或虚拟地址空间。 */
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';
import { promisify } from 'node:util';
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
      { windowsHide: true, timeout: 5000 }).then(r => r.stdout, () => '');
    for (const row of output.trim().split(/\r?\n/)) {
      const [pid, bytes] = row.split(' ').map(Number);
      const item = byPid.get(pid);
      if (item && Number.isFinite(bytes)) item.bytes = bytes;
    }
  }
  return { total: totalmem(), processes: [...byPid.values()] };
}
