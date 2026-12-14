import { isArtifactRef } from "./artifacts.js";
import type {
  ExtensionApprovalAnswer,
  ExtensionApprovalPrompt,
  ExtensionUICancel,
  ExtensionUIRequest,
  ExtensionUIResponse,
  MirroredUiState,
  RendererSafeUiResponse,
} from "./extension-ui.js";
import { EXTENSION_UI_BLOCKING_PRIMITIVES } from "./extension-ui-methods.js";
import { isSessionLeaseIdentity, matchesSessionLease } from "./lease-header.js";
import type { ContractValidationError, ValidationResult } from "./validators.js";
import {
  fail,
  hasOnlyKeys,
  isArrayOf,
  isJsonRecord,
  isNonEmptyString,
  isNonNegativeInt,
  isOptional,
  isPositiveInt,
  isRecord,
  isStringArray,
  ok,
} from "./validators.js";

export { validateExtensionUISignal } from "./extension-ui-signals.js";

/** 响应失败时携带审批的安全拒绝结果。 */
export interface ExtensionUIResponseError extends ContractValidationError {
  /** 无效审批唯一可执行的结果；非审批响应不包含此字段。 */
  readonly approvalAnswer?: "deny";
}

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isString = (value: unknown): value is string => typeof value === "string";
const isScope = (value: unknown): boolean => value === "folder" || value === "target";

function isImageList(value: unknown): boolean {
  return isArrayOf(value, (entry) => isArtifactRef(entry, "image_payload"));
}

function isRequestIdentity(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isSessionLeaseIdentity(value) && isNonEmptyString(value.requestId);
}

function isSelectOption(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) && isNonEmptyString(value.label) && isOptional(value.description, isString)
  );
}

function isQuestion(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isString(value.question) &&
    isOptional(value.header, isString) &&
    Array.isArray(value.options) &&
    isArrayOf(
      value.options,
      (option) => isSelectOption(option) && isOptional(option.preview, isString),
    ) &&
    isOptional(value.multi, isBoolean) &&
    (value.recommended === undefined ||
      (isNonNegativeInt(value.recommended) && value.recommended < value.options.length))
  );
}

function isApprovalPrompt(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.full) &&
    isString(value.compact) &&
    isOptional(value.session, isNonEmptyString) &&
    isOptional(value.grants, (grants) =>
      isArrayOf(
        grants,
        (grant) =>
          isRecord(grant) &&
          isScope(grant.scope) &&
          isNonEmptyString(grant.label) &&
          isNonEmptyString(grant.alwaysLabel),
      ),
    )
  );
}

/** 校验阻塞请求的身份、外置提示与原语载荷。 */
export function validateExtensionUIRequest(value: unknown): ValidationResult<ExtensionUIRequest> {
  return isRequestIdentity(value) &&
    isOptional(value.timeoutMs, isPositiveInt) &&
    isOptional(value.promptRef, (ref) => isArtifactRef(ref, "ui_prompt")) &&
    isRequestPayload(value)
    ? ok(value as unknown as ExtensionUIRequest)
    : fail("invalid_payload", "扩展交互请求或载荷无效");
}

function isRequestPayload(value: Record<string, unknown>): boolean {
  switch (value.primitive) {
    case "select":
      return (
        isString(value.title) &&
        isArrayOf(value.options, (option) => isString(option) || isSelectOption(option))
      );
    case "confirm":
      return isString(value.title) && isString(value.message);
    case "input":
      return (
        isString(value.title) &&
        isOptional(value.placeholder, isString) &&
        isOptional(value.secret, isBoolean)
      );
    case "askDialog":
      return isArrayOf(value.questions, isQuestion);
    case "formDialog":
    case "declinableFormDialog":
      return isString(value.html);
    case "approve":
      return isApprovalPrompt(value.prompt);
    case "editor":
      return (
        isString(value.title) &&
        isOptional(value.prefill, isString) &&
        isOptional(value.promptStyle, isBoolean)
      );
    default:
      return false;
  }
}

