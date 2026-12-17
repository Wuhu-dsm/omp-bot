/** 根会话与后代共享派发授权，实际子工具和交互仍按各自的会话隔离。 */
import { relative } from "node:path";
import { AgentRegistry, MAIN_AGENT_ID, type AgentSession, type ExtensionUIContext, type ToolSession } from "@oh-my-pi/pi-coding-agent";
import { subagentHosts, type SubagentHostPolicy } from "@oh-my-pi/pi-coding-agent/task/host-policy";
import { refreshAgentDiscovery } from "@oh-my-pi/pi-coding-agent/task";
import { StructuredSubagentError, type StructuredSubagentRequest } from "@oh-my-pi/pi-coding-agent/task/structured-subagent";
import type { SingleResult } from "@oh-my-pi/pi-coding-agent/task/task-details";
import { cfgTaskMaxRecursionDepth } from "@oh-my-pi/pi-coding-agent/task/settings";
import { canSpawnAtDepth } from "@oh-my-pi/pi-coding-agent/task/types";
import { type BuiltinToolName } from "@oh-my-pi/pi-coding-agent/tools/builtin-names";
import { cfgLaunchEnabled, cfgToolsApprovalMode } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { EventBus, emitSubagentFrame } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { ApprovalScope } from "./approval-scope.ts";
import { bindProcPolicy, unbindProcPolicy } from "./proc-policy.ts";
import { redactSdkText } from "./session-events.ts";
import { narrowSubagentRole } from "./subagent-role.ts";
import { subagentOrigin } from "./subagent-runs.ts";
import { validateToolCatalog } from "./tool-policy.ts";
import { bindRunnerUi, createSubagentUiContext } from "./ui-bridge.ts";

/** 从 SDK 创建前到实际派发，限定一棵桌面会话树。 */
export class DesktopSubagentPolicy implements SubagentHostPolicy {
  /** 原生根事件总线，同时作为宿主准入作用域。 */
  public readonly bus = new EventBus();
  readonly #lifetime = new AbortController();
  readonly #members = new WeakMap<object, AgentSession>();
  #root?: AgentSession;
  #ui?: ExtensionUIContext;

  constructor(private readonly cwd: string, private readonly admitted: readonly BuiltinToolName[]) {
    subagentHosts.set(this.bus, this);
  }

  /** 新一轮公布重新发现的原生角色及已启停的派发工具，不切换根模型。 */
  public async refresh(session: AgentSession): Promise<void> {
    await session.settings.reloadFromDisk();
    await session.reconcileBuiltinTools();
    if (session.getEnabledToolNames().includes("task")) {
      await refreshAgentDiscovery(this.cwd, session.effectiveExtensionRoots, session.settings.getAgentDir());
    }
  }

  /** 仅在根的实际目录和审批桥接已通过核验后接受派发。 */
  public bindRoot(session: AgentSession, ui: ExtensionUIContext): void {
    this.#root = session;
    this.#members.set(session, session);
    this.#ui = ui;
  }

  /** 在原生模型解析前收窄角色工具和后代范围，禁用越界工作树与模型自造工具。 */
  public prepare(...[request, agent]: Parameters<SubagentHostPolicy["prepare"]>) {
    const { session } = request;
    const handle = session.getAgentSession?.();
    const parent = handle && this.#members.get(handle);
    const active = parent?.getEnabledToolNames();
    if (this.#lifetime.signal.aborted || !parent || parent.isDisposed ||
        relative(this.cwd, session.cwd) || !active?.includes("task") ||
        (request.invocationKind === "eval" && !active.includes("eval"))) {
      throw new Error("当前父会话没有派发此子任务的权限");
    }
    if (request.isolation?.requested || request.customTools?.length) {
      throw new Error("桌面委派不允许隔离工作树或由 Eval 创建的工具");
    }
    const childDepth = (session.taskDepth ?? 0) + 1;
    const maySpawn = canSpawnAtDepth(cfgTaskMaxRecursionDepth.get(session.settings), childDepth);
    return {
      ...agent, ...narrowSubagentRole(agent, active, this.admitted, session.getSessionSpawns() ?? "", maySpawn),
    };
  }

  /** 将受限构造固定到本项目，禁止任何外部工具或 UI 自动确认。 */
  public configure(...[options, settings]: Parameters<SubagentHostPolicy["configure"]>): void {
    const root = this.#root;
    const parentId = options.parentAgentId;
    const parentHandle = parentId && AgentRegistry.global().get(parentId)?.session;
    const parent = root && parentId === root.getAgentId() ? root : parentHandle && this.#members.get(parentHandle);
    if (this.#lifetime.signal.aborted || !root || !this.#ui || !parent || parent.isDisposed ||
        parent.instanceKey !== options.parentSessionKey) throw new Error("父会话已失效，无法派发子任务");
    // 原生无 UI 的子会话默认改成 yolo；桌面有真实交互，保持实际父级的档位。
    cfgToolsApprovalMode.override(settings, cfgToolsApprovalMode.get(parent.settings));
    // 项目服务租约由根会话持有；子任务只可使用和取消有自身归属的普通作业。
    cfgLaunchEnabled.override(settings, false);
    Object.assign(options, {
      cwd: this.cwd, agentDir: root.settings.getAgentDir(), additionalDirectories: [],
      restrictToolNames: true, enableMCP: false, enableIrc: false, lspReadOnly: true, disableExtensionDiscovery: true,
      mcpTools: undefined, customTools: undefined, preloadedPreparedExtensions: [],
      allowedEvalPreludes: [], hasUI: true, autoApprove: false, waitShellJobs: true,
      cacheWarming: "off", disableServerSideFallback: true,
    });
  }

