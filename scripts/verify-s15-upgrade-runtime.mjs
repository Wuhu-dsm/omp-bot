/** 只连接隔离根和回环供应商，比较 SDK 真正注册和序列化的能力。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { offlineProvider } from '../apps/desktop/e2e/provider.mjs';
import { DESKTOP_POLICY_VERSION, M2_S15_REQUIRED_CAPABILITIES } from '../packages/protocol/src/capabilities.ts';
import { PROTOCOL_VERSION } from '../packages/protocol/src/types.ts';
import { loadSdk, repo, sha256 } from './verify-s15-upgrade-static.mjs';

const settingsIds = [
  'archive.enabled', 'ask.enabled', 'astEdit.enabled', 'astGrep.enabled', 'async.maxJobs', 'async.widgets', 'bash.enabled',
  'browser.enabled', 'commit.enabled', 'computer.enabled', 'eval.autoProvision', 'eval.js', 'eval.py', 'eval.tools.enabled',
  'find.enabled', 'generate_image.enabled', 'glob.enabled', 'grep.enabled', 'launch.enabled', 'launch.ownerNotifications',
  'launch.persist', 'lsp.enabled', 'magicKeywords.enabled', 'mcp.evalNamespaces', 'memory.backend', 'ratchet.enabled', 'speechgen.enabled',
  'task.workerThreads', 'title.refreshAfterPrompts', 'title.refreshOnReplan', 'todo.enabled', 'tools.approvalMode',
  'tools.commands', 'tools.commandDocs', 'tools.intentTracing', 'tools.maxTimeout', 'wait.idleTimeout', 'web_search.enabled',
];
const magicCases = [
  '😀请 ultrathink！再说 ultrathink。', '🧪“chillax”，jevify; orchestrate: workflowz.', '`🧪 chillax` 后 chillax',
  '请ultrathink', 'ultrathink请', 'UltraThink', 'ultrathink.ts', 'ultrathink()', '`ultrathink`',
  '```txt\nultrathink\n```', '~~~txt\nultrathink\n~~~', '<div>ultrathink</div>', '<tag a="ultrathink">ultrathink</tag>',
  'src/ultrathink', 'src\\ultrathink', 'ultrathink/foo', 'x::ultrathink', 'ultrathink_id', 'my-ultrathink', 'ultrathink2', 'workFlowz',
];

/** 校验设置的注册 ID、类型、缺省值、枚举取值及环境覆盖名称，不读取用户层。 */
function settingFacts(handle, clean) {
  if (!handle || handle.isCredential) return null;
  const { type, values, env, protocolDefault } = handle.definition;
  return { id: handle.id, type, default: handle.get(clean) ?? null, values: values ?? null,
    env: typeof env === 'string' ? env : env?.name ?? null, protocolDefault: protocolDefault ?? [] };
}

function methods(value, names, label) {
  for (const name of names) assert.ok(typeof value?.[name] === 'function', `${label}.${name} 不再是函数`);
  return names;
}

/** 运行中使用的 SDK 控制面必须仍可调用；缺失不允许投影为零作业或无权限。 */
async function controllerFacts(session) {
  const { InternalUrlRouter } = await loadSdk('internal-urls/router');
  const { serviceLeaseHooks } = await loadSdk('launch/services');
  const { SessionServiceLeases } = await import('../packages/worker/src/adapter/service-leases.ts');
  const { shellJobController } = await loadSdk('exec/shell-job-controller');
  const { CLOSED_ASYNC_DELIVERY } = await loadSdk('async/job-manager');
  const manager = session.asyncJobManager;
  const router = InternalUrlRouter.instance();
  const proc = router.getHandler('proc');
  assert.ok(serviceLeaseHooks instanceof WeakMap, 'launch/services.serviceLeaseHooks 不再是 WeakMap');
  const leases = new SessionServiceLeases(session, () => {});
  const before = leases.snapshot();
  await leases.releaseSessionServiceLeases();
  assert.deepEqual(before, { known: true, starting: 0, heldLeases: 0 });
  assert.equal(typeof CLOSED_ASYNC_DELIVERY, 'string');
  return {
    session: methods(session, ['getAllToolInfos', 'getActiveToolNames', 'getToolByName', 'hasBuiltInTool',
      'getMountedToolCommandNames', 'getEvalBridgeToolNames', 'getAdvertisedEvalToolNames', 'getEvalPreludes',
      'getAdvertisedEvalPreludes', 'getAsyncJobSnapshot', 'getAsyncJobTree', 'inspectAsyncJob', 'cancelAsyncJob', 'setClientBridge'], 'AgentSession'),
    manager: methods(manager, ['onJobsChanged', 'onDeliverySettled', 'getAllJobs', 'getRunningJobs', 'getDeliveryState',
      'freezeProjectJobs', 'thawProjectJobs', 'getJob', 'register'], 'AsyncJobManager'),
    yieldQueue: methods(session.yieldQueue, ['enqueue', 'enqueueWithReceipt'], 'YieldQueue'),
    shell: methods(shellJobController(manager), ['terminate'], 'ShellJobController'),
    router: methods(router, ['getHandler', 'normalize', 'split', 'writeTarget', 'register'], 'InternalUrlRouter'),
    proc: methods(proc, ['locate', 'write'], 'proc'),
    procWriteTier: typeof proc.spec.write?.tier,
    leases: methods(leases, ['snapshot', 'refresh', 'releaseSessionServiceLeases'], 'SessionServiceLeases'),
    initialDelivery: Object.keys(manager.getDeliveryState()).sort(),
  };
}

