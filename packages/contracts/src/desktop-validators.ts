/** Main 和 Preload 共用同一白名单，拒绝直接对账、持久授权、进程配置和任意本机入口。 */
import { isArtifactRef, validateWireFrameBudget } from "./artifacts.js";
import type { DesktopRequest, HostCall } from "./desktop.js";
import { isRendererSafeUiResponse } from "./extension-ui.js";
import { validateUiCommandEnvelope } from "./ui-protocol.js";
import {
  hasOnlyKeys,
  isArrayOf,
  isNonEmptyString,
  isNonNegativeInt,
  isRecord,
} from "./validators.js";

function validId(value: unknown): value is string {
  return isNonEmptyString(value) && value.length <= 256;
}

function validCommand(value: Record<string, unknown>): boolean {
  if (!hasOnlyKeys(value, "type", "envelope", "confirmed")) return false;
  const result = validateUiCommandEnvelope(value.envelope);
  if (!result.ok || !validId(result.value.clientRequestId) || !validId(result.value.sessionId))
    return false;
  const { command } = result.value;
  if (
    value.confirmed !== undefined &&
    (command.type !== "send_prompt" || !isArrayOf(value.confirmed, validId))
  )
    return false;
  switch (command.type) {
    case "respond_ui":
      return isRendererSafeUiResponse(command.response);
    case "send_prompt":
    case "follow_up":
    case "steer":
      return command.payloadRef === undefined && command.images === undefined;
    case "abort":
    case "sync_ui_state":
      return true;
    default:
      return false;
  }
}

function operation(value: Record<string, unknown>): boolean {
  return validId(value.operationId) && validId(value.sessionId);
}

/** 只验证 IPC 数据形状，目录和会话授权始终在可信进程内复查。 */
export function isDesktopRequest(value: unknown): value is DesktopRequest {
  if (!isRecord(value) || !validateWireFrameBudget(value).ok) return false;
  switch (value.type) {
    case "list":
    case "pick":
      return hasOnlyKeys(value, "type");
    case "project":
    case "create":
      return hasOnlyKeys(value, "type", "cwd") && isNonEmptyString(value.cwd);
    case "snapshot":
      return hasOnlyKeys(value, "type", "sessionId") && validId(value.sessionId);
    case "history":
      return (
        hasOnlyKeys(value, "type", "sessionId", "after") &&
        validId(value.sessionId) &&
        (value.after === undefined || validId(value.after))
      );
    case "artifact":
      return (
        hasOnlyKeys(value, "type", "sessionId", "ref", "offset") &&
        validId(value.sessionId) &&
        isRecord(value.ref) &&
        hasOnlyKeys(
          value.ref,
          "artifactId",
          "channel",
          "byteLength",
          "sha256",
          "truncated",
          "previewText",
        ) &&
        isArtifactRef(value.ref) &&
        isNonNegativeInt(value.offset) &&
        value.offset < value.ref.byteLength
      );
    case "review":
      return hasOnlyKeys(value, "type", "sessionId", "operationId") && operation(value);
    case "command":
      return validCommand(value);
    default:
      return false;
  }
}

/** 私有端口还允许主进程提交经原生对话框核实的选择。 */
export function isHostCall(value: unknown): value is HostCall {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, "id", "request") ||
    !isNonNegativeInt(value.id) ||
    !isRecord(value.request) ||
    !validateWireFrameBudget(value).ok
  )
    return false;
  const { request } = value;
  switch (request.type) {
    case "authorize":
      return hasOnlyKeys(request, "type", "cwd") && isNonEmptyString(request.cwd);
    case "candidate":
      return hasOnlyKeys(request, "type", "sessionId", "operationId") && operation(request);
    case "decide":
      return (
        hasOnlyKeys(request, "type", "sessionId", "operationId", "decision") &&
        operation(request) &&
        (request.decision === "keep_unknown" || request.decision === "accept_receipt")
      );
    case "review":
    case "pick":
      return false;
    default:
      return isDesktopRequest(request);
  }
}
