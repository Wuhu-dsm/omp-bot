/** 为单个场景配置真实桌面、离线注册表、隔离目录和可脱敏的验收证据。 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { failureKind, sampleFailure } from './s2-diagnostics.mjs';
import { ownS2Daemon, reclaimImeLogs, removeS2Root } from './s2-profile-cleanup.mjs';

const temp = 'D:/tmp';
const repo = resolve(import.meta.dirname, '../../..');
const environment = { HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
  XDG_CONFIG_HOME: 'xdg-config', XDG_CACHE_HOME: 'xdg-cache', XDG_DATA_HOME: 'xdg-data', XDG_STATE_HOME: 'xdg-state',
  XDG_RUNTIME_DIR: 'runtime', BUN_INSTALL_CACHE_DIR: 'bun-cache', OMP_AGENT_DIR: 'agent',
  PI_CODING_AGENT_DIR: 'agent', OMP_BOT_AGENT_DIR: 'agent', PI_NATIVES_DIR: 'natives' };
const timeout = 100000;

/** 失败消息仅由固定场景断言组成，不透传 Playwright、上游或模型正文。 */
export class GateError extends Error {
  constructor(message, status = '失败') {
    super(message);
    this.status = status;
  }
}

/** 断言可视行为；不把原始事件或请求放进报错。 */
export function check(condition, message) {
  if (!condition) throw new GateError(message);
}

/** 短轮询只读 DOM/事件直到状态到达；绝不补发请求。 */
export async function until(test, message, limit = timeout) {
  const deadline = Date.now() + limit;
  do {
    const value = await test();
    if (value) return value;
    await delay(40);
  } while (Date.now() < deadline);
  throw new GateError(message);
}

/** 与现有验收一致，普通审批之外的供应商安全检查永远只报告阻塞。 */
export function isProviderSafety(request) {
  const { meta, title, message, options } = request;
  return Boolean(meta?.safetyChecks || /provider.{0,28}safety|供应商.{0,12}安全检查|disable.{0,20}safety/i
    .test([title, message, ...(options ?? [])].join('\n')));
}

