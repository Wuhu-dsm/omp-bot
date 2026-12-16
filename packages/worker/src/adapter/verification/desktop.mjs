/** 仅用于离屏验收：每个正式桌面场景独占一个 SDK 守护根，Windows 退出后才删除。 */
import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { isolateDaemonForSmokeTest } from '@oh-my-pi/pi-coding-agent/daemon/client';

const cases = process.argv.slice(2);
assert.ok(cases.length);
if (cases[0] === 's2-daemon-owner') {
  // 目录由测试宿主在 D:/tmp 中创建；守护进程只由 SDK 在其私有 runtime 下另行分配。
  const norm = value => resolve(value).toLowerCase();
  assert.equal(cases.length, 2);
  const root = await realpath(cases[1]);
  const runtime = join(root, 'runtime');
  assert.equal(norm(dirname(root)), norm('D:/tmp'));
  assert.match(basename(root), /^omp-s2-desktop-live-[\w-]{6}$/);
  assert.equal(norm(await realpath(runtime)), norm(runtime));
  assert.ok(['TEMP', 'TMP', 'TMPDIR'].every(key => process.env[key] && norm(process.env[key]) === norm(runtime)));
  assert.equal(process.env.OMP_DAEMON_DIR, undefined);
  const cleanup = await isolateDaemonForSmokeTest();
  try {
    process.stdout.write(`${JSON.stringify({ root: process.env.OMP_DAEMON_DIR })}\n`);
    // 父端在 Electron 与 Worker 退出后断开此管道，通知原生守护进程退出。
    for await (const _ of Bun.stdin.stream()) { /* 无控制命令或远端输入。 */ }
  } finally { await cleanup(); }
} else {
  for (const name of cases) {
    assert.match(name, /^(jobs-tray|jobs-live|permissions|tray|history|read|image|stream|tools|live|stress|m1)$/);
    const cleanup = await isolateDaemonForSmokeTest();
    try {
      const command = name.startsWith('jobs-') ? ['node', `apps/desktop/e2e/${name}.mjs`] :
        [process.execPath, 'run', name === 'm1' ? 'verify:m1' : `verify:desktop:${name}`];
      const child = Bun.spawn(command, { env: { ...process.env, OMP_S15_BUN: process.execPath,
        PATH: `${dirname(process.execPath)};${process.env.PATH}` },
        stdin: 'ignore', stdout: 'inherit', stderr: 'inherit', windowsHide: true });
      const code = await child.exited;
      console.log(`${name}：退出码 ${code}`);
      if (code) process.exitCode = code;
    } finally {
      await cleanup();
    }
  }
}
