/** 文件权限随窗口和会话持有。只记路径，用户打开正文引用时才读取文件。 */
import { readFile, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { protocolReference, recordReferences, type EventBody, type MessageEndPayload, type ToolEventPayload, type TurnSettlement } from '@omp-bot/protocol';
import type { FileTarget, LocalFile } from '../shared/local-file';

const media: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};
const textLimit = 1024 * 1024;
const mediaLimit = 20 * textLimit;

/** 展示目标和旧版 readPath 都不是本地文件授权。 */
function toolFile(event: EventBody): string | undefined {
  if (event.type !== 'tool_end' || event.isError) return;
  const payload = event.payload as ToolEventPayload | undefined;
  if (!payload || payload.denied) return;
  if (event.toolName === 'write' || event.toolName === 'edit' || event.toolName === 'apply_patch') return payload.snapshot?.path;
  if (event.toolName !== 'read') return;

  const { read, snapshot, readPath } = payload;
  if (!read) return snapshot?.path;
  if (read.source !== 'file') return;
  switch (read.result) {
    case 'text':
    case 'full':
    case 'lines':
    case 'empty':
    case 'partial':
      return snapshot?.path;
    case 'image':
    case 'imageInfo':
    case 'audio':
    case 'video':
      return readPath;
  }
}

/** 生成中的路径只授权当前文本，不能把半截文件名永久登记到会话。 */
class SessionFiles {
  readonly paths = new Set<string>();
  private partial = '';
  private partialPaths?: Set<string>;
  private readonly checks = new Map<string, Promise<boolean>>();
  private expires = 0;
  private links?: Map<string, string>;
  private localRoot?: string;
  sessionPath?: string;

  constructor(readonly cwd: string) {}

  /** 与 SDK resolveLocalRoot 保持一致；会话路径变更（如工作树迁移）时同步重算 localRoot。 */
  bindSession(path: string, id?: string) {
    const changed = this.sessionPath !== path;
    this.sessionPath = path;
    if ((!changed && this.localRoot) || !path.endsWith('.jsonl')) return;
    const root = resolve(path.slice(0, -'.jsonl'.length), 'local');
    if (process.platform !== 'win32' || root.length < 180) this.localRoot = root;
    else if (id && id !== '.' && id !== '..') this.localRoot = resolve(tmpdir(), 'omp-local', id.replace(/[^a-zA-Z0-9_.-]/g, '_'));
    else this.localRoot = undefined;
    this.checks.clear();
  }

  /** 定位结果不能替代正文授权；实际访问时仍检查路径和文件类型。 */
  bindLinks(links: TurnSettlement['linkedFiles']) {
    if (!Array.isArray(links)) return;
    for (const link of links) {
      if (typeof link?.path !== 'string' || !isAbsolute(link.path) || !localPath(link.path)) continue;
      (this.links ??= new Map()).set(link.uri, link.path);
      this.checks.delete(link.uri);
    }
  }

  /** 登记已送达用户消息中的会话附件引用，仅放行本会话 local:// 原件。 */
  registerInputs(inputs?: TurnSettlement['inputs']) {
    if (!Array.isArray(inputs)) return;
    for (const entry of inputs) {
      if (!Array.isArray(entry?.items)) continue;
      for (const item of entry.items) {
        if (typeof item?.ref !== 'string' || protocolReference(item.ref)?.scheme !== 'local') continue;
        this.paths.add(item.ref);
        this.checks.delete(item.ref);
      }
    }
  }

  record(event: EventBody) {
    if (event.type === 'agent_end') {
      this.bindLinks(event.settlement?.linkedFiles);
      this.registerInputs(event.settlement?.inputs);
    }
    if (event.type === 'agent_start' || event.type === 'tool_end' || event.type === 'agent_end') this.checks.clear();
    if (event.type === 'message_delta' && event.deltaKind === 'text') {
      this.partial += event.delta ?? '';
      this.partialPaths = undefined;
    } else if ((event.type === 'message_end' && event.role === 'assistant') || event.type === 'agent_end') {
      const text = event.type === 'message_end' && (event.payload as MessageEndPayload | undefined)?.text;
      recordReferences(text || this.partial, this.paths);
      this.partial = '';
      this.partialPaths = undefined;
    } else {
      const path = toolFile(event);
      if (path) this.paths.add(path);
      if (event.type === 'tool_end' && !event.isError && (event.toolName === 'edit' || event.toolName === 'apply_patch')) {
        const payload = event.payload as ToolEventPayload | undefined;
        if (!payload?.denied && Array.isArray(payload?.snapshots)) {
          for (const snapshot of payload.snapshots) if (typeof snapshot?.path === 'string') this.paths.add(snapshot.path);
        }
      }
    }
  }

  private authorized(path: string) {
    if (this.paths.has(path)) return true;
    if (!this.partial) return false;
    if (!this.partialPaths) {
      this.partialPaths = new Set();
      recordReferences(this.partial, this.partialPaths);
    }
    return this.partialPaths.has(path);
  }

