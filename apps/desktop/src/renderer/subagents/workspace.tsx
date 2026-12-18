/** 会话级协作栏协调显式导航、焦点、阅读位置和真实定向命令。 */
import { ArrowLeft, Maximize2, Minimize2, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore,
  type ComponentType, type ReactNode } from 'react';
import { Composer } from '../composer';
import { ReviewAccess } from '../review/open';
import { FileLinkSession } from '../components/markdown/file-links';
import { Dialog, message, Tooltip } from '../components/ui';
import { JobDrawer, JobSummary, useJobPanel } from '../jobs';
import type { Chat, Turn } from '../model';
import { effortLabels } from '../model-options';
import { AgentSummary, SessionOverview } from '../overview';
import { OverviewLaunchers, WorkspaceToolDrawers } from '../overview/launchers';
import { useWorkspaceNavigation } from '../overview/use-navigation';
import { ReviewDrawer, ReviewSummary, useReviewPanel } from '../review';
import { PlanDrawer, PlanSummary } from '../plan';
import { TerminalDrawer, TerminalOverviewSection, useTerminalStore } from '../terminal';
import { GoalOverviewSection } from '../workflow/goal-overview';
import { ScheduleOverviewSection } from '../workflow/schedule-overview';
import { useWorkbench } from '../store';
import { elapsed } from '../stream/tool-data';
import type { TurnViewState } from '../stream/tool-group';
import { AgentAvatar } from './avatar';
import { AgentCommands } from './commands';
import { SubagentContext } from './context';
import { agentIntent, agentKey, collaboration, controlTarget, descendants, isActiveAgent, requestFor, statusText, type AgentView } from './model';
import { AgentDetail, AgentTree } from './rail';
import {
  SA_COMPOSER_FACTS, SA_COMPOSER_MODEL, SA_COMPOSER_PARENT, SA_COMPOSER_STATUS,
  SA_CONFIRM, SA_CONFIRM_ACTIONS, SA_CONFIRM_BTN, SA_CONFIRM_DANGER, SA_CONFIRM_DESC, SA_CONFIRM_OVERLAY, SA_CONFIRM_TITLE,
  SA_ICON, SA_MAIN, SA_PANE_HEADER, SA_PANE_HEADING, SA_PANE_INTENT, SA_PANE_TITLE, SA_RAIL_SCROLL, SA_WORKSPACE,
} from './styles';

interface RailMemory {
  /** 上次打开的区域；未打开时为空。 */ pane?: 'list' | 'detail';
  /** 上次查看的实例。 */ selected?: string;
  /** 是否处于通栏详情。 */ expanded: boolean;
  /** 各实例已阅的最新事件。 */ read: Map<string, string>;
  /** 列表树的手动开合。 */ branches: Map<string, boolean>;
  /** 各详情独立的流式与折叠状态。 */ detail: Map<string, TurnViewState>;
  /** 列表和各详情独立的阅读位置。 */ positions: Map<string, { /** 顶部偏移。 */ top: number; /** 是否正跟随尾部。 */ follow: boolean }>;
  /** 跨视图保留每个实例的草稿和原生命令状态。 */ commands: AgentCommands;
  /** 最近已自动展开的计划抽屉序号，避免切回会话重复弹出。 */ planSeq: number;
  /** 最近已自动展开的终端抽屉序号，避免切回会话重复弹出。 */ termSeq: number;
}

const sessions = new Map<string, RailMemory>();
const noTurns: Turn[] = [];

