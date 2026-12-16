/** 把 SDK 明示的审批能力转换为桌面编号选项；展示目标绝不充当授权键。 */
import type { ExtensionApprovalAnswer, ExtensionApprovalPrompt } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { UiRequestBody, UiResponseBody } from "@omp-bot/protocol";
import { approvalInvocation } from "./approval-scope.ts";
import { imageDimensions, IMAGE_TOOL_NAME } from "./image-generation.ts";

const actions: Record<string, string> = {
  bash: "运行这条命令", eval: "执行这段代码", read: "读取文件", write: "写入文件", edit: "编辑文件",
  grep: "搜索内容", find: "查找文件", ls: "列出目录", ask: "提问", todo: "更新任务",
  [IMAGE_TOOL_NAME]: "生成图片",
};
const fields: Record<string, string> = {
  Reason: "原因", Path: "路径", File: "文件", Content: "写入内容",
  Command: "命令", Arguments: "参数", Language: "语言", Code: "代码",
};
const labels = { once: "仅允许这一次", session: "本次会话中始终允许", always: "始终允许", deny: "拒绝" };
const regular = ["once", "session", "always", "deny"] as const;
const perCall = ["once", "deny"] as const;

/** 只翻译 SDK 标题字段，不替换用户文件内容和代码中的同名行。 */
function details(full: string, offersFolder: boolean): string {
  // 只有 SDK 为目录授权追加的末段可移除；文件正文中也可能写着 Folder:。
  const start = offersFolder ? full.lastIndexOf("\nFolder: ") : -1;
  if (start >= 0) full = full.slice(0, start);
  return full.replace(/^Allow tool: [^\n]+(?:\nReason: [^\n]+)?(?:\n(?:Path|File|Language): [^\n]+)?(?:\n(?:Content|Command|Arguments|Code): ?)?/,
    header => header.replace(/^Allow tool: [^\n]+/, "")
      .replace(/\nReason: target not yet approved(?=\n|$)/, "")
      .replace(/\nReason: Restricted folder: /, "\nReason: 受限目录：")
      .replace(/\nReason: Prompt required by bash pattern: /, "\nReason: 命令匹配必须询问的规则：")
      .replace(/\nReason: Critical pattern detected(?=\n|$)/, "\nReason: 命令匹配高风险规则")
      .replace(/\n(\w+): ?/g, (field, key: string) => fields[key] ? `\n${fields[key]}：` : field))
    .replace(/^\n/, "");
}

/** 生图审批说明是否使用参考图，不传供应商请求参数、提示词原文或图片路径。 */
function imageApprovalDetails(args?: Record<string, unknown>): string {
  const { aspect_ratio, image_size } = imageDimensions(args);
  const lines: string[] = [];
  if (aspect_ratio) lines.push(`画幅：${aspect_ratio}`);
  if (image_size) lines.push(`尺寸：${image_size}`);
  if (Array.isArray(args?.input) && args.input.length) lines.push(`使用 ${args.input.length} 张参考图`);
  return lines.join("\n");
}

/** 普通文件使用 SDK 的原生精确目标；命令、代码和目录操作只能记住本次调用。 */
export async function approveTool(
  prompt: ExtensionApprovalPrompt,
  send: (request: UiRequestBody, signal?: AbortSignal) => Promise<UiResponseBody>,
  sanitize: (text: string) => string,
  signal?: AbortSignal,
): Promise<ExtensionApprovalAnswer> {
  const name = /^Allow tool: ([^\n]+)/.exec(prompt.full)?.[1] ?? "";
  const call = approvalInvocation(name);
  const file = prompt.grants?.some(grant => grant.scope === "target" && grant.label === "Approve File");
  const exact = !file && (prompt.session || prompt.grants?.length) ? call?.exactGrant() : undefined;
  if (signal?.aborted) return "deny";
  if (exact?.approved) return "once";

  const scopes = file || exact ? regular : perCall;
  const args = call?.args;
  const isImage = name === IMAGE_TOOL_NAME;
  const text = isImage ? imageApprovalDetails(args) : details(sanitize(prompt.full), !!prompt.grants?.some(grant => grant.scope === "folder"));
  const command = name === "bash" ? (typeof args?.command === "string" ? sanitize(args.command) : /^命令：(.+)$/s.exec(text)?.[1]) : undefined;
  const message = !text || (command && text === `命令：${command}`) ? undefined : text;
  const intent = !isImage && call?.intent && /\p{Script=Han}/u.test(call.intent) ? sanitize(call.intent).replace(/[？?。]$/, "") : undefined;
  const action = actions[name] ?? (name ? `使用工具 ${sanitize(name)}` : "执行此操作");
  const path = isImage ? undefined : typeof args?.path === "string" ? sanitize(args.path) : /^(?:路径|文件)：([^\n]+)/.exec(text)?.[1];
  const target = command ?? path ?? (name === "eval" && typeof args?.code === "string"
    ? `${args.language === "py" ? "Python" : "JavaScript"}：${sanitize(args.code)}` : action);
  const response = await send({
    method: "select", title: `允许${intent || action}？`, message, options: scopes.map(scope => labels[scope]),
    meta: { approval: true, toolName: name, toolCallId: call?.id, command, target,
      cwd: !isImage && call ? sanitize(call.cwd) : undefined, scopes, alternative: true },
  }, signal);
  if (response.cancelled || signal?.aborted) return "deny";
  const choice = scopes.find(scope => labels[scope] === response.value);
  if (choice === "once") return "once";
  if (choice === "session" || choice === "always") {
    const always = choice === "always";
    if (file) return { grant: "target", always };
    if (exact) {
      exact.remember(always);
      return "once";
    }
  }
  if (choice === "deny" && typeof response.alternative === "string" && response.alternative.trim()) {
    call?.deny(sanitize(response.alternative.trim()));
  }
  return "deny";
}
