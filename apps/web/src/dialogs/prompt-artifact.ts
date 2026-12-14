import {
  type ArtifactPage,
  type DesktopBridge,
  type ExtensionApprovalPrompt,
  type ExtensionUIRequest,
  isArtifactRef,
  validateExtensionUIRequest,
} from "@omp-bot/contracts";

const maxPromptBytes = 32 * 1024 * 1024;

/** 分页复核整份提示的大小、摘要、格式和作用域后再交给锁定卡。 */
export async function loadPromptArtifact(
  shell: ExtensionUIRequest,
  request: DesktopBridge["request"],
  signal: AbortSignal,
): Promise<ExtensionUIRequest> {
  const ref = shell.promptRef;
  if (!isArtifactRef(ref, "ui_prompt") || ref.byteLength > maxPromptBytes) {
    throw new Error("交互详情引用无效或超过可安全显示的大小");
  }
  const bytes = new Uint8Array(ref.byteLength);
  for (let offset = 0; offset < bytes.length; ) {
    signal.throwIfAborted();
    const page = await request({ type: "artifact", sessionId: shell.sessionId, ref, offset });
    signal.throwIfAborted();
    offset = appendPage(bytes, offset, page);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  signal.throwIfAborted();
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== ref.sha256) throw new Error("交互详情摘要不符");
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const result = validateExtensionUIRequest(value);
  if (!result.ok || !sameRequest(shell, result.value)) throw new Error("交互详情与待答请求不符");
  return result.value;
}

function appendPage(bytes: Uint8Array, offset: number, page: ArtifactPage): number {
  const part = atob(page.base64);
  const end = offset + part.length;
  if (part.length === 0 || end > bytes.length || page.next !== (end < bytes.length ? end : null)) {
    throw new Error("交互详情分页无效");
  }
  for (let i = 0; i < part.length; i++) bytes[offset + i] = part.charCodeAt(i);
  return end;
}

function sameRequest(shell: ExtensionUIRequest, request: ExtensionUIRequest): boolean {
  if (
    Object.hasOwn(request, "promptRef") ||
    request.sessionId !== shell.sessionId ||
    request.leaseEpoch !== shell.leaseEpoch ||
    request.workerInstanceId !== shell.workerInstanceId ||
    request.requestId !== shell.requestId ||
    request.primitive !== shell.primitive ||
    request.timeoutMs !== shell.timeoutMs
  )
    return false;
  if (request.primitive === "approve" && shell.primitive === "approve") {
    return sameApprovalScope(shell.prompt, request.prompt);
  }
  if (request.primitive === "input" && shell.primitive === "input") {
    return request.secret === shell.secret;
  }
  if (request.primitive === "editor" && shell.primitive === "editor") {
    return request.promptStyle === shell.promptStyle;
  }
  return true;
}

function sameApprovalScope(a: ExtensionApprovalPrompt, b: ExtensionApprovalPrompt): boolean {
  return (
    a.session === b.session &&
    a.grants?.length === b.grants?.length &&
    (a.grants?.every((grant, index) => {
      const other = b.grants?.[index];
      return (
        grant.scope === other?.scope &&
        grant.label === other.label &&
        grant.alwaysLabel === other.alwaysLabel
      );
    }) ??
      true)
  );
}
