/** 验证冷读单轮改动摘要校验、迟到追记覆盖以及畸形条目的防御性过滤。 */
import { describe, expect, test } from "bun:test";
import { DESKTOP_TURN, DESKTOP_TURN_DIFF, type RecordedTurn, type TurnDiffSummary } from "@omp-bot/protocol";
import { projectTranscript } from "../cold-transcript.ts";
import { parseTurnDiff, RecordedTurnDiffs } from "../recorded-turn-diffs.ts";

describe("recorded-turn-diffs", () => {
  test("parseTurnDiff 接受合法结构并拒绝控制字符、负数行数与未知枚举", () => {
    const valid: TurnDiffSummary = {
      turnId: "t1",
      anchorId: "u1",
      source: "journal",
      files: [{
        path: "/repo/a.ts",
        state: "updated",
        added: 3,
        removed: 1,
        tools: ["edit", "bash"],
        snapshot: { path: "/repo/a.ts", before: "a\n", text: "b\nc\nd\n" },
      }],
      totals: { added: 3, removed: 1 },
    };
    expect(parseTurnDiff(valid)).toEqual(valid);
    expect(parseTurnDiff({ ...valid, source: "unknown" })).toBeUndefined();
    expect(parseTurnDiff({ ...valid, files: [{ path: "/repo/\u0000bad.ts", state: "created" }] })).toBeUndefined();
    expect(parseTurnDiff({ ...valid, files: [{ path: "/repo/a.ts", state: "created", added: -1 }] })).toBeUndefined();
  });

  test("projectTranscript 正确恢复 DESKTOP_TURN.turnDiff 并按活动路径上的 DESKTOP_TURN_DIFF 覆盖更新", () => {
    const initial: TurnDiffSummary = {
      turnId: "w1",
      anchorId: "u1",
      source: "journal",
      files: [{ path: "/repo/a.ts", state: "created", added: 1, removed: 0, snapshot: { path: "/repo/a.ts", before: "", text: "a\n" } }],
      totals: { added: 1, removed: 0 },
    };
    const late: TurnDiffSummary = {
      turnId: "w1",
      anchorId: "u1",
      source: "journal",
      files: [
        { path: "/repo/a.ts", state: "created", added: 1, removed: 0, snapshot: { path: "/repo/a.ts", before: "", text: "a\n" } },
        { path: "/repo/sub.ts", state: "created", added: 2, removed: 0, tools: ["task"], snapshot: { path: "/repo/sub.ts", before: "", text: "x\ny\n" } },
      ],
      totals: { added: 3, removed: 0 },
    };
    const record: RecordedTurn = {
      anchorId: "u1",
      turnId: "w1",
      started: 100,
      ended: 200,
      activities: [],
      turnDiff: initial,
    };
    const lines = [
      { type: "session", id: "s1", version: 3, timestamp: "2026-01-01T00:00:00Z", cwd: "/repo" },
      { type: "message", id: "u1", parentId: null, timestamp: "2026-01-01T00:00:01Z", message: { role: "user", content: "委托子代理写代码" } },
      { type: "message", id: "a1", parentId: "u1", timestamp: "2026-01-01T00:00:02Z", message: { role: "assistant", content: "已完成。" } },
      { type: "custom", id: "c1", parentId: "a1", timestamp: "2026-01-01T00:00:03Z", customType: DESKTOP_TURN, data: record },
      { type: "custom", id: "c2", parentId: "c1", timestamp: "2026-01-01T00:00:04Z", customType: DESKTOP_TURN_DIFF, data: late },
      // 畸形与不匹配 turnId 的追记不得覆盖原轮。
      { type: "custom", id: "c3", parentId: "c2", timestamp: "2026-01-01T00:00:05Z", customType: DESKTOP_TURN_DIFF, data: { ...initial, turnId: "other-turn" } },
    ];
    const raw = lines.map(l => JSON.stringify(l)).join("\n") + "\n";

    const entries = projectTranscript(raw);
    expect(entries[0].recording?.turnDiff).toEqual(late);
  });

  test("半轮（partial）不接收迟到追记覆盖", () => {
    const store = new RecordedTurnDiffs();
    const partialRecord: RecordedTurn = { anchorId: "u1", turnId: "w1", started: 1, ended: 1, activities: [], partial: true };
    store.bind(partialRecord);
    store.append({ turnId: "w1", anchorId: "u1", source: "journal", files: [{ path: "/a", state: "created" }] });
    expect(partialRecord.turnDiff).toBeUndefined();
  });
});
