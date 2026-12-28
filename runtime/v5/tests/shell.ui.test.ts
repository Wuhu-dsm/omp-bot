import { beforeAll, expect, test } from "bun:test";
import { peer } from "./desktop.ts";
import frames from "./desktop.json";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 360000);

test("dismiss and reopen first launch guidance without submitting", async () => {
  expect(await windowCase("guidance")).toEqual(["取消", "配置凭据", "取消"]);
});

test("fit welcome and full width status across window sizes", async () => {
  expect(await windowCase("size")).toEqual([1280, 900, 640]);
});

test("fit long workspace labels and dismiss narrow errors", async () => {
  expect(await windowCase("error")).toEqual(["项目与目录", "修复/分支"]);
});

test("keep separate drafts across switches and late receipts", async () => {
  expect(await windowCase("drafts")).toEqual(["新稿", "旧问题\n新问题", "欢迎", "第二窗", "独立 B", "独立 A"]);
});

test("guard composition and preserve multiline submission", async () => {
  expect(await windowCase("composition")).toEqual(["首行\n次行"]);
});

test("disclose public thinking and copy only visible paragraphs", async () => {
  const partial = "用户提问\n\n摘要甲 🐾\n\n第一段\n第二段\n\n最终回答";
  expect(await windowCase("disclosure")).toEqual({
    forward: partial,
    backward: partial,
    expanded: "用户提问\n\n摘要甲 🐾\n\n第一段\n第二段\n\n摘要乙\n\n最终回答",
    collapsed: "用户提问\n\n第一段\n第二段\n\n最终回答",
  });
});

test("follow the tail only while the reader stays there", async () => {
  expect(await windowCase("scroll")).toEqual({
    follow: true,
    anchored: true,
    jumpHidden: true,
    retained: "中断前片段\n下一轮回答",
    earlier: 1,
  });
  const task = { ...frames.changed.params, state: "running" };
  let reads = 0;
  const visible = await peer(
    "stream",
    (q, send) => {
      const reply = (result: object) => send({ jsonrpc: "2.0", id: q.id, result });
      const conversation = q.params.conversation;
      switch (q.method) {
        case "sessions.page":
          return reply({ items: [], revision: 0, next: null });
        case "service.info":
          reply({ configured: true, active: 1, running: true, stopping: false });
          if (reads === 1) {
            return send({ ...frames.delta, params: { ...frames.delta.params, seq: 3, text: "跳号" } });
          }
          if (reads === 2) {
            for (const text of ["重试甲", "重试乙"]) {
              send({ ...frames.changed, params: { ...task, state: "queued" } });
              send({ jsonrpc: "2.0", method: "sessions.access", params: { conversation: "a", access: "edit" } });
              send({ ...frames.changed, params: task });
              send({ ...frames.delta, params: { ...frames.delta.params, text } });
            }
          }
          return;
        case "sessions.edit":
          return reply({ conversation, access: conversation ? "edit" : "observe" });
        case "approvals.focus":
          return reply({ conversation });
        case "runs.list":
          return reply([task]);
        case "sessions.snapshot":
          if (++reads === 1) {
            send(frames.delta);
            return reply({ items: [], version: "start" });
          }
          return reply({ items: [{ id: "item", role: "user", text: "重取" }], version: "recovered" });
        default:
          throw Error("unexpected method " + q.method);
      }
    },
    (root, action) => windowCase(action, root),
  );
  expect(visible).toEqual({
    fragments: ["示例", "重试甲", "重试乙"],
    recovered: ["重取"],
    queued: [["重取"], ["重取"]],
    disconnected: ["重取"],
  });
});

test("restart the approval guard from a visible card", async () => {
  expect(await windowCase("guard")).toEqual(["499 false", "500 true"]);
});

test("distinguish external locks and uncertain recovery", async () => {
  expect(await windowCase("review")).toEqual(["确认已完成", "放弃", "重试…"]);
});

test("reverse moving panels and block approval behind the narrow overlay", async () => {
  expect(await windowCase("panels")).toEqual([252, 1028, 0]);
});

test("restore the editor after reversing welcome and immersive transitions", async () => {
  expect(await windowCase("stage")).toEqual(["首行\n次行", "欢迎", "会话"]);
});

test("keep both rails translucent over scenery and solid on request", async () => {
  expect(await windowCase("rails")).toEqual(["toussaint", "unity", "plain"]);
});

test("change scenery in the appearance drawer without losing the draft", async () => {
  expect(await windowCase("drawer")).toEqual(["unity", "plain", "unity"]);
});

test("isolate the provisioned desktop profile from other workspaces", async () => {
  expect(await windowCase("personal")).toEqual(["default", "kimi", "workspace"]);
});
