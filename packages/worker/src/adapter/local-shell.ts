/** 手动本地 Bash：只把原始命令交给当前 SDK 会话，桌面只收到脱敏的展示事实。 */
import { randomUUID } from "node:crypto";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { BashResult } from "@oh-my-pi/pi-coding-agent/exec/bash-executor";
import { DESKTOP_LOCAL_SHELL, type EventBody, type LocalShellFact, type SessionPromptParams } from "@omp-bot/protocol";
import { redactContextText } from "./context-privacy.ts";

const maxOutput = 64 * 1024;

interface RunningShell {
  /** 中止 SDK 本机命令，不中止模型或其他作业。 */
  abort: () => void;
  /** SDK 完成后等待落盘和最后一帧。 */
  done: Promise<void>;
  /** 只在 SDK 仍在执行时允许发出中止。 */
  cancellable: boolean;
  /** 同一运行只发送一次中止。 */
  stopRequested: boolean;
}

/** 明确匹配前缀，保留命令其余字节；不会推断普通文本、改发或队列命令。 */
function manualCommand(params: SessionPromptParams) {
  const { localBash: mode, message } = params;
  if (params.attachments?.length || params.streamingBehavior !== undefined || params.editTarget !== undefined) {
    throw new Error("本地命令不支持附件、插话、排队或改发");
  }
  const prefix = mode === "context" ? "!" : "!!";
  if ((mode !== "context" && mode !== "private") || !message.startsWith(prefix) || message[prefix.length] === "!") {
    throw new Error("本地命令前缀与发送方式不匹配");
  }
  const command = message.slice(prefix.length);
  if (!command.trim()) throw new Error("本地命令不能为空");
  return { mode, command };
}

/** 只拥有当前会话的一次用户显式执行，原生 bashExecution 决定下轮上下文。 */
export class LocalShell {
  /** 从执行受理起独占，直到终态保存。 */
  private running?: RunningShell;

  /** 用于阻止普通请求、改发、模型切换与休眠越过本机运行。 */
  public get active(): boolean { return this.running !== undefined; }

  /** 执行成功交付返回 true；即使命令非零退出，也属于一次真实运行。 */
  public async run(session: AgentSession, params: SessionPromptParams, emit: (event: EventBody) => void): Promise<boolean> {
    const { mode, command } = manualCommand(params);
    if (this.active || session.isStreaming || session.isBashRunning || session.isCompacting || session.hasPendingBashMessages) {
      throw new Error("会话正在运行，不能执行本地命令");
    }
    const manager = session.sessionManager;
    const clean = (text: string) => redactContextText(text, session);
    const base = { id: randomUUID(), mode, cwd: clean(manager.getCwd()), command: clean(command).slice(0, maxOutput),
      started: params.startedAt ?? Date.now() };
    const done = Promise.withResolvers<void>();
    const run: RunningShell = { done: done.promise, abort: () => session.abortBash(), cancellable: true, stopRequested: false };
    this.running = run;
    const publish = (fact: LocalShellFact) => emit({ type: "local_shell", localShell: fact });
    let captured = "", visible = "", complete = 0, clipped = false;
    const chunk = (text: string) => {
      if (!run.cancellable || clipped) return;
      const available = maxOutput - captured.length;
      clipped = text.length > available;
      captured += clipped ? text.slice(0, available) : text;
      // SDK 已限制分块频率；只发布完整行，避免同一凭证拆成多帧而漏过脱敏。
      const end = captured.lastIndexOf("\n") + 1;
      if (end <= complete) return;
      complete = end;
      const output = clean(captured.slice(0, complete)).slice(0, maxOutput);
      if (output === visible) return;
      visible = output;
      publish({ ...base, status: "running", output, truncated: clipped ? true : undefined });
    };
    try {
      publish({ ...base, status: "running", output: "" });
      let result: BashResult | undefined;
      try {
        result = await session.executeBash(command, chunk, { excludeFromContext: mode === "private" });
      } catch {
        // 不将底层异常原文或命令参数拼进桌面错误；已产生的安全输出仍可查看。
        visible += `${visible.endsWith("\n") || !visible ? "" : "\n"}无法执行本地 Bash`;
      } finally {
        run.cancellable = false;
      }
      const output = result ? clean(result.output) : visible;
      const status = result?.timedOut ? "failed" : result?.cancelled ? "stopped" : result?.exitCode === 0 ? "succeeded" : "failed";
      const fact: LocalShellFact = {
        ...base, status, output: output.slice(0, maxOutput), ended: Date.now(),
        ...(result?.exitCode !== undefined && { exitCode: result.exitCode }),
        ...((output.length > maxOutput || result?.truncated || result?.outputIncomplete) && { truncated: true }),
      };
      try {
        manager.appendCustomEntry(DESKTOP_LOCAL_SHELL, fact);
        // SDK 默认等首个助手消息才建日志；只有本机运行也必须能够独立冷读。
        await manager.ensureOnDisk();
        await manager.flush();
      } catch {
        publish({ ...fact, status: "failed" });
        throw new Error("无法保存本地 Bash 记录");
      }
      publish(fact);
      return status !== "stopped";
    } finally {
      this.running = undefined;
      done.resolve();
    }
  }

  /** 单独停止原生 Bash；即便命令刚退出，也等待同一次运行结算。 */
  public async stop(): Promise<boolean> {
    const run = this.running;
    if (!run) return false;
    if (run.cancellable && !run.stopRequested) {
      run.stopRequested = true;
      run.abort();
    }
    await run.done;
    return true;
  }
}
