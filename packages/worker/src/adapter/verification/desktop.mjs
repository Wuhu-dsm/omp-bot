/** 仅用于离屏验收：每个正式桌面场景独占一个 SDK 守护根，Windows 退出后才删除。 */
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { isolateDaemonForSmokeTest } from '@oh-my-pi/pi-coding-agent/daemon/client';

const cases = process.argv.slice(2);
assert.ok(cases.length);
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
