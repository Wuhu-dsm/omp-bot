/** E 单元：真实编译 Worker 的 find/web_search 声明、审批、结果与冷读。 */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { newRuntime, setup, cleanup, until, tool, reply } from '../../../../../scripts/verify-s15-jobs-runtime.mjs';
import { addJudgeRoute, discoverSearchProviders } from './search-providers.mjs';
import { assertWorker, samePath, tempBase } from '../../../../../scripts/verification-platform.mjs';

const [candidate, suite = 'all'] = process.argv.slice(2);
assert(candidate && ['all', 'find', 'web'].includes(suite), '提供候选二进制及 all / find / web');
for (const dir of ['TEMP', 'TMP', 'TMPDIR']) assert.ok(samePath(process.env[dir], tempBase));
assert.equal(Bun.version, '1.4.5');
const executable = assertWorker(candidate);
const hash = new Bun.CryptoHasher('sha256');
for await (const chunk of Bun.file(executable).stream()) hash.update(chunk);
// 首个隔离场景会清空非系统环境变量，供应商和复核策略须在此之前一次性取定。
const routes = await discoverSearchProviders(suite !== 'web');
const verifyPassages = suite !== 'web' && process.env.OMP_S15_FIND_VERIFY === '1';
const report = { sdk: '19.6.1', bun: Bun.version, candidateSha256: hash.digest('hex'),
  providers: routes.evidence, verifyPassages, cases: [] };
const output = resolve(import.meta.dir, '../../../../../out/m2-s1.5/unit-e', `search-${suite}.json`);
await mkdir(dirname(output), { recursive: true });
const publicQuery = 'Bun JavaScript runtime';
const domains = /https:\/\/news\.ycombinator\.com\/item\?id=\d+/g;
const unavailable = /(?:credentials?|api key|providers\.webKeyless|no web search model configured)/i;
const httpError = /(?:\b503\b|service unavailable)/i;
const deniedError = /(?:denied|拒绝|不允许)/i;
const knownErrors = /(?:\b[45]\d\d\b|timed out|timeout|connection reset|ECONNRESET|unable to connect|certificate|no results|no sources|no renderable|network|bad response|parsing|captcha|blocked|forbidden)/gi;
const actions = { find: '语义搜索代码', web_search: '搜索网页' };

/** 仅保留白名单事实；错误文本/抓包/供应商正文不进入证据文件。 */
function evidenceError(error) {
  return { kind: error?.name ?? 'Error', code: /^[A-Z0-9_]+$/.test(error?.code) ? error.code : undefined,
    checkpoint: error?.stack?.match(/search-(?:gate|providers)\.mjs:\d+:\d+/)?.[0] };
}

function requestText(result) {
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return result.filter(row => row.type === 'text').map(row => row.text).join('\n');
  return '';
}

async function capability(runtime, state, ev, name, active, reason) {
  const snapshot = await runtime.facade.getSessionCapabilities('search');
  assert.equal(snapshot.status, 'ready');
  assert.equal(snapshot.ompVersion, '19.6.1');
  assert.equal(snapshot.sessionInstanceId, state.sessionInstanceId);
  const item = snapshot.capabilities.find(row => row.name === name && row.surface === 'top_level');
  const denial = snapshot.denials.find(row => row.name === name && row.surface === 'top_level');
  ev.capability = { enabled: item?.enabled ?? false, advertised: item?.advertised ?? 'absent', source: item?.source, denial: denial?.reason };
  assert.equal(item?.enabled ?? false, active);
  if (active) assert.equal(item.source, 'builtin');
  else assert.equal(denial?.reason, reason);
}

