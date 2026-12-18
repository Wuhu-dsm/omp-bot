import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MessageChannel } from "node:worker_threads";
import { probeDaemon, closeDaemonClient } from "@oh-my-pi/pi-coding-agent/daemon/client";
import { encodeFrame, FrameDecoder } from "@oh-my-pi/pi-coding-agent/daemon/modules/speech-frames";
import { smokeTestJudgmentCacheWorker } from "@oh-my-pi/pi-coding-agent/judgment/cache-worker-client";
import { SubagentWorker } from "@oh-my-pi/pi-coding-agent/thread/subagent-worker";
import { isPidAlive } from "@oh-my-pi/pi-utils";
import { SHELL_PROCESS_SELECTOR, workerHostEntry } from "@oh-my-pi/pi-utils/worker-host";
import { forceKillProcessTree } from "@omp-bot/host-core";

/** 按实际协议收取消息，同时用短时限让丢失首帧表现为失败。 */
function mailbox(timeout = 6000) {
  const messages = [];
  let fault;
  let changed = Promise.withResolvers();
  return {
    push(message) { messages.push(message); changed.resolve(); },
    fail(error) { fault = error; changed.resolve(); },
    async get(predicate) {
      const signal = AbortSignal.timeout(timeout);
      const abort = () => changed.resolve();
      signal.addEventListener("abort", abort, { once: true });
      try {
        for (;;) {
          const at = messages.findIndex(predicate);
          if (at >= 0) return messages.splice(at, 1)[0];
          if (fault) throw fault;
          signal.throwIfAborted();
          await changed.promise;
          changed = Promise.withResolvers();
        }
      } finally { signal.removeEventListener("abort", abort); }
    },
  };
}

/** 父端立即发帧，不等待 online 或任何线程侧信号。 */
async function runThread(selector, run) {
  const frames = mailbox();
  const child = new Worker(workerHostEntry(), { type: "module", argv: [selector] });
  const closed = Promise.withResolvers();
  child.addEventListener("message", event => frames.push(event.data));
  child.addEventListener("error", event => frames.fail(event.error ?? new Error(event.message)));
  child.addEventListener("close", event => {
    closed.resolve(event.code);
    frames.fail(new Error(`${selector} 在终态回执前退出 (${event.code})`));
  });
  try { return await run(child, frames, closed.promise); }
  finally { child.terminate(); }
}

/** 源码动态导入与编译态的消息到达时机不同，两边均以 close 作为首帧。 */
export function tabCase() {
  return runThread("__omp_worker_tab", async (thread, inbox, closed) => {
    thread.postMessage({ type: "close" });
    await inbox.get(value => value.type === "closed");
    thread.terminate();
    const exit = await withDeadline(closed, "Tab 线程未回收");
    return { sentBeforeOnline: "close", received: "closed", browserOpened: false, exit };
  });
}

/** 用 SDK 的真实客户端双向观测租约与迁移；Computer 仅允许 ping / close。 */
export async function threadCases(check, cwd) {
  await check("索引：首帧 ping 和关闭", () => runThread("__omp_worker_transcript_index", async (thread, inbox) => {
    thread.postMessage({ type: "ping" });
    const pong = await inbox.get(value => value.type === "pong");
    assert.equal(pong.type, "pong");
    return { sentBeforeOnline: "ping", received: "pong", stop: "父端 terminate（索引无 close 消息）" };
  }));
  await check("Computer：仅往返握手和关闭", () => runThread("__omp_worker_computer", async (thread, inbox, closed) => {
    const id = randomUUID();
    thread.postMessage({ type: "ping", id });
    assert.equal((await inbox.get(value => value.type === "pong")).id, id);
    thread.postMessage({ type: "close" });
    await inbox.get(value => value.type === "closed");
    // 原生 supervisor 收到 closed 后显式终止 Worker；closed 只承诺操作会话已关闭。
    thread.terminate();
    const exit = await withDeadline(closed, "Computer 线程未回收");
    return { sent: ["ping", "close"], received: ["pong", "closed"], sentBeforeOnline: "ping", exit,
      screenCapture: false, keyboard: false, mouse: false, desktopSessionOpened: false };
  }));
  await check("Tab：不创建页面，首帧关闭", tabCase);
  await check("JS Eval 线程：首帧转交端口并执行", () => runThread("__omp_worker_js_eval", async (thread, inbox, closed) => {
    const { port1, port2 } = new MessageChannel();
    port1.on("message", value => inbox.push(value));
    try {
      thread.postMessage({ type: "outbox", port: port2 }, [port2]);
      return await exerciseEval(message => thread.postMessage(message), inbox, cwd, false,
        () => withDeadline(closed, "Eval 线程未自主退出"));
    } finally { port1.close(); }
  }));
  await check("子代理线程：真实初始化、双向 RPC、退出", async () => {
    const thread = new SubagentWorker({ initTimeoutMs: 10000 });
    const release = thread.retain();
    try {
      await withDeadline(thread.ready, "子代理 boot 超时", 12000);
      const n = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
      assert.equal(await thread.link.call("ping", n), n);
      assert.equal(thread.booted, true);
      return { rawInitBeforeReady: true, booted: true, rpcEcho: true, home: thread.threadId };
    } finally {
      release();
      thread.terminate("单元 B 握手完成");
      assert.equal(thread.alive, false);
    }
  });
  await check("判断缓存：首帧触发 SQLite 迁移", async () => {
    await smokeTestJudgmentCacheWorker();
    return { sentBeforeOnline: "fixture db path", migrationMarkerRemoved: true, freelistReclaimed: true };
  });
}

