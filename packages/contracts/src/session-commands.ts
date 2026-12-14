import type { ArtifactRef } from "./artifacts.js";
import { isArtifactRef } from "./artifacts.js";
import type { ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isArrayOf,
  isNonEmptyString,
  isOptional,
  isRecord,
  ok,
} from "./validators.js";

/** 可发送给代理的提示及附件引用。 */
export interface SessionPrompt {
  /** 提示正文；只提交图片时可为空。 */
  readonly text: string;
  /** 提示附带的图片工件。 */
  readonly images?: readonly ArtifactRef[];
  /** 超大提示正文的外置引用。 */
  readonly payloadRef?: ArtifactRef;
}

type PromptCommandType = "send_prompt" | "steer" | "follow_up";
type PromptCommand = {
  [Type in PromptCommandType]: SessionPrompt & {
    /** 即时发送提示、插话或排队追问。 */
    readonly type: Type;
  };
}[PromptCommandType];

/** 由界面发起且由 Worker 执行的会话命令。 */
export type SessionCommand =
  | PromptCommand
  | {
      /** 中止当前轮次。 */
      readonly type: "abort";
    }
  | {
      /** 切换到指定历史分支。 */
      readonly type: "switch_branch";
      /** 目标分支的历史条目标识。 */
      readonly entryId: string;
    }
  | {
      /** 撤回到目标历史条目。 */
      readonly type: "rewind";
      /** 撤回目标的历史条目标识。 */
      readonly entryId: string;
      /** 是否同时请求还原文件；仍需核验还原资格。 */
      readonly restoreFiles: boolean;
    }
  | {
      /** 在指定历史条目分叉为新会话。 */
      readonly type: "fork";
      /** 分叉起点的历史条目标识。 */
      readonly entryId: string;
    };

/** 检查可内联或外置的提示正文及图片。 */
export function isSessionPrompt(value: Record<string, unknown>): boolean {
  return (
    typeof value.text === "string" &&
    isOptional(value.images, (entry) =>
      isArrayOf(entry, (ref) => isArtifactRef(ref, "image_payload")),
    ) &&
    isOptional(value.payloadRef, (ref) => isArtifactRef(ref, "message_payload")) &&
    (isNonEmptyString(value.text) ||
      value.payloadRef !== undefined ||
      (Array.isArray(value.images) && value.images.length > 0))
  );
}

/** 校验可从界面透传给 Worker 的会话命令。 */
export function validateSessionCommand(value: unknown): ValidationResult<SessionCommand> {
  return isRecord(value) && isSessionCommand(value)
    ? ok(value as unknown as SessionCommand)
    : fail("invalid_payload", "会话命令或载荷无效");
}

function isSessionCommand(value: Record<string, unknown>): boolean {
  switch (value.type) {
    case "send_prompt":
    case "steer":
    case "follow_up":
      return hasOnlyKeys(value, "type", "text", "images", "payloadRef") && isSessionPrompt(value);
    case "abort":
      return hasOnlyKeys(value, "type");
    case "switch_branch":
    case "fork":
      return hasOnlyKeys(value, "type", "entryId") && isNonEmptyString(value.entryId);
    case "rewind":
      return (
        hasOnlyKeys(value, "type", "entryId", "restoreFiles") &&
        isNonEmptyString(value.entryId) &&
        typeof value.restoreFiles === "boolean"
      );
    default:
      return false;
  }
}
