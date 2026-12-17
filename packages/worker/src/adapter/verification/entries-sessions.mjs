import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ModelRegistry, Settings, SessionManager, discoverAuthStorage, createAgentSession } from "@oh-my-pi/pi-coding-agent";
import { probeDaemon } from "@oh-my-pi/pi-coding-agent/daemon/client";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { smokeTestSessionLeaseWorker } from "@oh-my-pi/pi-coding-agent/session/lease-client";
import { cfgTaskWorkerThreads } from "@oh-my-pi/pi-coding-agent/task/settings";
import { SUBAGENT_WORKER_THRESHOLD, existingSubagentWorkerPool } from "@oh-my-pi/pi-coding-agent/thread/subagent-worker";
import { isPidAlive } from "@oh-my-pi/pi-utils";
import { createPipeEndpoint, forceKillProcessTree } from "@omp-bot/host-core";
import { M0PipeClient } from "../../../../../scripts/m0-client.ts";
import { lockedOmpVersion, samePath } from "../../../../../scripts/verification-platform.mjs";
import { stopDaemon, withDeadline } from "./entries-protocols.mjs";

const providerName = "entries-fixture";
const modelId = "entries-test";
const model = { id: modelId, name: "隔离协议测试", input: ["text"], reasoning: false, supportsTools: true,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 2000 };
const providerConfig = baseUrl => ({ baseUrl, api: "openai-completions", apiKey: "local-fixture-not-a-secret", models: [model] });
const baseSettings = { skills: { enabled: false }, rules: { enabled: false }, async: { widgets: false },
  memory: { backend: "off" }, retry: { enabled: false, modelFallback: false }, launch: { enabled: false },
  notifications: { enabled: false }, task: { batch: true, eager: false, isolation: { enabled: false } } };

function sse(content, tool) {
  const id = `chatcmpl-${randomUUID()}`;
  const frame = (delta, finish_reason) => `data: ${JSON.stringify({ id, object: "chat.completion.chunk",
    created: 1, model: modelId, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  return new Response(frame({ role: "assistant" }, null) + (tool
    ? frame({ tool_calls: [{ index: 0, id: `call_${randomUUID().replaceAll("-", "")}`, type: "function",
      function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }, null) + frame({}, "tool_calls")
    : frame({ content }, null) + frame({}, "stop")) + "data: [DONE]\n\n",
  { headers: { "Content-Type": "text/event-stream" } });
}

function serve(handle) {
  let unexpected = 0;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method === "POST" && new URL(request.url).pathname === "/v1/chat/completions") {
      return handle(await request.json());
    }
    unexpected++;
    return new Response(null, { status: 404 });
  } });
  return { baseUrl: `http://127.0.0.1:${server.port}/v1`, close: () => server.stop(true), unexpected: () => unexpected };
}

