import type { ArtifactRef } from "./artifacts.js";
import { isArtifactRef } from "./artifacts.js";
import type { ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isArrayOf,
  isNonEmptyString,
  isOptional,
  isPositiveInt,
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

/** 由渲染进程发起的非特权聊天命令。 */
export type RendererChatCommand =
  | PromptCommand
  | {
      /** 中止当前轮次。 */
      readonly type: "abort";
    };

/** 仅由控制面在持久化投递意图后发出的定时提示命令。 */
export interface DeliverScheduledPromptCommand extends SessionPrompt {
  /** 由唯一权威调度器触发的投递命令。 */
  readonly type: "deliver_scheduled_prompt";
  /** 持久化的定时提示标识。 */
  readonly scheduledPromptId: string;
  /** 定时提示投递的单调纪元。 */
  readonly deliveryEpoch: number;
}

/** 受管 Worker 可执行的会话命令。 */
export type SessionCommand = RendererChatCommand | DeliverScheduledPromptCommand;

/** 判断执行该会话命令是否可能产生副作用。 */
export function isSideEffectSessionCommand(command: SessionCommand): boolean {
  return command.type !== "abort";
}

function isSessionPrompt(value: Record<string, unknown>): boolean {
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

/** 校验 Worker 会话命令及其对应的载荷。 */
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
    case "deliver_scheduled_prompt":
      return (
        hasOnlyKeys(
          value,
          "type",
          "scheduledPromptId",
          "deliveryEpoch",
          "text",
          "images",
          "payloadRef",
        ) &&
        isNonEmptyString(value.scheduledPromptId) &&
        isPositiveInt(value.deliveryEpoch) &&
        isSessionPrompt(value)
      );
    default:
      return false;
  }
}
