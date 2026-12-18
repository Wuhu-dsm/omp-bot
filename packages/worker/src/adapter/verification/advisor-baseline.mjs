/** 通过桌面会话入口测量 OMP 原生顾问；模型经回环 HTTP 真正路由，只输出计数与状态。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopEnvironment } from '../../../../../apps/desktop/e2e/desktop.mjs';

const [root] = process.argv.slice(2);
if (root) await verify(root);
else {
  const scratch = await mkdtemp(join(tmpdir(), 'omp-advisor-baseline-'));
  try {
    const env = await desktopEnvironment(scratch);
    env.OMP_DAEMON_DIR = join(scratch, 'daemon');
    const child = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, scratch], {
      cwd: scratch, env, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit',
    });
    process.exitCode = await child.exited;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function verify(root) {
  const { Settings, VERSION } = await import('@oh-my-pi/pi-coding-agent');
  const { openDesktopSession } = await import('../session-bootstrap.ts');
  const { SessionRuntime } = await import('../session-runtime.ts');
  const { isolateDaemonForSmokeTest } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  const closeDaemon = await isolateDaemonForSmokeTest();
  assert.equal(VERSION, '19.7.1');
  const mainModel = 'fixture-main';
  const roleModel = 'fixture-advisor-role';
  const explicitModel = 'fixture-advisor-explicit';
  const advice = '请补充空输入时的返回值说明。';
  const calls = new Map();
  let activeScenario;
  let releaseReview;
  const makeServer = (lane) => Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
    const { model, tools, messages } = await request.json();
    if (lane === 'main' && (!tools?.length || JSON.stringify(messages.at(-1).content).includes('<title-request>'))) {
      return sse(model, { content: '<title/>' }, 'stop');
    }
    calls.set(model, (calls.get(model) ?? 0) + 1);
    if (lane === 'main') {
      assert.equal(model, mainModel);
      return sse(model, { content: '实现约定：输入列表中的数字，输出求和结果。' }, 'stop');
    }
    assert.ok(model === roleModel || model === explicitModel);
    assert.ok(tools.some(tool => tool.function.name === 'advise'), '顾问应调用原生意见工具');
    if (releaseReview) await releaseReview.promise;
    return sse(model, { tool_calls: [{ index: 0, id: 'call_advice', type: 'function', function: {
      name: 'advise', arguments: JSON.stringify({ note: advice, severity: activeScenario.severity ?? 'nit' }),
    } }] }, 'tool_calls');
  } });
  const main = makeServer('main');
  const advisor = makeServer('advisor');
  const provider = (server, ids) => ({ baseUrl: `${server.url.origin}/v1`, api: 'openai-completions',
    apiKey: 'fixture-only', models: ids.map(id => ({ id, contextWindow: 32000, maxTokens: 4096, reasoning: false })) });
  const scenarios = [
    { name: '总开关关闭', enabled: false, status: null },
    { name: '默认顾问', enabled: true, status: 'running', model: roleModel },
    { name: '显式顾问', enabled: true, status: 'running', model: explicitModel, entry: { model: `fixture-advisor/${explicitModel}` } },
    { name: '名册全部停用', enabled: true, status: 'paused', entry: { enabled: false } },
    { name: '无法解析模型', enabled: true, status: 'no_model', entry: { model: 'fixture-advisor/absent' } },
    { name: '普通模式迟到的关注意见续跑', enabled: true, status: 'running', model: roleModel, severity: 'concern', continuation: true },
    { name: '计划模式迟到的关注意见只保留', enabled: true, status: 'running', model: roleModel, severity: 'concern', plan: true },
  ];
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  const roster = join(agentDir, 'WATCHDOG.yml');
  await Bun.write(join(agentDir, 'models.yml'), JSON.stringify({ providers: {
    'fixture-primary': provider(main, [mainModel]), 'fixture-advisor': provider(advisor, [roleModel, explicitModel]),
  } }));
  try {
    for (const [index, scenario] of scenarios.entries()) {
      const cwd = join(root, `workspace-${index}`);
      await mkdir(cwd);
      await Bun.write(join(agentDir, 'config.yml'), JSON.stringify({ retry: { enabled: false },
        advisor: { enabled: scenario.enabled }, modelRoles: { advisor: `fixture-advisor/${roleModel}` } }));
      if (scenario.entry) await Bun.write(roster, JSON.stringify({ advisors: [{ name: '回归顾问', ...scenario.entry }] }));
      else await rm(roster, { force: true });
      await (await Settings.init({ cwd, agentDir })).reloadFromDisk();
      calls.clear();
      activeScenario = scenario;
      releaseReview = scenario.severity ? Promise.withResolvers() : undefined;
      const { session, sessionManager } = await openDesktopSession({ cwd, agentDir, requireS2: true }, {
        provider: 'fixture-primary', modelId: mainModel, localOnly: true,
      });
      const runtime = new SessionRuntime(session, () => {});
      const delivered = [];
      const primarySettled = Promise.withResolvers();
      const continuationSettled = Promise.withResolvers();
      let starts = 0;
      const persisted = [];
      const executing = new Set();
      const unsubscribe = session.subscribe(event => {
        if (event.type === 'agent_start' && event.advisorContinuation) starts++;
        if (event.type === 'agent_end') (starts ? continuationSettled : primarySettled).resolve();
        if (event.type === 'advisor_review_changed') {
          for (const row of session.getAdvisorStatusOverview().advisors) if (row.reviewing) executing.add(row.model);
        }
        if (event.type === 'advisor_message_persisted') {
          assert.equal(sessionManager.getEntry(event.entryId)?.type, 'custom_message');
          persisted.push(event.entryId);
        }
        if (event.type === 'message_end' && event.message.role === 'custom' && event.message.customType === 'advisor') {
          delivered.push(event.message.details);
        }
      });
      try {
        await session.prompt('说明一个接受数字列表并返回求和的接口。', { runCommands: false, throwOnDrop: true });
        await primarySettled.promise;
        if (releaseReview) {
          assert.equal(calls.get(mainModel), 1, '必须在用户主轮之后才释放顾问回复');
          if (scenario.plan) {
            session.setPlanModeState({ enabled: true, workflow: 'parallel', planFilePath: join(cwd, 'plan.md') });
          }
          releaseReview.resolve();
        }
        assert.equal(await session.waitForAdvisorCatchup(5000), true);
        if (scenario.continuation) {
          const missed = Promise.withResolvers();
          const timer = setTimeout(() => missed.reject(new Error('没有看到原生顾问续跑结束')), 3000);
          try { await Promise.race([continuationSettled.promise, missed.promise]); }
          finally { clearTimeout(timer); }
        }
        const overview = session.getAdvisorStatusOverview();
        const stored = sessionManager.getBranch().filter(entry => entry.type === 'custom_message' && entry.customType === 'advisor');
        assert.equal(overview.configured, scenario.enabled);
        assert.deepEqual(overview.advisors.map(row => row.status), scenario.status ? [scenario.status] : []);
        const primaryRequests = scenario.continuation ? 2 : 1;
        assert.equal(calls.get(mainModel), primaryRequests);
        assert.equal(starts, Number(Boolean(scenario.continuation)));
        assert.equal(await session.sendCustomMessage({
          customType: 'fixture-background', content: '普通背景通知', display: false,
        }, { triggerTurn: true }), false, '普通背景通知仍然延后');
        assert.equal(calls.get(mainModel), primaryRequests);
        const advisorCalls = [...calls].filter(([model]) => model !== mainModel);
        assert.deepEqual(advisorCalls, scenario.model ? [[scenario.model, 1]] : []);
        assert.equal(delivered.length, Number(Boolean(scenario.model)));
        assert.equal(stored.length, delivered.length);
        assert.deepEqual(persisted, stored.map(entry => entry.id));
        assert.deepEqual([...executing], scenario.model ? [`fixture-advisor/${scenario.model}`] : []);
        assert.ok(overview.advisors.every(row => !row.reviewing && row.backlog === 0));
        if (scenario.model) {
          assert.equal(stored[0].display, true);
          assert.equal(stored[0].details.notes[0].note, advice);
          assert.deepEqual(stored[0].details, delivered[0]);
        }
        console.log(JSON.stringify({ case: scenario.name, configured: overview.configured,
          status: scenario.status, primaryRequests, advisorRequests: advisorCalls.length, nativeCards: stored.length }));
      } finally {
        releaseReview?.resolve();
        unsubscribe();
        try { await runtime.close(); }
        finally { await session.dispose(); }
      }
    }
  } finally {
    await Promise.all([main.stop(true), advisor.stop(true)]);
    await closeDaemon();
  }
}

function sse(model, delta, stop) {
  const frame = (data, finish_reason) => `data: ${JSON.stringify({ id: 'fixture', model, object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: data, finish_reason }] })}\n\n`;
  return new Response(frame({ role: 'assistant' }, null) + frame(delta, null) + frame({}, stop) + 'data: [DONE]\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } });
}
