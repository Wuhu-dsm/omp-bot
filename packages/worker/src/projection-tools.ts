/** 工具结果正文和详情独立外置；落盘后的剩余参数和正文也受 4 KiB 约束。 */
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type {
  ArtifactChannel,
  ArtifactRef,
  JsonValue,
  ProjectedSessionEvent,
} from "@omp-bot/contracts";
import { IPC_MAX_CONTROL_FRAME_BYTES, isNonEmptyString, isRecord } from "@omp-bot/contracts";
import { jsonBytesUpTo, normalizeInlineJson } from "./artifact-payload.js";
import type { ArtifactDraft } from "./artifact-store.js";
import { writePayload } from "./artifact-store.js";
import type { EventBudget } from "./projection-budget.js";
import { fitPreviews } from "./projection-budget.js";
import { clipText } from "./projection-fields.js";
import { displayToolPayload } from "./projection-privacy.js";

type ToolType =
  "tool_execution_start" | "tool_execution_update" | "tool_execution_end" | "tool_stream_update";
type ToolEvent = Extract<AgentSessionEvent, { type: ToolType }>;
type Clip = <R extends ArtifactRef>(ref: R) => R;

interface Slot<C extends ArtifactChannel> {
  /** 仅在预算探测后才允许进入内联帧的原始载荷。 */
  value: unknown;
  /** 非空时值不再进入内联帧。 */
  ref?: ArtifactDraft<C>;
  /** 外置时采用对应的协议通道。 */
  channel: C;
}

function inline(slot: Slot<ArtifactChannel>): JsonValue | undefined {
  // 只用于试组帧；实际返回前先把 SDK 的可选字段规范成 JSON。
  return slot.ref ? undefined : (slot.value as JsonValue | undefined);
}

function toolResult(raw: ToolEvent): Record<string, unknown> | undefined {
  if (raw.type !== "tool_execution_end" && raw.type !== "tool_execution_update") return undefined;
  const result: unknown = raw.type === "tool_execution_end" ? raw.result : raw.partialResult;
  if (!isRecord(result)) throw new TypeError("原生工具结果不是普通对象");
  return result;
}

/** 投影工具事件，超限先写工件，绝不把原始大载荷交给发送端。 */
export function projectTool(
  raw: ToolEvent,
  artifactDir: string,
  fits: EventBudget,
): ProjectedSessionEvent {
  const { toolCallId, toolName } = raw;
  if (!isNonEmptyString(toolCallId) || !isNonEmptyString(toolName)) {
    throw new TypeError("原生工具调用缺少有效标识");
  }
  if (
    (raw.type === "tool_execution_start" || raw.type === "tool_execution_update") &&
    raw.args === undefined
  ) {
    throw new TypeError("原生工具调用缺少参数");
  }
  if (
    (raw.type === "tool_stream_update" && raw.update === undefined) ||
    (raw.type === "tool_execution_end" &&
      raw.isError !== undefined &&
      typeof raw.isError !== "boolean")
  ) {
    throw new TypeError("原生工具结果字段无效");
  }
  const result = toolResult(raw);
  const frame = { type: raw.type, toolCallId, toolName };
  const intent =
    raw.type === "tool_execution_start" && raw.intent !== undefined
      ? { intent: clipText(raw.intent, 1_024) }
      : {};
  if (!fits({ ...frame, ...intent })) throw new RangeError("工具事件的元数据超过整帧预算");

  const args: Slot<"message_payload"> = {
    channel: "message_payload",
    value: "args" in raw ? displayToolPayload(raw.args) : undefined,
  };
  const update: Slot<"message_payload"> = {
    channel: "message_payload",
    value: raw.type === "tool_stream_update" ? displayToolPayload(raw.update) : undefined,
  };
  const content: Slot<"content"> = {
    channel: "content",
    value: result && displayToolPayload(Object.getOwnPropertyDescriptor(result, "content")?.value),
  };
  const details: Slot<"details"> = {
    channel: "details",
    value: result && displayToolPayload(Object.getOwnPropertyDescriptor(result, "details")?.value),
  };
  const slots = [content, details, args, update];

  const build = (clip: Clip): ProjectedSessionEvent => {
    const argsValue = inline(args);
    const argsFields = args.ref
      ? { argsRef: clip(args.ref) }
      : argsValue !== undefined
        ? { args: argsValue }
        : {};
    const body = inline(content);
    const detail = inline(details);
    const resultFields = {
      ...(body !== undefined ? { content: body } : {}),
      ...(detail !== undefined ? { details: detail } : {}),
    };
    const artifacts = [content.ref, details.ref].flatMap((ref) => (ref ? [clip(ref)] : []));
    const refs = artifacts.length ? { artifacts } : {};
    switch (raw.type) {
      case "tool_execution_start":
        return { ...frame, type: raw.type, ...argsFields, ...intent };
      case "tool_execution_update":
        return {
          ...frame,
          type: raw.type,
          ...argsFields,
          ...refs,
          ...(artifacts.length === 0 || body !== undefined || detail !== undefined
            ? { partialResult: resultFields }
            : {}),
        };
      case "tool_execution_end":
        return {
          ...frame,
          type: raw.type,
          ...refs,
          ...(artifacts.length === 0 || body !== undefined || detail !== undefined
            ? { result: resultFields }
            : {}),
          ...(raw.isError !== undefined ? { isError: raw.isError } : {}),
        };
      case "tool_stream_update": {
        const value = inline(update);
        return {
          ...frame,
          type: raw.type,
          ...(update.ref
            ? { payloadRef: clip(update.ref) }
            : value !== undefined
              ? { update: value }
              : {}),
        };
      }
    }
  };
  const noPreview: Clip = (ref) => ({ ...ref, previewText: "", truncated: true });
  const spilled = () => content.ref !== undefined || details.ref !== undefined;
  // JSON 转义不会缩小原始载荷，先触发 64 KiB 整帧预算已覆盖 256 KiB 原始阈值。
  while (!fits(build(noPreview), spilled())) {
    let largest: Slot<ArtifactChannel> | undefined;
    let max = 0;
    for (const slot of slots) {
      if (slot.ref || slot.value === undefined || slot.value === "") continue;
      const bytes = jsonBytesUpTo(slot.value, IPC_MAX_CONTROL_FRAME_BYTES);
      if (bytes > max) {
        largest = slot;
        max = bytes;
      }
    }
    if (!largest) throw new RangeError("工具事件的元数据超过整帧预算");
    largest.ref = writePayload(artifactDir, largest.channel, largest.value);
    largest.value = undefined;
  }
  for (const slot of slots) {
    if (slot.value !== undefined) slot.value = normalizeInlineJson(slot.value);
  }
  return fitPreviews(build, fits, spilled());
}
