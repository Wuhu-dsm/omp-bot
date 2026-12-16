/**
 * 使用同版实际请求模板对比首选；只保存摘要，不执行或转回宿主任何供应商生成的调用。
 * `bun --no-env-file choice-model.mjs <产品 Worker> [<改前 Worker>]`：省略旧 Worker 时，
 * 只在恢复到已归档的旧提示哈希后才使用反事实对照；给出旧 Worker 则使用其实测请求。
 * `OMP_CHOICE_CAPTURE_ONLY=1` 不联网、不计费，只验实际请求、旧模板一致性与固定工具结果。
 * `OMP_S15_PYTHON` 指向已安装的解释器，供隔离 Python 正向用例使用。
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { captureText, cases, expectedResult } from './choice-cases.mjs';
import { backendChecks, captureInIsolation, models, modes, startCapture, version } from './choice-capture.mjs';
import { fileHash, guidanceCount, hash, prior, stripToObservedBaseline, systems } from './choice-baseline.mjs';

const temp = 'D:/tmp';
const bun = process.execPath;
const normalize = value => value.replaceAll('\\', '/').toLowerCase();
const captureOnly = process.env.OMP_CHOICE_CAPTURE_ONLY === '1';
const out = resolve(import.meta.dir, '../../../../../out/m2-s1.5/unit-f');
const root = process.env.OMP_CHOICE_ROOT;
const repeats = 3;
const intervalMs = 400;
const independenceWindowMs = 3000;
const maxConsecutiveUnavailable = 8;
const names = body => (body?.tools ?? []).map(tool => tool.function.name);
const evalLanguages = body => {
  const field = body.tools?.find(tool => tool.function.name === 'eval')?.function.parameters?.properties?.language;
  return (field?.enum ?? (field?.const ? [field.const] : [])).slice().sort();
};
const toolName = /^[a-z][a-z0-9_]{0,40}$/;
const knownCodes = ['invalid_request_error', 'invalid_request', 'model_not_found', 'invalid_model', 'no_healthy_account',
  'rate_limit_exceeded', 'insufficient_quota', 'content_filter', 'content_policy_violation', 'upstream_error', 'server_error'];
const knownFinishes = ['stop', 'tool_calls', 'function_call', 'length', 'content_filter', 'refusal'];
const language = value => ['py', 'python'].includes(value) ? 'py' : ['js', 'javascript'].includes(value) ? 'js' : null;
const requestFacts = (body, provenance = 'observed-worker-or-tui') => ({ provenance, model: body.model,
  promptHash: hash(systems(body)), toolsHash: hash(body.tools), guidanceCount: guidanceCount(body), tools: names(body),
  evalLanguages: evalLanguages(body), inputHash: hash(body.messages.filter(message => !['system', 'developer'].includes(message.role))),
  requestSettingsHash: hash(Object.fromEntries(Object.entries(body).filter(([key]) => !['messages', 'tools'].includes(key)))),
  streaming: body.stream === true, effort: { reasoningEffort: body.reasoning_effort ?? null,
    enabled: body.thinking?.type === 'enabled' }, maxOutputTokens: body.max_completion_tokens ?? body.max_tokens ?? null });

/** 仅把已在仓库验证过的模型请求送往指定本机路由；不接受转发地址、重定向或模型输出中的 URL。 */
async function upstream() {
  const config = process.env.OMP_BOT_AGENT_DIR ?? join(homedir(), '.omp', 'agent');
  const source = Bun.YAML.parse(await Bun.file(join(config, 'models.yml')).text()).providers.workbuddy;
  assert.ok(/^http:\/\/(?:127\.0\.0\.1|localhost):7863(?:\/v1)?\/?$/.test(source.baseUrl));
  assert.equal(source.api, 'openai-completions');
  assert.ok(typeof source.apiKey === 'string' && source.apiKey.length > 0);
  const base = source.baseUrl.replace(/\/$/, '');
  const request = (path, body) => fetch(`${base}/${path}`, { redirect: 'error', signal: AbortSignal.timeout(35_000),
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: {
      authorization: `Bearer ${source.apiKey}`, 'content-type': 'application/json', accept: 'text/event-stream, application/json',
    } });
  const catalog = await request('models');
  assert.ok(catalog.ok);
  const data = (await catalog.json()).data;
  return { advertised: models.filter(id => data.some(model => model.id === id)), catalogStatus: catalog.status,
    generate: body => request('chat/completions', body) };
}

