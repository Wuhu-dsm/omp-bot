import { expect, it } from "bun:test";
import { DESKTOP_TURN, type SubagentEvent } from "@omp-bot/protocol";
import { projectTranscript } from "../cold-transcript.ts";

it("委派在主轮落盘后才启动：按首帧轮次而非最新会话归档，未知轮不接纳", () => {
  const first: SubagentEvent = { kind: "start", id: "late", agentId: "one", batchId: "batch", turnId: "root", at: 4 };
  const entries = [
    { type: "message", id: "u", parentId: null, message: { role: "user", content: "开始" } },
    { type: "custom", id: "settled", parentId: "u", customType: DESKTOP_TURN,
      data: { anchorId: "u", turnId: "root", activities: [] } },
    { type: "message", id: "next", parentId: "settled", message: { role: "user", content: "继续" } },
    { type: "custom", id: "later", parentId: "next", customType: "omp-bot.subagent.v1", data: first },
    { type: "custom", id: "late2", parentId: "later", customType: "omp-bot.subagent.v1",
      data: { ...first, id: "foreign", turnId: "other" } },
  ];
  const [a, b] = projectTranscript(entries.map(row => JSON.stringify(row)).join("\n"));
  expect(a.recording?.activities).toEqual([{ at: 4, after: 0, event: { type: "subagent", subagent: first } }]);
  expect(b.recording).toBeUndefined();
});

it("冷重开保持批次、像素头像和来源；只把当前分支的晚到事实归还原轮，不恢复控制权", () => {
  const first: SubagentEvent = { kind: "start", id: "s1", agentId: "task1", turnId: "one", at: 1,
    batchId: "b1", name: "甲", avatar: 3, text: "任务", canControl: true };
  const origin = { agentId: first.agentId, turnId: first.turnId, name: "甲" };
  const late = { ...first, id: "f1", at: 8, kind: "finish", status: "done", text: "晚到回复" };
  const user = (id: string, parentId: string | null) => ({ id, parentId, type: "message", message: { role: "user", content: id } });
  const turn = (anchorId: string, activities: unknown[]) => ({ id: `end-${anchorId}`, parentId: anchorId,
    type: "custom", customType: DESKTOP_TURN, data: { anchorId, activities } });
  const agent = (subagent: unknown) => ({ at: 1, after: 0, event: { type: "subagent", subagent } });
  const update = (id: string, parentId: string, data: unknown) => ({ id, parentId, type: "custom", customType: "omp-bot.subagent.v1", data });
  const rows = [user("a", null), turn("a", [agent(first), agent({ ...first, text: ["错误"] }),
    { at: 2, after: 0, rows: [{ title: "确认", text: "拒绝" }], subagent: origin }, agent({ ...first, id: "invalid", avatar: 12 })]),
    user("b", "end-a"), turn("b", [agent({ ...first, turnId: "two", id: "s2" })]),
    update("wrong", "end-b", { ...late, agentId: "unknown" }), update("ok", "wrong", late),
    update("duplicate", "ok", late), update("malformed", "duplicate", { ...late, id: "f2", rawSecret: "不转发" }),
    { ...update("off", "ok", { ...late, id: "f3" }), activeLeafId: "malformed" }];
  const raw = rows.map(line => JSON.stringify(line)).join("\n");
  const [a, b] = projectTranscript(raw);
  const activities = a.recording!.activities;
  expect(activities.map(row => row.event?.subagent?.id)).toEqual(["s1", undefined, "f1"]);
  expect(activities[1].subagent).toEqual(origin);
  expect(activities[0].event?.subagent).toMatchObject({ avatar: 3, batchId: "b1", text: "任务" });
  expect(activities[2].event?.subagent).toMatchObject({ status: "done", text: "晚到回复" });
  expect(activities.some(row => row.event?.subagent?.canControl)).toBe(false);
  expect(b.recording!.activities.map(row => row.event?.subagent?.id)).toEqual(["s2"]);
  expect(JSON.stringify(projectTranscript(raw, 1))).not.toContain("晚到回复");
});

it("冷读接纳合法的子会话流式边界事件，拒绝含非法载荷或嵌套子代理的流事件", () => {
  const start: SubagentEvent = { kind: "start", id: "s1", agentId: "task1", turnId: "t1", at: 1, batchId: "b1", name: "甲", text: "核对接口" };
  const toolStart: SubagentEvent = {
    kind: "stream", id: "st1", agentId: "task1", turnId: "t1", at: 2, batchId: "b1",
    stream: { type: "tool_start", toolCallId: "c1", toolName: "bash", intent: "运行检查", payload: { command: "bun test" } },
  };
  const toolEnd: SubagentEvent = {
    kind: "stream", id: "st2", agentId: "task1", turnId: "t1", at: 3, batchId: "b1",
    stream: { type: "tool_end", toolCallId: "c1", toolName: "bash", isError: false, payload: { text: "全部通过", exitCode: 0 } },
  };
  const badStream = { ...toolStart, id: "bad1", stream: { type: "subagent", subagent: start } };
  const badField = { ...toolStart, id: "bad2", stream: { type: "tool_start", rawSecret: "泄露" } };
  const entries = [
    { id: "u1", parentId: null, type: "message", message: { role: "user", content: "检查" } },
    {
      id: "end-u1", parentId: "u1", type: "custom", customType: DESKTOP_TURN,
      data: {
        anchorId: "u1", turnId: "t1",
        activities: [
          { at: 1, after: 0, event: { type: "subagent", subagent: start } },
          { at: 2, after: 0, event: { type: "subagent", subagent: toolStart } },
          { at: 3, after: 0, event: { type: "subagent", subagent: badStream } },
          { at: 4, after: 0, event: { type: "subagent", subagent: badField } },
        ],
      },
    },
    { id: "late-st2", parentId: "end-u1", type: "custom", customType: "omp-bot.subagent.v1", data: toolEnd },
  ];
  const [turn] = projectTranscript(entries.map(row => JSON.stringify(row)).join("\n"));
  const ids = turn.recording!.activities.map(row => row.event?.subagent?.id);
  expect(ids).toEqual(["s1", "st1", "st2"]);
  expect(turn.recording!.activities[1].event?.subagent?.stream).toMatchObject({ type: "tool_start", toolName: "bash", intent: "运行检查" });
  expect(turn.recording!.activities[2].event?.subagent?.stream).toMatchObject({ type: "tool_end", toolName: "bash" });
});
