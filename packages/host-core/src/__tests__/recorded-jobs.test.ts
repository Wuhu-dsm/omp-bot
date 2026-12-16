import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESKTOP_JOB, DESKTOP_TURN, type RecordedJobOutcome } from "@omp-bot/protocol";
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
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
