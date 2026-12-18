import { createHash } from 'node:crypto';

/** 供应商请求分开核对输入附件与工具返回的图片；不保存内容。 */
export function mediaEvidence(messages) {
  const refs = { image: new Set(), audio: new Set(), video: new Set(), paste: new Set() };
  let images = 0, toolImages = 0, audios = 0, videos = 0;
  for (const message of messages) {
    if (message.role === 'tool' && Array.isArray(message.content)) {
      for (const block of message.content) if (block?.type === 'image_url' && block.image_url?.url) toolImages++;
    }
    if (message.role !== 'user') continue;
    for (const block of Array.isArray(message.content) ? message.content : [message.content]) {
      if (block?.type === 'image_url' && block.image_url?.url) images++;
      if (block?.type === 'input_audio' && block.input_audio?.data) audios++;
      if (block?.type === 'input_video_reference' && block.input_video_reference) videos++;
      const text = typeof block === 'string' ? block : block?.text;
      if (!text) continue;
      for (const [uri, kind] of text.matchAll(/local:\/\/(?:attached-)?(image|audio|video|paste)-[\w.-]+/g)) refs[kind].add(uri);
    }
  }
  return { images, toolImages, audios, videos, local: Object.fromEntries(Object.entries(refs).map(([kind, names]) => [kind, names.size])) };
}

/** 只取一条实际用户请求：图像块用摘要验序，正文里仅把受 SDK 格式约束的原子分段。 */
export function inputImageOrder(message, fingerprint = bytes => createHash('sha256').update(bytes).digest('hex')) {
  const blocks = Array.isArray(message.content) ? message.content : [message.content];
  const text = blocks.map(block => typeof block === 'string' ? block : block?.type === 'text' ? block.text : '')
    .map(text => text.replace(/^(?:<|&lt;)system-reminder>[\s\S]*?(?:<|&lt;)\/system-reminder>(?:\r?\n)*/, '')).join('');
  const pixels = blocks.flatMap(block => {
    const data = /^data:image\/[^;]+;base64,([A-Za-z0-9+/=]+)$/.exec(block?.image_url?.url ?? '')?.[1];
    return data ? [fingerprint(Buffer.from(data, 'base64'))] : [];
  });
  const positions = [];
  let start = 0;
  for (const match of text.matchAll(/<IMG id="(\d+)"(?: size="(\d+x\d+)")?(?: path="[^"]*")?\/>/g)) {
    positions.push(text.slice(start, match.index), { id: Number(match[1]), size: match[2] });
    start = match.index + match[0].length;
  }
  positions.push(text.slice(start));
  return { positions, pixels };
}
