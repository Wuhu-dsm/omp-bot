import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DESKTOP_TURN, type RecordedTurn } from "@omp-bot/protocol";
import { normalizeLockPath } from "./process-tree.ts";
import { RecordedImages } from "./recorded-images.ts";
import type {
  ColdSearchHit,
  ColdSessionQuery,
  ColdSessionSummary,
  ColdTranscriptEntry,
} from "./types.ts";

/** 与上游 session-header-id.ts 一致的头部首读窗口大小（16 KiB）。 */
const SESSION_HEADER_READ_BYTES = 16 * 1024;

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

/** 助手分块与实时增量一样直接相连；用户的独立内容项按行分隔。 */
function extractContentText(content: unknown, separator = "\n"): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const item of content) {
    if (item?.type === "text" && typeof item.text === "string") parts.push(item.text);
    // 只有 SDK 明示面向用户的叙述属于正文，摘要、模型思考和签名都不进入冷历史。
    else if (!separator && item?.type === "thinking" && item.narration === true && typeof item.thinking === "string") {
      parts.push(item.thinking);
    }
  }
  return parts.join(separator);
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
  let firstQuestion = "";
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

    const type = parsed.type;
    if (type === "message" && !firstQuestion) {
      const msg = parsed.message as { role?: string; content?: unknown };
      if (msg?.role === "user") firstQuestion = extractContentText(msg.content).trim().split("\n")[0].slice(0, 80);
    } else if (type === "title" && typeof parsed.title === "string") {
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
    header.title || firstQuestion || path.basename(sessionPath, ".jsonl");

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
 * 严格两层扫描 sessions/<bucket>/*.jsonl，16 KiB 头部增量缓存，
 * 并基于提取后的纯对话文本缓存提供毫秒级中英文精准检索。
 */
export class ColdReadService {
  /** 会话根目录（默认 ~/.omp/agent/sessions）。 */
  private readonly sessionsRoot: string;
  /** 文件路径 -> 头部元数据缓存。 */
  private readonly metaCache = new Map<string, CachedMeta>();
  /** 文件路径 -> 提取后的纯对话正文缓存。 */
  private readonly textCache = new Map<string, CachedTranscriptText>();

  public constructor(agentDir?: string) {
    const baseAgentDir = agentDir
      ? path.resolve(agentDir)
      : path.join(os.homedir(), ".omp", "agent");
    this.sessionsRoot = path.join(baseAgentDir, "sessions");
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
    const raw = await fs.readFile(sessionPath, "utf-8");
    const entries: ColdTranscriptEntry[] = [];
    const images = new RecordedImages();

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (parsed.type === "custom" && parsed.customType === DESKTOP_TURN) {
        const record = parsed.data as RecordedTurn;
        if (!record?.anchorId || !Array.isArray(record.activities)) continue;
        const first = entries.findLastIndex(e => e.entryId === record.anchorId && e.role === "user");
        if (first < 0) continue;
        images.restore(record);
        entries[first].recording = record;
        entries[first].messageCount = entries.length - first;
        continue;
      }
      if (parsed.type !== "message" || !parsed.message || typeof parsed.message !== "object") {
        continue;
      }
      const msg = parsed.message as {
        role?: unknown; content?: unknown; model?: string; provider?: string; stopReason?: string; duration?: number;
        usage?: { input: number; output: number; cost?: { total?: number } };
      };
      if (msg.role !== "user" && msg.role !== "assistant") {
        if (msg.role === "toolResult") images.observe(msg);
        continue;
      }
      const text = extractContentText(msg.content, msg.role === "assistant" ? "" : "\n");
      const outcome = msg.stopReason === "aborted" || msg.stopReason === "error" ? msg.stopReason : undefined;
      // 无正文的助手消息也参与计量，包括纯工具调用和计量缺失；不返回推理或工具参数。
      if (msg.role === "user" && !text.trim()) continue;
      const { usage, duration } = msg;
      entries.push({
        outcome,
        entryId: typeof parsed.id === "string" ? parsed.id : undefined,
        role: msg.role,
        text,
        provider: msg.provider,
        modelId: msg.model,
        usage: msg.role === "assistant" && usage && Number.isSafeInteger(usage.input) && usage.input >= 0 &&
          Number.isSafeInteger(usage.output) && usage.output >= 0 ? {
            input: usage.input, output: usage.output,
            ...(typeof duration === "number" && Number.isFinite(duration) && duration > 0 && { durationMs: duration }),
            cost: Number.isFinite(usage.cost?.total) ? usage.cost?.total : undefined,
          } : undefined,
        timestamp:
          typeof parsed.timestamp === "string" ? parsed.timestamp : undefined,
      });
    }

    if (limit && limit > 0 && entries.length > limit) {
      return entries.slice(-limit);
    }
    return entries;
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

    for (const session of sessions) {
      if (hits.length >= limit) {
        break;
      }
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
        this.textCache.delete(cachedPath);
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
      const summary = parseSessionHeaderChunk(
        buf.subarray(0, bytesRead).toString("utf-8"),
        filePath,
        mtimeMs,
        size,
      );
      this.metaCache.set(filePath, { mtimeMs, size, summary });
      return summary;
    } catch {
      return null;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  /** 读取并按 (mtimeMs, size) 缓存提取后的纯 user/assistant 文本。 */
  private async readCachedPlainText(
    filePath: string,
    mtimeMs: number,
    size: number,
  ): Promise<string> {
    const cached = this.textCache.get(filePath);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      return cached.plainText;
    }

    const entries = await this.readTranscript(filePath);
    const plainText = entries.map((e) => e.text).join("\n");
    this.textCache.set(filePath, { mtimeMs, size, plainText });
    return plainText;
  }
}
