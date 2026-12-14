/** 只在共享配置通过预检后随 SDK 一起加载。 */
import { randomUUID } from "node:crypto";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import type {
  ExtensionUIContext,
  ExtensionUIDialogOptions,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import {
  type ExtensionApprovalAnswer,
  type ExtensionApprovalPrompt,
  type ExtensionUIRequest,
  type ExtensionUIResponse,
  type ExtensionUIResponseContext,
  type MirroredUiState,
  measureJsonUtf8Bytes,
} from "@omp-bot/contracts";
import type { WorkerChannel } from "./channel.js";
import { writeArtifact } from "./projection.js";

type Approval = {
  request: ExtensionUIRequest;
  resolve: (answer: ExtensionApprovalAnswer) => void;
};

/** 终端专用原语沿用 SDK 无终端默认值，审批只有收到本租约显式答复才可放行。 */
export class ToolUi {
  readonly #channel: WorkerChannel;
  readonly #dir: string;
  readonly #pending = new Map<string, Approval>();
  readonly #consumed = new Set<string>();
  #mirror: MirroredUiState = { revision: -1, editorText: "", toolsExpanded: false };

  constructor(channel: WorkerChannel, dir: string) {
    this.#channel = channel;
    this.#dir = dir;
  }

  /** 将原生工具回调绑定到控制面；不暴露终端能力。 */
  bind(): ExtensionUIContext {
    const ui = createNoOpUIContext(() => false);
    ui.approve = (prompt, options) => this.#approve(prompt, options);
    ui.getEditorText = () => this.#mirror.editorText;
    ui.getToolsExpanded = () => this.#mirror.toolsExpanded;
    return ui;
  }

  get waiting(): boolean {
    return this.#pending.size > 0;
  }

  /** 对迟到镜像不倒退。 */
  sync(state: MirroredUiState): void {
    if (state.revision > this.#mirror.revision) this.#mirror = state;
  }

  /** 只接受本进程实际发起的原请求。 */
  context(id: string): ExtensionUIResponseContext {
    const pending = this.#pending.get(id);
    if (!pending) throw new Error("审批不存在或已失效");
    return { activeUiRequest: pending.request, consumedRequestIds: this.#consumed };
  }

  /** 仅接收经下行帧校验与授权范围收敛后的结果。 */
  answer(response: ExtensionUIResponse): void {
    if (response.primitive !== "approve") throw new Error("响应与原请求不符");
    this.#finish(
      response.requestId,
      response.result.kind === "submit" ? response.result.answer : "deny",
    );
  }

  #finish(id: string, answer: ExtensionApprovalAnswer, reason?: string): void {
    const current = this.#pending.get(id);
    if (!current) return;
    this.#pending.delete(id);
    this.#consumed.add(id);
    if (reason)
      this.#channel.send({
        type: "extension_ui_cancel",
        cancel: { ...this.#channel.lease, requestId: id, reason },
      });
    current.resolve(answer);
  }

  async #approve(
    prompt: ExtensionApprovalPrompt,
    options?: ExtensionUIDialogOptions,
  ): Promise<ExtensionApprovalAnswer> {
    const signal = options?.signal;
    if (signal?.aborted) return "deny";
    const requestId = randomUUID();
    const identity = { ...this.#channel.lease, requestId, primitive: "approve" as const };
    const request: ExtensionUIRequest =
      measureJsonUtf8Bytes(prompt) <= 60 * 1024
        ? { ...identity, prompt }
        : {
            ...identity,
            prompt: { ...prompt, full: "审批内容见附件", compact: "请核对完整审批内容" },
            promptRef: writeArtifact(this.#dir, "ui_prompt", Buffer.from(JSON.stringify(prompt))),
          };
    const { promise, resolve } = Promise.withResolvers<ExtensionApprovalAnswer>();
    const cancel = () => this.#finish(requestId, "deny", "请求已撤销");
    let timer: NodeJS.Timeout | undefined;
    this.#pending.set(requestId, { request, resolve });
    try {
      signal?.addEventListener("abort", cancel, { once: true });
      this.#channel.send({ type: "extension_ui_request", request });
      if (options?.timeout !== undefined) {
        options.onTimeoutStart?.();
        timer = setTimeout(() => {
          this.#finish(requestId, "deny", "等待审批超时");
          options.onTimeout?.();
        }, options.timeout);
      }
      return await promise;
    } finally {
      this.#pending.delete(requestId);
      signal?.removeEventListener("abort", cancel);
      clearTimeout(timer);
    }
  }
}
