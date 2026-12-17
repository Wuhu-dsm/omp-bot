/** 生产门面与锁定版官方 TUI 只接收脚本预置回执；真实模型响应不会进入任一宿主。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { captureText, cases, externalFile } from './choice-cases.mjs';
import { lockedOmpVersion } from '../../../../../scripts/verification-platform.mjs';

export const version = lockedOmpVersion;
export const provider = 'choice-loopback';
export const models = ['cn:deepseek-v4.1-flash', 'cn:deepseek-v4-pro'];
export const modes = ['desktop', 'guided', 'native', 'desktop-disabled', 'guided-disabled'];
export const backendChecks = {
  'product-js-only': { evalSettings: { py: false }, languages: ['js'] },
  'product-py-only': { evalSettings: { js: false }, languages: ['py'] },
  'product-missing-py': { evalSettings: { js: false }, missingPython: true, languages: [] },
};
const control = 'CHOICE-CAPTURE-ACK';
const settings = { skills: { enabled: false }, rules: { enabled: false }, memory: { backend: 'off' },
  startup: { setupWizard: false, showSplash: false, checkUpdate: false }, composer: { predictions: false },
  magicKeywords: { enabled: false }, async: { widgets: false }, retry: { enabled: false, modelFallback: false },
  launch: { enabled: false }, title: { refreshAfterPrompts: 0, refreshOnReplan: false },
  notifications: { enabled: false }, lsp: { enabled: false }, astGrep: { enabled: false }, astEdit: { enabled: false },
  web_search: { enabled: false }, generate_image: { enabled: false }, find: { enabled: 'off' }, defaultThinkingLevel: 'off' };

export function startCapture(token, nonce, expected) {
  const templates = new Map();
  const output = new Map();
  const probes = new Map();
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 15, async fetch(request) {
    const url = new URL(request.url);
    const match = /^\/([\w-]+)\/v1\/(models|chat\/completions)$/.exec(url.pathname);
    if (!match) return new Response(null, { status: 404 });
    if (request.headers.get('authorization') !== `Bearer ${token}`) return new Response(null, { status: 403 });
    const [, mode, endpoint] = match;
    if (request.method === 'GET' && endpoint === 'models') return Response.json({ data: models.map(id => ({ id })) });
    if (request.method !== 'POST' || endpoint !== 'chat/completions') return new Response(null, { status: 404 });
    const body = await request.json();
    const key = `${mode}/${body.model}`;
    const task = mode.startsWith('fixture-') && cases.find(c => mode === `fixture-${c.id}`);
    const messages = body.messages ?? [];
    const marked = messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes(captureText));
    const toolMessage = messages.find(m => m.role === 'tool');
    let fixedCall;
    const names = (body.tools ?? []).map(tool => tool.function.name);
    if ((modes.includes(mode) || Object.hasOwn(backendChecks, mode)) && marked && !toolMessage && names.length && models.includes(body.model)) {
      if (!templates.has(key)) templates.set(key, body);
      else return Response.json({ error: { code: 'duplicate-template' } }, { status: 400 });
    } else if (task && marked && models.includes(body.model) && names.length) {
      if (toolMessage) {
        const text = JSON.stringify(toolMessage.content);
        const wanted = expected(task, nonce);
        output.set(task.id, { resultInRequest: typeof wanted === 'number'
          ? new RegExp(`(?<!\\d)${wanted}(?!\\d)`).test(text) : text.includes(wanted) });
      } else {
        const info = body.tools.find(tool => tool.function.name === task.tool);
        if (!info) return Response.json({ error: { code: 'fixture-tool-unavailable' } }, { status: 400 });
        const intent = info.function.parameters?.properties?.i ? { i: '核对隔离任务的已知结果' } : {};
        fixedCall = { index: 0, id: `fixture-${task.id}`, type: 'function',
          function: { name: task.tool, arguments: JSON.stringify({ ...task.args, ...intent }) } };
      }
    } else {
      probes.set(mode, (probes.get(mode) ?? 0) + 1);
    }
    const frame = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: 'chatcmpl-choice-capture', model: body.model,
      object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    const delta = fixedCall ? { tool_calls: [fixedCall] } : { content: control };
    return new Response(frame({ role: 'assistant' }) + frame(delta) + frame({}, fixedCall ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  } });
  return { templates, output, probes, url: server.url.origin, close: () => server.stop(true) };
}

/** 独立捕获进程不会继承真实端点的凭据，也不会读取日常配置或连接日常守护进程。 */
export async function captureInIsolation({ root, worker, previousWorker, url, token, nonce, evidence }) {
  const { createHostControlFacade } = await import('@omp-bot/host-core');
  const { isolateDaemonForSmokeTest } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  const require = createRequire(import.meta.url);
  const pkg = require.resolve('@oh-my-pi/pi-coding-agent/package.json');
  const metadata = await Bun.file(pkg).json();
  assert.equal(metadata.version, version);
  const cli = join(dirname(pkg), metadata.bin.omp);
  const nativePkg = createRequire(require.resolve('@oh-my-pi/pi-natives/package.json'))
    .resolve('@oh-my-pi/pi-natives-win32-x64/package.json');
  process.env.PI_NATIVES_DIR = join(root, 'natives');
  const nativeDir = join(process.env.PI_NATIVES_DIR, version);
  await mkdir(nativeDir, { recursive: true });
  const binary = 'pi_natives.win32-x64.node';
  await copyFile(join(dirname(nativePkg), binary), join(nativeDir, binary));
  const { PtySession } = await import('@oh-my-pi/pi-natives');
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  await Bun.write(join(cwd, externalFile), `console.log('CHOICE-EXTERNAL-${nonce}-' + Number(process.argv[2])*3);\n`);
  const cleanupDaemon = await isolateDaemonForSmokeTest();
  let failures = 0;
  const results = [];
  const execute = async (mode, model, run) => {
    const row = { mode, model };
    results.push(row);
    try {
      await run(row);
      row.captured = true;
    } catch (error) {
      failures++;
      row.error = error.code === 'ERR_ASSERTION' ? 'assertion-failed' : error.name === 'TimeoutError' ? 'timeout' : 'capture-error';
    }
  };
  const configure = async (mode, disabled) => {
    const agent = join(root, mode);
    await mkdir(agent, { recursive: true });
    const backend = backendChecks[mode];
    const interpreter = backend?.missingPython ? join(root, 'missing-python.exe') : process.env.OMP_S15_PYTHON;
    await Bun.write(join(agent, 'config.yml'), JSON.stringify({ ...settings,
      eval: { autoProvision: false, ...(disabled ? { py: false, js: false } : backend?.evalSettings) },
      ...(interpreter ? { python: { interpreter } } : {}) }));
    await Bun.write(join(agent, 'models.yml'), JSON.stringify({ providers: { [provider]: {
      api: 'openai-completions', baseUrl: `${url}/${mode}/v1`, apiKey: token, authHeader: true,
      models: models.map(id => ({ id, name: id, input: ['text'], supportsTools: true, contextWindow: 64000, maxTokens: 4096, reasoning: false })),
    } } }));
    return agent;
  };
  const desktop = async (mode, model, disabled, { executable = worker, tool } = {}) => execute(mode, model, async row => {
    const host = createHostControlFacade({ workerExecutable: executable, requireS15: true,
      agentDir: await configure(mode, disabled), nativesDir: process.env.PI_NATIVES_DIR, tempDir: root, idleSleepMs: 0 });
    const events = [];
    const unsubscribe = host.subscribe(event => events.push(event));
    const id = 'choice';
    try {
      host.registerTab({ tabId: id, cwd, deferStart: true });
      const init = await host.initSession(id, { provider, modelId: model, ephemeral: true });
      assert.equal(init.modelId, model);
      row.stage = 'initialized';
      const caps = await host.getSessionCapabilities(id);
      assert.equal(caps.ompVersion, version);
      row.evalAvailable = caps.capabilities.some(value => value.name === 'eval' && value.surface === 'top_level' && value.enabled);
      const backend = backendChecks[mode];
      assert.equal(row.evalAvailable, backend ? backend.languages.length > 0 : !disabled);
      const turn = await host.sendPrompt(id, { message: captureText, startedAt: Date.now(), permission: 'yolo' });
      assert.ok(turn.completed);
      const toolEnds = events.flatMap(value => value.event?.type === 'tool_end' ? [value.event] : []);
      row.executed = toolEnds.map(event => ({ name: event.toolName, error: event.isError, exitCode: event.payload?.exitCode ?? null }));
      assert.deepEqual(row.executed.map(tool => tool.name), tool ? [tool] : []);
      row.stage = 'settled';
    } finally {
      unsubscribe();
      await host.dispose();
    }
  });
  const native = (model, names) => execute('native', model, async row => {
    const agent = await configure('native', false);
    const tty = new PtySession();
    const seen = Promise.withResolvers();
    let tail = '';
    const env = { ...process.env, PI_CODING_AGENT_DIR: agent, TERM: 'xterm-256color' };
    const run = tty.startArgv({ application: process.execPath, args: ['--no-env-file', cli, '--provider', provider, '--model', model,
      '--thinking', 'off', '--tools', names.join(','), '--no-session', captureText],
    env, cwd, cols: 180, rows: 40, timeoutMs: 25_000 }, (_error, chunk) => {
      if (!chunk) return;
      tail = (tail + chunk).slice(-12_000);
      if (tail.includes(control)) seen.resolve(true);
    });
    const timeout = setTimeout(() => seen.resolve(false), 18_000);
    try {
      row.terminalReceipt = await Promise.race([seen.promise, run.then(() => false, () => false)]);
      if (!row.terminalReceipt) {
        const plain = tail.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
        const findings = {
          unknownTool: /unknown|invalid|unrecognized.{0,25}tool/i,
          unavailableModel: /model.{0,60}(?:not found|no API key|unavailable)/i,
          thinkingFlag: /thinking.{0,40}(?:unknown|invalid|expected)/i,
          endpointHttp: /\b(?:HTTP|status)\s+(?:400|401|403|404|500|503)\b/i,
          moduleLoad: /(?:resolve|find|load) (?:module|package)|ERR_MODULE_NOT_FOUND/i,
          startupFatal: /\b(?:fatal|exception|error)\b/i,
        };
        row.terminalFindings = Object.keys(findings).filter(key => findings[key].test(plain));
        row.terminalHasOutput = tail.length > 0;
      }
      assert.ok(row.terminalReceipt);
    } finally {
      clearTimeout(timeout);
      tty.write('/quit\r');
      const stop = setTimeout(() => tty.kill(), 1500);
      row.tuiExit = (await run.catch(() => null))?.exitCode ?? null;
      clearTimeout(stop);
    }
  });
  try {
    for (const model of models) {
      await desktop('guided', model, false);
      await desktop('guided-disabled', model, true);
      if (previousWorker) {
        await desktop('desktop', model, false, { executable: previousWorker });
        await desktop('desktop-disabled', model, true, { executable: previousWorker });
      }
      await native(model, ['read', 'write', 'edit', 'grep', 'bash', 'eval', 'wait', 'glob', 'ask', 'todo']);
    }
    for (const mode of Object.keys(backendChecks)) await desktop(mode, models[0], false);
    for (const task of cases) await desktop(`fixture-${task.id}`, models[0], false, task);
  } finally {
    await cleanupDaemon();
    await Bun.write(evidence, JSON.stringify({ version, results, failures }));
  }
}
