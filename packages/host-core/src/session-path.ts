/** 只解析日志条目和活动父链，不读取 Blob 或启动 SDK。 */

/** 冷读所需的 SDK 日志字段。 */
export interface SessionRow {
  /** SDK 条目类型。 */
  type: string;
  /** 日志节点 ID；旧日志可能尚未分配。 */
  id?: string;
  /** 所在父链的上一条；根节点的父条目为空。 */
  parentId?: string | null;
  /** 离支追加保存的活动叶，显式 null 表示清空。 */
  activeLeafId?: string | null;
  /** 会话头部格式版本。 */
  version?: number;
  /** SDK 消息的原始载荷。 */
  message?: unknown;
  /** 自定义条目名称。 */
  customType?: string;
  /** 模式变更条目的目标模式名称。 */
  mode?: string;
  /** 自定义条目载荷。 */
  data?: unknown;
  /** SDK 自定义消息是否原生可见。 */ display?: boolean;
  /** SDK 自定义消息的专用载荷。 */ details?: unknown;
  /** 条目时间戳。 */
  timestamp?: string;
  /** 原日志中的消息序号；工具等不可见消息也占位。 */
  messageIndex?: number;
}

interface SessionPath {
  /** 平铺原序列或投影后的根到叶条目。 */
  rows: SessionRow[];
  /** 全部节点都没有 ID，SDK 打开时会生成索引。 */
  unindexed: boolean;
}

/** 兼容坏尾行和旧平铺日志；有索引时以 SDK 的活动叶选取根到叶路径。 */
export function readSessionPath(raw: string): SessionPath {
  const rows: SessionRow[] = [];
  let messageIndex = 0;
  let indexed = true;
  let unindexed = true;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row: SessionRow;
    try {
      row = JSON.parse(trimmed) as SessionRow;
    } catch {
      continue;
    }
    if (!row || typeof row.type !== "string" || row.type === "title") continue;
    if (row.type === "session") {
      // SDK 打开 v1 时按原顺序重建父链。
      if (row.version === 1) indexed = false;
      continue;
    }
    if (row.type === "message") row.messageIndex = messageIndex++;
    const hasId = typeof row.id === "string" && row.id.length > 0;
    if (hasId) unindexed = false;
    if (!hasId || (typeof row.parentId !== "string" && row.parentId !== null)) {
      // 旧日志保留平铺顺序。未索引改名只属于会话元数据，不参与父链。
      if (row.type === "title_change") continue;
      indexed = false;
    }
    rows.push(row);
  }
  const last = rows.at(-1);
  if (!indexed || !last) return { rows, unindexed };

  // 与 SDK resolveSessionLeafId 一致：指向已移除条目的捕获叶回退到最后一个自选节点。
  let leaf = last.activeLeafId === undefined ? last.id : last.activeLeafId;
  if (leaf === null) return { rows: [], unindexed };
  const byId = new Map<string, SessionRow>();
  for (const row of rows) byId.set(row.id!, row);
  if (leaf === undefined || !byId.has(leaf)) {
    leaf = rows.findLast(row => row.activeLeafId === undefined || row.activeLeafId === row.id)?.id;
  }
  const branch: SessionRow[] = [];
  while (leaf) {
    const row = byId.get(leaf);
    if (!row) break;
    byId.delete(leaf);
    branch.push(row);
    leaf = row.parentId;
  }
  return { rows: branch.reverse(), unindexed };
}
