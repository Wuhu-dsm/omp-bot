/** 绑定真实 prelude 调用和父 Eval；只向桌面投递有限枚举和已核对的图片引用。 */
import { createHash } from "node:crypto";
import type { AgentToolResult } from "@oh-my-pi/pi-agent-core";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { EvalPreludeContext } from "@oh-my-pi/pi-coding-agent/eval/preludes";
import { isReadOnlyComputerCall } from "@oh-my-pi/pi-coding-agent/tools/computer/call";
import { ToolAbortError } from "@oh-my-pi/pi-coding-agent/tools/tool-errors";
import type { ComputerActivity, EventBody, ToolEventPayload, ToolImageRef } from "@omp-bot/protocol";
import { imageRefs } from "./image-refs.ts";

interface Step {
  /** 这一条已核验、可展示的活动。 */ activity: ComputerActivity;
  /** 仅保存在 Worker，作为 SDK 返回内容和 Eval 终态的匹配证据。 */ references?: Set<string>;
  /** 原生调用仍未回报时，也能观察它是否已经收到正式中止。 */ signal?: AbortSignal;
}

interface EvalTrace {
  /** 宿主 prelude 调用标识到对应活动；不通过模型源码猜测调用。 */ steps: Map<string, Step>;
  /** 同次 Eval 内有受保护画面时不允许经混合输出绕过。 */ protected: boolean;
  /** 连续递增的活动序号，仅在同次调用内使用。 */ next: number;
}

const rowLimit = 24;
function object(input: unknown) {
  return input && typeof input === "object" ? input as Record<string, unknown> : undefined;
}

function describe(parameters: unknown): [ComputerActivity["action"], string?] {
  const args = object(parameters);
  switch (args?.action) {
    case "act": return [args.dry_run === true ? "dry-run" : "act"];
    case "expect": case "run": case "close": case "capabilities": return [args.action];
    case "call": {
      const chain = args.chain;
      if (!Array.isArray(chain)) return ["request"];
      try {
        const readOnly = isReadOnlyComputerCall(chain);
        const method = chain[chain.length - 1].method as string;
        if (method === "screenshot" || method === "zoom" || method === "captureScoped" || method === "frames" || method === "viewerScreenshot") {
          return ["screenshot", method];
        }
        if (method === "control.acquire" || method === "control.state" || method === "control.release") {
          return ["control", method];
        }
        if (method === "presentCanvas" || method === "dismissCanvas" || method === "canvas" || method === "canvases" || method === "renderCanvas") {
          return ["canvas", method];
        }
        if (method === "systemAudio.record" || method === "systemAudio.stop" || method === "systemAudio.backend") {
          return ["audio", method];
        }
        return [readOnly ? "inspect" : "input", method];
      } catch { return ["request"]; }
    }
    default: return ["request"];
  }
}

function references(content: AgentToolResult<unknown>["content"]) {
  let refs: Set<string> | undefined;
  for (const block of content) {
    if (block.type !== "image") continue;
    const ref = /^blob:sha256:[0-9a-f]{64}$/.test(block.data) ? block.data
      : `blob:sha256:${createHash("sha256").update(block.data, "base64").digest("hex")}`;
    (refs ??= new Set()).add(ref);
  }
  return refs;
}

/** 收集 SDK 调用、确认和结果。只有已投递的父 Eval 能发布电脑活动。 */
export class ComputerTrace {
  private readonly calls = new Map<string, EvalTrace>();
  private emit?: (event: EventBody) => void;

  constructor(private readonly session?: AgentSession) {}

  /** 观察记录与对话共用根轮转发路径；返回释放函数。 */
  bind(emit: (event: EventBody) => void): () => void {
    this.emit = emit;
    return () => { this.emit = undefined; this.calls.clear(); };
  }

  /** SDK 派发 Eval 后才允许发布该身份的原生活动。 */
  start(id: string): void {
    if (!this.calls.has(id)) this.calls.set(id, { steps: new Map(), protected: false, next: 0 });
  }

  /** 轮结束后不允许迟到的后台结果改写下一轮。 */
  clear(): void { this.calls.clear(); }

  private step(trace: EvalTrace, key: string): Step {
    const step = trace.steps.get(key);
    if (step) return step;
    const next: Step = { activity: { id: ++trace.next, action: "request", status: "running", started: Date.now() } };
    trace.steps.set(key, next);
    return next;
  }

  private snapshot(trace: EvalTrace): ComputerActivity[] {
    return Array.from(trace.steps.values()).slice(-rowLimit).map(step => step.activity);
  }

  private publish(callId: string, trace: EvalTrace): void {
    if (this.calls.get(callId) === trace) this.emit?.({ type: "tool_update", toolName: "eval", toolCallId: callId,
      payload: { computer: this.snapshot(trace) } satisfies ToolEventPayload });
  }

