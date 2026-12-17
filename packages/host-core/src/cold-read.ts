import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { projectTranscript, readTranscriptText } from "./cold-transcript.ts";
import { normalizeLockPath } from "./process-tree.ts";
import type {
  ColdSearchHit,
  ColdSessionQuery,
  ColdSessionSummary,
  ColdTranscriptEntry,
} from "./types.ts";

/** 与上游 session-header-id.ts 一致的头部首读窗口大小（16 KiB）。 */
const SESSION_HEADER_READ_BYTES = 16 * 1024;
/** 正文缓存默认条目上限。 */
const DEFAULT_MAX_TEXT_CACHE_ENTRIES = 200;
/** 正文缓存默认总字符数上限（约 32 MiB UTF-16 量级）。 */
const DEFAULT_MAX_TEXT_CACHE_CHARS = 16 * 1024 * 1024;
/** 单条正文超过该字符数时不常驻缓存，避免单个超大日志挤空整个缓存。 */
const MAX_SINGLE_CACHED_TEXT_CHARS = 4 * 1024 * 1024;

/** 冷读服务可选缓存上限配置。 */
export interface ColdReadOptions {
  /** 正文缓存条目数上限（默认 200）。 */
  maxTextCacheEntries?: number;
  /** 正文缓存总字符数上限（默认 16M 字符）。 */
  maxTextCacheChars?: number;
}

/** 单个会话文件的元数据缓存条目。 */
interface CachedMeta {
  /** 文件修改时间戳（毫秒）。 */
  mtimeMs: number;
  /** 文件物理字节大小。 */
  size: number;
  /** 解析后的会话摘要（非法或非会话文件时为 null）。 */
  summary: ColdSessionSummary | null;
}

/** 单个会话文件的纯对话文本缓存条目（用于低内存高精度全文搜索）。 */
interface CachedTranscriptText {
  /** 文件修改时间戳（毫秒）。 */
  mtimeMs: number;
  /** 文件物理字节大小。 */
  size: number;
  /** 拼接后的纯 user/assistant 对话文本。 */
  plainText: string;
}

/** 从前 16 KiB 头部内容解析 OMP v1–v3 会话摘要（兼容首行 title 固定槽与 title_change）。 */
function parseSessionHeaderChunk(
  chunkText: string,
  sessionPath: string,
  mtimeMs: number,
  sizeBytes: number,
): ColdSessionSummary | null {
  const lines = chunkText.split(/\r?\n/);
  let slotTitle = "";
  let slotUpdatedAt = 0;
  let latestTitleChange = "";
  let titleChangedAt = 0;
  let header: {
    id?: string;
    cwd?: string;
    title?: string;
    timestamp?: string;
    origin?: string;
  } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      // 16 KiB 截断的末行半截 JSON 忽略即可
      continue;
    }

    const type = parsed?.type;
    if (type === "title" && typeof parsed.title === "string") {
      slotTitle = parsed.title.trim();
      slotUpdatedAt = typeof parsed.updatedAt === "string" ? Date.parse(parsed.updatedAt) || 0 : 0;
    } else if (type === "session" && !header) {
      header = {
        id: typeof parsed.id === "string" ? parsed.id : undefined,
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : undefined,
        title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
        timestamp:
          typeof parsed.timestamp === "string" ? parsed.timestamp : undefined,
        origin: typeof parsed.origin === "string" ? parsed.origin : undefined,
      };
    } else if (type === "title_change" && typeof parsed.title === "string") {
      latestTitleChange = parsed.title.trim();
      titleChangedAt = typeof parsed.timestamp === "string" ? Date.parse(parsed.timestamp) || 0 : 0;
    }
  }

  if (!header?.id || !header.cwd) return null;

  // 固定槽随改名更新；较新的日志条目可能位于头部读取窗口之外。
  const title = (slotUpdatedAt > titleChangedAt && slotTitle) || latestTitleChange || slotTitle ||
    header.title || "";

  return {
    sessionId: header.id,
    sessionPath,
    cwd: header.cwd,
    title,
    createdAt: header.timestamp ?? new Date(mtimeMs).toISOString(),
    updatedAtMs: mtimeMs,
    sizeBytes,
  };
}

