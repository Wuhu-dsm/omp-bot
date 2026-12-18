/** M3-S4 自主模式与全局控制编排层窄端口（严禁导入任何 @oh-my-pi/* 上游包）。 */
import { isInputOffset, type SessionGoalActionParams } from "@omp-bot/protocol";
import type {
  GoalHistoryItem,
  GoalModeSnapshot,
  InputAttachment,
  InputImagePosition,
  PauseModeSnapshot,
  PreciseModeSnapshot,
  ScheduleSnapshot,
  ScheduledPromptItem,
  SessionScheduleCancelParams,
  SessionScheduleCancelResult,
} from "@omp-bot/protocol";

/** 受管提示派发选项（用于引导访谈与目标自动续跑）。 */
export interface ManagedPromptOptions {
  /** 是否作为 synthetic 开发者内部提示投递（不写入可见用户消息、不进入冷读历史）。 */
  synthetic?: boolean;
  /** 随引导目标首轮附带的已核验多媒体/文件附件。 */
  attachments?: InputAttachment[];
  /** 原生模板包装完成后的图片坐标。 */ imagePositions?: InputImagePosition[];
}

/** 用原生模板计算正文位置；不把图片标记拼进文本后再扫描。 */
export function dispatchGuidedPrompt(port: WorkflowSessionPort, params: SessionGoalActionParams): Promise<void> {
  const { attachments, imagePositions, initialPrompt = "" } = params;
  const rest = initialPrompt.trimStart();
  const initial = rest.trimEnd();
  if (!imagePositions?.length) return port.dispatchManagedPrompt(port.renderGuidedGoalPrompt(initial || undefined), { synthetic: true, attachments });
  const marker = "\uE000omp-guided-body\uE001";
  const wrapper = port.renderGuidedGoalPrompt(marker);
  const at = wrapper.indexOf(marker);
  if (at < 0) throw new Error("引导模板无法定位初始描述");
  const leading = initialPrompt.length - rest.length;
  const positions = imagePositions.map(({ index, offset }) => {
    if (!isInputOffset(initialPrompt, offset)) throw new Error("引导目标的图片位置超出描述");
    return { index, offset: at + Math.max(0, Math.min(initial.length, offset - leading)) };
  });
  return port.dispatchManagedPrompt(wrapper.slice(0, at) + initial + wrapper.slice(at + marker.length),
    { synthetic: true, attachments, imagePositions: positions });
}

/** 底层 GoalRuntime 读取到的目标实体投影。 */
export interface KernelGoalRecord {
  /** 目标唯一标识。 */ id: string;
  /** 目标描述。 */ objective: string;
  /** 目标状态。 */ status: "active" | "paused" | "budget-limited" | "complete" | "dropped";
  /** 累计消耗词元。 */ tokensUsed: number;
  /** 可选词元预算上限。 */ tokenBudget?: number;
  /** 累计耗时（秒）。 */ timeUsedSeconds: number;
  /** 原生目标创建时间戳（毫秒）。 */ createdAt: number;
  /** 最近更新时间戳（毫秒）。 */ updatedAt: number;
}

/** 底层 GoalRuntime 暴露的状态快照。 */
export interface KernelGoalState {
  /** 目标模式是否处于活跃启用的工具状态。 */ enabled: boolean;
  /** 内核阶段：运行中或正在退出结算。 */ mode: "active" | "exiting";
  /** 退出原因（如已完成）。 */ reason?: "completed";
  /** 目标实体记录。 */ goal: KernelGoalRecord;
}

/** 从历史会话末尾恢复出的自主模式状态。 */
export interface WorkflowHistorySnapshot {
  /** 是否处于精准模式。 */ precise: boolean;
  /** 仅当前分支最末模式为有效 Goal 时提供内核快照。 */ goal?: KernelGoalState;
  /** 历史分支中本次目标已执行的助手轮次数。 */ goalTurns: number;
  /** 历史分支中按创建顺序记录的全部目标列表。 */ goalHistory?: GoalHistoryItem[];
}

