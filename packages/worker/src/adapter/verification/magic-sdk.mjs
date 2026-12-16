/** 真实 SDK 各投递方式、工具依赖与思考档；所有模型输入只保留摘要。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { notices, ignored } from './magic-catalog.mjs';
import { adjust, allTools, deltaNotices, input, plain, provider, requestFacts, runIsolated, setupFiles,
  startServer, staticModel, until, verifyRequest } from './magic-runtime.mjs';

await runIsolated(fileURLToPath(import.meta.url), 'magic-sdk', async ({ root, agent, check, report }) => {
  const { Settings, SessionManager, ModelRegistry, createAgentSession, discoverAuthStorage } =
    await import('@oh-my-pi/pi-coding-agent');
  const wire = startServer(notices);
  await setupFiles(agent, wire.baseUrl);
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  let session;
  const levels = () => ({ effective: session.thinkingLevel ?? null, configured: session.configuredThinkingLevel() ?? null,
    auto: session.isAutoThinking });
  const drive = async (name, options, run) => check(name, async record => {
    const from = wire.requests.length;
    const registry = new ModelRegistry(await discoverAuthStorage(agent), join(agent, 'models.yml'));
    await registry.refresh('offline');
    const selected = registry.find(provider, options.model ?? adjust);
    if (!selected && registry.getError()) console.error(registry.getError().message);
    assert.ok(selected, '隔离模型未在注册表中解析');
    const settings = await Settings.loadIsolated({ cwd, agentDir: agent });
    const { cfgMagicKeyword, cfgMagicKeywordsEnabled } = await import('@oh-my-pi/pi-coding-agent/modes/settings');
    if (options.enabled === false) cfgMagicKeywordsEnabled.override(settings, false);
    for (const id of options.disabled ?? []) cfgMagicKeyword[id].override(settings, false);
    const created = await createAgentSession({ cwd, agentDir: agent, settings, modelRegistry: registry, model: selected,
      sessionManager: SessionManager.inMemory(cwd), hasUI: true, spawns: '', toolNames: options.tools ?? allTools,
      restrictToolNames: true, disableExtensionDiscovery: true, disableModelFallback: true,
      disableServerSideFallback: true, enableMCP: false, enableLsp: false, autoTitle: false,
      cacheWarming: 'off', backgroundLifecycle: 'externalHost', waitShellJobs: true, timedPromotion: true });
    session = created.session;
    session.setThinkingLevel(options.level ?? 'high');
    const effective = [];
    const events = [];
    const unlisten = session.subscribe(event => events.push(event.type));
    const main = () => wire.requests.slice(from).filter(row => row.kind === 'main');
    const snapshot = () => { const value = levels(); effective.push(value); return value; };
    const prompt = (message, behavior) => session.prompt(message, { runCommands: false, throwOnDrop: true,
      streamingBehavior: behavior });
    const send = async (id, text, noticeIds, effort, response) => {
      const message = input(id, text);
      const previous = main().at(-1);
      wire.queue.push(response ?? {});
      assert.equal(await prompt(message), true);
      await session.waitForIdle();
      const row = main().at(-1);
      snapshot();
      verifyRequest(row, previous, message, noticeIds, effort);
      return row;
    };
    try {
      record({ initial: levels(), enabledTools: session.getActiveToolNames(),
        globalSwitch: cfgMagicKeywordsEnabled.get(settings), switches: Object.fromEntries(
          Object.entries(cfgMagicKeyword).map(([id, config]) => [id, config.get(settings)])) });
      await run({ send, main, prompt, snapshot, record, events });
    } finally {
      const types = new Set(notices.map(({ id }) => `${id}-notice`));
      const hiddenSdkMessages = session.messages.filter(message => message.role === 'custom' && types.has(message.customType))
        .map(({ customType, attribution, display }) => ({ customType, attribution, display }));
      record({ requests: wire.requests.slice(from).map(requestFacts), hiddenSdkMessages, effective, events: Object.fromEntries(
        [...new Set(events)].filter(type => ['agent_start', 'agent_end', 'agent_pause', 'agent_resume', 'queue_update'].includes(type))
          .map(type => [type, events.filter(value => value === type).length])) });
      unlisten();
      await session.dispose();
      wire.queue.length = 0;
    }
  });
  try {
    await drive('首发、续发、边界、每种提示最多一次且助手不触发', {}, async ({ send, record }) => {
      await send('sdk-first', '😀请 ultrathink！再说 ultrathink。 jevify jevify。', ['ultrathink', 'jevify'], 'high',
        { content: 'MAGIC-assistant ultrathink chillax jevify' });
      await send('sdk-next', '请继续。', [], 'high');
      await send('sdk-boundaries', ignored.join('\n\n'), [], 'high');
      const hiddenMessages = session.messages.filter(message => message.role === 'custom' && /^(ultrathink|jevify)-notice$/.test(message.customType));
      assert.deepEqual(hiddenMessages.map(({ customType, attribution, display }) => [customType, attribution, display]), [
        ['ultrathink-notice', 'user', false], ['jevify-notice', 'user', false],
      ]);
      record({ expectation: '相同正文可多处命中；历史上下文可以保留已有提示，但不产生新提示' });
    });
    await drive('总开关关闭', { enabled: false }, async ({ send }) => {
      await send('sdk-off', 'ultrathink chillax jevify orchestrate workflowz', [], 'high');
    });
    for (const id of ['ultrathink', 'chillax', 'jevify', 'orchestrate', 'workflow']) {
      await drive(`逐词关闭 ${id}`, { disabled: [id] }, async ({ send }) => {
        await send(`sdk-disable-${id}`, 'ultrathink chillax jevify orchestrate workflowz',
          ['ultrathink', 'chillax', 'jevify'].filter(word => word !== id), id === 'chillax' ? 'high' : 'low');
      });
    }
    await drive('缺 eval 与 task 不注入', { tools: ['read', 'wait'] }, async ({ send, main }) => {
      await send('sdk-no-eval', 'jevify orchestrate workflowz', [], 'high');
      assert.ok(main().every(row => !row.tools.includes('eval') && !row.tools.includes('task')));
    });
    await drive('有 eval 无 task：只允许 jevify', {}, async ({ send, main }) => {
      await send('sdk-no-task', 'jevify orchestrate workflowz', ['jevify'], 'high');
      assert.ok(main().every(row => row.tools.includes('eval') && !row.tools.includes('task')));
      assert.equal(main().length, 1, '关键词不应启动任何子请求');
    });
    await drive('固定档只降不升，记录原生固定档后续是否恢复', {}, async ({ send, snapshot }) => {
      await send('sdk-fixed-ultra', 'ultrathink', ['ultrathink'], 'high');
      await send('sdk-fixed-chill', 'chillax', ['chillax'], 'low');
      await send('sdk-fixed-after', '恢复对话。', [], 'low');
      assert.deepEqual(snapshot(), { effective: 'low', configured: 'low', auto: false });
    });
    await drive('显式关闭思考不被 chillax 提升', { level: 'off' }, async ({ send, snapshot }) => {
      const baseline = await send('sdk-off-baseline', '普通对话。', [], undefined);
      await send('sdk-thinking-off', 'chillax', ['chillax'], baseline.effort);
      assert.equal(snapshot().configured, 'off');
    });
    await drive('不支持逐消息调档：提示仍在但不降低请求档', { model: staticModel }, async ({ send }) => {
      await send('sdk-static', 'chillax ultrathink', ['chillax', 'ultrathink'], 'high');
    });
    await drive('不推理的模型：有提示无思考参数', { model: plain }, async ({ send }) => {
      await send('sdk-plain', 'chillax ultrathink', ['chillax', 'ultrathink'], null);
    });
    await drive('原生自动档：最高档、双词最低档优先、随后重新判断', { level: 'auto' }, async ({ send, snapshot, record }) => {
      const from = wire.requests.length;
      await send('sdk-auto-ultra', 'ultrathink', ['ultrathink'], 'xhigh');
      await send('sdk-auto-both', 'ultrathink chillax', ['ultrathink', 'chillax'], 'low');
      assert.equal(wire.requests.slice(from).filter(row => row.kind === 'classifier').length, 0);
      await send('sdk-auto-after', '正常续发，不指定档位。', [], 'medium');
      const classifierRequestsAfterBoth = wire.requests.slice(from).filter(row => row.kind === 'classifier').length;
      record({ classifierRequestsAfterBoth });
      assert.ok(classifierRequestsAfterBoth > 0, '续发必须重新调用真实分类路径');
      assert.equal(snapshot().configured, 'auto');
      assert.equal(snapshot().effective, 'medium');
    });
    for (const behavior of ['steer', 'followUp']) {
      await drive(`投递 ${behavior}`, {}, async ({ main, prompt, snapshot, record }) => {
        const gate = wire.gate();
        const rootInput = input(`sdk-active-${behavior.toLowerCase()}`);
        const queued = input(`sdk-${behavior.toLowerCase()}`, 'chillax chillax jevify');
        wire.queue.push({ gate }, {});
        const active = prompt(rootInput);
        try {
          const first = await until(() => main()[0], '首个请求未到达');
          assert.equal(await prompt(queued, behavior), true);
          const queue = session.getQueuedMessages();
          record({ beforeRelease: { level: snapshot(), visibleOriginal: queue[behavior === 'steer' ? 'steering' : 'followUp'].includes(queued) } });
          assert.equal(snapshot().effective, 'high');
          gate.resolve();
          await active;
          await session.waitForIdle();
          assert.equal(main().length, 2);
          verifyRequest(main()[1], first, queued, ['chillax', 'jevify'], 'low');
          assert.equal(snapshot().effective, 'low');
        } finally { gate.resolve(); await active.catch(() => {}); }
      });
    }
    await drive('撤回未投递插话与排队：不带提示、不降档', {}, async ({ main, prompt, send, snapshot, record }) => {
      const gate = wire.gate();
      wire.queue.push({ gate });
      const active = prompt(input('sdk-withdraw-hold'));
      try {
        await until(() => main()[0], '撤回前首个请求未到达');
        const steer = input('sdk-withdraw-steer', 'chillax');
        const follow = input('sdk-withdraw-follow', 'chillax jevify');
        assert.equal(await prompt(steer, 'steer'), true);
        assert.equal(await prompt(follow, 'followUp'), true);
        const removed = session.clearQueue();
        record({ withdrawnSteer: removed.steering.length, withdrawnFollowUp: removed.followUp.length,
          beforeRelease: snapshot() });
        assert.equal(removed.steering.length, 1);
        assert.equal(removed.followUp.length, 1);
        assert.equal(snapshot().effective, 'high');
        gate.resolve();
        await active;
        await session.waitForIdle();
        assert.equal(main().length, 1);
        await send('sdk-withdraw-next', '确认未投递。', [], 'high');
        assert.ok(!main().some(row => row.exactInputs.includes(steer) || row.exactInputs.includes(follow)));
      } finally { gate.resolve(); await active.catch(() => {}); }
    });
    await drive('助手与手动继续不触发历史关键词', {}, async ({ main, send, snapshot }) => {
      await send('sdk-resume-initial', 'ultrathink', ['ultrathink'], 'high', { content: 'MAGIC-assistant-resume chillax' });
      wire.queue.push({});
      await session.resume();
      await session.waitForIdle();
      assert.equal(main().length, 2);
      assert.deepEqual(deltaNotices(main()[0], main()[1]), []);
      assert.equal(snapshot().effective, 'high');
    });
  } finally {
    report.unexpectedRequests = wire.unexpected();
    wire.close();
  }
});