function isAskAnswer(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isString(value.question) &&
    isStringArray(value.options) &&
    isBoolean(value.multi) &&
    isStringArray(value.selectedOptions) &&
    isOptional(value.customInput, isString) &&
    isOptional(value.customInputImages, isImageList) &&
    isOptional(value.note, isString) &&
    isOptional(value.noteImages, isImageList) &&
    isOptional(value.noteOption, isString) &&
    isOptional(value.timedOut, isBoolean)
  );
}

function isOptionNote(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.name) &&
    isString(value.question) &&
    isString(value.option) &&
    isOptional(value.value, (entry) => isString(entry) || isBoolean(entry)) &&
    isString(value.text) &&
    isOptional(value.images, isImageList)
  );
}

function isFormSubmission(value: Record<string, unknown>): boolean {
  return (
    hasOnlyKeys(value, "kind", "data", "notes", "images", "timedOut") &&
    isJsonRecord(value.data) &&
    isOptional(value.notes, (notes) => isArrayOf(notes, isOptionNote)) &&
    isOptional(
      value.images,
      (images) => isRecord(images) && Object.values(images).every(isImageList),
    ) &&
    isOptional(value.timedOut, isBoolean)
  );
}

function isApprovalAnswer(value: unknown): value is ExtensionApprovalAnswer {
  return (
    value === "once" ||
    value === "session" ||
    value === "deny" ||
    (isRecord(value) &&
      hasOnlyKeys(value, "grant", "always") &&
      isScope(value.grant) &&
      isBoolean(value.always))
  );
}

function isApprovalInScope(
  prompt: ExtensionApprovalPrompt,
  answer: ExtensionApprovalAnswer,
): boolean {
  if (answer === "session") return prompt.session !== undefined;
  return (
    typeof answer === "string" ||
    (prompt.grants?.some((grant) => grant.scope === answer.grant) ?? false)
  );
}

function isResult(primitive: unknown, result: unknown): boolean {
  if (!EXTENSION_UI_BLOCKING_PRIMITIVES.some((method) => method === primitive) || !isRecord(result))
    return false;
  if (result.kind === "cancelled") return hasOnlyKeys(result, "kind");
  if (result.kind === "chat") return primitive === "askDialog" && hasOnlyKeys(result, "kind");
  if (result.kind === "declined")
    return primitive === "declinableFormDialog" && hasOnlyKeys(result, "kind");
  if (result.kind !== "submit") return false;
  switch (primitive) {
    case "select":
    case "input":
    case "editor":
      return hasOnlyKeys(result, "kind", "value") && isString(result.value);
    case "confirm":
      return hasOnlyKeys(result, "kind", "confirmed") && isBoolean(result.confirmed);
    case "askDialog":
      return (
        hasOnlyKeys(result, "kind", "answers", "timedOut") &&
        isArrayOf(result.answers, isAskAnswer) &&
        isOptional(result.timedOut, isBoolean)
      );
    case "formDialog":
    case "declinableFormDialog":
      return isFormSubmission(result);
    case "approve":
      return hasOnlyKeys(result, "kind", "answer") && isApprovalAnswer(result.answer);
    default:
      return false;
  }
}

function isExtensionUIResponse(value: unknown): value is ExtensionUIResponse {
  return (
    isRequestIdentity(value) &&
    hasOnlyKeys(
      value,
      "requestId",
      "sessionId",
      "leaseEpoch",
      "workerInstanceId",
      "primitive",
      "result",
    ) &&
    isResult(value.primitive, value.result)
  );
}

/** 校验界面响应的线上形状；消费前仍须与有效原请求核对。 */
export function validateExtensionUIResponsePayload(
  value: unknown,
): ValidationResult<ExtensionUIResponse> {
  return isExtensionUIResponse(value)
    ? ok(value)
    : fail("invalid_payload", "扩展交互响应或载荷无效");
}