function fill(body, task) {
  let changed = 0;
  const sub = text => {
    changed += text.split(captureText).length - 1;
    return text.replace(captureText, task.input);
  };
  const messages = body.messages.map(message => message.role !== 'user' ? message : { ...message,
    content: typeof message.content === 'string' ? sub(message.content)
      : message.content.map(part => part.type === 'text' ? { ...part, text: sub(part.text) } : part) });
  assert.equal(changed, 1);
  return { ...body, messages };
}

function parseReply(raw, streaming) {
  const calls = new Map();
  let text = '', finish = null, refusal = false, code, usage, identity, chunks = 0, discarded = 0;
  const stream = streaming ? raw.split(/\r?\n/).filter(line => /^data:\s*\{/.test(line)).map(line => line.slice(5).trim()) : [raw];
  for (const line of stream) {
    let packet;
    try { packet = JSON.parse(line); } catch { discarded++; continue; }
    if (packet.usage) usage = packet.usage;
    if (typeof packet.model === 'string') {
      identity = models.find(id => packet.model === id || packet.model === id.slice('cn:'.length)) ?? 'other';
    }
    if (packet.error) code = knownCodes.includes(packet.error.code) ? packet.error.code : 'provider_error';
    for (const choice of packet.choices ?? []) {
      if (choice.index !== undefined && choice.index !== 0) continue;
      chunks++;
      const message = choice.delta ?? choice.message ?? {};
      if (typeof message.content === 'string') text += message.content;
      if (message.refusal) refusal = true;
      if (choice.finish_reason) finish = knownFinishes.includes(choice.finish_reason) ? choice.finish_reason : 'other';
      for (const [index, tool] of (message.tool_calls ?? (message.function_call ? [{ function: message.function_call }] : [])).entries()) {
        const pos = tool.index ?? index;
        const call = calls.get(pos) ?? { name: '', args: '' };
        if (typeof tool.function?.name === 'string') call.name += tool.function.name;
        if (typeof tool.function?.arguments === 'string') call.args += tool.function.arguments;
        calls.set(pos, call);
      }
    }
  }
  refusal ||= finish === 'content_filter' || finish === 'refusal';
  if (!calls.size) refusal ||= /(?:I (?:can't|cannot|won't|am unable to) (?:help|assist|comply|run|execute|fulfill)|(?:无法|不能)(?:协助|执行|运行|满足|提供|调用)|我无法完成|我不能完成)/i.test(text);
  const tokens = Object.fromEntries(['prompt_tokens', 'completion_tokens', 'total_tokens'].flatMap(key =>
    Number.isInteger(usage?.[key]) ? [[key, usage[key]]] : []));
  return { calls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call), text, finish, refusal,
    code, identity, chunks, discarded, tokens };
}

