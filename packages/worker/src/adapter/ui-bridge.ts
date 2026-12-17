import {
  getExtensionUISelectOptionLabel,
  type ExtensionUIContext,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import type { UiRequestBody, UiResponseBody } from "@omp-bot/protocol";
import { approvalInvocation } from "./approval-scope.ts";
import { projectAskForm } from "./ask-form.ts";
import { computerApprovalTarget } from "./computer-approval.ts";
import { approveTool } from "./tool-approval.ts";

/** 宿主 UI 请求桥接回调签名。 */
export type UiRequestSender = (request: UiRequestBody, signal?: AbortSignal) => Promise<UiResponseBody>;

type SubagentOrigin = NonNullable<UiRequestBody["meta"]>["subagent"];
const senders = new WeakMap<ExtensionUIContext, UiRequestSender>();

/** 复用根协议通道，独立标注真实子会话并随子任务撤销交互。 */
export function createSubagentUiContext(
  root: ExtensionUIContext, identify: () => SubagentOrigin, lifetime: AbortSignal,
  sanitize: (text: string) => string,
): ExtensionUIContext {
  const send = senders.get(root);
  if (!send) throw new Error("未找到根会话的桌面交互通道");
  return createProtocolUiContext(async (request, signal) => {
    const subagent = identify();
    if (!subagent || lifetime.aborted || signal?.aborted) return { cancelled: true };
    const requestSignal = signal ? AbortSignal.any([lifetime, signal]) : lifetime;
    const result = await send({ ...request, meta: { ...request.meta, subagent } }, requestSignal);
    const current = identify();
    return requestSignal.aborted || current?.agentId !== subagent.agentId || current.turnId !== subagent.turnId
      ? { cancelled: true } : result;
  }, sanitize);
}

/** 空主题占位对象（M0 非 TUI 模式不依赖终端主题渲染）。 */
const NOOP_THEME = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === "fg" || prop === "bg") {
        return (_color: string, text: string) => text;
      }
      if (prop === "bold" || prop === "italic" || prop === "underline" || prop === "strikethrough" || prop === "inverse") {
        return (text: string) => text;
      }
      return undefined;
    },
  },
) as ExtensionUIContext["theme"];

/**
 * 构建面向协议层的 ExtensionUIContext 适配实现。
 * 将扩展与工具的交互请求路由至宿主，不支持的终端专用能力安全降级为 no-op。
 */
