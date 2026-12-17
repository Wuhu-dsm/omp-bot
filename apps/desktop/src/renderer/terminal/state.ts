/** 会话级多标签终端状态与输出流缓冲（统一承接本机自用终端、Agent 交互 PTY 与后台服务只读输出）。 */
import { create } from 'zustand';
import type { ServiceItem, TerminalClosedPayload, TerminalOpenedPayload } from '@omp-bot/protocol';
import type { Desktop, LocalTerminalEvent } from '../../shared/desktop';
import { message } from '../components/ui';

/** 单个终端标签联合模型。 */
export type TerminalTab =
  | {
    /** 标签唯一标识。 */ id: string;
    /** 本机自用终端。 */ kind: 'local';
    /** 归属会话标识。 */ chatId: string;
    /** 顶栏短标题（如 zsh / zsh 2）。 */ title: string;
    /** 启动的本机 Shell 名称。 */ shell: string;
    /** 工作目录。 */ cwd: string;
    /** 底层进程号。 */ pid: number;
    /** 运行态或已退出。 */ status: 'running' | 'exited';
    /** 退出码。 */ exitCode?: number;
    /** 可选错误说明。 */ error?: string;
  }
  | {
    /** 标签唯一标识（对应协议 terminalId）。 */ id: string;
    /** Agent 交互式 Bash PTY。 */ kind: 'pty';
    /** 归属会话标识。 */ chatId: string;
    /** 所属 Worker 纪元号。 */ runtimeEpoch: number;
    /** 关联的模型工具调用标识。 */ toolCallId?: string;
    /** 顶栏短标题。 */ title: string;
    /** 脱敏后的命令文本。 */ command: string;
    /** 工作目录。 */ cwd: string;
    /** 当前状态。 */ status: 'running' | 'exited' | 'aborted' | 'timed_out';
    /** 退出码。 */ exitCode?: number;
    /** 启动时间戳。 */ startedAt: number;
  }
  | {
    /** 标签唯一标识（svc:<id>:<generation>）。 */ id: string;
    /** 后台项目服务只读输出。 */ kind: 'service';
    /** 归属会话标识。 */ chatId: string;
    /** 所属 Worker 纪元号。 */ runtimeEpoch: number;
    /** 当前服务快照。 */ service: ServiceItem;
    /** 顶栏短标题。 */ title: string;
  };

/** 单个会话内的终端集合快照。 */
export interface ChatTerminalState {
  /** 当前打开的全部标签。 */ tabs: TerminalTab[];
  /** 当前选中的标签标识。 */ activeTabId?: string;
  /** 每次需要自动展开右侧终端抽屉时递增的序号。 */ openSeq: number;
  /** 本机终端新建递增计数（用于命名 zsh 2 / zsh 3）。 */ nextLocalSeq: number;
}

const EMPTY_CHAT: ChatTerminalState = { tabs: [], openSeq: 0, nextLocalSeq: 0 };
const MAX_BUFFER_CHARS = 256 * 1024;
const outputBuffers = new Map<string, string>();
const outputListeners = new Map<string, Set<(chunk: string) => void>>();

/** 读取并订阅指定终端的历史与实时输出块，避免高频 stdout 触发 React 重渲染。 */
export function subscribeTerminalOutput(id: string, listener: (chunk: string) => void): () => void {
  let set = outputListeners.get(id);
  if (!set) {
    set = new Set();
    outputListeners.set(id, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set?.size === 0) outputListeners.delete(id);
  };
}

/** 读取指定终端已缓存的输出文本（供重挂载或切标签还原画面）。 */
export function readTerminalBuffer(id: string): string {
  return outputBuffers.get(id) ?? '';
}

function appendOutput(id: string, chunk: string): void {
  if (!chunk) return;
  const prev = outputBuffers.get(id) ?? '';
  const combined = prev + chunk;
  outputBuffers.set(id, combined.length > MAX_BUFFER_CHARS ? combined.slice(combined.length - MAX_BUFFER_CHARS) : combined);
  const listeners = outputListeners.get(id);
  if (listeners) for (const fn of listeners) fn(chunk);
}

function clearOutput(id: string): void {
  outputBuffers.delete(id);
  outputListeners.delete(id);
}

function shortCommandTitle(command: string): string {
  const first = command.trim().split(/\r?\n/, 1)[0]?.trim() || '交互终端';
  return first.length > 26 ? `${first.slice(0, 26)}…` : first;
}

