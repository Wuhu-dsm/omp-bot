/** 运行中乐观附件的构造与结算衔接，保证发送瞬间可见且结算后无闪回或重复渲染。 */
import type { ImageAnchor, InputReceipt, MessageEndPayload, TurnSettlement, UserEntryTarget } from '@omp-bot/protocol';
import type { ComposerAsset } from '../../shared/input';
import type { PendingInput, Turn } from '../model';
import { trimTrailingBlankLines } from './input';

/** 从输入器草稿提取发送瞬间的乐观附件快照（保留本地缩略图与授权标识）。 */
export function pendingInputsFromDraft(files: readonly ComposerAsset[], anchors?: readonly ImageAnchor[]): PendingInput[] | undefined {
  if (!files.length) return undefined;
  const input = (asset: ComposerAsset): PendingInput => asset.kind === 'paste'
    ? { kind: 'paste', name: '粘贴文本', delivery: asset.mode === 'file' ? 'reference' : 'inline' }
    : { kind: asset.kind, name: asset.name, thumbnail: asset.thumbnail, assetId: asset.id };
  if (!anchors?.length) return files.map(input);
  const byId = new Map<string, PendingInput>();
  for (const file of files) if (file.kind === 'image') byId.set(file.id, input(file));
  const placed = new Set<string>();
  const items: PendingInput[] = [];
  for (const { assetId, offset } of anchors) {
    const image = byId.get(assetId);
    if (!image) continue;
    items.push({ ...image, offset });
    placed.add(assetId);
  }
  for (const file of files) if (file.kind === 'paste' || !placed.has(file.id)) items.push(input(file));
  return items;
}

/** 从历史已核实回执构造改发重跑期间的乐观附件快照。 */
export function pendingInputsFromReceipts(items?: readonly InputReceipt[], offsets?: readonly number[],
  thumbnails?: Turn['inputThumbnails']): PendingInput[] | undefined {
  let index = 0;
  return items?.map(item => ({
    ...item,
    ...(item.kind === 'image' && item.offset !== undefined && offsets && { offset: offsets[index++] }),
    ...(item.ref && thumbnails?.[item.ref] && { thumbnail: thumbnails[item.ref] }),
  }));
}

/** 只按同一用户条目的授权回执读取附件，不解读正文中的标签。 */
export function inputReceipts(inputs?: TurnSettlement['inputs'], target?: UserEntryTarget) {
  return typeof target === 'string' ? inputs?.find(input => input.entryId === target)?.items : undefined;
}

/** 附件轨与内联标记使用同一份有序回执；旧式图片没有编号。 */
export function positionedImageOffsets(items?: readonly PendingInput[]): number[] | undefined {
  let offsets: number[] | undefined;
  for (const item of items ?? []) {
    if (item.kind === 'image' && item.offset !== undefined) (offsets ??= []).push(item.offset);
  }
  return offsets;
}

/** 交付事件以原生回执修正正文及原位图片，未独立回传的旧式附件仍等整轮结算。 */
export function projectDeliveredUser(payload: MessageEndPayload, pending?: PendingInput[]) {
  const { text, positionedInputs } = payload;
  if (positionedInputs === undefined) return { text: trimTrailingBlankLines(text ?? ''), pendingInputs: pending };
  const actual: PendingInput[] = positionedInputs.map((item, index) => {
    const previous = pending?.[index];
    return previous?.offset !== undefined && previous.thumbnail ? { ...item, thumbnail: previous.thumbnail } : item;
  });
  for (const item of pending ?? []) if (item.offset === undefined) actual.push(item);
  return { text: text ?? '', pendingInputs: actual };
}

/** 轮首在 SDK 确认的位置原位更新，不重新追加已发送消息。 */
export function alignDeliveredHead(turn: Turn, payload: MessageEndPayload): Turn {
  const { text: user, pendingInputs } = projectDeliveredUser(payload, turn.pendingInputs);
  return { ...turn, user, pendingInputs };
}

/** 将已结算图片回执与发送瞬间的乐观缩略图配对，供 local:// 原图加载完成前无缝过渡。 */
export function matchPendingThumbnails(
  settled: readonly InputReceipt[],
  pending?: readonly PendingInput[],
): Record<string, string> | undefined {
  if (!settled.length || !pending?.length) return undefined;
  const used = new Set<number>();
  let matched: Record<string, string> | undefined;
  for (let i = 0; i < settled.length; i++) {
    const item = settled[i];
    if (item.kind !== 'image' || !item.ref) continue;
    let index = -1;
    const direct = pending[i];
    if (direct?.thumbnail && !used.has(i) && direct.kind === 'image' &&
        (direct.ref === item.ref || (!direct.ref && (direct.name === item.name || direct.offset !== undefined)))) index = i;
    else index = pending.findIndex((candidate, idx) => !used.has(idx) && candidate.kind === 'image' && candidate.thumbnail &&
      (candidate.ref ? candidate.ref === item.ref : candidate.name === item.name));
    if (index === -1) continue;
    used.add(index);
    (matched ??= {})[item.ref] = pending[index].thumbnail!;
  }
  return matched;
}

/** 在 agent_end 正式回执到达后，将已知缩略图交接至轮次并清理已结算的乐观附件。 */
export function settleTurnInputs(turn: Turn, settledInputs?: TurnSettlement['inputs']): void {
  if (!settledInputs) return;
  const byEntry = new Map(settledInputs.map(entry => [entry.entryId, entry.items]));
  const settle = (target: UserEntryTarget | undefined, pending: PendingInput[]) => {
    const items = typeof target === 'string' ? byEntry.get(target) : undefined;
    const thumbs = items && matchPendingThumbnails(items, pending);
    if (thumbs) turn.inputThumbnails = { ...turn.inputThumbnails, ...thumbs };
  };
  if (turn.pendingInputs?.length) {
    settle(turn.userEntry, turn.pendingInputs);
    turn.pendingInputs = undefined;
  }
  for (let i = 0; i < turn.blocks.length; i++) {
    const block = turn.blocks[i];
    if (block.kind !== 'user' || !block.pendingInputs?.length) continue;
    const { pendingInputs, ...rest } = block;
    settle(block.userEntry, pendingInputs);
    turn.blocks[i] = rest;
  }
}
