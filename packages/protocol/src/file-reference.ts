/** 内核、主进程与正文共用的文件引用语法；识别候选不授予磁盘权限。 */
export interface FileReference {
  /** 不含行定位的本机路径或受支持的只读协议地址。 */ path: string;
  /** 文本行定位。 */ start?: number;
  /** 结束行（含）。 */ end?: number;
}

/** 协议是否可链接、是否有本机文件由内核按会话决定。 */
interface ProtocolReference {
  /** 规范化后的小写协议名。 */ scheme: string;
  /** 协议前缀之后的目标相对路径。 */ target: string;
}

// 只凭最后一段的文件名特征识别，斜杠本身也会出现在分支名和目录中。
const fileSuffix = /\.[\p{L}][\p{L}\p{N}_+-]*$/u;
const extensionlessFile = /^(?:Dockerfile|Makefile|LICENSE|README)$/i;
const protocolPattern = /^(local|skill|rule|agent|memory|omp|history):\/\/(.+)$/i;

/** 识别受支持的只读本地文件协议，兼容单斜杠 local:/ 写法。 */
export function protocolReference(path: string): ProtocolReference | undefined {
  const normalized = path.replace(/^local:\/(?!\/)/i, 'local://');
  const match = protocolPattern.exec(normalized);
  if (!match) return;
  return { scheme: match[1].toLowerCase(), target: match[2] };
}

/** 链接目标按 URI 解码；代码中的百分号、井号和空格属于文件名。 */
export function fileReference(raw: string, link = false): FileReference | undefined {
  let path = raw.trim();
  const location = /(?:#L(\d+)(?:-L?(\d+))?|(?::raw)?:(\d+)(?:-(\d+)|:\d+)?(?::raw)?|:raw)$/i.exec(path);
  if (location) path = path.slice(0, location.index);
  const start = location?.[1] ?? location?.[3];
  const end = location?.[2] ?? location?.[4];
  const protocol = protocolReference(path);
  if (protocol) {
    let target = protocol.target.split(/[?#]/, 1)[0];
    // local 的首段也是路径。只解码一次；其他协议保留 SDK 需要的原始地址。
    if (protocol.scheme === 'local') {
      try { target = decodeURIComponent(target.replaceAll('\\', '/').replace(/^\//, '')); } catch { return; }
      if (target.includes(':') || target.includes('\\') || target.split('/').some(part => !part || part === '..' || part === '.')) return;
    }
    if (!target || target.length > 4096 || /[\x00-\x1f<>"|?*`]|^[\\/]|[\\/]$/.test(target)) return;
    return {
      path: `${protocol.scheme}://${target}`,
      start: start ? Number(start) : undefined,
      end: end ? Number(end) : undefined,
    };
  }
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
  if (!rest || rest.includes(':')) return;
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const name = path.slice(separator + 1);
  if (!fileSuffix.test(name) && !extensionlessFile.test(name)) return;
  if (!link && separator < 0 && !/^[\p{L}\p{N}_.@+() -]+$/u.test(name)) return;
  if (!link && /(?:\s[\\/]|[\\/]\s|^(?:cd|cat|ls|rm|git|bun|npm|node|python|sh|bash)\s)/i.test(path)) return;
  return { path, start: start ? Number(start) : undefined, end: end ? Number(end) : undefined };
}

// 普通文本中的单独文件名只匹配常用后缀；路径和受支持协议候选统一交给 fileReference 解析。
const plain = /(?<![\w@.:/\\-])(?:(?:local:\/(?!\/)|[a-z][a-z\d+.-]+:\/\/|[a-z]:[\\/]|\.{0,2}[\\/]|[\w.-]+[\\/])[^\s<>"'`|?*，。、；：！？（）【】《》“”‘’()[\]{},;]+|[\w.-]+\.(?:html?|txt|md|json|ya?ml|csv|log|pdf|png|jpe?g|webp|svg|gif|zip|docx?|xlsx?|pptx?|[cm]?[jt]sx?|css|py|rs|go|java|cpp)(?:#L\d+(?:-L?\d+)?|(?::raw)?:\d+(?:-\d+|:\d+)?)?(?![\w./\\]))/gi;

/** 在自然语言中保留路径两侧的标点与空白。 */
export function* plainReferences(text: string) {
  for (const match of text.matchAll(plain)) {
    const raw = match[0].replace(/[.!]+$/, '');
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
