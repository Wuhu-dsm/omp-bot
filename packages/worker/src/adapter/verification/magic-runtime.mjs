/** 只在隔离根读写；回环端点仅留请求字段摘要。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockedOmpVersion } from '../../../../../scripts/verification-platform.mjs';

const bun = process.execPath;
const temp = 'D:/tmp';
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
export const sdkVersion = lockedOmpVersion;
export const provider = 'magic-loopback';
export const adjust = 'magic-adjustable';
export const plain = 'magic-no-reasoning';
export const staticModel = 'magic-fixed-surface';
export const ordinary = '隔离回归已完成';
export const allTools = ['read', 'bash', 'eval', 'wait'];
export const levels = ['low', 'medium', 'high', 'xhigh'];
export const line = name => `验收标记 ${name}`;
const norm = v => v.replaceAll('\\', '/').toLowerCase();
export const marker = name => `MAGIC-${name}`;
export const input = (name, text = '你好。') => `${marker(name)} ${text}`;
export const runtime = { worker: '', tui: '' };

export async function runIsolated(entry, name, test) {
  assert.equal(Bun.version, '1.4.5');
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) assert.equal(norm(process.env[key] ?? ''), norm(temp));
  const worker = resolve(process.argv[2] ?? join(repo, 'dist/worker/omp-bot-worker.exe'));
  const tui = resolve(process.argv[3] ?? join(process.env.LOCALAPPDATA, 'omp', 'omp.exe'));
  const root = process.env.OMP_MAGIC_ROOT;
  if (!root) {
    const scratch = await mkdtemp(`${temp}/omp-magic-`);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(systemroot|windir|comspec|pathext|systemdrive|processor_architecture|number_of_processors)$/i.test(key)));
    Object.assign(env, { PATH: `${dirname(bun)};${process.env.SystemRoot}\\System32`, TEMP: temp, TMP: temp,
      TMPDIR: temp, OMP_MAGIC_ROOT: scratch, PI_NOTIFICATIONS: 'off', TERM: 'xterm-256color' });
    try {
      for (const [key, path] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata',
        LOCALAPPDATA: 'localappdata', XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache',
        XDG_DATA_HOME: 'data', XDG_STATE_HOME: 'state', XDG_RUNTIME_DIR: 'runtime',
        PI_CODING_AGENT_DIR: 'agent', OMP_DAEMON_DIR: 'daemon' })) {
        env[key] = join(scratch, path);
        await mkdir(env[key], { recursive: true });
      }
      const child = Bun.spawn([bun, '--no-env-file', entry, worker, tui, ...process.argv.slice(4)], {
        cwd: scratch, env, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit',
      });
      process.exitCode = await child.exited;
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    }
    return;
  }
  assert.match(norm(root), /^d:\/tmp\/omp-magic-[a-z0-9]+$/);
  assert.equal(norm(process.cwd()), norm(root));
  runtime.worker = worker;
  runtime.tui = tui;
  const require = createRequire(import.meta.url);
  const sdk = require.resolve('@oh-my-pi/pi-coding-agent/package.json');
  assert.equal((await Bun.file(sdk).json()).version, sdkVersion);
  const natives = createRequire(require.resolve('@oh-my-pi/pi-natives/package.json'))
    .resolve('@oh-my-pi/pi-natives-win32-x64/package.json');
  process.env.PI_NATIVES_DIR = join(root, 'natives');
  const binary = 'pi_natives.win32-x64.node';
  const stage = join(process.env.PI_NATIVES_DIR, sdkVersion);
  await mkdir(stage, { recursive: true });
  await copyFile(join(dirname(natives), binary), join(stage, binary));
  const report = { sdk: sdkVersion, cases: [] };
  const { probeDaemon } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  const daemonProcess = Bun.spawn([worker, '__omp_worker_daemon'], {
    cwd: root, env: process.env, stdout: 'ignore', stderr: 'ignore', stdin: 'ignore',
  });
  let daemon;
  const check = async (name, run) => {
    const row = { name };
    report.cases.push(row);
    try {
      await run(facts => Object.assign(row, facts));
      row.status = 'passed';
    } catch (error) {
      row.status = 'blocked';
      // 断言消息只允许脚本自写标签；不持久化异常中的路径、输入和栈。
      row.failure = error.code === 'ERR_ASSERTION' ? (error.message.split('\n')[0].slice(0, 120) || '断言失败') : error.name;
      console.error(`${name}: ${error.name}: ${error.message.split('\n')[0].slice(0, 160)}`);
      process.exitCode = 1;
    }
  };
  try {
    daemon = await until(() => probeDaemon(), '隔离守护进程未启动');
    assert.equal(daemon.welcome.daemon.pid, daemonProcess.pid);
    await test({ root, agent: process.env.PI_CODING_AGENT_DIR, report, check });
  } finally {
    try {
      if (daemon) await daemon.request({ op: 'shutdown' }, AbortSignal.timeout(5_000));
    } finally {
      daemon?.close();
      if (!daemon) daemonProcess.kill();
      try {
        const code = await until(() => daemonProcess.exitCode ?? undefined, '隔离守护进程未退出', 5_000, value => value !== undefined);
        report.daemonExited = code === 0;
      } finally {
        if (daemonProcess.exitCode === null) daemonProcess.kill();
        await daemonProcess.exited;
      }
    }
    const out = join(repo, 'out/m2-s1.5/unit-e');
    await mkdir(out, { recursive: true });
    await Bun.write(join(out, `${name}.json`), JSON.stringify(report, null, 2) + '\n');
    console.log(`${name}: ${report.cases.filter(row => row.status === 'passed').length}/${report.cases.length}`);
  }
}

export async function until(observe, label, ms = 12_000, accept = Boolean) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const value = await observe();
    if (accept(value)) return value;
    await Bun.sleep(20);
  }
  throw new Error(label);
}

export function modelConfig(baseUrl) {
  const reasoning = { reasoning: true, thinking: { mode: 'effort', efforts: levels, defaultLevel: 'medium' } };
  const compat = { supportsReasoningEffort: true, reasoningEffortMap: Object.fromEntries(levels.map(v => [v, v])) };
  return { api: 'openai-completions', baseUrl, apiKey: 'loopback-fixture-only', models: [
    { id: adjust, api: 'openai-responses', ...reasoning, preferWebsockets: false,
      compat: { supportsConfigurationUpdate: true, supportsReasoningParams: true, statefulResponses: false } },
    { id: staticModel, ...reasoning, compat }, { id: plain, reasoning: false },
  ].map(model => ({ input: ['text'], supportsTools: true, contextWindow: 64_000, maxTokens: 2_048, ...model })) };
}

export async function setupFiles(agent, baseUrl, extra = {}) {
  const config = { skills: { enabled: false }, rules: { enabled: false }, memory: { backend: 'off' },
    notifications: { enabled: false }, async: { widgets: false }, retry: { enabled: false, modelFallback: false },
    launch: { enabled: false },
    title: { refreshAfterPrompts: 0, refreshOnReplan: false }, ...extra };
  await Promise.all([Bun.write(join(agent, 'config.yml'), JSON.stringify(config)),
    Bun.write(join(agent, 'models.yml'), JSON.stringify({ providers: { [provider]: modelConfig(baseUrl) } }))]);
}

const chunks = content => typeof content === 'string' ? [content] : (content ?? []).flatMap(v =>
  typeof v?.text === 'string' ? [v.text] : []);
export function startServer(notices) {
  const requests = [];
  const queue = [];
  const gates = new Set();
  let unexpected = 0;
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 15, async fetch(request) {
    if (request.method === 'GET') return Response.json({ data: [adjust, staticModel, plain].map(id => ({ id })) });
    const url = new URL(request.url).pathname;
    const responses = url === '/v1/responses';
    if (!responses && url !== '/v1/chat/completions') {
      unexpected++;
      return new Response(null, { status: 404 });
    }
    const body = await request.json();
    const ctx = (responses ? body.input : body.messages).map(message => ({
      role: message.type === 'function_call_output' ? 'tool' : message.role,
      text: chunks(message.content ?? message.output).join(''),
    }));
    const baseEffort = body.reasoning?.effort ?? body.reasoning_effort ?? body.chat_template_kwargs?.reasoning_effort ?? null;
    const updates = responses ? body.input.filter(item => item.type === 'configuration_update').map(item => item.reasoning.effort) : [];
    const title = String(body.instructions ?? '').includes('<title>') ||
      ctx.some(row => row.text.includes('<title-request>') || row.role === 'system' && row.text.includes('<title>'));
    const tools = (body.tools ?? []).map(tool => tool.name ?? tool.function?.name).filter(Boolean);
    const fixture = ctx.some(row => row.text.includes('MAGIC-'));
    // 试探与在线分类分开计数；已知场景的主请求会携带生产工具声明。
    const classifier = !title && (tools.includes('submit_judgment') || (!tools.length && fixture));
    const probe = !title && !classifier && !tools.length && !fixture;
    const ids = role => ctx.filter(row => row.role === role).flatMap(row => [...row.text.matchAll(/\bMAGIC-([a-z0-9-]+)\b/g)].map(m => m[1]));
    const noticeCounts = Object.fromEntries(notices.map(({ id, signature }) => [id,
      ctx.reduce((n, row) => n + row.text.split(signature).length - 1, 0)]));
    const counts = Object.fromEntries(notices.map(({ id, signature }) => [id, ctx.filter(row => row.text.includes(signature)).map(row => row.role)]));
    const data = { kind: title ? 'title' : classifier ? 'classifier' : probe ? 'probe' : 'main', model: body.model,
      api: responses ? 'openai-responses' : 'openai-completions', baseEffort, updates,
      effort: baseEffort === 'none' ? 'none' : updates.at(-1) ?? baseEffort,
      tools, noticeCounts, noticeRoles: counts,
      userMarkers: ids('user'), assistantMarkers: ids('assistant'), toolMarkers: ids('tool'),
      exactInputs: ctx.filter(row => row.role === 'user' && row.text.includes('MAGIC-')).map(row => row.text) };
    requests.push(data);
    const step = title ? { content: '<title>隔离验收</title>' }
      : classifier ? (tools.includes('submit_judgment') ? { tool: 'submit_judgment', args: { answer: 'medium' } }
        : { content: 'medium' }) : probe ? { content: 'ok' } : queue.shift();
    if (!step) { unexpected++; return Response.json({ error: { message: 'unplanned request' } }, { status: 400 }); }
    if (step.gate) await step.gate.promise;
    const id = `chatcmpl-${requests.length}`;
    const frame = (delta, finish_reason = null) => `data: ${JSON.stringify({ id, model: body.model,
      object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    const tool = body.tools?.find(tool => (tool.name ?? tool.function?.name) === step.tool);
    const schema = tool?.parameters ?? tool?.function?.parameters;
    const args = schema?.properties?.i ? { ...step.args, i: '验证隔离后台唤醒' } : step.args;
    if (responses) {
      const content = [{ type: 'output_text', text: step.content ?? ordinary, annotations: [] }];
      const item = step.tool ? { type: 'function_call', id: `fc_${requests.length}`, call_id: `call_${requests.length}`,
        name: step.tool, arguments: JSON.stringify(args), status: 'completed' }
        : { type: 'message', id: `msg_${requests.length}`, role: 'assistant', status: 'completed', content };
      const list = [
        { type: 'response.output_item.added', output_index: 0, item: step.tool ? { ...item, arguments: '' } : { ...item, content: [] } },
        step.tool ? { type: 'response.function_call_arguments.delta', output_index: 0, item_id: item.id, delta: item.arguments }
          : { type: 'response.output_text.delta', output_index: 0, item_id: item.id, content_index: 0, delta: content[0].text },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id: `resp_${requests.length}`, object: 'response', model: body.model,
          status: 'completed', output: [item], usage: { input_tokens: 42, output_tokens: 9, total_tokens: 51 } } },
      ];
      const frames = list.map((event, sequence_number) =>
        `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`);
      const headers = { 'content-type': 'text/event-stream' };
      if (!step.streamGate) return new Response(frames.join(''), { headers });
      // 真实 SSE 先发正文增量，待桌面接受插话后才结束当前流；不替页面直接投递。
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode(frames.slice(0, 2).join('')));
          await step.streamGate.promise;
          controller.enqueue(encoder.encode(frames.slice(2).join('')));
          controller.close();
        },
      }), { headers });
    }
    return new Response(frame({ role: 'assistant' }) + (step.tool
      ? frame({ tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function',
        function: { name: step.tool, arguments: JSON.stringify(args) } }] }) + frame({}, 'tool_calls')
      : frame({ content: step.content ?? ordinary }) + frame({}, 'stop')) + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } });
  } });
  return { baseUrl: `http://127.0.0.1:${server.port}/v1`, requests, queue,
    main: () => requests.filter(row => row.kind === 'main'), unexpected: () => unexpected,
    gate() { const gate = Promise.withResolvers(); gates.add(gate); return gate; },
    close() { for (const gate of gates) gate.resolve(); server.stop(true); } };
}

export function requestFacts(row) {
  assert.ok(row, '缺少预期主请求');
  const { exactInputs: _originalFixtureOnly, ...facts } = row;
  return facts;
}

export function deltaNotices(previous, row) {
  return Object.keys(row.noticeCounts).flatMap(id => Array.from({ length: Math.max(0,
    row.noticeCounts[id] - (previous?.noticeCounts[id] ?? 0)) }, () => id)).sort();
}

export function verifyRequest(row, previous, message, notices, effort) {
  assert.ok(row.exactInputs.some(text => text.includes(message)), '用户原文未逐字保留');
  assert.deepEqual(deltaNotices(previous, row), [...notices].sort());
  if (effort !== undefined) assert.equal(row.effort, effort);
  for (const roles of Object.values(row.noticeRoles)) assert.ok(roles.every(role => role === 'user'));
}
