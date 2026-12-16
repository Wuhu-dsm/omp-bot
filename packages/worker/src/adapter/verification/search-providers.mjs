/** 只探查已授权服务；供应商密钥留在当前进程内，不落盘、不传给测试 Worker。 */
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const decisionModel = 'gpt-6-luna';
const chatModel = 'cn:deepseek-v4-flash';
const nativeAccount = /^(?:openai|openrouter|google|typesafe|liquid|commandcode|github-copilot|cloudflare-workers-ai)$/;
const searchAccount = /^(?:brave|exa|tavily|kagi|perplexity|jina|firecrawl|parallel|searxng)$/;

async function sourceSettings(dir) {
  for (const name of ['config.yml', 'config.yaml']) {
    const file = Bun.file(join(dir, name));
    if (await file.exists()) return Bun.YAML.parse(await file.text()) ?? {};
  }
  return {};
}

async function configuredAccounts(dir) {
  const file = Bun.file(join(dir, 'agent.db'));
  if (!await file.exists()) return { inspected: false, databasePresent: false };
  // 只检查已 checkpoint 的数据库页；内存副本不附加 WAL，也不会打开个人目录的 SQLite 连接。
  try {
    const snapshot = new Uint8Array(await file.arrayBuffer());
    const wal = snapshot[18] === 2 && snapshot[19] === 2;
    if (wal) snapshot[18] = snapshot[19] = 1;
    using db = new Database(snapshot, { readonly: true });
    const rows = db.query('SELECT DISTINCT provider FROM auth_credentials WHERE disabled_cause IS NULL').all();
    return { inspected: true, databasePresent: true, checkpointOnly: wal,
      nativeProviderCount: rows.filter(row => nativeAccount.test(row.provider)).length,
      searchProviderCount: rows.filter(row => searchAccount.test(row.provider)).length,
      geminiCloudCode: rows.some(row => row.provider === 'google-ai-ultra') };
  } catch {
    return { inspected: false, databasePresent: true };
  }
}

function transportCode(error) {
  return /^(?:E[A-Z0-9_]+|TimeoutError|AbortError)$/.test(error?.code ?? error?.name)
    ? error.code ?? error.name : 'transport_error';
}

/** 直接验证原生协议，不用 Chat Completions 的成功推断 Decisions 可用。 */
async function probe(route) {
  const summary = {};
  for (const [path, data] of [['models'], ['decisions', {
    model: decisionModel, input: 'Bun is a JavaScript runtime.',
    questions: [{ type: 'predicate', name: 'runtime', instructions: 'Does the input identify Bun as a JavaScript runtime?' }],
  }]]) {
    try {
      const response = await route.fetch(path, data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) });
      const body = await response.json().catch(() => undefined);
      summary[path] = { status: response.status };
      const code = body?.error?.code ?? body?.code;
      if (['model_not_found', 'invalid_request_error', 'unknown_route', 'not_found', 'no_healthy_account'].includes(code)) {
        summary[path].code = code;
      }
      if (path === 'models' && Array.isArray(body?.data)) {
        summary.models.count = body.data.length;
        summary.models.chatModel = body.data.some(model => model.id === chatModel);
        summary.models.nativeCandidates = body.data.filter(model => /decision|clef|jev|luna|liquid/i.test(model.id)).length;
      }
      if (path === 'decisions') summary.decisions.nativeAnswer = response.ok && body?.answers?.some?.(
        answer => answer.name === 'runtime' && answer.type === 'predicate' && typeof answer.probability === 'number') === true;
    } catch (error) {
      summary[path] = { transport: transportCode(error) };
    }
  }
  return summary;
}

function makeRoute(base, token, loopbackOnly = false) {
  if (typeof token !== 'string' || !token || typeof base !== 'string') return;
  const url = URL.parse(base);
  if (!url || url.username || url.password || url.search || url.hash) return;
  const loopback = ['127.0.0.1', 'localhost'].includes(url.hostname);
  if (loopbackOnly && (!loopback || url.port !== '7863')) return;
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) return;
  const prefix = url.href.replace(/\/$/, '');
  return { fetch(path, { method = 'GET', body } = {}) {
    return fetch(`${prefix}/${path}`, { method, body, redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'accept-encoding': 'identity' } });
  } };
}

