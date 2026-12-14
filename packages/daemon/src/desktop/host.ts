/** 私有端口承载宿主用例，所有会话写入与人工核对仍经过认证回环和同一份账本。 */
import { randomUUID } from "node:crypto";
import { relative } from "node:path";
import {
  type DesktopSession,
  type HostRequest,
  type HostResult,
  isRecord,
  type UiCommandEnvelope,
} from "@omp-bot/contracts";
import { ControlPlane, type RuntimeOptions } from "../control.js";
import type { LoopbackHandle } from "../loopback.js";
import { ArtifactReader } from "./artifacts.js";
import { DesktopHistoryIndex } from "./history.js";
import { DesktopProjects, physicalDirectory } from "./projects.js";

interface Confirmation {
  /** 本次命令所绑定的会话。 */
  readonly sessionId: string;
  /** 用户对当前冲突集合的明确确认。 */
  readonly accepted: readonly string[];
  /** 不再一致时供前端展示的真实会话。 */
  conflicts?: DesktopSession[];
}

/** 只允许已清洗的回环错误穿过宿主边界。 */
export class PublicFailure extends Error {}

/** 控制面与本进程具有相同生命周期。 */
export class DesktopHost {
  readonly #plane: ControlPlane;
  readonly #projects: DesktopProjects;
  readonly #history = new DesktopHistoryIndex();
  readonly #artifacts = new ArtifactReader();
  readonly #pending = new Map<string, Confirmation>();
  readonly #limit: number;
  readonly #server: Promise<LoopbackHandle>;

  constructor(options: RuntimeOptions, cwd: string) {
    this.#limit = options.maxActiveWorkers ?? 3;
    const initial = physicalDirectory(cwd);
    this.#plane = new ControlPlane({
      ...options,
      maxActiveWorkers: this.#limit,
      checkAdmission: (value) => this.#checkAdmission(value),
      onEvent: (event) => {
        this.#history.observe(event);
        options.onEvent?.(event);
      },
    });
    this.#projects = new DesktopProjects(
      initial,
      this.#plane.sessions().map((row) => row.cwd),
    );
    this.#server = this.#plane.listen();
  }
  /** 必须在回环认证和监听就绪之后才能接入渲染器。 */
  async ready() {
    await this.#server;
  }
  /** 先关闭接入，等待写者退役和 WAL 落盘。 */
  async close() {
    try {
      await (await this.#server).close();
    } finally {
      await this.#plane.close();
    }
  }
  #row(id: string) {
    const row = this.#plane.sessions().find((item) => item.sessionId === id);
    if (!row) throw new Error("会话不存在");
    return row;
  }
  #checkAdmission({ sessionId, clientRequestId }: UiCommandEnvelope) {
    const confirmation = this.#pending.get(clientRequestId);
    if (!confirmation || confirmation.sessionId !== sessionId) throw new Error("未登记的桌面请求");
    const { cwd } = this.#row(sessionId);
    if (relative(physicalDirectory(cwd), cwd) !== "") throw new Error("工作目录已替换");
    const busy = this.#plane
      .sessions()
      .filter(
        (row) =>
          row.sessionId !== sessionId &&
          relative(row.cwd, cwd) === "" &&
          this.#plane.activity(row.sessionId).running,
      );
    if (!busy.length) return;
    const { accepted } = confirmation;
    if (busy.length === accepted.length && busy.every((row) => accepted.includes(row.sessionId)))
      return;
    confirmation.conflicts = busy.map((row) => this.#history.summary(this.#plane, row));
    throw new Error("请确认并发写入风险");
  }
  async #post(envelope: UiCommandEnvelope) {
    const { origin, token } = await this.#server;
    const result = await fetch(`${origin}/commands`, {
      method: "POST",
      redirect: "error",
      headers: {
        Origin: origin,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(envelope),
    });
    const reply: unknown = await result.json();
    if (!result.ok || !isRecord(reply) || reply.ok !== true)
      throw new PublicFailure(
        isRecord(reply) && typeof reply.message === "string" ? reply.message : "控制面未受理操作",
      );
  }
  async #command({ envelope, confirmed }: Extract<HostRequest, { type: "command" }>) {
    const { clientRequestId, sessionId } = envelope;
    if (this.#pending.has(clientRequestId)) throw new PublicFailure("此请求正在处理");
    const confirmation: Confirmation = { sessionId, accepted: confirmed ?? [] };
    this.#pending.set(clientRequestId, confirmation);
    try {
      await this.#post(envelope);
      return { conflicts: [] };
    } catch (error) {
      if (confirmation.conflicts) return { conflicts: confirmation.conflicts };
      throw error;
    } finally {
      this.#pending.delete(clientRequestId);
    }
  }
  /** 每个请求由接收端重新校验；目录或核对权限只存在于 Main 私有管道。 */
  async request(input: HostRequest): Promise<HostResult<HostRequest>> {
    const plane = this.#plane;
    switch (input.type) {
      case "list": {
        const project = await this.#projects.describe(this.#projects.initial);
        const sessions = plane
          .sessions()
          .map((row) => this.#history.summary(plane, row))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        return {
          project,
          sessions,
          activeWorkers: plane.activeWorkers,
          maxActiveWorkers: this.#limit,
        };
      }
      case "authorize":
        return this.#projects.authorize(input.cwd);
      case "project":
        return this.#projects.describe(input.cwd);
      case "create": {
        const cwd = await this.#projects.resolve(input.cwd);
        const id = plane.register(cwd);
        return this.#history.summary(plane, this.#row(id));
      }
      case "snapshot":
        return {
          ...plane.snapshot(input.sessionId),
          ...plane.activity(input.sessionId),
          ...this.#history.live(input.sessionId),
        };
      case "history":
        return this.#history.page(this.#row(input.sessionId), input.after);
      case "artifact":
        return this.#artifacts.read(plane.artifactRoot(input.sessionId), input.ref, input.offset);
      case "candidate":
        return plane.candidate(input.sessionId, input.operationId);
      case "decide": {
        const { sessionId, operationId, decision } = input;
        const { late } = plane.candidate(sessionId, operationId);
        if (decision === "accept_receipt" && !late) throw new PublicFailure("尚无可采纳的迟到回执");
        await this.#post({
          clientRequestId: randomUUID(),
          sessionId,
          command:
            decision === "keep_unknown"
              ? { type: "reconcile_outcome", operationId, decision }
              : {
                  type: "reconcile_outcome",
                  operationId,
                  decision,
                  receiptSummary: `核对原始回执：${late?.status}`,
                },
        });
        return null;
      }
      case "command":
        return this.#command(input);
    }
  }
}