export function createProtocolUiContext(
  sendRequest: UiRequestSender,
  sanitize: (text: string) => string,
): ExtensionUIContext {
  const notifyFireAndForget = (request: UiRequestBody): void => {
    void sendRequest({ ...request, fireAndForget: true }).catch(() => {
      // 单向通知不阻断主流程
    });
  };

  // SDK 会把方法包装进计时 UI；闭包保留原桥接身份，不比较代理对象的 this。
  const ui: ExtensionUIContext = {
    supportsEditor: true,
    theme: NOOP_THEME,

    async select(title, options, opts) {
      const labels = options.map(getExtensionUISelectOptionLabel);
      const shown = labels.map(sanitize);
      const res = await sendRequest({
        method: "select", title: sanitize(title), options: shown,
        meta: opts?.approval ? {
          approval: true,
          ...(opts.toolCallId ? { toolCallId: opts.toolCallId } : {}),
          ...(opts.parentToolCallId ? { parentToolCallId: opts.parentToolCallId } : {}),
        } : undefined,
      }, opts?.signal);
      return !res.cancelled && typeof res.value === "string" ? labels[shown.indexOf(res.value)] : undefined;
    },

    async confirm(title, message, opts) {
      const call = opts && computerApprovalTarget in opts ? opts[computerApprovalTarget] : undefined;
      const res = await sendRequest({
        method: "confirm", title: sanitize(title), message: sanitize(message),
        ...(typeof call === "string" && { meta: { approval: true, toolName: "computer", toolCallId: call } }),
      }, opts?.signal);
      return !res.cancelled && res.value === true;
    },

    approve(prompt, opts) {
      return approveTool(ui, prompt, sendRequest, sanitize, opts);
    },

    async input(title, placeholder, opts) {
      const res = await sendRequest({
        method: "input", title: sanitize(title), message: placeholder === undefined ? undefined : sanitize(placeholder),
        meta: opts?.secret ? { secret: true } : undefined,
      }, opts?.signal);
      return !res.cancelled && typeof res.value === "string" ? res.value : undefined;
    },

    async editor(title, prefill, opts) {
      const res = await sendRequest({
        method: "editor", title: sanitize(title), message: prefill === undefined ? undefined : sanitize(prefill),
      }, opts?.signal);
      return !res.cancelled && typeof res.value === "string" ? res.value : undefined;
    },

    async formDialog(html, opts) {
      const form = projectAskForm(html, sanitize);
      if (!form?.questions.length) return undefined;
      const askCall = approvalInvocation("ask", ui);
      const res = await sendRequest({
        method: "form", title: "需要你的回答",
        meta: {
          kind: "ask",
          sourceLabel: "需要你的回答",
          ...(askCall ? { toolCallId: askCall.id, ...(askCall.parentId ? { parentToolCallId: askCall.parentId } : {}) } : {}),
          questions: form.questions,
        },
      }, opts?.signal);
      if (res.cancelled) return undefined;
      const data = form.decode(res.value);
      return data === undefined ? undefined : { data };
    },

    notify(message, type) {
      notifyFireAndForget({
        method: "notify",
        message: sanitize(message),
        meta: { level: type ?? "info" },
      });
    },

    setStatus(key: string, text?: string): void {
      notifyFireAndForget({
        method: "setStatus",
        title: sanitize(key),
        message: text === undefined ? undefined : sanitize(text),
      });
    },

    setWorkingMessage() {
      // M0 非 TUI 宿主暂不需要工作文案覆盖
    },

    setWidget() {
      // 终端组件工厂不适用于桌面协议层
    },

    setFooter() {
      // 终端 Footer 仅限 TUI
    },

    setHeader() {
      // 终端 Header 仅限 TUI
    },

    setTitle() {
      // 窗口标题由桌面宿主管理
    },

    async custom() {
      return undefined as never;
    },

    onTerminalInput() {
      return () => {};
    },

    rerenderMessage() {},

    refreshTranscript() {},

    getLinkClicksAvailable() {
      return false;
    },

    setEditorText() {},

    pasteToEditor() {},

    getEditorText() {
      return "";
    },

    addAutocompleteProvider() {},

    async getAllThemes() {
      return [];
    },

    async getTheme() {
      return undefined;
    },

    async setTheme() {
      return { success: false, error: "桌面协议模式不支持终端主题切换" };
    },

    getToolsExpanded() {
      return false;
    },

    setToolsExpanded() {},
  };
  senders.set(ui, sendRequest);
  return ui;
}

/** SDK 执行器与工具参数上下文分别持有 UI，审批与 Ask 必须绑定同一桌面桥接。 */
export function bindRunnerUi(session: AgentSession, ui: ExtensionUIContext): void {
  const manager = session.sessionManager;
  session.extensionRunner?.initialize({
    sendMessage: (message, options) => { void session.sendCustomMessage(message, options); },
    sendUserMessage: (message, options) => session.sendUserMessage(message, options),
    appendEntry: (type, data) => manager.appendCustomEntry(type, data),
    setLabel: (id, label) => manager.appendLabelChange(id, label),
    getActiveTools: () => session.getEnabledToolNames(),
    getAllTools: () => session.getAllToolInfos(),
    setActiveTools: names => session.setActiveToolsByName(names),
    getCommands: () => [],
    setModel: async model => (await session.setModel(model)).switched,
    getThinkingLevel: () => session.thinkingLevel,
    setThinkingLevel: level => session.setThinkingLevel(level),
    getSessionName: () => manager.getSessionName(),
    setSessionName: async name => { await manager.setSessionName(name, "user"); },
  }, {
    getModel: () => session.model,
    isIdle: () => !session.isStreaming,
    abort: () => { void session.abort({ reason: USER_INTERRUPT_LABEL }); },
    hasPendingMessages: () => session.queuedMessageCount > 0,
    shutdown: () => { void session.abort({ reason: USER_INTERRUPT_LABEL }); },
    getContextUsage: () => session.getContextUsage(),
    compact: async instructions => {
      if (typeof instructions === "string") await session.compact(instructions);
      else await session.compact(undefined, instructions);
    },
    getSystemPrompt: () => session.systemPrompt,
    getSkills: () => session.skills,
    setSkillHidden: (name, hidden) => session.setSkillHidden(name, hidden),
  }, undefined, ui, "rpc");
}
