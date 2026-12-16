/** 正文与主进程使用同一套路由规则。识别文件引用不访问磁盘，也不将网址解释成路径。 */
export interface FileReference {
  /** 不含行定位的本机路径。 */ path: string;
  /** 文本行定位。 */ start?: number;
  /** 结束行（含）。 */ end?: number;
}

/** 链接目标按 URI 解码；代码中的百分号、井号和空格属于文件名。 */
export function fileReference(raw: string, link = false): FileReference | undefined {
  let path = raw.trim();
  const location = /(?:#L(\d+)(?:-L?(\d+))?|:(\d+)(?::\d+)?)$/i.exec(path);
  if (location) path = path.slice(0, location.index);
  const fileUrl = /^file:\/\//i.test(path);
  if (link || fileUrl) {
    if (fileUrl) {
      if (!/^file:\/\/(?:localhost)?\//i.test(path)) return;
      path = path.replace(/^file:\/\/(?:localhost)?/i, '');
    }
    try { path = decodeURIComponent(path.split(/[?#]/, 1)[0]); } catch { return; }
    path = path.replace(/^\/(?=[a-z]:[\\/])/i, '');
  }
  if (!path || path.length > 4096 || /[\x00-\x1f<>"|?*`]|^[\\/]{2}|[\\/]$/.test(path)) return;
  const rest = path.replace(/^[a-z]:[\\/]/i, '');
  if (!rest || rest.includes(':') || /(?:^|[\\/])\.{1,2}$/.test(rest)) return;
  if (!link && !/[\\/]/.test(path) && !/^(?:[\p{L}\p{N}_.@+() -]*\.[\p{L}][\p{L}\p{N}_+-]*|Dockerfile|Makefile|LICENSE|README)$/iu.test(path)) return;
  if (!link && /(?:\s[\\/]|[\\/]\s|^(?:cd|cat|ls|rm|git|bun|npm|node|python|sh|bash)\s)/i.test(path)) return;
  return { path, start: location ? Number(location[1] ?? location[3]) : undefined, end: location?.[2] ? Number(location[2]) : undefined };
}

// 普通文本中的单独文件名仅匹配常用后缀，避免把域名和小数当文件；有分隔符或定界符时不限制后缀。
const plain = /(?<![\w@.:/\\-])(?:(?:[a-z]:[\\/]|\.{0,2}[\\/]|[\w.-]+[\\/])[^\s<>"'`|?*，。、；：！？（）【】《》“”‘’()[\]{},;]+|[\w.-]+\.(?:html?|txt|md|json|ya?ml|csv|log|pdf|png|jpe?g|webp|svg|gif|zip|docx?|xlsx?|pptx?|[cm]?[jt]sx?|css|py|rs|go|java|cpp)(?![\w./\\]))/gi;

/** 在自然语言中保留路径两侧的标点与空白。 */
export function* plainReferences(text: string) {
  for (const match of text.matchAll(plain)) {
    const raw = match[0].replace(/[.!]+$/, '');
    if (!/\.[\p{L}\d_+-]+(?:(?::\d+){1,2}|#L\d+(?:-L?\d+)?)?$/iu.test(raw)) continue;
    const ref = fileReference(raw);
    if (ref) yield { index: match.index, length: raw.length, ref };
  }
}

/** 只登记本次实际收到的本地引用；不把路径前缀扩展成目录授权。 */
export function recordReferences(text: string, paths: Set<string>) {
  if (!text) return;
  for (const { ref } of plainReferences(text)) paths.add(ref.path);
  for (const match of text.matchAll(/`([^`\r\n]+)`|\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+(?:\([^()\n]*\)[^\s)]*)*))/g)) {
    const raw = match[1] ?? match[2] ?? match[3];
    const ref = fileReference(raw, !match[1]);
    if (ref) paths.add(ref.path);
  }
}
