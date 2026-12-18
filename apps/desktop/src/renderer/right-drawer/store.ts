/** 会话级统一右侧抽屉 Zustand 仓库：协调顶栏开关、跨入口新增标签、概览自动收起与拖拽宽度记忆。 */
import { create } from 'zustand';
import {
  emptyRightDrawerState,
  reduceRightDrawer,
  RIGHT_DRAWER_DEFAULT_WIDTH,
  type RightDrawerState,
  type RightDrawerTab,
} from './model';

/** 全局右侧抽屉打开时的联动钩子（由窗口层注入以自动收起概览）。 */
let onDrawerOpenedHook: (() => void) | undefined;

/** 注册抽屉打开时的自动联动回调（避免 store 与 workbench 双向强耦合）。 */
export function registerRightDrawerOpenHook(fn: (() => void) | undefined): void {
  onDrawerOpenedHook = fn;
}

interface RightDrawerStore {
  /** 按 chatId 隔离的标签与开合态。 */
  sessions: Record<string, RightDrawerState>;
  /** 用户拖拽设定的偏好宽度（像素，全窗口共享）。 */
  width: number;
  /** 打开或激活指定标签，同时展开抽屉并通知概览自动收起。 */
  openTab(chatId: string, tab: RightDrawerTab): void;
  /** 切换当前会话的激活标签。 */
  selectTab(chatId: string, tabId: string): void;
  /** 关闭指定标签（若全部关闭则自动收起抽屉）。 */
  closeTab(chatId: string, tabId: string): void;
  /** 显式打开或收起右侧抽屉（收起保留既有标签；空态打开默认建「文件」标签）。 */
  setOpen(chatId: string, open: boolean): void;
  /** 切换右侧抽屉开合（顶栏按钮调用）。 */
  toggle(chatId: string): void;
  /** 切换通栏放大态。 */
  setExpanded(chatId: string, expanded: boolean): void;
  /** 更新已有标签标题或属性。 */
  patchTab(chatId: string, tabId: string, patch: Partial<RightDrawerTab>): void;
  /** 提交拖拽调整后的偏好宽度。 */
  setWidth(width: number): void;
  /** 删除会话时清理对应内存。 */
  purgeChat(chatId: string): void;
}

const EMPTY_STATE: RightDrawerState = Object.freeze(emptyRightDrawerState());

/** 读取指定会话的抽屉状态（缺省返回共享空对象以稳定选择器引用）。 */
export function selectChatRightDrawer(state: RightDrawerStore, chatId?: string): RightDrawerState {
  if (!chatId) return EMPTY_STATE;
  return state.sessions[chatId] ?? EMPTY_STATE;
}

export let useRightDrawerStore = create<RightDrawerStore>()((set, get) => ({
  sessions: {},
  width: RIGHT_DRAWER_DEFAULT_WIDTH,

  openTab(chatId, tab) {
    set(s => {
      const prev = s.sessions[chatId] ?? emptyRightDrawerState();
      const next = reduceRightDrawer(prev, { type: 'openTab', tab });
      return { sessions: { ...s.sessions, [chatId]: next } };
    });
    onDrawerOpenedHook?.();
  },

  selectTab(chatId, tabId) {
    set(s => {
      const prev = s.sessions[chatId] ?? emptyRightDrawerState();
      const next = reduceRightDrawer(prev, { type: 'selectTab', tabId });
      return { sessions: { ...s.sessions, [chatId]: next } };
    });
    onDrawerOpenedHook?.();
  },

  closeTab(chatId, tabId) {
    set(s => {
      const prev = s.sessions[chatId];
      if (!prev) return s;
      const next = reduceRightDrawer(prev, { type: 'closeTab', tabId });
      return { sessions: { ...s.sessions, [chatId]: next } };
    });
  },

  setOpen(chatId, open) {
    set(s => {
      const prev = s.sessions[chatId] ?? emptyRightDrawerState();
      const next = reduceRightDrawer(prev, { type: 'setOpen', open });
      return { sessions: { ...s.sessions, [chatId]: next } };
    });
    if (open) onDrawerOpenedHook?.();
  },

  toggle(chatId) {
    const current = get().sessions[chatId]?.open ?? false;
    get().setOpen(chatId, !current);
  },

  setExpanded(chatId, expanded) {
    set(s => {
      const prev = s.sessions[chatId];
      if (!prev) return s;
      const next = reduceRightDrawer(prev, { type: 'setExpanded', expanded });
      return { sessions: { ...s.sessions, [chatId]: next } };
    });
  },

  patchTab(chatId, tabId, patch) {
    set(s => {
      const prev = s.sessions[chatId];
      if (!prev) return s;
      const next = reduceRightDrawer(prev, { type: 'patchTab', tabId, patch });
      return { sessions: { ...s.sessions, [chatId]: next } };
    });
  },

  setWidth(width) {
    set({ width });
  },

  purgeChat(chatId) {
    set(s => {
      if (!(chatId in s.sessions)) return s;
      const sessions = { ...s.sessions };
      delete sessions[chatId];
      return { sessions };
    });
  },
}));

/** 仅供无头单测同步初始态到 SSR 渲染，不改变正式运行时生命周期。 */
export function setRightDrawerForTest(state: RightDrawerStore): () => void {
  const previous = useRightDrawerStore;
  useRightDrawerStore = create<RightDrawerStore>()(() => state);
  return () => { useRightDrawerStore = previous; };
}
