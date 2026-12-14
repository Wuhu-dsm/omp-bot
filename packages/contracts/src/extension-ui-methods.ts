/** 阻塞式交互原语。 */
export const EXTENSION_UI_BLOCKING_PRIMITIVES = Object.freeze([
  "select",
  "confirm",
  "input",
  "askDialog",
  "formDialog",
  "declinableFormDialog",
  "approve",
  "editor",
] as const);
/** 不等待返回值的单向信号。 */
export const EXTENSION_UI_ONE_WAY_SIGNALS = Object.freeze([
  "notify",
  "setStatus",
  "setWorkingMessage",
  "setTitle",
  "setEditorText",
  "pasteToEditor",
  "setWidget",
  "setToolsExpanded",
] as const);
/** 直接读取 Worker 本地镜像的同步方法。 */
export const EXTENSION_UI_SYNC_MIRRORED_GETTERS = Object.freeze([
  "getEditorText",
  "getToolsExpanded",
] as const);
/** 桌面宿主不直接实现的可选方法；上游搜索助手可通过已有的 select / input 原语降级。 */
export const EXTENSION_UI_OPTIONAL_OMITTED_S1 = Object.freeze([
  "openTerminal",
  "searchSelect",
] as const);
/** 仅由终端界面实现的方法。 */
export const EXTENSION_UI_TUI_OUT_OF_SCOPE = Object.freeze([
  "custom",
  "setFooter",
  "setHeader",
  "onTerminalInput",
  "rerenderMessage",
  "refreshTranscript",
  "getLinkClicksAvailable",
  "addAutocompleteProvider",
  "composer",
  "theme",
  "getAllThemes",
  "getTheme",
  "setTheme",
] as const);

/** 阻塞式交互原语的名称。 */
export type ExtensionUIBlockingPrimitive = (typeof EXTENSION_UI_BLOCKING_PRIMITIVES)[number];
