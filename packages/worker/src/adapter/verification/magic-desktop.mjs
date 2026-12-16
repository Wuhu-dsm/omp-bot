/** 桌面生产门面 + 编译 Worker，验证真实请求、投递及冷态投影。 */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHostControlFacade } from '@omp-bot/host-core';
import { ignored, notices } from './magic-catalog.mjs';
import { adjust, deltaNotices, input, plain, provider, requestFacts, runIsolated, runtime, setupFiles,
  startServer, staticModel, until, verifyRequest } from './magic-runtime.mjs';

await runIsolated(fileURLToPath(import.meta.url), 'magic-desktop', async ({ root, agent, check, report }) => {
  const wire = startServer(notices);
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  report.surface = '生产桌面门面与 requireS15 编译 Worker（非 Electron UI）';
  const host = createHostControlFacade({ workerExecutable: runtime.worker, requireS15: true,
    agentDir: agent, nativesDir: process.env.PI_NATIVES_DIR, tempDir: root, idleSleepMs: 0 });
  const events = [];
  const unlisten = host.subscribe(value => events.push(value));
  let serial = 0;
  const run = (name, run, { settings = {}, model = adjust } = {}) => check(name, async record => {
    const start = wire.requests.length;
    const eventStart = events.length;
    const id = `magic-${++serial}`;
    const main = () => wire.requests.slice(start).filter(row => row.kind === 'main');
    await setupFiles(agent, wire.baseUrl, settings);
    const configFile = join(agent, 'config.yml');
    const originalConfig = await readFile(configFile);
    host.registerTab({ tabId: id, cwd, deferStart: true });
    const initial = { provider, modelId: model, ephemeral: false };
    const ask = (message, opts) => host.sendPrompt(id, { message, startedAt: Date.now(), permission: 'yolo', ...opts });
    const settle = () => events.slice(eventStart).filter(event => event.event?.type === 'agent_end').length;
    const send = async (label, text, wanted, effort, opts = {}, response = {}) => {
      const message = input(label, text);
      const previous = main().at(-1);
      wire.queue.push(response);
      const result = await ask(message, opts);
      assert.equal(result.completed, true, '实际桌面轮未完成');
      const row = main().at(-1);
      verifyRequest(row, previous, message, wanted, effort);
      return { message, row };
    };
    try {
      const state = await host.initSession(id, initial);
      await run({ id, state, send, ask, main, record, settle, initial });
      assert.ok(originalConfig.equals(await readFile(configFile)), '隔离会话改写了共享配置');
    } finally {
      record({ requests: wire.requests.slice(start).map(requestFacts), settlements: settle() });
      await host.closeTab(id);
      wire.queue.length = 0;
    }
  });
  try {
    await run('首发、续发、正文负边界与冷回看；收敛到新模型', async ({ id, initial, state, send, main, record }) => {
      const { message } = await send('desktop-first', '😀请 ultrathink！再说 ultrathink。 jevify jevify。', ['ultrathink', 'jevify'],
        'high', { thinkingLevel: 'high' }, { content: 'MAGIC-desktop-assistant chillax jevify' });
      await send('desktop-follow', ignored.join('\n\n'), [], 'high');
      await send('desktop-chill', 'ultrathink chillax jevify orchestrate workflowz', ['ultrathink', 'chillax', 'jevify'], 'low');
      await send('desktop-pinned-after', '固定档下次无词。', [], 'low');
      await send('desktop-switch', '切到不推理的模型：ultrathink chillax', ['ultrathink', 'chillax'], null, { provider, modelId: plain });
      const before = wire.requests.length;
      await host.sleepTab(id);
      const cold = await host.readColdTranscript(state.sessionFile);
      const hits = await Promise.all(notices.map(({ signature }) => host.searchColdSessions(signature)));
      record({ coldVisibleOriginal: cold.some(entry => entry.role === 'user' && entry.text === message),
        coldHiddenHits: hits.reduce((n, matches) => n + matches.length, 0), coldWorkerCount: host.getActiveWorkerCount(),
        coldModelRequests: wire.requests.length - before });
      assert.equal(host.getActiveWorkerCount(), 0);
      assert.equal(wire.requests.length, before);
      assert.ok(cold.some(entry => entry.role === 'user' && entry.text === message));
      assert.ok(cold.every(entry => notices.every(({ signature }) => !entry.text.includes(signature))));
      assert.ok(hits.every(matches => matches.length === 0));
      assert.ok(main().every(row => !row.tools.includes('task')));
      await host.initSession(id, { ...initial, modelId: plain, sessionPath: state.sessionFile });
      assert.equal(wire.requests.length, before, '冷重开时不应发出模型请求');
      await send('desktop-reopen', '重开后正常续发。', [], null);
    });
    await run('自动档：单词最高，双词最低且跳过分类，下一轮重新分类', async ({ send, record }) => {
      const count = () => wire.requests.filter(row => row.kind === 'classifier').length;
      const before = count();
      await send('desktop-auto-ultra', 'ultrathink', ['ultrathink'], 'xhigh');
      await send('desktop-auto-both', 'ultrathink chillax', ['ultrathink', 'chillax'], 'low');
      assert.equal(count(), before);
      await send('desktop-auto-next', '普通续发，同时不指定思考档。', [], 'medium');
      record({ classifierAfterNext: count() - before });
      assert.equal(count() - before, 1);
    }, { settings: { defaultThinkingLevel: 'auto' } });
    await run('总开关关闭', async ({ send }) => {
      await send('desktop-disabled', 'ultrathink chillax jevify orchestrate workflowz', [], 'high', { thinkingLevel: 'high' });
    }, { settings: { magicKeywords: { enabled: false } } });
    await run('逐词开关关闭与保留词对照', async ({ send }) => {
      await send('desktop-word-disabled', 'ultrathink chillax jevify orchestrate workflowz', ['ultrathink'], 'high', { thinkingLevel: 'high' });
    }, { settings: { magicKeywords: { chillax: false, jevify: false, orchestrate: false, workflow: false } } });
    await run('依赖缺失：无 eval、无 task，独立 wait 留在清单', async ({ send }) => {
      const { row } = await send('desktop-deps', 'jevify orchestrate workflowz', [], 'high', { thinkingLevel: 'high' });
      assert.ok(!row.tools.includes('eval') && !row.tools.includes('task') && row.tools.includes('wait'));
    }, { settings: { eval: { py: false, js: false } } });
    await run('不支持逐条调档的模型', async ({ send }) => {
      await send('desktop-static', 'ultrathink chillax', ['ultrathink', 'chillax'], 'high', { thinkingLevel: 'high' });
    }, { model: staticModel });
    for (const behavior of ['steer', 'followUp']) {
      await run(`Worker 投递 ${behavior}`, async ({ ask, main, record, settle }) => {
        const gate = wire.gate();
        wire.queue.push({ gate }, {});
        const active = ask(input(`desktop-hold-${behavior.toLowerCase()}`), { thinkingLevel: 'high' });
        const message = input(`desktop-${behavior.toLowerCase()}`, 'chillax chillax jevify');
        let queued;
        try {
          const first = await until(() => main()[0], '未收到被保持的首个请求');
          queued = await ask(message, { streamingBehavior: behavior });
          assert.equal(main().length, 1, '未释放的首个请求期间不能提前发出第二个请求');
          gate.resolve();
          assert.equal((await active).completed, true);
          const next = await until(() => main()[1], '后续请求未到达');
          verifyRequest(next, first, message, ['chillax', 'jevify'], 'low');
          record({ queuedAccepted: queued.completed === false, settlements: settle() });
        } finally { gate.resolve(); await active.catch(() => {}); }
      });
    }
    await run('后台结果续跑不重复注入、不降档', async ({ ask, id, main, settle, record }) => {
      const bun = process.execPath.replaceAll('\\', '/');
      const command = `'${bun}' --no-env-file -e 'while (!(await Bun.file("release").exists())) await Bun.sleep(25); console.log("MAGIC-background-output ultrathink chillax jevify");' &`;
      wire.queue.push({ tool: 'bash', args: { command, timeout: 20 } }, { content: '先等待后台完成。' }, {});
      const active = ask(input('desktop-bg-root', 'ultrathink'), { thinkingLevel: 'high' });
      try {
        await until(() => main()[1], '后台作业后未发出第二个请求');
        await until(async () => !(await host.getSessionState(id)).isStreaming && settle() === 0, '后台作业未保持暂停');
        await Bun.write(join(cwd, 'release'), 'yes');
        assert.equal((await active).completed, true);
        assert.equal(main().length, 3);
        const last = main().at(-1);
        assert.ok([...last.userMarkers, ...last.toolMarkers].includes('background-output'), '后台真实输出未送达模型');
        assert.deepEqual(deltaNotices(main()[0], last), []);
        assert.equal(last.effort, 'high');
        assert.equal(settle(), 1);
        record({ paused: true, resumed: true, settlements: 1, backgroundOutputReachedModel: true });
      } finally { await Bun.write(join(cwd, 'release'), 'yes'); await active.catch(() => {}); }
    });
  } finally {
    unlisten();
    await host.dispose();
    report.unexpectedRequests = wire.unexpected();
    wire.close();
  }
});
