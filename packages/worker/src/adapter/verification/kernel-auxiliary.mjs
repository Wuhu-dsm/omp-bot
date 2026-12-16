/** 内置收费辅助不等同于会话工具：验证批准边界、发送数据范围及独立用量归因。 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cached, fixture, isolated } from './permissions-runtime.mjs';

await isolated(fileURLToPath(import.meta.url), 'kernel-auxiliary', (root, worker) => fixture(root, worker, () => '', async api => {
  const { a, agent, host, model, start, approval, answer, finish } = api;
  const report = { cases: {}, provider: 'deterministic-loopback', passed: false };
  const key = crypto.randomUUID();
  const config = { retry: { enabled: false, modelFallback: false }, models: { offline: true },
    modelRoles: { judge: 'localtest/offline-fast', kernel: 'localtest/offline-fast' }, tools: { approval: { eval: 'prompt' } },
    python: { interpreter: process.env.OMP_S15_PYTHON }, eval: { autoProvision: false }, launch: { enabled: false },
    title: { refreshAfterPrompts: 0, refreshOnReplan: false } };
  await Bun.write(join(agent, 'config.yml'), JSON.stringify(config));
  const catalog = await Bun.file(join(agent, 'models.yml')).json();
  for (const entry of catalog.providers.localtest.models) entry.cost = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 };
  await Bun.write(join(agent, 'models.yml'), JSON.stringify(catalog));
  for (const lang of ['js', 'py']) {
    const row = report.cases[lang] = {};
    let stage = 'init';
    try {
      const compartment = `CONVERSATION_${lang}_${key}`;
      const completionInput = `COMPLETION_${lang}_${key}`;
      const completionResult = `RESULT_${lang}_${key}`;
      const judgeInput = `JUDGMENT_${lang}_${key}`;
      const code = lang === 'js' ?
        `print(await completion("${completionInput}",{model:"@kernel",system:"Synthetic side call"}).wait());
         print((await judge("${judgeInput}",{match:{type:"bool",instructions:"Does state begin with JUDGMENT?"}})).match.bool);` :
        `print(completion("${completionInput}",model="@kernel",system="Synthetic side call").wait())
print((await judge("${judgeInput}",{'match':{'type':'bool','instructions':'Does state begin with JUDGMENT?'}}))['match']['bool'])`;
      host.registerTab({ tabId: lang, cwd: a, deferStart: true });
      const state = await host.initSession(lang, { provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
      const call = { tool: 'eval', args: { language: lang, code, timeout: 12 } };
      stage = 'approval-denied';
      const denied = start(lang, compartment, call, cached);
      const rejected = await approval(denied);
      assert.equal(rejected.request.meta.toolName, 'eval');
      assert.equal(answer(rejected, 'deny'), true);
      assert.equal((await finish(denied, 1)).result.payload.denied, true);
      assert.equal(model.calls.length - denied.initialModel, 2);
      assert.ok(model.calls.slice(denied.initialModel).every(request => request.model === 'offline-chat'));
      row.deniedSideRequests = 0;
      stage = 'approval-granted';
      const turn = start(lang, `${lang} 辅助模型隔离验收`, call, cached, true);
      const request = await approval(turn);
      assert.equal(request.request.meta.toolName, 'eval');
      assert.ok(request.request.meta.target.includes(code));
      assert.equal(model.calls.length - turn.initialModel, 1);
      model.queue.push({ parts: [completionResult] }, { parts: ['yes'] }, turn.final);
      assert.equal(answer(request, 'once'), true);
      const end = await finish(turn, 1);
      row.outboundModels = model.calls.slice(turn.initialModel).map(body => body.model);
      assert.equal(end.result.isError, false);
      assert.equal(end.result.toolCallId, request.request.meta.toolCallId);
      assert.ok(end.text.includes(completionResult));
      assert.match(end.result.payload.text, /(?:^|\r?\n)1(?:\r?\n|$)/);
      const calls = model.calls.slice(turn.initialModel);
      stage = 'isolated-request-scope';
      assert.deepEqual(row.outboundModels, ['offline-chat', 'offline-fast', 'offline-fast', 'offline-chat']);
      assert.ok(JSON.stringify(calls[1].messages).includes(completionInput));
      assert.ok(JSON.stringify(calls[2].messages).includes(judgeInput));
      assert.ok(!JSON.stringify(calls[1].messages).includes(judgeInput));
      assert.ok(!JSON.stringify(calls[2].messages).includes(completionInput));
      assert.ok(calls.slice(1, 3).every(body => !JSON.stringify(body.messages).includes(compartment) && !body.tools?.length));
      row.sideScope = 'explicit-input-only';
      stage = 'ledger';
      await host.sleepTab(lang);
      const lines = (await Bun.file(state.sessionFile).text()).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
      const entries = lines.filter(entry => entry.type === 'model_usage' && ['completion', 'judge'].includes(entry.purpose));
      row.ledger = entries.map(entry => ({ purpose: entry.purpose, model: entry.model, provider: entry.provider,
        hasTokens: entry.usage.input > 0 && entry.usage.output > 0, hasCost: entry.usage.cost.total > 0 }));
      assert.deepEqual(row.ledger.map(entry => entry.purpose), ['completion', 'judge']);
      assert.ok(row.ledger.every(entry => entry.model === 'offline-fast' && entry.provider === 'localtest' && entry.hasTokens && entry.hasCost));
      row.passed = true;
    } catch (error) {
      row.failure = { stage, type: error.name, at: error.stack?.match(/kernel-auxiliary\.mjs:(\d+:\d+)/)?.[1],
        unusedFixtureResponses: model.queue.splice(0).length };
    }
  }
  report.passed = Object.values(report.cases).every(x => x.passed) && model.queue.length === 0;
  if (!report.passed) process.exitCode = 1;
  return report;
}), 'unit-f');
