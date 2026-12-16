/** 桌面偏好只控制根会话的原生 Eval 扩展；原生负责窗口、权限、接管及 Escape。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { EvalPreludeDefinition } from "@oh-my-pi/pi-coding-agent/eval/preludes";
import { computerApproval } from "@oh-my-pi/pi-coding-agent/tools/computer";
import { revokeComputerControlForOwner } from "@oh-my-pi/pi-coding-agent/tools/computer/owner-state";
import { cfgComputerEnabled, cfgComputerTakeover } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { ToolAbortError } from "@oh-my-pi/pi-coding-agent/tools/tool-errors";
import type { ComputerPreferences } from "@omp-bot/protocol";
import { bindComputerApprovals, computerInvocationContext } from "./computer-approval.ts";
import { ComputerTrace } from "./computer-trace.ts";

const fallback: ComputerPreferences = { enabled: false, takeover: "fallback" };
const archiveOnly = ["archive"] as const;
const computerOnly = ["computer"] as const;
const both = ["archive", "computer"] as const;

/** 维护设置代际，撤权时取消尚未结束的调用和审批，不打断其它 Eval 工作。 */
export class ComputerPolicy {
  #value: ComputerPreferences;
  #session?: AgentSession;
  #trace?: ComputerTrace;
  #gate = new AbortController();
  #revocation?: Promise<void>;
  #bound = new WeakSet<EvalPreludeDefinition>();
  readonly #brokers = new WeakSet<object>();

  constructor(private readonly settings: AgentSession["settings"], public readonly supported: boolean,
    preference: ComputerPreferences | undefined) {
    this.#value = supported && preference ? preference : fallback;
    this.#applySettings();
  }

  /** SDK 以实时 getter 读取受限名单；关闭时连原生 mention 都不能自行开启。 */
  public preludes(archive: boolean): readonly string[] | undefined {
    return this.#value.enabled ? (archive ? both : computerOnly) : (archive ? archiveOnly : undefined);
  }

  /** 与根会话一起创建的原生回调记录，不共享到子会话。 */
  public get trace(): ComputerTrace | undefined { return this.#trace; }

  /** SDK 可随模型或工具目录变化构造执行器；仅装饰当前真实会话的原生实例。 */
  public bind(session: AgentSession): void {
    if (!this.supported) return;
    if (this.#session !== session) {
      this.#session = session;
      this.#trace = new ComputerTrace(session);
    }
    const trace = this.#trace!;
    const broker = session.extensionRunner?.approvalBroker;
    if (broker && !this.#brokers.has(broker)) {
      bindComputerApprovals(broker, trace, () => this.#gate.signal);
      this.#brokers.add(broker);
    }
    const definition = session.getEvalPreludes().find(prelude => prelude.name === "computer");
    if (!definition || this.#bound.has(definition)) return;
    const invoke = definition.invoke;
    if (!this.#value.enabled || !invoke || definition.approval !== computerApproval) {
      throw new Error("会话工具准入失败：computer（不是允许的原生 Eval 扩展）");
    }
    definition.invoke = (parameters, ctx) => {
      const gate = this.#gate.signal;
      const signal = ctx.signal ? AbortSignal.any([ctx.signal, gate]) : gate;
      return trace.invoke(parameters, { ...ctx, signal }, async () => {
        if (this.#session !== session || !this.#value.enabled) throw new ToolAbortError("电脑操作已关闭");
        if (this.#revocation) await this.#revocation;
        signal.throwIfAborted();
        return invoke.call(definition, parameters, computerInvocationContext(ctx, trace, signal));
      });
    };
    this.#bound.add(definition);
  }

  /** 同步撤掉原生调用面，随后等原生释放控制并刷新下次提供给模型的声明。 */
  public async set(value: ComputerPreferences): Promise<void> {
    if (!this.supported || (value.enabled === this.#value.enabled && value.takeover === this.#value.takeover)) return;
    const previous = this.#value;
    this.#value = value;
    this.#applySettings();
    const session = this.#session;
    const old = this.#gate;
    const gate = this.#gate = new AbortController();
    old.abort(new ToolAbortError("电脑操作设置已变更"));
    if (!session) return;
    if (previous.enabled) {
      const pending = revokeComputerControlForOwner(session.getEvalKernelOwnerId());
      this.#revocation = pending;
      void pending.then(() => { if (this.#revocation === pending) this.#revocation = undefined; });
    }
    this.bind(session);
    // 只有启停或正在开放时切换接管才会改变原生声明。
    if (previous.enabled || value.enabled) {
      await Promise.all([this.#revocation, session.refreshBaseSystemPrompt(() => !gate.signal.aborted)]);
    }
  }

  /** 宿主关闭立即使迟到的答复和调用失效，SDK 随会话关闭工作进程。 */
  public dispose(): void {
    this.#value = fallback;
    cfgComputerEnabled.override(this.settings, false);
    this.#gate.abort(new ToolAbortError("电脑操作会话已关闭"));
    this.#session = undefined;
    this.#trace = undefined;
  }

  #applySettings(): void {
    cfgComputerEnabled.override(this.settings, this.#value.enabled);
    cfgComputerTakeover.override(this.settings, this.#value.takeover);
  }
}
