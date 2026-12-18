/** 会话提醒只依赖事件发生时的阅读和运行状态，不依赖组件渲染次数。 */
import type { SessionNotice } from '../../shared/desktop';
import type { Chat, Request, Workbench } from '../model';

/** 对话末项可见且未被探索等弹层或分栏预览打断，才视为正在阅读。 */
export function isViewing(state: Pick<Workbench, 'active' | 'foreground' | 'reading' | 'modal' | 'preview'>, id: string): boolean {
  return state.foreground && state.active === id && state.reading === id && !state.modal && !state.preview;
}

/** 对已写定的整轮结果分类，不把工具失败或重试中的错误当成终态。 */
export function settledNotice(stopped: boolean, blocked: Chat['blocked'], error?: string): Exclude<SessionNotice, 'request'> | undefined {
  if (stopped) return;
  if (blocked === 'unknown') return 'review';
  return blocked === 'offline' || error ? 'failed' : 'complete';
}

/** 待答队列和停驻卡只接收需要用户答复的交互。 */
export function isBlockingRequest({ request }: Request): boolean {
  if (request.fireAndForget) return false;
  switch (request.method) {
    case 'confirm': case 'select': case 'input': case 'editor': case 'form': return true;
    default: return false;
  }
}

/** 计算多请求队列变更后停驻区应聚焦的活跃请求标识，避免并发新请求抢走正在作答的焦点。 */
export function selectNextRequestId(
  requests: Request[],
  currentActiveId?: string,
  removedIndex?: number,
): string | undefined {
  const blocking = requests.filter(isBlockingRequest);
  if (!blocking.length) return undefined;
  if (currentActiveId && blocking.some(req => req.requestId === currentActiveId)) return currentActiveId;
  if (removedIndex !== undefined && removedIndex >= 0) {
    return blocking[Math.min(removedIndex, blocking.length - 1)]?.requestId;
  }
  return blocking[0]?.requestId;
}
