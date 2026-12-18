/** 主输入器的本机命令只能运行明确映射的桌面动作，绝不交给 Worker 或模型解析。 */
import { message } from '../../components/ui';
import type { Workbench } from '../../model';
import { cropImageAnchors } from '../../runtime/input';
import { currentModel } from '../../model-options';
import { parseGoalBudgetInput } from '../../workflow/goal-budget-editor';
import { lookupSlash, type SlashDestination } from './catalog';

interface SlashHandlers {
  /** 打开实际目标；参数位置用于调整输入图片的坐标。 */ open(action: SlashDestination, argument: string, offset: number): boolean;
  /** 给出固定中文原因，避免回显命令参数或潜在机密。 */ warn(reason: string): void;
}

/** 只拦截正文开头的斜杠；所有未知命令和不支持的参数都在本机处理。 */
export function routeSlashCommand(text: string, attached: boolean, handlers: SlashHandlers): boolean {
  const command = text.trimStart();
  if (!command.startsWith('/')) return false;
  const raw = command.slice(1);
  const input = raw.trimEnd();
  if (!input) handlers.warn('请先选择一条本机命令。');
  else {
    const exact = lookupSlash(input);
    const split = input.search(/[\s:]/u);
    const entry = exact ?? lookupSlash(split < 0 ? input : input.slice(0, split));
    const rest = exact || split < 0 ? '' : input.slice(split + 1).trimStart();
    // 定时命令的换行边界不能被通用参数清理吞掉。
    const argument = entry?.name === 'schedule'
      ? raw.slice(split < 0 ? input.length : split).replace(/^:?[^\S\r\n\u2028\u2029]*/u, '')
      : rest.trimEnd();
    if (!entry) handlers.warn('未知命令，不会发送给模型。');
    else if (!entry.destination) handlers.warn('桌面版未启用此命令。');
    else if (attached && entry.name !== 'guided-goal') handlers.warn('本机命令不能带附件，请先移除附件或编辑正文。');
    else if (argument && !(
      entry.name === 'setup' && /^providers$/i.test(argument) ||
      entry.name === 'session' && /^info$/i.test(argument) ||
      entry.name === 'usage' && /^show$/i.test(argument) ||
      entry.name === 'goal' ||
      entry.name === 'guided-goal' ||
      entry.name === 'schedule' ||
      (entry.name === 'rename' || entry.name === 'wt' || entry.name === 'plan' || entry.name === 'precise') && !/[\r\n]/u.test(argument)
    )) handlers.warn('此命令不支持这些参数。');
    else if (entry.name === 'rename' && !argument) handlers.warn('请在命令后输入新的会话名称。');
    else if (!handlers.open(entry.destination, argument, text.length - command.length + 1 + input.length - argument.length)) {
      handlers.warn('当前没有可打开的目标。');
    }
  }
  return true;
}

function control(selector: string, afterOpen?: string): boolean {
  const button = document.querySelector<HTMLButtonElement>(selector);
  if (!button?.getClientRects().length || button.disabled || button.closest('[inert]')) return false;
  if (button.getAttribute('aria-expanded') !== 'true') button.click();
  if (afterOpen) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(afterOpen)?.click());
  return true;
}

function overview(destination: 'overview' | 'jobs' | 'hub' | 'schedule', state: Workbench): boolean {
  const toggle = document.querySelector<HTMLButtonElement>('[data-overview-toggle]');
  if (!state.active || !toggle || toggle.disabled || toggle.closest('[inert]')) return false;
  const openNow = () => {
    const section = document.querySelector<HTMLElement>('[data-session-overview]');
    const target = destination === 'hub' ? section?.querySelector<HTMLButtonElement>('.overview-roster') :
      destination === 'jobs' ? section?.querySelector<HTMLElement>('[data-job-summary]') :
      destination === 'schedule' ? (section?.querySelector<HTMLElement>('[data-schedule-summary]') ?? section) : section;
    if (!target || !target.isConnected || !target.getClientRects().length) return false;
    if (target instanceof HTMLButtonElement) {
      if (target.getAttribute('aria-expanded') !== 'true') target.click();
      return true;
    }
    const focus = destination === 'jobs' || destination === 'schedule' ? target.querySelector<HTMLElement>('summary, button') : toggle;
    focus?.focus({ preventScroll: true });
    if (destination === 'jobs' || destination === 'schedule') target.scrollIntoView({ block: 'nearest' });
    return true;
  };
  if (state.overviewOpen) return openNow();
  state.setOverviewOpen(true);
  requestAnimationFrame(() => { openNow(); });
  return true;
}