async function startRelay(bun, agent, modelOptions, report) {
  const executable = fileURLToPath(new URL('./s2-relay.mjs', import.meta.url));
  const proc = spawn(bun, ['--no-env-file', executable, agent, JSON.stringify(modelOptions)], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  let ready, failure, stopped = false;
  const requests = report.requests;
  const byId = new Map();
  const exited = new Promise(done => proc.once('close', done));
  void exited.then(code => { if (!stopped) failure ??= `转发进程异常退出（${code ?? '信号'}）`; });
  proc.on('error', () => { failure = '无法启动转发进程'; });
  proc.stdin.on('error', () => { /* 启动和退出错误由 close 报告。 */ });
  createInterface({ input: proc.stdout }).on('line', line => {
    let row;
    try { row = JSON.parse(line); } catch { return; }
    if (row.type === 'ready') ready = row;
    else if (row.type === 'relay-failed') failure = row.phase;
    else if (row.type === 'discovery') report.discovery = row.status;
    else if (row.type === 'catalog') report.catalog++;
    else if (row.type === 'request') {
      const { type, ...trace } = row;
      byId.set(trace.id, trace);
      requests.push(trace);
    } else if (row.type === 'forwarded') {
      const trace = byId.get(row.id);
      if (trace) Object.assign(trace, { forwardedHash: row.hash, dispatchedAt: row.dispatchedAt,
        ...(row.maxTokens !== undefined && { forwardedMaxTokens: row.maxTokens }) });
    } else if (row.type === 'aborted') {
      const trace = byId.get(row.id);
      if (trace) Object.assign(trace, { status: 'aborted', abortedAt: row.at });
    } else if (row.type === 'response') {
      const trace = byId.get(row.id);
      if (trace) Object.assign(trace, { http: row.status, fault: row.fault, headersAt: row.headersAt });
    } else if (row.type === 'stream-terminal') {
      const trace = byId.get(row.id);
      if (trace) trace.terminal = { kind: row.kind, at: row.at, usage: row.usage };
    } else if (row.type === 'stream-end') {
      const trace = byId.get(row.id);
      if (trace) {
        trace.end = row.at;
        if (Object.hasOwn(row, 'usage')) trace.usage = row.usage;
      }
    }
  });
  const close = async () => {
    stopped = true;
    proc.stdin.end();
    const controller = new AbortController();
    try {
      await Promise.race([exited, delay(5000, undefined, { signal: controller.signal }).then(() => proc.kill())]);
      await exited;
    } finally { controller.abort(); }
  };
  try {
    await until(() => {
      if (failure) throw new GateError(failure, report.discovery === 429 ? '供应商限流' : '环境阻塞');
      return ready;
    }, '限时内未启动真实模型转发', 18000);
    return { provider: ready.provider, close, check() {
      if (failure) throw new GateError(failure, '环境阻塞');
      if (requests.some(row => row.http === 429 && !row.fault)) throw new GateError('真实供应商限流', '供应商限流');
      if (requests.some(row => row.http === 503 && row.fault === 'no_healthy_account')) {
        throw new GateError('真实供应商没有健康账户', '供应商不可用');
      }
      check(!requests.some(row => row.http !== undefined && row.http !== 200 && row.fault !== '预定限流'),
        '发现意外模型请求或实际模型请求失败');
    } };
  } catch (error) { await close(); throw error; }
}

function assertShotSafe(text) {
  check(!/[a-z]:[\\/]Users[\\/]|Bearer\s+(?!\s|\[REDACTED\])\S+|(?:api[_-]?key|authorization)\s*[:=]\s*(?!\s|\[REDACTED\])\S+/i.test(text),
    '截图含未脱敏的配置值或用户路径');
}

function isolate(root) {
  const previous = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (/^(?:pi_|omp_|bun_|.*(?:api[_-]?key|token|secret|password|authorization)|bash_env|env$|node_options$|https?_proxy$|all_proxy$)/i.test(key)) {
      delete process.env[key];
    }
  }
  for (const [key, dir] of Object.entries(environment)) process.env[key] = join(root, dir);
  Object.assign(process.env, { PI_NO_TITLE: '1', PI_NOTIFICATIONS: 'off', PI_NO_PTY: '1', PI_AUTH_NO_BORROW: '1', NO_COLOR: '1' });
  return () => {
    for (const key of Object.keys(process.env)) if (!Object.hasOwn(previous, key)) delete process.env[key];
    Object.assign(process.env, previous);
  };
}

