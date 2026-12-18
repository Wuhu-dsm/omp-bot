/** 统一右侧抽屉的标签页模型与纯函数状态机。 */
import type { Preview } from '../model';

/** 抽屉默认宽度（像素）。 */
export const RIGHT_DRAWER_DEFAULT_WIDTH = 480;
/** 抽屉最小宽度（像素）。 */
export const RIGHT_DRAWER_MIN_WIDTH = 340;
/** 宽窗并排时为主对话区保留的最小宽度（像素）。 */
export const RIGHT_DRAWER_MAIN_MIN_WIDTH = 360;

/** 统一右侧抽屉支持的全部标签类型。 */
export type RightDrawerTab =
  | { /** 单例：改动审阅。 */ id: 'review'; /** 标签类别。 */ kind: 'review'; /** 顶栏标题。 */ title: string }
  | { /** 单例：工作区文件浏览器。 */ id: 'files'; /** 标签类别。 */ kind: 'files'; /** 顶栏标题。 */ title: string }
  | { /** 单例：计划审阅。 */ id: 'plan'; /** 标签类别。 */ kind: 'plan'; /** 顶栏标题。 */ title: string }
  | { /** 单例：内嵌浏览器。 */ id: 'browser'; /** 标签类别。 */ kind: 'browser'; /** 顶栏标题。 */ title: string }
  | { /** 单例：扩展插件授权。 */ id: 'plugins'; /** 标签类别。 */ kind: 'plugins'; /** 顶栏标题。 */ title: string }
  | { /** 单例：后台活动与命令输出。 */ id: 'jobs'; /** 标签类别。 */ kind: 'jobs'; /** 顶栏标题。 */ title: string }
  | {
    /** 多实例：单终端或只读服务日志。 */ id: `terminal:${string}`;
    /** 标签类别。 */ kind: 'terminal';
    /** 关联终端/服务标签标识。 */ terminalId: string;
    /** 顶栏标题。 */ title: string;
  }
  | {
    /** 多实例：子代理列表或单个子代理详情。 */ id: `subagent:${string}`;
    /** 标签类别。 */ kind: 'subagent';
    /** 省略时显示子代理列表树。 */ agentKey?: string;
    /** 顶栏标题。 */ title: string;
  }
  | {
    /** 多实例：目标全貌详情。 */ id: `goal:${string}`;
    /** 标签类别。 */ kind: 'goal';
    /** 关联目标标识。 */ goalId: string;
    /** 顶栏标题。 */ title: string;
  }
  | {
    /** 多实例：对话流或工具快照触发的文件预览。 */ id: `preview:${string}`;
    /** 标签类别。 */ kind: 'preview';
    /** 预览快照或本地文件引用。 */ preview: Preview;
    /** 顶栏标题（通常为文件名）。 */ title: string;
  };

/** 单个会话对应的右侧抽屉标签状态。 */
export interface RightDrawerState {
  /** 抽屉当前是否展开。 */ open: boolean;
  /** 已打开的标签顺序列表。 */ tabs: RightDrawerTab[];
  /** 当前激活标签 ID。 */ activeTabId?: string;
  /** 是否处于通栏放大态。 */ expanded: boolean;
}

/** 抽屉标签状态机动作。 */
export type RightDrawerAction =
  | { /** 新增或激活指定标签并展开抽屉。 */ type: 'openTab'; /** 目标标签。 */ tab: RightDrawerTab }
  | { /** 切换当前激活标签。 */ type: 'selectTab'; /** 标签 ID。 */ tabId: string }
  | { /** 关闭指定标签；若关空则自动收起抽屉。 */ type: 'closeTab'; /** 标签 ID。 */ tabId: string }
  | { /** 显式设置抽屉开合；开空态自动注入默认「文件」标签。 */ type: 'setOpen'; /** 目标开合态。 */ open: boolean }
  | { /** 切换通栏放大状态。 */ type: 'setExpanded'; /** 是否通栏。 */ expanded: boolean }
  | { /** 更新已有标签标题或数据，不抢占焦点。 */ type: 'patchTab'; /** 标签 ID。 */ tabId: string; /** 局部更新。 */ patch: Partial<RightDrawerTab> };