  async locate(path: string) {
    if (!this.authorized(path)) throw new Error('该文件不在当前会话的本地引用中');
    const ref = protocolReference(path);
    if (ref?.scheme === 'local') {
      const root = this.localRoot;
      if (!root || !localPath(ref.target) || isAbsolute(ref.target) || ref.target.split(/[\\/]/).includes('..')) {
        throw new Error('无效的会话文件路径');
      }
      const file = await locateFile(resolve(root, ref.target));
      const rel = relative(await realpath(root), file.path);
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('文件超出会话目录');
      return file;
    }
    if (ref) {
      const target = this.links?.get(path);
      if (!target) throw new Error('未找到该协议对应的文件');
      const file = await locateFile(target);
      if (relative(target, file.path)) throw new Error('文件位置已改变');
      return file;
    }
    if (!localPath(path)) throw new Error('该文件不在当前会话的本地引用中');
    return locateFile(resolve(this.cwd, path));
  }

  /** 同一批及并发请求共享检查；点击预览永远不依赖缓存。 */
  exists(path: string) {
    if (!this.authorized(path)) return false;
    const now = Date.now();
    if (now >= this.expires) {
      this.checks.clear();
      this.expires = now + 5000;
    }
    let check = this.checks.get(path);
    if (!check) {
      check = this.locate(path).then(() => true, () => false);
      this.checks.set(path, check);
    }
    return check;
  }
}

/** 拒绝网络共享、设备名、协议地址和 Windows 备用数据流。 */
function localPath(path: string) {
  return path && !/^[\\/]{2}|[\x00-\x1f]|(?:^|[\\/])(?:con|prn|aux|nul|com\d|lpt\d)(?:[. ]|$)/i.test(path)
    && !path.replace(/^[a-z]:[\\/]/i, '').includes(':');
}

/** 识别和打开共用同一套磁盘检查，均不读取内容。 */
async function locateFile(target: string) {
  const file = await realpath(target);
  if (!localPath(file)) throw new Error('仅支持本地文件');
  const info = await stat(file);
  if (!info.isFile()) throw new Error('请选择文件而不是目录');
  return { path: file, size: info.size };
}

/** 冷历史和实时事件共用登记表，窗口销毁后不保留任何文件能力。 */
export class PreviewFiles {
  private readonly sessions = new Map<string, SessionFiles>();

  /** 已有历史唤醒后仍允许打开前面各轮的文件；切换日志时不复用旧会话授权。 */
  session(id: string, cwd: string, sessionPath?: string | null, sessionId?: string) {
    let files = this.sessions.get(id);
    if (sessionPath && files?.sessionPath !== sessionPath) {
      files = this.sessions.get(sessionPath) ?? (files?.sessionPath ? undefined : files);
    }
    if (!files || files.cwd !== cwd) files = new SessionFiles(cwd);
    if (sessionPath) files.bindSession(sessionPath, sessionId);
    this.sessions.set(id, files);
    if (sessionPath) this.sessions.set(sessionPath, files);
    return files;
  }

  /** 不扫描后台目录；事件只归入已登记的会话。 */
  record(id: string, event: EventBody) {
    this.sessions.get(id)?.record(event);
  }

  /** 按会话登记冷读历史中的已发送附件引用。 */
  registerInputs(id: string, inputs?: TurnSettlement['inputs']) {
    this.sessions.get(id)?.registerInputs(inputs);
  }

  /** 只回传原候选，不暴露真实路径；长回复按批限制并行磁盘操作。 */
  async existing(chatId: string, paths: string[]): Promise<string[]> {
    const session = this.sessions.get(chatId);
    if (!session || !Array.isArray(paths)) return [];
    const found: string[] = [];
    const candidates = [...new Set(paths)];
    for (let i = 0; i < candidates.length; i += 32) {
      const batch = candidates.slice(i, i + 32);
      const present = await Promise.all(batch.map(path => session.exists(path)));
      batch.forEach((path, index) => { if (present[index]) found.push(path); });
    }
    return found;
  }

  /** 浏览器打开时重新确认原文件仍然存在，不从渲染器接收可执行地址。 */
  async locate({ chatId, path }: FileTarget) {
    const session = this.sessions.get(chatId);
    if (!session) throw new Error('会话不可用');
    return session.locate(path);
  }

  /** 页面重载时清空会话文件授权登记表，避免旧页面引用残留。 */
  clear() {
    this.sessions.clear();
  }

  /** 文本必须能完整解码；限制字节和行数，避免在预览区创建过多行节点。 */
  async read(target: FileTarget): Promise<LocalFile> {
    const file = await this.locate(target);
    const mime = media[extname(file.path).toLowerCase()];
    if (file.size > (mime ? mediaLimit : textLimit)) return { ...file, kind: 'large' };
    const bytes = await readFile(file.path);
    if (mime) {
      const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'video';
      return { ...file, kind, src: `data:${mime};base64,${bytes.toString('base64')}` };
    }
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    let text;
    try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { return { ...file, kind: 'binary' }; }
    if (/[\x00-\x08\x0e-\x1f]/.test(text)) return { ...file, kind: 'binary' };
    let lines = 1;
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10 && ++lines > 12000) return { ...file, kind: 'large' };
    return { ...file, kind: 'text', text };
  }
}
