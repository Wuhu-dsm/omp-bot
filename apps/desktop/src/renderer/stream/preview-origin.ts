import type { Preview } from '../model';
import { useWorkbench } from '../store';

/** 未落盘的分支与来源会话共用文件授权，检查与实际打开必须使用相同路由。 */
export function usePreviewRoute(chatId: string) {
  return useWorkbench(s => {
    const chat = s.chats.find(c => c.id === chatId);
    return !chat?.tab && chat?.fork ? chat.fork.sourcePath : chatId;
  });
}

interface Origin {
  /** 仅对应当次预览，不跨快照归焦。 */ snapshot: Preview['snapshot'];
  /** 直接归焦时保留原按钮。 */ anchor: HTMLButtonElement;
  /** 轮次重新挂载时仍能查找原位置。 */ turn?: string;
  /** 折叠后工具可能卸载，组头仍可操作。 */ group?: string;
  /** 连续读取收起后优先回到能再展开本项的标题。 */ readRun?: string;
  /** 同次调用重新挂载时优先回到工具行。 */ call?: string;
}
let origin: Origin | undefined;

/** 工具行和正文文件共用焦点来源，关闭后优先回到原控件。 */
export function openFilePreview(preview: Preview, anchor: HTMLButtonElement) {
  origin = {
    snapshot: preview.snapshot, anchor,
    turn: anchor.closest<HTMLElement>('.stream-turn')?.dataset.turn,
    group: anchor.closest<HTMLElement>('.mixed-group')?.dataset.group,
    readRun: anchor.closest<HTMLElement>('[data-read-run]')?.dataset.readRun,
    call: anchor.closest<HTMLElement>('.tool-row')?.dataset.call,
  };
  useWorkbench.getState().inspect(preview);
}

/** 搜索进入预览时没有原始工具按钮，允许预览接管焦点。 */
export function hasPreviewOrigin(snapshot: Preview['snapshot']) {
  return origin?.snapshot === snapshot && origin.anchor.isConnected;
}

/** 会话切换或搜索接管预览时，释放旧工具行。 */
export function forgetPreviewOrigin(snapshot: Preview['snapshot']) {
  if (origin?.snapshot === snapshot) origin = undefined;
}

function focusable(target: HTMLElement | null | undefined): target is HTMLElement {
  return Boolean(target?.isConnected && !target.closest('[inert], [hidden]')
    && !target.matches(':disabled, [aria-disabled=true]') && target.getClientRects().length);
}

/** 原行不可用时按读取段、混合组、用时、对话区的顺序归焦。 */
export function restorePreviewFocus(snapshot: Preview['snapshot'], panel: HTMLElement) {
  const previous = origin?.snapshot === snapshot ? origin : undefined;
  origin = undefined;
  const reader = panel.parentElement?.querySelector<HTMLElement>('.stream-scroll');
  const turn = previous?.turn && reader?.querySelector<HTMLElement>(`.stream-turn[data-turn="${CSS.escape(previous.turn)}"]`);
  const call = previous?.call && turn ? turn.querySelector(`.tool-row[data-call="${CSS.escape(previous.call)}"]`) : null;
  const control = previous?.anchor.matches('.computer-shot') ? '.computer-shot'
    : previous?.anchor.matches('.tool-changes') ? '.tool-changes' : '.tool-file, .tool-read';
  const readBundle = previous?.readRun && turn
    ? turn.querySelector<HTMLButtonElement>(`[data-read-bundle="${CSS.escape(previous.readRun)}"] > button`) : null;
  const group = previous?.group && turn
    ? turn.querySelector<HTMLElement>(`.mixed-group[data-group="${CSS.escape(previous.group)}"] .mixed-title`) : null;
  const duration = turn ? turn.querySelector<HTMLElement>('.stream-duration') : null;
  const target = [previous?.anchor, call?.querySelector<HTMLButtonElement>(`button:is(${control})`), readBundle, group, duration].find(focusable);
  if (!target) {
    reader?.focus({ preventScroll: true });
    return;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