/** 串行运行独立场景；可冷重开相同 profile，但不能恢复业务状态或合成模型回复。 */
export async function runCase(name, spec) {
  const report = { name, status: '失败', phase: '隔离配置', requests: [], catalog: 0, checks: [], evidence: [], screenshots: [] };
  let root, output, relay, win, daemon, restoreEnv, shot;
  try {
    const bun = process.env.OMP_S2_BUN ?? process.env.OMP_S15_BUN;
    if (!(bun && isAbsolute(bun) && ['TEMP', 'TMP', 'TMPDIR'].every(key => process.env[key] === temp))) {
      throw new GateError('请设置 OMP_S2_BUN 为 Bun 绝对路径，TEMP、TMP、TMPDIR 为 D:/tmp', '环境阻塞');
    }
    for (const artifact of ['dist/worker/omp-bot-worker.exe', 'apps/desktop/dist/main.cjs', 'apps/desktop/dist/renderer/index.html']) {
      if (!(await stat(join(repo, artifact)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      }))?.isFile()) throw new GateError('缺少正式桌面或 Worker 产物', '环境阻塞');
    }
    root = await mkdtemp(join(temp, 'omp-s2-desktop-live-'));
    const agent = join(root, 'agent');
    const workspace = join(root, '主项目');
    const other = join(root, '对照项目');
    const nested = join(workspace, '子目录');
    const inherited = join(workspace, '继承目录');
    const linked = join(root, '链接项目');
    const outside = join(root, '边界文件');
    const primaryModel = spec.model ?? process.env.OMP_S2_MODEL ?? process.env.OMP_M0_MODEL_ID ?? 'cn:deepseek-v4.1-flash';
    const alternateModel = process.env.OMP_S2_ALT_MODEL ?? 'cn:deepseek-v4-pro';
    const model = spec.swapModels ? alternateModel : primaryModel;
    const alternate = spec.swapModels ? primaryModel : alternateModel;
    const models = spec.alternate ? [model, alternate] : [model];
    check(new Set(models).size === models.length, '主模型和对照模型必须是两个真实 ID');
    const nonce = randomBytes(8).toString('hex');
    const marks = Object.fromEntries((spec.marks ?? []).map(key => [key, `S2_${key.toUpperCase()}_${nonce}`]));
    const faults = spec.faults ?? [];
    check(faults.every(fault => Object.hasOwn(marks, fault.mark) && Number.isSafeInteger(fault.count) && fault.count > 0),
      '网络故障没有唯一随机标记或有限次数');
    output = join(repo, 'out/m2-s2/live', `${name}-${nonce}`);
    const workspaces = spec.defaultProject === 'linked' ? [linked, workspace] :
      spec.definitionScopes ? [nested, inherited, workspace, other] : [workspace, other];
    await Promise.all([...new Set([...Object.values(environment), 'profile'].map(dir => join(root, dir))
      .concat([output, ...workspaces, outside, join(agent, 'agents')]))].map(path => mkdir(path, { recursive: true })));
    report.phase = '回收已移交的隔离输入法日志';
    report.cleanupRecovery = await reclaimImeLogs(temp);
    report.phase = '隔离配置';
    await writeFile(join(root, 'profile', 'preferences.json'), JSON.stringify({ workspaces, recentProject: workspaces[0] }));
    const settings = { modelRoles: { default: `workbuddy/${model}` }, defaultThinkingLevel: 'off',
      skills: { enabled: false }, rules: { enabled: false }, memory: { backend: 'off' },
      startup: { setupWizard: false, showSplash: false, checkUpdate: false }, composer: { predictions: false },
      magicKeywords: { enabled: false }, async: { widgets: false }, retry: { enabled: false, modelFallback: false },
      title: { refreshAfterPrompts: 0, refreshOnReplan: false }, notifications: { enabled: false },
      lsp: { enabled: false }, web_search: { enabled: false }, generate_image: { enabled: false },
      ...spec.settings,
    };
    if (spec.omitWidgets) delete settings.async.widgets;
    await writeFile(join(agent, 'config.yml'), JSON.stringify(settings));
    report.phase = '真实供应商回环';
    const budget = spec.budget ?? 28;
    if (spec.magic) report.limits = { requests: budget, maxTokensPerRequest: spec.magic.maxTokens,
      maxBytesPerRequest: spec.magic.maxBytes, endpoint: '本机已登记供应商 /chat/completions' };
    check(spec.outputLimit === undefined || Number.isSafeInteger(spec.outputLimit) && spec.outputLimit > 0 && !spec.magic,
      '仅独立非 B 场景可指定正整数输出上限');
    relay = await startRelay(bun, agent, { models, marks, faults, budget, offline: !!spec.offline,
      magic: spec.magic, outputLimit: spec.outputLimit, inputMedia: spec.inputMedia,
      overview: spec.overview && { nativeOffModel: spec.overview.nativeSmolOff && alternate === 'cn:deepseek-v4.1-flash'
        ? alternate : undefined } }, report);
    restoreEnv = isolate(root);
    report.phase = '取得独立 SDK 守护目录';
    daemon = await ownS2Daemon(bun, root);
    process.env.OMP_DAEMON_DIR = daemon.directory;
    if (!process.argv.includes('--live')) process.argv.push('--live');
    const { openWindow } = await import('./desktop.mjs');
    const ctx = {
      root, output, agent, workspace, other, nested, inherited, linked, outside, model, alternate, marks, provider: relay.provider, report,
      get win() { return win; }, get page() { return win.page; }, get requests() { return report.requests; },
      phase(label) { report.phase = label; },
      passed(label, point) {
        report.checks.push(label);
        if (point) report.evidence.push(point);
      },
      observe() {
        const dialogs = win?.events.filter(row => row.kind === 'ui_request' && !row.request.fireAndForget) ?? [];
        if (dialogs.some(row => isProviderSafety(row.request))) {
          throw new GateError('出现供应商安全检查，未自动答复', '需要人工授权');
        }
        relay.check();
        check(!win?.events.some(row => row.kind === 'tab_crashed'), '正式内核崩溃');
      },
      async launch(options) {
        check(!win, '上一个桌面尚未退出');
        win = await openWindow(root, workspaces[0], output, false, options);
        const state = await win.app.evaluate(({ BrowserWindow }) => {
          const [window] = BrowserWindow.getAllWindows();
          return { offscreen: window.webContents.isPainting(), visible: window.isVisible(), focused: window.isFocused() };
        });
        check(state.offscreen && !state.visible && !state.focused, '正式窗口未保持离屏且不抢焦点');
        ctx.observe();
      },
      async close() {
        const current = win;
        win = undefined;
        if (current) {
          try { await current.close(); }
          catch (error) {
            await current.app.close().catch(() => {});
            throw error;
          }
        }
      },
      async shot(name, inMotion = false) {
        ctx.observe();
        const text = await win.page.locator('body').innerText();
        assertShotSafe(text);
        await win.shot(name, inMotion);
        report.screenshots.push(`${name}.png`);
      },
    };
    // 失败后仍需要同一套截图脱敏检查；只绕过已导致失败的模型状态断言。
    shot = async () => {
      const text = await win.page.locator('body').innerText();
      assertShotSafe(text);
      await win.shot('failure', true);
      report.screenshots.push('failure.png');
    };
    await spec.prepare?.(ctx);
    report.phase = '启动正式离屏桌面';
    await ctx.launch(spec.window);
    report.phase = '正式门禁场景';
    await spec.run(ctx);
    ctx.observe();
    await ctx.close();
    report.status = '通过';
  } catch (error) {
    const safetyRequired = Boolean(win?.events.some(row => row.kind === 'ui_request' &&
      !row.request.fireAndForget && isProviderSafety(row.request)));
    report.failure = failureKind(error);
    if (safetyRequired) error = new GateError('出现供应商安全检查，未自动答复', '需要人工授权');
    report.status = error instanceof GateError ? error.status : '失败';
    report.error = error instanceof GateError ? error.message : `${report.failure.category}；原始载荷未记录`;
    if (report.failure.source) report.error += ` (${report.failure.source})`;
    if (win) {
      report.failure.scene = await sampleFailure(win, safetyRequired);
      if (report.failure.scene.screenshot === '允许') {
        try {
          await shot();
          report.failure.scene.screenshot = '已捕获';
        } catch { report.failure.scene.screenshot = '现场不可安全截图'; }
      }
    }
  } finally {
    try {
      if (win) {
        try { await win.close(); }
        catch {
          await win.app.close().catch(() => {});
          report.cleanup = '正式桌面退出有错误或内核未回收';
          report.status = '失败';
        }
      }
      await relay?.close();
    } catch {
      report.cleanup = '隔离转发进程未回收';
      report.status = '失败';
    }
    try {
      if (daemon) {
        await daemon.close();
        report.daemonReleased = true;
      }
    } catch {
      report.cleanup = [report.cleanup, '独立 SDK 守护进程未回收'].filter(Boolean).join('；');
      report.status = '失败';
    }
    try {
      if (root) report.cleanupDeferred = await removeS2Root(temp, root);
    } catch (error) {
      const code = typeof error.code === 'string' && /^[A-Z_]{2,32}$/.test(error.code) ? `（${error.code}）` : '';
      report.cleanup = [report.cleanup, `隔离目录未回收${code}`].filter(Boolean).join('；');
      report.status = '失败';
    } finally { restoreEnv?.(); }
    if (output) await writeFile(join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ name, status: report.status, phase: report.phase, error: report.error,
      checks: report.checks.length, requests: report.requests.length, output: output && output.slice(repo.length + 1),
      cleanup: report.cleanup, deferredImeLogs: report.cleanupDeferred?.files }));
  }
  return report;
}
