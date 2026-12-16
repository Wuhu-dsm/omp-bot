/** 固定二进制、配置和模型，交叉比较成对策略；用物理计数器证明回滚不重放。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createHostControlFacade } from '@omp-bot/host-core';
import { offlineProvider } from '../../../../../apps/desktop/e2e/provider.mjs';
import { bashTool, isolated } from './permissions-runtime.mjs';

const digest = async file => createHash('sha256').update(await Bun.file(file).bytes()).digest('hex');
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
await isolated(import.meta.path, 'rollback', async (root, worker) => {
  const cwd = join(root, 'work');
  await mkdir(cwd);
  const agentDir = join(root, 'agent');
  const tabId = 'test';
  const model = await offlineProvider(agentDir);
  const files = new Map();
  const samples = { m1: [], s15: [] };
  const legacyResult = crypto.randomUUID();
  const counter = Bun.file(join(cwd, 'executions.txt'));
  const executable = process.execPath.replaceAll('\\', '/');
  const bash = bashTool(`'${executable}' --no-env-file job.mjs &`);
  await Bun.write(join(cwd, 'job.mjs'), `import {appendFile} from 'node:fs/promises'; await appendFile('executions.txt', 'x'); await Bun.sleep(750); console.log('done');`);
  let reads = 0;
  async function sample(requireS15) {
    const host = createHostControlFacade({ workerExecutable: worker, tempDir: root, agentDir, requireS15,
      nativesDir: process.env.PI_NATIVES_DIR, idleSleepMs: 0 });
    try {
      const count = model.calls.length;
      const profile = requireS15 ? 's15' : 'm1';
      host.registerTab({ tabId, cwd, deferStart: true });
      const start = performance.now();
      const sessions = await host.listColdSessions();
      for (const [name, record] of files) {
        assert.ok(sessions.some(entry => entry.sessionId === record.sessionId));
        const rows = await host.readColdTranscript(record.sessionFile);
        assert.equal(rows.filter(r => r.recording).length, 1);
        if (name === 's15') {
          const facts = rows.find(r => r.recording).recording.jobs;
          assert.equal(facts.length, 1);
          assert.equal(facts[0].status, 'completed');
        } else assert.equal(rows.at(-1).text, legacyResult);
        assert.equal(await digest(record.sessionFile), record.hash);
        reads++;
      }
      const cold = performance.now();
      assert.equal(host.getActiveWorkerCount(), 0);
      await host.activateTab(tabId);
      const up = performance.now();
      const initial = await host.initSession(tabId, { ephemeral: false, provider: 'localtest', modelId: 'offline-chat' });
      const ready = performance.now();
      samples[profile].push({ coldListReadMs: Math.round(cold - start), activationMs: Math.round(up - cold), initMs: Math.round(ready - up) });
      if (!requireS15) await assert.rejects(host.getSessionCapabilities(tabId), { code: 'VERSION_MISMATCH' });
      else assert.ok((await host.getSessionCapabilities(tabId)).capabilities.some(item => item.name === 'wait'));
      assert.equal(model.calls.length, count);
      if (files.has(profile)) return;
      if (requireS15) model.queue.push(bash);
      model.queue.push({ parts: [requireS15 ? '作业已发出' : legacyResult] });
      const answer = await host.sendPrompt(tabId, { message: `实际验证 ${profile}`, startedAt: Date.now(), permission: 'yolo' });
      assert.ok(answer.completed);
      const tools = model.calls[count].tools.map(t => t.function.name);
      assert.equal(tools.includes('wait'), requireS15);
      assert.equal(tools.includes('task'), false);
      if (requireS15) {
        const end = performance.now() + 8000;
        while ((await host.listSessionJobs(tabId)).recent.length === 0 && performance.now() < end) await Bun.sleep(60);
        assert.equal((await host.listSessionJobs(tabId)).recent[0]?.status, 'completed');
      }
      await host.sleepTab(tabId);
      assert.equal(host.getActiveWorkerCount(), 0);
      files.set(profile, { sessionId: initial.sessionId, sessionFile: initial.sessionFile, hash: await digest(initial.sessionFile) });
    } finally { await host.dispose(); }
  }
  try {
    // 冷读旧记录、升级产生新记录、降级后反复交叉冷读。
    for (const mode of [false, true, false, true, true, false]) await sample(mode);
    assert.equal(await counter.text(), 'x');
    assert.equal(model.calls.length, 3);
    const summary = {};
    for (const [name, timings] of Object.entries(samples)) summary[name] = Object.fromEntries(Object.keys(timings[0]).map(key =>
      [key, median(timings.map(timing => timing[key]))]));
    return { samples, medianMs: summary, reads, coldWorkers: 0, launches: 1, providerRequests: 3, unchanged: true };
  } finally { model.close(); }
}, 'unit-g');
