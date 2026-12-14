/** 外置完整原请求；线上占位保留原语、身份、时限和审批范围。 */
import {
  type ExtensionUIRequest,
  IPC_MAX_CONTROL_FRAME_BYTES,
  type SessionLeaseHeader,
  type SessionLeaseIdentity,
  validateExtensionUIRequest,
} from "@omp-bot/contracts";
import { writeArtifact } from "./artifact-store.js";

type Draft<T> = T extends ExtensionUIRequest
  ? Omit<T, keyof SessionLeaseIdentity | "requestId" | "timeoutMs" | "promptRef">
  : never;

/** Worker 对接 SDK 的请求正文，不从调用者取得租约字段。 */
export type ToolUiDraft = Draft<ExtensionUIRequest>;

/** 按 IPC 与较长的 UI 事件信封预算发布请求；失败时不创建可批准的卡片。 */
export function makeWireRequest(
  request: ExtensionUIRequest,
  header: SessionLeaseHeader,
  dir: string,
): ExtensionUIRequest | undefined {
  if (!validateExtensionUIRequest(request).ok) return;
  const encoded = JSON.stringify(request);
  const bytes = Buffer.byteLength(encoded);
  const budget = uiPayloadBudget(header, "request");
  if (bytes <= budget) return request;
  const shell = promptShell(request);
  // 摘要无法装入控制帧时不保存永远不可达的工件。
  if (Buffer.byteLength(JSON.stringify(shell)) + 256 > budget) return;
  try {
    return { ...shell, promptRef: writeArtifact(dir, "ui_prompt", Buffer.from(encoded)) };
  } catch {
    // 原文未可靠保存时终止交互，审批返回拒绝。
    return;
  }
}

/** 同时预留内核管道和较长的界面事件信封，避免信号只在单边通过校验。 */
export function uiPayloadBudget(header: SessionLeaseHeader, kind: "request" | "signal"): number {
  const ipc = { ...header, type: `extension_ui_${kind}`, [kind]: null };
  const event = {
    eventCursor: Number.MAX_SAFE_INTEGER,
    sessionId: header.sessionId,
    emittedAt: "2000-01-01T00:00:00.000Z",
    payload: { type: `ui_${kind}`, [kind]: null },
  };
  return (
    IPC_MAX_CONTROL_FRAME_BYTES -
    Math.max(Buffer.byteLength(JSON.stringify(ipc)), Buffer.byteLength(JSON.stringify(event))) +
    4
  );
}

function promptShell(request: ExtensionUIRequest): ExtensionUIRequest {
  const { sessionId, leaseEpoch, workerInstanceId, requestId, timeoutMs } = request;
  const identity = {
    sessionId,
    leaseEpoch,
    workerInstanceId,
    requestId,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  };
  switch (request.primitive) {
    case "approve":
      return {
        ...identity,
        primitive: "approve",
        prompt: { ...request.prompt, full: "审批内容见附件", compact: "请核对完整审批内容" },
      };
    case "select":
      return { ...identity, primitive: "select", title: "选择内容见附件", options: [] };
    case "confirm":
      return { ...identity, primitive: "confirm", title: "确认内容见附件", message: "" };
    case "input":
      return {
        ...identity,
        primitive: "input",
        title: "输入提示见附件",
        ...(request.secret === undefined ? {} : { secret: request.secret }),
      };
    case "editor":
      return {
        ...identity,
        primitive: "editor",
        title: "编辑内容见附件",
        ...(request.promptStyle === undefined ? {} : { promptStyle: request.promptStyle }),
      };
    case "askDialog":
      return { ...identity, primitive: "askDialog", questions: [] };
    case "formDialog":
    case "declinableFormDialog":
      return { ...identity, primitive: request.primitive, html: "" };
  }
}
