import {
  type ArtifactRef,
  type DesktopSnapshot,
  type ExtensionUIRequestIdentity,
  type ExtensionUISignal,
  isArtifactRef,
  type ProjectedSessionEvent,
  shouldApplyEditorRevision,
  type UiEventEnvelope,
  type WorkbenchUsage,
} from "@omp-bot/contracts";
import type { EditorSelection, SessionView } from "./session-model.js";

/** 按会话、租约及请求身份核对，不能按卡片位置应答。 */
export function sameRequest(a: ExtensionUIRequestIdentity, b: ExtensionUIRequestIdentity): boolean {
  return (
    a.requestId === b.requestId &&
    a.sessionId === b.sessionId &&
    a.leaseEpoch === b.leaseEpoch &&
    a.workerInstanceId === b.workerInstanceId
  );
}

/** 快照只替换权威运行态，保留此前的普通草稿及同会话展示偏好。 */
export function applySnapshot(view: SessionView, snapshot: DesktopSnapshot): SessionView {
  let next: SessionView = {
    ...view,
    phase: "ready",
    epoch: view.epoch + 1,
    cursor: snapshot.latestCursor,
    events: [],
    pending: new Map(snapshot.pendingUiRequests.map((request) => [request.requestId, request])),
    unknown: new Map(snapshot.pendingOutcomeUnknown.map((record) => [record.operationId, record])),
    worker: snapshot.worker,
    running: snapshot.running,
    pause: snapshot.pause,
    queue: snapshot.queue,
    usage: undefined,
    artifacts: new Map(),
    error: undefined,
  };
  if (snapshot.queue) next = addArtifacts(next, snapshot.queue);
  if (snapshot.pause) next = addArtifacts(next, snapshot.pause);
  return next;
}

/** 只接续快照后的连续游标；缺口之后的事件不能当作当前状态。 */
export function applyEvents(view: SessionView, batch: readonly UiEventEnvelope[]) {
  const accepted: UiEventEnvelope[] = [];
  let cursor = view.cursor;
  let gap = false;
  let interrupted = false;
  for (const event of batch) {
    if (event.eventCursor <= cursor) continue;
    if (event.eventCursor !== cursor + 1) {
      gap = true;
      break;
    }
    cursor = event.eventCursor;
    accepted.push(event);
    const { payload } = event;
    // 进程退出不是工具终态；丢弃无回执的热进度，等冷历史给出真实记录。
    interrupted ||=
      payload.type === "worker_state" &&
      payload.snapshot.exitConfirmed &&
      !view.worker?.exitConfirmed &&
      view.running;
    view = applyEvent(view, event);
  }
  return {
    view: accepted.length === 0 ? view : { ...view, cursor, events: view.events.concat(accepted) },
    gap,
    interrupted,
  };
}

function applyEvent(view: SessionView, { payload }: UiEventEnvelope): SessionView {
  switch (payload.type) {
    case "ui_request":
      return {
        ...view,
        pending: updateMap(view.pending, payload.request.requestId, payload.request),
      };
    case "ui_cancel": {
      const request = view.pending.get(payload.cancel.requestId);
      return request && sameRequest(request, payload.cancel)
        ? { ...view, pending: updateMap(view.pending, request.requestId, undefined) }
        : view;
    }
    case "operation_ledger": {
      const { record } = payload;
      return record.status === "outcome_unknown" || view.unknown.has(record.operationId)
        ? {
            ...view,
            unknown: updateMap(
              view.unknown,
              record.operationId,
              record.status === "outcome_unknown" ? record : undefined,
            ),
          }
        : view;
    }
    case "worker_state":
      return {
        ...view,
        worker: payload.snapshot,
        ...(payload.snapshot.exitConfirmed
          ? { running: false, pause: undefined, queue: undefined }
          : {}),
      };
    case "session_event":
      return applySessionEvent(view, payload.event);
    default:
      return view;
  }
}

