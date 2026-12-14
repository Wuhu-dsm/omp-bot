/** 回合净差异的只读索引与原子写入，独立于会话正文与操作账本。 */
import { and, eq, sql } from "drizzle-orm";
import { diffTable, operationTable, type StoreDatabase, sessionTable } from "./store-schema.js";
import { StoreError, type TurnDiffChange } from "./store-types.js";

/** 原子替换一轮已归属的净差异；重复路径不能部分覆盖旧索引。 */
export function replaceTurnDiffs(
  db: StoreDatabase,
  sessionId: string,
  turnId: string,
  changes: readonly TurnDiffChange[],
): void {
  db.transaction((tx) => {
    const exists = tx
      .select({ sessionId: sessionTable.sessionId })
      .from(sessionTable)
      .where(eq(sessionTable.sessionId, sessionId))
      .get();
    if (!exists || turnId.trim().length === 0) {
      throw new StoreError("invalid_payload", "差异会话或轮次无效");
    }
    tx.delete(diffTable)
      .where(and(eq(diffTable.sessionId, sessionId), eq(diffTable.turnId, turnId)))
      .run();
    for (const change of changes) {
      tx.insert(diffTable)
        .values({ ...change, sessionId, turnId })
        .run();
    }
  });
}

/** 按实际写入账本定位失证轮次，不清理旧版本的独立索引。 */
export function fileWriteTurnIds(db: StoreDatabase, sessionId: string): string[] {
  const { targetSummary, kind, status } = operationTable;
  return db
    .selectDistinct({
      id: sql<string>`substr(${targetSummary}, 1, instr(${targetSummary}, ':') - 1)`,
    })
    .from(operationTable)
    .where(
      and(eq(operationTable.sessionId, sessionId), eq(kind, "file_write"), eq(status, "completed")),
    )
    .all()
    .map((row) => row.id);
}

/** 查询同一会话/轮次已归属的净差异，不读取当前工作区。 */
export function listTurnDiffs(
  db: StoreDatabase,
  sessionId: string,
  turnId: string,
): TurnDiffChange[] {
  return db
    .select({ path: diffTable.path, status: diffTable.status, patch: diffTable.patch })
    .from(diffTable)
    .where(and(eq(diffTable.sessionId, sessionId), eq(diffTable.turnId, turnId)))
    .orderBy(diffTable.path)
    .all();
}
