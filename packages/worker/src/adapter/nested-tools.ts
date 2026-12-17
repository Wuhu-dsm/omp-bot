/** 零补丁透视 Eval tool.*、Bash 挂载命令与内置 Eval prelude 的嵌套子工具生命周期。 */
import type { AgentToolResult } from "@oh-my-pi/pi-agent-core";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { obfuscateToolArguments } from "@oh-my-pi/pi-coding-agent/secrets/message-transform";
import type { EventBody, ToolEventPayload } from "@omp-bot/protocol";
import type { ApprovalInvocation } from "./approval-scope.ts";
import { currentInvocation, isToolDenial } from "./approval-scope.ts";
import { projectReadResult } from "./read-result.ts";
import { readRequest } from "./read-routes.ts";
import { projectToolOutput, redactArgs, redactSdkText } from "./session-events.ts";
import { projectSpecialized } from "./specialized-results.ts";
import { captureWrite, projectWriteSnapshot, type WriteBaseline } from "./tool-snapshot.ts";

/** 由 ApprovalScope 在嵌套工具实际执行前后回调的观察器接口。 */
export interface NestedToolObserver {
  /** 嵌套工具开始执行前投影脱敏 tool_start（带 parentToolCallId）。 */
  onStart(call: ApprovalInvocation): void;
  /** 嵌套工具结束或报错后投影脱敏 tool_end（带 parentToolCallId）。 */
  onEnd(call: ApprovalInvocation, result?: AgentToolResult<unknown>, error?: unknown): void;
  /** 包装除 computer 外的受控 Eval prelude，透视其调用起止。 */
  bindPreludes(session: AgentSession): void;
  /** 释放当前轮残留快照基线。 */
  clear(): void;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

/** 构造绑定到指定会话的嵌套子工具观察器，所有事件均携带 parentToolCallId。 */
export function createNestedToolObserver(
  session: AgentSession,
  emit: (event: EventBody) => void,
): NestedToolObserver {
  const cwd = session.sessionManager.getCwd();
  const writes = new Map<string, WriteBaseline>();
  const reads = new Map<string, string>();
  const wrappedPreludes = new WeakSet<object>();
  let preludeSeq = 0;

  const sanitize = (text: string) => redactSdkText(text, session);

  return {
    onStart(call) {
      if (!call.parentId || call.subagent) return;
      const toolName = call.tool.name;
      const toolCallId = call.id;
      const parentToolCallId = call.parentId;
      const fields = object(call.args);
      if (toolName === "read") {
        const target = typeof fields?.path === "string" ? fields.path : undefined;
        if (target) reads.set(toolCallId, target);
        const read = readRequest(target, sanitize);
        emit({ type: "tool_start", toolCallId, parentToolCallId, toolName, payload: { read, path: read.target } });
        return;
      }
      const obfuscator = session.obfuscator;
      const safeArgs = fields && obfuscator ? obfuscateToolArguments(obfuscator, fields) : call.args;
      const payload = redactArgs(safeArgs, sanitize);
      if (toolName === "write") {
        const baseline = captureWrite(cwd, call.args);
        if (baseline) writes.set(toolCallId, baseline);
      }
      emit({ type: "tool_start", toolCallId, parentToolCallId, toolName, payload });
    },

    onEnd(call, result, error) {
      if (!call.parentId || call.subagent) return;
      const toolName = call.tool.name;
      const toolCallId = call.id;
      const parentToolCallId = call.parentId;
      const readPath = reads.get(toolCallId);
      reads.delete(toolCallId);
      const baseline = writes.get(toolCallId);
      writes.delete(toolCallId);

      if (error !== undefined) {
        const text = sanitize(error instanceof Error ? error.message : String(error));
        if (isToolDenial(text, toolName)) {
          emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError: true, payload: { denied: true } });
          return;
        }
        const payload: ToolEventPayload = { text };
        if (toolName === "read") projectReadResult(payload, readPath, undefined, true, session, sanitize);
        emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError: true, payload });
        return;
      }

      const sdkResult = object(result);
      const isError = sdkResult?.isError === true;
      const payload = projectToolOutput(result, toolName, sanitize);
      if (isError && isToolDenial(payload.text, toolName)) {
        emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError: true, payload: { denied: true } });
        return;
      }
      if (toolName === "read") {
        projectReadResult(payload, readPath, sdkResult, isError, session, sanitize);
        emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError, payload });
        return;
      }
      const details = sdkResult?.details;
      if (!isError && toolName === "write") projectWriteSnapshot(payload, details, baseline, sanitize);
      const specializedError = projectSpecialized(payload, toolName, details, isError, sanitize);
      emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError: isError || specializedError, payload });
    },

    bindPreludes(targetSession) {
      for (const prelude of targetSession.getEvalPreludes()) {
        // computer 已有专用 ComputerTrace 记录；无宿主 invoke 的 prelude 走普通工具路径。
        if (!prelude.invoke || prelude.name === "computer" || wrappedPreludes.has(prelude)) continue;
        wrappedPreludes.add(prelude);
        const invoke = prelude.invoke.bind(prelude);
        prelude.invoke = async (parameters, context) => {
          const outer = currentInvocation();
          const parentToolCallId = context.parentToolCallId
            ?? (outer?.tool.name === "eval" && !outer.subagent ? outer.id : undefined);
          if (!parentToolCallId) return invoke(parameters, context);
          const toolCallId = context.toolCallId || `${parentToolCallId}:prelude:${prelude.name}:${++preludeSeq}`;
          const toolName = prelude.name;
          const described = prelude.describeCall?.(parameters, context.cellTimeoutMs)?.call;
          const intent = described ? sanitize(described) : undefined;
          const payload = redactArgs(parameters, sanitize);
          emit({ type: "tool_start", toolCallId, parentToolCallId, toolName, ...(intent && { intent }), payload });
          try {
            const output = await invoke(parameters, context);
            const resultPayload = projectToolOutput(output, toolName, sanitize);
            if (!resultPayload.text) {
              const status = prelude.status?.(parameters, output);
              if (status) resultPayload.text = sanitize(status);
            }
            const sdkResult = object(output);
            const isError = sdkResult?.isError === true;
            if (isError && isToolDenial(resultPayload.text, toolName)) {
              emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError: true, payload: { denied: true } });
            } else {
              emit({ type: "tool_end", toolCallId, parentToolCallId, toolName, isError, payload: resultPayload });
            }
            return output;
          } catch (err) {
            const text = sanitize(err instanceof Error ? err.message : String(err));
            const denied = isToolDenial(text, toolName);
            emit({
              type: "tool_end", toolCallId, parentToolCallId, toolName, isError: true,
              payload: denied ? { denied: true } : { text },
            });
            throw err;
          }
        };
      }
    },

    clear() {
      writes.clear();
      reads.clear();
    },
  };
}