function applySessionEvent(view: SessionView, event: ProjectedSessionEvent): SessionView {
  switch (event.type) {
    case "agent_start":
      view = { ...view, running: true, pause: undefined };
      break;
    case "agent_pause":
      view = { ...view, pause: event };
      break;
    case "agent_end":
      view = {
        ...view,
        running: false,
        pause: undefined,
        mode: "standard",
        usage: readUsage(event) ?? view.usage,
      };
      break;
    case "queue_update":
      view = { ...view, queue: event };
      break;
  }
  return addArtifacts(view, event);
}

function readUsage(
  event: Extract<ProjectedSessionEvent, { type: "agent_end" }>,
): WorkbenchUsage | undefined {
  if (!event.sessionUsage) return undefined;
  const detail: Partial<WorkbenchUsage> = {};
  for (const key of [
    "input",
    "output",
    "cacheRead",
    "cacheWrite",
    "subagentCostUsd",
    "advisorCostUsd",
  ] as const) {
    const value = event.telemetry?.[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0)
      Object.assign(detail, { [key]: value });
  }
  return { ...event.sessionUsage, ...detail };
}

function addArtifacts(view: SessionView, event: ProjectedSessionEvent): SessionView {
  let next: Map<string, ArtifactRef> | undefined;
  const insert = (ref: ArtifactRef | undefined) => {
    if (!ref || (next ?? view.artifacts).has(ref.artifactId)) return;
    next ??= new Map(view.artifacts);
    next.set(ref.artifactId, ref);
  };
  if ("payloadRef" in event) insert(event.payloadRef);
  if ("messagesRef" in event) insert(event.messagesRef);
  if ("message" in event && typeof event.message === "object") insert(event.message.payloadRef);
  if ("argsRef" in event) insert(event.argsRef);
  if ("artifacts" in event) for (const ref of event.artifacts ?? []) insert(ref);
  if (event.type === "message_update" && "payloadRef" in event.assistantMessageEvent) {
    const ref = event.assistantMessageEvent.payloadRef;
    if (isArtifactRef(ref)) insert(ref);
  }
  return next ? { ...view, artifacts: next } : view;
}

/** 单向界面信号只影响其原始会话，不改变选择或焦点。 */
export function applySignal(
  view: SessionView,
  signal: ExtensionUISignal,
  cursor: number,
  selection?: EditorSelection,
): SessionView {
  switch (signal.type) {
    case "notify":
      return {
        ...view,
        notice: { cursor, message: signal.message, level: signal.level ?? "info" },
      };
    case "setStatus":
      return { ...view, statuses: updateMap(view.statuses, signal.key, signal.text || undefined) };
    case "setWorkingMessage":
      return { ...view, working: signal.message || undefined };
    case "setTitle":
      return { ...view, title: signal.title || undefined };
    case "setWidget":
      return {
        ...view,
        widgets: updateMap(
          view.widgets,
          signal.key,
          signal.lines?.length
            ? { lines: signal.lines, placement: signal.placement ?? "aboveEditor" }
            : undefined,
        ),
      };
    case "setToolsExpanded":
      return view.mirror.toolsExpanded === signal.expanded
        ? view
        : {
            ...view,
            mirror: {
              ...view.mirror,
              toolsExpanded: signal.expanded,
              revision: view.mirror.revision + 1,
            },
          };
    case "setEditorText":
    case "pasteToEditor":
      return shouldApplyEditorRevision(view.mirror.revision, signal.revision)
        ? {
            ...view,
            mirror: {
              ...view.mirror,
              revision: signal.revision,
              editorText:
                signal.type === "setEditorText"
                  ? signal.text
                  : pasteText(view.mirror.editorText, signal.text, selection),
            },
          }
        : view;
  }
}

function pasteText(text: string, paste: string, selection?: EditorSelection): string {
  return selection ? text.slice(0, selection[0]) + paste + text.slice(selection[1]) : text + paste;
}

function updateMap<T>(
  source: ReadonlyMap<string, T>,
  key: string,
  value: T | undefined,
): ReadonlyMap<string, T> {
  if (source.get(key) === value) return source;
  const next = new Map(source);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}