async function exercise(runtime, ev, state, { name, args, choice = 'once', verify, outbound }) {
  const index = runtime.events.length;
  const from = runtime.provider.calls.length;
  const step = args && { ...tool(name, args), intent: 'Verify native search' };
  const pending = runtime.send('search', '执行当前单元工具验收。', step ? [step, reply()] : [reply()],
    { permission: 'always-ask-cached' });
  const own = () => runtime.events.slice(index).filter(event => event.tabId === 'search');
  const session = () => own().filter(row => row.kind === 'session_event').map(row => row.event);
  await runtime.requests(from + 1, '模型未收到工具声明');
  const firstRequest = runtime.provider.calls[from];
  const declared = firstRequest.tools?.find(schema => schema.function.name === name);
  ev.request = { declarations: firstRequest.tools?.map(schema => schema.function.name), schema: declared?.function.parameters.required };
  assert.equal(!!declared, !!args);
  let callId;
  const asksApproval = !!args && choice !== 'implicit';
  if (asksApproval) {
    const ui = await until('应收到当前工具审批', () => own().find(row => row.kind === 'ui_request' && row.request.meta?.approval), Boolean, 7500);
    const start = session().find(row => row.type === 'tool_start');
    callId = ui.request.meta.toolCallId;
    ev.approval = { tool: ui.request.meta.toolName, callId, queryVisible: ui.request.message?.includes(args.query) ?? false,
      pathVisible: !args.path || ui.request.message?.includes(args.path) === true, choice,
      onceOffered: ui.request.options?.includes('仅允许这一次'), sameEpoch: ui.runtimeEpoch === runtime.tab('search').runtimeEpoch,
      awaitingResult: !session().some(row => row.type === 'tool_end'), endpointRequestsBefore: outbound?.length };
    const expected = ev.approval;
    assert.equal(ui.request.title, `允许${actions[name]}？`);
    assert.equal(expected.tool, name);
    assert.ok(callId && callId === start?.toolCallId);
    assert.equal(start.payload.query, args.query);
    assert.ok(expected.sameEpoch && expected.awaitingResult && expected.queryVisible && expected.pathVisible && expected.onceOffered);
    if (outbound) assert.equal(outbound.length, 0);
    assert(!ui.request.meta.safetyChecks);
    assert.equal(runtime.facade.respondUi(ui.requestId, { cancelled: false, value: choice === 'once' ? '仅允许这一次' : '拒绝' }), true);
  }
  const completed = await pending;
  const requests = runtime.provider.calls.slice(from);
  const activity = session().filter(row => row.type === 'tool_start' || row.type === 'tool_end');
  if (args && !asksApproval) {
    callId = activity[0]?.toolCallId;
    assert.ok(callId);
    assert.equal(activity[0].payload.query, args.query);
    ev.approval = { choice, callId };
  }
  const settlements = session().filter(row => row.type === 'agent_end');
  const includesTool = requests.map(request => request.tools?.some(schema => schema.function.name === name) ?? false);
  const result = requests.at(-1)?.messages.findLast(message => message.role === 'tool' && message.tool_call_id === callId);
  Object.assign(ev.request, { turns: requests.length, includesTool, modelResult: !!result });
  ev.activity = activity.map(row => ({ type: row.type, callId: row.toolCallId, tool: row.toolName,
    isError: row.isError, denied: row.payload?.denied }));
  ev.settlements = settlements.length;
  assert.equal(completed.completed, true);
  assert.deepEqual(includesTool, args ? [true, true] : [false]);
  assert.ok(!ev.request.declarations.includes('ls'));
  assert.equal(settlements.length, 1);
  const end = activity.at(-1);
  if (args) {
    assert.deepEqual(activity.map(row => row.type), ['tool_start', 'tool_end']);
    assert.ok(activity.every(row => row.toolName === name && row.toolCallId === callId));
    assert.ok(result);
  } else {
    assert.deepEqual(activity, []);
    assert(!own().some(row => row.kind === 'ui_request' && row.request.meta?.approval));
  }
  assert.equal(own().filter(row => row.kind === 'ui_request' && row.request.meta?.approval).length, asksApproval ? 1 : 0);
  const anchor = settlements[0].settlement?.anchorId;
  assert.ok(anchor);
  await runtime.facade.sleepTab('search');
  const before = await readFile(state.sessionFile);
  const beforeCalls = runtime.provider.calls.length;
  const beforeOutbound = outbound?.length;
  const entry = (await runtime.facade.readColdTranscript(state.sessionFile)).find(row => row.entryId === anchor);
  const cold = entry?.recording?.activities.filter(row => row.event?.type === 'tool_start' || row.event?.type === 'tool_end').map(row => row.event);
  ev.cold = { sameActivity: Bun.deepEquals(cold, activity, true), activeWorkers: runtime.facade.getActiveWorkerCount(),
    requests: runtime.provider.calls.length - beforeCalls, outboundRequests: outbound && outbound.length - beforeOutbound,
    unchanged: before.equals(await readFile(state.sessionFile)) };
  assert.ok(ev.cold.sameActivity && ev.cold.unchanged);
  assert.equal(ev.cold.activeWorkers, 0);
  assert.equal(ev.cold.requests, 0);
  if (outbound) assert.equal(ev.cold.outboundRequests, 0);
  if (verify) await verify(requestText(result?.content), end, before);
}

