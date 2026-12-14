import type { ValidationResult } from "./validators.js";
import {
  fail,
  isArrayOf,
  isNonEmptyString,
  isPositiveInt,
  isRecord,
  measureJsonUtf8Bytes,
  ok,
} from "./validators.js";

/** 原始工具载荷触发外置的字节阈值。 */
export const ARTIFACT_SPILL_THRESHOLD_BYTES = 262_144;
/** 工具结果外置后的整帧字节上限。 */
export const IPC_MAX_TOOL_SPILLED_FRAME_BYTES = 4_096;
/** 控制帧和常规事件整帧字节上限。 */
export const IPC_MAX_CONTROL_FRAME_BYTES = 65_536;

const channels = Object.freeze([
  "content",
  "details",
  "message_payload",
  "queue_payload",
  "ui_prompt",
  "image_payload",
] as const);

/** 原始载荷的外置通道。 */
export type ArtifactChannel = (typeof channels)[number];

/** 只读工件引用，便于按需读取原始载荷。 */
export interface ArtifactRef {
  /** 唯一工件标识。 */
  readonly artifactId: string;
  /** 原始内容的十六进制小写摘要。 */
  readonly sha256: string;
  /** 原始内容的字节数。 */
  readonly byteLength: number;
  /** 原始载荷所在通道。 */
  readonly channel: ArtifactChannel;
  /** 是否缩减了预览内容。 */
  readonly truncated: boolean;
  /** 经整帧预算约束后的预览文本。 */
  readonly previewText: string;
}

/** 检查工件引用以及可选的预期通道。 */
export function isArtifactRef(value: unknown, channel?: ArtifactChannel): value is ArtifactRef {
  return (
    isRecord(value) &&
    isNonEmptyString(value.artifactId) &&
    typeof value.sha256 === "string" &&
    value.sha256.length === 64 &&
    /^[0-9a-f]+$/.test(value.sha256) &&
    isPositiveInt(value.byteLength) &&
    channels.some((candidate) => candidate === value.channel) &&
    (channel === undefined || value.channel === channel) &&
    typeof value.truncated === "boolean" &&
    typeof value.previewText === "string"
  );
}

/** 检查整组工件引用。 */
export function isArtifactList(value: unknown): value is readonly ArtifactRef[] {
  return isArrayOf(value, isArtifactRef);
}

/** 校验单个工件引用。 */
export function validateArtifactRef(value: unknown): ValidationResult<ArtifactRef> {
  return isArtifactRef(value) ? ok(value) : fail("invalid_payload", "工件引用无效");
}

function isSpilledToolEvent(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.type === "tool_execution_end" || value.type === "tool_execution_update") &&
    Array.isArray(value.artifacts) &&
    value.artifacts.length > 0
  );
}

/** 校验最终 JSON 的整帧字节预算，返回实测字节数。 */
export function validateWireFrameBudget(frame: unknown): ValidationResult<number> {
  const spilled =
    isSpilledToolEvent(frame) ||
    (isRecord(frame) &&
      ((frame.type === "session_event" && isSpilledToolEvent(frame.event)) ||
        (isRecord(frame.payload) &&
          frame.payload.type === "session_event" &&
          isSpilledToolEvent(frame.payload.event))));
  const maxBytes = spilled ? IPC_MAX_TOOL_SPILLED_FRAME_BYTES : IPC_MAX_CONTROL_FRAME_BYTES;
  let bytes: number;
  try {
    bytes = measureJsonUtf8Bytes(frame);
  } catch {
    return fail("invalid_payload", "帧无法序列化为 JSON");
  }
  return bytes <= maxBytes
    ? ok(bytes)
    : fail("frame_too_large", `整帧 ${bytes} 字节，超过 ${maxBytes} 字节预算`);
}