/** 围绕命中位置截取简洁摘录文本。 */
function buildSnippet(text: string, lowerQuery: string): string {
  const lower = text.toLowerCase();
  const idx = lower.indexOf(lowerQuery);
  if (idx === -1) {
    return text.slice(0, 120);
  }
  const start = Math.max(0, idx - 36);
  const end = Math.min(text.length, idx + lowerQuery.length + 64);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

/**
 * 冷态只读会话服务（0 Worker 启动）：
 * 严格两层扫描 sessions/<bucket>/*.jsonl；独立标题只读 16 KiB 头部，
 * 无独立标题的首问及正文搜索只使用活动路径。
 */
export class ColdReadService {
  /** 会话根目录（默认 ~/.omp/agent/sessions）。 */
  private readonly sessionsRoot: string;
  /** 文件路径 -> 头部元数据缓存。 */
  private readonly metaCache = new Map<string, CachedMeta>();
  /** 文件路径 -> 提取后的纯对话正文 LRU 缓存。 */
  private readonly textCache = new Map<string, CachedTranscriptText>();
  /** 当前常驻正文缓存的累计字符数。 */
  private textCacheChars = 0;
  /** 正文缓存条目上限。 */
  private readonly maxTextCacheEntries: number;
  /** 正文缓存总字符上限。 */
  private readonly maxTextCacheChars: number;

  public constructor(agentDir?: string, options?: ColdReadOptions) {
    const baseAgentDir = agentDir
      ? path.resolve(agentDir)
      : path.join(os.homedir(), ".omp", "agent");
    this.sessionsRoot = path.join(baseAgentDir, "sessions");
    this.maxTextCacheEntries = Math.max(1, options?.maxTextCacheEntries ?? DEFAULT_MAX_TEXT_CACHE_ENTRIES);
    this.maxTextCacheChars = Math.max(1024, options?.maxTextCacheChars ?? DEFAULT_MAX_TEXT_CACHE_CHARS);
  }

  /** 测试与诊断用：返回当前正文缓存条目数与字符总量。 */
  public getTextCacheStats(): { /** 当前缓存会话数。 */ entries: number; /** 当前缓存字符总量。 */ chars: number } {
    return { entries: this.textCache.size, chars: this.textCacheChars };
  }

  /** 冷态列出全部顶层历史会话摘要（按最近修改时间倒序）。 */
  public async listSessions(
    query?: ColdSessionQuery,
  ): Promise<ColdSessionSummary[]> {
    const files = await this.scanTopLevelSessionFiles();
    const targetCwd = query?.cwd ? normalizeLockPath(query.cwd) : null;
    const summaries: ColdSessionSummary[] = [];

    for (const file of files) {
      const summary = await this.readCachedMeta(file.filePath, file.mtimeMs, file.size);
      if (!summary) {
        continue;
      }
      if (targetCwd && normalizeLockPath(summary.cwd) !== targetCwd) {
        continue;
      }
      summaries.push(summary);
    }

    summaries.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    const limit = query?.limit ?? 100;
    return limit > 0 ? summaries.slice(0, limit) : summaries;
  }

  /** 冷态读取对话和桌面回看投影，不读取用户工作文件或执行工具。 */
  public async readTranscript(
    sessionPath: string,
    limit?: number,
  ): Promise<ColdTranscriptEntry[]> {
    return projectTranscript(await fs.readFile(sessionPath, "utf-8"), limit);
  }

  /**
   * 冷态检索历史会话：先匹配缓存元数据，未命中再匹配按 (mtimeMs, size) 缓存的纯对话正文。
   * 完美支持 2 字中文与任意英文子串，且不引入 SQLite FTS5 分词盲区。
   */
  public async searchSessions(
    query: string,
    limit = 20,
  ): Promise<ColdSearchHit[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return [];
    }

    const sessions = await this.listSessions({ limit: 0 });
    const hits: ColdSearchHit[] = [];
    const maxHits = limit > 0 ? limit : 20;

    for (let i = 0; i < sessions.length; i += 1) {
      if (hits.length >= maxHits) {
        break;
      }
      if (i > 0 && i % 32 === 0) {
        // 大量历史命中缓存时主动让出事件循环，避免阻塞主进程 IPC。
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      const session = sessions[i]!;
      const metaText = `${session.title}\n${session.cwd}\n${session.sessionId}`;
      if (metaText.toLowerCase().includes(needle)) {
        hits.push({
          session,
          matchSource: "metadata",
          snippet: buildSnippet(session.title, needle),
        });
        continue;
      }

      const plainText = await this.readCachedPlainText(
        session.sessionPath,
        session.updatedAtMs,
        session.sizeBytes,
      );
      if (plainText.toLowerCase().includes(needle)) {
        hits.push({
          session,
          matchSource: "transcript",
          snippet: buildSnippet(plainText, needle),
        });
      }
    }

    return hits;
  }

  /** 严格只扫两层：sessions/<bucket>/*.jsonl，避免误入子代理嵌套目录。 */
  private async scanTopLevelSessionFiles(): Promise<
    Array<{
      /** 绝对文件路径。 */
      filePath: string;
      /** 文件修改时间（毫秒）。 */
      mtimeMs: number;
      /** 文件大小（字节）。 */
      size: number;
    }>
  > {
    const buckets = await fs
      .readdir(this.sessionsRoot, { withFileTypes: true })
      .catch(() => []);
    const found: Array<{ filePath: string; mtimeMs: number; size: number }> = [];
    const alivePaths = new Set<string>();

    for (const bucket of buckets) {
      if (!bucket.isDirectory()) {
        continue;
      }
      const bucketDir = path.join(this.sessionsRoot, bucket.name);
      const entries = await fs
        .readdir(bucketDir, { withFileTypes: true })
        .catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) {
          continue;
        }
        const filePath = path.join(bucketDir, entry.name);
        const stat = await fs.stat(filePath).catch(() => null);
        if (!stat) {
          continue;
        }
        alivePaths.add(filePath);
        found.push({ filePath, mtimeMs: stat.mtimeMs, size: stat.size });
      }
    }

    // 清理磁盘已删除文件的缓存，避免缓存无限累积
    for (const cachedPath of this.metaCache.keys()) {
      if (!alivePaths.has(cachedPath)) {
        this.metaCache.delete(cachedPath);
        this.deleteTextCache(cachedPath);
      }
    }
    return found;
  }

  /** 读取并缓存单文件前 16 KiB 元数据。 */
  private async readCachedMeta(
    filePath: string,
    mtimeMs: number,
    size: number,
  ): Promise<ColdSessionSummary | null> {
    const cached = this.metaCache.get(filePath);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      return cached.summary;
    }

    let handle: fs.FileHandle | null = null;
    try {
      handle = await fs.open(filePath, "r");
      const toRead = Math.min(size, SESSION_HEADER_READ_BYTES);
      const buf = Buffer.allocUnsafe(toRead);
      const { bytesRead } = await handle.read(buf, 0, toRead, 0);
      const header = buf.toString("utf-8", 0, bytesRead);
      const summary = parseSessionHeaderChunk(header, filePath, mtimeMs, size);
      if (summary && !summary.title) {
        const raw = bytesRead === size ? header : await fs.readFile(filePath, "utf-8");
        summary.title = readTranscriptText(raw, "firstQuestion") || path.basename(filePath, ".jsonl");
      }
      this.metaCache.set(filePath, { mtimeMs, size, summary });
      return summary;
    } catch {
      return null;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  private deleteTextCache(filePath: string): void {
    const existing = this.textCache.get(filePath);
    if (!existing) return;
    this.textCache.delete(filePath);
    this.textCacheChars = Math.max(0, this.textCacheChars - existing.plainText.length);
  }

  private setTextCache(filePath: string, entry: CachedTranscriptText): void {
    this.deleteTextCache(filePath);
    const len = entry.plainText.length;
    if (len > MAX_SINGLE_CACHED_TEXT_CHARS || len > this.maxTextCacheChars) {
      return;
    }
    this.textCache.set(filePath, entry);
    this.textCacheChars += len;
    while (this.textCache.size > this.maxTextCacheEntries || this.textCacheChars > this.maxTextCacheChars) {
      const oldest = this.textCache.keys().next().value;
      if (!oldest) break;
      this.deleteTextCache(oldest);
    }
  }

  /** 读取并按 (mtimeMs, size) 缓存提取后的纯 user/assistant 文本；单文件读取异常时不中断整次检索。 */
  private async readCachedPlainText(
    filePath: string,
    mtimeMs: number,
    size: number,
  ): Promise<string> {
    const cached = this.textCache.get(filePath);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      // 命中后刷新 LRU 顺序
      this.textCache.delete(filePath);
      this.textCache.set(filePath, cached);
      return cached.plainText;
    }

    try {
      const plainText = readTranscriptText(await fs.readFile(filePath, "utf-8"));
      this.setTextCache(filePath, { mtimeMs, size, plainText });
      return plainText;
    } catch {
      this.deleteTextCache(filePath);
      return "";
    }
  }
}
