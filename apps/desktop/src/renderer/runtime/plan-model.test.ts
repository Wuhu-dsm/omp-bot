/** 计划模式当前模型解析、临时切模与目录同步单元测试。 */
import { describe, expect, test } from 'bun:test';
import type { PlanModeSnapshot } from '@omp-bot/protocol';
import type { Draft, ModelSummary } from '../model';
import { modelKey, selectedOptions } from '../model-options';
import {
  effectivePlanDraft,
  planModelChoiceNotice,
  resolvePlanComposerModel,
  syncDraftModels,
} from './plan-model';

const modelDefault: ModelSummary = {
  provider: 'openai', id: 'gpt-5-mini', name: 'GPT-5 Mini', contextWindow: 128_000,
  reasoning: true, efforts: ['low', 'medium', 'high'], defaultLevel: 'medium', supportsOff: false, speeds: ['std'],
};
const modelPlan: ModelSummary = {
  provider: 'anthropic', id: 'claude-opus-4', name: 'Claude Opus 4', contextWindow: 200_000,
  reasoning: true, efforts: ['low', 'medium', 'high', 'xhigh'], defaultLevel: 'medium', supportsOff: true, speeds: ['std', 'fast'], defaultSpeed: 'std',
};
const modelAlt: ModelSummary = {
  provider: 'google', id: 'gemini-3-pro', name: 'Gemini 3 Pro', contextWindow: 1_000_000,
  reasoning: true, efforts: ['low', 'high'], defaultLevel: 'high', supportsOff: false, speeds: ['std'],
};
const catalog = [modelDefault, modelPlan, modelAlt];

function makeDraft(patch: Partial<Draft> = {}): Draft {
  return { text: '', files: [], model: modelDefault, choices: {}, permission: 'yolo', ...patch };
}

const activePlanWithRole: PlanModeSnapshot = {
  status: 'planning',
  planFilePath: 'local://PLAN.md',
  planModelActive: true,
  planModel: { provider: 'anthropic', modelId: 'claude-opus-4', modelName: 'Claude Opus 4', thinkingLevel: 'high' },
  previousModel: { provider: 'openai', modelId: 'gpt-5-mini', modelName: 'GPT-5 Mini', thinkingLevel: 'medium' },
};

describe('plan-model 计划模式当前模型解析与临时覆盖', () => {
  test('非计划模式直接返回草稿原模型与原参数', () => {
    const draft = makeDraft();
    const res = resolvePlanComposerModel(catalog, draft, { status: 'inactive' });
    expect(res.model?.id).toBe('gpt-5-mini');
    expect(res.usingPlanRole).toBe(false);
    expect(res.manualOverride).toBe(false);
  });

  test('进入计划模式启用 @plan 后，面板与投递均指向 @plan 模型并继承角色默认思考等级', () => {
    const draft = makeDraft();
    const res = resolvePlanComposerModel(catalog, draft, activePlanWithRole);
    expect(res.model?.id).toBe('claude-opus-4');
    expect(res.usingPlanRole).toBe(true);
    expect(res.manualOverride).toBe(false);
    expect(selectedOptions(res.model!, res.choices)).toEqual({ thinkingLevel: 'high' });

    // 用户针对 @plan 模型手动调档后，立即覆盖角色默认等级
    const tunedDraft = makeDraft({
      choices: { [modelKey(modelPlan)]: { thinkingLevel: 'xhigh', manual: 'xhigh', modelSpeed: 'fast' } },
    });
    const tuned = resolvePlanComposerModel(catalog, tunedDraft, activePlanWithRole);
    expect(selectedOptions(tuned.model!, tuned.choices)).toEqual({ thinkingLevel: 'xhigh', modelSpeed: 'fast' });

    // 投递草稿使用 @plan 模型与调档参数，且不改写原草稿保留的非计划模型
    const delivery = effectivePlanDraft(catalog, tunedDraft, activePlanWithRole);
    expect(delivery.model?.id).toBe('claude-opus-4');
    expect(tunedDraft.model?.id).toBe('gpt-5-mini');
  });

  test('计划模式内手动切换至其他模型或切回进入前原模型时，均临时覆盖 @plan 且不覆盖原模型', () => {
    const draft = makeDraft({ planModel: modelAlt });
    const resAlt = resolvePlanComposerModel(catalog, draft, activePlanWithRole);
    expect(resAlt.model?.id).toBe('gemini-3-pro');
    expect(resAlt.usingPlanRole).toBe(false);
    expect(resAlt.manualOverride).toBe(true);

    // 手动切回进入前的原模型（gpt-5-mini）同样生效
    const backDraft = makeDraft({ planModel: modelDefault });
    const resBack = resolvePlanComposerModel(catalog, backDraft, activePlanWithRole);
    expect(resBack.model?.id).toBe('gpt-5-mini');
    expect(resBack.usingPlanRole).toBe(false);
    expect(resBack.manualOverride).toBe(true);

    // 切回 @plan 模型本身时重新恢复 usingPlanRole 标识
    const planAgain = resolvePlanComposerModel(catalog, makeDraft({ planModel: modelPlan }), activePlanWithRole);
    expect(planAgain.model?.id).toBe('claude-opus-4');
    expect(planAgain.usingPlanRole).toBe(true);
    expect(planAgain.manualOverride).toBe(false);
  });

  test('planModelChoiceNotice 在计划模式内标记为临时切模并给出中文提示', () => {
    const draft = makeDraft();
    const switched = planModelChoiceNotice(catalog, draft, activePlanWithRole, modelAlt, false);
    expect(switched.temporary).toBe(true);
    expect(switched.notice).toContain('Gemini 3 Pro');
    expect(switched.notice).toContain('仅本次计划生效');

    const same = planModelChoiceNotice(catalog, draft, activePlanWithRole, modelPlan, false);
    expect(same.temporary).toBe(true);
    expect(same.notice).toBeUndefined();

    const normal = planModelChoiceNotice(catalog, draft, undefined, modelAlt, false);
    expect(normal.temporary).toBe(false);
  });

  test('syncDraftModels 同步刷新常规模型与计划模式临时覆盖模型', () => {
    const updatedAlt: ModelSummary = { ...modelAlt, name: 'Gemini 3 Pro (Updated)' };
    const synced = syncDraftModels(makeDraft({ planModel: modelAlt }), [modelDefault, modelPlan, updatedAlt]);
    expect(synced.model?.id).toBe('gpt-5-mini');
    expect(synced.planModel?.name).toBe('Gemini 3 Pro (Updated)');
  });
});
