import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESKTOP_JOB, DESKTOP_TURN, type RecordedJobOutcome, type RecordedTurn } from "@omp-bot/protocol";
import { ColdReadService } from "../cold-read.ts";

test("只从当前分支补全同代次晚到终态，截断、同名复用和无退出码不产生虚假成功", async () => {
  const dir = await mkdtemp(join(tmpdir(), "s15-job-"));
  try {
    const file = join(dir, "session.jsonl");
    const reader = new ColdReadService(dir);
    const row: RecordedJobOutcome = { anchorId: "u", jobId: "a", generation: 7, type: "bash", origin: "shellChild",
      label: "命令", status: "unknown", startedAt: 1234, toolCallId: "shell" };
    const turn = { type: "custom", id: "turn", parentId: "u", customType: DESKTOP_TURN,
      data: { anchorId: "u", activities: [], jobs: [row, { ...row, jobId: "b" }] } };
    const terminal = { type: "custom", id: "late", parentId: "turn", customType: DESKTOP_JOB,
      data: { ...row, status: "failed", endedAt: 7777, exitCode: 7 } satisfies RecordedJobOutcome };
    const entries = [JSON.stringify({ type: "message", id: "u", parentId: null, message: { role: "user", content: "请求" } }),
      JSON.stringify(turn), JSON.stringify(terminal)];
    const read = async () => {
      const raw = entries.join("\n") + '\n{"type":"custom",';
      await writeFile(file, raw);
      const transcript = await reader.readTranscript(file);
      expect(await readFile(file, "utf8")).toBe(raw);
      return transcript[0]?.recording?.jobs;
    };
    expect(await read()).toEqual([terminal.data, { ...row, jobId: "b" }]);
    entries.push(JSON.stringify({ ...terminal, parentId: "turn", id: "branch", data: { ...terminal.data, generation: 8 } }));
    expect(await read()).toEqual(turn.data.jobs);
    const stopped: RecordedJobOutcome = { ...row, jobId: "b", status: "cancelled", endedAt: 8888 };
    entries.push(JSON.stringify({ ...terminal, parentId: "branch", id: "stopped", data: stopped }));
    expect(await read()).toEqual([row, stopped]);
    entries.push(JSON.stringify({ ...terminal, parentId: "late", id: "off-branch", activeLeafId: "stopped" }));
    expect(await read()).toEqual([row, stopped]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("同轮插话改发以活动结算为准，保留前缀回执但不附旧轮作业或用量", async () => {
  const dir = await mkdtemp(join(tmpdir(), "s15-partial-turn-"));
  try {
    const file = join(dir, "session.jsonl");
    const row: RecordedJobOutcome = { anchorId: "u", jobId: "background", generation: 1, type: "bash",
      origin: "shellChild", label: "旧轮作业", status: "unknown", startedAt: 1 };
    const activities: RecordedTurn["activities"] = [
      { after: 0, at: 1, rows: [{ title: "保留问题", text: "保留回执" }] },
    ];
    const prefix: RecordedTurn = { anchorId: "u", started: 0, ended: 2, activities, partial: true };
    const original: RecordedTurn = { anchorId: "u", started: 0, ended: 3, jobs: [row],
      activities: [...activities, { after: 2, at: 2, rows: [{ title: "丢弃问题", text: "丢弃回执" }] }] };
    const message = (id: string, parentId: string | null, role: "user" | "assistant", content: string) => ({
      type: "message", id, parentId, message: { role, content,
        usage: role === "assistant" ? { input: 4, output: 5, cost: { total: 1 } } : undefined },
    });
    const rows = [
      message("u", null, "user", "请求"),
      { type: "custom", customType: DESKTOP_JOB, id: "started", parentId: "u", data: row },
      message("a", "started", "assistant", "保留回复"),
      message("steer", "a", "user", "旧插话"),
      { type: "custom", customType: DESKTOP_TURN, id: "old", parentId: "steer", data: original },
      { type: "custom", customType: DESKTOP_TURN, id: "partial", parentId: "a", data: prefix },
      message("replacement", "partial", "user", "新插话"),
      message("reply", "replacement", "assistant", "新回复"),
      { type: "custom", customType: DESKTOP_JOB, id: "late", parentId: "old", activeLeafId: "reply",
        data: { ...row, status: "completed", endedAt: 9, exitCode: 0 } },
    ];
    await writeFile(file, rows.map(entry => JSON.stringify(entry)).join("\n"));
    const transcript = await new ColdReadService(dir).readTranscript(file);
    expect(transcript.map(entry => entry.entryId)).toEqual(["u", "a", "replacement", "reply"]);
    expect(transcript[0]).toMatchObject({ settlementId: "partial", messageCount: 2, recording: prefix });
    expect(transcript[0].recording?.jobs).toBeUndefined();
    expect(transcript[0].jobs).toBeUndefined();
    expect(transcript[1].usage).toBeUndefined();
    expect(transcript[3].usage).toEqual({ input: 4, output: 5, cost: 1 });
    expect(JSON.stringify(transcript)).not.toContain("丢弃回执");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
