/** 窗口级导航与草稿。冷态只访问索引，首次投递才交给运行时创建会话。 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { Desktop } from '../shared/desktop';
import { message } from './components/ui';
import { newChatModel, noProject, type Chat, type Draft, type ModelSummary, type Preferences, type Project, type Workbench } from './model';
import { choicesFromHistory, currentModel } from './model-options';
import { createRuntime } from './runtime/session';
import { WorkspaceModels } from './provider-scope';
import { isViewing } from './runtime/attention';
import { historyTurns } from './runtime/reduce';
import { canEdit, messageEdit } from './runtime/edit';

/** 窗口挂载前由 boot 绑定唯一客户端。 */
export let useWorkbench: UseBoundStore<StoreApi<Workbench>>;

function project(cwd: string): Project {
  return cwd ? { cwd, name: cwd.split(/[\\/]/).at(-1) || cwd } : noProject;
}

function blank(model?: ModelSummary): Draft {
  return { model, choices: {}, permission: 'yolo', files: [], text: '' };
}

/** 加载本地数据后一次构建窗口快照，不以演示数据过渡。 */
export async function boot(client: Desktop) {
  const [prefs, current, history] = await Promise.all([
    client.prefs.get(), client.workspace.current(), client.cold.listSessions(),
  ]);
  const directories = new Set([current, ...prefs.workspaces]);
  for (const session of history) if (session.cwd) directories.add(session.cwd);
  const projects = Array.from(directories, project);
  const initial = projects.find(p => p.cwd === prefs.recentProject) ?? projects[0];
  const models = await client.cold.models({ cwd: initial.cwd }).catch(() => []);
  const catalogs = new WorkspaceModels(initial.cwd, models, () => useWorkbench.getState(), patch => useWorkbench.setState(patch));
  const unread = new Set(prefs.unread);
  const chats: Chat[] = history.filter(s => !prefs.hidden.includes(s.sessionPath)).map(s => ({
    ...project(s.cwd), id: s.sessionPath, path: s.sessionPath, title: prefs.titles[s.sessionPath] || s.title,
    pinned: prefs.pinned.includes(s.sessionPath), unread: unread.has(s.sessionPath), updated: s.updatedAtMs,
    requests: [], queue: [], running: false, paused: false, draft: blank(),
  }));
  const narrow = matchMedia('(max-width: 850px)');
  useWorkbench = create<Workbench>()((set, get) => {
    const find = (id = get().active) => get().chats.find(c => c.id === id)!;
    // 首发握手或未发送的分支尚无历史路径，改名等路径绑定后再写入偏好。
    const pendingTitles = new Map<string, string>();
    function change(id: string, patch: Partial<Chat>) {
      const previous = patch.path || patch.unread !== undefined || patch.requests ? find(id) : undefined;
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
    async function save(patch: Partial<Omit<Preferences, 'workspaces'>>) {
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
    // 只暂存未发送的内容，不创建空会话，也不把附件带到另一个入口。
    const drafts = new Map<string, Draft>();
    const hasContent = (draft: Draft) => Boolean(draft.text || draft.files.length);
    function remember(cwd: string) {
      if (cwd && cwd !== (get().prefs.recentProject ?? current)) void save({ recentProject: cwd });
    }
    async function select(target: Project, welcome: Draft) {
      const { projects: known, welcome: currentDraft } = get();
      drafts.delete(target.cwd);
      set({ project: target, welcome: { ...welcome, model: currentDraft.model }, repo: null,
        projects: !target.cwd || known.some(p => p.cwd === target.cwd) ? known : [target, ...known] });
      if (!target.cwd) return;
      remember(target.cwd);
      try {
        const repo = await client.workspace.repository(target.cwd);
        if (get().project === target) set({ repo });
      } catch {
        if (get().project === target) message.error('无法读取该目录的分支与工作树');
      }
    }
    return {
      client, prefs, chats, projects, project: initial, repo: null, foreground: false,
      welcome: blank(newChatModel(models, prefs.defaultModel)), models, collapsed: narrow.matches,
      async pickDirectory(mode) {
        const cwd = await client.workspace.pickDirectory();
        if (!cwd) return;
        if (mode === 'new') get().newChat(project(cwd));
        else get().choose(project(cwd));
      },
      newChat(target) {
        const state = get();
        const next = target ?? state.projects.find(p => p.cwd === state.prefs.recentProject) ?? projects[0];
        state.open();
        if (next.cwd === state.project.cwd) {
          remember(next.cwd);
          return;
        }
        const draft = state.welcome;
        if (hasContent(draft)) drafts.set(state.project.cwd, draft);
        const welcome = drafts.get(next.cwd) ?? { ...blank(), choices: draft.choices };
        void select(next, welcome);
      },
      choose(target) {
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
        if (state.active !== id) return;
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
        set(s => ({ active: id, reading: id === s.active ? s.reading : undefined, jumpToLatest: undefined,
          preview: undefined, modal: undefined, collapsed: narrow.matches || s.collapsed }));
        if (!id) return;
        const chat = find(id);
        remember(chat.cwd);
        if (chat.turns || !chat.path) return;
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
        change(id, { turns: historyTurns(entries), draft: { ...draft,
          model: draft.model ?? (latest ? model : models[0]),
          choices: { ...choicesFromHistory(entries), ...draft.choices },
          permission: permission && chat.draft.permission === draft.permission ? permission : draft.permission,
        } });
      },
      show: modal => set({ modal }), collapse: collapsed => set({ collapsed }), prefer: save,
      async manage(id, action, title) {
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
              change(id, { tab: undefined, jobs: undefined });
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
        const chat = find();
        if (chat) change(chat.id, { draft: { ...chat.draft, ...patch } });
        else set({ welcome: { ...get().welcome, ...patch } });
      },
      chooseModel(model) {
        const chat = find();
        if (chat) change(chat.id, { draft: { ...chat.draft, model } });
        set(s => ({ welcome: { ...s.welcome, model } }));
        const { provider, id } = model;
        void save({ defaultModel: { provider, id } });
      },
      submit() {
        const s = get();
        let chat = find();
        const current = chat?.draft ?? s.welcome;
        const model = currentModel(s.models, current.model);
        if (chat?.editing || chat?.blocked || !model || (!current.text.trim() && !current.files.length)) return;
        if (chat && !chat.turns) return void message.info('正在读取会话，请稍候');
        const draft = current.model === model ? current : { ...current, model };
        const clear = { ...draft, files: [], text: '', selection: undefined };
        if (!chat) {
          remember(s.project.cwd);
          const id = crypto.randomUUID();
          chat = { ...s.project, id, title: (draft.text.trim().split('\n')[0] || draft.files.join('、')).slice(0, 80),
            pinned: false, updated: Date.now(), turns: [], draft: clear, requests: [], queue: [],
            running: false, paused: false };
          set({ chats: [chat, ...s.chats], active: id, welcome: { ...clear, permission: 'yolo' }, collapsed: narrow.matches || s.collapsed });
          requestAnimationFrame(() => document.getElementById('chatInput')?.focus());
        } else change(chat.id, { draft: clear });
        if (chat.running || chat.requests.length) {
          change(chat.id, { queue: [...chat.queue, { ...draft, id: crypto.randomUUID(), mode: s.prefs.mode }] });
        } else void runtime.start(chat.id, draft);
      },
      beginEdit(turnId, blockIndex) {
        const chat = find();
        if (!chat || chat.editing || !canEdit(chat)) return;
        const editing = messageEdit(chat, turnId, blockIndex);
        if (!editing) return void message.error('无法定位原消息，请重新打开会话核对');
        change(chat.id, { editing });
      },
      changeEdit(text) {
        const chat = find();
        if (chat?.editing && !chat.running) change(chat.id, { editing: { ...chat.editing, text } });
      },
      cancelEdit() {
        const chat = find();
        if (chat?.editing && !chat.running) change(chat.id, { editing: undefined });
      },
      sendEdit() {
        const chat = find();
        if (!chat?.editing?.text.trim() || !canEdit(chat)) return;
        const { draft, editing } = chat;
        const model = currentModel(get().models, draft.model);
        if (!model) return void message.error('请先选择可用模型');
        void runtime.start(chat.id, draft.model === model ? draft : { ...draft, model }, editing);
      },
      stop: runtime.stop, respond: runtime.respond, resume: runtime.resume, reconnect: runtime.reconnect,
      pending(id, patch) {
        const chat = find();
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
      fork(turnId, through) {
        const source = find();
        const id = crypto.randomUUID();
        const turns = source.turns!.slice(0, source.turns!.findIndex(t => t.id === turnId) + 1)
          .map(t => t.vote || t.answerVotes ? { ...t, vote: undefined, answerVotes: undefined } : t);
        const last = turns.at(-1)!;
        const sourcePath = source.path ?? source.fork?.sourcePath;
        const anchorId = last.anchorId;
        if (!anchorId || !sourcePath) return void message.warning('该轮尚无可继承的记录');
        let answerIndex = source.fork?.anchorId === anchorId ? source.fork.answerIndex : undefined;
        if (through !== undefined) {
          const blocks = last.blocks.slice(0, through + 1);
          answerIndex = blocks.filter(b => b.kind === 'answers' && b.rows[0].operation === undefined).length - 1;
          turns[turns.length - 1] = { ...last, blocks, context: undefined, usage: undefined, usageCoverage: undefined, error: undefined };
        }
        const title = `分支 · ${source.title}`;
        const branch: Chat = { ...project(source.cwd), id, turns, source: source.id, pinned: false, title,
          fork: { sourcePath, anchorId, settlementId: last.settlementId, answerIndex, title },
          draft: { ...blank(source.draft.model), choices: source.draft.choices },
          updated: Date.now(), queue: [], requests: [], running: false, paused: false };
        set({ chats: [branch, ...get().chats] });
        get().open(id);
      },
    };
  });
  // 先订阅再查询；启动期间的推送比异步查询返回的快照更新。
  const offModels = client.providers.onChange(version => void catalogs.sync(version));
  const offScope = useWorkbench.subscribe((state, previous) => {
    if (state.active !== previous.active || state.project !== previous.project ||
        (!state.project.cwd && state.chats !== previous.chats)) void catalogs.sync();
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
  window.addEventListener('pagehide', () => {
    offForeground();
    offClick();
    offModels();
    offScope();
  }, { once: true });
  const foreground = await client.window.isForeground();
  if (initialForeground) useWorkbench.setState({ foreground });
  const state = useWorkbench.getState();
  document.documentElement.dataset.theme = state.prefs.theme;
  state.choose(state.project);
  if (!state.models.length) message.warning('暂无可用模型，请登录供应商或刷新模型目录');
}