/** 可选本地原生决策服务器；只放行回环地址，不向它转交任何已配置的供应商凭据。 */
async function localSystemOne(port) {
  assert.match(port, /^[1-9]\d{0,4}$/);
  const base = `http://127.0.0.1:${port}/v1`;
  const options = { redirect: 'error', signal: AbortSignal.timeout(5000) };
  const response = await fetch(`${base}/models`, options);
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.length, 1);
  const model = data[0].id;
  assert.match(model, /^[\w.-]{1,80}$/, '请给本地决策模型指定不包含路径的别名');
  return { model, api: 'typesafe', fetch(path, { method, body }) {
    assert.equal(path, 'systemone');
    return fetch(`${base}/${path}`, { method, body, headers: { 'content-type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(20_000) });
  } };
}

export async function discoverSearchProviders(probeJudge = true) {
  const dir = process.env.OMP_BOT_AGENT_DIR ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.omp', 'agent');
  const file = Bun.file(join(dir, 'models.yml'));
  const source = await file.exists() ? Bun.YAML.parse(await file.text())?.providers?.workbuddy : undefined;
  const settings = await sourceSettings(dir);
  const keylessAllowed = settings.providers?.webKeyless !== false;
  const web = { keylessAllowed, configuredAccounts: await configuredAccounts(dir) };
  if (!probeJudge) return { evidence: { web }, keylessAllowed };
  const workbuddy = makeRoute(source?.baseUrl, source?.apiKey, true);
  const systemOne = process.env.OMP_S15_SYSTEMONE_PORT && await localSystemOne(process.env.OMP_S15_SYSTEMONE_PORT);
  const openai = !systemOne && makeRoute(process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1', process.env.OPENAI_API_KEY);
  const [workbuddyProbe, openaiProbe] = await Promise.all([workbuddy && probe(workbuddy), openai && probe(openai)]);
  const nativeRoute = systemOne || (workbuddyProbe?.decisions.nativeAnswer ? workbuddy : openaiProbe?.decisions.nativeAnswer ? openai : undefined);
  return { nativeRoute, nativeModel: systemOne?.model ?? decisionModel,
    chatRoute: workbuddyProbe?.models.chatModel ? workbuddy : undefined, keylessAllowed,
    evidence: { workbuddy: workbuddyProbe ?? { configured: false }, openai: openaiProbe || { probed: false },
      systemOne: systemOne ? { model: systemOne.model, api: systemOne.api, loopback: true } : undefined, web } };
}

/** 测试模型控制主轮，真实判断请求通过只放行模型协议子路径的回环转发。 */
export async function addJudgeRoute(root, route, native, trace) {
  const systemOne = route.api === 'typesafe';
  const path = systemOne ? 'systemone' : native ? 'decisions' : 'chat/completions';
  const provider = native ? 's15nativejudge' : 's15onlinejudge';
  const model = native ? route.model ?? decisionModel : chatModel;
  const api = native ? route.api ?? 'openai-decisions' : 'openai-completions';
  const ephemeralToken = randomUUID();
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 15, async fetch(request) {
    const routePath = new URL(request.url).pathname;
    if (request.headers.get('authorization') !== `Bearer ${ephemeralToken}`) return new Response(null, { status: 403 });
    if (request.method === 'GET' && routePath === '/v1/models') return Response.json({ data: [{ id: model }] });
    if (request.method !== 'POST' || routePath !== `/v1/${path}` || trace.length >= 12) return new Response(null, { status: 403 });
    const body = await request.text();
    const decoded = JSON.parse(body);
    if (decoded.model !== model) return new Response(null, { status: 403 });
    const row = { api, model, phase: native ? 'native-judgment' : decoded.messages?.length === 1 ? 'single-message' : 'prompted-judgment',
      questions: decoded.questions ? Object.keys(decoded.questions).length : undefined };
    trace.push(row);
    try {
      const response = await route.fetch(path, { method: 'POST', body });
      row.status = response.status;
      if (systemOne && response.ok) {
        const result = await response.clone().json();
        row.answers = Object.keys(result.answers ?? {}).length;
        row.matched = Object.entries(decoded.questions).every(([id, question]) => result.answers?.[id]?.type === question.type);
        row.inputTokens = result.usage?.input_tokens;
      }
      return response;
    } catch (error) {
      row.transport = transportCode(error);
      return new Response(null, { status: 502 });
    }
  } });
  const file = join(root, 'agent', 'models.yml');
  try {
    const config = await Bun.file(file).json();
    config.providers[provider] = { api, baseUrl: systemOne ? server.url.origin : `${server.url.origin}/v1`, apiKey: ephemeralToken,
      authHeader: true, models: [{ id: model, name: '验收判断模型', ...(native ? { kind: 'judge' } : {}) }] };
    await Bun.write(file, JSON.stringify(config));
    return server;
  } catch (error) {
    await server.stop(true);
    throw error;
  }
}
