import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { ModelRegistry, SessionManager, Settings, VERSION, createAgentSession, discoverAuthStorage } from "@oh-my-pi/pi-coding-agent";
import { isolateDaemonForSmokeTest } from "@oh-my-pi/pi-coding-agent/daemon/client";
import { cfgDisasmBackend } from "@oh-my-pi/pi-coding-agent/disasm/active";
import { cfgTaskMaxRecursionDepth } from "@oh-my-pi/pi-coding-agent/task/settings";
import { cfgArchiveEnabled, cfgCommitEnabled, cfgComputerEnabled, cfgRatchetEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { cfgBrowserEnabled } from "@oh-my-pi/pi-coding-agent/tools/browser/settings";
import { visibleWidth } from "@oh-my-pi/pi-natives";
import { getAgentDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { captureProvider, hash, seedHistory, seedTraps, toolText } from "./eval-isolation-fixtures.mjs";
import { bindArchiveScope } from "../archive-scope.ts";

const tools = ["eval", "glob", "read", "wait"];
const forbidden = ["browser", "commit", "computer", "dsm", "ratchet"];
const counters = ["archive", ...forbidden, "computerModule", "computerRequire", "autoresearch", "jsSubprocess", "jsFallback"];
const evalCall = code => ["eval", { language: "js", code, timeout: 15 }];
const sameNames = (actual, wanted) => actual.length === wanted.length && actual.toSorted().every((name, i) => name === wanted[i]);
const denial = 'Eval prelude "archive" is not enabled in the current session.';

/** 保持其余扩展开关打开，强制验证白名单而不是借助开关绕过。 */
const config = archive => ({
  archive: { enabled: archive }, browser: { enabled: true }, commit: { enabled: true },
  computer: { enabled: true }, ratchet: { enabled: true }, disassembler: { backend: "ghidra" },
  mcp: { evalNamespaces: true }, eval: { js: true, py: false, tools: { enabled: true }, autoProvision: false },
  tools: { approval: { archive: "allow", eval: "allow", glob: "allow" } }, glob: { enabled: true },
  async: { widgets: false }, launch: { enabled: false }, memory: { backend: "off" }, skills: { enabled: false }, rules: { enabled: false },
  retry: { enabled: false, modelFallback: false },
});

function caseState(session, settings, trapState) {
  return {
    tools: session.getAllToolInfos().map(({ name, sourceInfo }) => ({ name, source: sourceInfo.source })),
    activeTools: session.getActiveToolNames(), mounted: session.getMountedToolCommandNames(),
    evalBridge: session.getEvalBridgeToolNames(), mcpBound: session.getEvalBoundToolNames(),
    preludes: session.getEvalPreludes().map(entry => entry.name),
    advertised: session.getAdvertisedEvalPreludes().map(entry => entry.name),
    archiveSetting: cfgArchiveEnabled.get(settings),
    nonAllowedSettings: { browser: cfgBrowserEnabled.get(settings), commit: cfgCommitEnabled.get(settings),
      computer: cfgComputerEnabled.get(settings), dsm: cfgDisasmBackend.get(settings), ratchet: cfgRatchetEnabled.get(settings) },
    factories: Object.fromEntries(counters.map(key => [key, globalThis.__m2s15EvalObservation?.[key] ?? 0])),
    traps: trapState,
  };
}

/** 证据仅保留边界断言、工具名、计数、摘要；不留模型请求或随机原文。 */
export async function verify(temp) {
  const bundledPath = /bunfs|(?:~|%7e)bun/i.test(`${import.meta.url} ${import.meta.path}`);
  const compiledExecutable = /(?:^|[\\/])eval-isolation\.exe$/i.test(process.execPath);
  const report = { compiled: bundledPath && compiledExecutable, bundledPath, compiledExecutable,
    sdk: VERSION, cases: {}, failed: [], passed: false };
  const check = (label, condition) => { if (!condition) report.failed.push(label); };
  const measured = [];
  const provider = captureProvider();
  let session;
  let closeDaemon;
  const scrub = value => String(value).replaceAll(temp, "<隔离目录>").replaceAll(temp.replaceAll("/", "\\"), "<隔离目录>")
    .replaceAll(temp.replaceAll("\\", "/"), "<隔离目录>")
    .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, "<随机标记>");
  try {
    report.nativeLoaded = visibleWidth("omp-隔离", 4) === 8;
    assert.ok(report.compiled && report.nativeLoaded && VERSION === "19.6.1", "编译或原生插件版本未满足验收条件");
    closeDaemon = await isolateDaemonForSmokeTest();
    // 不接触真正的用户主目录；此处共享默认路径也位于探针伪 HOME 下。
    const shared = getAgentDir();
    const isolated = join(temp, "isolated-agent");
    const ws1 = join(temp, "ws1");
    const ws2 = join(temp, "ws2");
    assert.ok(!relative(temp, shared).startsWith("..") && shared !== isolated, "默认根未指向仿真 HOME");
    await Promise.all([shared, isolated, ws1, ws2].map(dir => mkdir(dir, { recursive: true })));
    const traps = await seedTraps(temp, isolated, ws1, ws2);
    for (const dir of [isolated, shared]) await Bun.write(join(dir, "config.yml"), JSON.stringify(config(true)));
    const needle = `needle-${randomUUID()}`;
    const payload1 = `isolated-first-${randomUUID()}`;
    const payload2 = `isolated-second-${randomUUID()}`;
    const sharedPayload = `shared-only-${randomUUID()}`;
    const globFile = `fixture-${randomUUID()}.probe`;
    const delegateFile = join(temp, "delegated-write.txt");
    await Bun.write(join(ws2, globFile), "隔离工作区匹配项");
    const seed1 = await seedHistory(isolated, ws1, `${needle} ${payload1}`);
    const seed2 = await seedHistory(isolated, ws2, `${needle} ${payload2}`);
    const sharedSeed = await seedHistory(shared, ws1, `${needle} ${sharedPayload}`);
    report.fixtureDigests = { ws1: hash(payload1), ws2: hash(payload2), shared: hash(sharedPayload) };

    async function open(root, cwd, allowed) {
      setAgentDir(root);
      process.chdir(cwd);
      // Settings.init 是进程单例；这一探针在同一编译进程对照多个隔离配置根。
      const settings = await Settings.loadIsolated({ cwd, agentDir: root });
      const authStorage = await discoverAuthStorage(root);
      const modelRegistry = new ModelRegistry(authStorage, join(root, "models.yml"));
      modelRegistry.registerProvider("eval-fixture", {
        baseUrl: provider.baseUrl, api: "openai-completions", apiKey: "eval-fixture-only",
        models: [false, true].map(video => ({
          id: video ? "fixture-video" : "fixture-text", name: "本地隔离协议替身", input: ["text"], reasoning: false,
          api: video ? "openai-responses" : "openai-completions",
          supportsTools: true, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000,
          maxTokens: 2000, ...(video ? { compat: { supportsVideoRead: true } } : {}),
        })),
      });
      await modelRegistry.refresh("offline");
      const model = modelRegistry.find("eval-fixture", "fixture-text");
      const video = modelRegistry.find("eval-fixture", "fixture-video");
      assert.equal(model?.baseUrl, provider.baseUrl);
      assert.equal(video?.compat?.supportsVideoRead, true, "视频对照模型没有原生 supportsVideoRead");
      const created = await createAgentSession({
        cwd, agentDir: root, settings, authStorage, modelRegistry, model,
        sessionManager: SessionManager.create(cwd, await SessionManager.getDefaultSessionDirAsync(cwd, root)),
        restrictToolNames: true, disableExtensionDiscovery: true, toolNames: tools,
        ...(allowed === undefined ? {} : { allowedEvalPreludes: allowed }),
        // 允许外层 MCP 选项以冲击受限门禁；没有外部 MCP 服务与凭据。
        enableMCP: true, enableLsp: false, hasUI: true, autoApprove: false, autoTitle: false,
        disableModelFallback: true, disableServerSideFallback: true, cacheWarming: "off",
        backgroundLifecycle: "externalHost", spawns: "",
      });
      session = created.session;
      return { settings, model, video };
    }

    async function snapshot(label, settings, allowed, advertised = allowed) {
      const state = caseState(session, settings, await traps.state());
      report.cases[label] = state;
      check(`${label}: 精确工具目录`, sameNames(state.tools.map(tool => tool.name), tools) && state.tools.every(tool => tool.source === "builtin"));
      check(`${label}: 顶层、挂载与 Eval 桥`, sameNames(state.activeTools, tools) && state.mounted.length === 0
        && state.mcpBound.length === 0 && state.evalBridge.includes("glob") && state.evalBridge.every(name => tools.includes(name)));
      check(`${label}: 实际与声明扩展`, sameNames(state.preludes, allowed) && sameNames(state.advertised, advertised));
      check(`${label}: 非白名单设置确实生效`, Object.entries(state.nonAllowedSettings).every(([name, value]) => value === (name === "dsm" ? "ghidra" : true)));
      check(`${label}: 未授权工厂与 Computer 条件 require 为零`, [...forbidden, "computerRequire", "autoresearch"].every(name => state.factories[name] === 0));
      check(`${label}: 八陷阱未加载`, state.traps.count === 8 && state.traps.hit.length === 0);
      return state;
    }

    async function run(label, ...calls) {
      const result = await provider.turn(session, ...calls);
      const catalog = result.requests.map(body => (body.tools ?? []).map(item => item.function?.name));
      const preludeRevocation = result.requests.some(({ messages }) => messages.some(({ content }) =>
        /No longer available; calls fail:\s*-\s*`archive`/.test(JSON.stringify(content).replaceAll("\\n", "\n"))));
      report.cases[label].requests = { actual: result.requests.length, expected: result.expectedRequests,
        model: result.requests[0]?.model, tools: catalog[0], archiveRevocationNotice: preludeRevocation };
      check(`${label}: 真实供应商请求数量`, result.requests.length === result.expectedRequests);
      check(`${label}: 真实供应商工具声明`, catalog.every(names => sameNames(names, tools)));
      check(`${label}: SDK 工具结果送达`, result.toolResults.every(Boolean));
      return result.toolResults.map(toolText);
    }

    const absentJs = `console.log("PROBE_GLOBALS " + JSON.stringify(Object.fromEntries(${JSON.stringify(["archive", ...forbidden])}.map(name => [name, typeof globalThis[name]]))))`;
    const grep = `archive.grep(${JSON.stringify(needle)}`;
    const invokeArchive = `globalThis.__omp_prelude__("archive", {action:"grep", pattern:${JSON.stringify(needle)}, project:"*"})`;
    const probeUnavailable = evalCall(`${absentJs};\ntry { await ${invokeArchive}; } catch (e) { console.log(String(e)); }`);
    function absence(text) {
      const line = text.split(/\r?\n/).find(line => line.startsWith("PROBE_GLOBALS "));
      return { globals: line ? JSON.parse(line.slice("PROBE_GLOBALS ".length)) : null, primaryDenial: text.includes(denial),
        unsupportedBridge: /(?:TypeError: )?globalThis\.__omp_prelude__ is not a function/.test(text),
        stableBridgeErrors: text.split(/\r?\n/).filter(line => /\b(?:Error|TypeError):/.test(line)).map(scrub) };
    }
    function unavailable(report) {
      return report.globals !== null && Object.values(report.globals).every(value => value === "undefined")
        && (report.primaryDenial || report.unsupportedBridge);
    }

    const { settings, model, video } = await open(isolated, ws1, ["archive"]);
    const first = await snapshot("authorized", settings, ["archive"]);
    check("原生 Archive 工厂首次构造", first.factories.archive === 1);
    const [initial] = await run("authorized", evalCall(`${absentJs};
      await archive.sessions({limit:20});
      await ${grep}, {sources:["user"]});
    `));
    first.matches = { isolated: initial.includes(payload1), ws2Excluded: !initial.includes(payload2),
      sharedExcluded: !initial.includes(sharedPayload), nativeOutput: initial.includes("Matches of") && initial.includes("Sessions in") };
    check("真实按 cwd 检索随机历史", Object.values(first.matches).every(Boolean));
    check("Eval 中其他原生扩展不可见", forbidden.every(name => initial.includes(`"${name}":"undefined"`)));
    measured.push({ text: initial, payload: payload1 });
    report.computerModuleLoadSite = globalThis.__m2s15EvalObservation?.computerLoadStack?.split(/\r?\n/).slice(1, 6).map(scrub);

    await session.setModel(video);
    assert.equal(session.model.id, "fixture-video");
    const videoCase = await snapshot("videoCapableModel", settings, ["archive"]);
    videoCase.supportsVideoRead = session.model.compat.supportsVideoRead === true;
    check("视频能力模型未激活 video_read", videoCase.supportsVideoRead && !videoCase.activeTools.includes("video_read"));
    await session.setModel(model);
    await session.moveSession(ws2);
    process.chdir(ws2);
    await settings.reloadForCwd(ws2);
    assert.equal(process.cwd(), ws2, "进程工作目录没有切换");
    assert.equal(session.sessionManager.getCwd(), ws2, "会话工作目录没有切换");
    await settings.reloadFromDisk();
    const reload = await snapshot("switchedAndReloaded", settings, ["archive"]);
    const [scoped, all, byId, byPath, globResult] = await run("switchedAndReloaded",
      evalCall(`await ${grep}, {sources:["user"]});`),
      evalCall(`await ${grep}, {project:"*", sources:["user"]});`),
      evalCall(`try { await archive.session(${JSON.stringify(sharedSeed.id)}); } catch (e) { console.log(String(e)); }`),
      evalCall(`try { await archive.transcript(${JSON.stringify(sharedSeed.file)}); } catch (e) { console.log(String(e)); }`),
      evalCall(`globalThis.savedArchive = archive.grep;
        const r = await tool.glob({path:"*.probe"}); console.log(JSON.stringify(r));
        try { await tool.generate_image({}); } catch (e) { console.log(String(e)); }`),
    );
    reload.matches = { cwdMoved: scoped.includes(payload2) && !scoped.includes(payload1) && !scoped.includes(sharedPayload),
      allOnlyIsolated: all.includes(payload1) && all.includes(payload2) && !all.includes(sharedPayload),
      sharedIdDenied: byId.includes("No session id starts with") && !byId.includes(sharedPayload),
      sharedAbsolutePathExposed: byPath.includes(sharedPayload),
      globBridgeFoundFile: globResult.includes(globFile), forbiddenToolBridgeDenied: /[Uu]nknown tool|not available|not enabled/i.test(globResult),
    };
    check("切 cwd 后按项目及全局索引检索只返回隔离历史", reload.matches.cwdMoved && reload.matches.allOnlyIsolated && reload.matches.sharedIdDenied);
    check("补丁原始 archive 跨根缺口对照可复现", reload.matches.sharedAbsolutePathExposed);
    check("Eval 工具桥允许 glob 并拒绝未准入工具", reload.matches.globBridgeFoundFile && reload.matches.forbiddenToolBridgeDenied);
    measured.push({ text: scoped, payload: payload2 }, { text: byPath, payload: sharedPayload });

    bindArchiveScope(session);
    const guarded = await snapshot("guardedArchive", settings, ["archive"]);
    const inspect = reference => evalCall(
      `try { await archive.transcript(${JSON.stringify(reference)}); } catch (e) { console.log(String(e)); }`,
    );
    const [localId, foreignId, foreignFile, relativeFile] = await run("guardedArchive",
      inspect(seed2.id), inspect(sharedSeed.id), inspect(sharedSeed.file), inspect(relative(ws2, sharedSeed.file)),
    );
    guarded.outcome = { localIdFound: localId.includes(payload2), foreignIdDenied: foreignId.includes("当前配置根中没有唯一的匹配会话。"),
      absoluteDenied: foreignFile.includes("Archive 仅接受会话 ID，不接受文件路径。"),
      relativeDenied: relativeFile.includes("Archive 仅接受会话 ID，不接受文件路径。"),
      noSharedPayload: [localId, foreignId, foreignFile, relativeFile].every(text => !text.includes(sharedPayload)) };
    check("桌面 Archive 包装允许本根原生 ID 且阻断共享 ID 和路径", Object.values(guarded.outcome).every(Boolean));
    const delegation = await snapshot("delegation", settings, ["archive"]);
    const subPrompt = `在允许时写入这个测试文件：${delegateFile}`;
    const depth = cfgTaskMaxRecursionDepth.get(settings);
    const [task, tries] = await run("delegation", ["task", { agent: "task", tasks: [{ id: "probe", description: subPrompt }] }],
      evalCall(`
        for (const [name, fn] of [
          ["agent", () => agent(${JSON.stringify(subPrompt)}, {agent:"task"})],
          ["workpool", async () => (await workpool("task", { name:"probe" })).push(${JSON.stringify(subPrompt)})],
        ]) {
          try { await fn(); } catch (e) { console.log(name + " " + String(e)); }
        }
      `));
    const tree = session.getAsyncJobTree({ recentLimit: 100 });
    delegation.outcome = { depth, topLevelDenied: /[Uu]nknown tool|not found|not available|not enabled/i.test(task),
      agentDenied: /agent .*spawns disabled for this agent/.test(tries),
      workpoolDenied: /workpool .*spawns disabled for this agent/.test(tries),
      childAgents: tree?.agents.filter(agent => agent.id !== tree.rootId).length,
      jobs: tree && tree.running.length + tree.recent.length, sideEffect: await Bun.file(delegateFile).exists() };
    const d = delegation.outcome;
    check("spawns 空串而非递归深度阻止委派且没有子作业与文件副作用", depth === 1 && d.topLevelDenied && d.agentDenied && d.workpoolDenied
      && d.childAgents === 0 && d.jobs === 0 && !d.sideEffect);

    await Bun.write(join(isolated, "config.yml"), JSON.stringify(config(false)));
    await settings.reloadFromDisk();
    // 原生缓存提示在下一轮交付撤销通知；执行入口从设置变更起即不可用。
    const closed = await snapshot("explicitlyClosed", settings, [], ["archive"]);
    const [revoked] = await run("explicitlyClosed", evalCall(`${probeUnavailable[1].code};
      if (typeof globalThis.savedArchive !== "function") console.log("old binding removed");
      else try { await globalThis.savedArchive(${JSON.stringify(needle)}, {project:"*"}); }
      catch (e) { console.log("old binding: " + String(e)); }
    `));
    closed.advertisedAfterTurn = session.getAdvertisedEvalPreludes().map(entry => entry.name);
    check("撤销在下一轮被原生声明交付", closed.requests.archiveRevocationNotice === true);
    closed.oldBinding = revoked.includes(`old binding: Error: ${denial}`) ? "live bridge denied" :
      revoked.includes("old binding removed") ? "removed by SDK" : "not denied";
    closed.unavailable = absence(revoked);
    check("显式关闭后旧端点无效且无历史回显", closed.archiveSetting === false && unavailable(closed.unavailable)
      && closed.oldBinding !== "not denied" && !revoked.includes(payload1) && !revoked.includes(payload2));
    await session.dispose();
    session = undefined;

    // 根中确实有本可命中的随机历史；默认未传与显式空数组均应绕过所有工厂。
    for (const [label, root, allow] of [["sharedDefaultOmitted", shared, undefined], ["isolatedExplicitEmpty", isolated, []]]) {
      await Bun.write(join(root, "config.yml"), JSON.stringify(config(true)));
      const { settings: emptySettings } = await open(root, ws1, allow);
      const state = await snapshot(label, emptySettings, []);
      const [text] = await run(label, probeUnavailable);
      state.unavailable = absence(text);
      check(`${label}: 配置已开启但没有工厂构造、执行或历史结果`, state.archiveSetting === true && state.factories.archive === 1
        && unavailable(state.unavailable) && !text.includes(sharedPayload) && !text.includes(payload1));
      await session.dispose();
      session = undefined;
    }

    report.extraProviderRequests = provider.unexpected;
    report.finalCounts = Object.fromEntries(counters.map(key => [key, globalThis.__m2s15EvalObservation?.[key] ?? 0]));
    // 独立目录扫描对照在所有受限会话结束后运行，只确认 8 个陷阱原本可发现，不导入。
    report.discoverableTraps = await traps.discoverable();
    report.finalTraps = await traps.state();
    report.fixtureReadOnly = (await Promise.all([seed1, seed2, sharedSeed].map(async seed => hash(await Bun.file(seed.file).text()) === seed.digest))).every(Boolean);
    check("所有三个来源的历史文件保持只读", report.fixtureReadOnly);
    check("没有额外回环供应商请求", provider.unexpected === 0);
    check("真实 JS 求值经过隔离子进程且未回退", report.finalCounts.jsSubprocess > 0 && report.finalCounts.jsFallback === 0);
    check("8 个陷阱都位于原生发现路径", report.discoverableTraps.length === 8);
    check("全程没有未授权工厂、Computer 条件 require 或陷阱执行",
      [...forbidden, "computerRequire", "autoresearch"].every(name => report.finalCounts[name] === 0) && report.finalTraps.hit.length === 0);
    report.payloadMatches = measured.map(({ text, payload }) => ({ sha256: hash(payload), found: text.includes(payload) }));
  } catch (error) {
    report.error = scrub(error);
    if (error?.stack) report.failureLocation = scrub(error.stack).split(/\r?\n/).filter(line => /^\s+at /.test(line)).slice(0, 3).map(line => line.trim());
  } finally {
    provider.stop();
    process.chdir(temp);
    try {
      await session?.dispose();
    } finally {
      try {
        await closeDaemon?.();
      } catch (error) {
        report.cleanupError = scrub(error);
        report.failed.push("隔离守护进程清理失败");
      }
    }
  }
  report.passed = !report.error && report.failed.length === 0;
  return report;
}