/** 校验渲染进程可提交的响应，拒绝会话授权及目录或目标授权。 */
export function isRendererSafeUiResponse(response: unknown): response is RendererSafeUiResponse {
  return (
    isExtensionUIResponse(response) &&
    (response.primitive !== "approve" ||
      response.result.kind === "cancelled" ||
      response.result.answer === "once" ||
      response.result.answer === "deny")
  );
}

/** 所有审批响应均须与活跃原请求核对。 */
export function requiresActiveUiRequest(response: ExtensionUIResponse): boolean {
  return response.primitive === "approve";
}

/** 核对有效原请求及消费记录；调用方须在应用成功结果前原子地消费请求。 */
export function validateExtensionUIResponse(
  activeRequest: ExtensionUIRequest | undefined,
  response: unknown,
  consumedRequestIds?: ReadonlySet<string>,
): ValidationResult<ExtensionUIResponse, ExtensionUIResponseError> {
  const approval =
    activeRequest?.primitive === "approve" ||
    (isRecord(response) && response.primitive === "approve");
  const checked = validateExtensionUIResponsePayload(response);
  if (!checked.ok) return rejectResponse(checked.error.code, checked.error.message, approval);
  const verified = checked.value;
  if (approval && !consumedRequestIds) {
    return rejectResponse("lease_conflict", "缺少审批请求的消费记录", true);
  }
  if (consumedRequestIds?.has(verified.requestId)) {
    return rejectResponse("ui_request_consumed", "交互请求已消费", approval);
  }
  if (
    !activeRequest ||
    !matchesSessionLease(activeRequest, verified) ||
    activeRequest.requestId !== verified.requestId ||
    activeRequest.primitive !== verified.primitive
  ) {
    return rejectResponse("lease_conflict", "响应与有效交互请求不匹配", approval);
  }
  if (verified.primitive === "approve" && activeRequest.primitive === "approve") {
    if (verified.result.kind === "cancelled")
      return ok({ ...verified, result: { kind: "submit", answer: "deny" } });
    if (!isApprovalInScope(activeRequest.prompt, verified.result.answer)) {
      return rejectResponse("approval_scope_forbidden", "审批范围未在原请求中开放", true);
    }
  }
  if (verified.primitive === "confirm" && verified.result.kind === "cancelled") {
    return ok({ ...verified, result: { kind: "submit", confirmed: false } });
  }
  return checked;
}

function rejectResponse(
  code: ContractValidationError["code"],
  message: string,
  approval: boolean,
): ValidationResult<never, ExtensionUIResponseError> {
  return {
    ok: false,
    error: approval ? { code, message, approvalAnswer: "deny" } : { code, message },
  };
}

/** 校验扩展交互撤销帧。 */
export function validateExtensionUICancel(value: unknown): ValidationResult<ExtensionUICancel> {
  return isRequestIdentity(value) && isNonEmptyString(value.reason)
    ? ok(value as unknown as ExtensionUICancel)
    : fail("invalid_payload", "扩展交互撤销信息无效");
}

/** 仅当当前和传入版本均有效且传入版本更新时才应用编辑器更新。 */
export function shouldApplyEditorRevision(
  currentRevision: number,
  incomingRevision: number,
): boolean {
  return (
    isNonNegativeInt(currentRevision) &&
    isNonNegativeInt(incomingRevision) &&
    incomingRevision > currentRevision
  );
}

/** 校验发送给 Worker 的编辑器与折叠态镜像。 */
export function validateMirroredUiState(value: unknown): ValidationResult<MirroredUiState> {
  return isRecord(value) &&
    isString(value.editorText) &&
    isBoolean(value.toolsExpanded) &&
    isNonNegativeInt(value.revision)
    ? ok({
        editorText: value.editorText,
        toolsExpanded: value.toolsExpanded,
        revision: value.revision,
      })
    : fail("invalid_payload", "界面镜像状态无效");
}