/** 等待确定的退出/回执事件，避免用固定延时替代断言。 */
export async function withDeadline(promise, message, ms = 6000) {
  const timed = Promise.withResolvers();
  const timer = setTimeout(() => timed.reject(new Error(message)), ms);
  try { return await Promise.race([promise, timed.promise]); }
  finally { clearTimeout(timer); }
}

async function exerciseEval(send, inbox, cwd, expectedMain, stop) {
  const snapshot = { cwd, sessionId: `entries-${randomUUID()}` };
  send({ type: "init", snapshot });
  const init = await inbox.get(message => message.type === "ready" || message.type === "init-failed");
  assert.equal(init.type, "ready", init.error?.message);
  const nonce = randomUUID();
  send({ type: "run", runId: "actual-cell", filename: "actual-cell.js", snapshot,
    code: `console.log(JSON.stringify({ nonce: ${JSON.stringify(nonce)}, main: Bun.isMainThread, pid: process.pid }));` });
  const output = await inbox.get(message => message.type === "text" && message.runId === "actual-cell");
  const run = await inbox.get(message => message.type === "result" && message.runId === "actual-cell");
  assert.equal(run.ok, true, run.error?.message);
  const facts = JSON.parse(output.chunk);
  assert.equal(facts.nonce, nonce);
  assert.equal(facts.main, expectedMain);
  assert.equal(facts.pid === process.pid, !expectedMain);
  send({ type: "close" });
  await inbox.get(message => message.type === "closed");
  const exit = await stop();
  return { sentBeforeReady: "init", received: ["ready", "text", "result", "closed"],
    localExecutionProof: { mainThread: facts.main, separatePid: facts.pid !== process.pid, nonceMatched: true }, exit };
}

