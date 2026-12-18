import type { AgentSession, AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { obfuscateToolArguments } from "@oh-my-pi/pi-coding-agent/secrets/message-transform";
import type { EvalToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/eval";
import {
  redactSensitiveCredentials, withCredentialRedaction,
} from "@oh-my-pi/pi-ai/providers/transform-messages";
import type { EventBody, MessageEndPayload, ToolEventPayload } from "@omp-bot/protocol";
import { captureWrite, projectWriteSnapshot, type WriteBaseline } from "./tool-snapshot.ts";
import { projectSpecialized } from "./specialized-results.ts";
import { projectReadResult } from "./read-result.ts";
import { cleanReadText, readRequest } from "./read-routes.ts";
import { isToolDenial } from "./approval-scope.ts";
import { imageDimensions, IMAGE_GENERATION_FAILED, IMAGE_TOOL_NAME } from "./image-generation.ts";
import { imageRefs } from "./image-refs.ts";
import { localizeSdkNotice } from "./sdk-messages.ts";
import type { ComputerTrace } from "./computer-trace.ts";
import { projectAdvisorCard } from "./advisor-activity.ts";

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

/** 与实时正文投影使用同一可见文本边界，包含 SDK 的叙述段。 */
export function textContent(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  let text: string | undefined;
  for (const item of content) {
    if (item?.type === "text" && typeof item.text === "string") text = (text ?? "") + item.text;
    else if (item?.type === "thinking" && item.narration === true && typeof item.thinking === "string") {
      text = (text ?? "") + item.thinking;
    }
  }
  return text;
}

/** 统一在 IPC 边界使用 SDK 的秘密映射和凭证脱敏，不改动 SDK 记录。 */
export function redactSdkText(text: string, session?: AgentSession): string {
  const scrubbed = session?.obfuscator?.obfuscate(text) ?? text;
  return withCredentialRedaction(true, () => redactSensitiveCredentials(scrubbed))
    .replace(/(\b(?:authorization\s*["']?\s*[:=]\s*["']?(?:bearer\s+)?|(?:api[_-]?key|password|access[_-]?token)\s*["']?\s*[:=]\s*["']?))[^\s,;"']+/gi, "$1[REDACTED]");
}

/** 保留工具参数结构，只在确有敏感字段时复制相关分支。 */
export function redactArgs(value: unknown, sanitize: (text: string) => string): unknown {
  if (typeof value === "string") return sanitize(value);
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (const [i, item] of value.entries()) {
      const clean = redactArgs(item, sanitize);
      if (clean !== item) (copy ??= value.slice())[i] = clean;
    }
    return copy ?? value;
  }
  const fields = object(value);
  if (!fields) return value;
  let copy: Record<string, unknown> | undefined;
  for (const key of Object.keys(fields)) {
    const original = fields[key];
    const clean = original && /^(?:authorization|x[-_]?api[-_]?key|api[-_]?key|password|secret|access[-_]?token)$/i.test(key)
      ? "[REDACTED]"
      : redactArgs(original, sanitize);
    if (clean !== original) {
      copy ??= { ...fields };
      Object.defineProperty(copy, key, { value: clean, enumerable: true, configurable: true, writable: true });
    }
  }
  return copy ?? value;
}

/** 只展示脱敏的首行说明；按响应体边界截断，不用语言判断错误是否可读。 */
export function assistantError(error: string | undefined, sanitize: (text: string) => string): string {
  if (error?.includes("stream closed before a finish_reason")) return "模型连接中断，回复不完整";
  if (!error) return "模型请求失败";
  const summary = sanitize(error).split(/[\r\n{]|<(?=[!/?a-z])|\[(?=\s*["{\]])/i, 1)[0]
    .trim().replace(/ \(type=\w+\)$/, "").slice(0, 512);
  if (/^\d{3}$/.test(summary)) return `模型请求失败（${summary}）`;
  return summary ? `模型请求失败：${summary}` : "模型请求失败";
}

/** 实时工具事件文本上限（字符数），确保远低于 16 MiB 单帧协议上限。 */
const MAX_TOOL_OUTPUT_CHARS = 2 * 1024 * 1024;
const TOOL_OUTPUT_TRUNCATED_SUFFIX = "\n\n…（输出过长，已截断，完整内容请查看工具原文或会话制品）";

function boundToolText(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}${TOOL_OUTPUT_TRUNCATED_SUFFIX}`;
}

/** 标准化工具输出与退出码，供主事件和嵌套子工具投影共用。 */
export function projectToolOutput(raw: unknown, name: string, sanitize: (text: string) => string): ToolEventPayload {
  const result = object(raw);
  const details = object(result?.details);
  const text = textContent(result?.content) ?? (typeof raw === "string" ? raw : undefined);
  const cells = name === "eval" ? (details as EvalToolDetails | undefined)?.cells : undefined;
  const exitCode = details?.exitCode ?? (cells?.length === 1 ? cells[0]?.exitCode : undefined);
  return {
    text: text === undefined ? undefined : sanitize(boundToolText(text)),
    exitCode: typeof exitCode === "number" && Number.isInteger(exitCode) ? exitCode : undefined,
  };
}

/** 将真实事件投影为桌面可显示的有限字段；一个 SDK 运行只发一对开始/结束。 */
export class SessionEvents {
  /** 同一运行中的 SDK 可能暂停并重新发出开始事件。 */
  private runEnd: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  /** 本轮写入操作的原文件，只保留到对应工具结束。 */
  private readonly writes = new Map<string, WriteBaseline>();
  /** 请求只保留到同次终态，供 SDK 证据区分来源及选择器，不直接写入记录。 */
  private readonly reads = new Map<string, string>();

  constructor(private readonly cwd: string, private readonly session?: AgentSession, private readonly computer?: ComputerTrace) {}

  /** 当前是否仍有后台作业或模型可以推动本轮。 */
  public get active(): boolean { return this.runEnd !== undefined; }

  /** 等待 SDK 的运行结束，而非仅等待当前模型循环停止。 */
  public get settled(): Promise<void> | undefined { return this.runEnd?.promise; }

  /** 显式停止时释放命令等待，运行状态仍只由 SDK 事件结束。 */
  public stopWaiting(): void { this.runEnd?.resolve(); }

  /** 保持调用与正文顺序，仅投影可显示的增量，不透传 SDK 对象。 */
  public map(raw: AgentSessionEvent, user?: MessageEndPayload): EventBody | undefined {
    const sanitize = (text: string) => redactSdkText(text, this.session);
    switch (raw.type) {
      case "agent_start":
        if (this.active) return undefined;
        this.runEnd = Promise.withResolvers<void>();
        return { type: "agent_start", ...(raw.advisorContinuation && { advisorContinuation: true }) };
      case "agent_end":
        this.runEnd?.resolve();
        this.runEnd = undefined;
        this.writes.clear();
        this.reads.clear();
        this.computer?.clear();
        return { type: "agent_end" };
      case "turn_start":
      case "turn_end":
        return { type: raw.type };
      case "message_start":
        return raw.message.role === "assistant" || raw.message.role === "user"
          ? { type: "message_start", role: raw.message.role } : undefined;
      case "message_update": {
        const update = raw.assistantMessageEvent;
        if (update.type === "thinking_start" || update.type === "thinking_delta" || update.type === "thinking_end") {
          const block = update.partial.content[update.contentIndex];
          if (block?.type !== "thinking") return;
          const end = update.type === "thinking_end";
          // 叙述可能到末帧才定性，统一按完整正文块投递，避免先追加再重复结算。
          if (block.narration) {
            if (!end) return;
            return { type: "message_delta", role: "assistant", deltaKind: "text", delta: sanitize(update.content || block.thinking) };
          }
          const value = end ? update.content || block.thinking : update.type === "thinking_delta" ? update.delta : undefined;
          return { type: "message_delta", role: "assistant", deltaKind: end ? "thinking_end" : "thinking",
            thinkingId: update.contentIndex, thinkingSummary: block.summary, delta: value ? sanitize(value) : undefined };
        }
        if (update.type === "toolcall_start") {
          // 参数可能流式生成很久，只预告名称。实际工具行必须等执行事件，避免记录未执行的调用。
          const call = update.partial.content[update.contentIndex];
          return { type: "message_delta", role: "assistant", deltaKind: "tool_call",
            toolName: call?.type === "toolCall" ? call.name : undefined };
        }
        if (update.type === "text_delta" && update.delta) {
          return { type: "message_delta", role: "assistant", deltaKind: "text", delta: sanitize(update.delta) };
        }
        return undefined;
      }
      case "advisor_message_persisted": {
        // 原生 message_end 兼供 SDK 观察；意见只在原条目已写入时投影一次。
        const advisorCard = projectAdvisorCard(this.session?.sessionManager.getEntry(raw.entryId), sanitize);
        return advisorCard && { type: "advisor_message", advisorCard };
      }
      case "message_end": {
        const message = raw.message;
        if (message.role !== "assistant" && message.role !== "user") return undefined;
        if (message.role === "user" && user) return { type: "message_end", role: "user", payload: user };
        const rawText = textContent(message.content) ?? "";
        const text = message.role === "user" ? rawText.replace(/(?:\r?\n[ \t]*)+$/u, "") : rawText;
        const payload: MessageEndPayload = { text: sanitize(text) };
        if (message.role === "assistant") {
          const { usage, duration, stopReason, errorMessage } = message;
          if (usage && Number.isSafeInteger(usage.input) && usage.input >= 0 &&
            Number.isSafeInteger(usage.output) && usage.output >= 0) {
            payload.usage = { input: usage.input, output: usage.output,
              ...(typeof duration === "number" && Number.isFinite(duration) && duration > 0 && { durationMs: duration }),
              cost: Number.isFinite(usage.cost?.total) ? usage.cost.total : undefined };
          }
          const hasToolCalls = stopReason === "toolUse"
            || (Array.isArray(message.content) && message.content.some(item => item?.type === "toolCall"));
          if (hasToolCalls) payload.toolUse = true;
          else if (stopReason === "stop" || stopReason === "length") payload.toolUse = false;
          if (stopReason === "error") payload.error = assistantError(errorMessage, sanitize);
        }
        return { type: "message_end", role: message.role, payload };
      }
      case "tool_execution_start": {
        const { toolCallId, toolName, args } = raw;
        if (toolName === "eval") this.computer?.start(toolCallId);
        if (toolName === IMAGE_TOOL_NAME) {
          return { type: "tool_start", toolCallId, toolName, payload: imageDimensions(args) };
        }
        const obfuscator = this.session?.obfuscator;
        const fields = object(args);
        if (toolName === "read") {
          const path = typeof fields?.path === "string" ? fields.path : undefined;
          if (path) this.reads.set(toolCallId, path);
          const read = readRequest(path, sanitize);
          return { type: "tool_start", toolCallId, toolName, payload: { read, path: read.target } };
        }
        const safeArgs = fields && obfuscator ? obfuscateToolArguments(obfuscator, fields) : args;
        const payload = redactArgs(safeArgs, sanitize);
        if (toolName === "write") {
          const baseline = captureWrite(this.cwd, args);
          if (baseline) this.writes.set(toolCallId, baseline);
        }
        return { type: "tool_start", toolCallId, toolName, payload, intent: raw.intent && sanitize(raw.intent) };
      }
      case "tool_execution_update": {
        const { toolCallId, toolName, partialResult } = raw;
        // 生图工具没有可报告的进度，不把部分结果误作用户可见输出。
        if (toolName === IMAGE_TOOL_NAME) return undefined;
        const payload = projectToolOutput(partialResult, toolName, sanitize);
        if (toolName === "read" && payload.text) payload.text = cleanReadText(payload.text, this.reads.get(toolCallId));
        return { type: "tool_update", toolCallId, toolName, payload };
      }
      case "tool_execution_end": {
        const { toolCallId, toolName, result } = raw;
        const sdkResult = object(result);
        const isError = raw.isError === true || sdkResult?.isError === true;
        if (toolName === IMAGE_TOOL_NAME) {
          const event = { type: "tool_end", toolCallId, toolName, isError } as const;
          if (!isError) return { ...event, payload: { generatedImages: imageRefs(sdkResult?.content, this.session) } };
          const output = textContent(sdkResult?.content) ?? (typeof result === "string" ? result : undefined);
          if (isToolDenial(output, toolName)) return { ...event, payload: { denied: true } };
          const cancelled = output?.startsWith("Aborted: ") || object(sdkResult?.details)?.source === "interrupt_skipped";
          return { ...event, payload: { text: cancelled ? "已停止生成图片" : IMAGE_GENERATION_FAILED } };
        }
        const payload = projectToolOutput(result, toolName, sanitize);
        const path = this.reads.get(toolCallId);
        this.reads.delete(toolCallId);
        const baseline = this.writes.get(toolCallId);
        this.writes.delete(toolCallId);
        // SDK 在实际执行前以此错误结束未通过审批的调用。只投影终态，不据此授权。
        if (isError && isToolDenial(payload.text, toolName)) {
          const denied: ToolEventPayload = { denied: true };
          if (toolName === "eval") this.computer?.finish(toolCallId, undefined, true, denied);
          return { type: "tool_end", toolCallId, toolName, isError, payload: denied };
        }
        if (toolName === "read") {
          projectReadResult(payload, path, sdkResult, isError, this.session, sanitize);
          return { type: "tool_end", toolCallId, toolName, payload, isError };
        }
        if (toolName === "eval") {
          if (this.computer) this.computer.finish(toolCallId, sdkResult?.content, isError, payload);
          else if (!isError) {
            const images = imageRefs(sdkResult?.content, this.session);
            if (images) payload.evalImages = images;
          }
        }
        const details = sdkResult?.details;
        if (!isError && toolName === "write") projectWriteSnapshot(payload, details, baseline, sanitize);
        const specializedError = projectSpecialized(payload, toolName, details, isError, sanitize);
        return { type: "tool_end", toolCallId, toolName, payload, isError: isError || specializedError };
      }
      case "cache_warming_start":
        return { type: "cache_warming", cacheWarming: { phase: "start" } };
      case "cache_warming_end":
        return { type: "cache_warming", cacheWarming: { phase: "end" } };
      case "auto_compaction_end":
        if (raw.aborted || raw.skipped || !raw.result) return undefined;
        return {
          type: "compaction",
          compaction: {
            ...(typeof raw.result.tokensBefore === "number" && Number.isFinite(raw.result.tokensBefore) && { tokensBefore: raw.result.tokensBefore }),
            reason: raw.action,
          },
        };
      case "auto_retry_start":
        return { type: "notice", message: `模型请求重试 ${raw.attempt}/${raw.maxAttempts}` };
      case "notice":
        // 顾问错误已投影成概览状态；原始网络诊断可含响应细节和本机日志路径。
        if (raw.source === "advisor") return;
        return { type: "notice", message: localizeSdkNotice(sanitize(raw.message)) };
      default:
        return undefined;
    }
  }
}
