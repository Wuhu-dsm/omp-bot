import type { ValidationResult } from "./validators.js";
import {
  fail,
  isNonEmptyString,
  isNonNegativeInt,
  isRecord,
  isStringArray,
  ok,
} from "./validators.js";

/** Worker 发出的单向界面更新，不需要界面回执。 */
export type ExtensionUISignal =
  | {
      /** 显示通知。 */
      readonly type: "notify";
      /** 通知正文。 */
      readonly message: string;
      /** 通知等级，省略时为一般提示。 */
      readonly level?: "info" | "warning" | "error";
    }
  | {
      /** 更新或清除状态栏的指定项。 */
      readonly type: "setStatus";
      /** 状态栏项键。 */
      readonly key: string;
      /** 状态栏文案，缺省或空值表示清除。 */
      readonly text?: string | null;
    }
  | {
      /** 更新工作中提示。 */
      readonly type: "setWorkingMessage";
      /** 工作提示，缺省或空值表示恢复默认。 */
      readonly message?: string | null;
    }
  | {
      /** 更新会话副标题。 */
      readonly type: "setTitle";
      /** 新的会话副标题。 */
      readonly title: string;
    }
  | {
      /** 替换草稿或模拟粘贴。 */
      readonly type: "setEditorText" | "pasteToEditor";
      /** 要替换或粘贴的文本。 */
      readonly text: string;
      /** 生成更新时所依据的编辑器镜像版本。 */
      readonly revision: number;
    }
  | {
      /** 更新或移除纯文本挂件。 */
      readonly type: "setWidget";
      /** 挂件标识。 */
      readonly key: string;
      /** 纯文本行；缺省或空值表示移除。 */
      readonly lines?: readonly string[] | null;
      /** 挂件在编辑器附近的位置。 */
      readonly placement?: "aboveEditor" | "belowEditor";
    }
  | {
      /** 切换工具结果的折叠状态。 */
      readonly type: "setToolsExpanded";
      /** 是否展开工具结果。 */
      readonly expanded: boolean;
    };

/** 校验单向信号类型与载荷。 */
export function validateExtensionUISignal(value: unknown): ValidationResult<ExtensionUISignal> {
  return isRecord(value) && isSignalPayload(value)
    ? ok(value as ExtensionUISignal)
    : fail("invalid_payload", "扩展界面信号或载荷无效");
}

function isSignalPayload(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "notify":
      return (
        typeof value.message === "string" &&
        (value.level === undefined ||
          value.level === "info" ||
          value.level === "warning" ||
          value.level === "error")
      );
    case "setStatus":
      return isNonEmptyString(value.key) && (value.text == null || typeof value.text === "string");
    case "setWorkingMessage":
      return value.message == null || typeof value.message === "string";
    case "setTitle":
      return typeof value.title === "string";
    case "setEditorText":
    case "pasteToEditor":
      return typeof value.text === "string" && isNonNegativeInt(value.revision);
    case "setWidget":
      return (
        isNonEmptyString(value.key) &&
        (value.lines == null || isStringArray(value.lines)) &&
        (value.placement === undefined ||
          value.placement === "aboveEditor" ||
          value.placement === "belowEditor")
      );
    case "setToolsExpanded":
      return typeof value.expanded === "boolean";
    default:
      return false;
  }
}