/** 编排层依赖的自主模式与全局控制会话宿主端口（由 adapter/workflow-port.ts 实现）。 */
export interface WorkflowSessionPort {
  /** 原生会话已结算且无待执行输入、切换或压缩，方可开始目标续轮。 */
  canDispatchGoalContinuation(): boolean;
  /** 读取内核精准模式开关状态。 */
  getKernelPrecise(): boolean;
  /** 设置内核精准模式开关，并按需写入 mode_change 日志。 */
  setKernelPrecise(enabled: boolean, persistModeChange: boolean): void;
  /** 读取内核目标模式状态。 */
  getKernelGoalState(): KernelGoalState | undefined;
  /** 清空内核目标状态并写入完成日志。 */
  finalizeCompletedGoal(goal: KernelGoalRecord): void;
  /** 创建或替换正式目标。 */
  createOrReplaceGoal(objective: string, tokenBudget?: number): Promise<KernelGoalState>;
  /** 恢复已暂停目标。 */
  resumeGoal(): Promise<KernelGoalState>;
  /** 暂停当前活跃目标。 */
  pauseGoal(): Promise<KernelGoalState | undefined>;
  /** 放弃当前目标。 */
  dropGoal(): Promise<KernelGoalRecord | undefined>;
  /** 动态调整目标词元预算（undefined 表示清除上限）。 */
  updateGoalBudget(tokenBudget: number | undefined): Promise<KernelGoalState | undefined>;
  /** 在当前活跃工具集中动态加入或撤回隐藏内置工具 goal，并重绑审批作用域。 */
  setGoalToolActive(active: boolean): Promise<void>;
  /** 在流式运行中创建或恢复目标时，立即注入目标模式上下文消息（steer）。 */
  sendGoalContext(): Promise<void>;
  /** 恢复最末模式的合法目标，由原生 onThreadResumed 默认暂停并发出 goal_updated。 */
  resumeGoalFromHistory(historyGoal: KernelGoalState): Promise<void>;
  /** 本轮是否调用了非 goal 的其他工具（用于引导目标访谈越界兜底退出）。 */
  hasNonGoalToolCallInTurn(): boolean;
  /** 生成引导目标访谈提示词。 */
  renderGuidedGoalPrompt(initial?: string): string;
  /** 生成目标自动续跑提示词（无须续跑时返回 undefined）。 */
  buildGoalContinuationPrompt(): string | undefined;
  /** 经已有受管入口派发目标续轮；实际交付由原生事件确认。 */
  dispatchGoalContinuation(message: string): Promise<void>;
  /** 读取当前全局暂停状态。 */
  getPauseState(): PauseModeSnapshot;
  /** 设置全局暂停闸门状态。 */
  setPauseState(paused: boolean): PauseModeSnapshot;
  /** 读取历史分支恢复出的精准/目标快照与轮次计数。 */
  readHistoryWorkflow(): WorkflowHistorySnapshot;
  /** 列出全部待触发定时提示。 */
  listSchedules(): ScheduleSnapshot;
  /** 解析时间并添加定时提示。 */
  addSchedule(when: string, text: string): Promise<{ /** 新建条目。 */ item: ScheduledPromptItem; /** 最新列表。 */ snapshot: ScheduleSnapshot }>;
  /** 取消单条或全部定时提示。 */
  cancelSchedule(params: SessionScheduleCancelParams): SessionScheduleCancelResult;
  /** 立即派发一条定时提示。 */
  runScheduleNow(id: number): Promise<{ /** 是否已派发。 */ fired: boolean; /** 最新列表。 */ snapshot: ScheduleSnapshot }>;
  /** 若其他互斥模式（如 Plan）正在激活，请求有序退出。 */
  exitOtherActiveMode(): Promise<void>;
  /** 经由 OmpSdkAdapter.prompt() 统一派发一轮受管提示（用于引导访谈与目标自动续跑）。 */
  dispatchManagedPrompt(message: string, options?: ManagedPromptOptions): Promise<void>;
  /** 读取当前协议精准快照。 */
  readPreciseSnapshot(): PreciseModeSnapshot;
  /** 读取当前协议目标快照。 */
  readGoalSnapshot(turns: number, guided: boolean): GoalModeSnapshot;
}