function RailScroll({ children, memory, identity, latest, markRead }: {
  /** 当前列表或详情。 */ children: ReactNode;
  /** 会话内的读位置。 */ memory: RailMemory;
  /** 列表或单个实例。 */ identity: string;
  /** 最新事实可能增加内容高度。 */ latest?: Turn;
  /** 用户实际看到尾项后才清除未读。 */ markRead?: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [position] = useState(() => {
    const saved = memory.positions.get(identity) ?? { top: 0, follow: false };
    memory.positions.set(identity, saved);
    return saved;
  });
  const report = useCallback(() => {
    const field = area.current;
    if (!field?.clientHeight) return;
    position.top = field.scrollTop;
    position.follow = field.scrollHeight - position.top - field.clientHeight <= 5;
    if (position.follow) markRead?.();
  }, [position, markRead]);
  useLayoutEffect(() => { area.current!.scrollTop = position.top; }, [position]);
  useLayoutEffect(() => {
    const field = area.current!;
    if (position.follow && identity !== 'list') field.scrollTop = field.scrollHeight;
    report();
  }, [position, identity, report, latest]);
  useEffect(() => {
    const observer = new ResizeObserver(report);
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, [report]);
  return <div className={SA_RAIL_SCROLL} ref={area} tabIndex={0} aria-label={identity === 'list' ? '子代理列表' : '子代理对话记录'}
    onScroll={report}>{children}</div>;
}

function useNow(enabled: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [enabled]);
  return now;
}

function StopDialog({ count, agent, valid, close, stop, restore }: {
  /** 用户明确选中的代理。 */ agent?: AgentView;
  /** 可受影响的活跃下级数。 */ count: number;
  /** 等待用户确认时实例仍可停止。 */ valid: boolean;
  /** 不发出停止命令。 */ close(): void;
  /** 只停止指定的实例。 */ stop(): void;
  /** 恢复打开弹窗时的焦点。 */ restore(): void;
}) {
  const fallback = useRef<HTMLButtonElement>(null);
  return <Dialog.Root open={Boolean(agent)} onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={SA_CONFIRM_OVERLAY} />
      <Dialog.Content className={SA_CONFIRM} onOpenAutoFocus={event => {
        event.preventDefault();
        fallback.current?.focus();
      }} onCloseAutoFocus={event => {
        event.preventDefault();
        restore();
      }}>
        <Dialog.Title className={SA_CONFIRM_TITLE}>停止此代理</Dialog.Title>
        <Dialog.Description className={SA_CONFIRM_DESC}>{valid
          ? `「${agent?.name}」还有 ${count} 个活跃下级。停止可能中断它负责的任务；不会向其他代理发送停止请求。`
          : '此代理的控制状态已变化，当前不能停止。'}</Dialog.Description>
        <div className={SA_CONFIRM_ACTIONS}><button ref={fallback} type="button" className={SA_CONFIRM_BTN} onClick={close}>取消</button>
          <button type="button" disabled={!valid} className={SA_CONFIRM_DANGER} onClick={stop}>确认停止</button></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** 主对话始终保留挂载，放大和窄窗覆盖不压缩或替换主输入器。 */
export function SubagentWorkspace({ chat, children, FilePane }: {
  /** 当前可见会话。 */ chat: Chat;
  /** 主对话与共享审批入口。 */ children: ReactNode;
  /** 文件预览在任一右栏打开时覆盖工作区，而非挤成三列。 */ FilePane: ComponentType<{ /** 是否与右栏并存。 */ cover: boolean }>;
}) {
  const rerender = useReducer(n => n + 1, 0)[1];
  const [memory] = useState<RailMemory>(() => {
    const saved = sessions.get(chat.id);
    if (saved) return saved;
    const created: RailMemory = {
      expanded: false, read: new Map(), branches: new Map(), detail: new Map(), positions: new Map(), planSeq: 0, termSeq: 0,
      commands: new AgentCommands(() => {
        const state = useWorkbench.getState();
        return state.active === chat.id ? state.chats.find(item => item.id === chat.id) : undefined;
      }, (id, epoch, command) => useWorkbench.getState().client.host.controlSubagent(id, epoch, command)),
    };
    sessions.set(chat.id, created);
    return created;
  });
  useSyncExternalStore(memory.commands.subscribe, memory.commands.snapshot);
  const pendingRevision = memory.commands.pendingState();
  const panel = useRef<HTMLElement>(null);
  const confirmOpener = useRef<HTMLElement | null>(null);
  const refocus = useRef<'open' | 'list' | 'approval' | null>(null);
  const [confirm, setConfirm] = useState<string>();
  const previewing = useWorkbench(state => Boolean(state.preview));
  const reading = useWorkbench(state => state.foreground && !state.modal && !state.preview);
  const turns = chat.turns ?? noTurns;
  const view = useMemo(() => collaboration(turns), [turns]);
  const selected = memory.selected ? view.agents.get(memory.selected) : undefined;
  const workspace = useWorkspaceNavigation(memory.pane ? 'subagent' : undefined, memory.expanded, reading);
  const { root, trigger, drawer, open: openDrawer, close: closeDrawer, expand: expandDrawer } = workspace;
  const pane = drawer === 'subagent' && view.agents.size ? memory.pane === 'detail' && selected ? 'detail' : 'list' : undefined;
  const expanded = pane === 'detail' && workspace.expanded;
  const covered = drawer === 'subagent' ? Boolean(pane && (workspace.narrow || expanded)) : workspace.covered;
  const jobs = useJobPanel(chat, workspace.display, {
    open: drawer === 'jobs',
    onOpen: source => openDrawer('jobs', source),
    onClose: () => closeDrawer('jobs'),
    onExpand: value => expandDrawer('jobs', value),
  });
  const foreground = useWorkbench(state => state.foreground);
  const client = useWorkbench(state => state.client);
  const review = useReviewPanel(chat, {
    open: drawer === 'review',
    onOpen: source => openDrawer('review', source),
    onClose: () => closeDrawer('review'),
    onExpand: value => expandDrawer('review', value),
    workspace: client.workspace,
    foreground,
  });
  const planAvailable = Boolean(chat.plan && (chat.plan.status !== 'inactive' || chat.plan.approvedPlanFilePath));
  const termOpenSeq = useTerminalStore(s => s.sessions[chat.id]?.openSeq ?? 0);
  // 概览常驻「终端」入口，任意会话（含冷态与空白会话）都可展开概览。
  const overviewAvailable = !previewing;
  let liveClock = pane === 'detail' && selected !== undefined && isActiveAgent(selected);
  if (pane === 'list') for (const agent of view.agents.values()) {
    if (isActiveAgent(agent)) {
      liveClock = true;
      break;
    }
  }
  const now = useNow(liveClock);
  const selectedTurn = selected && turns.find(turn => turn.id === selected.viewTurn);
  const attention = selected?.attention;
  const markRead = useCallback(() => {
    if (!reading || pane !== 'detail' || !selected || !attention || selected.replayed || memory.read.get(selected.key) === attention) return;
    memory.read.set(selected.key, attention);
    rerender();
  }, [reading, pane, selected, attention, memory, rerender]);
  useLayoutEffect(() => {
    if (drawer !== 'subagent') {
      memory.pane = undefined;
      memory.expanded = false;
    } else if (chat.turns && !view.agents.size) closeDrawer('subagent', false);
    if (drawer === 'plan' && !planAvailable) closeDrawer('plan', false);
  }, [chat.turns, closeDrawer, drawer, memory, planAvailable, view.agents.size]);
  useEffect(() => {
    const seq = chat.planDrawerSeq ?? 0;
    if (seq > memory.planSeq && planAvailable) {
      memory.planSeq = seq;
      openDrawer('plan');
    }
  }, [chat.planDrawerSeq, memory, openDrawer, planAvailable]);
  useEffect(() => {
    if (termOpenSeq > memory.termSeq) {
      memory.termSeq = termOpenSeq;
      openDrawer('terminal');
    }
  }, [memory, openDrawer, termOpenSeq]);
  useEffect(() => {
    const items = jobs.services?.status === 'ready' ? jobs.services.items : [];
    useTerminalStore.getState().syncServices(chat.id, items);
  }, [chat.id, jobs.services]);
  useEffect(() => {
    const onToggle = () => {
      if (drawer === 'terminal') {
        closeDrawer('terminal');
        return;
      }
      const tabs = useTerminalStore.getState().sessions[chat.id]?.tabs ?? [];
      if (tabs.length) openDrawer('terminal');
      else void useTerminalStore.getState().openNewLocal(client, chat.id, chat.cwd);
    };
    window.addEventListener('omp:toggle-terminal', onToggle);
    return () => window.removeEventListener('omp:toggle-terminal', onToggle);
  }, [chat.cwd, chat.id, client, closeDrawer, drawer, openDrawer]);
  useLayoutEffect(() => {
    const destination = refocus.current;
    if (!destination) return;
    refocus.current = null;
    if (destination === 'approval') {
      const dock = root.current?.querySelector<HTMLElement>('#dockRequest:not([hidden])');
      dock?.scrollIntoView({ block: 'nearest' });
      (dock?.querySelector<HTMLElement>('form') ?? dock ?? trigger.current)?.focus({ preventScroll: true });
    } else if (destination === 'list') {
      const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('.sa-tree-agent');
      if (buttons && selected) for (const button of buttons) {
        const row = button.closest<HTMLElement>('[data-subagent-id]')?.dataset;
        if (row?.subagentId && row.subagentTurn && agentKey(row.subagentTurn, row.subagentId) === selected.key) {
          button.focus({ preventScroll: true });
          if (document.activeElement === button) return;
          break;
        }
      }
      panel.current?.querySelector<HTMLButtonElement>('.sa-icon')?.focus({ preventScroll: true });
    } else panel.current?.querySelector<HTMLButtonElement>('.sa-icon')?.focus({ preventScroll: true });
  });

  const open = useCallback((key: string, source: HTMLElement) => {
    memory.pane = 'detail';
    memory.selected = key;
    openDrawer('subagent', source);
    refocus.current = 'open';
    rerender();
  }, [memory, openDrawer, rerender]);
  const stopping = useCallback((agent: AgentView) => agent.status === 'stopping' ||
    (isActiveAgent(agent) && memory.commands.action(agent.key) === 'stop'), [memory]);
  const navigation = useMemo(() => ({ view, open, stopping, covered }), [view, open, stopping, covered, pendingRevision]);

  function expandAgent(value: boolean) {
    memory.expanded = value;
    expandDrawer('subagent', value);
  }

  function showList(source?: HTMLButtonElement) {
    memory.pane = 'list';
    expandAgent(false);
    refocus.current = source ? 'open' : 'list';
    if (source) openDrawer('subagent', source);
    rerender();
  }

  const locateApproval = useCallback(() => {
    refocus.current = 'approval';
    closeDrawer('subagent', false);
  }, [closeDrawer]);

  async function run(agent: AgentView, action: 'send' | 'stop') {
    const result = await memory.commands.run(agent.key, action);
    if (useWorkbench.getState().active !== chat.id) return;
    if (result === 'rejected') message.warning(action === 'send' ? '补充未送达，已保留草稿' : '停止未受理，请查看代理状态');
  }

  const confirmAgent = confirm ? view.agents.get(confirm) : undefined;
  const controls = selected && controlTarget(chat, selected) !== undefined;
  const selectedPending = selected && requestFor(chat.requests, selected);
  const showingStop = selected && stopping(selected);
  const detailMemory = selected && (memory.detail.get(selected.key) ?? {
    live: !selected.replayed, groups: new Map(), readBundles: new Map(), disclosures: new Map(), offsets: new Map(),
  });
  if (selected && detailMemory && !memory.detail.has(selected.key)) memory.detail.set(selected.key, detailMemory);
  const detailIntent = pane === 'detail' && selected ? agentIntent(selected) : undefined;

  return <SubagentContext.Provider value={navigation}>
    <div className={SA_WORKSPACE} ref={root} data-workspace-layout={workspace.narrow ? 'narrow' : 'wide'}
      data-workspace-drawer={drawer} data-workspace-covered={covered || undefined}
      data-subagent-covered={pane && covered ? 'true' : undefined}>
      <div className={SA_MAIN} inert={covered} data-overview-side={overviewAvailable && workspace.overview && !drawer || undefined}>
        {overviewAvailable && <SessionOverview shown={workspace.overview} trigger={trigger} show={workspace.showOverview}>
          {planAvailable && chat.plan && <PlanSummary plan={chat.plan} onOpen={source => openDrawer('plan', source)} />}
          <ReviewSummary panel={review} />
          <OverviewLaunchers open={openDrawer}>
            <TerminalOverviewSection chat={chat} services={jobs.services} onOpenTerminal={source => openDrawer('terminal', source)}
              onServiceStopped={jobs.refreshServices} />
          </OverviewLaunchers>
          <GoalOverviewSection chat={chat} />
          <ScheduleOverviewSection chat={chat} />
          {view.agents.size > 0 && <AgentSummary view={view} requests={chat.requests} read={memory.read} stopping={stopping}
            pane={Boolean(pane)} openList={showList} open={open} />}
          {jobs.available && <JobSummary panel={jobs} hideServices />}
        </SessionOverview>}
        <ReviewAccess.Provider value={review.reveal}>{children}</ReviewAccess.Provider>
      </div>
      {pane && <aside ref={panel} id="subagentRail" aria-label="子代理动态" className="sa-pane sa-workspace-drawer" data-subagent-pane={pane}
        data-expanded={expanded || undefined} data-subagent-expanded={String(expanded)}
        data-subagent-selected={pane === 'detail' ? selected?.id : undefined}
        data-subagent-status={pane === 'detail' ? showingStop ? 'stopping' : selected?.status : undefined}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (expanded) expandAgent(false);
          else if (pane === 'detail') showList();
          else closeDrawer('subagent');
        }}>
        <header className={SA_PANE_HEADER}>
          {pane === 'detail' && <Tooltip text="返回子代理列表"><button type="button" className={SA_ICON} aria-label="返回子代理列表"
            onClick={() => showList()}><ArrowLeft size={17} /></button></Tooltip>}
          {pane === 'detail' && <AgentAvatar avatar={selected?.avatar} size={28} active={Boolean(selected && isActiveAgent(selected))} />}
          <div className={SA_PANE_TITLE}>
            <h2 className={SA_PANE_HEADING} title={pane === 'detail' ? selected?.name : undefined}>{pane === 'detail' ? selected?.name : '子代理'}</h2>
            {detailIntent && <p className={SA_PANE_INTENT} title={detailIntent}>{detailIntent}</p>}
          </div>
          {pane === 'detail' && <Tooltip text={expanded ? '还原动态' : '放大动态'}><button type="button" className={SA_ICON}
            aria-label={expanded ? '还原动态' : '放大动态'} onClick={() => expandAgent(!expanded)}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button></Tooltip>}
          <Tooltip text="收起子代理"><button type="button" className={SA_ICON} aria-label="收起子代理" onClick={() => closeDrawer('subagent')}><X size={17} /></button></Tooltip>
        </header>
        {pane === 'list' ? <RailScroll key="list" memory={memory} identity="list"><AgentTree chat={chat} view={view}
          branches={memory.branches} read={memory.read} open={open} stopping={stopping} now={now} /></RailScroll>
          : selected && selectedTurn && detailMemory && <>
            <RailScroll key={selected.key} memory={memory} identity={selected.key} latest={selectedTurn} markRead={markRead}>
              <FileLinkSession chat={chat}><AgentDetail agent={selected} turn={selectedTurn} memory={detailMemory}
                expanded={expanded} chat={chat} locate={locateApproval} /></FileLinkSession>
            </RailScroll>
            <Composer target={{ key: selected.key, draft: memory.commands.draft(selected.key), readOnly: !controls || Boolean(showingStop),
              busy: Boolean(memory.commands.action(selected.key)), stopping: Boolean(showingStop),
              edit: patch => memory.commands.edit(selected.key, patch),
              send: () => void run(selected, 'send'), stop: () => {
                if (descendants(view, selected).length) {
                  confirmOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                  setConfirm(selected.key);
                } else void run(selected, 'stop');
              },
              status: <div className={SA_COMPOSER_FACTS}>
                <span className={SA_COMPOSER_MODEL} title={selected.model} data-subagent-model={selected.model}>{selected.model ?? '未记录模型'}</span>
                {selected.effort && <span className="whitespace-nowrap" data-subagent-effort={selected.effort}>思考：{effortLabels.get(selected.effort) ?? '自定义'}</span>}
                {selected.started !== undefined && selected.status !== 'unrecorded' &&
                  <time className="whitespace-nowrap tabular-nums">{elapsed(selected.started, selected.ended ?? Math.max(selected.started, now))}</time>}
                <span className={SA_COMPOSER_STATUS} data-event-status={showingStop ? 'stopping' : selectedPending ? 'approval' : selected.status}>
                  {showingStop ? '停止中' : selectedPending ? '等待确认' : statusText[selected.status]}</span>
                {!controls && !showingStop && <span>只读</span>}
                {selected.parent && <span className={SA_COMPOSER_PARENT}>上级：{view.agents.get(selected.parent)?.name ?? '代理'}</span>}
              </div>,
            }} />
          </>}
      </aside>}
      {jobs.open && <JobDrawer panel={jobs} />}
      {review.open && <ReviewDrawer panel={review} />}
      {drawer === 'plan' && planAvailable && <PlanDrawer chat={chat} expanded={workspace.expanded}
        onExpand={value => expandDrawer('plan', value)} onClose={() => closeDrawer('plan')} />}
      {drawer === 'terminal' && <TerminalDrawer chat={chat} expanded={workspace.expanded}
        onExpand={value => expandDrawer('terminal', value)} onClose={() => closeDrawer('terminal')}
        onServiceStopped={jobs.refreshServices} />}
      <WorkspaceToolDrawers chat={chat} drawer={drawer} expanded={workspace.expanded} onExpand={expandDrawer} onClose={closeDrawer} />
      <FilePane cover={Boolean(drawer)} />
      <StopDialog agent={confirmAgent} count={confirmAgent ? descendants(view, confirmAgent).length : 0}
        valid={Boolean(confirmAgent && controlTarget(chat, confirmAgent) !== undefined)}
        restore={() => {
          const caller = confirmOpener.current;
          const area = panel.current;
          const focus = caller && area?.contains(caller) && !caller.matches(':disabled') ? caller
            : area?.querySelector<HTMLTextAreaElement>('#subagentInput');
          focus?.focus();
        }} close={() => setConfirm(undefined)} stop={() => {
          setConfirm(undefined);
          if (confirmAgent) void run(confirmAgent, 'stop');
        }} />
    </div>
  </SubagentContext.Provider>;
}
