/** 适配锁定版 OMP（已核对至 19.7.1）的图像、音频与视频附件管线。 */
import { constants } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import type { InputMediaKind, InputReceipt } from '@omp-bot/protocol';
import type { AgentSession } from '@oh-my-pi/pi-coding-agent';
import { InternalUrlRouter } from '@oh-my-pi/pi-coding-agent/internal-urls';
import { AudioError, prepareAudioContent } from '@oh-my-pi/pi-coding-agent/utils/audio';
import { ImageInputTooLargeError, InvalidImageDataError, SUPPORTED_INPUT_IMAGE_MIME_TYPES } from '@oh-my-pi/pi-coding-agent/utils/image-input';
import { blobExtensionForImageMimeType } from '@oh-my-pi/pi-coding-agent/utils/image-format';
import { loadImageInput } from '@oh-my-pi/pi-coding-agent/utils/image-loading';
import { tagImageAttachmentSource } from '@oh-my-pi/pi-coding-agent/utils/image-source';
import { persistSessionMediaFile } from '@oh-my-pi/pi-coding-agent/utils/media-file';
import { buildVideoContactSheetPng, probeVideo, VideoError } from '@oh-my-pi/pi-coding-agent/utils/video';
import type { AudioContent, ImageContent } from '@oh-my-pi/pi-ai';
import { modelSupportsVideoRead } from '@oh-my-pi/pi-ai/providers/openai-shared';
import { $env } from '@oh-my-pi/pi-utils';

interface Media {
  /** 以实际内容区分纯音轨 WebM 与视频。 */
  kind: InputMediaKind;
  /** 会话内稳定可读取的原件地址。 */
  ref: string;
  /** 原生媒体、转码/预览或仅文件引用。 */
  delivery: InputReceipt['delivery'];
  /** 模型真正可见的图片或视频联系表。 */
  image?: ImageContent;
  /** 模型真正收到的原音频或转码音频。 */
  audio?: AudioContent;
  /** 未投递原件时给出真实原因。 */
  note?: string;
}

/** 按 SDK 的 local:// 安全创建规则取得本会话的写入路径。 */
export async function locateInputArtifact(session: AgentSession, url: string): Promise<string> {
  const manager = session.sessionManager;
  const path = await InternalUrlRouter.instance().locate(url, {
    localProtocolOptions: {
      getArtifactsDir: () => manager.getArtifactsDir(), getSessionId: () => manager.getSessionId(),
    },
  }, { create: true });
  if (!path) throw new Error('会话附件目录不可用');
  await mkdir(dirname(path), { recursive: true });
  return path;
}

/** 音频与视频引用块只由 SDK 的 Responses 线路编码；模型元数据还必须显式声明能力。 */
function responsesMedia(model: AgentSession['model']): boolean {
  return model?.api === 'openai-responses' || model?.api === 'openai-codex-responses' ||
    model?.api === 'azure-openai-responses' || (model?.api === 'openrouter' && $env.PI_OPENROUTER_RESPONSES !== '0');
}

