/** 只在共享配置通过预检后随 SDK 一起加载。 */
import { randomUUID } from "node:crypto";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import type {
  ExtensionUIContext,
  ExtensionUIDialogOptions,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import { ToolError } from "@oh-my-pi/pi-coding-agent/tools/tool-errors";
import {
  type ExtensionUIRequest,
  type ExtensionUIResponse,
  type ExtensionUIResponseContext,
  type ExtensionUISignal,
  isRendererSafeUiResponse,
  type MirroredUiState,
  measureJsonUtf8Bytes,
  validateExtensionUIResponse,
  validateExtensionUISignal,
  validateMirroredUiState,
} from "@omp-bot/contracts";
import { readArtifact } from "./artifact-store.js";
import type { WorkerChannel } from "./channel.js";
import { hasPasswordControl } from "./tool-ui-form-policy.js";
import {
  makeWireRequest,
  selectChoices,
  type ToolUiDraft,
  uiPayloadBudget,
} from "./tool-ui-requests.js";
import { askResult, formResult, matchesToolAnswer } from "./tool-ui-results.js";

type Channel = Pick<WorkerChannel, "lease" | "header" | "send">;

const passwordFormDenied = "普通表单不能采集密码，已拒绝整张表单。";

interface Pending {
  /** 原始请求；外置时不以预览代替源内容。 */
  readonly request: ExtensionUIRequest;
  /** 向渲染端展示的工件引用（如有）。 */
  readonly promptRef: ExtensionUIRequest["promptRef"];
  /** 每次请求只解析一次；未成功提交时得到空值。 */
  readonly resolve: (answer?: ExtensionUIResponse) => void;
  /** 仅 Worker 持有的超时使用单调截止时间。 */
  readonly deadline: number | undefined;
  /** 保持超时通知和撤销使用同一条消费路径。 */
  readonly expire: () => void;
}

/** 将原生工具的人机交互绑定到当前进程租约，不代理终端能力。 */
export class ToolUi {
  readonly #pending = new Map<string, Pending>();
  #mirror: MirroredUiState = { revision: 0, editorText: "", toolsExpanded: false };
  #hasMirror = false;
  #editorRevision = 0;

  constructor(
    private readonly channel: Channel,
    private readonly artifactDir: string,
  ) {}

  /** 接通八类卡、八类信号和两个同步镜像。 */
  bind(): ExtensionUIContext {
    const ui = createNoOpUIContext(() => false);
    ui.supportsEditor = true;
    ui.timeoutStartsOnPresentation = true;
    ui.select = async (title, options, dialog) => {
      const choices = selectChoices(options);
      const answer = await this.#request(
        { primitive: "select", title, options: choices.options },
        dialog,
      );
      if (answer?.primitive !== "select" || answer.result.kind !== "submit") return;
      const { value } = answer.result;
      return choices.originals?.get(value) ?? value;
    };
    ui.confirm = async (title, message, dialog) => {
      const answer = await this.#request({ primitive: "confirm", title, message }, dialog);
      return (
        answer?.primitive === "confirm" &&
        answer.result.kind === "submit" &&
        answer.result.confirmed
      );
    };
    ui.input = async (title, placeholder, dialog) => {
      const answer = await this.#request(
        {
          primitive: "input",
          title,
          ...(placeholder === undefined ? {} : { placeholder }),
          ...(dialog?.secret === undefined ? {} : { secret: dialog.secret }),
        },
        dialog,
      );
      return answer?.primitive === "input" && answer.result.kind === "submit"
        ? answer.result.value
        : undefined;
    };
    ui.editor = async (title, prefill, dialog, editor) => {
      const answer = await this.#request(
        {
          primitive: "editor",
          title,
          ...(prefill === undefined ? {} : { prefill }),
          ...(editor?.promptStyle === undefined ? {} : { promptStyle: editor.promptStyle }),
        },
        dialog,
      );
      return answer?.primitive === "editor" && answer.result.kind === "submit"
        ? answer.result.value
        : undefined;
    };
    ui.askDialog = async (questions, dialog) => {
      const original = questions.map((question) => ({
        ...question,
        options: question.options.map((option) => ({ ...option })),
      }));
      const answer = await this.#request({ primitive: "askDialog", questions: original }, dialog);
      return answer?.primitive === "askDialog" ? askResult(original, answer.result) : undefined;
    };
    ui.formDialog = async (html, dialog) => {
      if (dialog?.signal?.aborted) return undefined;
      // 在生成请求、提示工件或计时前整表拒绝，原生 ask 不会获得任何答案。
      if (hasPasswordControl(html)) throw new ToolError(passwordFormDenied);
      const answer = await this.#request({ primitive: "formDialog", html }, dialog);
      return answer?.primitive === "formDialog" && answer.result.kind === "submit"
        ? formResult(answer.result)
        : undefined;
    };
    ui.declinableFormDialog = async (html, dialog) => {
      if (dialog?.signal?.aborted) return "cancel";
      if (hasPasswordControl(html)) {
        this.#signal({ type: "notify", level: "warning", message: passwordFormDenied });
        return "decline";
      }
      const answer = await this.#request({ primitive: "declinableFormDialog", html }, dialog);
      if (answer?.primitive !== "declinableFormDialog") return "cancel";
      if (answer.result.kind === "submit") return formResult(answer.result);
      return answer.result.kind === "declined" ? "decline" : "cancel";
    };
    ui.approve = async (prompt, dialog) => {
      const original = {
        ...prompt,
        ...(prompt.grants && { grants: prompt.grants.map((grant) => ({ ...grant })) }),
      };
      const answer = await this.#request({ primitive: "approve", prompt: original }, dialog);
      return answer?.primitive === "approve" && answer.result.kind === "submit"
        ? answer.result.answer
        : "deny";
    };
    this.#bindSignals(ui);
    return ui;
  }

  #bindSignals(ui: ExtensionUIContext): void {
    ui.notify = (message, level) =>
      this.#signal({ type: "notify", message, ...(level && { level }) });
    ui.setStatus = (key, text) => this.#signal({ type: "setStatus", key, text: text ?? null });
    ui.setWorkingMessage = (message) =>
      this.#signal({ type: "setWorkingMessage", message: message ?? null });
    ui.setTitle = (title) => this.#signal({ type: "setTitle", title });
    ui.setEditorText = (text) =>
      this.#signal({ type: "setEditorText", text, revision: ++this.#editorRevision });
    ui.pasteToEditor = (text) =>
      this.#signal({ type: "pasteToEditor", text, revision: ++this.#editorRevision });
    // 只转交静态文本挂件，不在 Worker 中调用终端组件工厂。
    ui.setWidget = (key, content, options) => {
      if (typeof content !== "function") {
        this.#signal({
          type: "setWidget",
          key,
          lines: content ?? null,
          ...(options?.placement && { placement: options.placement }),
        });
      }
    };
    ui.setToolsExpanded = (expanded) => this.#signal({ type: "setToolsExpanded", expanded });
    ui.getEditorText = () => this.#mirror.editorText;
    ui.getToolsExpanded = () => this.#mirror.toolsExpanded;
  }

  #signal(signal: ExtensionUISignal): void {
    if (
      validateExtensionUISignal(signal).ok &&
      measureJsonUtf8Bytes(signal) <= uiPayloadBudget(this.channel.header, "signal")
    ) {
      this.channel.send({ type: "extension_ui_signal", signal });
    }
  }

  /** 有待答卡的 Worker 不可当作闲置回收。 */
  get waiting(): boolean {
    return this.#pending.size > 0;
  }

  /** 只采纳严格更新的会话镜像。 */
  sync(state: MirroredUiState): void {
    if (
      validateMirroredUiState(state).ok &&
      state.revision >= this.#editorRevision &&
      (!this.#hasMirror || state.revision > this.#mirror.revision)
    ) {
      this.#hasMirror = true;
      this.#mirror = state;
      this.#editorRevision = Math.max(this.#editorRevision, state.revision);
    }
  }

  /** 仅活跃请求进入下行许可校验；撤销后不存在可应用的响应。 */
  context(id: string): ExtensionUIResponseContext | undefined {
    const current = this.#pending.get(id);
    // 请求从表中原子移除，表中从不存在已消费项。
    return current && { activeUiRequest: current.request, consumedRequestIds: noConsumed };
  }

  /** 重验身份、权限和外置原文；任何无效响应都不交给原生工具执行。 */
  answer(response: ExtensionUIResponse): void {
    const current = this.#pending.get(response.requestId);
    if (!current || !isRendererSafeUiResponse(response)) return;
    if (current.deadline !== undefined && performance.now() >= current.deadline) {
      current.expire();
      return;
    }
    const checked = validateExtensionUIResponse(current.request, response, noConsumed);
    if (!checked.ok) return;
    if (!matchesToolAnswer(current.request, checked.value, current.promptRef !== undefined)) {
      this.#finish(response.requestId, undefined, "答复不符合原请求，未执行任何操作");
      return;
    }
    if (
      current.promptRef &&
      response.result.kind === "submit" &&
      (response.primitive !== "approve" || response.result.answer === "once")
    ) {
      try {
        readArtifact(this.artifactDir, current.promptRef);
      } catch {
        this.#finish(response.requestId, undefined, "请求详情已损坏，未执行任何操作");
        return;
      }
    }
    if (current.deadline !== undefined && performance.now() >= current.deadline) current.expire();
    else this.#finish(response.requestId, checked.value);
  }

  #finish(id: string, answer?: ExtensionUIResponse, reason?: string): void {
    const current = this.#pending.get(id);
    if (!current) return;
    this.#pending.delete(id);
    current.resolve(answer);
    if (reason) {
      this.channel.send({
        type: "extension_ui_cancel",
        cancel: { ...this.channel.lease, requestId: id, reason },
      });
    }
  }

  async #request(
    draft: ToolUiDraft,
    options?: ExtensionUIDialogOptions,
  ): Promise<ExtensionUIResponse | undefined> {
    const signal = options?.signal;
    if (signal?.aborted) return;
    const requestId = randomUUID();
    const rendererTimer =
      draft.primitive === "askDialog" ||
      draft.primitive === "formDialog" ||
      draft.primitive === "declinableFormDialog";
    const timeout = options?.timeout;
    if (!rendererTimer && timeout === 0) {
      options?.onTimeoutStart?.();
      options?.onTimeout?.();
      return;
    }
    const timeoutMs =
      timeout !== undefined && Number.isSafeInteger(timeout) && timeout > 0 ? timeout : undefined;
    const request: ExtensionUIRequest = {
      ...draft,
      ...this.channel.lease,
      requestId,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    };
    const wire = makeWireRequest(request, this.channel.header, this.artifactDir);
    if (!wire) return;
    const { promise, resolve } = Promise.withResolvers<ExtensionUIResponse | undefined>();
    const cancel = () => this.#finish(requestId, undefined, "请求已撤销");
    const deadline =
      timeoutMs !== undefined && !rendererTimer ? performance.now() + timeoutMs : undefined;
    const expire = () => {
      this.#finish(
        requestId,
        undefined,
        draft.primitive === "approve" ? "等待审批超时，已拒绝" : "等待答复超时",
      );
      options?.onTimeout?.();
    };
    let stopTimer: (() => void) | undefined;
    this.#pending.set(requestId, { request, promptRef: wire.promptRef, resolve, deadline, expire });
    try {
      signal?.addEventListener("abort", cancel, { once: true });
      this.channel.send({ type: "extension_ui_request", request: wire });
      if (deadline !== undefined) {
        stopTimer = atDeadline(deadline, expire);
        options?.onTimeoutStart?.();
      }
      const answer = await promise;
      if (
        rendererTimer &&
        answer?.result.kind === "submit" &&
        "timedOut" in answer.result &&
        answer.result.timedOut
      ) {
        options?.onTimeout?.();
      }
      return answer;
    } finally {
      this.#pending.delete(requestId);
      signal?.removeEventListener("abort", cancel);
      stopTimer?.();
    }
  }
}

const noConsumed: ReadonlySet<string> = new Set();

/** 尊重较长等待时间，不把超出平台定时器范围的值变成立即超时。 */
function atDeadline(deadline: number, callback: () => void): () => void {
  let timer: NodeJS.Timeout;
  const check = () => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) callback();
    else timer = setTimeout(check, Math.min(Math.ceil(remaining), 2_147_483_647));
  };
  timer = setTimeout(
    check,
    Math.min(Math.max(0, Math.ceil(deadline - performance.now())), 2_147_483_647),
  );
  return () => clearTimeout(timer);
}
