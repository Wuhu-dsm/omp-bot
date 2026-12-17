/** 验证 TurnDiffTracker 同目录双会话零串台、递归多级子代理归属、同名复用与结算后迟到追记。 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChangeJournal } from "@oh-my-pi/pi-coding-agent/commit/selective/journal";
import type { EventBody, TurnDiffSummary } from "@omp-bot/protocol";
import { TurnDiffTracker } from "./turn-diff-tracker.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(process.env.TEMP || tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
  }
});

describe("TurnDiffTracker", () => {
  test("同一工作目录下两个并发会话共享目录但使用各自 ChangeJournal，互不串台", async () => {
    const repoDir = await makeTempDir("omp-shared-repo-");
    const artifactsA = await makeTempDir("omp-art-a-");
    const artifactsB = await makeTempDir("omp-art-b-");

    const trackerA = new TurnDiffTracker({ getArtifactsDir: () => artifactsA, getRootAgentId: () => "Main", sanitize: s => s });
    const trackerB = new TurnDiffTracker({ getArtifactsDir: () => artifactsB, getRootAgentId: () => "Main", sanitize: s => s });
    trackerA.beginTurn("turn-a");
    trackerB.beginTurn("turn-b");
    await Promise.all([trackerA.ready(), trackerB.ready()]);

    const fileA = join(repoDir, "feature-a.ts");
    const fileB = join(repoDir, "feature-b.ts");
    ChangeJournal.at(artifactsA).recordChange({ agent: "Main", tool: "write", path: fileA, before: null, after: "export const a = 1;\n" });
    ChangeJournal.at(artifactsB).recordChange({ agent: "Main", tool: "write", path: fileB, before: null, after: "export const b = 2;\n" });

    const diffA = await trackerA.sampleTurn("turn-a");
    const diffB = await trackerB.sampleTurn("turn-b");
    expect(diffA?.files.map(f => f.path)).toEqual([fileA]);
    expect(diffB?.files.map(f => f.path)).toEqual([fileB]);
  });

  test("递归 1..N 级子代理及同名子代理跨轮复用精确归属至发起主轮", async () => {
    const artifacts = await makeTempDir("omp-rec-art-");
    const journal = ChangeJournal.at(artifacts);
    const tracker = new TurnDiffTracker({ getArtifactsDir: () => artifacts, getRootAgentId: () => "Main", sanitize: s => s });

    const mainFile = join(artifacts, "..", "main.ts");
    const childFile = join(artifacts, "..", "child.ts");
    const grandFile = join(artifacts, "..", "grandchild.ts");
    const turn2File = join(artifacts, "..", "turn2.ts");

    tracker.beginTurn("turn-1");
    await tracker.ready();
    const t1Start = Date.now();
    tracker.registerAgent("WorkerA", "turn-1", t1Start);
    tracker.registerAgent("GrandchildB", "turn-1", t1Start + 1);

    journal.recordChange({ agent: "Main", tool: "edit", path: mainFile, before: "0\n", after: "1\n" });
    journal.recordChange({ agent: "WorkerA", parent: "Main", tool: "write", path: childFile, before: null, after: "child\n" });
    journal.recordChange({ agent: "GrandchildB", parent: "WorkerA", tool: "bash", path: grandFile, before: null, after: "grand\n" });
    await journal.flush();
    tracker.finishAgent("GrandchildB", Date.now());
    tracker.finishAgent("WorkerA", Date.now());

    // 开启第 2 轮，并复用同名子代理 WorkerA。
    await Bun.sleep(15);
    tracker.beginTurn("turn-2");
    await tracker.ready();
    tracker.registerAgent("WorkerA", "turn-2", Date.now());
    journal.recordChange({ agent: "WorkerA", parent: "Main", tool: "write", path: turn2File, before: null, after: "t2\n" });
    await journal.flush();
    tracker.finishAgent("WorkerA", Date.now());

    const diff1 = await tracker.sampleTurn("turn-1");
    const diff2 = await tracker.sampleTurn("turn-2");
    expect(diff1?.files.map(f => f.path).sort()).toEqual([childFile, grandFile, mainFile].sort());
    expect(diff2?.files.map(f => f.path)).toEqual([turn2File]);
  });

  test("主轮结算后迟到子代理写入触发 turn_diff 事件与持久化追记，重复刷新自动去重", async () => {
    const artifacts = await makeTempDir("omp-late-art-");
    const journal = ChangeJournal.at(artifacts);
    const tracker = new TurnDiffTracker({ getArtifactsDir: () => artifacts, getRootAgentId: () => "Main", sanitize: s => s });

    const firstFile = join(artifacts, "..", "first.ts");
    const lateFile = join(artifacts, "..", "late-sub.ts");

    tracker.beginTurn("turn-1");
    await tracker.ready();
    tracker.registerAgent("LateWorker", "turn-1", Date.now());
    journal.recordChange({ agent: "Main", tool: "write", path: firstFile, before: null, after: "a\n" });

    const settledDiff = await tracker.sampleTurn("turn-1", "anchor-1");
    tracker.bindSettlement("turn-1", "anchor-1", settledDiff);

    const emitted: EventBody[] = [];
    const persisted: TurnDiffSummary[] = [];

    // 无新写入时发布应被去重跳过。
    await tracker.publishTurn("turn-1", e => emitted.push(e), d => persisted.push(d));
    expect(emitted).toHaveLength(0);
    expect(persisted).toHaveLength(0);

    // 即使第 2 轮已经开启，第 1 轮尚未结束的子代理写入仍归属第 1 轮并触发迟到追记。
    tracker.beginTurn("turn-2");
    await tracker.ready();
    journal.recordChange({ agent: "LateWorker", parent: "Main", tool: "task", path: lateFile, before: null, after: "late1\nlate2\n" });
    await journal.flush();
    tracker.finishAgent("LateWorker", Date.now());

    await tracker.publishTurn("turn-1", e => emitted.push(e), d => persisted.push(d));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe("turn_diff");
    expect(emitted[0].turnId).toBe("turn-1");
    expect(persisted).toHaveLength(1);
    expect(persisted[0].anchorId).toBe("anchor-1");
    expect(persisted[0].files.map(f => f.path).sort()).toEqual([firstFile, lateFile].sort());
    expect(persisted[0].totals).toEqual({ added: 3, removed: 0 });
    expect(await tracker.sampleTurn("turn-2")).toBeUndefined();
  });

  test("无 artifactsDir 的内存测试会话优雅返回 undefined", async () => {
    const tracker = new TurnDiffTracker({ getArtifactsDir: () => null, getRootAgentId: () => "Main", sanitize: s => s });
    tracker.beginTurn("ephemeral-1");
    await tracker.ready();
    expect(await tracker.sampleTurn("ephemeral-1")).toBeUndefined();
  });
});
