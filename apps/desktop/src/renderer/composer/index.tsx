/** 欢迎页与会话共用正文、附件和原位主按钮；所有待发内容来自当前草稿。 */
import { LockKeyhole, ShieldCheck, Terminal } from 'lucide-react';
import { ModeCapsule } from '../workflow/mode-capsule';
import { PauseToggleButton } from '../workflow/pause-bar';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { LoadingState, message } from '../components/ui';
import { localIntent } from '../runtime/input';
import { canStopAdvisor } from '../runtime/advisors';
import { runningConfigDiff } from '../runtime/model-switch';
import { effectivePlanDraft, resolvePlanComposerModel } from '../runtime/plan-model';
import { useInputActions } from './actions';
import { useAttachments } from './attachments';
import type { Draft, Permission } from '../model';
import { withViewTransition } from '../lib/view-transition';
import { useWorkbench } from '../store';
import { ContextPicker } from './context';
import { ModelPicker } from './models';
import { Choice, Down, Picker } from './picker';
import type { PickerKind } from './picker';
import { ComposerFrame } from './frame';
import { useDraftEditor } from './use-draft-editor';
import { Targets } from './targets';
import { RunningSubagentsBar } from '../subagents/running-bar';
import {
  cpIconClass,
  cpLabelClass,
  cpLocalHintClass,
  cpLocalHintStrongClass,
  cpSpaceClass,
  cpWrapAgentClass,
  cpWrapMainClass,
} from './composer.styles';

const permissions = {
  'always-ask-cached': { name: '请求批准', icon: LockKeyhole, hint: '未获授权的操作先询问' },
  yolo: { name: '免审批', icon: ShieldCheck, hint: '通常可写文件、运行命令' },
} as const;
const permissionOrder: Permission[] = ['always-ask-cached', 'yolo'];

const actions = { send: '发送', stop: '停止本轮', steer: '插话', followUp: '排队发送' } as const;
const hasContent = (draft: Draft) => Boolean(draft.text.trim() || draft.files.length);

export interface AgentComposerTarget {
  /** 当前显示的独立实例。 */ key: string;
  /** 属于这个实例的正文与选择区。 */ draft: Pick<Draft, 'text' | 'selection'>;
  /** 实例是否还可以接收控制。 */ readOnly: boolean;
  /** 当前动作正在等待回执。 */ busy: boolean;
  /** 此实例正在停止，按钮不可再次发起。 */ stopping?: boolean;
  /** 当前模型、状态、计时和归属。 */ status: ReactNode;
  /** 保存该实例的草稿。 */ edit(patch: Partial<Pick<Draft, 'text' | 'selection'>>): void;
  /** 发送定向补充。 */ send(): void;
  /** 请求停止此实例。 */ stop(): void;
}

/** 欢迎页、主对话和子代理对话均通过同一正式输入器。 */
export const Composer = memo(function Composer({ target }: { /** 定向输入目标；主对话省略。 */ target?: AgentComposerTarget } = {}) {
  return target ? <AgentComposer target={target} /> : <MainComposer />;
});

function AgentComposer({ target }: { /** 实例隔离的输入器。 */ target: AgentComposerTarget }) {
  const sendKey = useWorkbench(state => state.prefs.sendKey);
  const input = useRef<HTMLTextAreaElement>(null);
  const { key, draft, readOnly, busy, stopping, status, send, stop, edit } = target;
  useLayoutEffect(() => {
    const field = input.current;
    if (field) field.setSelectionRange(...(draft.selection ?? [field.value.length, field.value.length, 'none']));
  }, [key]);
  const action = stopping || (!readOnly && !draft.text.trim()) ? 'stop' : 'send';
  return <div className={cpWrapAgentClass}>
    <ComposerFrame input={input} inputId="subagentInput" buttonId="subagentAction" draft={draft} readOnly={readOnly}
      sendKey={sendKey} action={action} allowed={!readOnly && !busy}
      hint={stopping ? '正在停止此代理' : action === 'stop' ? '停止此代理' : '发送给子代理'}
      placeholder={readOnly ? '仅查看动态' : '向此代理补充…'} label="给子代理的定向补充"
      localEscape edit={edit} execute={action === 'stop' ? stop : send} controls={status} />
  </div>;
}

