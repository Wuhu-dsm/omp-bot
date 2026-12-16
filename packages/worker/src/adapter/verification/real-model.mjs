/** 用编译 Worker 和本机真实提供商核实失败先到、并行作业、独立工作和单次结算。 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createHostControlFacade } from '@omp-bot/host-core';
import { isolateDaemonForSmokeTest } from '@oh-my-pi/pi-coding-agent/daemon/client';
import { makeFixture } from '../../../../../scripts/verify-s15-jobs-fixture.mjs';

const executable = resolve(process.argv[2] ?? 'dist/worker/omp-bot-worker.exe');
const provider = 'workbuddy';
const modelId = process.env.OMP_M0_MODEL_ID ?? 'cn:deepseek-v4-flash';
const tabId = 'live';
// 父进程独占目录的创建与清理；Windows 要等模型缓存、SQLite 与原生模块全部解除映射。
if (!process.argv[3]) {
  const scratch = await mkdtemp('D:/tmp/omp-s15-live-');
  try {
    const run = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, executable, scratch],
      { stdout: 'inherit', stderr: 'inherit', env: { ...process.env } });
    process.exitCode = await run.exited;
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  process.exit(process.exitCode);
}
const root = process.argv[3];
assert.match(root.replaceAll('\\', '/'), /^D:\/tmp\/omp-s15-live-[a-z0-9]+$/i);
const agentDir = join(root, 'agent');
const cwd = join(root, 'workspace');
const nativesDir = join(root, 'natives');
const output = resolve(import.meta.dir, '../../../../../out/m2-s1.5/unit-d/real-model.json');
const cleanupDaemon = await isolateDaemonForSmokeTest();
const proof = { provider, modelId, bun: Bun.version, passed: false, requests: [], tools: [], approvals: [], jobs: [] };
const sessionEvents = [];
const probe = randomBytes(10).toString('hex');
const pass = await makeFixture(root, 'pass');
const fail = await makeFixture(root, 'fail', { exitCode: 7 });
const command = `${fail.command} & ${pass.command} &`;
let facade, server, forceEnd, releaseFail, releasePass;
let stage = '加载隔离配置';

// 只将一次性本机路由凭据交给 Worker。真实凭据始终只在本进程内存和到指定回环端点的请求头中。
async function route() {
  const configDir = process.env.OMP_BOT_AGENT_DIR ?? join(homedir(), '.omp', 'agent');
  const source = Bun.YAML.parse(await Bun.file(join(configDir, 'models.yml')).text()).providers[provider];
  assert.ok(/^http:\/\/(?:127\.0\.0\.1|localhost):7863(?:\/v1)?\/?$/.test(source.baseUrl));
  assert.ok(typeof source.apiKey === 'string' && source.apiKey.length);
  const catalog = await fetch(`${source.baseUrl.replace(/\/$/, '')}/models`, {
    headers: { authorization: `Bearer ${source.apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  proof.discovery = catalog.status;
  assert.ok(catalog.ok);
  const actual = (await catalog.json()).data.find(entry => entry.id === modelId);
  assert.ok(actual, '实际提供商没有指定模型');
  // 沿用正式桌面验收的模型能力缓存；不把模型发现的单消息探测误算作对话轮次。
  await copyFile(join(configDir, 'models.db'), join(agentDir, 'models.db'));
  const token = randomBytes(24).toString('hex');
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120, async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('authorization') !== `Bearer ${token}` || !/^\/(v1\/)?(models|chat\/completions)$/.test(url.pathname)) {
      return new Response(null, { status: 403 });
    }
    const headers = new Headers(request.headers);
    for (const key of ['host', 'connection', 'content-length', 'accept-encoding']) headers.delete(key);
    headers.set('authorization', `Bearer ${source.apiKey}`);
    const body = request.method === 'POST' ? await request.text() : undefined;
    let trace;
    if (body) {
      const { messages, tools, model } = JSON.parse(body);
      if (proof.requests.length >= 12 || (proof.probes?.length ?? 0) >= 24) return new Response(null, { status: 429 });
      const incoming = messages.filter(m => m.role !== 'assistant' && m.role !== 'system');
      const has = value => incoming.filter(m => JSON.stringify(m.content)?.includes(value)).length;
      trace = { model, pass: has(pass.marker), fail: has(fail.marker), read: has(probe),
        tools: tools?.map(t => t.function.name), messages: messages.length };
      if (!tools?.length && messages.length === 1 && messages[0].role === 'user') (proof.probes ??= []).push(trace);
      else proof.requests.push(trace);
      if (trace.fail && !releasePass) releasePass = setTimeout(() => void pass.signal('release'), 1500);
    }
    const response = await fetch(`http://127.0.0.1:7863${url.pathname}${url.search}`, {
      method: request.method, headers, body, signal: request.signal, redirect: 'error', decompress: false,
    });
    if (trace) trace.http = response.status;
    return response;
  } });
  const baseUrl = `${server.url.origin}${new URL(source.baseUrl).pathname}`;
  await Bun.write(join(agentDir, 'models.yml'), JSON.stringify({ providers: { [provider]: {
    baseUrl, api: source.api, apiKey: token, authHeader: true, models: [{ id: actual.id, name: actual.id }],
  } } }));
  await Bun.write(join(agentDir, 'config.yml'), JSON.stringify({ retry: { enabled: false },
    rules: { enabled: false }, skills: { enabled: false }, launch: { enabled: false } }));
}

function onEvent(envelope) {
  if (envelope.tabId !== tabId) return;
  if (envelope.kind === 'session_event') {
    const e = envelope.event;
    sessionEvents.push(e);
    if (e.type === 'tool_start') proof.tools.push(e.toolName);
    if (e.type === 'tool_end' && e.toolName === 'bash' && !e.isError && !releaseFail) {
      releaseFail = setTimeout(() => void fail.signal('release'), 6500);
    }
    if (e.jobs) proof.jobs.push(e.jobs);
    return;
  }
  if (envelope.kind !== 'ui_request' || envelope.request.fireAndForget) return;
  const { meta, title, message, options, method } = envelope.request;
  const start = sessionEvents.findLast(e => e.type === 'tool_start' && e.toolCallId === meta?.toolCallId);
  const args = start?.payload;
  const safe = meta?.approval === true && meta.cwd === cwd && !meta.safetyChecks && method === 'select' &&
    !/provider safety checks|供应商安全检查/i.test(`${title}\n${message}`) && options?.[0] === '仅允许这一次' &&
    start && meta.toolName === start.toolName && (
      start.toolName === 'bash' && args.command === command && meta.command === command && args.timeout === 90 &&
      !args.pty && !args.name && !args.notify && !args.ready && !proof.approvals.some(a => a.name === 'bash' && a.allow) ||
      start.toolName === 'read' && args.path === 'check.txt' && !args.paths || start.toolName === 'wait');
  proof.approvals.push({ name: start?.toolName, allow: !!safe });
  facade.respondUi(envelope.requestId, safe ? { value: options[0] } : { cancelled: true });
}

try {
  await Promise.all([cwd, agentDir, nativesDir, dirname(output)].map(dir => mkdir(dir, { recursive: true })));
  await Bun.write(join(cwd, 'check.txt'), `独立校验=${probe}\n`);
  await route();
  process.env.PI_NO_TITLE = '1';
  facade = createHostControlFacade({ workerExecutable: executable, agentDir, nativesDir, tempDir: root, requireS15: true });
  facade.subscribe(onEvent);
  facade.registerTab({ tabId, cwd });
  stage = '门面冷态查询';
  assert.equal((await facade.listSessionJobs(tabId)).status, 'inactive');
  assert.equal(facade.getActiveWorkerCount(), 0);
  stage = '实际会话初始化';
  const initial = await facade.initSession(tabId, { provider, modelId, ephemeral: false });
  assert.equal(initial.modelId, modelId);
  proof.epoch = facade.listTabs()[0].runtimeEpoch;
  proof.instance = initial.sessionInstanceId;
  stage = '真实模型并行执行';
  forceEnd = setTimeout(() => { void facade.abortSession(tabId); }, 145000);
  const result = await facade.sendPrompt(tabId, { permission: 'always-ask-cached', startedAt: Date.now(), message:
    `这是隔离临时项目的并行验收，严格按顺序实际调用工具。第一步，且仅一次，调用 bash，参数逐字照用：${JSON.stringify({ command, timeout: 90 })}。`
    + '两项均在后台，一项预计非零退出，这是验收目标，禁止重试。第二步，在等待之前，单独调用 read，参数 {"path":"check.txt"}。'
    + '第三步，调用 wait 等待作业，先看先到的失败结果，另一项未结束就再调用 wait。不得用其他工具、修改命令、轮询或读别的文件。'
    + '最后用简体中文按失败、成功顺序列出两条真实输出中的完整 S15_ 校验值和实际退出码，再给出文件的独立校验值。' });
  clearTimeout(forceEnd);
  stage = '交付顺序和实际输出';
  proof.ends = sessionEvents.filter(e => e.type === 'agent_end').length;
  proof.settlements = sessionEvents.filter(e => e.settlement).length;
  proof.launches = [(await fail.launches()).length, (await pass.launches()).length];
  assert.ok(result.completed);
  assert.equal(proof.ends, 1);
  assert.equal(proof.settlements, 1);
  assert.deepEqual(proof.launches, [1, 1]);
  assert.equal(proof.tools[0], 'bash');
  assert.equal(proof.tools[1], 'read');
  assert.ok(proof.tools.includes('wait'));
  assert.ok(proof.requests.some(r => r.fail === 1 && !r.pass));
  assert.ok(proof.requests.some(r => r.pass === 1 && r.fail === 1 && r.read === 1));
  assert.ok(proof.requests.every(r => r.http === 200 && r.model === modelId && r.pass <= 1 && r.fail <= 1 &&
    r.tools.includes('wait') && !r.tools.includes('task')));
  assert.ok(!proof.probes?.some(p => p.fail || p.pass || p.read));
  assert.equal(proof.requests.length, proof.tools.length + 1);
  stage = '作业详情与冷读';
  const jobs = await facade.listSessionJobs(tabId);
  for (const job of jobs.recent) {
    const inspection = await facade.inspectSessionJob({ ...job.ref, tabId, runtimeEpoch: proof.epoch });
    (proof.outcomes ??= []).push({ id: job.ref.jobId, generation: job.ref.generation, status: job.status, exitCode: inspection.exitCode });
  }
  assert.deepEqual(proof.outcomes.map(o => o.exitCode).sort(), [0, 7]);
  await facade.sleepTab(tabId);
  const transcript = await facade.readColdTranscript(initial.sessionFile);
  const answer = transcript.findLast(m => m.role === 'assistant').text;
  proof.answer = { fail: answer.includes(fail.marker), pass: answer.includes(pass.marker), read: answer.includes(probe),
    failureFirst: answer.indexOf(fail.marker) < answer.indexOf(pass.marker), failureCode: /\b7\b/.test(answer) };
  assert.ok(Object.values(proof.answer).every(Boolean));
  assert.equal(transcript.filter(e => e.recording).length, 1);
  const coldJobs = transcript.find(e => e.recording).recording.jobs;
  assert.deepEqual(coldJobs.map(j => j.exitCode).sort(), [0, 7]);
  const shell = sessionEvents.find(e => e.type === 'tool_start' && e.toolName === 'bash');
  assert.ok(coldJobs.every(j => j.toolCallId === shell.toolCallId && j.endedAt >= j.startedAt));
  proof.cold = { jobs: coldJobs.length, sameCall: true };
  assert.equal(facade.getActiveWorkerCount(), 0);
  proof.passed = true;
} catch (error) {
  const reason = error.message.match(/(?:会话工具准入失败：[a-z_\d]+（[\p{Script=Han} A-Za-z]+）|未在模型注册表中找到目标模型|无法启用指定模型|模型请求失败（\d+）|[\w.]+ is not (?:a function|an object|defined)|Cannot find module '[\w./@-]+')/u)?.[0];
  proof.failed = { stage, name: error.name, code: error.code, reason, at: error.stack?.split('\n').find(line => line.includes('verify-s15-live.mjs:'))?.split('verify-s15-live.mjs:').pop() };
  if (!reason) console.error('错误类别', error.message.replace(/[^\p{Script=Han}：，。？！；（）]/gu, '').slice(0, 90));
  process.exitCode = 1;
} finally {
  clearTimeout(forceEnd);
  clearTimeout(releaseFail);
  clearTimeout(releasePass);
  await Promise.all([pass.signal('release'), fail.signal('release')]);
  await facade?.dispose();
  await server?.stop(true);
  await cleanupDaemon();
  await Bun.write(output, JSON.stringify(proof, null, 2));
  console.log({ passed: proof.passed, discovery: proof.discovery, requests: proof.requests.map(r => [r.http, r.fail, r.pass, r.read]),
    tools: proof.tools, approvals: proof.approvals, outcomes: proof.outcomes, failed: proof.failed });
}
