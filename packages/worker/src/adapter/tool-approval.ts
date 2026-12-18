/** 把 SDK 明示的审批能力转换为桌面编号选项；展示目标绝不充当授权键。 */
import type { ExtensionApprovalAnswer, ExtensionApprovalPrompt, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { DelegationItem, DelegationPreview, UiRequestBody, UiResponseBody } from "@omp-bot/protocol";
import { redactArgs } from "./session-events.ts";
import { exactApprovalGrant } from "./approval-grant.ts";
import { approvalIntent, approvalInvocation, currentInvocation } from "./approval-scope.ts";
import { imageDimensions, IMAGE_TOOL_NAME } from "./image-generation.ts";
import { grantProcStop, invocationProcUrl, procStopName } from "./proc-policy.ts";
import { findProcStopTarget } from "./proc-target.ts";
import { toolAction } from "./tool-policy.ts";

const fields: Record<string, string> = {
  Reason: "原因", Path: "路径", File: "文件", Content: "写入内容",
  Command: "命令", Arguments: "参数", Language: "语言", Code: "代码",
};
const labels = { once: "仅允许这一次", session: "本次会话中始终允许", always: "始终允许", deny: "拒绝" };
const regular = ["once", "session", "always", "deny"] as const;
const perCall = ["once", "deny"] as const;

/** 只翻译 SDK 标题字段，不替换用户文件内容和代码中的同名行。 */
export function approvalDetails(full: string, offersFolder: boolean): string {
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

/** 从真实批准参数挑选可见字段，避免原生摘要只展示批次中的第一项。 */
function delegationPreview(args: DelegationPreview, sanitize: (text: string) => string): DelegationPreview {
  const item = ({ agent, name, task, steps, solutionSpace, tools, model, effort, isolated }: DelegationItem) =>
    ({ agent, name, task, steps, solutionSpace, tools, model, effort, isolated });
  const preview = args.tasks
    ? { context: args.context, tasks: args.tasks.map(item) }
    : { context: args.context, ...item(args) };
  return redactArgs(preview, sanitize) as DelegationPreview;
}

/** 只给当前实际执行答复；普通文件使用 SDK 精确目标，进程停止与嵌套 prelude 只能逐次确认。 */
export async function approveTool(
  ui: ExtensionUIContext,
  prompt: ExtensionApprovalPrompt,
  send: (request: UiRequestBody, signal?: AbortSignal) => Promise<UiResponseBody>,
  sanitize: (text: string) => string,
  opts?: { /** 取消信号。 */ signal?: AbortSignal; /** SDK 原生透传的调用标识。 */ toolCallId?: string; /** 嵌套调用所属外层调用标识。 */ parentToolCallId?: string },
): Promise<ExtensionApprovalAnswer> {
  const signal = opts?.signal;
  const name = /^Allow tool: ([^\n]+)/.exec(prompt.full)?.[1] ?? "";
  const direct = approvalInvocation(name, ui);
  const outer = direct ? undefined : currentInvocation(ui);
  // Eval prelude 审批时 ALS 栈外层为 eval，允许绑定外层运行态但绝不继承外层授权缓存。
  const prelude = !direct && outer?.tool.name === "eval";
  const call = direct ?? (prelude ? outer : undefined);
  if (!call || signal?.aborted) return "deny";
  // 无 broker 的 prelude 仅知道外层身份，不把并发请求错误挂到同一条子工具行。
  const effectiveCallId = opts?.toolCallId ?? direct?.id;
  const effectiveParentId = opts?.parentToolCallId ?? (prelude ? outer!.id : call.parentId);
  const cwd = call.session.sessionManager.getCwd();
  const procUrl = prelude ? undefined : invocationProcUrl(call);
  const stopName = procUrl && procStopName(procUrl, call);
  const stop = stopName ? await findProcStopTarget(call.session, stopName, signal) : undefined;
  if (!call.live() || signal?.aborted) return "deny";
  const file = !prelude && !call.subagent && !procUrl && prompt.grants?.some(grant => grant.scope === "target" && grant.label === "Approve File");
  const exact = !prelude && !call.subagent && !procUrl && !file && name !== "ast_edit" && (prompt.session || prompt.grants?.length)
    ? exactApprovalGrant(call, cwd) : undefined;
  if (exact?.approved) return "once";

  const scopes = file || exact ? regular : perCall;
  const args = prelude ? {} : call.args;
  const isImage = !prelude && name === IMAGE_TOOL_NAME;
  const delegation = !prelude && name === "task" ? delegationPreview(args, sanitize) : undefined;
  const text = delegation ? "" : isImage ? imageApprovalDetails(args)
    : !prelude && name === "ast_edit" ? sanitize(`文件：${JSON.stringify(args.paths)}\n替换规则：${JSON.stringify(args.ops)}`)
    : approvalDetails(sanitize(prompt.full), !!prompt.grants?.some(grant => grant.scope === "folder"));
  const rawCommand = !prelude && name === "bash" ? prompt.shellCommand ?? args.command : undefined;
  const command = typeof rawCommand === "string" ? sanitize(rawCommand) : undefined;
  const message = stop?.kind === "service"
    ? `项目：${sanitize(stop.project)}\n服务：${sanitize(stop.name)}\n停止会影响所有使用者（当前租约：${stop.leases}）。`
    : stop?.kind === "job" ? `当前会话作业：${sanitize(stop.id)}`
    : !text || (command && text === `命令：${command}`) ? undefined : text;
  const rawIntent = !prelude && !stop && !isImage ? approvalIntent(call) : undefined;
  const intent = rawIntent && sanitize(rawIntent).trim().replace(/[？?。]$/, "");
  const action = stop?.kind === "service" ? "停止这个项目服务" : stop ? "取消这个作业" :
    toolAction(name) ?? `使用工具 ${sanitize(name)}`;
  const path = isImage ? undefined : typeof args.path === "string" ? sanitize(args.path) : /^(?:路径|文件)：([^\n]+)/.exec(text)?.[1];
  const target = stop?.kind === "service" ? `${sanitize(stop.name)}（${sanitize(stop.project)}）`
    : stop ? sanitize(stop.id)
    : command ?? path ?? (!prelude && name === "eval" && typeof args.code === "string"
      ? `${args.language === "py" ? "Python" : "JavaScript"}：${sanitize(args.code)}` : action);
  const sourceLabel = effectiveParentId ? `来自嵌套调用 · ${sanitize(name)}` : `来自主工具 · ${sanitize(name)}`;
  const response = await send({
    method: "select", title: `允许${intent && /^[a-z0-9]/i.test(intent) ? " " : ""}${intent || action}？`,
    message, options: scopes.map(scope => labels[scope]),
    meta: { kind: "approval", approval: true, sourceLabel, toolName: name, toolCallId: effectiveCallId,
      ...(effectiveParentId ? { parentToolCallId: effectiveParentId } : {}), command, target, delegation,
      cwd: isImage ? undefined : sanitize(cwd), scopes, alternative: true },
  }, signal);
  if (response.cancelled || signal?.aborted || !call.live()) return "deny";
  const choice = scopes.find(scope => labels[scope] === response.value);
  if (choice === "once") {
    if (stop && stopName) grantProcStop(call, stopName, stop);
    return "once";
  }
  if (choice === "session" || choice === "always") {
    const always = choice === "always";
    if (file) return { grant: "target", always };
    if (exact) {
      exact.remember(always);
      return "once";
    }
  }
  if (choice === "deny" && typeof response.alternative === "string" && response.alternative.trim()) {
    call.deny(sanitize(response.alternative.trim()));
  }
  return "deny";
}
