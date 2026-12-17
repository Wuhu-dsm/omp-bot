/** 运行中乐观附件的构造与结算衔接，保证发送瞬间可见且结算后无闪回或重复渲染。 */
import type { InputReceipt, TurnSettlement } from '@omp-bot/protocol';
import type { ComposerAsset } from '../../shared/input';
import type { PendingInput, Turn } from '../model';

/** 从输入器草稿提取发送瞬间的乐观附件快照（保留本地缩略图与授权标识）。 */
export function pendingInputsFromDraft(files: readonly ComposerAsset[]): PendingInput[] | undefined {
  if (!files.length) return undefined;
  return files.map(asset => asset.kind === 'paste'
    ? { kind: 'paste', name: '粘贴文本', delivery: asset.mode === 'file' ? 'reference' : 'inline' }
    : {
        kind: asset.kind,
        name: asset.name,
        ...(asset.thumbnail && { thumbnail: asset.thumbnail }),
        assetId: asset.id,
      });
}

/** 从历史已核实回执构造改发重跑期间的乐观附件快照。 */
export function pendingInputsFromReceipts(items?: readonly InputReceipt[]): PendingInput[] | undefined {
  if (!items?.length) return undefined;
  return items.map(({ kind, name, delivery, ref }) => ({
    kind,
    name,
    delivery,
    ...(ref && { ref }),
  }));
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
    if (direct && !used.has(i) && direct.kind === 'image' && direct.thumbnail) {
      index = i;
    } else {
      index = pending.findIndex((candidate, idx) =>
        !used.has(idx) && candidate.kind === 'image' && Boolean(candidate.thumbnail) && candidate.name === item.name);
      if (index === -1) {
        index = pending.findIndex((candidate, idx) =>
          !used.has(idx) && candidate.kind === 'image' && Boolean(candidate.thumbnail));
      }
    }
    if (index === -1) continue;
    used.add(index);
    (matched ??= {})[item.ref] = pending[index].thumbnail!;
  }
  return matched;
}

/** 在 agent_end 正式回执到达后，将已知缩略图交接至轮次并清理已结算的乐观附件。 */
export function settleTurnInputs(turn: Turn, settledInputs?: TurnSettlement['inputs']): void {
  const byEntry = new Map(settledInputs?.map(entry => [entry.entryId, entry.items]));
  let thumbnails = turn.inputThumbnails ? { ...turn.inputThumbnails } : undefined;
  const merge = (extra?: Record<string, string>) => {
    if (extra) thumbnails = { ...thumbnails, ...extra };
  };

  if (turn.pendingInputs?.length) {
    const settled = typeof turn.userEntry === 'string' ? byEntry.get(turn.userEntry) : undefined;
    if (settled?.length) {
      merge(matchPendingThumbnails(settled, turn.pendingInputs));
      turn.pendingInputs = undefined;
    } else if (settledInputs) {
      turn.pendingInputs = undefined;
    }
  }

  for (let i = 0; i < turn.blocks.length; i++) {
    const block = turn.blocks[i];
    if (block.kind !== 'user' || !block.pendingInputs?.length) continue;
    const settled = typeof block.userEntry === 'string' ? byEntry.get(block.userEntry) : undefined;
    if (settled?.length) {
      merge(matchPendingThumbnails(settled, block.pendingInputs));
      const { pendingInputs: _drop, ...rest } = block;
      turn.blocks[i] = rest;
    } else if (settledInputs) {
      const { pendingInputs: _drop, ...rest } = block;
      turn.blocks[i] = rest;
    }
  }

  if (thumbnails && Object.keys(thumbnails).length) turn.inputThumbnails = thumbnails;
}
