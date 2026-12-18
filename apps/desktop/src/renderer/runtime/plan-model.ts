/** 计划模式下的当前模型解析与临时切模辅助（对齐 OMP TUI：可自由切模调参且不覆盖全局默认）。 */
import type { Effort, ModelOptions, PlanModeSnapshot, PlanModelRef } from '@omp-bot/protocol';
import type { Draft, ModelSummary } from '../model';
import { currentModel, modelKey, type Choices } from '../model-options';

/** 计划模式输入器模型展示与投递解析结果。 */
export interface ResolvedPlanModel {
  /** 当前实际展示并用于下轮投递的模型摘要。 */ model?: ModelSummary;
  /** 合并 @plan 角色显式思考等级后的有效选项表（用户手动调整优先）。 */ choices: Choices;
  /** 当前是否正处于自动切换的 @plan 临时模型上。 */ usingPlanRole: boolean;
  /** 当前是否已在计划模式内手动临时改选了其他模型。 */ manualOverride: boolean;
}

const VALID_LEVELS: ReadonlySet<string> = new Set([
  'off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'persistent',
]);

/** 判断当前会话是否处于激活的计划模式（规划中或待审阅）。 */
export function isPlanActive(plan?: PlanModeSnapshot): boolean {
  return Boolean(plan && plan.status !== 'inactive');
}

function sameModel(a?: Pick<ModelSummary, 'provider' | 'id'>, b?: Pick<PlanModelRef, 'provider' | 'modelId'>): boolean {
  return Boolean(a && b && a.provider === b.provider && a.id === b.modelId);
}

function fallbackPlanSummary(ref: PlanModelRef): ModelSummary {
  return {
    provider: ref.provider,
    id: ref.modelId,
    name: ref.modelName || ref.modelId,
    contextWindow: 0,
    reasoning: false,
    efforts: [],
    supportsOff: false,
    speeds: [],
  };
}

function parseThinkingLevel(level?: string): ModelOptions['thinkingLevel'] | undefined {
  return level && VALID_LEVELS.has(level) ? (level as ModelOptions['thinkingLevel']) : undefined;
}

/** 解析当前输入器应展示和投递的模型与参数：计划模式优先取手动临时覆盖，其次取激活的 @plan 临时模型。 */
export function resolvePlanComposerModel(
  models: ModelSummary[],
  draft: Draft,
  plan?: PlanModeSnapshot,
): ResolvedPlanModel {
  if (!isPlanActive(plan)) {
    return {
      model: currentModel(models, draft.model),
      choices: draft.choices,
      usingPlanRole: false,
      manualOverride: false,
    };
  }
  const roleRef = plan?.planModelActive && plan.planModel ? plan.planModel : undefined;
  if (draft.planModel) {
    const resolved = currentModel(models, draft.planModel) ?? draft.planModel;
    return {
      model: resolved,
      choices: draft.choices,
      usingPlanRole: sameModel(resolved, roleRef),
      manualOverride: !sameModel(resolved, roleRef),
    };
  }
  if (roleRef) {
    const resolved = models.find(item => item.provider === roleRef.provider && item.id === roleRef.modelId)
      ?? fallbackPlanSummary(roleRef);
    const key = modelKey(resolved);
    const roleLevel = parseThinkingLevel(roleRef.thinkingLevel);
    let choices = draft.choices;
    if (roleLevel && !draft.choices[key]?.thinkingLevel) {
      const manual = roleLevel !== 'auto' && roleLevel !== 'off' ? (roleLevel as Effort) : draft.choices[key]?.manual;
      choices = {
        ...draft.choices,
        [key]: { ...draft.choices[key], thinkingLevel: roleLevel, ...(manual ? { manual } : {}) },
      };
    }
    return { model: resolved, choices, usingPlanRole: true, manualOverride: false };
  }
  return {
    model: currentModel(models, draft.model),
    choices: draft.choices,
    usingPlanRole: false,
    manualOverride: false,
  };
}

/** 构造用于本次发送/排队/改发与运行配置比对的有效草稿快照，不改写原草稿中保留的非计划模型。 */
export function effectivePlanDraft(models: ModelSummary[], draft: Draft, plan?: PlanModeSnapshot): Draft {
  const resolved = resolvePlanComposerModel(models, draft, plan);
  if (resolved.model === draft.model && resolved.choices === draft.choices) return draft;
  return { ...draft, model: resolved.model, choices: resolved.choices };
}

/** 构造计划模式内临时切换模型时的简体中文提示，明确仅本次计划生效且不覆写默认模型。 */
export function formatPlanModelSwitchNotice(model: ModelSummary, running: boolean): string {
  return running
    ? `已临时切换至 ${model.name}，将在下一轮生效（仅本次计划生效）`
    : `已临时切换至 ${model.name}（仅本次计划生效）`;
}

/** 供应商目录刷新后，同步草稿的常规模型与计划期临时模型引用。 */
export function syncDraftModels(draft: Draft, nextModels: ModelSummary[]): Draft {
  const sync = (current?: ModelSummary) => (current && nextModels.find(m => m.provider === current.provider && m.id === current.id)) ?? nextModels[0];
  const syncPlan = (current?: ModelSummary) => current && nextModels.find(m => m.provider === current.provider && m.id === current.id);
  return {
    ...draft,
    model: sync(draft.model),
    ...(draft.planModel ? { planModel: syncPlan(draft.planModel) } : {}),
  };
}

/** 判定计划模式内选模是否属于临时覆盖，并返回是否需要提示与提示文案。 */
export function planModelChoiceNotice(
  models: ModelSummary[],
  draft: Draft,
  plan: PlanModeSnapshot | undefined,
  next: ModelSummary,
  running: boolean,
): { /** 是否应仅作用于当前计划会话而不写全局默认。 */ temporary: boolean; /** 若模型变更则返回中文提示。 */ notice?: string } {
  if (!isPlanActive(plan)) return { temporary: false };
  const prev = resolvePlanComposerModel(models, draft, plan).model;
  const changed = !prev || prev.provider !== next.provider || prev.id !== next.id;
  return { temporary: true, ...(changed ? { notice: formatPlanModelSwitchNotice(next, running) } : {}) };
}
