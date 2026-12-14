/** 消息防腐层仅摘取可显示文本与关联标识，不传输 SDK 的 partial。 */

import { Buffer } from "node:buffer";
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessageEvent } from "@oh-my-pi/pi-ai";
import type {
  ArtifactRef,
  AssistantMessageDelta,
  ProjectedMessage,
  ProjectedSessionEvent,
} from "@omp-bot/contracts";
import {
  IPC_MAX_CONTROL_FRAME_BYTES,
  isJsonRecord,
  isNonEmptyString,
  isNonNegativeInt,
  isRecord,
  truncateUtf8Safe,
} from "@omp-bot/contracts";
import { jsonBytesUpTo, normalizeInlineJson } from "./artifact-payload.js";
import { writeArtifact, writePayload } from "./artifact-store.js";
import type { EventBudget } from "./projection-budget.js";
import { fitPreviews } from "./projection-budget.js";
import { displayToolPayload } from "./projection-privacy.js";

/** 一个消息的显示投影，未外置的复合正文暂存于本进程。 */
export interface MessageView {
  /** 可以出现在投影中的结构。 */
  readonly message: ProjectedMessage;
  /** 若复合内容无法完整显示，供落盘使用。 */
  readonly body?: unknown;
}

type VisibleBlock =
  { type: "text"; text: string } | { type: "image" | "audio"; data: string; mimeType: string };

function visibleBlocks(content: readonly unknown[]): VisibleBlock[] {
  return content.flatMap<VisibleBlock>((item) => {
    if (!isRecord(item)) return [];
    if (item.type === "text" && typeof item.text === "string") {
      return [{ type: "text", text: item.text }];
    }
    if (
      (item.type === "image" || item.type === "audio") &&
      typeof item.data === "string" &&
      typeof item.mimeType === "string"
    ) {
      return [{ type: item.type, data: item.data, mimeType: item.mimeType }];
    }
    return [];
  });
}

function displayContent(content: unknown, needsBody: boolean): { text?: string; body?: unknown } {
  if (typeof content === "string") return { text: content };
  if (!Array.isArray(content)) return {};
  const blocks: readonly unknown[] = content;
  let remaining = IPC_MAX_CONTROL_FRAME_BYTES;
  const text: string[] = [];
  if (!needsBody) {
    for (const item of blocks) {
      if (!isRecord(item)) continue;
      if (item.type === "image" || item.type === "audio") {
        needsBody = true;
        break;
      }
      if (item.type !== "text" || typeof item.text !== "string") continue;
      // 清点的是最终显示字段，绝不读取同一块上的提供方元数据。
      remaining -= jsonBytesUpTo(item.text, remaining) + 24;
      if (remaining < 0) {
        needsBody = true;
        break;
      }
      text.push(item.text);
    }
  }
  if (needsBody) return { body: visibleBlocks(blocks) };
  return text.length ? { text: text.join("") } : {};
}

/** 保留显示文本及超长、带图复合正文；开始事件只包含头部。 */
export function summarizeMessage(
  raw: AgentMessage,
  messageId: string,
  headerOnly = false,
): MessageView {
  if (!isNonEmptyString(raw.role)) throw new TypeError("原生消息缺少有效角色");
  const head = { messageId, role: raw.role };
  if (headerOnly || ("display" in raw && raw.display === false)) return { message: head };
  const content: unknown =
    raw.role === "user" ||
    raw.role === "assistant" ||
    raw.role === "toolResult" ||
    raw.role === "custom"
      ? raw.content
      : undefined;
  const error = raw.role === "assistant" ? raw.errorMessage : undefined;
  // 增量终止只显示诊断摘要；完整长诊断落盘时也只能包含经过白名单筛选的正文。
  const longError = typeof error === "string" && jsonBytesUpTo(error, 1_024) > 1_024;
  const { text, body } = displayContent(content, longError);
  if (longError) return { message: head, body: { content: body ?? text, errorMessage: error } };
  const display = text ?? (body === undefined ? error : undefined);
  return {
    message: { ...head, ...(display !== undefined ? { text: display } : {}) },
    ...(body !== undefined ? { body } : {}),
  };
}

/** 外置完整正文，并保留消息关联标识。 */
function spillMessage(
  artifactDir: string,
  view: MessageView,
): ProjectedMessage & { readonly payloadRef: ArtifactRef } {
  const { role, messageId, text } = view.message;
  return {
    role,
    messageId,
    payloadRef: writePayload(artifactDir, "message_payload", view.body ?? text),
  };
}

/** 将单条消息或增量的完成摘要装入当前信封。 */
export function fitMessage(
  artifactDir: string,
  fits: EventBudget,
  view: MessageView,
  build: (message: ProjectedMessage) => ProjectedSessionEvent,
): ProjectedSessionEvent {
  const inline = build(view.message);
  if (view.body === undefined && fits(inline)) return inline;
  if (view.message.payloadRef) {
    const { payloadRef, ...identity } = view.message;
    return fitPreviews((clip) => build({ ...identity, payloadRef: clip(payloadRef) }), fits);
  }
  if (view.body === undefined && !view.message.text) {
    throw new RangeError("消息的元数据超过整帧预算");
  }
  const { payloadRef, ...identity } = spillMessage(artifactDir, view);
  return fitPreviews((clip) => build({ ...identity, payloadRef: clip(payloadRef) }), fits);
}

