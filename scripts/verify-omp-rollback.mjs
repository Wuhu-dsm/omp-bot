/** 实机验证 19.6.1 与 19.7.1 两个单文件 Worker 的版本错配拦截与成对回滚跨版本冷读。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHostControlFacade } from '@omp-bot/host-core';
import { LOCKED_OMP_VERSION } from '@omp-bot/protocol';
import { offlineProvider } from '../apps/desktop/e2e/provider.mjs';

const oldWorker = process.argv[2] ? resolve(process.argv[2]) : '';
const newWorker = process.argv[3] ? resolve(process.argv[3]) : '';
const reportFile = process.argv[4];
assert.ok(oldWorker && newWorker, '用法: bun scripts/verify-omp-rollback.mjs <oldWorkerExe> <newWorkerExe> [reportJson]');

const digest = async file => createHash('sha256').update(await Bun.file(file).bytes()).digest('hex');
const root = await mkdtemp(join(tmpdir(), 'omp-paired-rollback-'));
const cwd = join(root, 'work');
const agentDir = join(root, 'agent');
const nativesDir = join(root, 'natives');
await Promise.all([cwd, agentDir, nativesDir].map(dir => mkdir(dir, { recursive: true })));

const model = await offlineProvider(agentDir);
try {
  // 1. 现行 19.7.1 宿主启用 requireS15 时必须拒绝旧版 19.6.1 Worker，报 VERSION_MISMATCH。
  const mismatchHost = createHostControlFacade({
    workerExecutable: oldWorker, tempDir: root, agentDir, nativesDir, requireS15: true, idleSleepMs: 0,
  });
  let mismatchCode = null;
  try {
    mismatchHost.registerTab({ tabId: 'mismatch', cwd, deferStart: true });
    await mismatchHost.activateTab('mismatch').then(
      () => assert.fail('19.7.1 宿主不应放行 19.6.1 Worker'),
      error => { mismatchCode = error?.code ?? String(error); },
    );
    assert.equal(mismatchCode, 'VERSION_MISMATCH');
  } finally {
    await mismatchHost.dispose();
  }

  // 2. 用旧版 19.6.1 Worker（M1 兼容模式）写入一条真实历史会话。
  const oldReply = `old-19.6.1-${crypto.randomUUID()}`;
  const oldHost = createHostControlFacade({
    workerExecutable: oldWorker, tempDir: root, agentDir, nativesDir, requireS15: false, idleSleepMs: 0,
  });
  let oldSession;
  try {
    oldHost.registerTab({ tabId: 'old', cwd, deferStart: true });
    await oldHost.activateTab('old');
    const init = await oldHost.initSession('old', { ephemeral: false, provider: 'localtest', modelId: 'offline-chat' });
    model.queue.push({ parts: [oldReply] });
    const answer = await oldHost.sendPrompt('old', { message: '旧版本会话消息', startedAt: Date.now(), permission: 'yolo' });
    assert.ok(answer.completed);
    await oldHost.sleepTab('old');
    assert.equal(oldHost.getActiveWorkerCount(), 0);
    oldSession = { id: init.sessionId, file: init.sessionFile, sha256: await digest(init.sessionFile) };
  } finally {
    await oldHost.dispose();
  }

  // 3. 升级到新版 19.7.1 Worker：冷读旧会话（0 Worker、无改写），再产生一条带后台作业的新版会话。
  const counterFile = join(cwd, 'counter.txt');
  const scriptFile = join(cwd, 'bg.mjs');
  await Bun.write(scriptFile, `import { appendFile } from 'node:fs/promises'; await appendFile('counter.txt', '1'); await Bun.sleep(400); console.log('bg-ok');`);
  const bunPath = process.execPath.replaceAll('\\', '/');
  const newReply = `new-${LOCKED_OMP_VERSION}-${crypto.randomUUID()}`;
  const newHost = createHostControlFacade({
    workerExecutable: newWorker, tempDir: root, agentDir, nativesDir, requireS15: true, idleSleepMs: 0,
  });
  let newSession;
  try {
    newHost.registerTab({ tabId: 'new', cwd, deferStart: true });
    const coldList = await newHost.listColdSessions();
    assert.ok(coldList.some(item => item.sessionId === oldSession.id));
    const oldRows = await newHost.readColdTranscript(oldSession.file);
    assert.equal(oldRows.at(-1)?.text, oldReply);
    assert.equal(await digest(oldSession.file), oldSession.sha256);
    assert.equal(newHost.getActiveWorkerCount(), 0);

    await newHost.activateTab('new');
    const init = await newHost.initSession('new', { ephemeral: false, provider: 'localtest', modelId: 'offline-chat' });
    const caps = await newHost.getSessionCapabilities('new');
    assert.equal(caps.ompVersion, LOCKED_OMP_VERSION);
    model.queue.push(
      { tool: 'bash', args: { command: `'${bunPath}' --no-env-file bg.mjs &` } },
      { parts: [newReply] },
    );
    const answer = await newHost.sendPrompt('new', { message: '新版会话带后台作业', startedAt: Date.now(), permission: 'yolo' });
    assert.ok(answer.completed);
    const deadline = performance.now() + 8_000;
    while ((await newHost.listSessionJobs('new')).recent.length === 0 && performance.now() < deadline) {
      await Bun.sleep(60);
    }
    assert.equal((await newHost.listSessionJobs('new')).recent[0]?.status, 'completed');
    await newHost.sleepTab('new');
    assert.equal(newHost.getActiveWorkerCount(), 0);
    newSession = { id: init.sessionId, file: init.sessionFile, sha256: await digest(init.sessionFile) };
  } finally {
    await newHost.dispose();
  }

  // 4. 成对回滚回 19.6.1 Worker：冷读新旧两份会话，确认 0 Worker、历史哈希不变、后台脚本未重放。
  const rollbackHost = createHostControlFacade({
    workerExecutable: oldWorker, tempDir: root, agentDir, nativesDir, requireS15: false, idleSleepMs: 0,
  });
  try {
    const coldList = await rollbackHost.listColdSessions();
    assert.ok(coldList.some(item => item.sessionId === oldSession.id));
    assert.ok(coldList.some(item => item.sessionId === newSession.id));
    const oldRows = await rollbackHost.readColdTranscript(oldSession.file);
    const newRows = await rollbackHost.readColdTranscript(newSession.file);
    assert.equal(oldRows.at(-1)?.text, oldReply);
    assert.equal(newRows.at(-1)?.text, newReply);
    assert.equal(newRows.find(r => r.recording)?.recording?.jobs?.[0]?.status, 'completed');
    assert.equal(await digest(oldSession.file), oldSession.sha256);
    assert.equal(await digest(newSession.file), newSession.sha256);
    assert.equal(rollbackHost.getActiveWorkerCount(), 0);
  } finally {
    await rollbackHost.dispose();
  }

  assert.equal(await Bun.file(counterFile).text(), '1', '回滚与冷读绝不能重放已执行作业');
  const summary = {
    passed: true,
    checkedAt: new Date().toISOString(),
    lockedVersion: LOCKED_OMP_VERSION,
    mismatchRejectedWith: mismatchCode,
    crossVersionColdReadWorkers: 0,
    sessionsUnchanged: true,
    backgroundJobExecutions: 1,
  };
  if (reportFile) {
    const out = resolve(reportFile);
    await mkdir(join(out, '..'), { recursive: true });
    await Bun.write(out, `${JSON.stringify(summary, null, 2)}\n`);
  }
  console.log('[verify-rollback] 通过：', JSON.stringify(summary));
} finally {
  model.close();
  // Windows 实时防毒扫描可能短暂持有新解压的 166 MiB .node 句柄；重试后仍被扫描器占用时不误判业务失败。
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await rm(root, { recursive: true, force: true });
      break;
    } catch {
      await Bun.sleep(250);
    }
  }
}
