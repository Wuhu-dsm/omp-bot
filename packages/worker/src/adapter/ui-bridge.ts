import type {
  ExtensionUIContext,
} from "@oh-my-pi/pi-coding-agent";
import type { UiRequestBody, UiResponseBody } from "@omp-bot/protocol";

/** 宿主 UI 请求桥接回调签名。 */
export type UiRequestSender = (request: UiRequestBody) => Promise<UiResponseBody>;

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
): ExtensionUIContext {
  const notifyFireAndForget = (request: UiRequestBody): void => {
    void sendRequest({ ...request, fireAndForget: true }).catch(() => {
      // 单向通知不阻断主流程
    });
  };

  return {
    supportsEditor: true,
    theme: NOOP_THEME,

    async select(
      title: string,
      options: readonly string[],
      opts?: Record<string, unknown>,
    ): Promise<string | undefined> {
      const res = await sendRequest({
        method: "select",
        title,
        options: [...options],
        meta: opts ? { approval: Boolean(opts.approval) } : undefined,
      });
      if (res.cancelled || typeof res.value !== "string") {
        return undefined;
      }
      return res.value;
    },

    async confirm(title: string, message: string): Promise<boolean> {
      const res = await sendRequest({
        method: "confirm",
        title,
        message,
      });
      return !res.cancelled && Boolean(res.value);
    },

    async input(
      title: string,
      placeholder?: string,
      opts?: Record<string, unknown>,
    ): Promise<string | undefined> {
      const res = await sendRequest({
        method: "input",
        title,
        message: placeholder,
        meta: opts ? { secret: Boolean(opts.secret) } : undefined,
      });
      if (res.cancelled || typeof res.value !== "string") {
        return undefined;
      }
      return res.value;
    },

    async editor(title: string, prefill?: string): Promise<string | undefined> {
      const res = await sendRequest({
        method: "editor",
        title,
        message: prefill,
      });
      if (res.cancelled || typeof res.value !== "string") {
        return undefined;
      }
      return res.value;
    },

    async formDialog(
      html: string,
    ): Promise<Record<string, unknown> | undefined> {
      const res = await sendRequest({
        method: "form",
        message: html,
      });
      if (res.cancelled || !res.value || typeof res.value !== "object") {
        return undefined;
      }
      return res.value as Record<string, unknown>;
    },

    notify(message: string, type?: string): void {
      notifyFireAndForget({
        method: "notify",
        message,
        meta: { level: type ?? "info" },
      });
    },

    setStatus(key: string, text?: string): void {
      notifyFireAndForget({
        method: "setStatus",
        title: key,
        message: text,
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

    setTheme() {
      return { success: false, error: "桌面协议模式不支持终端主题切换" };
    },

    getToolsExpanded() {
      return false;
    },

    setToolsExpanded() {},
  } as unknown as ExtensionUIContext;
}