const settingsFor = ({ find = 'off', web = false, judge = 'localtest/offline-fast', search = 'web/brave',
  fallbacks = [], keyless = false, endpoint, promptWeb = web, verifyModel } = {}) => ({
  find: { enabled: find, timeoutMs: 22_000, ...(verifyModel && { verifyModel }) }, web_search: { enabled: web },
  ...(promptWeb ? { tools: { approval: { web_search: 'prompt' } } } : {}),
  modelRoles: { judge, web: search }, retry: { enabled: false, fallbackChains: { judge: [], web: fallbacks } },
  providers: { webKeyless: keyless, webSearchTimeoutSeconds: 5 },
  ...(endpoint ? { searxng: { endpoint } } : {}),
});

async function run(name, config, execute, { beforeSetup, blocked } = {}) {
  const ev = { name, status: 'blocked', events: [] };
  report.cases.push(ev);
  if (blocked) ev.blocker = blocked;
  else {
    const runtime = newRuntime(ev);
    let dependency;
    try {
      dependency = await beforeSetup?.(ev);
      await setup(runtime, executable, { settings: settingsFor({ ...config, endpoint: dependency?.url.origin }) });
      process.env.PI_NO_TITLE = '1';
      const result = await execute(runtime, ev);
      ev.status = result === 'blocked' ? 'blocked' : 'passed';
    } catch (error) {
      ev.status = 'failed';
      ev.error = evidenceError(error);
    } finally {
      await dependency?.stop(true);
      try {
        const errors = await cleanup(runtime);
        if (errors.length) {
          ev.status = 'failed';
          ev.cleanupErrors = errors.map(evidenceError);
        }
      } catch (error) {
        ev.status = 'failed';
        ev.cleanupErrors = [evidenceError(error)];
      }
    }
  }
  await Bun.write(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`${name}: ${ev.status}${ev.error?.checkpoint ? ` (${ev.error.checkpoint})` : ''}`);
}

const absent = (name, reason, route, native = false) => async (runtime, ev) => {
  const trace = route && [];
  const server = route && await addJudgeRoute(runtime.root, route, native, trace);
  if (trace) ev.judge = trace;
  try {
    const state = await runtime.addTab('search');
    await capability(runtime, state, ev, name, false, reason);
    await exercise(runtime, ev, state, { name, outbound: trace });
    if (trace) assert.equal(trace.length, 0);
  } finally {
    await server?.stop(true);
  }
};

