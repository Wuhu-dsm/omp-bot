/** 只有用户在主输入框明确提交才授予本机执行意图；改发不继承该权限。 */
import type { ImageAnchor, LocalShellMode } from '@omp-bot/protocol';
import type { ComposerAsset } from '../../shared/input';
import type { Draft } from '../model';
import { selectedOptions } from '../model-options';

/** 先取最长的前缀，裸标点或有缩进的引用不是命令。 */
export function localIntent(text: string): LocalShellMode | undefined {
  if (!text.startsWith('!')) return;
  const hidden = text[1] === '!';
  if (text.slice(hidden ? 2 : 1).trim()) return hidden ? 'private' : 'context';
}

/** 文件路径由主进程还原，客户端只传短标识，避免复制二进制预览。 */
function ticket(asset: ComposerAsset): ComposerAsset {
  if (asset.kind === 'paste') return asset;
  const { id, name, kind } = asset;
  return { id, name, kind };
}

/** 将草稿附件列表转为不含二进制预览的轻量凭据数组（供普通发送与引导目标共用）。 */
export function assetTickets(files?: readonly ComposerAsset[]): ComposerAsset[] | undefined {
  return files?.length ? files.map(ticket) : undefined;
}

/** 附件行与命令行共用的可读短名称。 */
export function assetName(asset: ComposerAsset): string {
  return asset.kind === 'paste' ? '粘贴文本' : asset.name;
}

/** 判断待发草稿是否属于本地命令或斜杠指令（不能作为普通模型消息或插话发送）。 */
export function isLocalQueueItem(draft: Draft): boolean {
  return Boolean(localIntent(draft.text)) || draft.text.trimStart().startsWith('/');
}

/** 裁去末尾纯空行，避免展示层渲染附件分隔符或多余尾部空行。 */
export function trimTrailingBlankLines(text: string): string {
  return text.replace(/(?:\r?\n[ \t]*)+$/u, '');
}

/** 把原有锚点裁进将要发送的正文范围，同时保留被裁空白上的图片。 */
export function cropImageAnchors(anchors: readonly ImageAnchor[] | undefined, start: number, length: number): ImageAnchor[] | undefined {
  return anchors?.length ? anchors.map(({ assetId, offset }) => ({
    assetId, offset: Math.max(0, Math.min(length, offset - start)),
  })) : undefined;
}

/** 主消息、改发与显式插话的入站快照。 */
export function sendInput(draft: Draft, editedText?: string) {
  const localBash = editedText === undefined ? localIntent(draft.text) : undefined;
  const assets = editedText === undefined && draft.files.length ? draft.files.map(ticket) : undefined;
  if (localBash && assets) throw new Error('本地命令不能携带附件');
  const model = draft.model;
  const right = editedText === undefined && !localBash ? draft.text.trimStart() : draft.text;
  const message = editedText ?? (localBash ? right : right.trimEnd());
  const imageAnchors = editedText === undefined && assets && cropImageAnchors(draft.imageAnchors, draft.text.length - right.length, message.length);
  return {
    message, ...(imageAnchors && { imageAnchors }),
    ...(assets && { assets }), ...(localBash && { localBash }),
    ...(model && { provider: model.provider, modelId: model.id, ...selectedOptions(model, draft.choices) }),
    permission: draft.permission,
  };
}
