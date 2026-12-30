import { beforeAll, expect, test } from "bun:test";
import { peer } from "./desktop.ts";
import { compileShell, windowCase } from "./shell.ts";
import type { ToolProgress } from "../protocol.ts";

beforeAll(compileShell, 360000);

test("restart the approval guard for each visible call", async () => {
  expect(await windowCase("tool-guard")).toEqual(["保留的草稿", "B", "C"]);
});

test("show session scope only on an eligible guarded card", async () => {
  expect(await windowCase("tool-scope")).toEqual(["收起范围", "本会话允许受限命令"]);
});

test("render distinct live tool rows and reconcile reconnects", async () => {
  const task = { id: "job", seq: 1, conversation: "a", state: "running", reason: null };
  const step = (toolCallId: string, tool: string, seq: number, state: ToolProgress["state"], summary: string) =>
    ({ id: task.id, conversation: task.conversation, toolCallId, tool, seq, state, summary });
  const a = step("call-a", "write", 2, "progress", "写入文件 · 更新中");
  const b = step("call-b", "read", 4, "blocked", "读取文件 · 已阻止");
  const completed = step("call-a", "write", 5, "completed", "写入文件 · 完成");
  const late = step("call-b", "read", 3, "arguments", "过期");
  const wrong = { ...a, seq: 6, summary: "越权", conversation: "b" };
  let round = 0;
  const shown = await peer("tool-progress", (q, send) => {
    const reply = (result: object) => send({ jsonrpc: "2.0", id: q.id, result });
    const event = (params: ToolProgress) => send({ jsonrpc: "2.0", method: "tool.changed", params });
    const conversation = q.params.conversation;
    switch (q.method) {
      case "sessions.page": return reply({ items: [task], revision: 1, next: null });
      case "service.info": return reply({ configured: true, active: 1, running: true, stopping: false });
      case "sessions.edit": return reply({ conversation, access: conversation ? "edit" : "observe" });
      case "approvals.focus": return reply({ conversation });
      case "runs.get": return reply(task);
      case "runs.list": return reply([task]);
      case "tools.list": {
        if (++round === 1) {
          event(a);
          event(b);
          event(late);
          return reply({ items: [a, late] });
        }
        return reply({ items: [completed, b] });
      }
      case "sessions.snapshot": {
        event(a);
        event(late);
        event(wrong);
        return reply({ items: [], version: "snapshot" });
      }
      default: throw Error("unexpected tool client request " + q.method);
    }
  }, (root, action) => windowCase(action, root), ["tools"]);
  expect(round).toBe(2);
  expect(shown).toEqual([["写入文件 · 更新中", "读取文件 · 已阻止"], ["写入文件 · 完成", "读取文件 · 已阻止"]]);
});
