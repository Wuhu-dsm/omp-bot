/** 用同一个长作业跨过 SDK 原生 authorAfterMs；同版 SDK 开启组件作有费用正对照。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bun } from './verify-s15-jobs-fixture.mjs';
import { lockedOmpVersion } from './verification-platform.mjs';
import { bash, forceKillProcessTree, isProcessAlive, reply, tool, until } from './verify-s15-jobs-runtime.mjs';
import { notificationFixture } from './verify-s15-notify-fixture.mjs';
import { auditProvider } from './verify-s15-notify-provider.mjs';

const widgetWarmupMs = 15_000;
const settings = value => ({
  ...(value === undefined ? {} : { async: { widgets: value } }),
  modelRoles: { widget: 'localtest/offline-fast' },
  wait: { idleTimeout: 'none' },
});
const sha = text => new Bun.CryptoHasher('sha256').update(text).digest('hex');
const script = new URL('../packages/worker/src/adapter/verification/notify-widgets.mjs', import.meta.url);
const command = fixture => bash(fixture.command, { timeout: 45 });
const progress = ['tests passed: 1 / 10', 'tests passed: 2 / 10', 'tests passed: 3 / 10', 'tests passed: 4 / 10'];
const exited = pid => until('组件探针未退出', () => !isProcessAlive(pid));

function compiledCase(value) {
  return async runtime => {
    const usage = await auditProvider(runtime);
    const path = join(process.env.PI_CODING_AGENT_DIR, 'config.yml');
    const before = await Bun.file(path).text();
    assert.equal(JSON.parse(before).async?.widgets, value);
    const tab = 'widgets-compiled';
    await runtime.addTab(tab);
    const fixture = notificationFixture(runtime, 'widget-progress');
    const prompt = runtime.send(tab, '在作业详情探查期间持续输出可计量的进度。', [command(fixture)]);
    const { pid } = await runtime.observe(fixture);
    const steer = runtime.send(tab, '将前台命令转后台并等待结果。', [tool('wait'), reply()], { streamingBehavior: 'steer' });
    await until('作业未进入原生 wait', () => runtime.of(tab).some(event => event.type === 'tool_start' && event.toolName === 'wait'));
    const live = (await runtime.facade.listSessionJobs(tab)).running[0];
    assert.equal(live?.origin, 'command');
    const ref = runtime.ref(tab, live);
    await fixture.emit(progress);
    const start = performance.now();
    // 多次读真实 SDK 作业视图，避免只检查未展示组件或未达到启动阈值的场景。
    let inspections = 0;
    do {
      const state = await runtime.facade.inspectSessionJob(ref);
      assert.equal(state.item?.status, 'running');
      inspections++;
      await Bun.sleep(500);
    } while (performance.now() - start < widgetWarmupMs + 1_000);
    const during = usage();
    const heldMs = Math.round(performance.now() - start);
    const collecting = await runtime.facade.inspectSessionJob(ref);
    assert.ok(collecting.outputTail?.includes(progress[3]), 'SDK 没有收到组件可消费的真实进度');
    await fixture.emit(['tests passed: 10 / 10'], { exit: true });
    assert.equal((await prompt).completed, true);
    await steer;
    await exited(pid);
    await runtime.facade.closeTab(tab);
    const after = await Bun.file(path).text();
    const counts = usage();
    runtime.note('widget_http_usage', { input: value ?? 'unset', ref, inspections, heldMs, during, after: counts,
      settingsBeforeSha256: sha(before), settingsAfterSha256: sha(after), settingsUnchanged: before === after });
    assert.equal(after, before, '会话组件覆盖不得改写共享配置');
    assert.equal(during.jobWidget + during.jobCaption, 0);
    assert.equal(counts.jobWidget, 0);
    assert.equal(counts.jobCaption, 0);
    assert.ok(counts.other >= 3);
    assert.equal(runtime.provider.calls.length, 3);
    assert.equal(runtime.of(tab).filter(event => event.type === 'agent_end').length, 1);
  };
}

async function positiveControl(runtime) {
  const usage = await auditProvider(runtime);
  const cwd = join(runtime.root, 'native-widgets');
  await mkdir(cwd);
  const fixture = notificationFixture(runtime, 'native-widget-progress');
  runtime.provider.queue.push(command(fixture), tool('wait'), reply());
  const child = Bun.spawn([bun, '--no-env-file', fileURLToPath(script)], {
    cwd, env: { ...process.env, PI_NO_PTY: '1', PI_NO_TITLE: '1' },
    stdin: 'ignore', stdout: 'inherit', stderr: 'inherit', windowsHide: true,
  });
  try {
    const { pid } = await until('同版 SDK 未运行正对照 Bash', async () => {
      if (child.exitCode !== null) throw new Error(`SDK 正对照提前退出：${child.exitCode}`);
      return fixture.state();
    });
    assert.deepEqual(await fixture.launches(), [pid]);
    await Bun.write(join(cwd, 'steer'), '1');
    await fixture.emit(progress);
    const counts = await until('开启组件的正对照没有实际发出两种旁路 HTTP 请求', usage,
      row => row.jobWidget === 1 && row.jobCaption === 1, widgetWarmupMs + 7_000);
    assert.deepEqual(counts.sideModels, ['offline-fast']);
    await fixture.emit(['tests passed: 10 / 10'], { exit: true });
    await exited(pid);
    const code = await until('同版 SDK 正对照未退出', () => child.exitCode, value => value !== null, 6_000);
    assert.equal(code, 0);
    runtime.note('native_widget_positive_control', { input: true, sdk: lockedOmpVersion, counts: usage() });
  } finally {
    if (child.exitCode === null) {
      await forceKillProcessTree(child.pid);
      await child.exited;
    }
  }
}

export const widgetCases = [
  ['notify-widgets-unset', compiledCase(undefined), { settings: settings(undefined) }],
  ['notify-widgets-on', compiledCase(true), { settings: settings(true) }],
  ['notify-widgets-off', compiledCase(false), { settings: settings(false) }],
  ['notify-widgets-positive-control', positiveControl, { settings: settings(true) }],
];
