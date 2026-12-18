/** 会话级协作工作区：统一协调概览浮层与右侧多标签抽屉（审阅/文件/终端/浏览器/插件/目标/计划/子代理/后台/预览）。 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { GoalHistoryItem } from '@omp-bot/protocol';
import { fileInfo } from '../components/markdown/syntax';
import { message } from '../components/ui';
import { JobSummary, useJobPanel } from '../jobs';
import type { Chat, Turn } from '../model';
import { AgentSummary, OverviewWorkspaceBanner, SessionOverview } from '../overview';
import { AdvisorOverview } from '../overview/advisors';
import { OverviewLaunchers } from '../overview/launchers';
import { isNarrowWorkspace, type WorkspaceDrawer } from '../overview/navigation';
import { PlanSummary } from '../plan';
import { ReviewSummary, useReviewPanel } from '../review';
import { ReviewAccess } from '../review/open';
import { RightDrawerContent } from '../right-drawer/content';
import { useDrawerFocus } from '../right-drawer/focus';
import { activeRightDrawerTab, previewTabKey, RIGHT_DRAWER_MAIN_MIN_WIDTH, type RightDrawerTab } from '../right-drawer/model';
import { RightDrawerShell } from '../right-drawer/shell';
import { selectChatRightDrawer, useRightDrawerStore } from '../right-drawer/store';
import type { QuickAddKind } from '../right-drawer/tab-bar';
import { useWorkbench } from '../store';
import { TerminalOverviewSection, useTerminalStore } from '../terminal';
import { GoalOverviewSection } from '../workflow/goal-overview';
import { goalTab } from '../workflow/goals';
import { ScheduleOverviewSection } from '../workflow/schedule-overview';
import { AgentCommands } from './commands';
import { SubagentContext } from './context';
import { collaboration, controlTarget, descendants, isActiveAgent, type AgentView } from './model';
import type { SubagentRailMemory } from './pane';
import { SubagentStopDialog } from './stop-dialog';
import { SA_MAIN, SA_WORKSPACE } from './styles';

const sessions = new Map<string, SubagentRailMemory>();
const noTurns: Turn[] = [];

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

/** 主对话始终保留挂载，所有右侧入口均以 Tab 形式汇入统一右侧抽屉。 */
export function SubagentWorkspace({ chat, children }: {
  /** 当前可见会话。 */ chat: Chat;
  /** 主对话与共享审批入口。 */ children: ReactNode;
}) {
  const rerender = useReducer(n => n + 1, 0)[1];
  const [memory] = useState<SubagentRailMemory>(() => {
    const saved = sessions.get(chat.id);
    if (saved) return saved;
    const created: SubagentRailMemory = {
      read: new Map(), branches: new Map(), detail: new Map(), positions: new Map(), planSeq: 0, termSeq: 0,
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

  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const confirmOpener = useRef<HTMLElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState<string>();

  const client = useWorkbench(state => state.client);
  const foreground = useWorkbench(state => state.foreground);
  const overviewOpen = useWorkbench(state => state.overviewOpen);
  const setOverviewOpen = useWorkbench(state => state.setOverviewOpen);
  const pendingPreview = useWorkbench(state => state.preview);
  const reading = useWorkbench(state => state.foreground && !state.modal);

  const drawerState = useRightDrawerStore(state => selectChatRightDrawer(state, chat.id));
  const preferredWidth = useRightDrawerStore(state => state.width);
  const activeTab = activeRightDrawerTab(drawerState);
  const reviewOpener = useDrawerFocus(root, chat.id, activeTab);
  const drawerOpen = Boolean(activeTab);
  const expanded = drawerState.expanded;
  const covered = Boolean(drawerOpen && (narrow || expanded));
  const overviewShown = !covered && overviewOpen;
  const overviewFloating = overviewShown && drawerOpen;

  const turns = chat.turns ?? noTurns;
  const view = useMemo(() => collaboration(turns), [turns]);
  const planAvailable = Boolean(chat.plan && (chat.plan.status !== 'inactive' || chat.plan.approvedPlanFilePath));
  const termOpenSeq = useTerminalStore(s => s.sessions[chat.id]?.openSeq ?? 0);
  const termTabs = useTerminalStore(s => s.sessions[chat.id]?.tabs);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    element.style.setProperty('--split-main-min', `${RIGHT_DRAWER_MAIN_MIN_WIDTH}px`);
    // 左锚取整个工作区的宽度，开抽屉时主列变窄也不用重测。
    const measure = (width: number) => {
      element.style.setProperty('--workspace-inline-size', `${width}px`);
      setNarrow(isNarrowWorkspace(width));
    };
    measure(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const openTab = useCallback((tab: RightDrawerTab) => {
    useRightDrawerStore.getState().openTab(chat.id, tab);
  }, [chat.id]);

  const closeDrawer = useCallback(() => {
    useRightDrawerStore.getState().setOpen(chat.id, false);
  }, [chat.id]);

  const openWorkspaceEntry = useCallback((kind: WorkspaceDrawer) => {
    switch (kind) {
      case 'review': openTab({ id: 'review', kind: 'review', title: '改动审阅' }); break;
      case 'files': openTab({ id: 'files', kind: 'files', title: '文件' }); break;
      case 'plan': if (planAvailable) openTab({ id: 'plan', kind: 'plan', title: '计划审阅' }); break;
      case 'browser': openTab({ id: 'browser', kind: 'browser', title: '浏览器' }); break;
      case 'plugins': openTab({ id: 'plugins', kind: 'plugins', title: '扩展插件' }); break;
      case 'jobs': openTab({ id: 'jobs', kind: 'jobs', title: '后台活动' }); break;
      case 'subagent': openTab({ id: 'subagent:list', kind: 'subagent', title: '子代理' }); break;
      case 'terminal': {
        const session = useTerminalStore.getState().sessions[chat.id];
        const target = session?.tabs.find(t => t.id === session.activeTabId) ?? session?.tabs.at(-1);
        if (target) openTab({ id: `terminal:${target.id}`, kind: 'terminal', terminalId: target.id, title: target.title });
        break;
      }
      default: break;
    }
  }, [chat.id, openTab, planAvailable]);

  const display = !reading ? undefined : activeTab?.kind === 'jobs' ? 'full' : overviewShown ? 'overview' : undefined;
  const jobs = useJobPanel(chat, display, {
    open: activeTab?.kind === 'jobs',
    onOpen: () => openWorkspaceEntry('jobs'),
    onClose: closeDrawer,
    onExpand: value => useRightDrawerStore.getState().setExpanded(chat.id, value),
  });
  const review = useReviewPanel(chat, {
    open: activeTab?.kind === 'review',
    onOpen: source => {
      reviewOpener.current = source;
      openWorkspaceEntry('review');
    },
    onClose: closeDrawer,
    onExpand: value => useRightDrawerStore.getState().setExpanded(chat.id, value),
    workspace: client.workspace,
    foreground,
  });

  // 对话流文件链接 / 工具快照 / 生图点击统一路由为右侧抽屉的文件预览标签。
  useEffect(() => {
    if (!pendingPreview || pendingPreview.chatId !== chat.id) return;
    const source = pendingPreview.snapshot;
    const rawPath = 'read' in source && source.read?.target ? source.read.target : source.path;
    const title = fileInfo(rawPath || '读取结果').name || rawPath || '文件预览';
    openTab({ id: previewTabKey(pendingPreview), kind: 'preview', preview: pendingPreview, title });
    useWorkbench.getState().inspect(undefined);
  }, [chat.id, openTab, pendingPreview]);

  useEffect(() => {
    const seq = chat.planDrawerSeq ?? 0;
    if (seq > memory.planSeq && planAvailable) {
      memory.planSeq = seq;
      openTab({ id: 'plan', kind: 'plan', title: '计划审阅' });
    }
  }, [chat.planDrawerSeq, memory, openTab, planAvailable]);

  // 计划模式退出且无已批准计划时，同步关闭右侧失效的计划标签，避免残留空白面板。
  useEffect(() => {
    if (!planAvailable && drawerState.tabs.some(tab => tab.kind === 'plan')) useRightDrawerStore.getState().closeTab(chat.id, 'plan');
  }, [chat.id, drawerState.tabs, planAvailable]);

  useEffect(() => {
    if (termOpenSeq > memory.termSeq) {
      memory.termSeq = termOpenSeq;
      const session = useTerminalStore.getState().sessions[chat.id];
      const target = session?.tabs.find(t => t.id === session.activeTabId) ?? session?.tabs.at(-1);
      if (target) openTab({ id: `terminal:${target.id}`, kind: 'terminal', terminalId: target.id, title: target.title });
    }
  }, [chat.id, memory, openTab, termOpenSeq]);

  useEffect(() => {
    const items = jobs.services?.status === 'ready' ? jobs.services.items : [];
    useTerminalStore.getState().syncServices(chat.id, items);
  }, [chat.id, jobs.services]);

  useEffect(() => {
    const onToggle = () => {
      const state = selectChatRightDrawer(useRightDrawerStore.getState(), chat.id);
      const current = activeRightDrawerTab(state);
      if (current?.kind === 'terminal') {
        closeDrawer();
        return;
      }
      const tabs = useTerminalStore.getState().sessions[chat.id]?.tabs ?? [];
      if (tabs.length) {
        const target = tabs.at(-1)!;
        openTab({ id: `terminal:${target.id}`, kind: 'terminal', terminalId: target.id, title: target.title });
      } else {
        void useTerminalStore.getState().openNewLocal(client, chat.id, chat.cwd);
      }
    };
    window.addEventListener('omp:toggle-terminal', onToggle);
    return () => window.removeEventListener('omp:toggle-terminal', onToggle);
  }, [chat.cwd, chat.id, client, closeDrawer, openTab]);

  const activeAgent = activeTab?.kind === 'subagent' && activeTab.agentKey ? view.agents.get(activeTab.agentKey) : undefined;
  let liveClock = Boolean(activeAgent && isActiveAgent(activeAgent));
  if (activeTab?.kind === 'subagent' && !activeTab.agentKey) {
    for (const agent of view.agents.values()) {
      if (isActiveAgent(agent)) { liveClock = true; break; }
    }
  }
  const now = useNow(liveClock);

  const openAgent = useCallback((key: string, _source?: HTMLElement) => {
    const agent = view.agents.get(key);
    openTab({ id: `subagent:${key}`, kind: 'subagent', agentKey: key, title: agent?.name ?? '子代理' });
  }, [openTab, view.agents]);

  const showAgentList = useCallback(() => {
    openTab({ id: 'subagent:list', kind: 'subagent', title: '子代理' });
  }, [openTab]);

  const openGoalTab = useCallback((item: GoalHistoryItem) => {
    openTab(goalTab(item));
  }, [openTab]);

  const stopping = useCallback((agent: AgentView) => agent.status === 'stopping' ||
    (isActiveAgent(agent) && memory.commands.action(agent.key) === 'stop'), [memory]);

  const markRead = useCallback((agent: AgentView) => {
    if (!reading || !agent.attention || agent.replayed || memory.read.get(agent.key) === agent.attention) return;
    memory.read.set(agent.key, agent.attention);
    rerender();
  }, [memory, reading, rerender]);

  const locateApproval = useCallback(() => {
    closeDrawer();
    requestAnimationFrame(() => {
      const dock = root.current?.querySelector<HTMLElement>('#dockRequest:not([hidden])');
      dock?.scrollIntoView({ block: 'nearest' });
      (dock?.querySelector<HTMLElement>('form') ?? dock)?.focus({ preventScroll: true });
    });
  }, [closeDrawer]);

  const runAgent = useCallback(async (agent: AgentView, action: 'send' | 'stop') => {
    const result = await memory.commands.run(agent.key, action);
    if (useWorkbench.getState().active !== chat.id) return;
    if (result === 'rejected') message.warning(action === 'send' ? '补充未送达，已保留草稿' : '停止未受理，请查看代理状态');
  }, [chat.id, memory]);

  const canCloseTab = useCallback((tab: RightDrawerTab) => {
    if (tab.kind !== 'terminal') return true;
    const term = termTabs?.find(item => item.id === tab.terminalId);
    return !term || term.kind !== 'pty' || term.status !== 'running';
  }, [termTabs]);

  const handleCloseTab = useCallback((tab: RightDrawerTab) => {
    if (tab.kind === 'terminal') {
      void useTerminalStore.getState().closeTab(client, chat.id, tab.terminalId);
    }
    useRightDrawerStore.getState().closeTab(chat.id, tab.id);
  }, [chat.id, client]);

  const handleQuickAdd = useCallback((kind: QuickAddKind) => {
    if (kind === 'terminal') {
      void useTerminalStore.getState().openNewLocal(client, chat.id, chat.cwd);
      return;
    }
    openWorkspaceEntry(kind);
  }, [chat.cwd, chat.id, client, openWorkspaceEntry]);

  const navigation = useMemo(() => ({ view, open: openAgent, stopping, covered }), [view, openAgent, stopping, covered, pendingRevision]);
  const confirmAgent = confirm ? view.agents.get(confirm) : undefined;

  return <SubagentContext.Provider value={navigation}>
    <div
      className={SA_WORKSPACE}
      ref={root}
      data-workspace-layout={narrow ? 'narrow' : 'wide'}
      data-workspace-drawer={activeTab?.kind}
      data-workspace-covered={covered || undefined}
      data-subagent-covered={activeTab?.kind === 'subagent' && covered ? 'true' : undefined}
    >
      <div className={SA_MAIN} inert={covered}>
        <SessionOverview
          shown={overviewShown}
          floating={overviewFloating}
          context={<OverviewWorkspaceBanner chat={chat} gitSummary={review.git.summary} />}
          trigger={trigger}
          show={setOverviewOpen}
        >
          {planAvailable && chat.plan && <PlanSummary plan={chat.plan} onOpen={() => openWorkspaceEntry('plan')} />}
          <ReviewSummary panel={review} />
          <OverviewLaunchers open={openWorkspaceEntry}>
            <TerminalOverviewSection
              chat={chat}
              services={jobs.services}
              onOpenTerminal={() => openWorkspaceEntry('terminal')}
              onServiceStopped={jobs.refreshServices}
            />
          </OverviewLaunchers>
          <GoalOverviewSection chat={chat} onOpenGoal={openGoalTab} />
          <AdvisorOverview summary={chat.advisors} />
          <ScheduleOverviewSection chat={chat} />
          {view.agents.size > 0 && <AgentSummary
            view={view}
            requests={chat.requests}
            read={memory.read}
            stopping={stopping}
            pane={activeTab?.kind === 'subagent'}
            openList={showAgentList}
            open={openAgent}
          />}
          {jobs.available && <JobSummary panel={jobs} hideServices />}
        </SessionOverview>
        <ReviewAccess.Provider value={review.reveal}>{children}</ReviewAccess.Provider>
      </div>

      {drawerOpen && activeTab && (
        <RightDrawerShell
          workspaceRef={root}
          tabs={drawerState.tabs}
          activeTab={activeTab}
          expanded={expanded}
          preferredWidth={preferredWidth}
          onCommitWidth={width => useRightDrawerStore.getState().setWidth(width)}
          onDraggingChange={setDragging}
          canCloseTab={canCloseTab}
          onSelectTab={tabId => useRightDrawerStore.getState().selectTab(chat.id, tabId)}
          onCloseTab={handleCloseTab}
          onQuickAdd={handleQuickAdd}
          onExpand={value => useRightDrawerStore.getState().setExpanded(chat.id, value)}
          onCloseDrawer={closeDrawer}
        >
          <RightDrawerContent
            chat={chat}
            turns={turns}
            activeTab={activeTab}
            expanded={expanded}
            dragging={dragging}
            planAvailable={planAvailable}
            review={review}
            jobs={jobs}
            view={view}
            memory={memory}
            now={now}
            stopping={stopping}
            onOpenAgent={openAgent}
            onShowAgentList={showAgentList}
            onLocateApproval={locateApproval}
            onRunAgent={(agent, action) => void runAgent(agent, action)}
            onAskStopConfirm={key => {
              confirmOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
              setConfirm(key);
            }}
            onMarkRead={markRead}
            onCloseTab={handleCloseTab}
          />
        </RightDrawerShell>
      )}

      <SubagentStopDialog
        agent={confirmAgent}
        count={confirmAgent ? descendants(view, confirmAgent).length : 0}
        valid={Boolean(confirmAgent && controlTarget(chat, confirmAgent) !== undefined)}
        restore={() => {
          const caller = confirmOpener.current;
          if (caller?.isConnected && !caller.matches(':disabled')) caller.focus();
        }}
        close={() => setConfirm(undefined)}
        stop={() => {
          setConfirm(undefined);
          if (confirmAgent) void runAgent(confirmAgent, 'stop');
        }}
      />
    </div>
  </SubagentContext.Provider>;
}