function MainComposer() {
  const active = useWorkbench((state) => state.active);
  const draftCwd = useWorkbench((state) => state.project.cwd);
  const worktreeBusy = useWorkbench(state => state.worktreeBusy);
  const chat = useWorkbench(useShallow((state) => {
    const item = state.chats.find((entry) => entry.id === state.active);
    if (!item) return null;
    const turns = item.turns;
    const settled = turns?.at(item.running && turns.at(-1)?.ended === undefined ? -2 : -1);
    return {
      id: item.id,
      cwd: item.cwd,
      tabId: item.tab?.tabId,
      tabStatus: item.tab?.status,
      path: item.path,
      running: item.running,
      advisorActive: canStopAdvisor(item),
      runningConfig: item.runningConfig,
      blocked: item.blocked,
      editing: Boolean(item.editing),
      inShell: Boolean(item.running && turns?.at(-1)?.localShell),
      context: settled?.context,
      anchorId: settled?.anchorId,
      plan: item.plan,
      precise: item.precise,
      goal: item.goal,
      agentPause: item.agentPause,
    };
  }));
  const draft = useWorkbench((state) => state.chats.find((item) => item.id === state.active)?.draft ?? state.welcome);
  const models = useWorkbench((state) => state.models);
  const plan = chat?.plan;
  const planActive = Boolean(plan && plan.status !== 'inactive');
  const resolvedModel = resolvePlanComposerModel(models, draft, plan);
  const model = resolvedModel.model;
  const effectiveDraft = effectivePlanDraft(models, draft, plan);
  const sendKey = useWorkbench((state) => state.prefs.sendKey);
  const mode = useWorkbench((state) => state.prefs.mode);
  const input = useRef<HTMLTextAreaElement>(null);
  const cwd = chat?.cwd ?? draftCwd;
  const tabId = chat?.tabId;
  const sessionPath = chat?.path;
  const scope = useMemo(() => ({ cwd, tabId, sessionPath }), [cwd, tabId, sessionPath]);
  const editor = useDraftEditor(input, draft, JSON.stringify([active, cwd]));
  const attachments = useAttachments(input, draft, scope, editor);
  const completion = useInputActions(input, draft, scope, editor);
  const local = localIntent(draft.text);
  const slash = draft.text.trimStart().startsWith('/');
  const [menu, setMenu] = useState<PickerKind | null>(null);
  const menus = { current: menu, set: setMenu };
  const content = hasContent(draft);
  const goalCompose = useWorkbench(state => state.goalCompose === (state.active ?? ''));
  const inShell = Boolean(chat?.inShell);
  const effectiveMode = mode === 'steer' && runningConfigDiff(chat?.runningConfig, effectiveDraft) !== 'none' ? 'followUp' : mode;
  const action = !chat || chat.blocked ? 'send' : chat.running
    ? !inShell && content && !chat.editing ? effectiveMode : 'stop'
    : chat.advisorActive && !content ? 'stop' : 'send';
  const allowed = action === 'stop' || (!chat?.blocked && !chat?.editing && content && (Boolean(model) || slash || Boolean(local) || goalCompose));
  const hint = chat?.blocked ? '连接恢复后可发送' : action === 'stop' ? inShell ? '停止本地命令' : chat?.running ? actions.stop : '停止顾问审阅'
    : slash ? '执行快捷操作' : local ? '本地运行' : actions[action];
  const permission = permissions[draft.permission];
  const PermissionIcon = permission.icon;
  // 计费用量可能叠加了同一段前缀；窗口占用只使用同一模型最近一次 SDK 快照。
  const context = chat?.context;
  const usage = context && context.provider === model?.provider && context.modelId === model.id ? context : undefined;
  const limit = usage?.contextWindow || model?.contextWindow || 0;
  const source = usage?.categories && chat?.anchorId && chat.tabStatus === 'ready'
    ? { id: chat.id, anchorId: chat.anchorId } : undefined;

  useLayoutEffect(() => { setMenu(null); }, [active, draftCwd]);

  useEffect(() => {
    // 编辑卡、浮层、系统对话框和输入法优先处理 Escape。
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      const state = useWorkbench.getState();
      if (state.modal || document.querySelector('[role="dialog"], [role="menu"], :popover-open, [data-subagent-covered]')) return;
      const target = event.target;
      if (target instanceof Element && target !== input.current &&
          target.closest('input, textarea, select, [contenteditable=true], .dk-panels, [data-subagent-pane]')) return;
      const current = state.chats.find((item) => item.id === state.active);
      if (!current || current.blocked || (!current.running && !canStopAdvisor(current)) || (!current.editing && hasContent(current.draft))) return;
      event.preventDefault();
      state.stop();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);

  function execute() {
    if (!allowed) return;
    const state = useWorkbench.getState();
    if (state.active !== active) return;
    if (action === 'stop') {
      state.stop();
      return;
    }
    const text = draft.text.trim();
    if (state.goalCompose === (active ?? '') && !text.startsWith('/')) {
      if (draft.files.length) {
        message.warning('目标不能携带附件，请先移除附件');
        return;
      }
      if (!text) return;
      state.edit({ text: '', imageAnchors: undefined, selection: undefined });
      state.cancelGoalCompose();
      void state.goalCreate(text);
      return;
    }
    if (!active) withViewTransition(() => state.submit());
    else state.submit();
  }

  return <div className={cpWrapMainClass} aria-busy={worktreeBusy} {...worktreeBusy ? {} : attachments.drop}>
    {!active && <Targets menus={menus} />}
    {active && <RunningSubagentsBar />}
    <ComposerFrame input={input} inputId={active ? 'chatInput' : 'welcomeInput'}
      buttonId={active ? 'sendChatBtn' : 'welcomeSendBtn'} draft={draft} editor={editor} sendKey={sendKey}
      action={action} allowed={allowed && !worktreeBusy} readOnly={worktreeBusy} hint={worktreeBusy ? '工作树处理中' : hint}
      placeholder={goalCompose ? '描述要持续推进的目标…' : planActive ? '描述你的任务以生成计划…' : '描述你的任务…'} label="输入任务"
      extraAction={<PauseToggleButton chat={chat} />}
      execute={execute} edit={patch => {
        const state = useWorkbench.getState();
        if (state.active === active) state.edit(patch);
      }}
      files={<>{attachments.row}{completion.popup}
        {worktreeBusy && <div className={cpLocalHintClass}><LoadingState variant="compact" label="正在处理工作树…" /></div>}
        {local && <div className={cpLocalHintClass} data-local-hint={local}><Terminal size={14} aria-hidden="true" />
          <strong className={cpLocalHintStrongClass}>本地运行</strong><span>{local === 'private' ? '仅自己可见' : '结果会发给模型'}</span></div>}</>}
      editing={{ ...attachments.editing, onKeyDown: event => {
        attachments.editing.onKeyDown?.(event);
        if (!event.defaultPrevented) completion.onKeyDown(event);
        if (!event.defaultPrevented && !event.repeat && !event.nativeEvent.isComposing && event.shiftKey && event.key === 'Tab' && !menu && !completion.popup) {
          event.preventDefault();
          void useWorkbench.getState().planToggle();
        }
      } }}
      controls={<>
        {attachments.button}
        <ModelPicker model={model} choices={resolvedModel.choices} menus={menus}
          usingPlanRole={resolvedModel.usingPlanRole} manualPlanOverride={resolvedModel.manualOverride} />
        <div className={cpSpaceClass} />
        <Picker kind="permissions" id="permissionTrigger" label="选择权限" hint={permission.name} alignEnd menus={menus}
          trigger={<><PermissionIcon className={cpIconClass} aria-hidden="true" /><span className={cpLabelClass}>{permission.name}</span><Down /></>}>
          {(close) => permissionOrder.map((value) => {
            const item = permissions[value];
            return <Choice key={value} value={value} label={item.name}
              icon={item.icon} subtitle={item.hint} selected={value === draft.permission} onChoose={() => {
                useWorkbench.getState().edit({ permission: value });
                close();
              }} />;
          })}
        </Picker>
        <ModeCapsule chat={chat} menus={menus} tempModel={resolvedModel.manualOverride ? model : undefined} />
        <ContextPicker key={source ? `${source.id}:${source.anchorId}` : 'cold'} source={source}
          usage={usage} limit={limit} menus={menus} />
      </>} />
  </div>;
}
