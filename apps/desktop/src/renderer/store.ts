/** 窗口级导航与草稿。冷态只访问索引，首次投递才交给运行时创建会话。 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { isInputOffset } from '@omp-bot/protocol';
import { DEFAULT_BACKGROUND_THEME, type Desktop } from '../shared/desktop';
import { message } from './components/ui';
import { noProject, type Chat, type Draft, type ModelSummary, type Preferences, type Project, type Workbench } from './model';
import { choicesFromHistory } from './model-options';
import { createRuntime } from './runtime/session';
import { bindBranchActions } from './runtime/branch';
import { bindPlanActions } from './runtime/plan';
import { effectivePlanDraft, planModelChoiceNotice, syncDraftModels } from './runtime/plan-model';
import { bindWorkflowActions, extractColdWorkflowPatch } from './runtime/workflow';
import { bindSubmit } from './runtime/submit';
import { deferredToggleNotice, formatModelSwitchNotice } from './runtime/model-switch';
import { WorkspaceModels } from './provider-scope';
import { bindProjectActions, displayProjectName, orderProjects } from './project-actions';
import { owningProjectCwd, partitionBootWorkspaces, resolveTargetProject, worktreeActions } from './worktree-actions';
import { isViewing } from './runtime/attention';
import { historyTurns } from './runtime/reduce';
import { canEdit, messageEdit } from './runtime/edit';
import { catalogScopeChanged, evictColdTurns, removeRecentChat, touchRecentChat } from './chat-cache';
import { evictStreamPosition } from './stream';
import { initTerminalBridge } from './terminal';

/** 窗口挂载前由 boot 绑定唯一客户端。 */
export let useWorkbench: UseBoundStore<StoreApi<Workbench>>;

/** 仅供无头单测同步状态快照到 SSR 渲染，不改变正式运行时生命周期。 */
export function setWorkbenchForTest(state: Workbench) {
  useWorkbench = create<Workbench>()(() => state);
}

function makeProject(cwd: string, projectNames?: Readonly<Record<string, string>>): Project {
  return cwd ? { cwd, name: displayProjectName(cwd, projectNames) } : noProject;
}

function blank(model?: ModelSummary): Draft {
  return { model, choices: {}, permission: 'yolo', files: [], text: '' };
}

