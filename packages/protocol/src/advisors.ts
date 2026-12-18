/** 只投影原生顾问的可见结果，不承载模型对象或内部上下文。 */
export type AdvisorSeverity = 'blocker' | 'concern' | 'nit';

/** 一条经过校验的原生意见。 */
export interface AdvisorNote {
  /** 面向用户的原生意见正文。 */ note: string;
  /** 未标等级时不推测。 */ severity?: AdvisorSeverity;
  /** 具名顾问的原名；隐式默认顾问可以不填。 */ advisor?: string;
}

/** 一次原生可见意见交付。 */
export interface AdvisorCard {
  /** 当前活动父链上的原生记录标识。 */ id: string;
  /** 原生交付时间（毫秒）。 */ at: number;
  /** 原顺序意见。 */ notes: AdvisorNote[];
}

/** SDK 顾问名册中的实时事实。 */
export interface AdvisorStatus {
  /** 原生顾问名称。 */ name: string;
  /** 原生健康状态；running 不等于正在审阅。 */ status: 'running' | 'paused' | 'quota_exhausted' | 'error' | 'no_model';
  /** 实际选择器或不可解析的配置表达式。 */ model?: string;
  /** 只有请求所属的审阅已执行且未结束才为真。 */ reviewing: boolean;
  /** 已调度但未完成的实际审阅数。 */ backlog: number;
  /** 当前活动父链已交付的意见数。 */ noteCount: number;
  /** 已知时提供安全的中文故障说明。 */ reason?: string;
}

/** 当前会话热状态；不是全局持久化配置。 */
export interface AdvisorSummary {
  /** 会话当前启用。 */ enabled: boolean;
  /** SDK 明示的主模型等候顾问积压。 */ catchingUp: boolean;
  /** 完整顾问运行名册。 */ advisors: AdvisorStatus[];
}

/** 确定有未交付的审阅；停用、缺模型和失效积压不阻止休眠。 */
export function pendingAdvisorReview(summary?: AdvisorSummary): boolean {
  return summary?.enabled === true && summary.advisors.some(item => item.status === 'running' && (item.reviewing || item.backlog > 0));
}

/** 仅提取 SDK 已显示的意见字段，实时与冷读共用校验。 */
export function projectAdvisorNotes(details: unknown, sanitize?: (text: string) => string): AdvisorNote[] {
  if (!details || typeof details !== 'object' || !('notes' in details) || !Array.isArray(details.notes)) return [];
  const notes: AdvisorNote[] = [];
  for (const item of details.notes) {
    if (!item || typeof item !== 'object' || typeof item.note !== 'string' || !item.note.trim()) continue;
    const { severity, advisor } = item;
    const note = sanitize ? sanitize(item.note) : item.note;
    notes.push({ note, ...(severity === 'blocker' || severity === 'concern' || severity === 'nit' ? { severity } : {}),
      ...(typeof advisor === 'string' && advisor.trim() && advisor !== 'default' && { advisor: sanitize ? sanitize(advisor) : advisor }) });
  }
  return notes;
}
