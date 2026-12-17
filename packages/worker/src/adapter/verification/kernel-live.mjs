/** 真实本机模型只能驱动预先白名单化的隔离 Eval；凭据仅在外层内存和回环请求头中。 */
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertExecutable, assertScratch, assertWorker, isolatedPath, samePath, tempBase, workerPath }
  from '../../../../../scripts/verification-platform.mjs';

assert.equal(Bun.version, '1.4.5');
const exe = assertWorker(process.argv[2] ?? workerPath);
const provider = 'workbuddy';
const py = assertExecutable(process.env.OMP_S15_PYTHON);
const modelId = process.env.OMP_M0_MODEL_ID ?? 'cn:deepseek-v4-flash';
const ownRoot = process.env.OMP_S15_KERNEL_ROOT;
if (ownRoot) await runWorker(ownRoot);
else await relay();

/** 使用同一真实模型路由，最多发出有限次隔离模型请求。 */
async function relay() {
  const root = await mkdtemp(join(tempBase, 'omp-kernel-live-'));
  const proof = { provider, modelId, bun: Bun.version, requests: [], passed: false };
  const output = resolve(import.meta.dir, '../../../../../out/m2-s1.5/unit-f/kernel-live.json');
  let server;
  let stage = 'discover';
  try {
    const sourceDir = process.env.OMP_BOT_AGENT_DIR ?? join(homedir(), '.omp', 'agent');
    const { baseUrl, api, apiKey } = Bun.YAML.parse(await Bun.file(join(sourceDir, 'models.yml')).text()).providers[provider];
    assert.ok(/^http:\/\/(?:127\.0\.0\.1|localhost):7863(?:\/v1)?\/?$/.test(baseUrl));
    assert.equal(api, 'openai-completions');
    assert.ok(typeof apiKey === 'string' && apiKey.length > 0);
    const endpoint = new URL(baseUrl);
    const discovered = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, { headers: { authorization: `Bearer ${apiKey}` },
      redirect: 'error', signal: AbortSignal.timeout(10_000) });
    proof.discovery = discovered.status;
    assert.ok(discovered.ok);
    assert.ok((await discovered.json()).data.some(m => m.id === modelId));
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'SystemDrive']
      .filter(key => process.env[key]).map(key => [key, process.env[key]]));
    for (const [key, dir] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
      XDG_CONFIG_HOME: 'xdg-config', XDG_DATA_HOME: 'xdg-data', XDG_CACHE_HOME: 'xdg-cache',
      XDG_STATE_HOME: 'xdg-state', XDG_RUNTIME_DIR: 'runtime', PI_CODING_AGENT_DIR: 'agent', PI_NATIVES_DIR: 'natives',
      OMP_DAEMON_DIR: 'daemon' })) {
      env[key] = join(root, dir);
      await mkdir(env[key], { recursive: true });
    }
    Object.assign(env, { PATH: isolatedPath(), TEMP: tempBase, TMP: tempBase, TMPDIR: tempBase,
      OMP_S15_PYTHON: py, OMP_M0_MODEL_ID: modelId, OMP_S15_KERNEL_ROOT: root, PI_NO_PTY: '1', PI_NO_TITLE: '1', NO_COLOR: '1' });
    const agent = env.PI_CODING_AGENT_DIR;
    await copyFile(join(sourceDir, 'models.db'), join(agent, 'models.db'));
    const nonce = randomBytes(16).toString('hex');
    const token = randomBytes(24).toString('hex');
    const seeds = { js: randomInt(10000, 20000), py: randomInt(21000, 30000) };
    const expectations = Object.fromEntries(Object.entries(seeds).map(([lang, seed]) => [lang, {
      initial: String(seed * 7), continued: String(seed * 7 + 23), file: `kernel-${lang}-${nonce}.kernel-live`,
    }]));
    await Bun.write(join(root, 'seed.json'), JSON.stringify({ nonce, seeds }));
    let probes = 0;
    server = Bun.serve({ hostname: '127.0.0.1', idleTimeout: 90, port: 0, async fetch(request) {
      const url = new URL(request.url);
      if (request.headers.get('authorization') !== `Bearer ${token}` || !/^\/(v1\/)?(models|chat\/completions)$/.test(url.pathname)) {
        return new Response(null, { status: 403 });
      }
      const headers = new Headers(request.headers);
      for (const key of ['host', 'connection', 'content-length', 'accept-encoding']) headers.delete(key);
      headers.set('authorization', `Bearer ${apiKey}`);
      const body = request.method === 'POST' ? await request.text() : undefined;
      let step;
      if (body) {
        const { messages, tools, model } = JSON.parse(body);
        const user = messages.findLast(m => m.role === 'user');
        const name = /KERNEL_LIVE_(init|next)_(js|py)/.exec(JSON.stringify(user?.content) ?? '');
        if (model !== modelId || (name ? proof.requests.length >= 12 : ++probes > 12)) return new Response(null, { status: 429 });
        if (name) {
          const [, phase, lang] = name;
          const current = expectations[lang];
          const expected = phase === 'init' ? current.initial : current.continued;
          const currentTools = messages.slice(messages.lastIndexOf(user) + 1).filter(m => m.role === 'tool');
          const evalDeclaration = tools?.find(t => t.function.name === 'eval')?.function;
          const languages = evalDeclaration?.parameters?.properties?.language?.enum;
          step = { lang, phase, toolResults: currentTools.length, result: currentTools.some(m => JSON.stringify(m.content).includes(expected)),
            file: currentTools.some(m => JSON.stringify(m.content).includes(current.file)), languages };
          proof.requests.push(step);
        }
      }
      const response = await fetch(`http://127.0.0.1:7863${url.pathname}${url.search}`, { method: request.method,
        headers, body, signal: request.signal, redirect: 'error', decompress: false });
      if (step) step.status = response.status;
      return response;
    } });
    await Bun.write(join(agent, 'models.yml'), JSON.stringify({ providers: { [provider]: { baseUrl: `${server.url.origin}${endpoint.pathname}`,
      api, apiKey: token, authHeader: true, models: [{ id: modelId, name: modelId }] } } }));
    await Bun.write(join(agent, 'config.yml'), JSON.stringify({ retry: { enabled: false, modelFallback: false },
      title: { refreshAfterPrompts: 0, refreshOnReplan: false }, skills: { enabled: false }, rules: { enabled: false },
      launch: { enabled: false }, python: { interpreter: py }, eval: { autoProvision: false },
      tools: { approval: { eval: 'prompt', glob: 'prompt' } }, defaultThinkingLevel: 'off' }));
    stage = 'compiled-worker';
    const child = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, exe], { env, cwd: root, windowsHide: true,
      stdout: 'ignore', stderr: 'ignore', stdin: 'ignore', signal: AbortSignal.timeout(140_000) });
    proof.workerExit = await child.exited;
    proof.worker = await Bun.file(join(root, 'worker-proof.json')).json();
    assert.equal(proof.workerExit, 0);
    stage = 'wire';
    for (const lang of ['js', 'py']) for (const phase of ['init', 'next']) {
      const pair = proof.requests.filter(r => r.lang === lang && r.phase === phase);
      assert.equal(pair.length, 2);
      assert.ok(pair.every(r => r.status === 200 && r.languages?.includes(lang)));
      assert.deepEqual(pair.map(r => r.toolResults), [0, 1]);
      assert.ok(pair[1].result);
      assert.equal(pair[1].file, phase === 'next');
    }
    proof.passed = true;
  } catch (error) {
    proof.failure = { stage, name: error.name, at: location(error) };
    process.exitCode = 1;
  } finally {
    await server?.stop(true);
    await Bun.write(output, JSON.stringify(proof, null, 2));
    console.log({ realModel: proof.passed, requests: proof.requests.length, failure: proof.failure });
    for (let attempt = 0; ; attempt++) {
      try {
        await rm(root, { recursive: true, force: true });
        break;
      } catch (error) {
        if (process.platform !== 'win32' || !/^(?:EPERM|EBUSY|ENOTEMPTY)$/.test(error?.code) || attempt >= 15) throw error;
        await Bun.sleep(400);
      }
    }
  }
}