  /** 确认仅观察原生界面真实请求及答复，不自行同意或判断接管。 */
  confirm(callId: string, invocationId: string | undefined, phase: "awaiting" | "approved" | "denied" | "stopped",
    confirmation: NonNullable<ComputerActivity["confirmation"]>): void {
    const trace = this.calls.get(callId);
    if (!trace) return;
    const step = this.step(trace, invocationId ?? confirmation);
    const ended = phase === "denied" || phase === "stopped" ? Date.now() : undefined;
    step.activity = { ...step.activity, status: phase, confirmation, ended };
    this.publish(callId, trace);
  }

  /** 观察原生 prelude 的执行结果、结构化中止和可显示截图；不得改变返回或异常。 */
  async invoke<Result extends AgentToolResult<unknown>>(parameters: unknown, context: EvalPreludeContext,
    run: () => Promise<Result>): Promise<Result> {
    const call = context.parentToolCallId;
    const trace = call ? this.calls.get(call) : undefined;
    if (!call || !trace) return run();
    const step = this.step(trace, context.toolCallId);
    const [action, method] = describe(parameters);
    step.signal = context.signal;
    step.activity = { ...step.activity, action, status: "running", ended: undefined };
    this.publish(call, trace);
    let status: ComputerActivity["status"] = "failed";
    try {
      const result = await run();
      const details = object(result.details);
      const error = object(details?.error);
      status = context.signal?.aborted || error?.isAbort === true ? "stopped"
        : error || result.isError === true ? "failed"
        : action === "capabilities" && !details ? "unavailable" : "complete";
      if (action === "capabilities" && typeof details?.capture === "boolean" && typeof details.input === "boolean" && typeof details.ax === "boolean") {
        step.activity = { ...step.activity, capabilities: { capture: details.capture, input: details.input, accessibility: details.ax } };
      }
      if (status === "complete" && action === "expect" && typeof details?.value === "boolean") {
        step.activity = { ...step.activity, conditionMet: details.value };
      }
      if (status === "complete" && action === "control") {
        const value = object(details?.value);
        if (typeof value?.active === "boolean") step.activity = { ...step.activity, control: value.active ? "active" : "inactive" };
        if (method === "control.release") step.activity = { ...step.activity, control: "inactive" };
        if (method === "control.acquire" && value?.active === false) {
          if (value.reason === "denied") status = "denied";
          else if (value.reason === "no-ui") status = "unavailable";
          else if (value.reason === "unanswered") status = "stopped";
        }
      }
      const screenshots: unknown[] | undefined = Array.isArray(details?.screenshots) ? details.screenshots : undefined;
      if (screenshots?.length || action === "screenshot" && status === "complete") {
        // 原生清单包括未展示的 silent 项；整个 Eval 的图不能绕过受保护帧。
        if (screenshots?.some(item => object(item)?.screenLocked === true)) {
          trace.protected = true;
          step.activity = { ...step.activity, capture: "protected" };
        } else if (result.content.some(block => block.type === "image")) {
          if (action === "screenshot" || method === "observe") step.references = references(result.content);
          else step.activity = { ...step.activity, capture: "unattributed" };
        } else if (status === "complete") step.activity = { ...step.activity, capture: "not-returned" };
      }
      return result;
    } catch (error) {
      if (context.signal?.aborted || error instanceof ToolAbortError) status = "stopped";
      throw error;
    } finally {
      if (step.activity.status === "denied" || step.activity.status === "stopped") status = step.activity.status;
      step.activity = { ...step.activity, status, ended: step.activity.ended ?? Date.now() };
      this.publish(call, trace);
    }
  }

  /** 只对成功 Eval 的真实图片原始块发放引用；关联图片必须来自同次原生调用。 */
  finish(id: string, content: unknown, failed: boolean, payload: ToolEventPayload): void {
    const trace = this.calls.get(id);
    this.calls.delete(id);
    const images = failed || trace?.protected ? undefined : imageRefs(content, this.session);
    if (images?.length) payload.evalImages = images;
    if (!trace?.steps.size) return;
    const eligible = images?.length ? images : undefined;
    payload.computer = Array.from(trace.steps.values()).slice(-rowLimit).map(step => {
      const { activity, references, signal } = step;
      if (activity.status === "running" || activity.status === "awaiting" || activity.status === "approved") {
        return signal?.aborted ? { ...activity, status: "stopped", ended: Date.now() } : { ...activity, status: "incomplete" };
      }
      if (!references) return activity;
      const matched: ToolImageRef[] | undefined = eligible?.filter(image => references.has(image.ref));
      return matched?.length ? { ...activity, images: matched } : { ...activity, capture: "not-returned" };
    });
  }
}
