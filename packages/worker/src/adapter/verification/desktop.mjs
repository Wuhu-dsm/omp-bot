/** 仅用于离屏验收：每个正式桌面场景独占一个 SDK 守护根，退出后才删除。 */
import assert from 'node:assert/strict';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { assertScratch, samePath, tempBase } from '../../../../../scripts/verification-platform.mjs';
import { isolateDaemonForSmokeTest } from '@oh-my-pi/pi-coding-agent/daemon/client';

const direct = new Set(['providers', 'provider-usage', 'file-preview', 'message-edit', 'jobs-tray', 'jobs-live', 'goal-history']);
const scripts = new Set(['m1', 'offline', 'entries', 'thinking', 'sidebar', 'tray', 'notifications', 'history', 'read',
  'image', 'title', 'stream', 'tool-scroll', 'moon', 'permissions', 'visual', 'stress', 'tools', 'live']);
const cases = process.argv.slice(2);
assert.ok(cases.length);
if (cases[0] === 's2-daemon-owner') {
  // 目录由测试宿主在隔离临时根中创建；守护进程只由 SDK 在其私有 runtime 下另行分配。
  assert.equal(cases.length, 2);
  // S2 在 D:/tmp 下创建场景根；本进程的三个临时目录变量已指向根内的 runtime。
  const root = assertScratch(cases[1], 'omp-s2-desktop-live-', 'D:/tmp');
  const runtime = join(root, 'runtime');
  assert.ok((await lstat(runtime)).isDirectory() && samePath(runtime, tempBase));
  assert.ok(['TEMP', 'TMP', 'TMPDIR'].every(key => process.env[key] && samePath(process.env[key], runtime)));
  assert.equal(process.env.OMP_DAEMON_DIR, undefined);
  const cleanup = await isolateDaemonForSmokeTest();
  try {
    process.stdout.write(`${JSON.stringify({ root: process.env.OMP_DAEMON_DIR })}\n`);
    // 父端在 Electron 与 Worker 退出后断开此管道，通知原生守护进程退出。
    for await (const _ of Bun.stdin.stream()) { /* 无控制命令或远端输入。 */ }
  } finally { await cleanup(); }
} else {
  assert.ok(cases.every(name => direct.has(name) || scripts.has(name)), '需要已登记的桌面验收场景');
  for (const name of cases) {
    const cleanup = await isolateDaemonForSmokeTest();
    let visualRoot;
    try {
      const script = name === 'm1' ? 'verify:m1' : name === 'offline' ? 'verify:desktop' : `verify:desktop:${name}`;
      const command = direct.has(name) ? ['node', `apps/desktop/e2e/${name}.mjs`] : [process.execPath, 'run', script];
      const env = { ...process.env, OMP_S15_BUN: process.execPath, OMP_BOT_E2E_DAEMON_DIR: process.env.OMP_DAEMON_DIR };
      // 视觉场景会启动 TypeScript 服务，必须等守护进程释放工作目录后再清理。
      if (name === 'visual') {
        visualRoot = await mkdtemp(join(tempBase, 'omp-visual-'));
        env.OMP_BOT_E2E_VISUAL_ROOT = visualRoot;
      }
      for (const key of Object.keys(env)) {
        if (process.platform === 'win32' && /^path$/i.test(key)) delete env[key];
      }
      env.PATH = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter);
      const child = Bun.spawn(command, { env,
        stdin: 'ignore', stdout: 'inherit', stderr: 'inherit', windowsHide: true });
      const code = await child.exited;
      console.log(`${name}：退出码 ${code}`);
      if (code) process.exitCode = code;
    } finally {
      try { await cleanup(); }
      finally {
        if (visualRoot) {
          // Windows 守护进程退出后，子语言服务与原生模块可能还需数秒释放目录句柄。
          for (let attempt = 0; ; attempt++) {
            try {
              await rm(visualRoot, { recursive: true, force: true });
              break;
            } catch (error) {
              if (process.platform !== 'win32' || !/^(?:EPERM|EBUSY|ENOTEMPTY)$/.test(error?.code) || attempt >= 15) throw error;
              await Bun.sleep(400);
            }
          }
        }
      }
    }
  }
}