/** 加载本地数据后一次构建窗口快照，不以演示数据过渡。 */
export async function boot(client: Desktop) {
  const [prefs, current, history] = await Promise.all([
    client.prefs.get(), client.workspace.current(), client.cold.listSessions(),
  ]);
  const bootProject = (cwd: string) => makeProject(cwd, prefs.projectNames);
  const { projects: rawProjects, worktreeParents } = partitionBootWorkspaces(
    current, prefs.workspaces, history, bootProject, prefs.hiddenProjects,
  );
  const projects = orderProjects(rawProjects, prefs.pinnedProjects);
  const initial = projects.find(p => p.cwd === (prefs.recentProject && owningProjectCwd(prefs.recentProject, worktreeParents)))
    ?? projects[0] ?? noProject;
  const catalogs = new WorkspaceModels(() => useWorkbench.getState(), patch => useWorkbench.setState(patch));
  const unread = new Set(prefs.unread);
  const chats: Chat[] = history.filter(s => !prefs.hidden.includes(s.sessionPath)).map(s => {
    const ownerCwd = s.projectCwd && s.projectCwd !== s.cwd ? s.projectCwd : undefined;
    return { cwd: s.cwd, name: bootProject(ownerCwd ?? s.cwd).name, ...(ownerCwd && { projectCwd: ownerCwd }),
      id: s.sessionPath, path: s.sessionPath, title: prefs.titles[s.sessionPath] || s.title,
      pinned: prefs.pinned.includes(s.sessionPath), unread: unread.has(s.sessionPath), updated: s.updatedAtMs,
      requests: [], queue: [], running: false, paused: false, draft: blank() };
  });
  const narrow = matchMedia('(max-width: 850px)');
  useWorkbench = create<Workbench>()((set, get) => {
    const find = (id = get().active) => get().chats.find(c => c.id === id)!;
    // 首发握手或未发送的分支尚无历史路径，改名等路径绑定后再写入偏好。
    const pendingTitles = new Map<string, string>();
    const recentOpened: string[] = [];
    function change(id: string, patch: Partial<Chat>) {
      const previous = patch.tab || patch.path || patch.unread !== undefined || patch.requests ? find(id) : undefined;
      if (patch.tab && previous && !previous.cwd && !previous.path && !previous.tab) catalogs.attachTemporary(id);
      set(s => ({ chats: s.chats.map(c => c.id === id ? { ...c, ...patch } : c) }));
      if (!previous) return;
      if (previous.requests.length && patch.requests?.length === 0) void client.window.setSessionNotice(id, null);
      const path = patch.path ?? previous.path;
      if (!path) return;
      const bound = !previous.path && patch.path;
      const title = bound && pendingTitles.get(id);
      const marked = patch.unread ?? previous.unread;
      const markChanged = bound ? marked : marked !== previous.unread;
      if (!title && !markChanged) return;
      // 多个会话可能交错结算；始终合并刚刚提交的偏好，而非发送时的快照。
      const { titles, unread } = get().prefs;
      const changes: Partial<Preferences> = {};
      if (title) {
        pendingTitles.delete(id);
        changes.titles = { ...titles, [path]: title };
      }
      if (markChanged) changes.unread = marked ? [...unread, path] : unread.filter(item => item !== path);
      void save(changes);
    }
    let saving = 0;
    async function save(patch: Partial<Omit<Preferences, 'workspaces' | 'hiddenProjects'>>) {
      // 涉及电脑控制时只展示宿主已经确认的偏好，不能先把界面变成“已关闭”。
      if (patch.computer) {
        try {
          await client.prefs.update(patch);
          set({ prefs: { ...get().prefs, computer: patch.computer }, saveError: undefined });
        } catch {
          message.error('未能确认电脑操作设置，请先停止进行中的操作，再重新设置。');
        }
        return;
      }
      const version = ++saving;
      set({ prefs: { ...get().prefs, ...patch } });
      try {
        await client.prefs.update(patch);
        if (version === saving) set({ saveError: undefined });
      } catch {
        const saveError = '偏好未能保存，本次选择仅在当前窗口生效';
        if (version === saving) set({ saveError });
        message.error(saveError);
      }
    }
    const runtime = createRuntime(client, get, change, catalogs, (id, title) => {
      const chat = find(id);
      if (pendingTitles.has(id) || (chat.path && get().prefs.titles[chat.path])) return;
      change(id, { title });
    });
    const project = (cwd: string) => makeProject(cwd, get().prefs.projectNames);
    // 只暂存未发送的内容，不创建空会话，也不把附件带到另一个入口。
    const drafts = new Map<string, Draft>();
    const trees = worktreeActions({ get, set, change, client, drafts, project });
    const branches = bindBranchActions({ client, get, set, catalogs, project, blank });
    const plan = bindPlanActions({ client, get, set, change, remember, start: runtime.start, runExternal: runtime.runExternal, narrow });
    const workflow = bindWorkflowActions({ client, get, set, change, remember, start: runtime.start, runExternal: runtime.runExternal, narrow });
    let locateSeq = 0;
    const hasContent = (draft: Draft) => Boolean(draft.text || draft.files.length);
    function remember(cwd: string) {
      const owner = owningProjectCwd(cwd, get().worktreeParents);
      if (owner && owner !== (get().prefs.recentProject ?? current)) void save({ recentProject: owner });
    }
    async function select(target: Project, welcome: Draft) {
      const state = get();
      const { ownerCwd, projects: nextProjects, worktreeParents } = resolveTargetProject(target, state, project);
      const ordered = orderProjects(nextProjects, state.prefs.pinnedProjects);
      drafts.delete(target.cwd);
      set({ project: target, welcome: { ...welcome, model: state.welcome.model }, repo: null, worktree: undefined, projects: ordered, worktreeParents });
      if (!target.cwd) return;
      remember(ownerCwd);
      try {
        const repo = await client.workspace.repository(target.cwd);
        if (get().project === target) set({ repo });
      } catch {
        if (get().project === target) message.error('无法读取该目录的分支与工作树');
      }
    }
    const projectActions = bindProjectActions({ client, get, set, save, select, drafts, blank });
    return {
      ...trees.actions, ...projectActions, client, prefs, chats, projects, worktreeParents, project: initial, repo: null, foreground: false,
      welcome: blank(), models: [], magicKeywords: [], collapsed: narrow.matches, overviewOpen: true,
      newChat(target) {
        const state = get();
        if (state.worktreeBusy) return;
        const next = target ?? state.projects.find(p => p.cwd === state.prefs.recentProject) ?? state.projects[0] ?? noProject;
        state.open();
        if (next.cwd === state.project.cwd) return void remember(next.cwd);
        const draft = state.welcome;
        if (hasContent(draft)) drafts.set(state.project.cwd, draft);
        const welcome = drafts.get(next.cwd) ?? { ...blank(), choices: draft.choices };
        void select(next, welcome);
      },
      choose(target) {
        if (get().worktreeBusy) return;
        const { welcome } = get();
        const parked = drafts.get(target.cwd);
        if (parked && hasContent(welcome)) {
          message.warning('目标已有未发送的草稿，请先从侧栏打开处理');
          return;
        }
        void select(target, parked ?? welcome);
      },
      reportReading(id, atBottom) {
        const state = get();
        if (state.active !== id || state.modal === 'explore') return;
        const reading = atBottom ? id : undefined;
        if (state.reading !== reading) set({ reading });
        if (!atBottom || !isViewing(get(), id)) return;
        const chat = find(id);
        if (chat.unread) change(id, { unread: false });
        if (chat.unread || chat.requests.length || chat.blocked === 'unknown') {
          void client.window.setSessionNotice(id, null);
        }
      },
      notifySession(id, kind) {
        const chat = find(id);
        if (!chat || isViewing(get(), id)) return;
        if (!chat.unread && (kind === 'complete' || kind === 'failed')) change(id, { unread: true });
        void client.window.setSessionNotice(id, kind);
      },
      async open(id) {
        if (get().worktreeBusy) return;
        set(s => ({ active: id, reading: id === s.active ? s.reading : undefined, jumpToLatest: undefined,
          preview: undefined, modal: undefined, collapsed: narrow.matches || s.collapsed }));
        if (!id) return;
        touchRecentChat(recentOpened, id);
        const trimCold = () => {
          const trimmed = evictColdTurns(get().chats, get().active, recentOpened);
          if (trimmed) set({ chats: trimmed });
        };
        const chat = find(id);
        remember(chat.projectCwd ?? chat.cwd);
        if (chat.turns || !chat.path) {
          trimCold();
          return;
        }
        const [entries, models] = await Promise.all([client.cold.readTranscript(chat.path).catch(() => {
          message.error('无法读取会话记录，请检查文件是否仍在原位置');
        }), catalogs.read(chat)]);
        const current = find(id);
        if (!entries || !current || current.turns) return;
        const { draft } = current;
        const latest = entries.findLast(e => e.modelId || e.recording?.selection);
        const selection = latest?.recording?.selection;
        const model = latest && models.find(m => m.id === (selection?.id ?? latest.modelId) &&
          m.provider === (selection?.provider ?? latest.provider));
        const permission = entries.findLast(e => e.recording?.permission)?.recording?.permission;
        change(id, { turns: historyTurns(entries), ...extractColdWorkflowPatch(entries, current), draft: { ...draft,
          model: draft.model ?? (latest ? model : models[0]),
          choices: { ...choicesFromHistory(entries), ...draft.choices },
          permission: permission && chat.draft.permission === draft.permission ? permission : draft.permission,
        } });
        trimCold();
      },
      // 探索会遮住底层会话；返回时须由主流重新确认是否真的看到末项。
      show: modal => set(modal === 'explore' ? { modal, reading: undefined } : { modal }), collapse: collapsed => set({ collapsed }), prefer: save,
      toggleOverview: () => set(s => ({ overviewOpen: !s.overviewOpen })), setOverviewOpen: overviewOpen => set({ overviewOpen }),
      applyModels: nextModels => set(s => ({ models: nextModels, welcome: syncDraftModels(s.welcome, nextModels), chats: s.chats.map(c => ({ ...c, draft: syncDraftModels(c.draft, nextModels) })) })),
      async manage(id, action, title) {
        if (get().worktreeBusy) return false;
        const chat = find(id);
        if (!chat) return false;
        const path = chat.path ?? chat.tab?.sessionPath;
        const prefs = get().prefs;
        if (action === 'sleep' || action === 'hide' || action === 'delete') {
          if (chat.running || chat.requests.length) {
            message.warning('请先停止当前任务');
            return false;
          }
          try {
            if (action === 'sleep') {
              await client.host.sleepTab(id);
              return true;
            }
            if (chat.tab) {
              await client.host.closeTab(id);
              change(id, { tab: undefined, jobs: undefined, advisors: undefined });
            }
            if (action === 'delete' && path) await client.cold.deleteSession(path);
          } catch (err) {
            const label = { sleep: '休眠内核', hide: '隐藏会话', delete: '删除会话' }[action];
            message.error(`无法${label}：${(err as Error).message}`);
            return false;
          }
          if (get().active === id) get().open();
          else if (get().preview?.chatId === id) get().inspect();
          // 分支的记录和草稿独立保留，只移除指向原会话的导航。
          const chats: Chat[] = [];
          for (const item of get().chats) {
            if (item.id !== id) chats.push(item.source === id ? { ...item, source: undefined } : item);
          }
          pendingTitles.delete(id);
          removeRecentChat(recentOpened, id);
          evictStreamPosition(id);
          set({ chats });
          void client.window.setSessionNotice(id, null);
          if (path) {
            // 等待宿主完成操作期间，其他会话仍可能更新偏好。
            const { hidden, unread, pinned, titles } = get().prefs;
            const patch: Partial<Preferences> = {};
            if (unread.includes(path)) patch.unread = unread.filter(item => item !== path);
            if (action === 'hide') patch.hidden = [...hidden, path];
            else {
              if (path in titles) {
                patch.titles = { ...titles };
                delete patch.titles[path];
              }
              if (pinned.includes(path)) patch.pinned = pinned.filter(item => item !== path);
              if (hidden.includes(path)) patch.hidden = hidden.filter(item => item !== path);
            }
            if (Object.keys(patch).length) await save(patch);
          }
          if (action === 'delete') message.success('已永久删除会话');
          return true;
        }
        if (action === 'rename' && title?.trim()) {
          const name = title.trim();
          change(id, { title: name });
          if (path) await save({ titles: { ...prefs.titles, [path]: name } });
          else pendingTitles.set(id, name);
          return true;
        }
        if (action === 'pin') {
          change(id, { pinned: !chat.pinned });
          if (path) await save({ pinned: chat.pinned ? prefs.pinned.filter(p => p !== path) : [path, ...prefs.pinned] });
          return true;
        }
        return false;
      },

      edit(patch) {
        if (get().worktreeBusy) return;
        const chat = find();
        if (chat) change(chat.id, { draft: { ...chat.draft, ...patch } });
        else set({ welcome: { ...get().welcome, ...patch } });
      },
      chooseModel(model) {
        const chat = find(), planChoice = chat && planModelChoiceNotice(get().models, chat.draft, chat.plan, model, chat.running);
        if (chat && planChoice?.temporary) {
          change(chat.id, { draft: { ...chat.draft, planModel: model } });
          return void (planChoice.notice && message.info(planChoice.notice));
        }
        const prev = chat ? chat.draft.model : get().welcome.model;
        if (chat) change(chat.id, { draft: { ...chat.draft, model } });
        set(s => ({ welcome: { ...s.welcome, model } }));
        if ((chat || prev) && (!prev || prev.provider !== model.provider || prev.id !== model.id)) message.info(formatModelSwitchNotice(model, Boolean(chat)));
        void save({ defaultModel: { provider: model.provider, id: model.id } });
      },
      submit: bindSubmit({ get, set, change, remember, start: runtime.start, firstSend: trees.firstSend, narrow }),
      beginEdit(turnId, blockIndex) {
        const chat = find();
        if (!chat || chat.editing || !canEdit(chat)) return;
        const editing = messageEdit(chat, turnId, blockIndex);
        if (!editing) return void message.error('无法定位原消息，请重新打开会话核对');
        change(chat.id, { editing });
      },
      changeEdit(text, imageOffsets) {
        const chat = find(), editing = chat?.editing;
        if (!editing || chat.running || imageOffsets?.length !== editing.imageOffsets?.length ||
            imageOffsets?.some((offset, index) => !isInputOffset(text, offset) || offset < (imageOffsets[index - 1] ?? 0))) return;
        change(chat.id, { editing: { ...editing, text, imageOffsets } });
      },
      cancelEdit() { const chat = find(); if (chat?.editing && !chat.running) change(chat.id, { editing: undefined }); },
      sendEdit() {
        const chat = find();
        if (!chat?.editing || (!chat.editing.text.trim() && !chat.editing.imageOffsets?.length) || !canEdit(chat)) return;
        if (chat.editing.text.trimStart().startsWith('/')) return void message.info('请从主输入框执行快捷操作');
        const { draft, editing } = chat, effective = effectivePlanDraft(get().models, draft, chat.plan);
        if (!effective.model) return void message.error('请先选择可用模型');
        void runtime.start(chat.id, effective, editing);
      },
      stop: runtime.stop, respond: runtime.respond, resume: runtime.resume, reconnect: runtime.reconnect,
      selectRequest(chatId, requestId) {
        const chat = find(chatId);
        if (chat && chat.requests.some(item => item.requestId === requestId) && chat.activeRequestId !== requestId) change(chatId, { activeRequestId: requestId });
      },
      locateToolCall(chatId, callId, parentId) {
        if (find(chatId)) change(chatId, { locatedCall: { id: callId, ...(parentId && { parentId }), seq: ++locateSeq } });
      },
      pending(id, patch) {
        const chat = find();
        const blocked = deferredToggleNotice(chat.running, chat.runningConfig, chat.queue, id, patch?.mode);
        if (blocked) return void message.info(blocked);
        const queue = patch ? chat.queue.map(p => p.id === id ? { ...p, ...patch } : p) : chat.queue.filter(p => p.id !== id);
        change(chat.id, { queue, paused: chat.paused && queue.length > 0 });
      },
      inspect: preview => set({ preview }),
      vote(id, value, answerIndex) {
        const chat = find();
        change(chat.id, { turns: chat.turns!.map(t => {
          if (t.id !== id) return t;
          if (answerIndex === undefined) return { ...t, vote: value === t.vote ? undefined : value };
          const next = value === t.answerVotes?.[answerIndex] ? undefined : value;
          return { ...t, answerVotes: { ...t.answerVotes, [answerIndex]: next } };
        }) });
      },
      fork: branches.fork,
      forkSession: branches.forkSession,
      ...plan,
      ...workflow,
    };
  });
  // 先订阅再查询；启动期间的推送比异步查询返回的快照更新。
  const offModels = client.providers.onChange(version => void catalogs.sync(version));
  const offScope = useWorkbench.subscribe((state, previous) => {
    if (catalogScopeChanged(state, previous)) void catalogs.sync();
  });
  let initialForeground = true;
  const offForeground = client.window.onForeground(foreground => {
    initialForeground = false;
    useWorkbench.setState({ foreground });
  });
  const offClick = client.window.onSessionNoticeClick(id => {
    const state = useWorkbench.getState();
    if (!state.chats.some(chat => chat.id === id)) return;
    state.open(id);
    useWorkbench.setState({ jumpToLatest: id });
  });
  const offTerminal = initTerminalBridge(client);
  window.addEventListener('pagehide', () => { offForeground(); offClick(); offModels(); offScope(); offTerminal(); }, { once: true });
  const [, foreground] = await Promise.all([catalogs.sync(), client.window.isForeground()]);
  if (initialForeground) useWorkbench.setState({ foreground });
  const state = useWorkbench.getState();
  document.documentElement.dataset.theme = state.prefs.theme;
  document.documentElement.dataset.bg = state.prefs.background ?? DEFAULT_BACKGROUND_THEME;
  state.choose(state.project);
  if (!state.models.length) message.warning('暂无可用模型，请登录供应商或刷新模型目录');
}
