/** 切换右栏不更改会话，也不把遮挡状态推断为作业终止。 */
export type WorkspaceDrawer = 'subagent' | 'jobs' | 'review' | 'plan' | 'terminal' | 'files' | 'browser' | 'plugins' | 'goal' | 'preview';
type Disclosure = 'auto' | 'open' | 'closed';

interface NavigationState {
  /** 同一工作区至多打开一个右栏。 */ drawer?: WorkspaceDrawer;
  /** 右栏是否由用户主动放大。 */ expanded: boolean;
  /** 当前工作区的手动概览偏好。 */ disclosure: Disclosure;
  /** 打开右栏以前的概览偏好，用于关闭后回到来源。 */ restore?: Disclosure;
}

type NavigationAction =
  | { /** 手动收展概览。 */ type: 'overview'; /** 是否打开概览。 */ open: boolean }
  | { /** 展示指定右栏。 */ type: 'open'; /** 目标右栏。 */ drawer: WorkspaceDrawer; /** 是否通过概览中的条目进入。 */ fromOverview: boolean }
  | { /** 关闭指定右栏。 */ type: 'close'; /** 等待关闭的右栏。 */ drawer: WorkspaceDrawer }
  | { /** 放大或还原右栏。 */ type: 'expand'; /** 确认操作所属的右栏。 */ drawer: WorkspaceDrawer; /** 是否放大。 */ expanded: boolean };

/** 切回会话时只恢复原有子代理视图，不重启后台监视。 */
export function initialNavigation(drawer?: WorkspaceDrawer, expanded = false): NavigationState {
  return { drawer, expanded, disclosure: 'auto' };
}

/** 展示位置与抽屉互斥独立于业务详情的选择。 */
export function navigateWorkspace(state: NavigationState, action: NavigationAction): NavigationState {
  switch (action.type) {
    case 'overview': return { ...state, disclosure: action.open ? 'open' : 'closed' };
    case 'open':
      if (state.drawer === action.drawer && !action.fromOverview) return state;
      return { drawer: action.drawer, expanded: false, disclosure: 'auto',
        restore: state.drawer ? action.fromOverview ? 'open' : state.restore : state.disclosure };
    case 'close':
      return state.drawer === action.drawer ? { ...initialNavigation(), disclosure: state.restore ?? 'auto' } : state;
    case 'expand':
      return state.drawer === action.drawer ? { ...state, expanded: action.expanded } : state;
  }
}

/** 工作区不到两栏所需空间时，抽屉改用覆盖布局。 */
export function isNarrowWorkspace(width: number) {
  return width < 830;
}

/** 只有真实可见的概览与抽屉可驱动作业展示查询。 */
export function workspaceLayout(state: NavigationState, narrow: boolean, visible: boolean, overviewOpen?: boolean): {
  /** 工作区容纳不下两栏。 */ narrow: boolean;
  /** 概览已展开并未被右栏挡住。 */ overview: boolean;
  /** 右栏覆盖主区，主列保持原尺寸。 */ covered: boolean;
  /** 原生作业展示请求的用途。 */ display: 'overview' | 'full' | undefined;
} {
  const covered = Boolean(state.drawer && (narrow || state.expanded));
  const overview = overviewOpen === false
    ? false
    : !covered && (
      overviewOpen === true
        ? !state.drawer || state.disclosure === 'open'
        : state.disclosure === 'open' || (state.disclosure === 'auto' && !state.drawer && !narrow)
    );
  return { narrow, overview, covered, display: !visible ? undefined : state.drawer === 'jobs' ? 'full' : overview ? 'overview' : undefined };
}