/** 使用本地流式响应固定并行时序；创建会话、HTTP 调用、派发和回收均由真实 SDK 执行。 */
export async function subagentCases(check, root, cwd) {
  assert.equal(SUBAGENT_WORKER_THRESHOLD, 9);
  const role = "entries-blocking";
  const agent = join(cwd, ".omp", "agents", `${role}.md`);
  await mkdir(join(cwd, ".omp", "agents"), { recursive: true });
  await Bun.write(agent, `---\nname: ${role}\ndescription: 隔离线程验收\nmodel: ${providerName}/${modelId}\nblocking: true\n---\n完成本地验收请求，不使用任何额外工具。\n`);
  try {
    for (const [label, configured, count] of [["关闭线程", 0, 9], ["默认配置阈值下", undefined, 8], ["默认配置命中阈值", undefined, 9]]) {
      await check(`子代理实际调度：${label} (${count} 个在途)`, async record => {
        const nonce = `entries_${randomUUID().replaceAll("-", "")}`;
        const ids = Array.from({ length: count }, (_, i) => `${nonce}_${i}x`);
        const prefix = `probe-${configured ?? "default"}-${count}-`;
        const arrived = new Set();
        const barrier = Promise.withResolvers();
        let mainRequests = 0;
        let overlap;
        let rows;
        let finalToolText;
        const provider = serve(async body => {
          const user = body.messages.filter(message => message.role === "user").at(-1);
          const text = JSON.stringify(user?.content ?? "");
          if (text.includes("dispatch-parent-" + nonce)) {
            if (++mainRequests === 1) {
              assert.ok(body.tools.some(entry => entry.function?.name === "task"));
              return sse("", { name: "task", args: { context: "独立线程执行验证，不使用额外工具。",
                tasks: ids.map((id, i) => ({ agent: role, name: `${prefix}${i}`, task: `独立计算，标识 ${id}` })) } });
            }
            finalToolText = JSON.stringify(body.messages.filter(message => message.role === "tool"));
            return sse("dispatch-finished");
          }
          const id = ids.find(value => text.includes(value));
          if (!id || arrived.has(id)) return new Response("unexpected child request", { status: 400 });
          arrived.add(id);
          if (arrived.size === count) {
            overlap = existingSubagentWorkerPool()?.runsInFlight ?? 0;
            rows = AgentRegistry.global().list().filter(ref => ref.id.startsWith(prefix) && ref.session && ref.status === "running")
              .map(ref => ({ name: ref.displayName, home: ref.session.instanceKey.split(":", 1)[0] }));
            barrier.resolve();
          }
          await barrier.promise;
          return sse(`completed-${id}`);
        });
        const guard = setTimeout(() => barrier.resolve(), 10000);
        let session;
        try {
          const agentDir = join(root, `agent-subagent-${configured ?? "default"}-${count}`);
          await mkdir(agentDir);
          await Bun.write(join(agentDir, "config.yml"), JSON.stringify({ ...baseSettings,
            task: { ...baseSettings.task, ...(configured === undefined ? {} : { workerThreads: configured }) } }));
          const settings = await Settings.loadIsolated({ cwd, agentDir });
          const authStorage = await discoverAuthStorage(agentDir);
          const registry = new ModelRegistry(authStorage, join(agentDir, "models.yml"));
          registry.registerProvider(providerName, providerConfig(provider.baseUrl));
          await registry.refresh("offline");
          const selected = registry.find(providerName, modelId);
          assert.ok(selected);
          const created = await createAgentSession({ cwd, agentDir, settings, authStorage, modelRegistry: registry,
            model: selected, sessionManager: SessionManager.inMemory(cwd), toolNames: ["task"], spawns: role,
            restrictToolNames: true, disableExtensionDiscovery: true, disableModelFallback: true,
            disableServerSideFallback: true, enableMCP: false, enableLsp: false, autoTitle: false,
            cacheWarming: "off", backgroundLifecycle: "externalHost" });
          session = created.session;
          assert.ok(session.getActiveToolNames().includes("task"));
          await withDeadline(session.prompt(`dispatch-parent-${nonce}`, { runCommands: false, throwOnDrop: true }),
            "子代理主轮没有结束", 18000);
          await withDeadline(session.waitForIdle(), "子代理主轮不能结算", 16000);
          const received = ids.filter(id => finalToolText?.includes(`completed-${id}`)).length;
          const facts = { configured: cfgTaskWorkerThreads.get(settings), count, requested: arrived.size, atBarrierPoolRuns: overlap,
            pendingByThread: rows, providerResponsesInParentToolResult: received, mainRequests,
            workers: existingSubagentWorkerPool()?.workers().map(thread => ({ id: thread.threadId, booted: thread.booted })) ?? [] };
          record(facts);
          assert.equal(provider.unexpected(), 0);
          assert.equal(facts.configured, configured ?? 4);
          assert.equal(mainRequests, 2);
          assert.equal(arrived.size, count, finalToolText?.replaceAll(nonce, "<隔离随机标记>").slice(0, 1100));
          assert.equal(received, count, "真实子代理回复未全部送回父端任务结果");
          assert.equal(rows?.length, count, "真实并发任务与 SDK 活跃会话不一致");
          const auxiliary = rows.filter(row => /^w\d+$/.test(row.home));
          assert.equal(auxiliary.length, configured === undefined && count === 9 ? 1 : 0);
          if (configured !== 0) assert.equal(overlap, count);
          if (auxiliary.length) assert.equal(facts.workers.some(worker => worker.id === auxiliary[0].home && worker.booted), true);
          return { helperActuallyCompleted: auxiliary.length };
        } finally {
          clearTimeout(guard);
          barrier.resolve();
          provider.close();
          await session?.dispose();
        }
      });
    }
  } finally { existingSubagentWorkerPool()?.dispose(); }
}