  /** 在真实子会话第一条请求前绑定执行器、实例身份和撤销信号。 */
  public async bind(...[created, options, id, signal]: Parameters<SubagentHostPolicy["bind"]>): Promise<void> {
    const { session } = created;
    const root = this.#root;
    const rootUi = this.#ui;
    const registry = AgentRegistry.global();
    const ref = registry.get(id);
    const parentId = ref?.parentId;
    if (signal.aborted || this.#lifetime.signal.aborted || !root || !rootUi || !parentId || ref?.session !== session) {
      throw new Error("子会话执行实例已经失效");
    }
    const allowed: (BuiltinToolName | "yield")[] = this.admitted.filter(name => options.toolNames?.includes(name));
    if (options.requireYieldTool) allowed.push("yield"); // 仅 SDK 结构化结果回传，不是外部执行权限。
    const tools = validateToolCatalog(session, allowed, undefined, false, false);
    const lifetime = AbortSignal.any([signal, this.#lifetime.signal]);
    const ui = createSubagentUiContext(rootUi, () => {
      if (registry.get(id) !== ref || ref.session !== session || ref.status === "aborted" || ref.parentId !== parentId) return;
      // 已移交的运行仍可回看，但不能把交互请求重新路由给旧所有者。
      if (root.asyncJobManager?.getRunningJobs().some(job => job.type === "task" && job.agentId === id && job.ownerId !== parentId)) return;
      return subagentOrigin(root, id);
    }, lifetime, text => redactSdkText(text, session));
    const scope = new ApprovalScope();
    this.#members.set(session, session);
    bindProcPolicy(session);
    scope.bind(session, ui, tools, true);
    session.addDisposer(() => {
      scope.dispose();
      this.#members.delete(session);
      unbindProcPolicy(session);
    });
    created.setToolUIContext(ui, true);
    bindRunnerUi(session, ui);
  }

  /** 包装受管结构化子代理执行，由桌面适配器统一签发批次关联与终态结果帧。 */
  public async run<T extends { result: SingleResult }>(
    request: StructuredSubagentRequest & { /** WorkPool 独立批次标识。 */ batchKey?: string },
    execute: (observation: { /** 派发终态关联标识。 */ outcomeId: string; /** 批次标识。 */ batchKey?: string }, reserved: (id: string, agent: string) => void) => Promise<T>,
  ): Promise<T> {
    const { session, parentToolCallId, index } = request;
    const observation = {
      outcomeId: crypto.randomUUID(),
      batchKey: request.batchKey ?? (request.invocationKind === "eval" ? crypto.randomUUID() : undefined),
    };
    let id = request.identity?.id;
    let agent = request.agent;
    const report = (result: SingleResult | undefined, error?: unknown): void => {
      this.outcome(session, observation, parentToolCallId, result, {
        id, agent, index, error, aborted: request.signal?.aborted === true,
      });
    };
    try {
      const execution = await execute(observation, (nativeId, role) => {
        id = nativeId;
        agent = role;
      });
      report(execution.result);
      return execution;
    } catch (error) {
      report(error instanceof StructuredSubagentError ? error.result : undefined, error);
      throw error;
    }
  }

  /** 仅发布发起工具已确认接受的本次派发终态，不越界修改其他会话。 */
  public outcome(
    session: ToolSession,
    observation: { /** 派发终态关联标识。 */ outcomeId: string; /** 批次标识。 */ batchKey?: string },
    parentToolCallId: string | undefined,
    result: SingleResult | undefined,
    fallback: {
      /** 预留或回退实例标识。 */ id?: string;
      /** 角色名称。 */ agent?: string;
      /** 批次内序号。 */ index?: number;
      /** 失败原因。 */ error?: unknown;
      /** 是否已被中止。 */ aborted?: boolean;
    },
  ): void {
    if (!session.subagentEventBus || !subagentHosts.has(session.subagentEventBus)) return;
    const cause = fallback.error;
    const error = result?.error ?? (cause === undefined ? undefined : cause instanceof Error ? cause.message : String(cause));
    const status = result?.aborted || (result === undefined && fallback.aborted)
      ? "aborted"
      : result?.exitCode === 0 && error === undefined ? "completed" : "failed";
    emitSubagentFrame(session.eventBus, session.subagentEventBus, "task:subagent:outcome", {
      ...observation,
      id: result?.id ?? fallback.id,
      agent: result?.agent ?? fallback.agent,
      parentId: session.getAgentId?.() ?? MAIN_AGENT_ID,
      parentSessionKey: session.getAgentSession?.()?.instanceKey,
      parentToolCallId,
      index: result?.index ?? fallback.index,
      status,
      output: result?.output,
      error: error ?? result?.abortReason,
      handedOffJobs: result?.handedOffJobs,
    });
  }

  /** 根撤销立即使迟到交互无效；原生负责取消及清理各子任务。 */
  public dispose(): void {
    this.#lifetime.abort();
    this.#root = undefined;
    this.#ui = undefined;
  }
}
