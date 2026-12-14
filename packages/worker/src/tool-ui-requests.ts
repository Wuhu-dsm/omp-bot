/** 外置完整原请求；线上占位保留原语、身份、时限和审批范围。 */
import type { ExtensionUISelectItem } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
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

function labelOf(item: ExtensionUISelectItem): string {
  return typeof item === "string" ? item : item.label;
}

/** 下行也受整帧预算限制。超长标签完整展示在描述中，只回传本卡内不重名的短标签。 */
export function selectChoices(items: readonly ExtensionUISelectItem[]) {
  let used: Set<string> | undefined;
  let originals: Map<string, string> | undefined;
  let next = 1;
  const options = items.map((item) => {
    const label = labelOf(item);
    // 最坏每个 UTF-16 码元转义为六字节；短标签无需额外序列化。
    const budget = IPC_MAX_CONTROL_FRAME_BYTES / 2;
    if (label.length * 6 + 2 <= budget || Buffer.byteLength(JSON.stringify(label)) <= budget)
      return typeof item === "string" ? item : { ...item };
    used ??= new Set(items.map(labelOf));
    let short = `选项 ${next++}`;
    while (used.has(short)) short = `选项 ${next++}`;
    originals ??= new Map();
    originals.set(short, label);
    const detail = typeof item === "string" ? undefined : item.description;
    return { label: short, description: detail ? `${label}\n${detail}` : label };
  });
  return { options, originals };
}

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