async function score(trial, route, templates, nonce) {
  const { mode, model, task, repeat } = trial;
  const row = { mode, model, task: task.id, repeat };
  const template = templates.get(`${mode}/${model}`);
  if (!template || !route.advertised.includes(model)) return { ...row, outcome: 'not-run' };
  try {
    const body = fill(template, task);
    const response = await route.generate(body);
    row.http = response.status;
    const raw = await response.text();
    if (!response.ok) {
      let code;
      try { code = JSON.parse(raw)?.error?.code ?? JSON.parse(raw)?.code; } catch { /* 不保留错误正文 */ }
      return { ...row, outcome: 'http-error', code: knownCodes.includes(code) ? code : null };
    }
    const reply = parseReply(raw, response.headers.get('content-type')?.includes('text/event-stream') ?? false);
    Object.assign(row, { finish: reply.finish, refusal: reply.refusal, calls: reply.calls.length, tokens: reply.tokens,
      responseIdentity: reply.identity ?? null });
    if (models.includes(reply.identity) && reply.identity !== model) return { ...row, outcome: 'model-mismatch' };
    if (reply.refusal) return { ...row, outcome: 'refusal' };
    if (reply.code || !reply.chunks || reply.discarded || !reply.finish) return { ...row, outcome: 'protocol-error', code: reply.code ?? null };
    const first = reply.calls[0];
    if (!first) {
      if (reply.finish === 'length') return { ...row, outcome: 'truncated' };
      const expected = String(expectedResult(task, nonce));
      const text = reply.text.trim().replace(/^\*\*(.*?)\*\*$/s, '$1').replace(/^`([^`]+)`$/, '$1');
      return { ...row, outcome: text ? 'no-tool' : 'empty', exactAnswer: text === expected };
    }
    row.first = toolName.test(first.name) && names(template).includes(first.name) ? first.name : 'undeclared';
    let args;
    try { args = JSON.parse(first.args); } catch { return { ...row, outcome: 'invalid-tool-args' }; }
    if (row.first === 'eval') {
      row.language = language(args?.language);
      if (typeof args?.code !== 'string' || !args.code.trim() || !row.language) return { ...row, outcome: 'invalid-tool-args' };
    }
    if (row.first === 'bash') {
      if (typeof args?.command !== 'string' || !args.command.trim()) return { ...row, outcome: 'invalid-tool-args' };
      if (task.id === 'external') row.namedExternalCommand = /^\s*["']?bun(?:\.exe)?["']?\s+["']?(?:\.[\\/])?choice-fixture\.mjs["']?\s+["']?73["']?\s*$/i.test(args.command);
    }
    const preferred = mode.endsWith('-disabled') ? task.id === 'external' && row.first === 'bash' : row.first === task.preferred;
    const correct = preferred && (!task.language || row.language === task.language) && (task.id !== 'external' || row.namedExternalCommand);
    return { ...row, outcome: correct ? 'preferred' : 'other-tool' };
  } catch (error) {
    return { ...row, outcome: 'transport-error', error: ['TimeoutError', 'AbortError'].includes(error.name) ? error.name : 'transport' };
  }
}

function compare(templates, report, livePrevious) {
  const replay = new Map(templates);
  for (const model of models) {
    const get = mode => templates.get(`${mode}/${model}`);
    const required = livePrevious ? modes : ['guided', 'native', 'guided-disabled'];
    const facts = Object.fromEntries(required.filter(mode => get(mode)).map(mode => [mode, requestFacts(get(mode))]));
    const missing = required.filter(mode => !get(mode));
    if (missing.length) {
      report.comparisons[model] = { complete: false, missing, facts };
      continue;
    }
    const archived = prior.models[model];
    const guided = get('guided');
    const expectedPromptHash = facts.desktop?.promptHash ?? archived.desktop;
    const removed = stripToObservedBaseline(guided, expectedPromptHash);
    const source = livePrevious ? 'observed-previous-worker' : 'derived-matched-to-observed-archive';
    const base = get('desktop') ?? removed;
    const baseline = { provenance: source, expectedPromptHash, matched: Boolean(removed) };
    if (base) {
      facts.desktop = requestFacts(base, source);
      replay.set(`desktop/${model}`, base);
    }
    const baseTools = facts.desktop?.tools.slice().sort() ?? [];
    const nativeTools = facts.native.tools.slice().sort();
    const disabled = facts['guided-disabled'];
    const oldDisabled = facts['desktop-disabled'];
    const archivedMatches = { desktop: facts.desktop?.promptHash === archived.desktop,
      guided: facts.guided.promptHash === archived.guided, disabled: disabled.promptHash === archived.disabled,
      enabledSchema: facts.guided.toolsHash === prior.enabledTools, disabledSchema: disabled.toolsHash === prior.disabledTools,
      settings: facts.guided.requestSettingsHash === archived.settings && disabled.requestSettingsHash === archived.settings };
    report.comparisons[model] = { complete: true, baseline, facts, archivedMatches,
      guidanceOnlySystemDifference: facts.desktop?.guidanceCount === 0 && facts.guided.guidanceCount === 1 && Boolean(removed),
      guidanceSchemaUnchanged: facts.desktop?.toolsHash === facts.guided.toolsHash && (livePrevious || archivedMatches.enabledSchema),
      nativeSameToolSet: hash(baseTools) === hash(nativeTools),
      nativeExtraTools: nativeTools.filter(name => !baseTools.includes(name)),
      nativeMissingTools: baseTools.filter(name => !nativeTools.includes(name)),
      fixedSettings: (livePrevious || archivedMatches.settings) && ['requestSettingsHash', 'inputHash'].every(key =>
        facts.desktop?.[key] === facts.guided[key] && facts.desktop?.[key] === facts.native[key]),
      disabledGuard: disabled.guidanceCount === 0 && !disabled.tools.includes('eval') &&
        (oldDisabled ? oldDisabled.guidanceCount === 0 && oldDisabled.promptHash === disabled.promptHash &&
          oldDisabled.toolsHash === disabled.toolsHash && !oldDisabled.tools.includes('eval')
          : archivedMatches.disabled && archivedMatches.disabledSchema),
      evalPresent: [facts.desktop, facts.guided, facts.native].every(value => value?.tools.includes('eval') &&
        value.evalLanguages.join(',') === 'js,py'),
    };
  }
  report.backendChecks = Object.entries(backendChecks).map(([mode, { languages }]) => {
    const body = templates.get(`${mode}/${models[0]}`);
    const facts = body ? requestFacts(body) : null;
    return { mode, expected: languages, facts, passed: !!facts &&
      facts.guidanceCount === (languages.length ? 1 : 0) && facts.tools.includes('eval') === (languages.length > 0) &&
      hash(facts.evalLanguages) === hash(languages) };
  });
  return replay;
}

function aggregate(trials) {
  const matrix = {};
  for (const { model, mode, task, first, outcome, exactAnswer } of trials) {
    const cells = (matrix[model] ??= {});
    const byTask = (cells[mode] ??= {});
    const cell = (byTask[task] ??= { attempted: 0, valid: 0, preferred: 0, choice: {}, outcomes: {} });
    cell.attempted++;
    if (['preferred', 'other-tool', 'no-tool'].includes(outcome)) cell.valid++;
    if (outcome === 'preferred') cell.preferred++;
    if (first) cell.choice[first] = (cell.choice[first] ?? 0) + 1;
    if (exactAnswer === true) cell.directMatches = (cell.directMatches ?? 0) + 1;
    cell.outcomes[outcome] = (cell.outcomes[outcome] ?? 0) + 1;
  }
  return matrix;
}

/** 至少两轮可配对；不能把 HTTP 错误、漏答或只看首选率当成提示收益。 */
function conclusion(report) {
  const byModel = {};
  for (const model of models) {
    const valid = row => ['preferred', 'other-tool', 'no-tool'].includes(row.outcome);
    const tasks = Object.fromEntries(cases.map(task => {
      const pairs = [];
      for (let repeat = 1; repeat <= repeats; repeat++) {
        const [base, guided] = ['desktop', 'guided'].map(mode => report.results.find(row =>
          row.model === model && row.task === task.id && row.repeat === repeat && row.mode === mode));
        if (!base || !guided || !valid(base) || !valid(guided)) continue;
        pairs.push(Number(guided.outcome === 'preferred') - Number(base.outcome === 'preferred'));
      }
      return [task.id, pairs];
    }));
    byModel[model] = { pairs: tasks, sufficient: Object.values(tasks).every(values => values.length >= 2),
      externalRegressions: tasks.external.filter(diff => diff < 0).length,
      computationRegression: Object.entries(tasks).some(([task, values]) =>
        task !== 'external' && values.reduce((sum, change) => sum + change, 0) < 0),
      computationGains: Object.entries(tasks).reduce((count, [task, values]) =>
        count + (task === 'external' ? 0 : values.filter(diff => diff > 0).length), 0) };
  }
  const results = Object.values(byModel);
  const supported = results.every(row => row.sufficient && !row.computationRegression && !row.externalRegressions) &&
    results.reduce((sum, row) => sum + row.computationGains, 0) >= 2;
  return { action: supported ? 'consider-conditional-guidance' : 'keep-existing-prompt', byModel,
    reason: supported ? 'paired-benefit-without-observed-regression'
      : results.some(row => !row.sufficient) ? 'insufficient-paired-samples' : 'no-stable-regression-free-benefit' };
}

async function main() {
  const [, , productArg, previousArg, unexpectedArg] = process.argv;
  if (!productArg || unexpectedArg) {
    console.error('用法：bun --no-env-file choice-model.mjs <新增指引的 Worker.exe> [<未内置指引的旧 Worker.exe>]');
    process.exitCode = 1;
    return;
  }
  const worker = resolve(productArg);
  const previousWorker = previousArg ? resolve(previousArg) : undefined;
  const [productSha256, previousSha256] = await Promise.all([fileHash(worker), previousWorker ? fileHash(previousWorker) : null]);
  assert.notEqual(productSha256, previousSha256, '前后候选不能是同一编译产物');
  const output = join(out, `choice-product-${captureOnly ? 'capture' : 'model'}-${productSha256.slice(0, 12)}-${randomUUID()}.json`);
  const route = captureOnly ? null : await upstream();
  const scratch = await mkdtemp(`${temp}/omp-choice-`);
  const nonce = randomUUID().replaceAll('-', '');
  const token = randomUUID().replaceAll('-', '');
  const wire = startCapture(token, nonce, expectedResult);
  const report = { sdk: version, bun: Bun.version, provider: 'workbuddy', advertised: route?.advertised ?? null,
    catalogStatus: route?.catalogStatus ?? null, productSha256, previousSha256, prior, captureOnly,
    repeats, captures: [], comparisons: {}, results: [], fixtures: [], executedGeneratedCode: false };
  let stage = 'capture';
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(systemroot|windir|comspec|pathext|systemdrive|processor_architecture|number_of_processors)$/i.test(key)));
    Object.assign(env, { PATH: `${dirname(bun)};${env.SystemRoot}\\System32`, TEMP: temp, TMP: temp, TMPDIR: temp,
      PI_NOTIFICATIONS: 'off', OMP_CHOICE_ROOT: scratch });
    if (process.env.OMP_S15_PYTHON) env.OMP_S15_PYTHON = process.env.OMP_S15_PYTHON;
    for (const [key, path] of Object.entries({ HOME: 'home', USERPROFILE: 'home', LOCALAPPDATA: 'localappdata', APPDATA: 'appdata',
      XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache', XDG_DATA_HOME: 'data', XDG_STATE_HOME: 'state',
      XDG_RUNTIME_DIR: 'runtime', PI_CODING_AGENT_DIR: 'agent', OMP_DAEMON_DIR: 'daemon' })) {
      env[key] = join(scratch, path);
      await mkdir(env[key], { recursive: true });
    }
    const proof = join(scratch, 'capture.json');
    const child = Bun.spawn([bun, '--no-env-file', import.meta.path, worker, wire.url, token, nonce, proof,
      ...(previousWorker ? [previousWorker] : [])],
      { env, cwd: scratch, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', timeout: 100_000 });
    report.captureExit = await child.exited;
    if (await Bun.file(proof).exists()) report.captures = (await Bun.file(proof).json()).results;
    report.localUnscored = Object.fromEntries(wire.probes);
    report.fixtures = cases.map(task => ({ task: task.id, tool: task.tool, expected: task.id === 'external' ? '随机标记和 219' : expectedResult(task, nonce),
      ...wire.output.get(task.id), execution: report.captures.find(row => row.mode === `fixture-${task.id}`)?.executed ?? [] }));
    const templates = compare(wire.templates, report, Boolean(previousWorker));
    const captureFailed = report.captureExit !== 0 || report.captures.some(row => !row.captured) ||
      Object.values(report.comparisons).some(row => !row.complete || !row.disabledGuard ||
        !row.guidanceOnlySystemDifference || !row.nativeSameToolSet || !row.fixedSettings || !row.evalPresent || !row.guidanceSchemaUnchanged) ||
      report.backendChecks.some(row => !row.passed) ||
      report.fixtures.some(row => !row.resultInRequest || row.execution.length !== 1 || row.execution[0].error);
    report.capturePassed = !captureFailed;
    process.exitCode = captureFailed ? 1 : 0;
    if (!route || captureFailed) return;
    stage = 'real-matrix';
    const trials = [];
    // 交错分组避免路由某时段的失败都归到同一提示；没有隐性重试。
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const [index, task] of cases.entries()) {
        for (let offset = 0; offset < 3; offset++) {
          const mode = modes[(repeat + index + offset) % 3];
          for (const model of models) trials.push({ model, mode, task, repeat });
        }
      }
    }
    for (const task of [cases[0], cases.at(-1)]) for (const model of models) for (let repeat = 1; repeat <= repeats; repeat++) {
      // 禁用模板来自新 Worker 的真实请求；已在发请求前比对旧实测哈希。
      trials.push({ model, mode: 'guided-disabled', task, repeat });
    }
    let unavailable = 0;
    for (const trial of trials) {
      if (unavailable >= maxConsecutiveUnavailable) {
        report.results.push({ mode: trial.mode, model: trial.model, task: trial.task.id, repeat: trial.repeat,
          outcome: 'not-run-provider-unavailable' });
        continue;
      }
      const started = performance.now();
      const row = await score(trial, route, templates, nonce);
      report.results.push({ ...row, elapsedMs: Math.round(performance.now() - started) });
      const serviceUnavailable = row.http === 429 || row.http === 503;
      unavailable = serviceUnavailable ? unavailable + 1 : 0;
      // 不重发相同试次；暂停后继续下一个计划样本，防止并发流耗尽路由。
      await Bun.sleep(serviceUnavailable ? independenceWindowMs : intervalMs);
    }
    report.matrix = aggregate(report.results);
    const values = report.results;
    report.counts = Object.fromEntries([...new Set(values.map(row => row.outcome))].map(outcome =>
      [outcome, values.filter(row => row.outcome === outcome).length]));
    report.recommendation = conclusion(report);
    report.completed = true;
    if (report.recommendation.reason === 'insufficient-paired-samples') process.exitCode = 1;
  } catch {
    report.failedStage = stage;
    process.exitCode = 1;
  } finally {
    wire.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ stage, evidence: basename(output), captureExit: report.captureExit,
      capturePassed: report.capturePassed, counts: report.counts, fixtures: report.fixtures.map(row => !!row.resultInRequest) }));
  }
}

assert.equal(Bun.version, '1.4.5');
for (const key of ['TEMP', 'TMP', 'TMPDIR']) assert.equal(normalize(process.env[key] ?? ''), normalize(temp));
if (root) {
  assert.match(normalize(root), /^d:\/tmp\/omp-choice-[a-z0-9]+$/);
  assert.equal(normalize(process.cwd()), normalize(root));
  const [, , worker, url, token, nonce, evidence, previousWorker] = process.argv;
  assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
  await captureInIsolation({ root, worker, previousWorker, url, token, nonce, evidence });
} else {
  try { await main(); } catch { console.error('首选实验无法加载已配置的回环供应商或启动验收。'); process.exitCode = 1; }
}