/** 终端模块独立 Zustand 仓库，不膨胀核心 store.ts。 */
interface TerminalStore {
  /** 按 chatId 隔离的会话终端表。 */ sessions: Record<string, ChatTerminalState>;
  /** 为指定会话新建独立本机终端标签（0 Worker）。 */
  openNewLocal(client: Desktop, chatId: string, cwd: string): Promise<TerminalTab | null>;
  /** 打开或聚焦后台服务只读输出标签。 */
  openServiceTab(chatId: string, runtimeEpoch: number, service: ServiceItem): void;
  /** 选中指定标签。 */
  selectTab(chatId: string, tabId: string): void;
  /** 按工具调用 ID 聚焦对应 Agent 交互 PTY 标签并触发抽屉展开。 */
  focusPtyByToolCall(chatId: string, toolCallId: string): boolean;
  /** 关闭标签（本机终端立即销毁进程树；服务标签仅关闭查看；运行中代理 PTY 不可直接关闭）。 */
  closeTab(client: Desktop, chatId: string, tabId: string): Promise<void>;
  /** 仅终止指定 Agent 交互 PTY 命令（不中断整轮对话）。 */
  killPty(client: Desktop, chatId: string, tabId: string): Promise<void>;
  /** 同步最新服务状态至已打开的服务只读标签。 */
  syncServices(chatId: string, items: readonly ServiceItem[]): void;
  /** 清理已删除会话的全部终端缓存。 */
  purgeChat(chatId: string): void;
  /** 内部：处理 Agent 交互 PTY 开启事件。 */
  onPtyOpened(chatId: string, runtimeEpoch: number, payload: TerminalOpenedPayload): void;
  /** 内部：处理 Agent 交互 PTY 结束事件。 */
  onPtyClosed(chatId: string, payload: TerminalClosedPayload): void;
  /** 内部：处理主进程推送的本机终端事件。 */
  onLocalEvent(event: LocalTerminalEvent): void;
}

function updateChat(
  sessions: Record<string, ChatTerminalState>,
  chatId: string,
  fn: (current: ChatTerminalState) => ChatTerminalState,
): Record<string, ChatTerminalState> {
  const current = sessions[chatId] ?? EMPTY_CHAT;
  return { ...sessions, [chatId]: fn(current) };
}

