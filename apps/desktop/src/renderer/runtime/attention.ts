/** 会话提醒只依赖事件发生时的阅读和运行状态，不依赖组件渲染次数。 */
import type { SessionNotice } from '../../shared/desktop';
import type { Chat, Request, Workbench } from '../model';

/** 对话末项可见且未被弹层或分栏预览打断，才视为正在阅读。 */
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
