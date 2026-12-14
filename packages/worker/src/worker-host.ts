/** 单租约宿主。SDK 仅在授权、运行时版本和共享配置均已通过预检后才允许求值。 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import type {
  ManagedDown,
  ManagedSession,
  ReportedOperationStatus,
  ScheduleMutation,
  SessionCommand,
  WorkerPinReason,
} from "@omp-bot/contracts";
import { decodeLines, responseKey, WorkerChannel } from "./channel.js";
import { preflightSharedConfig } from "./preflight.js";
import { checkRuntime } from "./runtime-check.js";
import type { createManagedAgent, ManagedAgent } from "./sdk-adapter.js";
import { initializeSdkEnvironment } from "./sdk-environment.js";
import type { ToolUi } from "./tool-ui.js";

type Command = Extract<ManagedDown, { type: "schedule_mutation" | "session_command" }>;
type LoadAgent = () => Promise<typeof createManagedAgent>;

type Agent = {
  execute(command: SessionCommand | ScheduleMutation): Promise<ReportedOperationStatus>;
  dispose(): Promise<void>;
  pins(): WorkerPinReason[];
};

class WorkerHost {
  readonly channel = new WorkerChannel();
  readonly #load: LoadAgent;
  #agent?: Agent;
  #ui?: ToolUi;
  #draining = false;
  #lastPins = "";
  #running = 0;

  constructor(load: LoadAgent) {
    this.#load = load;
  }

  /** 处理数据时不能等待 prompt 完成，否则插话、中止及心跳会被流式执行饿死。 */
  receive = (raw: unknown): void => {
    const key = responseKey(raw);
    const frame = this.channel.receive(raw, key ? this.#ui?.context(key) : undefined);
    if (!frame) return;
    if (frame.type === "heartbeat") {
      this.tick(true);
      return;
    }
    if (frame.type === "file_permit") {
      this.channel.grantPermit(frame.writeId);
      return;
    }
    if (this.#draining) throw new Error("租约正在退出");
    if (frame.type === "initialize") {
      void this.#start(frame.session);
      return;
    }
    if (frame.type === "drain_request") {
      this.#draining = true;
      void this.#shutdown();
      return;
    }
    if (!this.#agent || !this.#ui) throw new Error("内核尚未就绪");
    if (frame.type === "ui_state_sync") this.#ui.sync(frame.state);
    else if (frame.type === "extension_ui_response") this.#ui.answer(frame.response);
    else void this.#execute(this.#agent, frame);
  };

  async #start(session: ManagedSession): Promise<void> {
    let code: "incompatible_session_readonly" | "session_readonly_quarantined" =
      "incompatible_session_readonly";
    try {
      checkRuntime();
      if (
        resolve(process.env.PI_CODING_AGENT_DIR ?? "") !== session.agentDir ||
        realpathSync.native(process.cwd()) !== realpathSync.native(session.cwd)
      ) {
        throw new Error("内核目录与被授权工作区不一致");
      }
      preflightSharedConfig(session.agentDir, session.cwd);
      await initializeSdkEnvironment(session);
      code = "session_readonly_quarantined";
      await this.#open(session);
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "incompatible_session_readonly"
      ) {
        code = error.code;
      }
      this.channel.send({ type: "startup_failed", code }, 72);
    }
  }

  async #open(session: ManagedSession): Promise<void> {
    // 两个模块都依赖有全局配置副作用的 SDK，禁止提升到预检之前。
    const [create, { ToolUi }, { createProjection }] = await Promise.all([
      this.#load(),
      import("./tool-ui.js"),
      import("./projection.js"),
    ]);
    let agent: ManagedAgent | undefined;
    const project = createProjection(session.artifactDir, () => agent?.projectionContext());
    agent = await create(
      session,
      this.channel.assertLive,
      (raw) => {
        // 上游 #emit 会吞掉订阅者异常。投影或写出失败必须在回调返回前围栏，
        // 否则后续 completed 会抹掉丢帧证据，甚至误清理原生定时定义。
        try {
          const event = project(raw, this.channel.header);
          if (event) this.channel.send({ type: "session_event", event });
        } catch {
          this.channel.stop(73);
        }
      },
      () => this.channel.send({ type: "schedules_changed" }),
      this.channel,
    );
    this.#ui = new ToolUi(this.channel, session.artifactDir);
    await agent.setToolUIContext(this.#ui.bind(), true);
    this.#agent = agent;
    this.channel.send({
      type: "ready",
      sessionFile: agent.sessionFile,
      modelId: agent.modelId,
      modelIdentity: agent.modelIdentity,
    });
    this.tick();
  }

  async #execute(agent: Agent, frame: Command): Promise<void> {
    this.#running++;
    this.tick();
    try {
      const status = await agent.execute(frame.command);
      const { sessionId, leaseEpoch, operationId } = frame;
      this.channel.send({
        type: "operation_outcome",
        outcome: { sessionId, leaseEpoch, operationId, status },
      });
    } catch (error) {
      // 未能证明终态时绝不合成 failed，由控制面租约裁决。
      const quarantined =
        error instanceof Error && "code" in error && error.code === "session_readonly_quarantined";
      this.channel.stop(quarantined ? 72 : 73);
    } finally {
      this.#running--;
    }
    this.tick();
  }

  /** 心跳应答复用实时状态；无变化的应答不重置空闲时间，也不触发 GC。 */
  tick = (heartbeat = false): void => {
    this.channel.assertLive();
    if (!this.#agent || this.#draining) return;
    const pins = new Set(this.#agent.pins());
    if (this.#ui?.waiting) pins.add("awaiting_human_ui");
    if (this.#running) pins.add("streaming");
    const pinReasons = [...pins];
    const key = pinReasons.join(",");
    const changed = this.#lastPins !== key;
    if (!changed && !heartbeat) return;
    this.#lastPins = key;
    this.channel.send({
      type: "worker_state",
      snapshot: {
        state: "hot",
        exitConfirmed: false,
        lockReleased: false,
        isolationState: "normal",
        pinReasons,
      },
    });
    if (changed && !key) Bun.gc(true);
  };

  async #shutdown(): Promise<void> {
    try {
      await this.#agent?.dispose();
    } catch {
      this.channel.stop(71);
    }
    this.channel.stop(0);
  }
}

/** 将写权绑定到私有管道生命周期。 */
export function runWorker(load: LoadAgent): void {
  const host = new WorkerHost(load);
  const disconnect = () => host.channel.stop(73);
  process.stdin.on("end", disconnect).on("close", disconnect).on("error", disconnect);
  process.stdout.on("error", disconnect);
  process.on("uncaughtException", disconnect).on("unhandledRejection", disconnect);
  process.stdin.on("data", decodeLines(host.receive));
  setInterval(host.tick, 500);
}