/** store 在模型、排队、会话注册之前调用；只清除已成功消费的命令草稿。 */
export function routeSlash(text: string, state: Workbench): boolean {
  const chat = state.chats.find(row => row.id === state.active);
  const draft = chat?.draft ?? state.welcome;
  return routeSlashCommand(text, draft.files.length > 0, {
    warn: reason => message.warning(reason),
    open(action, argument, offset) {
      const clear = () => state.edit({ text: '', selection: undefined });
      switch (action) {
        case 'general': case 'providers': case 'computer': case 'agents': case 'shortcuts': case 'search':
          state.show(action);
          break;
        case 'new':
          clear();
          state.newChat(chat ? { cwd: chat.cwd, name: chat.name } : state.project);
          requestAnimationFrame(() => document.getElementById('welcomeInput')?.focus({ preventScroll: true }));
          return true;
        case 'model':
          if (!control('#modelTrigger', state.models.length ? '#currentModel' : undefined)) return false;
          break;
        case 'effort':
          if (!currentModel(state.models, draft.model)?.efforts.length || !control('#modelTrigger')) return false;
          break;
        case 'context':
          if (!control('#contextTrigger')) return false;
          break;
        case 'worktrees':
          if (chat) {
            state.moveWorktree(argument || undefined);
            return true;
          }
          if (!state.repo || state.repo.unborn || !control('#branchTrigger')) return false;
          state.planWorktree(state.repo.head, argument || undefined);
          break;
        case 'project':
          if (!control('#projectTrigger')) return false;
          break;
        case 'overview': case 'jobs': case 'hub':
          if (!overview(action, state)) return false;
          break;
        case 'usage': {
          const pane = document.getElementById('quota-view');
          if (!pane) return false;
          if (!pane.matches(':popover-open')) pane.showPopover();
          pane.querySelector('button')?.focus({ preventScroll: true });
          break;
        }
        case 'fork': {
          const turn = chat?.turns?.findLast(row => row.anchorId && row.ended !== undefined);
          if (!turn || !(chat?.path || chat?.fork?.sourcePath)) return false;
          clear();
          state.fork(turn.id);
          requestAnimationFrame(() => document.getElementById('chatInput')?.focus({ preventScroll: true }));
          return true;
        }
        case 'copy': {
          const answer = chat?.turns?.findLast(row => row.ended !== undefined && row.blocks.some(block => block.kind === 'text'));
          if (!answer) return false;
          const prose = answer.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n');
          // 完成后可能已切换草稿；剪贴板操作不异步改写任何草稿，失败也可直接重试。
          void state.client.window.copyText(prose).then(
            () => message.success('已复制回复。'),
            () => message.warning('无法将回复写入剪贴板，请稍后重试。'),
          );
          return true;
        }
        case 'rename':
          if (!chat) return false;
          void state.manage(chat.id, 'rename', argument);
          break;
        case 'pin': case 'unpin':
          if (!chat) return false;
          if (action === 'pin' || chat.pinned) void state.manage(chat.id, 'pin');
          break;
        case 'plan':
          clear();
          void state.planToggle(argument || undefined);
          return true;
        case 'planReview':
          if (!chat?.plan || (chat.plan.status === 'inactive' && !chat.plan.approvedPlanFilePath)) return false;
          state.planOpenDrawer();
          break;
        case 'precise':
          clear();
          void state.preciseToggle(undefined, argument || undefined);
          return true;
        case 'goal': {
          clear();
          state.cancelGoalCompose();
          const arg = argument.trim();
          const budgetMatch = /^budget(?:\s+(.*))?$/is.exec(arg);
          const setMatch = /^set(?:\s+(.*))?$/is.exec(arg);
          if (!arg) void state.beginGoalCompose();
          else if (/^pause$/i.test(arg)) void state.goalPause();
          else if (/^resume$/i.test(arg)) void state.goalResume();
          else if (/^(drop|cancel|stop|exit)$/i.test(arg)) void state.goalDrop();
          else if (/^show$/i.test(arg)) state.goalShow();
          else if (budgetMatch) {
            const parsed = parseGoalBudgetInput(budgetMatch[1] ?? '');
            if (!parsed.ok) message.warning(parsed.error);
            else void state.goalBudget(parsed.value);
          } else if (setMatch) {
            const rest = (setMatch[1] ?? '').trim();
            if (rest) void state.goalCreate(rest);
            else void state.beginGoalCompose();
          } else void state.goalCreate(arg);
          return true;
        }
        case 'guidedGoal': {
          const files = draft.files.length ? draft.files : undefined;
          const imageAnchors = cropImageAnchors(draft.imageAnchors, offset, argument.length);
          state.edit({ text: '', files: [], imageAnchors: undefined, selection: undefined });
          void state.goalGuided(argument || undefined, files, imageAnchors);
          return true;
        }
        case 'pause':
          if (!chat) return false;
          clear();
          void state.pauseToggle();
          return true;
        case 'schedule': {
          const split = argument.search(/\s/u);
          const head = split < 0 ? argument : argument.slice(0, split);
          const body = split < 0 ? '' : argument.slice(split).trim();
          const cancel = /^cancel$/i.test(head);
          const list = /^list$/i.test(head);
          if (split === 0 || ((cancel || list) && /[\r\n\u2028\u2029]/u.test(argument))) {
            message.warning('只有新增定时任务的提示词可以跨行。');
            return true;
          }
          if (!head || list) {
            if (body) {
              message.warning('查看定时任务不需要额外参数。');
              return true;
            }
            if (!overview('schedule', state)) return false;
            break;
          }
          if (cancel) {
            const id = /^#?\d+$/u.test(body) ? Number(body.replace(/^#/u, '')) : 0;
            if (body !== 'all' && (!Number.isSafeInteger(id) || id <= 0)) {
              message.warning('请输入一个定时编号（如 3 或 #3），或用 all 取消全部。');
              return true;
            }
            if (!chat) return false;
            clear();
            void state.scheduleCancel(body === 'all' ? { all: true } : { id });
            return true;
          }
          if (!body) {
            message.warning('请输入时间与提示词，例如 /schedule 30m 运行全量测试');
            return true;
          }
          clear();
          void state.scheduleAdd(head, body);
          return true;
        }
      }
      clear();
      return true;
    },
  });
}
