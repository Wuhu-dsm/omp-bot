/** M2-S1.5 能力准入与诊断快照协议契约（纯类型与常量，零运行时依赖）。 */

/** 当前协议冻结的桌面工具准入策略版本标识。 */
export const DESKTOP_POLICY_VERSION = "m2-s1.5.v1";

/** 当前交付清单精确锁定的 @oh-my-pi/* SDK 版本号（升级工具与宿主握手共用单一真相源）。 */
export const LOCKED_OMP_VERSION = "19.7.1";

/** 独立协商的改发能力；旧内核不会识别编辑目标，不能按普通提示词投递。 */
export const PROMPT_EDIT_CAPABILITY = "session.prompt.edit";

/** 独立协商的活会话非破坏性分支能力；旧内核缺少时不得中断在途运行。 */
export const CLONE_BRANCH_CAPABILITY = "session.clone_branch";

/** 独立协商的计划模式与审阅闭环能力（M3-S2）。 */
export const WORKFLOW_PLAN_CAPABILITY = "workflow.plan";

/** 独立协商的交互式 Bash PTY 与只读服务日志能力（M3-S3）。 */
export const TERMINAL_PTY_CAPABILITY = "terminal.pty";

/** 独立协商的自主模式与全局控制能力（M3-S4：Precise / Goal / Pause / Schedule）。 */
export const WORKFLOW_MODES_CAPABILITY = "workflow.modes";

/** M1 既有稳定命令能力清单。 */
export const M1_WORKER_CAPABILITIES = [
  "ping",
  "session.init",
  "session.prompt",
  "session.abort",
  "session.get_state",
  "session.list_models",
  "session.context_preview",
  "runtime.shutdown",
] as const;

/** M2-S1.5 新策略要求 Worker 在 hello_ack.capabilities 中具备的完整命令清单。 */
export const M2_S15_REQUIRED_CAPABILITIES = [
  ...M1_WORKER_CAPABILITIES,
  "session.get_capabilities",
  "session.list_jobs",
  "session.inspect_job",
  "session.cancel_job",
  "runtime.sleep_if_idle",
] as const;

/** 桌面启用真实委派时，需要同一代内核提供定向控制。 */
export const M2_S2_REQUIRED_CAPABILITIES = [
  ...M2_S15_REQUIRED_CAPABILITIES,
  "session.control_subagent",
  "session.set_computer",
  "session.list_services",
  "session.stop_service",
] as const;

/** 单项能力的注册来源分类。 */
export type CapabilitySource = "builtin" | "explicit" | "other";

/** 单项能力对模型暴露的执行入口分类。 */
export type CapabilitySurface =
  | "top_level"
  | "bash_mounted"
  | "eval_bridge"
  | "eval_prelude"
  | "internal_helper";

/** 能力在提示词/模型请求中的声明可观测状态。 */
export type CapabilityAdvertisedState = "advertised" | "hidden" | "unknown";

/** 有证据支持的禁用、未注册或拒绝原因枚举。 */
export type CapabilityReasonCode =
  | "policy_denied"
  | "user_disabled"
  | "condition_missing"
  | "host_unwired"
  | "sdk_unregistered"
  | "environment_unavailable"
  | "unknown";

/** 会话控制面只读诊断接口的运行态状态。 */
export type SessionControlStatus = "ready" | "uninitialized" | "inactive";

/** 单项能力的实际状态快照。 */
export interface CapabilityItem {
  /** 能力或工具名称（如 read、wait、archive）。 */
  name: string;
  /** 来源分类：内置、显式注册或其他来源。 */
  source: CapabilitySource;
  /** 入口分类：顶层、Bash 挂载、Eval 工具桥、扩展或内部辅助。 */
  surface: CapabilitySurface;
  /** 当前会话中是否处于启用可执行状态。 */
  enabled: boolean;
  /** 提示词/模型声明状态；无法观测时记为 unknown。 */
  advertised: CapabilityAdvertisedState;
  /** 未启用、隐藏或被拒时的结构化原因码。 */
  reason?: CapabilityReasonCode;
  /** 可选脱敏说明文本。 */
  reasonDetail?: string;
}

/** 策略核对阶段记录的拒绝或阻断差异条目。 */
export interface CapabilityDenial {
  /** 被拒绝或缺失的能力名称。 */
  name: string;
  /** 对应的暴露入口分类。 */
  surface: CapabilitySurface;
  /** 结构化拒绝原因码。 */
  reason: CapabilityReasonCode;
  /** 已脱敏的差异说明。 */
  detail?: string;
}

/** session.get_capabilities 返回的只读能力诊断快照。 */
export interface SessionCapabilitiesSnapshot {
  /** 当前接口所处的会话状态（冷态未激活、进程未建会话、已就绪）。 */
  status: SessionControlStatus;
  /** 底层会话 ID（未激活或未初始化时为 null）。 */
  sessionId: string | null;
  /** 本次会话实例唯一标识（重建同一 sessionId 时随之变更）。 */
  sessionInstanceId: string | null;
  /** 当前策略版本标识。 */
  policyVersion: string;
  /** 锁定版 OMP SDK 版本号（未激活时为 null）。 */
  ompVersion: string | null;
  /** 当前模型供应商 ID（未绑定时为 null）。 */
  provider: string | null;
  /** 当前模型 ID（未绑定时为 null）。 */
  modelId: string | null;
  /** 当前会话核对后的能力条目清单。 */
  capabilities: CapabilityItem[];
  /** 策略核对中发现的越权、缺失或禁用条目。 */
  denials: CapabilityDenial[];
}
