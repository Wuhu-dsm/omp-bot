/** 底栏唯一互斥模式胶囊：统一承载 Plan / Goal（含状态·轮次·词元）/ Guided Goal / Precise 与点击详情浮层。 */
import { Compass, Crosshair, FileText, Lightbulb, LogOut, Target, X } from 'lucide-react';
import { useState } from 'react';
import type { Chat, ModelSummary } from '../model';
import { Popover } from '../components/ui';
import { cn } from '../lib/cn';
import { useWorkbench } from '../store';
import {
  cpIconClass,
  cpLabelClass,
  cpPlanDotClass,
  cpPlanPopHeadClass,
  cpPlanPopSubClass,
  cpPlanPopTitleClass,
  cpPlanSepClass,
} from '../composer/composer.styles';
import { Choice, Picker, type Menus } from '../composer/picker';
import {
  WF_MODE_CAPSULE_CLASS,
  WF_MODE_CAPSULE_DIVIDER_CLASS,
  WF_MODE_CAPSULE_MAIN_CLASS,
  WF_MODE_EXIT_BTN_CLASS,
  WF_MODE_POP_CLASS,
  WF_MODE_TRIGGER_CLASS,
  WF_POP_ACTIONS_CLASS,
  WF_POP_BAR_CLASS,
  WF_POP_BAR_FILL_CLASS,
  WF_POP_BTN_CLASS,
  WF_POP_BTN_DANGER_CLASS,
  WF_POP_HEAD_CLASS,
  WF_POP_METRIC_CLASS,
  WF_POP_METRICS_CLASS,
  WF_POP_OBJECTIVE_CLASS,
  WF_POP_PILL_CLASS,
} from './styles';
import { useRightDrawerStore } from '../right-drawer/store';
import { GoalBudgetEditor } from './goal-budget-editor';

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

interface ModeCapsuleProps {
  /** 当前前台会话模式摘要（欢迎页为空）。 */ chat?: Pick<Chat, 'plan' | 'goal' | 'precise'> | null;
  /** 输入器浮层互斥状态。 */ menus: Menus;
  /** 若用户在计划模式内手动临时改选了模型，用于浮层副标回显。 */ tempModel?: ModelSummary;
}