/** 候选用正式 Named Pipe / UDS 和 Bash 命名服务入口；不用外部 TUI 或预启动守护进程。 */
export async function candidateDaemonCase(check, root, cwd, candidate) {
  await check("正式候选：Bash 冷启 daemon 与第二个 Worker 复用", async record => {
    const attempts = [];
    const serviceStates = [];
    let pid;
    let service;
    let requestIndex = 0;
    const provider = serve(async body => {
      if (++requestIndex % 2 === 1) {
        const bash = body.tools.find(tool => tool.function?.name === "bash");
        assert.ok(bash?.function?.parameters?.properties?.name, "候选未声明 Bash 命名服务");
        return sse("", { name: "bash", args: service.args });
      }
      service.toolReturn = JSON.stringify(body.messages.filter(message => message.role === "tool"));
      return sse("service-fixture-complete");
    });
    try {
      assert.equal(await probeDaemon({ strict: true }), undefined);
      for (let epoch = 1; epoch <= 2; epoch++) {
        const agentDir = join(root, `agent-candidate-${epoch}`);
        await mkdir(agentDir);
        await Bun.write(join(agentDir, "models.yml"), JSON.stringify({ providers: { [providerName]: providerConfig(provider.baseUrl) } }));
        await Bun.write(join(agentDir, "config.yml"), JSON.stringify({ ...baseSettings, launch: { enabled: true, persist: false,
          ownerNotifications: false }, tools: { approval: { bash: "allow" } } }));
        const script = join(cwd, `service-${epoch}.mjs`);
        const state = join(cwd, `service-${epoch}.json`);
        serviceStates.push(state);
        const marker = randomUUID();
        const name = `unit-b-${epoch}`;
        await Bun.write(script, `const server = Bun.serve({hostname:"127.0.0.1",port:0,fetch:()=>new Response(${JSON.stringify(marker)})});
await Bun.write(${JSON.stringify(state)},JSON.stringify({pid:process.pid,port:server.port})); console.log("UNIT_B_READY");`);
        const q = value => `'${(process.platform === "win32" ? value.replaceAll("\\", "/") : value).replaceAll("'", "'\\''")}'`;
        service = { args: { name, ready: { log: "^UNIT_B_READY$", timeout: 8 },
          command: `${q(process.env.OMP_S15_BUN)} --no-env-file ${q(script)}`, i: "验证隔离命名服务" } };
        const token = randomUUID();
        const tokenFile = join(root, `token-${epoch}`);
        const pipePath = createPipeEndpoint();
        let proc;
        let stderr;
        let client;
        try {
          await writeFile(tokenFile, token, { mode: 0o600 });
          proc = Bun.spawn([candidate, "--pipe", pipePath, "--token-file", tokenFile, "--cwd", cwd,
            "--agent-dir", agentDir, "--runtime-epoch", String(epoch), "--require-s15", "true"],
          { cwd, env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(26000) });
          stderr = proc.stderr.text();
          const reader = proc.stdout.getReader();
          try {
            const first = await withDeadline(reader.read(), "正式 Worker 未侦听管道");
            assert.match(new TextDecoder().decode(first.value), /"ready":true/);
          } finally { reader.releaseLock(); }
          client = await M0PipeClient.connect(pipePath, token, 6000);
          assert.equal(client.helloAck?.ompVersion, lockedOmpVersion);
          const init = await client.call("session.init", { provider: providerName, modelId, ephemeral: true }, 12000);
          assert.ok(init.result.ok, init.result.message);
          const prompt = await client.call("session.prompt", { message: `单元 B 命名服务 ${name}`, permission: "yolo" }, 16000);
          assert.ok(prompt.result.ok, prompt.result.message);
          const app = await Bun.file(state).json();
          const response = await fetch(`http://127.0.0.1:${app.port}`, { signal: AbortSignal.timeout(4000) });
          assert.equal(await response.text(), marker);
          assert.ok(service.toolReturn?.includes("UNIT_B_READY"), service.toolReturn);
          const peer = await probeDaemon({ strict: true });
          assert.ok(peer, "候选执行后没有 daemon 响应");
          try {
            const ping = await peer.request({ op: "ping" });
            const os = await daemonProcess(ping.pid);
            assert.match(os.CommandLine, /__omp_worker_daemon/);
            assert.ok(samePath(os.ExecutablePath, candidate), "守护进程并非验收产物");
            if (epoch === 1) {
              pid = ping.pid;
              // Unix 下 spawnBreakaway 通过双 fork 脱离父进程组，守护进程由 PID 1 收养；Windows 保留直系父 PID。
              if (process.platform === "win32") assert.equal(os.ParentProcessId, proc.pid, "daemon 并非由本次编译 Worker 发起");
              else assert.ok(os.ParentProcessId === 1 || os.ParentProcessId === proc.pid, `Unix 守护进程父 PID 异常：${os.ParentProcessId}`);
              await smokeTestSessionLeaseWorker(peer);
            } else { assert.equal(ping.pid, pid, "第二个 Worker 没有复用第一个 daemon"); }
            attempts.push({ epoch, workerPid: proc.pid, daemonPid: ping.pid, daemonParentPid: os.ParentProcessId,
              selector: "__omp_worker_daemon", executableMatchesCandidate: true, servicePid: app.pid, httpMarkerMatched: true,
              ...(epoch === 1 ? { lease: "编译探针通过 daemon 双向声明、释放与探测租约" } : {}) });
            record(attempts);
          } finally { peer.close(); }
          const done = await client.call("runtime.shutdown", undefined, 8000);
          assert.ok(done.result.ok, done.result.message);
          assert.equal(await proc.exited, 0);
          await pidGone(proc.pid);
          await pidGone(app.pid);
          await assert.rejects(lstat(tokenFile), { code: "ENOENT" });
          if (process.platform !== "win32") await assert.rejects(lstat(pipePath), { code: "ENOENT" });
          Object.assign(attempts.at(-1), { workerReaped: true, serviceReaped: true });
        } catch (error) {
          if (proc?.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
          await proc?.exited;
          throw new Error(`${error.message}\n${(await stderr)?.slice(-1300) ?? ""}`);
        } finally {
          client?.close();
          await rm(tokenFile, { force: true });
          if (process.platform !== "win32") await rm(pipePath, { force: true });
        }
      }
      assert.equal(requestIndex, 4);
    } finally {
      provider.close();
      try { await stopDaemon(pid); }
      finally {
        // 失败时仍按本轮写入的服务 PID 收尾；成功路径已验证正式回收。
        for (const state of serviceStates) {
          const file = Bun.file(state);
          if (!await file.exists()) continue;
          const { pid: servicePid } = await file.json();
          if (isPidAlive(servicePid)) {
            await forceKillProcessTree(servicePid);
            await pidGone(servicePid);
          }
        }
      }
    }
    assert.equal(await probeDaemon({ strict: true }), undefined);
    return { coldStart: true, reusedByIndependentWorker: true, providerRequests: requestIndex, daemonReaped: !isPidAlive(pid) };
  });
}

/** 分列查询，避免按空格截断 Darwin 上含空格的可执行路径。 */
async function daemonProcess(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0, "隔离 daemon PID 无效");
  if (process.platform === "darwin") {
    const [parent, ExecutablePath, CommandLine] = await Promise.all(["ppid", "comm", "command"].map(field =>
      processOutput(["/bin/ps", "-ww", "-p", String(pid), "-o", `${field}=`])));
    return { ParentProcessId: Number(parent), ExecutablePath, CommandLine };
  }
  return JSON.parse(await processOutput([
    join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"), "-NoProfile", "-Command",
    `Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' | Select-Object ParentProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`,
  ]));
}

async function processOutput(argv) {
  const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(5000) });
  const [raw, stderr, exit] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  assert.equal(exit, 0, stderr);
  return raw.trim();
}

async function pidGone(pid) {
  const limit = Date.now() + 6000;
  while (isPidAlive(pid) && Date.now() < limit) await Bun.sleep(25);
  assert.equal(isPidAlive(pid), false, `隔离进程仍存在：${pid}`);
}
