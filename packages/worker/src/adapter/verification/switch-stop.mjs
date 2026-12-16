/** 在模型切换的第一个原生 await 上停止；不靠 IPC 调度或短延时猜中竞态窗口。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { makeFixture } from '../../../../../scripts/verify-s15-jobs-fixture.mjs';
import { offlineProvider } from '../../../../../apps/desktop/e2e/provider.mjs';
import { bashTool, isolated } from './permissions-runtime.mjs';

await isolated(import.meta.path, 'model-switch-stop', async root => {
  const { OmpSdkAdapter } = await import('../sdk-adapter.ts');
  const cwd = join(root, 'workspace');
  const agentDir = join(root, 'agent');
  await mkdir(cwd);
  const probe = await makeFixture(root, 'previous');
  const model = await offlineProvider(agentDir);
  const events = [];
  const adapter = new OmpSdkAdapter({ cwd, agentDir, requireS15: true, onEvent: e => events.push(e),
    onUiRequest: async () => ({ cancelled: true }) });
  try {
    await adapter.initSession({ provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
    model.queue.push(bashTool(`${probe.command} &`), { parts: ['已启动'] });
    assert.ok(await adapter.prompt({ message: '启动仅观察作业', startedAt: Date.now() }));
    const [running] = adapter.listJobs().running;
    assert.ok(running && !running.holdsRun);
    const deadline = Date.now() + 8000;
    while (!(await probe.state()) && Date.now() < deadline) await Bun.sleep(30);
    const { pid } = await probe.state();
    const switching = adapter.prompt({ provider: 'localtest', modelId: 'offline-fast', message: '不会发送', startedAt: Date.now() });
    assert.equal(await adapter.abort(), true);
    assert.equal(await switching, false);
    assert.equal((await adapter.inspectJob({ ref: running.ref })).item.status, 'running');
    process.kill(pid, 0);
    await probe.signal('release');
    const end = Date.now() + 8000;
    while (adapter.listJobs().running.length && Date.now() < end) await Bun.sleep(30);
    const final = await adapter.inspectJob({ ref: running.ref });
    assert.equal(final.item.status, 'completed');
    assert.equal(final.exitCode, 0);
    assert.deepEqual(await probe.launches(), [pid]);
    assert.equal(model.calls.length, 2);
    assert.equal(events.filter(e => e.type === 'agent_end').length, 1);
    return { compiled: false, adapter: true, originalSurvived: true, once: true, newModelRequests: 0 };
  } finally {
    await adapter.dispose();
    model.close();
  }
}, 'unit-d');
