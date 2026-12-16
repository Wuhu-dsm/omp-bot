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
