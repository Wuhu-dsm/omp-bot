import {
  IPC_MAX_CONTROL_FRAME_BYTES,
  type OperationOutcomePayload,
  type UiReconnectSnapshot,
  validateOperationOutcome,
  validateUiReconnectSnapshot,
  validateWireFrameBudget,
} from "@omp-bot/contracts";

/** 同步固定快照，再按完整 JSON 信封的 UTF-8 字节数分页；每行是独立快照。 */
export function snapshotPages(snapshot: UiReconnectSnapshot, sessionId: string): string[] {
  if (snapshot.sessionId !== sessionId || !validateUiReconnectSnapshot(snapshot).ok) {
    throw new Error("重连快照无效");
  }
  const head = `${JSON.stringify({ sessionId, latestCursor: snapshot.latestCursor, isolationState: snapshot.isolationState }).slice(0, -1)},"pendingUiRequests":[`;
  const middle = '],"pendingOutcomeUnknown":[';
  const tail = "]}";
  const baseBytes = Buffer.byteLength(head) + middle.length + tail.length;
  if (baseBytes > IPC_MAX_CONTROL_FRAME_BYTES) throw new Error("快照信封超过帧预算");
  const pages: string[] = [];
  const requests: string[] = [];
  const outcomes: string[] = [];
  let bytes = baseBytes;
  const flush = () => {
    pages.push(`${head}${requests.join(",")}${middle}${outcomes.join(",")}${tail}\n`);
    requests.length = 0;
    outcomes.length = 0;
    bytes = baseBytes;
  };
  const append = (
    target: string[],
    entry:
      | (typeof snapshot.pendingUiRequests)[number]
      | (typeof snapshot.pendingOutcomeUnknown)[number],
  ) => {
    const json = JSON.stringify(entry);
    const size = Buffer.byteLength(json);
    if (baseBytes + size > IPC_MAX_CONTROL_FRAME_BYTES) throw new Error("快照单项超过帧预算");
    if (bytes + size + Number(target.length !== 0) > IPC_MAX_CONTROL_FRAME_BYTES) flush();
    bytes += size + Number(target.length !== 0);
    target.push(json);
  };
  for (const request of snapshot.pendingUiRequests) append(requests, request);
  for (const outcome of snapshot.pendingOutcomeUnknown) append(outcomes, outcome);
  flush();
  return pages;
}

/** 只选出可公开的回执字段，不跨会话暴露回执是否存在。 */
export function receiptForSession(
  value: unknown,
  sessionId: string,
  operationId: string,
): OperationOutcomePayload | undefined {
  const checked = validateOperationOutcome(value);
  if (
    !checked.ok ||
    checked.value.sessionId !== sessionId ||
    checked.value.operationId !== operationId
  ) {
    return undefined;
  }
  const { leaseEpoch, status, reason } = checked.value;
  const receipt = {
    sessionId,
    operationId,
    leaseEpoch,
    status,
    ...(reason === undefined ? {} : { reason }),
  };
  return validateWireFrameBudget(receipt).ok ? receipt : undefined;
}