function runningFind(mode, choice, route, verifier) {
  return async (runtime, ev) => {
    ev.judge = [];
    const server = route && await addJudgeRoute(runtime.root, route, mode === 'native', ev.judge);
    let verifyServer;
    try {
      if (verifier) verifyServer = await addJudgeRoute(runtime.root, verifier, false, ev.judge);
      const state = await runtime.addTab('search');
      const cwd = join(runtime.root, 'search', 'src');
      const mark = `verify_${crypto.randomUUID().slice(0, 8)}`;
      await mkdir(join(cwd, 'nested'), { recursive: true });
      await Promise.all([
        Bun.write(join(cwd, 'probe.ts'), 'export function checksum(input: string) { return input.length; }\n'),
        Bun.write(join(cwd, 'nested', 'probe.ts'), `// ${mark}\nexport function checksum(input: string) { return new TextEncoder().encode(input).byteLength; }\n`),
      ]);
      const args = { query: `Find the checksum function that measures UTF-8 byte length near ${mark}, not the one measuring JavaScript code units.`,
        grep_keywords: [mark, 'checksum', 'TextEncoder', 'byteLength'], path: 'src' };
      await capability(runtime, state, ev, 'find', true);
      await exercise(runtime, ev, state, { name: 'find', args, choice, outbound: ev.judge, verify(text, end, bytes) {
        ev.findResult = { verifiedNestedFile: /^src[/\\]nested[/\\]probe\.ts {2}\d+\.\d+ {2}\d+ lines judged/m.test(text),
          verifiedDecoy: /^src[/\\]probe\.ts {2}\d+\.\d+ {2}\d+ lines judged/m.test(text),
          journaledFindUses: bytes.toString().split('\n').filter(line => line.includes('"model_usage"') && line.includes('"purpose":"find"')).length };
        if (choice === 'deny') {
          assert.ok(end.isError && end.payload.denied && deniedError.test(text));
          assert.equal(ev.judge.length, 0);
          return;
        }
        const accepted = ev.judge.filter(row => row.status === 200);
        if (!accepted.length) {
          ev.blocker = 'eligible-judge-did-not-answer';
          return;
        }
        const native = accepted.filter(row => row.phase === 'native-judgment');
        if (mode === 'native') assert.ok(native.length > 0);
        if (route.api === 'typesafe') {
          assert.ok(native.every(row => row.questions > 0 && row.questions === row.answers && row.matched));
        }
        if (verifier) {
          // 两个同名文件进入原生文件名和摘要判断；只有第三阶段允许使用独立的正文复核模型。
          assert.equal(native.length, 2);
          assert.ok(native.every(row => row.questions === 2));
          assert.equal(accepted.length, ev.judge.length);
          assert.ok(accepted.length > 2 && accepted.slice(2).every(row => row.phase === 'prompted-judgment'));
          assert.equal(ev.findResult.journaledFindUses, accepted.length);
        }
        assert.equal(end.isError, false);
        assert.ok(ev.findResult.verifiedNestedFile && !ev.findResult.verifiedDecoy && ev.findResult.journaledFindUses > 0);
      } });
      if (ev.blocker) return 'blocked';
    } finally {
      await verifyServer?.stop(true);
      await server?.stop(true);
    }
  };
}

async function runningWeb(runtime, ev, expectation, choice = expectation === 'deny' ? 'deny' : 'once') {
  const state = await runtime.addTab('search');
  await capability(runtime, state, ev, 'web_search', true);
  const args = { query: expectation === 'live' ? `site:news.ycombinator.com ${publicQuery}` : publicQuery, limit: 3 };
  await exercise(runtime, ev, state, { name: 'web_search', args, outbound: ev.requests, choice,
    verify(text, end) {
      const desktop = end.payload.text ?? '';
      ev.search = { modelSourceCount: new Set(text.match(domains)).size, desktopSourceCount: new Set(desktop.match(domains)).size,
        sameText: text === desktop, errorText: /^Error:/i.test(text), credentialError: unavailable.test(text),
        http503: httpError.test(text), providerErrors: [...new Set(text.match(knownErrors) ?? [])].slice(0, 10), desktopError: end.isError };
      if (expectation === 'deny') {
        assert.ok(end.isError && end.payload.denied && deniedError.test(text));
        assert.deepEqual(ev.requests, []);
      } else if (expectation === 'live') {
        if (ev.search.modelSourceCount === 0) {
          ev.blocker = ev.search.errorText ? 'live-provider-rejected-request' : 'no-public-search-sources-returned';
          assert.ok(!desktop.match(domains)?.length);
          return;
        }
        assert.ok(!end.isError && ev.search.desktopSourceCount > 0);
      } else {
        assert.ok(ev.search.errorText && ev.search.sameText);
        if (expectation === 'credentials') {
          assert.ok(ev.search.credentialError && !ev.search.http503);
        } else {
          assert.ok(ev.search.http503);
          assert.deepEqual(ev.requests, [{ method: 'GET', path: '/search', exactQuery: true, authPresent: false }]);
        }
        assert.equal(end.isError, true);
      }
    } });
  if (ev.blocker) return 'blocked';
}