/** 底栏权限选择器右侧的单一互斥模式胶囊槽位。 */
export function ModeCapsule({ chat, menus, tempModel }: ModeCapsuleProps) {
  const [open, setOpen] = useState(false);
  const [dropConfirm, setDropConfirm] = useState(false);
  const [budgetEditing, setBudgetEditing] = useState(false);

  const plan = chat?.plan;
  const planActive = Boolean(plan && plan.status !== 'inactive');
  const planReviewing = plan?.status === 'reviewing';
  const goal = chat?.goal;
  const goalActive = Boolean(goal && (goal.status === 'active' || goal.status === 'paused' || goal.status === 'budget-limited' || goal.status === 'guided'));
  const preciseActive = Boolean(chat?.precise?.enabled);
  const composing = useWorkbench(state => state.goalCompose === (state.active ?? ''));

  // Plan 激活时沿用既有 M3-S2 Picker 与 #planTrigger 标识，保证所有既有交互与验收完全一致。
  if (planActive) {
    return <>
      <span className={cpPlanSepClass} aria-hidden="true" />
      <Picker kind="plan" id="planTrigger" label="计划模式状态" hint={planReviewing ? '计划待审阅 · 点击打开或退出' : '计划模式 · 只读规划'}
        alignEnd menus={menus} triggerProps={{ 'data-plan-status': plan?.status }}
        trigger={<><Lightbulb className={cn(cpIconClass, 'cp-plan-icon')} aria-hidden="true" /><span className={cpLabelClass}>计划</span>{planReviewing && <span className={cpPlanDotClass} aria-hidden="true" />}</>}>
        {(close) => <>
          <div className={cpPlanPopHeadClass}>
            <strong className={cpPlanPopTitleClass}>计划模式 · 只读规划</strong>
            <small className={cpPlanPopSubClass}>{tempModel ? `临时模型 · ${tempModel.name}` : plan?.planModelActive && plan.planModel ? `临时模型 @plan · ${plan.planModel.modelName || plan.planModel.modelId}` : (plan?.planFilePath || '只读调研并起草计划')}</small>
          </div>
          <Choice value="open" label={planReviewing ? '打开计划审阅' : '查看计划草案'} icon={FileText}
            subtitle={plan?.planFilePath || '在右侧面板查看'} onChoose={() => {
              useWorkbench.getState().planOpenDrawer();
              close();
            }} />
          <Choice value="exit" label="退出计划模式" icon={LogOut} subtitle="恢复常规工具与原模型" onChoose={() => {
            void useWorkbench.getState().planExit();
            close();
          }} />
        </>}
      </Picker>
    </>;
  }

  if (!planActive && !goalActive && !preciseActive && !composing) return null;

  const modeKind = goalActive
    ? (goal!.status === 'guided' ? 'guided' : goal!.status === 'paused' ? 'goal-paused' : goal!.status === 'budget-limited' ? 'goal-limited' : 'goal')
    : composing ? 'goal' : 'precise';

  const triggerText = goalActive
    ? (goal!.status === 'guided'
      ? '引导目标 · 访谈中'
      : `${goal!.status === 'paused' ? '目标暂停' : goal!.status === 'budget-limited' ? '目标达预算' : '目标中'} · ${goal!.turns}轮 · ${formatCompactTokens(goal!.tokensUsed)}`)
    : composing ? '目标' : '精准';

  const triggerIcon = modeKind === 'guided' ? <Compass className={cpIconClass} aria-hidden="true" />
    : modeKind === 'precise' ? <Crosshair className={cpIconClass} aria-hidden="true" />
    : <Target className={cpIconClass} aria-hidden="true" />;

  const budgetPct = goal?.tokenBudget && goal.tokenBudget > 0
    ? Math.min(100, Math.round((goal.tokensUsed / goal.tokenBudget) * 100))
    : undefined;

  function exitGoal() {
    const wb = useWorkbench.getState();
    wb.cancelGoalCompose();
    if (goalActive) void wb.goalDrop();
    setOpen(false);
  }

  function openGoalTab() {
    const activeId = useWorkbench.getState().active;
    if (!activeId || !goal) return;
    const goalId = goal.id ?? 'guided';
    const shortTitle = goal.objective ? goal.objective.replace(/\s+/g, ' ').trim().slice(0, 14) : '目标全貌';
    useRightDrawerStore.getState().openTab(activeId, {
      id: `goal:${goalId}`,
      kind: 'goal',
      goalId,
      title: `目标 · ${shortTitle}`,
    });
    setOpen(false);
  }

  if (composing && !goalActive) {
    return <>
      <span className={cpPlanSepClass} aria-hidden="true" />
      <div className={WF_MODE_CAPSULE_CLASS} data-mode-kind="goal">
        <span id="modeTrigger" className={WF_MODE_CAPSULE_MAIN_CLASS} data-mode-kind="goal" aria-label="目标模式">
          <Target size={13} className="flex-none" aria-hidden="true" />
          <span className={cpLabelClass}>目标</span>
        </span>
        <span className={WF_MODE_CAPSULE_DIVIDER_CLASS} aria-hidden="true" />
        <button type="button" className={WF_MODE_EXIT_BTN_CLASS} data-goal-exit="" aria-label="退出目标" title="退出目标" onClick={exitGoal}>
          <X size={11} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
    </>;
  }

  return <>
    <span className={cpPlanSepClass} aria-hidden="true" />
    <Popover.Root open={open && (goalActive || preciseActive)} onOpenChange={next => { setOpen(next); if (!next) { setDropConfirm(false); setBudgetEditing(false); } }}>
      {goalActive ? (
        <div className={WF_MODE_CAPSULE_CLASS} data-mode-kind={modeKind}>
          <Popover.Trigger asChild>
            <button type="button" id="modeTrigger" className={WF_MODE_CAPSULE_MAIN_CLASS}
              data-mode-kind={modeKind} aria-label="目标模式" aria-expanded={open} title="查看目标详情">
              {modeKind === 'guided'
                ? <Compass size={13} className="flex-none" aria-hidden="true" />
                : <Target size={13} className="flex-none" aria-hidden="true" />}
              <span className={cpLabelClass}>{triggerText}</span>
            </button>
          </Popover.Trigger>
          <span className={WF_MODE_CAPSULE_DIVIDER_CLASS} aria-hidden="true" />
          <button type="button" className={WF_MODE_EXIT_BTN_CLASS} data-goal-exit="" aria-label="退出目标" title="退出目标" onClick={exitGoal}>
            <X size={11} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <Popover.Trigger asChild>
          <button type="button" id="modeTrigger" className={WF_MODE_TRIGGER_CLASS}
            data-mode-kind={modeKind} aria-label="精准模式" aria-expanded={open} title="精准模式已激活">
            {triggerIcon}
            <span className={cpLabelClass}>{triggerText}</span>
          </button>
        </Popover.Trigger>
      )}
      <Popover.Portal>
        <Popover.Content className={WF_MODE_POP_CLASS} side="top" align="end" sideOffset={8} collisionPadding={10} data-mode-popover={modeKind}>
          {goalActive && goal && goal.status !== 'guided' && <>
            <div className={WF_POP_HEAD_CLASS}>
              <strong>目标自治详情</strong>
              <span className={WF_POP_PILL_CLASS} data-tone={goal.status === 'active' ? undefined : 'warn'}>
                {goal.status === 'active' ? '运行中' : goal.status === 'paused' ? '已暂停' : '已达预算'}
              </span>
            </div>
            {goal.objective && <div className={WF_POP_OBJECTIVE_CLASS}>{goal.objective}</div>}
            <div className={WF_POP_METRICS_CLASS}>
              <div className={WF_POP_METRIC_CLASS}><span>已执行轮次</span><strong>第 {goal.turns} 轮</strong></div>
              <div className={WF_POP_METRIC_CLASS}>
                <span>{goal.tokenBudget ? '词元消耗 / 预算' : '词元消耗'}</span>
                <strong>{formatCompactTokens(goal.tokensUsed)}{goal.tokenBudget ? ` / ${formatCompactTokens(goal.tokenBudget)}` : ''}</strong>
              </div>
            </div>
            {budgetPct !== undefined && <div className={WF_POP_BAR_CLASS}><div className={WF_POP_BAR_FILL_CLASS} style={{ width: `${budgetPct}%` }} /></div>}
            {budgetEditing && (
              <GoalBudgetEditor
                currentBudget={goal.tokenBudget}
                onSave={value => useWorkbench.getState().goalBudget(value)}
                onCancel={() => setBudgetEditing(false)}
              />
            )}
            <div className={WF_POP_ACTIONS_CLASS}>
              <button type="button" className={WF_POP_BTN_CLASS} data-goal-open-drawer="" onClick={openGoalTab}>查看全貌</button>
              <button type="button" className={WF_POP_BTN_CLASS} data-goal-toggle-pause=""
                onClick={() => {
                  const wb = useWorkbench.getState();
                  void (goal.status === 'active' ? wb.goalPause() : wb.goalResume());
                  setOpen(false);
                }}>{goal.status === 'active' ? '暂停目标' : '继续目标'}</button>
              <button type="button" className={WF_POP_BTN_CLASS} data-goal-edit-budget=""
                onClick={() => { setDropConfirm(false); setBudgetEditing(prev => !prev); }}>
                调整预算
              </button>
              {dropConfirm ? (
                <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-confirm-drop=""
                  onClick={() => { void useWorkbench.getState().goalDrop(); setOpen(false); setDropConfirm(false); }}>确认放弃</button>
              ) : (
                <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-ask-drop=""
                  onClick={() => { setBudgetEditing(false); setDropConfirm(true); }}>放弃目标</button>
              )}
            </div>
          </>}

          {goalActive && goal?.status === 'guided' && <>
            <div className={WF_POP_HEAD_CLASS}>
              <strong>引导目标</strong>
              <span className={WF_POP_PILL_CLASS} data-tone="violet">访谈中</span>
            </div>
            <div className={WF_POP_OBJECTIVE_CLASS}>助手正在澄清目标边界与验收标准，确认后将自动建立正式自治目标。</div>
            <div className={WF_POP_ACTIONS_CLASS}>
              <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-exit-guided=""
                onClick={() => { void useWorkbench.getState().goalDrop(); setOpen(false); }}>退出引导</button>
            </div>
          </>}

          {!goalActive && preciseActive && <>
            <div className={WF_POP_HEAD_CLASS}>
              <strong>精准模式</strong>
              <span className={WF_POP_PILL_CLASS} data-tone="cyan">已激活</span>
            </div>
            <div className={WF_POP_OBJECTIVE_CLASS}>每轮结束前由裁判模型自动复核是否完整达成要求，单轮最多自动纠偏 3 次。</div>
            <div className={WF_POP_ACTIONS_CLASS}>
              <button type="button" className={WF_POP_BTN_CLASS} onClick={() => {
                setOpen(false);
                void useWorkbench.getState().preciseToggle(false);
                useWorkbench.getState().beginGoalCompose();
              }}>切至目标</button>
              <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-precise-exit=""
                onClick={() => { void useWorkbench.getState().preciseToggle(false); setOpen(false); }}>退出精准</button>
            </div>
          </>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </>;
}
