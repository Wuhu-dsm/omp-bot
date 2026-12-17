/** 底栏唯一互斥模式胶囊：统一承载 Plan / Goal（含状态·轮次·词元）/ Guided Goal / Precise 与点击详情浮层。 */
import { Compass, Crosshair, FileText, Lightbulb, LogOut, Target } from 'lucide-react';
import { useState } from 'react';
import type { Chat } from '../model';
import { Popover } from '../components/ui';
import { useWorkbench } from '../store';
import { Choice, Picker, type Menus } from '../composer/picker';
import './workflow.css';

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

interface ModeCapsuleProps {
  /** 当前前台会话模式摘要（欢迎页为空）。 */ chat?: Pick<Chat, 'plan' | 'goal' | 'precise'> | null;
  /** 输入器浮层互斥状态。 */ menus: Menus;
  /** 在输入框填入前导斜杠指令并聚焦。 */ onPrefillSlash(command: '/goal ' | '/guided-goal '): void;
}

/** 底栏权限选择器右侧的单一互斥模式胶囊槽位。 */
export function ModeCapsule({ chat, menus, onPrefillSlash }: ModeCapsuleProps) {
  const [open, setOpen] = useState(false);
  const [dropConfirm, setDropConfirm] = useState(false);

  const plan = chat?.plan;
  const planActive = Boolean(plan && plan.status !== 'inactive');
  const planReviewing = plan?.status === 'reviewing';
  const goal = chat?.goal;
  const goalActive = Boolean(goal && (goal.status === 'active' || goal.status === 'paused' || goal.status === 'budget-limited' || goal.status === 'guided'));
  const preciseActive = Boolean(chat?.precise?.enabled);

  // Plan 激活时沿用既有 M3-S2 Picker 与 #planTrigger 标识，保证所有既有交互与验收完全一致。
  if (planActive) {
    return <>
      <span className="cp-plan-sep" aria-hidden="true" />
      <Picker kind="plan" id="planTrigger" label="计划模式状态" hint={planReviewing ? '计划待审阅 · 点击打开或退出' : '计划模式 · 只读规划'}
        alignEnd menus={menus} triggerProps={{ 'data-plan-status': plan?.status }}
        trigger={<><Lightbulb className="cp-icon cp-plan-icon" aria-hidden="true" /><span className="cp-label">计划</span>{planReviewing && <span className="cp-plan-dot" aria-hidden="true" />}</>}>
        {(close) => <>
          <div className="cp-plan-pop-head">
            <strong>计划模式 · 只读规划</strong>
            <small>{plan?.planModelActive && plan.planModel ? `临时模型 @plan · ${plan.planModel.modelName || plan.planModel.modelId}` : (plan?.planFilePath || '只读调研并起草计划')}</small>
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

  const modeKind = goalActive
    ? (goal!.status === 'guided' ? 'guided' : goal!.status === 'paused' ? 'goal-paused' : goal!.status === 'budget-limited' ? 'goal-limited' : 'goal')
    : preciseActive ? 'precise' : 'idle';

  const triggerText = goalActive
    ? (goal!.status === 'guided'
      ? '引导目标 · 访谈中'
      : `${goal!.status === 'paused' ? '目标暂停' : goal!.status === 'budget-limited' ? '目标达预算' : '目标中'} · ${goal!.turns}轮 · ${formatCompactTokens(goal!.tokensUsed)}`)
    : preciseActive ? '精准' : '目标';

  const triggerIcon = modeKind === 'guided' ? <Compass className="cp-icon" aria-hidden="true" />
    : modeKind === 'precise' ? <Crosshair className="cp-icon" aria-hidden="true" />
    : <Target className="cp-icon" aria-hidden="true" />;

  const budgetPct = goal?.tokenBudget && goal.tokenBudget > 0
    ? Math.min(100, Math.round((goal.tokensUsed / goal.tokenBudget) * 100))
    : undefined;

  return <>
    <span className="cp-plan-sep" aria-hidden="true" />
    <Popover.Root open={open} onOpenChange={next => { setOpen(next); if (!next) setDropConfirm(false); }}>
      <Popover.Trigger asChild>
        <button type="button" id="modeTrigger" className="cp-control wf-mode-trigger"
          data-mode-kind={modeKind} aria-label="自主运行模式" aria-expanded={open}
          title={goalActive ? '点击查看目标详情与控制' : preciseActive ? '精准模式已激活 · 点击查看或退出' : '选择目标或精准模式'}>
          {triggerIcon}
          <span className="cp-label">{triggerText}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="wf-mode-pop" side="top" align="end" sideOffset={8} collisionPadding={10} data-mode-popover={modeKind}>
          {goalActive && goal && goal.status !== 'guided' && <>
            <div className="wf-pop-head">
              <strong>目标自治详情</strong>
              <span className="wf-pop-pill" data-tone={goal.status === 'active' ? undefined : 'warn'}>
                {goal.status === 'active' ? '运行中' : goal.status === 'paused' ? '已暂停' : '已达预算'}
              </span>
            </div>
            {goal.objective && <div className="wf-pop-objective">{goal.objective}</div>}
            <div className="wf-pop-metrics">
              <div className="wf-pop-metric"><span>已执行轮次</span><strong>第 {goal.turns} 轮</strong></div>
              <div className="wf-pop-metric">
                <span>{goal.tokenBudget ? '词元消耗 / 预算' : '词元消耗'}</span>
                <strong>{formatCompactTokens(goal.tokensUsed)}{goal.tokenBudget ? ` / ${formatCompactTokens(goal.tokenBudget)}` : ''}</strong>
              </div>
            </div>
            {budgetPct !== undefined && <div className="wf-pop-bar"><div className="wf-pop-bar-fill" style={{ width: `${budgetPct}%` }} /></div>}
            <div className="wf-pop-actions">
              <button type="button" className="wf-pop-btn" data-goal-toggle-pause=""
                onClick={() => {
                  const wb = useWorkbench.getState();
                  void (goal.status === 'active' ? wb.goalPause() : wb.goalResume());
                  setOpen(false);
                }}>{goal.status === 'active' ? '暂停目标' : '继续目标'}</button>
              {dropConfirm ? (
                <button type="button" className="wf-pop-btn danger" data-goal-confirm-drop=""
                  onClick={() => { void useWorkbench.getState().goalDrop(); setOpen(false); setDropConfirm(false); }}>确认放弃</button>
              ) : (
                <button type="button" className="wf-pop-btn danger" data-goal-ask-drop=""
                  onClick={() => setDropConfirm(true)}>放弃目标</button>
              )}
            </div>
          </>}

          {goalActive && goal?.status === 'guided' && <>
            <div className="wf-pop-head">
              <strong>引导目标</strong>
              <span className="wf-pop-pill" data-tone="violet">访谈中</span>
            </div>
            <div className="wf-pop-objective">助手正在澄清目标边界与验收标准，确认后将自动建立正式自治目标。</div>
            <div className="wf-pop-actions">
              <button type="button" className="wf-pop-btn danger" data-goal-exit-guided=""
                onClick={() => { void useWorkbench.getState().goalDrop(); setOpen(false); }}>退出引导</button>
            </div>
          </>}

          {!goalActive && preciseActive && <>
            <div className="wf-pop-head">
              <strong>精准模式</strong>
              <span className="wf-pop-pill" data-tone="cyan">已激活</span>
            </div>
            <div className="wf-pop-objective">每轮结束前由裁判模型自动复核是否完整达成要求，单轮最多自动纠偏 3 次。</div>
            <div className="wf-pop-actions">
              <button type="button" className="wf-pop-btn" onClick={() => { setOpen(false); onPrefillSlash('/goal '); }}>切至目标</button>
              <button type="button" className="wf-pop-btn danger" data-precise-exit=""
                onClick={() => { void useWorkbench.getState().preciseToggle(false); setOpen(false); }}>退出精准</button>
            </div>
          </>}

          {!goalActive && !preciseActive && <>
            <div className="cp-plan-pop-head" style={{ marginBottom: 0 }}>
              <strong>自主运行模式（互斥）</strong>
              <small>目标 / 精准 / 计划 三者互斥，切换自动退出旧模式</small>
            </div>
            <Choice value="goal" label="开启目标模式" icon={Target} subtitle="持续推进并自动续跑（/goal）"
              onChoose={() => { setOpen(false); onPrefillSlash('/goal '); }} />
            <Choice value="guided" label="开启引导目标（先访谈）" icon={Compass} subtitle="先澄清边界，确认后自动建目标（/guided-goal）"
              onChoose={() => { setOpen(false); onPrefillSlash('/guided-goal '); }} />
            <Choice value="precise" label="开启精准模式" icon={Crosshair} subtitle="裁判自动复核纠偏，最多 3 次（/precise）"
              onChoose={() => { setOpen(false); void useWorkbench.getState().preciseToggle(true); }} />
          </>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </>;
}