/** 新建空白抽屉状态。 */
export function emptyRightDrawerState(): RightDrawerState {
  return { open: false, tabs: [], expanded: false };
}

/** 默认兜底标签：工作区文件浏览器。 */
export function defaultRightDrawerTab(): RightDrawerTab {
  return { id: 'files', kind: 'files', title: '文件' };
}

/** 根据工作区宽度计算右侧抽屉允许的最大宽度。 */
export function maxRightDrawerWidth(workspaceWidth: number): number {
  if (!Number.isFinite(workspaceWidth) || workspaceWidth <= 0) return RIGHT_DRAWER_DEFAULT_WIDTH;
  return Math.max(RIGHT_DRAWER_MIN_WIDTH, Math.round(workspaceWidth - RIGHT_DRAWER_MAIN_MIN_WIDTH));
}

/** 将期望宽度夹紧到合法范围。 */
export function clampRightDrawerWidth(width: number, workspaceWidth: number): number {
  const max = maxRightDrawerWidth(workspaceWidth);
  return Math.max(RIGHT_DRAWER_MIN_WIDTH, Math.min(max, Math.round(width)));
}

/** 按文件/快照生成稳定预览标签键，同一文件重复点击直接激活并更新。 */
export function previewTabKey(preview: Preview): `preview:${string}` {
  const source = preview.snapshot;
  const path = 'read' in source && source.read?.target ? source.read.target : source.path;
  return `preview:${path || 'untitled'}`;
}

/** 纯函数更新单会话右侧抽屉状态。 */
export function reduceRightDrawer(state: RightDrawerState, action: RightDrawerAction): RightDrawerState {
  switch (action.type) {
    case 'openTab': {
      const exists = state.tabs.some(item => item.id === action.tab.id);
      const tabs = exists
        ? state.tabs.map(item => (item.id === action.tab.id ? action.tab : item))
        : [...state.tabs, action.tab];
      return { ...state, open: true, tabs, activeTabId: action.tab.id };
    }
    case 'selectTab': {
      if (!state.tabs.some(item => item.id === action.tabId)) return state;
      return { ...state, open: true, activeTabId: action.tabId };
    }
    case 'closeTab': {
      const idx = state.tabs.findIndex(item => item.id === action.tabId);
      if (idx === -1) return state;
      const tabs = state.tabs.filter(item => item.id !== action.tabId);
      if (tabs.length === 0) {
        return { open: false, tabs: [], activeTabId: undefined, expanded: false };
      }
      const nextActive = state.activeTabId === action.tabId
        ? tabs[Math.min(idx, tabs.length - 1)]?.id
        : state.activeTabId;
      return { ...state, tabs, activeTabId: nextActive };
    }
    case 'setOpen': {
      if (!action.open) return { ...state, open: false, expanded: false };
      if (state.tabs.length > 0) {
        const activeTabId = state.activeTabId && state.tabs.some(t => t.id === state.activeTabId)
          ? state.activeTabId
          : state.tabs[0].id;
        return { ...state, open: true, activeTabId };
      }
      const fallback = defaultRightDrawerTab();
      return { open: true, tabs: [fallback], activeTabId: fallback.id, expanded: false };
    }
    case 'setExpanded':
      return state.open ? { ...state, expanded: action.expanded } : state;
    case 'patchTab': {
      const exists = state.tabs.some(item => item.id === action.tabId);
      if (!exists) return state;
      return {
        ...state,
        tabs: state.tabs.map(item => (item.id === action.tabId ? ({ ...item, ...action.patch } as RightDrawerTab) : item)),
      };
    }
  }
}

/** 取当前激活标签；抽屉未开时返回空。 */
export function activeRightDrawerTab(state: RightDrawerState): RightDrawerTab | undefined {
  if (!state.open || !state.tabs.length) return undefined;
  return state.tabs.find(item => item.id === state.activeTabId) ?? state.tabs[0];
}
