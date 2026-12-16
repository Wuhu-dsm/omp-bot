/** 窗口级导航与草稿。冷态只访问索引，首次投递才交给运行时创建会话。 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { Desktop } from '../shared/desktop';
import { message } from './components/ui';
import { noProject, type Chat, type Draft, type ModelSummary, type Preferences, type Project, type Workbench } from './model';
import { createRuntime } from './runtime/session';
import { historyTurns } from './runtime/reduce';
import { canEdit, messageEdit } from './runtime/edit';

/** 窗口挂载前由 boot 绑定唯一客户端。 */
export let useWorkbench: UseBoundStore<StoreApi<Workbench>>;

function project(cwd: string): Project {
  return cwd ? { cwd, name: cwd.split(/[\\/]/).at(-1) || cwd } : noProject;
}

function blank(model?: ModelSummary): Draft {
  return { model, levels: {}, permission: 'yolo', files: [], text: '' };
}

/** 加载本地数据后一次构建窗口快照，不以演示数据过渡。 */
export async function boot(client: Desktop) {
  const [prefs, current, history, models] = await Promise.all([
    client.prefs.get(), client.workspace.current(), client.cold.listSessions(), client.cold.models(),
  ]);
  const directories = new Set([current, ...prefs.workspaces]);
  for (const session of history) if (session.cwd) directories.add(session.cwd);
  const projects = Array.from(directories, project);
  const initial = projects.find(p => p.cwd === prefs.recentProject) ?? projects[0];
  const chats: Chat[] = history.filter(s => !prefs.hidden.includes(s.sessionPath)).map(s => ({
    ...project(s.cwd), id: s.sessionPath, path: s.sessionPath, title: prefs.titles[s.sessionPath] || s.title,
    pinned: prefs.pinned.includes(s.sessionPath), updated: s.updatedAtMs,
    requests: [], queue: [], running: false, paused: false, draft: blank(models[0]),
  }));
  const narrow = matchMedia('(max-width: 850px)');
  useWorkbench = create<Workbench>()((set, get) => {
    const find = (id = get().active) => get().chats.find(c => c.id === id)!;
    // 首发握手或未发送的分支尚无历史路径，改名等路径绑定后再写入偏好。
    const pendingTitles = new Map<string, string>();
    function change(id: string, patch: Partial<Chat>) {
      set(s => ({ chats: s.chats.map(c => c.id === id ? { ...c, ...patch } : c) }));
      if (patch.path) {
        const title = pendingTitles.get(id);
        if (title) {
          pendingTitles.delete(id);
          void save({ titles: { ...get().prefs.titles, [patch.path]: title } });
        }
      }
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
    const runtime = createRuntime(client, get, change, models => set({ models }), (id, title) => {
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
      const known = get().projects;
      drafts.delete(target.cwd);
      set({ project: target, welcome, repo: null, projects: !target.cwd || known.some(p => p.cwd === target.cwd)
        ? known : [target, ...known] });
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
      client, prefs, chats, projects, project: initial, repo: null,
      welcome: blank(models[0]), models, collapsed: narrow.matches,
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
        const welcome = drafts.get(next.cwd) ?? { ...blank(draft.model), levels: draft.levels };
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
      async open(id) {
        set({ active: id, preview: undefined, modal: undefined, collapsed: narrow.matches || get().collapsed });
        if (!id) return;
        const chat = find(id);
        remember(chat.cwd);
        if (chat.turns || !chat.path) return;
        const entries = await client.cold.readTranscript(chat.path).catch(() => {
          message.error('无法读取会话记录，请检查文件是否仍在原位置');
        });
        if (!entries || !find(id) || find(id).turns) return;
        const latest = entries.findLast(e => e.modelId);
        const model = latest && get().models.find(m => m.id === latest.modelId && m.provider === latest.provider);
        const draft = find(id).draft;
        const permission = entries.findLast(e => e.recording?.permission)?.recording?.permission;
        change(id, { turns: historyTurns(entries), draft: { ...draft,
          model: model && chat.draft.model === draft.model ? model : draft.model,
          permission: permission && chat.draft.permission === draft.permission ? permission : draft.permission,
        } });
      },
      show: modal => set({ modal }), collapse: collapsed => set({ collapsed }), prefer: save,
      async manage(id, action, title) {
        const chat = find(id);
        if (!chat) return false;
        const path = chat.path ?? chat.tab?.sessionPath;
        const prefs = get().prefs;
        if (action === 'sleep') {
          if (!chat.running && !chat.requests.length) await client.host.sleepTab(id);
          return true;
        }
        if (action === 'hide') {
          if (chat.running || chat.requests.length) {
            message.warning('请先停止当前任务');
            return false;
          }
          if (chat.tab) await client.host.closeTab(id);
          if (get().active === id) get().open();
          // 分支保留自己的记录和草稿，但不能再跳转到已隐藏的会话。
          const chats: Chat[] = [];
          for (const item of get().chats) {
            if (item.id !== id) chats.push(item.source === id ? { ...item, source: undefined } : item);
          }
          pendingTitles.delete(id);
          set({ chats });
          if (path) await save({ hidden: [...prefs.hidden, path] });
          return true;
        }
        if (action === 'delete') {
          if (chat.running || chat.requests.length) {
            message.warning('请先停止当前任务');
            return false;
          }
          try {
            if (chat.tab) await client.host.closeTab(id);
            if (path) await client.cold.deleteSession(path);
          } catch (err) {
            message.error(err instanceof Error ? err.message : '无法删除会话');
            return false;
          }
          if (get().active === id) get().open();
          const chats: Chat[] = [];
          for (const item of get().chats) {
            if (item.id !== id) chats.push(item.source === id ? { ...item, source: undefined } : item);
          }
          pendingTitles.delete(id);
          set({ chats });
          if (path) {
            const patch: Partial<Omit<Preferences, 'workspaces'>> = {};
            if (path in prefs.titles) {
              const titles = { ...prefs.titles };
              delete titles[path];
              patch.titles = titles;
            }
            if (prefs.pinned.includes(path)) patch.pinned = prefs.pinned.filter(p => p !== path);
            if (prefs.hidden.includes(path)) patch.hidden = prefs.hidden.filter(p => p !== path);
            if (Object.keys(patch).length) await save(patch);
          }
          message.success('已永久删除会话');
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
      submit() {
        const s = get();
        let chat = find();
        const draft = chat?.draft ?? s.welcome;
        if (chat?.editing || chat?.blocked || !draft.model || (!draft.text.trim() && !draft.files.length)) return;
        if (chat && !chat.turns) return void message.info('正在读取会话，请稍候');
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
        const model = chat.draft.model ?? get().models[0];
        if (!model) return void message.error('请先选择可用模型');
        void runtime.start(chat.id, { ...chat.draft, model }, chat.editing);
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
          turns[turns.length - 1] = { ...last, blocks, context: undefined, usage: undefined, error: undefined };
        }
        const title = `分支 · ${source.title}`;
        const branch: Chat = { ...project(source.cwd), id, turns, source: source.id, pinned: false, title,
          fork: { sourcePath, anchorId, settlementId: last.settlementId, answerIndex, title },
          draft: blank(source.draft.model), updated: Date.now(), queue: [], requests: [], running: false, paused: false };
        set({ chats: [branch, ...get().chats] });
        get().open(id);
      },
    };
  });
  const state = useWorkbench.getState();
  document.documentElement.dataset.theme = state.prefs.theme;
  state.choose(state.project);
  if (!models.length) message.warning('未找到可用模型，请先配置本机模型目录');
}
