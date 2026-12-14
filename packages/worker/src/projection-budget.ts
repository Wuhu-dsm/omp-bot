/** 同时预算 Worker 租约帧和控制面转发后的 UI 信封。 */
import type {
  ArtifactRef,
  ProjectedSessionEvent,
  SessionLeaseHeader,
  UiEventEnvelope,
} from "@omp-bot/contracts";
import { IPC_MAX_CONTROL_FRAME_BYTES, IPC_MAX_TOOL_SPILLED_FRAME_BYTES } from "@omp-bot/contracts";
import { ARTIFACT_PREVIEW_CHARS, jsonBytesUpTo, safeEnd } from "./artifact-payload.js";

type PreviewClip = <R extends ArtifactRef>(ref: R) => R;

/** 调用点在外置工具结果后切换到更小的帧预算。 */
export type EventBudget = (event: unknown, spilledTool?: boolean) => boolean;

/** 使用实际租约标识，并为 UI 可达到的最大安全游标留出空间。 */
export function createEventBudget(header: SessionLeaseHeader): EventBudget {
  const payload = { type: "session_event", event: { type: "turn_start" } } as const;
  const ui = {
    sessionId: header.sessionId,
    eventCursor: Number.MAX_SAFE_INTEGER,
    emittedAt: "9999-12-31T23:59:59.999Z",
    payload,
  } satisfies UiEventEnvelope;
  const lease = { ...header, ...payload };
  const overhead =
    Math.max(
      jsonBytesUpTo(lease, IPC_MAX_CONTROL_FRAME_BYTES),
      jsonBytesUpTo(ui, IPC_MAX_CONTROL_FRAME_BYTES),
    ) - jsonBytesUpTo(payload.event, IPC_MAX_CONTROL_FRAME_BYTES);
  return (event, spilledTool) => {
    const max = spilledTool ? IPC_MAX_TOOL_SPILLED_FRAME_BYTES : IPC_MAX_CONTROL_FRAME_BYTES;
    return jsonBytesUpTo(event, max - overhead) <= max - overhead;
  };
}

/** 用同一前缀上限调节所有工件预览，以最终转义字节数二分找到可用大小。 */
export function fitPreviews(
  build: (clip: PreviewClip) => ProjectedSessionEvent,
  fits: EventBudget,
  spilledTool = false,
): ProjectedSessionEvent {
  const full = build((ref) => ref);
  if (fits(full, spilledTool)) return full;
  const render = (limit: number) =>
    build((ref) => {
      if (ref.previewText.length <= limit) return ref;
      return {
        ...ref,
        previewText: ref.previewText.slice(0, safeEnd(ref.previewText, limit)),
        truncated: true,
      };
    });
  let event = render(0);
  if (!fits(event, spilledTool)) throw new RangeError("会话事件的元数据超过整帧预算");
  let start = 0;
  let end = ARTIFACT_PREVIEW_CHARS;
  while (start < end) {
    const mid = start + Math.ceil((end - start) / 2);
    const attempt = render(mid);
    if (fits(attempt, spilledTool)) {
      start = mid;
      event = attempt;
    } else {
      end = mid - 1;
    }
  }
  return event;
}
