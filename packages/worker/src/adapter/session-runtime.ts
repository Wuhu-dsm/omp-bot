/** 只观察 SDK 管理的作业与守护进程租约。工具返回、轮次结束和资源可回收分别判定。 */
import type { AgentSession, AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { JobHistory } from "./job-history.ts";
import { heldShellProcesses } from "@oh-my-pi/pi-coding-agent/exec/bash-executor";
import { killLeftoverProcesses, listLeftoverProcesses } from "@oh-my-pi/pi-coding-agent/exec/session-processes";
import { shellJobController } from "@oh-my-pi/pi-coding-agent/exec/shell-job-controller";
import { SessionServiceLeases, listRegisteredServicePids } from "@oh-my-pi/pi-coding-agent/launch/services";
import type { DaemonClient, UnitSnapshot } from "@oh-my-pi/pi-coding-agent/daemon/protocol";
import type { EventBody, RuntimeSleepIfIdleResult, ServiceStopResult, SessionServicesSummary } from "@omp-bot/protocol";
import { terminateNativeJobTree, usesNativeJobs } from "./native-jobs.ts";
import { scopePassiveJobDelivery } from "./passive-job-delivery.ts";
import { evaluateSleepIfIdle, readJobsSummary } from "./session-diagnostics.ts";

// 上游发布包的 dist/types 不随本仓源码补丁生成；补充私有租约原语，不向协议暴露 SDK 对象。
declare module "@oh-my-pi/pi-coding-agent/launch/services" {
  /** 由真实 AgentSession 身份索引，连接换代由 SDK 自行续租。 */
  class SessionServiceLeases {
    constructor(session: AgentSession, changed: () => void);
    /** 只取得当前真实会话的租约观测器，不创建或连接守护进程。 */
    static forSession(session: AgentSession): SessionServiceLeases | undefined;
    /** 授权指定代次和总租约数，以原生租约执行原子复核。 */
    stopCapability(unit: UnitSnapshot, daemon: DaemonClient["welcome"]["daemon"]):
      ((signal: AbortSignal) => Promise<ServiceStopResult>) | undefined;
    /** 冻结新启动，已有租约保持不变。 */
    frozen: boolean;
    /** 不连接守护进程的只读摘要。 */
    snapshot(): SessionServicesSummary;
    /** 对当前实例复核；无法确认时快照为未知。 */
    refresh(): Promise<void>;
    /** 等待在途启动结束，只归还本会话获得的租约。 */
    releaseSessionServiceLeases(): Promise<void>;
  }
}

/** 每个会话实例一个观测器；切换文件前先释放上一实例的全部资源。 */
export class SessionRuntime {
  private readonly leases: SessionServiceLeases;
  private readonly detach: (() => void)[] = [];
  /** 自首条消息到晚到终态共用同一个写者。 */
  public readonly history: JobHistory;
  private serviceCheck?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private closed = false;
  private ranShell = false;
  private launchedService = false;

  constructor(private readonly session: AgentSession, emit: (event: EventBody) => void) {
    const runtime = this;
    this.history = new JobHistory(session);
    session.setClientBridge({
      capabilities: {},
      // 暂停时仍可恢复本轮；停止和结算后禁止迟到的通知私自开启新请求。
      get deferAgentInitiatedTurns() { return runtime.stopped || runtime.closed || !session.isRunActive; },
    });
    let previous = readJobsSummary(session);
    const changed = () => {
      if (this.closed) return;
      const jobs = readJobsSummary(session);
      if (previous.running === jobs.running && previous.pendingDelivery === jobs.pendingDelivery && previous.known === jobs.known) return;
      previous = jobs;
      emit({ type: "jobs_changed", jobs });
    };
    const manager = session.asyncJobManager;
    if (manager) {
      this.detach.push(
        manager.onJobsChanged(changed),
        manager.onDeliverySettled(changed),
        scopePassiveJobDelivery(session.yieldQueue, manager, this.history),
      );
      // SDK 投影不保留 parentJob。只在登记时记住轮次，迟到的嵌套派生仍继承原父作业。
      const register = manager.register;
      manager.register = (type, label, run, options) => {
        const parent = options?.parentJob && manager.getJob(options.parentJob.id);
        const id = register.call(manager, type, label, run, options);
        const job = manager.getJob(id);
        if (job && (!options?.parentJob || parent?.generation === options.parentJob.generation)) {
          this.history.register(job, parent);
        }
        return id;
      };
      this.detach.push(() => { manager.register = register; });
      const controller = shellJobController(manager);
      const publish = controller.publish;
      controller.publish = (shell, jobs, launch, admission) => {
        const published = publish.call(controller, shell, jobs, launch, admission);
        // Eval 的 sh 回执不含结构化派生记录；只绑定 SDK 实际发布的登记对象。
        for (const { id } of published) {
          const job = manager.getJob(id);
          if (job) this.history.associate(job, launch.toolCallId);
        }
        return published;
      };
      this.detach.push(() => { controller.publish = publish; });
    }
    let services: SessionServicesSummary;
    this.leases = new SessionServiceLeases(session, () => {
      if (this.closed) return;
      this.launchedService = true;
      const next = this.leases.snapshot();
      // 状态不明时宿主不再发条件休眠。仅复核未能确认的租约，避免把断线永久缓存为忙。
      if (!next.known && !this.serviceCheck) {
        this.serviceCheck = setTimeout(() => {
          this.serviceCheck = undefined;
          if (!this.closed && !this.services.known) void this.leases.refresh();
        }, 3000);
        this.serviceCheck.unref?.();
      }
      if (services.known === next.known && services.starting === next.starting && services.heldLeases === next.heldLeases) return;
      services = next;
      emit({ type: "services_changed", services });
    });
    services = this.leases.snapshot();
  }

  /** 仅在接纳新的主消息时换代，插话和恢复沿用原轮次。 */
  public begin(record: boolean): void {
    this.history.begin(record);
    this.stopped = false;
  }

  /** 即使本次命令没有登记后台作业，仍可能留下 nohup 进程。 */
  public observe(event: AgentSessionEvent): void {
    if (event.type === "tool_execution_start" && (event.toolName === "bash" || event.toolName === "eval")) this.ranShell = true;
    if (event.type !== "tool_execution_end" || (event.toolName !== "bash" && event.toolName !== "eval")) return;
    const details = event.result?.details;
    const associate = (id: string) => {
      const job = this.session.asyncJobManager?.getJob(id);
      if (job) this.history.associate(job, event.toolCallId);
    };
    if (details?.async?.jobId) associate(details.async.jobId);
    for (const job of details?.backgroundJobs ?? []) associate(job.id);
  }

  /** 当前进程需保活的服务，不包括其他连接持有的实例。 */
  public get services(): SessionServicesSummary { return this.leases.snapshot(); }

  /** 只停止本轮已登记的后台工作，前台调用由 AgentSession.abort 自行终止。 */
  public stopTurn(): void {
    this.stopped = true;
    for (const job of this.session.asyncJobManager?.getRunningJobs() ?? []) {
      if (this.history.owns(job)) this.session.cancelAsyncJob(job.id);
    }
  }

  /** 先封住新服务请求；普通作业冻结成功后，再次核对交付及服务状态。 */
  public async sleep(): Promise<RuntimeSleepIfIdleResult> {
    const manager = this.session.asyncJobManager;
    this.leases.frozen = true;
    let frozen = false;
    let sleeping = false;
    try {
      await this.leases.refresh();
      const decision = evaluateSleepIfIdle(this.session, false, this.services);
      if (decision.outcome === "busy") return decision;
      try {
        manager!.freezeProjectJobs();
        frozen = true;
      } catch (error) {
        if (!(error instanceof Error) || !/Cannot freeze project|still owns retained artifacts/.test(error.message)) throw error;
        return { outcome: "busy", reasons: ["artifact_cleanup"] };
      }
      if (this.history.writing) return { outcome: "busy", reasons: ["artifact_cleanup"] };
      const final = evaluateSleepIfIdle(this.session, false, this.services);
      sleeping = final.outcome === "sleeping";
      return final;
    } finally {
      if (!sleeping) {
        if (frozen) manager!.thawProjectJobs();
        this.leases.frozen = false;
      }
    }
  }

  /** 先终止本会话派生，再按服务排除集清理遗漏，最后归还租约，绝不按名称停服。 */
  public async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.serviceCheck);
    this.leases.frozen = true;
    for (const unsubscribe of this.detach) unsubscribe();
    const { session } = this;
    const manager = session.asyncJobManager;
    try {
      if (usesNativeJobs(session)) await terminateNativeJobTree(session);
      else if (manager) await shellJobController(manager).terminate({ ownerId: session.getAgentId() });
      if (this.ranShell) {
        const id = session.sessionId;
        const held = heldShellProcesses(id);
        const excluded = this.launchedService ? await listRegisteredServicePids(AbortSignal.timeout(2000)) : [];
        killLeftoverProcesses(listLeftoverProcesses(id, held, excluded, () => []));
      }
    } finally {
      await Promise.all([this.leases.releaseSessionServiceLeases(), this.history.close()]);
    }
  }
}
