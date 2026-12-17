/** 验证基于 OMP 原生 ChangeJournal 的多轮链式重放、gap 排除、净零过滤、脱敏与预算降级。 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChangeJournal } from "@oh-my-pi/pi-coding-agent/commit/selective/journal";
import { buildTurnDiffFromJournal, countLineDiff } from "./turn-journal-diff.ts";

const tempDirs: string[] = [];

async function makeJournalDir(): Promise<string> {
  const dir = await mkdtemp(join(process.env.TEMP || tmpdir(), "omp-turn-journal-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
  }
});

describe("turn-journal-diff", () => {
  test("跨多轮增量链重放只统计目标轮净改动，且正确过滤本轮内改后还原的净零文件", async () => {
    const dir = await makeJournalDir();
    const journal = new ChangeJournal(dir);
    const fileA = join(dir, "repo", "a.ts");
    const fileB = join(dir, "repo", "b.ts");
    const fileC = join(dir, "repo", "c.ts");

    // 第 1 轮：新建 a.ts（写入 base=null），并两次修改 b.ts、改后还原 c.ts。
    journal.recordChange({ agent: "main", tool: "write", path: fileA, before: null, after: "line1\nline2\n" });
    journal.recordChange({ agent: "main", tool: "edit", path: fileB, before: "v1\n", after: "v2\n" });
    journal.recordChange({ agent: "main", tool: "edit", path: fileB, before: "v2\n", after: "v3\nv4\n" });
    journal.recordChange({ agent: "main", tool: "edit", path: fileC, before: "same\n", after: "temp\n" });
    journal.recordChange({ agent: "main", tool: "edit", path: fileC, before: "temp\n", after: "same\n" });
    // 第 2 轮：在没有重复 base 的增量记录上继续编辑 a.ts。
    journal.recordChange({ agent: "main", tool: "edit", path: fileA, before: "line1\nline2\n", after: "line1\nline2-mod\nline3\n" });

    const all = await journal.read();
    expect(all.length).toBe(6);

    const turn1 = await buildTurnDiffFromJournal(journal, all, new Set([0, 1, 2, 3, 4]), s => s, { turnId: "t1" });
    expect(turn1).toBeDefined();
    expect(turn1!.files.map(f => [f.path, f.state, f.added, f.removed])).toEqual([
      [fileA, "created", 2, 0],
      [fileB, "updated", 2, 1],
    ]);
    expect(turn1!.totals).toEqual({ added: 4, removed: 1 });
    expect(turn1!.partial).toBeUndefined();

    const turn2 = await buildTurnDiffFromJournal(journal, all, new Set([5]), s => s, { turnId: "t2" });
    expect(turn2).toBeDefined();
    expect(turn2!.files).toHaveLength(1);
    expect(turn2!.files[0]).toMatchObject({
      path: fileA,
      state: "updated",
      added: 2,
      removed: 1,
      snapshot: { path: fileA, before: "line1\nline2\n", text: "line1\nline2-mod\nline3\n" },
    });
  });

  test("本轮两次写入之间存在外部 gap 时不将外部修改计入本轮增删行", async () => {
    const dir = await makeJournalDir();
    const journal = new ChangeJournal(dir);
    const target = join(dir, "repo", "shared.ts");

    journal.recordChange({ agent: "main", tool: "edit", path: target, before: "a\nb\n", after: "a\nb1\n" });
    // 模拟外部进程/另一并发会话在期间插入了 3 行 ext，形成 ChangeJournal gap。
    journal.recordChange({
      agent: "main",
      tool: "bash",
      path: target,
      before: "a\nb1\next1\next2\next3\n",
      after: "a\nb1\next1\next2\next3\nown\n",
    });

    const all = await journal.read();
    const summary = await buildTurnDiffFromJournal(journal, all, new Set([0, 1]), s => s);
    expect(summary).toBeDefined();
    expect(summary!.partial).toBe(true);
    // 第一段 +1 -1，第二段 +1 -0，总计 +2 -1，绝不包含 ext1..3。
    expect(summary!.files[0]).toMatchObject({
      path: target,
      state: "updated",
      added: 2,
      removed: 1,
      tools: ["edit", "bash"],
    });
  });

  test("二进制/未存储记录不影响后续或同轮其他文件的重放，且自身诚实降级为 unverified", async () => {
    const dir = await makeJournalDir();
    const journal = new ChangeJournal(dir);
    const binFile = join(dir, "repo", "logo.png");
    const txtFile = join(dir, "repo", "note.md");

    journal.recordChange({ agent: "main", tool: "bash", path: binFile, before: null, after: "\0PNG\0DATA" });
    journal.recordChange({ agent: "main", tool: "write", path: txtFile, before: null, after: "# 标题\n正文\n" });
    // 同一路径后续恢复为文本写入时，ChangeJournal 会写新 base，须能独立重放。
    journal.recordChange({ agent: "main", tool: "write", path: binFile, before: "old\n", after: "new\n" });

    const all = await journal.read();
    expect(all[0].edit).toBeUndefined();

    const turn1 = await buildTurnDiffFromJournal(journal, all, new Set([0, 1]), s => s);
    expect(turn1!.partial).toBe(true);
    expect(turn1!.files.find(f => f.path === binFile)).toMatchObject({
      state: "unverified",
      reason: "unverified",
      tools: ["bash"],
    });
    expect(turn1!.files.find(f => f.path === txtFile)).toMatchObject({
      state: "created",
      added: 2,
      removed: 0,
    });

    const turn2 = await buildTurnDiffFromJournal(journal, all, new Set([2]), s => s);
    expect(turn2!.files).toHaveLength(1);
    expect(turn2!.files[0]).toMatchObject({ path: binFile, state: "updated", added: 1, removed: 1 });
  });

  test("脱敏内容省略增删行数并置 redacted，超出快照预算保留行数统计并降级 too_large", async () => {
    const dir = await makeJournalDir();
    const journal = new ChangeJournal(dir);
    const secretFile = join(dir, "repo", "env.ts");
    const bigFile = join(dir, "repo", "big.txt");

    journal.recordChange({ agent: "main", tool: "write", path: secretFile, before: null, after: "const key = 'SECRET_VAL';\n" });
    journal.recordChange({ agent: "main", tool: "write", path: bigFile, before: null, after: "x".repeat(400) + "\nline2\n" });

    const all = await journal.read();
    const sanitize = (s: string) => s.replaceAll("SECRET_VAL", "[REDACTED]");
    const summary = await buildTurnDiffFromJournal(journal, all, new Set([0, 1]), sanitize, {
      maxFileSnapshotBytes: 200,
    });
    expect(summary).toBeDefined();
    expect(summary!.partial).toBe(true);

    const sec = summary!.files.find(f => f.path === secretFile)!;
    expect(sec.redacted).toBe(true);
    expect(sec.added).toBeUndefined();
    expect(sec.removed).toBeUndefined();
    expect(sec.snapshot?.text).toContain("[REDACTED]");
    expect(sec.snapshot?.text).not.toContain("SECRET_VAL");

    const big = summary!.files.find(f => f.path === bigFile)!;
    expect(big.added).toBe(2);
    expect(big.removed).toBe(0);
    expect(big.reason).toBe("too_large");
    expect(big.snapshot).toBeUndefined();
    expect(summary!.totals).toEqual({ added: 2, removed: 0 });
  });

  test("countLineDiff 正确处理空文件、新增、删除与 CRLF", () => {
    expect(countLineDiff(null, "a\r\nb\r\n")).toEqual({ added: 2, removed: 0 });
    expect(countLineDiff("a\nb\n", null)).toEqual({ added: 0, removed: 2 });
    expect(countLineDiff("a\nb\n", "a\nc\nd\n")).toEqual({ added: 2, removed: 1 });
    expect(countLineDiff("same", "same")).toEqual({ added: 0, removed: 0 });
  });
});