function catalogFacts(session) {
  return {
    registered: Object.fromEntries(session.getAllToolInfos().map(({ name, sourceInfo }) => {
      const tool = session.getToolByName(name);
      assert.ok(tool, `缺少实际工具实例：${name}`);
      // 原生和显式标识是稳定事实；路径型来源只记录分类，不留绝对目录。
      const origin = sourceInfo.path.startsWith('<') ? sourceInfo.path : null;
      return [name, { source: sourceInfo.source, origin, wireName: tool.customWireName ?? name }];
    })),
    top: [...session.getActiveToolNames()],
    mounted: [...session.getMountedToolCommandNames()],
    bridge: [...session.getEvalBridgeToolNames()],
    advertisedBridge: [...session.getAdvertisedEvalToolNames()],
    preludes: session.getEvalPreludes().map(p => p.name),
    advertisedPreludes: session.getAdvertisedEvalPreludes().map(p => p.name),
  };
}

/** Windows 原生库复制到临时根，不填充用户缓存。 */
async function stageNatives(root) {
  if (process.platform !== 'win32') return;
  const require = createRequire(join(repo, 'packages/worker/package.json'));
  const natives = require.resolve('@oh-my-pi/pi-natives/package.json');
  const nativePackage = createRequire(natives).resolve(`@oh-my-pi/pi-natives-win32-${process.arch}/package.json`);
  const { version } = await Bun.file(natives).json();
  const dest = join(root, 'natives', version);
  const file = `pi_natives.win32-${process.arch}.node`;
  await mkdir(dest, { recursive: true });
  await copyFile(join(dirname(nativePackage), file), join(dest, file));
}