function location(error) { return error.stack?.match(/kernel-live\.mjs:(\d+:\d+)/)?.[1]; }

/** 接收已脱离用户目录和供应商凭据的环境。 */
async function runWorker(root) {
  assertScratch(root, 'omp-kernel-live-');
  assert.ok(samePath(process.cwd(), root));
  const { createHostControlFacade } = await import('@omp-bot/host-core');
  const { isolateDaemonForSmokeTest } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  const clean = await isolateDaemonForSmokeTest();
  const host = createHostControlFacade({ workerExecutable: exe, agentDir: join(root, 'agent'), nativesDir: join(root, 'natives'),
    tempDir: root, requireS15: true, idleSleepMs: 0 });
  const { nonce, seeds } = await Bun.file(join(root, 'seed.json')).json();
  const turns = new Map();
  const proof = { js: {}, py: {}, deniedUnexpected: 0 };
  const tabStates = {};
  const unlisten = host.subscribe(packet => {
    const turn = turns.get(packet.tabId);
    if (!turn) return;
    if (packet.kind === 'session_event') {
      turn.events.push(packet.event);
      return;
    }
    if (packet.kind !== 'ui_request' || packet.request.fireAndForget) return;
    const { meta, method, options } = packet.request;
    const { approvals, code, cwd, lang, phase, events } = turn;
    const safe = meta?.approval && !meta.safetyChecks && meta.cwd === cwd && method === 'select' && options?.[0] === '仅允许这一次';
    const parent = events.find(e => e.type === 'tool_start' && e.toolName === 'eval');
    const allowed = safe && (meta.toolName === 'eval' && !approvals.length && meta.toolCallId === parent?.toolCallId &&
      parent.payload?.language === lang && parent.payload?.code === code && !parent.payload?.reset &&
      (parent.payload?.timeout === undefined || parent.payload.timeout === 12) ||
      meta.toolName === 'glob' && phase === 'next' && approvals.length === 1 && approvals[0] === 'eval' &&
      meta.toolCallId !== parent?.toolCallId && meta.target === 'proof/*.kernel-live');
    if (allowed) approvals.push(meta.toolName);
    else proof.deniedUnexpected++;
    host.respondUi(packet.requestId, allowed ? { value: options[0] } : { cancelled: true });
  });
  try {
    for (const [lang, seed] of Object.entries(seeds)) {
      try {
        const cwd = join(root, `workspace-${lang}`);
        const filename = `kernel-${lang}-${nonce}.kernel-live`;
        await mkdir(join(cwd, 'proof'), { recursive: true });
        await Bun.write(join(cwd, 'proof', filename), nonce);
        host.registerTab({ tabId: lang, cwd, deferStart: true });
        const state = await host.initSession(lang, { provider, modelId, ephemeral: false });
        tabStates[lang] = state;
        assert.equal(state.modelId, modelId);
        const codes = [`hold = ${seed} * 7; print(hold)`, lang === 'js' ?
          `print(hold + 23); print(await tool.glob({path:"proof/*.kernel-live"}));` :
          `print(hold + 23); print(await tool.glob(path="proof/*.kernel-live"))`];
        for (const [index, code] of codes.entries()) {
          const phase = index === 0 ? 'init' : 'next';
          const turn = { phase, code, cwd, lang, approvals: [], events: [] };
          turns.set(lang, turn);
          const guard = setTimeout(() => { void host.abortSession(lang); }, 55_000);
          try {
            const result = await host.sendPrompt(lang, { permission: 'always-ask-cached', startedAt: Date.now(), message:
              `KERNEL_LIVE_${phase}_${lang}。隔离项目验收：严格只实际调用一次 eval，不要调用其他顶层工具。按以下 JSON 逐字传入参数（尤其 code，不要改写、增删空格或加换行）：${JSON.stringify({ language: lang, code, timeout: 12 })}。调用后请只回答工具给出的计算数值${index ? '和真实文件名' : ''}。不要自己推测，不要自行重试。` });
            const answer = turn.events.findLast(e => e.type === 'message_end' && e.role === 'assistant')?.payload?.text;
            const expected = String(seed * 7 + index * 23);
            const ends = turn.events.filter(e => e.type === 'tool_end');
            const row = proof[lang][phase] = { completed: result.completed, approvals: turn.approvals,
              toolEnds: ends.map(e => ({ name: e.toolName, error: e.isError, result: e.payload?.text?.includes(expected),
                ...(index ? { file: e.payload?.text?.includes(filename) } : {}) })),
              answer: answer?.includes(expected) === true, ...(index ? { answerFile: answer?.includes(filename) === true } : {}) };
            assert.ok(row.completed && row.answer && (!index || row.answerFile));
            assert.deepEqual(row.approvals, index ? ['eval', 'glob'] : ['eval']);
            assert.equal(ends.length, 1);
            assert.deepEqual(row.toolEnds[0], { name: 'eval', error: false, result: true, ...(index ? { file: true } : {}) });
          } finally { clearTimeout(guard); }
        }
      } catch (error) { proof[lang].failure = { name: error.name, at: location(error) }; }
    }
    assert.equal(proof.deniedUnexpected, 0);
    assert.ok(!proof.js.failure && !proof.py.failure);
    await Promise.all(Object.keys(tabStates).map(tab => host.sleepTab(tab)));
    assert.equal(host.getActiveWorkerCount(), 0);
    for (const [lang, state] of Object.entries(tabStates)) {
      const cold = await host.readColdTranscript(state.sessionFile);
      proof[lang].cold = cold.filter(e => e.recording).length;
      assert.equal(proof[lang].cold, 2);
    }
    assert.equal(host.getActiveWorkerCount(), 0);
  } catch (error) {
    proof.failure = { name: error.name, at: location(error) };
    process.exitCode = 1;
  } finally {
    unlisten();
    await host.dispose();
    await clean();
    await Bun.write(join(root, 'worker-proof.json'), JSON.stringify(proof));
  }
}