/** 仅在整组摘要放不下时外置集合，保留每条消息的关联标识。 */
export function fitMessageGroup(
  artifactDir: string,
  fits: EventBudget,
  views: readonly MessageView[],
  build: (messages: readonly ProjectedMessage[]) => ProjectedSessionEvent,
  buildSpilled: (ref: ArtifactRef) => ProjectedSessionEvent,
  pack?: (data: readonly (ProjectedMessage & { readonly content?: unknown })[]) => unknown,
): ProjectedSessionEvent {
  const messages = views.map(({ message }) => message);
  if (views.every(({ body }) => body === undefined)) {
    const inline = build(messages);
    if (fits(inline)) return inline;
  }
  const data = views.map(({ message, body }) => {
    if (body === undefined) return message;
    const { messageId, role } = message;
    return { messageId, role, content: body };
  });
  const ref = writePayload(artifactDir, "message_payload", pack ? pack(data) : data);
  return fitPreviews((clip) => buildSpilled(clip(ref)), fits);
}

/** 投影所有原生助手增量分支，不访问流事件附带的累积快照。 */
export function projectDelta(
  raw: AssistantMessageEvent,
  messageId: string,
  artifactDir: string,
  fits: EventBudget,
): ProjectedSessionEvent {
  if ("contentIndex" in raw && !isNonNegativeInt(raw.contentIndex)) {
    throw new TypeError("原生助手增量的内容索引无效");
  }
  const identity = { type: "message_update", messageId } as const;
  const build = (assistantMessageEvent: AssistantMessageDelta): ProjectedSessionEvent => ({
    ...identity,
    assistantMessageEvent,
  });
  switch (raw.type) {
    case "start":
      return build({ type: raw.type });
    case "text_start":
    case "thinking_start":
    case "toolcall_start":
      return build({ type: raw.type, contentIndex: raw.contentIndex });
    case "text_delta":
    case "thinking_delta":
    case "toolcall_delta":
    case "text_end":
    case "thinking_end": {
      const { type, contentIndex } = raw;
      const text = "delta" in raw ? raw.delta : raw.content;
      if (typeof text !== "string") throw new TypeError("原生助手增量不是文本");
      const buildText = (preview: string, payloadRef?: ArtifactRef) => {
        const common = { contentIndex, ...(payloadRef && { payloadRef }) };
        return type === "text_end" || type === "thinking_end"
          ? build({ ...common, type, content: preview })
          : build({ ...common, type, delta: preview });
      };
      const inline = buildText(text);
      if (fits(inline)) return inline;
      const ref = writePayload(artifactDir, "message_payload", text);
      return fitPreviews((clip) => {
        const preview = clip(ref);
        return buildText(preview.previewText, preview);
      }, fits);
    }
    case "image_end": {
      if (raw.content.type !== "image" || typeof raw.content.data !== "string") {
        throw new TypeError("原生助手图片增量无效");
      }
      const imageRef = writeArtifact(
        artifactDir,
        "image_payload",
        Buffer.from(raw.content.data, "base64"),
      );
      return build({ type: raw.type, contentIndex: raw.contentIndex, imageRef });
    }
    case "toolcall_end": {
      const { contentIndex, toolCall } = raw;
      const { id, name } = toolCall;
      if (!isNonEmptyString(id) || !isNonEmptyString(name)) {
        throw new TypeError("原生工具调用缺少有效标识");
      }
      const args = displayToolPayload(toolCall.arguments);
      const type = raw.type;
      if (!isRecord(args)) throw new TypeError("原生工具调用参数不是对象");
      if (!fits(build({ type, contentIndex, toolCall: { id, name, arguments: {} } }))) {
        throw new RangeError("工具调用增量的元数据超过整帧预算");
      }
      const inline = { type, contentIndex, toolCall: { id, name, arguments: args } };
      if (fits({ ...identity, assistantMessageEvent: inline })) {
        const normalized = normalizeInlineJson(args);
        if (!isJsonRecord(normalized)) throw new TypeError("原生工具调用参数不是对象");
        return build({ type, contentIndex, toolCall: { id, name, arguments: normalized } });
      }
      const ref = writePayload(artifactDir, "message_payload", args);
      return fitPreviews(
        (clip) => build({ type, contentIndex, toolCall: { id, name, payloadRef: clip(ref) } }),
        fits,
      );
    }
    case "done":
      return fitMessage(
        artifactDir,
        fits,
        summarizeMessage(raw.message, messageId),
        (messageSummary) => build({ type: raw.type, reason: raw.reason, messageSummary }),
      );
    case "error": {
      const message = raw.error.errorMessage ?? "";
      return build({
        type: raw.type,
        reason: raw.reason,
        errorMessage: truncateUtf8Safe(message, 1_024),
      });
    }
    default:
      throw new TypeError("未知的原生助手增量");
  }
}