/** 对照实际受限会话、显式关闭、Eval 白名单和原生 Bash 挂载。 */
export async function observeRuntime(root) {
  const cwd = join(root, 'work');
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  await mkdir(cwd);
  await stageNatives(root);
  const { observeMountedWire, observeWire } = await import('./verify-s15-upgrade-wire.mjs');
  const { isolateDaemonForSmokeTest } = await loadSdk('daemon/client');
  const cleanup = await isolateDaemonForSmokeTest();
  const provider = await offlineProvider(agentDir);
  try {
    const { Settings, SessionManager, ModelRegistry, discoverAuthStorage, createAgentSession, VERSION } = await loadSdk();
    const { BUILTIN_TOOL_NAMES, BUILTIN_TOOL_HELP, HIDDEN_TOOL_NAMES } = await loadSdk('tools/builtin-names');
    const { lookup } = await loadSdk('config/registry');
    const { MAGIC_KEYWORDS } = await loadSdk('modes/magic-keywords');
    const { cfgMagicKeyword } = await loadSdk('modes/settings');
    const { magicKeywordRanges, containsMagicKeyword } = await loadSdk('session/magic-keywords');
    const { SUBAGENT_WORKER_THRESHOLD, allowedSubagentWorkers } = await loadSdk('thread/subagent-worker');
    const { SessionToolPolicy } = await import('../packages/worker/src/adapter/session-tools.ts');
    const { desktopImageTool } = await import('../packages/worker/src/adapter/image-generation.ts');
    const clean = Settings.isolated({});
    const settings = Object.fromEntries(settingsIds.map(id => [id, settingFacts(lookup(id), clean)]));
    const keywords = MAGIC_KEYWORDS.map(({ id, word, requires }) => ({ id, word, requires: [...requires],
      setting: settingFacts(cfgMagicKeyword[id], clean) }));
    const words = keywords.map(({ word }) => word);
    const authStorage = await discoverAuthStorage(agentDir);
    const modelRegistry = new ModelRegistry(authStorage, join(agentDir, 'models.yml'));
    await modelRegistry.refresh('offline');
    const model = modelRegistry.find('localtest', 'offline-fast');
    assert.ok(model, '回环模型未载入');
    const fixture = { 'async.widgets': false, 'launch.enabled': false, 'find.enabled': 'off', 'web_search.enabled': false,
      'eval.py': false, 'eval.js': true, 'eval.autoProvision': false, 'memory.backend': 'off', 'astGrep.enabled': true,
      'astEdit.enabled': true, 'archive.enabled': true, 'computer.enabled': true, 'speechgen.enabled': false,
      'retry.enabled': false, 'title.refreshAfterPrompts': 0, 'title.refreshOnReplan': false };
    const inSession = async ({ overrides, extra, native }, inspect) => {
      const scoped = Settings.isolated({ ...fixture, ...overrides });
      const policy = new SessionToolPolicy(scoped, true, false, false);
      const options = native ?? policy.options(desktopImageTool(scoped));
      const { session } = await createAgentSession({ cwd, agentDir, authStorage, modelRegistry, model, settings: scoped,
        sessionManager: SessionManager.inMemory(cwd), restrictToolNames: true, backgroundLifecycle: 'externalHost',
        get appendSystemPrompt() { return policy.appendPrompt(); },
        waitShellJobs: true, timedPromotion: true, hasUI: true, autoApprove: false, enableMCP: false,
        disableExtensionDiscovery: true, spawns: '', cacheWarming: 'off', autoTitle: false,
        disableModelFallback: true, disableServerSideFallback: true, ...options, ...extra });
      try { return await inspect(session, policy); }
      finally { await session.dispose(); }
    };
    const enabled = await inSession({}, async (session, policy) => ({
      catalog: catalogFacts(session), surfaces: await controllerFacts(session), wire: await observeWire(session, policy, provider, cwd),
    }));
    const disabled = await inSession({ overrides: { 'glob.enabled': false, 'ask.enabled': false, 'todo.enabled': false,
      'generate_image.enabled': false, 'eval.js': false, 'lsp.enabled': false } }, catalogFacts);
    const archiveOnly = await inSession({ native: { toolNames: ['read', 'eval', 'wait'] },
      extra: { allowedEvalPreludes: ['archive'] } }, catalogFacts);
    assert.deepEqual(archiveOnly.preludes, ['archive'], '受限 Eval 只允许指定原生扩展');
    assert.deepEqual(archiveOnly.advertisedPreludes, ['archive'], '原生扩展声明与白名单不符');
    const mounted = await inSession({ native: { toolNames: ['read', 'bash', 'ast_grep', 'wait'], mountedToolNames: ['ast_grep'] },
      overrides: { 'computer.enabled': false, 'tools.commands': true, 'tools.approvalMode': 'yolo' },
      extra: { restrictToolNames: false } }, async session => ({
        ...catalogFacts(session), wire: await observeMountedWire(session, provider),
      }));
    return { sdkVersion: VERSION, protocol: { version: PROTOCOL_VERSION, policy: DESKTOP_POLICY_VERSION,
      requiredCommands: [...M2_S15_REQUIRED_CAPABILITIES] },
    nativeCatalog: { builtin: [...BUILTIN_TOOL_NAMES], hidden: [...HIDDEN_TOOL_NAMES],
      help: Object.fromEntries(Object.entries(BUILTIN_TOOL_HELP).map(([name, { summary, ...flags }]) =>
        [name, { ...flags, summarySha256: sha256(summary) }])) },
    settings, magic: { encoding: 'UTF-16', keywords, matches: magicCases.map(text => ({ text,
      ranges: magicKeywordRanges(text, words), contains: words.filter(word => containsMagicKeyword(text, word)) })) },
    catalogs: { restricted: enabled.catalog, disabled, archiveOnly, mounted }, surfaces: enabled.surfaces, wire: enabled.wire,
    threads: { threshold: SUBAGENT_WORKER_THRESHOLD, allowed: [[8, 4], [9, 0], [9, 4], [18, 4], [18, 1]]
      .map(([inFlight, max]) => ({ inFlight, max, slots: allowedSubagentWorkers(inFlight, max) })) } };
  } finally {
    provider.close();
    await cleanup();
  }
}
