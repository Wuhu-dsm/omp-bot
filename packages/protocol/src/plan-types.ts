/** M3-S2 计划模式与审阅闭环协议契约（纯类型与常量，零运行时依赖）。 */

/** 计划模式运行态阶段。 */
export type PlanModeStatus = "inactive" | "planning" | "reviewing";

/** 计划审阅支持的五种原生动作标识（对齐 OMP 19.7.1）。 */
export type PlanReviewChoiceId = "compact" | "execute" | "keep" | "refine" | "save";

/** 计划执行模型档位摘要。 */
export interface PlanReviewTierOption {
  /** 角色名称（如 default / slow / fast）。 */
  role: string;
  /** 面向界面的中文角色标签。 */
  label: string;
  /** 模型供应商 ID。 */
  provider: string;
  /** 模型 ID。 */
  modelId: string;
  /** 模型展示名称。 */
  modelName: string;
  /** 若角色显式绑定思考等级则携带。 */
  thinkingLevel?: string;
  /** 在该模型窗口下的当前上下文占用摘要（如 ~42k / 200k）。 */
  contextUsage?: string;
  /** 若当前上下文超出该模型保留阈值则提供禁用原因。 */
  keepDisabledReason?: string;
}

/** 单个计划审阅选项的可用态快照。 */
export interface PlanReviewOption {
  /** 动作标识。 */
  id: PlanReviewChoiceId;
  /** 面向用户的中文选项名称。 */
  label: string;
  /** 当前是否不可选。 */
  disabled: boolean;
  /** 不可选时的中文原因说明。 */
  disabledReason?: string;
}

/** 待用户决策的计划审阅快照（由 propose 触发或手动重新打开）。 */
export interface PlanReviewState {
  /** 本次审阅请求唯一标识（用于防重与幂等校验）。 */
  reviewId: string;
  /** 计划标题。 */
  title: string;
  /** 计划文件内部路径（如 local://<slug>-plan.md）。 */
  planFilePath: string;
  /** 计划 Markdown 正文（反映最新落盘或实时编辑内容）。 */
  planContent: string;
  /** 五项原生动作的当前可用状态。 */
  options: PlanReviewOption[];
  /** 可选执行模型档位列表（多档位时返回，单档位省略）。 */
  tiers?: PlanReviewTierOption[];
  /** 推荐默认选中的执行模型档位下标。 */
  selectedTierIndex?: number;
}

/** 计划审阅结束事件负载（plan_review_resolved）。 */
export interface PlanReviewResolvedPayload {
  /** 对应的审阅请求唯一标识。 */
  reviewId: string;
  /** 最终采纳的动作；被动取消或退出时为空。 */
  choice?: PlanReviewChoiceId;
  /** 若已批准执行，附带批准后的计划文件路径。 */
  approvedPlanFilePath?: string;
}

/** 计划模式关联的模型引用摘要。 */
export interface PlanModelRef {
  /** 模型供应商 ID。 */
  provider: string;
  /** 模型 ID。 */
  modelId: string;
  /** 模型展示名称。 */
  modelName?: string;
  /** 绑定的思考等级（如有）。 */
  thinkingLevel?: string;
}

/** 当前会话的计划模式状态快照（嵌入 SessionStateSnapshot 与 plan_state 事件）。 */
export interface PlanModeSnapshot {
  /** 当前所处阶段：未启用、只读规划中、待审阅决策。 */
  status: PlanModeStatus;
  /** 当前计划草案或最近批准计划的 local:// 路径。 */
  planFilePath?: string;
  /** 当前计划标题。 */
  title?: string;
  /** 当前是否正运行在 @plan 专用临时模型上。 */
  planModelActive?: boolean;
  /** 若已启用或待切换 @plan 临时模型，记录目标模型信息。 */
  planModel?: PlanModelRef;
  /** 进入计划模式前的原模型信息（退出或执行后还原）。 */
  previousModel?: PlanModelRef;
  /** 若已从历史记录或批准流程确立执行期计划引用，记录批准路径。 */
  approvedPlanFilePath?: string;
  /** 当前待决策的计划审阅详情（仅 status === "reviewing" 时存在）。 */
  review?: PlanReviewState;
}

/** session.plan_enter 命令参数。 */
export interface SessionPlanEnterParams {
  /** 可选指定计划文件路径；省略时由内核按会话分配。 */
  planFilePath?: string;
}

/** session.plan_update_draft 命令参数（实时回写 local:// 草案）。 */
export interface SessionPlanUpdateDraftParams {
  /** 最新计划 Markdown 正文。 */
  content: string;
  /** 可选关联审阅标识，避免覆盖非当前计划文件。 */
  reviewId?: string;
}

/** session.plan_update_draft 返回结果。 */
export interface SessionPlanUpdateDraftResult {
  /** 已落盘的计划内部路径。 */
  planFilePath: string;
  /** 写入字节数。 */
  bytes: number;
}

/** session.plan_review_resolve 命令参数。 */
export interface SessionPlanReviewResolveParams {
  /** 目标审阅请求唯一标识。 */
  reviewId: string;
  /** 用户选择的审阅决策（不含另存，另存走 session.plan_save）。 */
  choice: Exclude<PlanReviewChoiceId, "save">;
  /** 用户选择的执行模型档位下标（多档位时有效）。 */
  tierIndex?: number;
  /** 选择 refine 时用户填写的批注修订意见。 */
  feedback?: string;
  /** 若用户在源码区修改了正文，一并提交最新内容确保落盘一致。 */
  editedContent?: string;
  /** 桌面发起执行轮的时间戳，供新轮次记录展示。 */
  startedAt?: number;
}

/** session.plan_review_resolve 返回结果。 */
export interface SessionPlanReviewResolveResult {
  /** 是否成功受理本次审阅决策。 */
  accepted: boolean;
  /** 决策处理后的最新计划状态快照。 */
  plan: PlanModeSnapshot;
  /** 若已触发后续执行或修订轮次，标记已派发。 */
  dispatched: boolean;
  /** 可选向用户展示的中文提示（如压缩被取消）。 */
  notice?: string;
}

/** session.plan_save 命令参数（另存计划后不关闭审阅）。 */
export interface SessionPlanSaveParams {
  /** 明确保存目标绝对路径；省略时按默认规则保存到工作区。 */
  targetPath?: string;
  /** 最新编辑正文；省略时读取当前 local:// 计划文件。 */
  content?: string;
}

/** session.plan_save 返回结果。 */
export interface SessionPlanSaveResult {
  /** 实际写入的本地绝对路径。 */
  savedPath: string;
  /** 写入字节数。 */
  bytes: number;
}

/** 校验 session.plan_review_resolve 载荷形状。 */
export function isPlanReviewResolveParams(value: unknown): value is SessionPlanReviewResolveParams {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.reviewId === "string" && v.reviewId.length > 0 &&
    (v.choice === "compact" || v.choice === "execute" || v.choice === "keep" || v.choice === "refine") &&
    (v.tierIndex === undefined || (typeof v.tierIndex === "number" && Number.isInteger(v.tierIndex) && v.tierIndex >= 0)) &&
    (v.feedback === undefined || typeof v.feedback === "string") &&
    (v.editedContent === undefined || typeof v.editedContent === "string") &&
    (v.startedAt === undefined || typeof v.startedAt === "number");
}
