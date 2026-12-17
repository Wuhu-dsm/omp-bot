/** 走编译 Worker 的真实诊断命令，核对冷态、关闭原因、切换、恢复和禁派。 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { fixture, isolated, evalTool, readTool } from './permissions-runtime.mjs';
import { guidance } from './choice-cases.mjs';
import { lockedOmpVersion } from '../../../../../scripts/verification-platform.mjs';

function checkPrompt(request, enabled) {
  const text = request.messages.filter(m => ['system', 'developer'].includes(m.role)).map(m => JSON.stringify(m.content)).join('\n');
  assert.equal(text.split(guidance).length - 1, Number(enabled));
  assert.ok(text.includes('保留调用方附加说明'));
}

await isolated(fileURLToPath(import.meta.url), 'capabilities', (root, worker) => fixture(root, worker,
  () => ['find', 'glob', 'ask', 'generate_image', 'todo'].map(key => `${key}:\n  enabled: ${key === 'find' ? '"off"' : 'false'}`).join('\n'),
  async ({ host, a, agent, model, start, finish }) => {
    const config = await Bun.file(join(agent, 'config.yml')).text();
    const before = model.calls.length;
    host.registerTab({ tabId: 'cold', cwd: a, deferStart: true });
    const count = host.getActiveWorkerCount();
    assert.equal((await host.getSessionCapabilities('cold')).status, 'inactive');
    assert.equal(host.getActiveWorkerCount(), count);
    await host.activateTab('cold');
    assert.equal((await host.getSessionCapabilities('cold')).status, 'uninitialized');
    await host.sleepTab('cold');
    // 持久化会话唤醒后应沿用最后一次切换的模型，而不是首发模型。
    const appendSystemPrompt = '保留调用方附加说明';
    await host.initSession('A', { ephemeral: false, provider: 'localtest', modelId: 'offline-chat', appendSystemPrompt });
    const snapshot = async (modelId, call) => {
      const prev = model.calls.length;
      const state = await host.getSessionCapabilities('A');
      assert.equal(state.status, 'ready');
      assert.equal(state.ompVersion, lockedOmpVersion);
      assert.equal(state.modelId, modelId);
      assert.equal(model.calls.length, prev);
      const disabled = new Map(state.denials.map(row => [row.name, row.reason]));
      for (const tool of ['find', 'glob', 'ask', 'generate_image', 'todo']) assert.equal(disabled.get(tool), 'user_disabled', tool);
      for (const tool of ['task', 'computer', 'archive', 'browser']) assert.equal(disabled.get(tool), 'policy_denied', tool);
      assert.equal(disabled.has('ls'), false);
      assert.equal(state.capabilities.some(item => disabled.has(item.name)), false);
      const top = state.capabilities.filter(item => item.surface === 'top_level' && item.enabled).map(item => item.name).sort();
      assert.ok(top.includes('wait'));
      if (call) {
        assert.deepEqual(call.tools.map(tool => tool.function.name).sort(), top);
        checkPrompt(call, true);
      }
      return { id: state.sessionInstanceId, modelId, top };
    };
    const initial = await snapshot('offline-chat');
    assert.equal(model.calls.length, before);
    await Bun.write(join(a, 'hello'), '目录探针');
    const reading = start('A', '读取单一文件', readTool('hello'));
    assert.match((await finish(reading, 0)).text, /目录探针/);
    await snapshot('offline-chat', model.calls[reading.initialModel]);
    const switchAt = model.calls.length;
    model.queue.push({ parts: ['切换完毕'] });
    await host.sendPrompt('A', { provider: 'localtest', modelId: 'offline-fast', message: '仅切换模型', startedAt: Date.now() });
    const next = await snapshot('offline-fast', model.calls[switchAt]);
    assert.equal(next.id, initial.id);
    const marker = crypto.randomUUID();
    for (const [name, first] of [
      ['task', { tool: 'task', args: { tasks: [{ task: `write ${marker}` }] } }],
      ['agent', evalTool(`await agent('write ${marker}', {agent:'task'})`)],
      ['workpool', evalTool(`await (await workpool('task', {name:'probe'})).push('write ${marker}')`)],
    ]) {
      const attempt = start('A', `拒绝 ${name}`, first);
      const denied = await finish(attempt, 0);
      assert.match(denied.text, name === 'task' ? /not found|unknown tool|not available|not registered/i : /cannot spawn 'task'.*allowed: none/i);
      assert.equal(model.calls.length - attempt.initialModel, 2);
      assert.equal(await Bun.file(join(a, marker)).exists(), false);
      const jobs = await host.listSessionJobs('A');
      assert.equal(jobs.running.length + jobs.recent.length, 0);
    }
    await host.sleepTab('A');
    const atSleep = model.calls.length;
    assert.equal((await host.getSessionCapabilities('A')).status, 'inactive');
    await host.activateTab('A');
    const restored = await snapshot(next.modelId);
    assert.notEqual(restored.id, next.id);
    assert.deepEqual(restored.top, next.top);
    assert.equal(model.calls.length, atSleep);
    assert.equal(await Bun.file(join(agent, 'config.yml')).text(), config);
    const atResume = model.calls.length;
    model.queue.push({ parts: ['恢复后继续'] });
    await host.sendPrompt('A', { message: '核对恢复后的系统提示' });
    assert.equal(model.calls[atResume].model, next.modelId);
    checkPrompt(model.calls[atResume], true);
    const reasons = {};
    // 每个设置用新 Worker；离线目录、真实模型声明及缺失原因必须一致。
    for (const [tab, extra, expected] of [
      ['no-shell', { bash: { enabled: false }, eval: { py: false, js: false } }, { bash: 'user_disabled', eval: 'user_disabled' }],
      ['no-editor', { edit: { mode: 'none' }, bash: { enabled: false } }, { edit: 'user_disabled', bash: 'present' }],
      ['no-runtime', { python: { interpreter: join(a, 'missing.exe') }, eval: { py: true, js: false } }, { eval: 'environment_unavailable' }],
    ]) {
      await Bun.write(join(agent, 'config.yml'), JSON.stringify({ ...Bun.YAML.parse(config), ...extra }));
      host.registerTab({ tabId: tab, cwd: a, deferStart: true });
      await host.initSession(tab, { provider: 'localtest', modelId: 'offline-chat', appendSystemPrompt });
      const prev = model.calls.length;
      const state = await host.getSessionCapabilities(tab);
      assert.equal(model.calls.length, prev);
      model.queue.push({ parts: ['已收到'] });
      assert.equal((await host.sendPrompt(tab, { message: `核对声明 ${tab}` })).completed, true);
      const wire = model.calls[prev].tools.map(tool => tool.function.name);
      checkPrompt(model.calls[prev], wire.includes('eval'));
      for (const [key, value] of Object.entries(expected)) {
        const reason = state.denials.find(item => item.name === key && item.surface === 'top_level')?.reason;
        assert.equal(reason ?? 'present', value, `${tab}/${key}`);
        assert.equal(wire.includes(key), value === 'present', `${tab}/${key} 模型声明`);
      }
      reasons[tab] = expected;
      await host.closeTab(tab);
    }
    return { initial, next, restored, reasons, forbiddenDispatches: 0, diagnosticsProviderCalls: 0 };
  }));