/** 真实原生 SearXNG 客户端 → HTTP 503；只注入错误，不提供任何替代查询结果。 */
function failingEndpoint(ev) {
  ev.requests = [];
  return Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
    const url = new URL(request.url);
    ev.requests.push({ method: request.method, path: url.pathname, exactQuery: url.searchParams.get('q') === publicQuery,
      authPresent: request.headers.has('authorization') });
    return new Response('Service unavailable', { status: 503 });
  } });
}

if (suite !== 'web') {
  const onlineJudge = 's15onlinejudge/cn:deepseek-v4-flash';
  const nativeJudge = `s15nativejudge/${routes.nativeModel}`;
  const online = routes.chatRoute && onlineJudge;
  await run('find-auto-nonnative', { find: 'auto', judge: online }, absent('find', 'sdk_unregistered', routes.chatRoute));
  await run('find-on-nonnative-denied', { find: 'on', judge: online }, runningFind('online', 'deny', routes.chatRoute));
  await run('find-off', { find: 'off', judge: routes.nativeRoute ? nativeJudge : online },
    absent('find', 'user_disabled', routes.nativeRoute ?? routes.chatRoute, !!routes.nativeRoute));
  await run('find-on-nonnative-live', { find: 'on', judge: onlineJudge },
    runningFind('online', 'once', routes.chatRoute), { blocked: !routes.chatRoute && 'workbuddy-chat-model-unavailable' });
  await run('find-auto-native-live', { find: 'auto', judge: nativeJudge, verifyModel: verifyPassages && onlineJudge },
    runningFind('native', 'once', routes.nativeRoute, verifyPassages && routes.chatRoute),
    { blocked: !routes.nativeRoute ? 'no-authorized-native-judge' : verifyPassages && !routes.chatRoute && 'workbuddy-chat-model-unavailable' });
}
if (suite !== 'find') {
  await run('web-search-off', {}, absent('web_search', 'user_disabled'));
  await run('web-search-missing-credentials', { web: true }, (r, e) => runningWeb(r, e, 'credentials'));
  const searxng = { web: true, search: 'web/searxng', keyless: true };
  await run('web-search-denied', searxng, (r, e) => runningWeb(r, e, 'deny'), { beforeSetup: failingEndpoint });
  await run('web-search-service-error', searxng, (r, e) => runningWeb(r, e, 'service'), { beforeSetup: failingEndpoint });
  await run('web-search-default-read-tier', { ...searxng, promptWeb: false },
    (r, e) => runningWeb(r, e, 'service', 'implicit'), { beforeSetup: failingEndpoint });
  await run('web-search-live-public', { web: true, search: 'web/hackernews', keyless: true,
    fallbacks: ['web/duckduckgo', 'web/mojeek'] }, (r, e) => runningWeb(r, e, 'live'),
  { blocked: !routes.keylessAllowed && 'existing-account-policy-disallows-keyless-search' });
}
if (report.cases.some(row => row.status !== 'passed')) process.exitCode = 1;