async function prepareImage(session: AgentSession, path: string): Promise<Media> {
  let loaded;
  try {
    // AgentSession.prompt 的普通轮和排队轮均负责按模型及用户设置做原生缩放。
    loaded = await loadImageInput({ path, resolvedPath: path, cwd: session.sessionManager.getCwd(), autoResize: false });
  } catch (error) {
    if (error instanceof ImageInputTooLargeError) throw new Error('图片超过 20 MiB，不能作为图片发送');
    if (error instanceof InvalidImageDataError) throw new Error('图片无法解码，请重新选择');
    throw new Error('图片无法读取，请重新选择');
  }
  if (!loaded || !SUPPORTED_INPUT_IMAGE_MIME_TYPES.has(loaded.mimeType)) throw new Error('不支持此图片格式');
  const ref = `local://attached-image-${crypto.randomUUID()}.${blobExtensionForImageMimeType(loaded.mimeType)}`;
  try {
    await copyFile(path, await locateInputArtifact(session, ref), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  } catch {
    throw new Error('无法保留图片原件，请保留草稿后重试');
  }
  if (!session.model?.input.includes('image')) return {
    kind: 'image', ref, delivery: 'reference', note: '当前模型不支持图片，仅保留原件引用',
  };
  const image = tagImageAttachmentSource({ type: 'image', data: loaded.data, mimeType: loaded.mimeType }, ref, 'image');
  return { kind: 'image', ref, delivery: 'original', image };
}

async function prepareAudio(session: AgentSession, path: string, signal: AbortSignal, mimeType?: string): Promise<Media> {
  const kept = await persistSessionMediaFile(path, 'audio', session.sessionManager);
  if (!kept) throw new Error('无法保留音频原件，请保留草稿后重试');
  const ref = kept.url;
  if (!responsesMedia(session.model) || !session.model?.input.includes('audio')) return {
    kind: 'audio', ref, delivery: 'reference', note: '当前模型不支持直接接收音频，仅保留原件引用',
  };
  try {
    const prepared = await prepareAudioContent(kept.filePath, { sourcePath: ref, mimeType, signal });
    return prepared.transcoded
      ? { kind: 'audio', ref, delivery: 'preview', audio: prepared.audio, note: '已附转码音频，未发送音频原件' }
      : { kind: 'audio', ref, delivery: 'original', audio: prepared.audio };
  } catch (error) {
    if (!(error instanceof AudioError) && !signal.aborted) throw error;
    return { kind: 'audio', ref, delivery: 'reference',
      note: '无法准备音频（可能缺少 FFmpeg、文件无效、超限或超时），仅保留原件引用' };
  }
}

/** 媒体须经过主进程授权快照；这里保留原件并只装配实际支持的模型输入。 */
export async function prepareMedia(session: AgentSession, kind: InputMediaKind, path: string): Promise<Media> {
  if (kind === 'image') return prepareImage(session, path);
  const signal = AbortSignal.timeout(30_000);
  if (kind === 'audio') return prepareAudio(session, path, signal);

  const model = session.model;
  const vision = model?.input.includes('image') === true;
  const videoRead = model !== undefined && responsesMedia(model) && modelSupportsVideoRead(model);
  const webm = extname(path).toLowerCase() === '.webm';
  let meta;
  let failedProbe = false;
  if (webm || vision || videoRead) {
    try {
      meta = await probeVideo(path, signal);
    } catch (error) {
      if (!(error instanceof VideoError) && !signal.aborted) throw error;
      failedProbe = true;
    }
  }
  if (webm && meta && !meta.videoCodec && meta.audioCodec) return prepareAudio(session, path, signal, 'audio/webm');
  const kept = await persistSessionMediaFile(path, 'video', session.sessionManager);
  if (!kept) throw new Error('无法保留视频原件，请保留草稿后重试');
  const ref = kept.url;
  if (vision || videoRead) {
    try {
      if (meta?.videoCodec) {
        const { png } = await buildVideoContactSheetPng(kept.filePath, meta, signal);
        const image = tagImageAttachmentSource({ type: 'image', ...png }, ref, 'video', { keptPath: ref });
        const note = videoRead
          ? '已附可读取的视频引用，未发送视频原件'
          : '仅发送视频抽帧，未发送视频原件';
        return { kind: 'video', ref, delivery: vision ? 'preview' : 'reference', image, note };
      }
    } catch (error) {
      if (!(error instanceof VideoError) && !signal.aborted) throw error;
    }
  }
  return { kind: 'video', ref, delivery: 'reference', note: vision || videoRead || failedProbe
    ? '无法准备视频抽帧（可能缺少 FFmpeg、文件无效或超时），仅保留原件引用'
    : '当前模型不支持视频或图片，仅保留原件引用' };
}