export const useTerminalStore = create<TerminalStore>((set, get) => ({
  sessions: {},

  async openNewLocal(client, chatId, cwd) {
    try {
      const info = await client.terminal.open(chatId, cwd, 100, 28);
      let created: TerminalTab | null = null;
      set(state => ({
        sessions: updateChat(state.sessions, chatId, cur => {
          const seq = cur.nextLocalSeq + 1;
          const title = seq === 1 ? info.shell : `${info.shell} ${seq}`;
          created = {
            id: info.id,
            kind: 'local',
            chatId,
            title,
            shell: info.shell,
            cwd: info.cwd,
            pid: info.pid,
            status: info.status,
          };
          return {
            tabs: [...cur.tabs, created],
            activeTabId: info.id,
            openSeq: cur.openSeq + 1,
            nextLocalSeq: seq,
          };
        }),
      }));
      return created;
    } catch (err) {
      message.error(err instanceof Error ? err.message : '无法启动本机终端');
      return null;
    }
  },

  openServiceTab(chatId, runtimeEpoch, service) {
    const id = `svc:${service.id}:${service.generation}`;
    set(state => ({
      sessions: updateChat(state.sessions, chatId, cur => {
        const exists = cur.tabs.some(tab => tab.id === id);
        const tab: TerminalTab = { id, kind: 'service', chatId, runtimeEpoch, service, title: service.name };
        return {
          ...cur,
          tabs: exists ? cur.tabs.map(t => t.id === id ? tab : t) : [...cur.tabs, tab],
          activeTabId: id,
          openSeq: cur.openSeq + 1,
        };
      }),
    }));
  },

  selectTab(chatId, tabId) {
    set(state => ({
      sessions: updateChat(state.sessions, chatId, cur =>
        cur.tabs.some(t => t.id === tabId) ? { ...cur, activeTabId: tabId } : cur,
      ),
    }));
  },

  focusPtyByToolCall(chatId, toolCallId) {
    const cur = get().sessions[chatId];
    const match = cur?.tabs.find(t => t.kind === 'pty' && t.toolCallId === toolCallId);
    if (!match) return false;
    set(state => ({
      sessions: updateChat(state.sessions, chatId, c => ({ ...c, activeTabId: match.id, openSeq: c.openSeq + 1 })),
    }));
    return true;
  },

  async closeTab(client, chatId, tabId) {
    const cur = get().sessions[chatId];
    const target = cur?.tabs.find(t => t.id === tabId);
    if (!target) return;
    if (target.kind === 'pty' && target.status === 'running') return;
    if (target.kind === 'local') {
      await client.terminal.close(tabId).catch(() => {});
    }
    clearOutput(tabId);
    set(state => ({
      sessions: updateChat(state.sessions, chatId, c => {
        const idx = c.tabs.findIndex(t => t.id === tabId);
        if (idx < 0) return c;
        const tabs = c.tabs.filter(t => t.id !== tabId);
        const activeTabId = c.activeTabId === tabId
          ? tabs[Math.max(0, Math.min(idx, tabs.length - 1))]?.id
          : c.activeTabId;
        return { ...c, tabs, activeTabId };
      }),
    }));
  },

  async killPty(client, chatId, tabId) {
    const cur = get().sessions[chatId];
    const target = cur?.tabs.find(t => t.id === tabId && t.kind === 'pty');
    if (!target || target.kind !== 'pty' || target.status !== 'running') return;
    await client.host.terminalKill(chatId, target.runtimeEpoch, { terminalId: tabId }).catch(() => {});
  },

  syncServices(chatId, items) {
    const cur = get().sessions[chatId];
    if (!cur?.tabs.some(t => t.kind === 'service')) return;
    const byKey = new Map(items.map(s => [`svc:${s.id}:${s.generation}`, s]));
    set(state => ({
      sessions: updateChat(state.sessions, chatId, c => ({
        ...c,
        tabs: c.tabs.map(tab => {
          if (tab.kind !== 'service') return tab;
          const latest = byKey.get(tab.id);
          if (latest) return { ...tab, service: latest, title: latest.name };
          if (tab.service.status === 'running' || tab.service.status === 'starting') {
            return { ...tab, service: { ...tab.service, status: 'stopped', canStop: undefined } };
          }
          return tab;
        }),
      })),
    }));
  },

  purgeChat(chatId) {
    const cur = get().sessions[chatId];
    if (cur) for (const tab of cur.tabs) clearOutput(tab.id);
    set(state => {
      if (!(chatId in state.sessions)) return state;
      const next = { ...state.sessions };
      delete next[chatId];
      return { sessions: next };
    });
  },

  onPtyOpened(chatId, runtimeEpoch, payload) {
    clearOutput(payload.terminalId);
    const tab: TerminalTab = {
      id: payload.terminalId,
      kind: 'pty',
      chatId,
      runtimeEpoch,
      toolCallId: payload.toolCallId,
      title: shortCommandTitle(payload.command),
      command: payload.command,
      cwd: payload.cwd,
      status: 'running',
      startedAt: payload.startedAt,
    };
    set(state => ({
      sessions: updateChat(state.sessions, chatId, cur => ({
        ...cur,
        tabs: [...cur.tabs.filter(t => t.id !== tab.id), tab],
        activeTabId: tab.id,
        openSeq: cur.openSeq + 1,
      })),
    }));
  },

  onPtyClosed(chatId, payload) {
    set(state => ({
      sessions: updateChat(state.sessions, chatId, cur => ({
        ...cur,
        tabs: cur.tabs.map(tab => {
          if (tab.id !== payload.terminalId || tab.kind !== 'pty') return tab;
          const status = payload.cancelled ? 'aborted' : payload.timedOut ? 'timed_out' : 'exited';
          return { ...tab, status, exitCode: payload.exitCode };
        }),
      })),
    }));
  },

  onLocalEvent(event) {
    if (event.type === 'data') {
      appendOutput(event.id, event.chunk);
      return;
    }
    set(state => ({
      sessions: updateChat(state.sessions, event.chatId, cur => ({
        ...cur,
        tabs: cur.tabs.map(tab => {
          if (tab.id !== event.id || tab.kind !== 'local') return tab;
          if (event.type === 'exit') return { ...tab, status: 'exited', exitCode: event.exitCode };
          return { ...tab, status: 'exited', error: event.message };
        }),
      })),
    }));
  },
}));

/** 启动渲染层终端事件桥接，监听主进程本机终端流与 Worker 交互式 PTY 事件。 */
export function initTerminalBridge(client: Desktop): () => void {
  const offLocal = client.terminal?.onEvent?.(event => useTerminalStore.getState().onLocalEvent(event)) ?? (() => {});
  const offHost = client.host?.onEvent?.(event => {
    if (event.kind !== 'session_event') return;
    const body = event.event;
    if (body.type === 'terminal_opened' && body.terminalOpened) {
      useTerminalStore.getState().onPtyOpened(event.tabId, event.runtimeEpoch, body.terminalOpened);
    } else if (body.type === 'terminal_data' && body.terminalData) {
      appendOutput(body.terminalData.terminalId, body.terminalData.chunk);
    } else if (body.type === 'terminal_closed' && body.terminalClosed) {
      useTerminalStore.getState().onPtyClosed(event.tabId, body.terminalClosed);
    }
  }) ?? (() => {});
  return () => {
    offLocal();
    offHost();
  };
}