/** 候选二进制没有测试入口：进程选择器直接启动该候选。 */
export async function processCases(check, candidate, cwd) {
  await check("Shell：参数和非零退出码原样传递", async () => {
    const token = randomUUID();
    const proc = Bun.spawn([candidate, SHELL_PROCESS_SELECTOR, "--", `printf '%s' '${token}'; exit 23`], options(cwd));
    const [exit, stdout, stderr] = await Promise.all([proc.exited, proc.stdout.text(), proc.stderr.text()]);
    assert.equal(exit, 23, stderr);
    assert.equal(stdout, token);
    assert.equal(isPidAlive(proc.pid), false);
    return { exit, stdoutMatched: true, pidReaped: true };
  });
  await check("JS Eval 独立进程：首帧、执行、IPC 断开回收", async () => {
    const frames = mailbox();
    const proc = Bun.spawn([candidate, "__omp_worker_js_eval_process"], { ...options(cwd),
      ipc(message) { frames.push(message); }, onExit(_proc, code, signal) {
        frames.fail(new Error(`Eval 进程提前退出：${code ?? signal}`));
      } });
    const stderr = proc.stderr.text();
    try {
      const result = await exerciseEval(message => proc.send(message), frames, cwd, true, async () => {
        proc.disconnect();
        return proc.exited;
      });
      assert.equal(isPidAlive(proc.pid), false);
      return { ...result, pidReaped: true };
    } catch (error) {
      proc.kill("SIGKILL");
      await proc.exited;
      throw new Error(`${error.message}\n${(await stderr).slice(-1000)}`);
    }
  });
  await check("Tiny 本地模型：仅 stdin 首帧，不加载模型", () => streamPing(candidate, cwd, "__omp_worker_tiny_inference",
    { OMP_TINY_WORKER_MODEL: "lfm2.5-230m" }, request => JSON.stringify(request) + "\n"));
  await check("TTS：仅二进制首帧，不合成、不播放", () => streamPing(candidate, cwd, "__omp_worker_tts", {}, encodeFrame));
  await check("未知与明确禁用选择器：非零且不回落桌面入口", async () => {
    const result = {};
    for (const [suffix, expected] of [["unit_b_unknown", "未知"], ...[
      "stats_activity", "stats_sync", "stats_spotlight", "mnemopi_store", "mnemopi_embed", "stt", "auto_update",
    ].map(suffix => [suffix, "桌面未接入"])]) {
      const selector = `__omp_worker_${suffix}`;
      const proc = Bun.spawn([candidate, selector], options(cwd));
      const [exit, stdout, stderr] = await Promise.all([proc.exited, proc.stdout.text(), proc.stderr.text()]);
      assert.equal(exit, 1, stderr);
      assert.ok(stderr.includes(expected) && stderr.includes(selector), stderr);
      assert.equal(stdout, "");
      result[selector] = { exit, reason: expected };
    }
    return result;
  });
  await check("父进程看门狗：线程首帧触发真实孤儿回收", async () => {
    const seed = Bun.spawn([candidate, "__omp_worker_unit_b_unknown"], { ...options(cwd), stderr: "ignore" });
    await seed.exited;
    const probe = Bun.spawn([process.execPath, "watchdog", String(seed.pid)], options(cwd));
    const [exit, stdout, stderr] = await Promise.all([probe.exited, probe.stdout.text(), probe.stderr.text()]);
    assert.notEqual(exit, 0);
    assert.match(stdout, /watchdog-first-frame/);
    assert.doesNotMatch(stderr, /watchdog-not-triggered|内部 Worker.*失败/);
    assert.equal(isPidAlive(probe.pid), false);
    return { sentBeforeOnline: "parentPid", watchedPidAlreadyExited: true, pidReaped: true, exit };
  });
}

function options(cwd) {
  return { cwd, env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(12000) };
}

async function streamPing(exe, cwd, selector, env, encode) {
  const proc = Bun.spawn([exe, selector], { ...options(cwd), env: { ...process.env, ...env }, stdin: "pipe" });
  const id = randomUUID();
  proc.stdin.write(encode({ type: "ping", id }));
  await proc.stdin.flush();
  // EOF 必须在收到回复后再送；否则帧写入与硬退出可能竞争。
  const reader = proc.stdout.getReader();
  const errorText = proc.stderr.text();
  let reply;
  try {
    await withDeadline((async () => {
      const decoder = new FrameDecoder();
      const text = new TextDecoder();
      let line = "";
      while (!reply) {
        const { value, done } = await reader.read();
        if (done) throw new Error(await errorText);
        if (env.OMP_TINY_WORKER_MODEL) {
          line += text.decode(value, { stream: true });
          const eol = line.indexOf("\n");
          if (eol >= 0) reply = JSON.parse(line.slice(0, eol));
        } else {
          decoder.push(value, frame => { reply = frame.header; });
        }
      }
    })(), `${selector} 无首帧回执`);
    assert.deepEqual(reply, { type: "pong", id });
    proc.stdin.end();
    const exit = await proc.exited;
    assert.equal(isPidAlive(proc.pid), false);
    return { sentBeforeReady: "ping", received: "pong", pidReaped: true, exit };
  } finally {
    reader.releaseLock();
    if (proc.exitCode === null && proc.signalCode === null) { proc.kill("SIGKILL"); await proc.exited; }
  }
}

/** 只关闭本轮隔离守护进程；无法优雅退出时回收进程，但保留验收失败。 */
export async function stopDaemon(pid) {
  try {
    await closeDaemonClient();
    const cleanup = await probeDaemon();
    if (cleanup) {
      pid ??= cleanup.welcome.daemon.pid;
      try { await withDeadline(cleanup.request({ op: "shutdown" }), "隔离 daemon 未响应关闭"); }
      finally { cleanup.close(); }
    }
    if (pid) await daemonGone(pid);
  } catch (error) {
    if (pid && isPidAlive(pid)) {
      await forceKillProcessTree(pid);
      await daemonGone(pid);
    }
    throw error;
  }
}

async function daemonGone(pid) {
  const end = Date.now() + 6000;
  while (isPidAlive(pid) && Date.now() < end) await Bun.sleep(25);
  assert.equal(isPidAlive(pid), false, `隔离 daemon ${pid} 未退出`);
}
