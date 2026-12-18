import * as crypto from "node:crypto";
import { watch } from "node:fs";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import {
  FrameDecoder,
  LOCKED_OMP_VERSION,
  M1_WORKER_CAPABILITIES,
  M2_S15_REQUIRED_CAPABILITIES,
  M2_S2_REQUIRED_CAPABILITIES,
  PROTOCOL_VERSION,
  WORKFLOW_MODES_CAPABILITY,
  encodeFrame,
  type DecodedFrame,
  type HelloRequestBody,
  type RequestBody,
  type ScheduledPromptItem,
  type SessionJobItem,
  type SessionJobsSummary,
  type SessionServicesSummary,
  type WorkerJobRef,
  type SessionInitParams,
  type SessionStateSnapshot,
  type UiResponseBody,
} from "@omp-bot/protocol";

/**
 * 供 session-pool.test.ts 使用的轻量协议模拟 Worker。
 * 真实走 Named Pipe / UDS 二进制帧协议，支持模拟慢命令、UI 交互与持久化落盘行为。
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i]?.startsWith("--") && argv[i + 1]) {
      map.set(argv[i]!, argv[i + 1]!);
    }
  }
  const pipePath = map.get("--pipe")!;
  const tokenFile = map.get("--token-file")!;
  const cwd = path.resolve(map.get("--cwd") ?? process.cwd());
  const epoch = Number.parseInt(map.get("--runtime-epoch") ?? "1", 10);
  const s15 = map.get("--require-s15") === "true" || map.get("--mock-case") === "candidate-without-flag";
  const mockCase = map.get("--mock-case");
  const expectedToken = (await fs.readFile(tokenFile, "utf-8")).trim();
  await fs.rm(tokenFile, { force: true }).catch(() => {});

  let sessionFile: string | null = null;
  let sessionId: string | null = null;
  let initialized = false;
  let isStreaming = false;
  let preview: { anchorId: string; text: string } | undefined;
  let releasePreview: (() => void) | undefined;
  let sessionInstanceId: string | null = null;
  let jobs: SessionJobsSummary = { known: mockCase === "empty-known", running: 0, pendingDelivery: 0 };
  let services: SessionServicesSummary = { known: mockCase === "empty-known", starting: 0, heldLeases: 0 };
  let seq = 0;
  let sleepMode = "";
  let cancelled = false;
  let serviceRunning = true;
  let computerEnabled = false;
  let trustedProviders: string[] = [];
  let modelVersion = 1;
  let schedule: ScheduledPromptItem[] = [];
  const job = (): SessionJobItem => ({
    ref: { sessionInstanceId: sessionInstanceId!, ownerId: "owner", jobId: "job", generation: 1 },
    type: "bash", origin: "shellChild", status: "running", queued: false, label: "fixture",
    startedAt: 1, holdsRun: false, pendingDelivery: false, resultConsumed: false,
  });
  const waitGate = async (name: string): Promise<void> => {
    const gate = Promise.withResolvers<void>();
    const watcher = watch(cwd, (_event, file) => { if (file === name) gate.resolve(); });
    try {
      if (!(await Bun.file(path.join(cwd, name)).exists())) await gate.promise;
    } finally {
      watcher.close();
    }
  };
  const pendingUi = new Map<string, (res: UiResponseBody) => void>();

  let activeSocket: net.Socket | null = null;
  const send = (kind: string, body: unknown, requestId?: string, frameEpoch = epoch, eventSeq?: number): void => {
    if (!activeSocket || activeSocket.destroyed) {
      return;
    }
    activeSocket.write(
      encodeFrame(
        { kind: kind as never, requestId, runtimeEpoch: frameEpoch,
          seq: kind === "event" ? eventSeq ?? ++seq : undefined, timestamp: Date.now() },
        body,
      ),
    );
  };

  const server = net.createServer((socket) => {
    socket.on("close", () => {
      if (sleepMode === "disconnect" || sleepMode === "cancel-disconnect" || sleepMode === "cancel-before-accept") {
        server.close(() => process.exit(0));
      }
    });
    const decoder = new FrameDecoder();
    let authed = false;
    socket.on("data", (chunk: Buffer) => {
      const frames: DecodedFrame[] = decoder.push(
        new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
      );
      for (const frame of frames) {
        if (!authed) {
          const hello = frame.body as HelloRequestBody;
          if (frame.header.kind !== "hello" || hello.token !== expectedToken) {
            socket.destroy();
            return;
          }
          authed = true;
          activeSocket = socket;
          const caps = map.get("--require-s2") === "true" && mockCase === "children" ? M2_S2_REQUIRED_CAPABILITIES
            : s15 ? M2_S15_REQUIRED_CAPABILITIES : M1_WORKER_CAPABILITIES;
          send("hello_ack", {
            protocolVersion: mockCase === "wrong-protocol" ? PROTOCOL_VERSION - 1 : PROTOCOL_VERSION,
            runtimeEpoch: mockCase === "wrong-runtime" ? epoch - 1 : epoch,
            ompVersion: s15 && mockCase !== "wrong-sdk" ? LOCKED_OMP_VERSION : `${LOCKED_OMP_VERSION}-mock`,
            pid: process.pid,
            cwd,
            nativeInfo: { loaded: true, nativesDir: null, detail: "mock" },
            capabilities: mockCase === "missing-capability" ? caps.slice(0, -1)
              : mockCase === "schedule" ? [...caps, WORKFLOW_MODES_CAPABILITY] : caps,
          }, undefined, mockCase === "wrong-header" ? epoch - 1 : epoch);
          if (mockCase?.startsWith("wrong-") || mockCase === "missing-capability") {
            socket.once("close", () => server.close(() => process.exit(0)));
          }
          continue;
        }

        const reqId = frame.header.requestId ?? "";
        if (frame.header.kind === "ui_response" && reqId) {
          const resolver = pendingUi.get(reqId);
          pendingUi.delete(reqId);
          resolver?.(frame.body as UiResponseBody);
          continue;
        }
        if (frame.header.kind !== "request") {
          continue;
        }

        const req = frame.body as RequestBody;
        if (req.command === "session.cancel_job" && sleepMode === "cancel-before-accept") {
          socket.end();
          continue;
        }
        send("accepted", { command: req.command }, reqId);
        const ok = (data: unknown) => send("result", { ok: true, command: req.command, data }, reqId);

        if (req.command === "ping") {
          send("result", { ok: true, command: req.command, data: { pong: true } }, reqId);
        } else if (req.command === "session.init") {
          const params = (req.params ?? {}) as SessionInitParams;
          const init = async () => {
            if (params.modelId === "gated-init") {
              send("event", { type: "notice", message: "init-started" });
              await waitGate("init.release");
            }
            initialized = true;
            trustedProviders = params.trustedProviders ?? [];
            computerEnabled = params.computer?.enabled === true;
            preview = undefined;
            sessionId = "mock-sess";
            sessionInstanceId = crypto.randomUUID();
            jobs = { known: true, running: 0, pendingDelivery: 0 };
            services = { known: true, starting: 0, heldLeases: 0 };
            cancelled = false;
            sessionFile = params.sessionPath ?? (params.ephemeral === false ? path.join(cwd, `lazy-${crypto.randomUUID().slice(0, 6)}.jsonl`) : null);
            if (mockCase === "schedule") {
              const log = params.sessionPath ? await fs.readFile(params.sessionPath, "utf-8") : "";
              schedule = log.trim().split("\n").filter(Boolean).map(line => JSON.parse(line))
                .findLast(entry => entry.customType === "scheduled_prompts")?.data.prompts ?? [];
              if (epoch > 1) {
                // 在初始化回执之前模拟退回，首项等待答复，第二项跨到就绪后再答复。
                const [first, second] = schedule.filter(item => item.text.startsWith("退回"));
                if (first) {
                  const requestReturn = (item: ScheduledPromptItem) => {
                    const { promise, resolve } = Promise.withResolvers<UiResponseBody>();
                    const id = `schedule-return-${epoch}-${item.id}`;
                    pendingUi.set(id, resolve);
                    send("ui_request", { method: "schedule_return", scheduleReturn: item, message: "模型不可用" }, id);
                    return promise;
                  };
                  send("ui_request", { method: "schedule_return", scheduleReturn: first }, "old-return", epoch - 1);
                  const answer = requestReturn(first);
                  send("event", { type: "agent_end", isError: true });
                  if (second) void requestReturn(second).then(result =>
                    send("event", { type: "notice", message: `second-return:${result.value}` }));
                  const result = await answer;
                  send("event", { type: "notice", message: `first-return:${result.value}` });
                }
              }
            }
            const snap: SessionStateSnapshot = {
              initialized, sessionId, sessionFile, provider: params.provider ?? "mock",
              modelId: params.modelId ?? "mock-1", isStreaming, eventCount: seq,
              ...(s15 ? { sessionInstanceId, jobs, services } : {}),
              ...(mockCase === "schedule" ? { schedule: { items: schedule } } : {}),
            };
            ok(snap);
            if (mockCase === "schedule" && epoch > 1) {
              send("event", { type: "schedule_state", schedule: { items: [
                { id: 999, text: "旧纪元", dueAt: 0, createdAt: 0 },
              ] } }, undefined, epoch - 1);
            }
            // 同一批流中，较新的作业摘要绝不能被 init 快照回写覆盖。
            if (params.modelId === "active-after-init") {
              jobs = { known: true, running: 1, pendingDelivery: 0 };
              send("event", { type: "jobs_changed", jobs });
            }
          };
          void init();
        } else if (req.command === "session.control_subagent") {
          const found = req.params?.agentId === "target" && req.params.turnId === "current";
          if (found) send("event", { type: "ui_cancelled", requestId: "target" });
          ok(found);
        } else if (req.command === "session.prompt") {
          const msg = String(req.params?.message ?? "");
          if (msg === "CLEAR_SCHEDULE") {
            schedule = [];
            const row = { type: "custom", customType: "scheduled_prompts", data: { prompts: schedule } };
            void fs.appendFile(sessionFile!, `\n${JSON.stringify(row)}\n`).then(() => ok({ completed: true }));
          } else if (msg.startsWith("SLEEP:")) {
            sleepMode = msg.slice("SLEEP:".length);
            ok({ completed: true });
          } else if (msg.startsWith("SUMMARY:")) {
            // 先发权威快照，再发旧纪元和重复序号的伪造空闲快照。
            [jobs, services] = JSON.parse(msg.slice("SUMMARY:".length));
            send("event", { type: "jobs_changed", jobs });
            send("event", { type: "services_changed", services });
            const empty = { known: true, running: 0, pendingDelivery: 0 };
            send("event", { type: "jobs_changed", jobs: empty }, undefined, epoch - 1);
            send("event", { type: "jobs_changed", jobs: empty }, undefined, epoch, seq - 2);
            ok({ completed: true });
            if (mockCase === "async-release" && services.heldLeases > 0) {
              void waitGate("service.release").then(() => {
                services = { known: true, starting: 0, heldLeases: 0 };
                send("event", { type: "services_changed", services });
              });
            }
          } else if (msg === "CHILDREN") {
            send("event", { type: "agent_start" });
            pendingUi.set("sibling", result => {
              send("event", { type: "agent_end" });
              ok({ completed: result.cancelled });
            });
            for (const agentId of ["target", "sibling"]) {
              send("ui_request", { method: "confirm", meta: { subagent: { agentId, name: "同名", turnId: "current" } } }, agentId);
            }
          } else if (msg === "TRIGGER_UI") {
            const uiReqId = `ui-${crypto.randomUUID().slice(0, 8)}`;
            const waitUi = new Promise<UiResponseBody>((resolve) => {
              pendingUi.set(uiReqId, resolve);
            });
            send("ui_request", { method: "confirm", title: "确认操作", message: "继续？" }, uiReqId);
            void waitUi.then((uiRes) => {
              send("result", { ok: true, command: req.command, data: { completed: !uiRes.cancelled } }, reqId);
            });
          } else if (msg === "HOLD_FOREVER") {
            isStreaming = true;
            send("event", { type: "agent_start" });
          } else {
            send("event", { type: "agent_start" });
            send("event", { type: "message_delta", role: "assistant", deltaKind: "text", delta: `echo:${msg}` });
            const started = req.params?.startedAt;
            if (typeof started === "number") {
              preview = { anchorId: `settled-${msg}`, text: msg };
              send("event", { type: "agent_end", settlement: { anchorId: preview.anchorId, started, ended: Date.now() } });
              releasePreview?.();
              releasePreview = undefined;
            } else send("event", { type: "agent_end" });
            send("result", { ok: true, command: req.command, data: { completed: true } }, reqId);
          }
        } else if (req.command === "session.get_state") {
          ok({
            initialized, sessionId, sessionFile, provider: "mock", modelId: "mock-1",
            isStreaming, eventCount: seq, ...(s15 ? { sessionInstanceId, jobs, services } : {}),
          });
        } else if (req.command === "session.schedule_add") {
          const item = { id: schedule.length + 1, dueAt: Number(req.params?.when), text: String(req.params?.text), createdAt: 0 };
          schedule = [...schedule, item];
          const snapshot = { items: schedule };
          const row = { type: "custom", customType: "scheduled_prompts", data: { prompts: schedule } };
          void fs.appendFile(sessionFile!, `\n${JSON.stringify(row)}\n`).then(() => {
            send("event", { type: "schedule_state", schedule: snapshot });
            ok({ item, snapshot });
          });
        } else if (req.command === "session.schedule_list") {
          ok({ items: schedule });
        } else if (req.command === "session.pause_set") {
          const pause = { paused: req.params?.paused === true };
          send("event", { type: "pause_state", pause });
          ok(pause);
        } else if (req.command === "session.set_computer") {
          computerEnabled = req.params?.enabled === true;
          ok(undefined);
        } else if (req.command === "session.get_capabilities") {
          ok({ status: initialized ? "ready" : "uninitialized", sessionId, sessionInstanceId,
            policyVersion: "m2-s1.5.v1", ompVersion: LOCKED_OMP_VERSION, provider: "mock", modelId: "mock-1",
            capabilities: computerEnabled ? [{ name: "computer", surface: "eval_prelude", source: "builtin",
              enabled: true, advertised: "advertised" }] : [], denials: [] });
        } else if (req.command === "session.list_services") {
          ok({ status: "ready", items: serviceRunning ? [{
            id: "build-1", project: cwd, name: "监听构建", leases: 2, generation: "g1", status: "running", canStop: true,
          }] : [] });
        } else if (req.command === "session.stop_service") {
          const item = req.params?.item as { leases: number; id: string };
          if (!serviceRunning || item?.id !== "build-1" || item.leases !== 2) ok({ outcome: "changed" });
          else {
            serviceRunning = false;
            ok({ outcome: "stopped" });
          }
        } else if (req.command === "session.list_jobs") {
          ok({ status: initialized ? "ready" : "uninitialized", sessionInstanceId,
            running: initialized ? [job()] : [], recent: [], summary: jobs });
        } else if (req.command === "session.cancel_job" || req.command === "session.inspect_job") {
          const ref = req.params?.ref as WorkerJobRef;
          const matches = ref.sessionInstanceId === sessionInstanceId && ref.ownerId === "owner" &&
            ref.jobId === "job" && ref.generation === 1;
          if (req.command === "session.inspect_job") {
            ok(matches ? { status: "ok", item: job() } : { status: "not_found" });
          } else if (!matches) {
            ok({ outcome: "not_found" });
          } else if (sleepMode === "cancel-disconnect") {
            socket.end();
          } else {
            ok({ outcome: cancelled ? "already_settled" : "cancel_requested", ref });
            cancelled = true;
          }
        } else if (req.command === "runtime.sleep_if_idle") {
          void (async () => {
            if (req.params?.expectedRuntimeEpoch !== epoch) {
              send("result", { ok: false, command: req.command, message: "wrong epoch" }, reqId);
              return;
            }
            if (sleepMode) {
              send("event", { type: "notice", message: "sleep-started" });
              await waitGate("sleep.release");
            }
            if (sleepMode === "busy") {
              jobs = { known: true, running: 1, pendingDelivery: 0 };
              send("event", { type: "jobs_changed", jobs });
              ok({ outcome: "busy", reasons: ["running_jobs", "artifact_cleanup"], jobs, services });
            } else if (sleepMode === "disconnect") {
              socket.end();
            } else {
              if (sleepMode === "gated-exit") send("event", { type: "notice", message: "sleep-accepted" });
              ok({ outcome: "sleeping" });
              if (sleepMode === "gated-exit") await waitGate("exit.release");
              server.close(() => process.exit(0));
            }
          })();
        } else if (req.command === "session.invalidate_models") {
          modelVersion++;
          ok(undefined);
        } else if (req.command === "session.list_models") {
          send("result", {
            ok: true,
            command: req.command,
            data: [{ provider: "mock", id: `mock-${modelVersion}`, name: "Mock 1", reasoning: false,
              efforts: [], speeds: [], contextWindow: 128000 }, ...trustedProviders.map(file => ({
                provider: path.basename(file, ".ts"), id: "plugin-model", name: "Plugin Model", reasoning: false,
                efforts: [], speeds: [], contextWindow: 128000,
              }))],
          }, reqId);
        } else if (req.command === "session.context_preview") {
          const data = preview && req.params?.anchorId === preview.anchorId ? { text: preview.text } : null;
          const reply = () => send("result", { ok: true, command: req.command, data }, reqId);
          // 允许测试明确地把旧查询的回执推迟到下一次结算之后。
          if (req.params?.offset === 1) releasePreview = reply;
          else reply();
        } else if (req.command === "runtime.shutdown") {
          send("result", { ok: true, command: req.command, data: { shuttingDown: true } }, reqId);
          server.close(() => process.exit(0));
        }
      }
    });
  });

  if (process.platform !== "win32") {
    await fs.rm(pipePath, { force: true }).catch(() => {});
  }
  await new Promise<void>((resolve) => server.listen(pipePath, resolve));
  process.stdout.write(`${JSON.stringify({ ready: true, pid: process.pid })}\n`);
}

await main();
