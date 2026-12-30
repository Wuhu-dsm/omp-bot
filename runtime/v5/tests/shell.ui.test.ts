import { beforeAll, expect, test } from "bun:test";
import { peer } from "./desktop.ts";
import { withModel } from "./host.ts";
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

test("show progress and animate only the submitted bubble", async () => {
  const history = [
    { id: "q1", role: "user", text: "相同的问题" },
    { id: "a1", role: "assistant", text: "历史回答" },
  ];
  const sent: string[] = [];
  const run = { ...frames.changed.params, state: "running" };
  const visible = await peer(
    "feedback",
    (q, send) => {
      const reply = (result: object) => send({ jsonrpc: "2.0", id: q.id, result });
      const conversation = q.params.conversation;
      switch (q.method) {
        case "sessions.page":
          return reply({ items: [], revision: 0, next: null });
        case "service.info":
          return reply({ configured: true, active: 0, running: true, stopping: false });
        case "sessions.edit":
          return reply({ conversation, access: "edit" });
        case "approvals.focus":
          return reply({ conversation });
        case "runs.list":
          return reply(conversation === "a" && sent.length ? [run] : []);
        case "sessions.snapshot":
          return reply({ items: conversation === "a" ? history : [], version: String(history.length) });
        case "runs.submit":
          sent.push(String(q.params.text));
          if (sent.length === 2) return send({ ...frames.conflict, id: q.id });
          if (sent.length === 3) {
            history.push({ id: "q3", role: "user", text: "秒答" }, { id: "a3", role: "assistant", text: "收到" });
            Object.assign(run, { id: "fast", state: "completed", seq: 2 });
            return reply(run);
          }
          if (sent.length === 4) return reply({ ...run, id: "offline", seq: 3, state: "running" });
          reply(run);
          send({ ...frames.changed, params: run });
          history.push({ id: "q2", role: "user", text: sent[0]! });
          return send({ ...frames.delta, params: { ...frames.delta.params, text: " \n" } });
        case "runs.get":
          send({ ...frames.delta, params: { ...frames.delta.params, seq: 2 } });
          return reply(run);
        case "runs.cancel":
          run.state = "cancelled";
          history.push({ id: "a2", role: "assistant", text: "示例" });
          send({ ...frames.changed, params: run });
          return reply(run);
        default:
          throw Error("unexpected method " + q.method);
      }
    },
    (root, action) => windowCase(action, root),
  );
  expect(sent).toEqual(["相同的问题", "拒收", "秒答", "仍在等待"]);
  expect(visible).toEqual(["相同的问题", "历史回答", "相同的问题", "示例", "秒答", "收到"]);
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

test("render symbolic run states without status copy", async () => {
  expect(await windowCase("run-states")).toEqual([
    "queued:clock", "preparing:circle.dotted", "running:dots", "waiting:hand.raised.fill",
    "cancelling:stop.circle", "completed:blank", "failed:exclamationmark.circle.fill",
    "cancelled:slash.circle", "uncertain:questionmark.circle.fill", "resolved:blank",
  ]);
});

test("restore the editor after reversing welcome and immersive transitions", async () => {
  expect(await windowCase("stage")).toEqual(["首行\n次行", "欢迎", "会话"]);
});

test("keep both rails translucent over scenery and solid on request", async () => {
  expect(await windowCase("lighting")).toEqual(["新建会话", "复制代码", "代码行尾", "发送"]);
  expect(await windowCase("rails")).toEqual(["toussaint", "wulin", "lujia", "plain"]);
});

test("change scenery in the appearance drawer without losing the draft", async () => {
  expect(await windowCase("drawer")).toEqual(["wulin", "lujia", "wulin", "lujia", "plain", "lujia"]);
});

test("isolate the provisioned desktop profile from other workspaces", async () => {
  expect(await windowCase("personal")).toEqual(["default", "kimi", "workspace"]);
});

test("jump by grapheme and rotate adjacent kills without stealing marked input", async () => {
  expect(await windowCase("editing")).toEqual(["甲 alpha beta", "甲 乙甲", "甲 alpha beta\n输入测试"]);
});

test("recall the first of ten thousand prompts and preserve a reverse selection", async () => {
  expect(await windowCase("recall")).toEqual(["历史 9999", "草稿 abc", "历史 0", "b"]);
});

test("scroll thirteen lines inside the capped editor and shrink after clearing", async () => {
  expect(await windowCase("editor-size")).toEqual([1280, 640]);
});

test("round trip multiline clipboard content and submit once on repeated return", async () => {
  expect(await windowCase("clipboard")).toEqual(["甲🙂\n第二行尾"]);
});

test("render readable markdown while preserving literal code and user input", async () => {
  expect(await windowCase("markdown")).toEqual(["https://example.org/path", "https://example.org/raw", "https://example.org/img.png", "print(\"**x**\")"]);
});

test("render native diagrams and reject active content", async () => {
  expect(await windowCase("diagrams")).toEqual(["SVG", "Mermaid", "https://example.org/doc"]);
});

test("preview commented SVG artwork and copy the unmodified source", async () => {
  expect(await windowCase("artwork")).toEqual(["SVG", "SVG", "SVG", "SVG", "SVG"]);
});

test("typeset the work energy theorem in prose and display math", async () => {
  expect(await windowCase("equations")).toEqual(["W合", "https://example.org/work", "x²"]);
});

test("draw local SVG in the native reader before and after viewing source", async () => {
  expect(await windowCase("local-vector")).toEqual([true, false, true]);
});

test("route the hovered thumbnail without moving adjacent images", async () => {
  expect(await windowCase("thumbnails")).toEqual([5, 2]);
});

test("replace streamed diff and reconstruct all public categories", async () => {
  expect(await windowCase("categories")).toEqual(["文件读取", "文件编辑", "命令执行", "网页与搜索", "任务与计划", "记忆与元数据"]);
});

test("show measured context and clear missing usage", async () => {
  expect(await windowCase("usage")).toEqual([64000, 32000, 256, 0.25, "loopback", "暂无用量报告"]);
});

test("delay connection details until sixty seconds without progress", async () => {
  expect(await windowCase("stall")).toEqual([false, true, false, false, true, false, false]);
});

test("preserve selection and anchor across a large history window", async () => {
  expect(await windowCase("history-window")).toEqual(["第 5000 条", "第 5102 条", 103]);
});

test("keep only the latest reading search and restore editor focus", async () => {
  expect(await windowCase("reader-search")).toEqual(["标题 Cat", "Cat\t返回", "Cat", "**Cat**"]);
});

test("select history links and adapt the reading drawer without losing focus", async () => {
  expect(await windowCase("reader-links")).toEqual(["手册", "附录"]);
});

test("isolate local reader preview without a persistent data store", async () => {
  expect(await windowCase("reader-preview")).toEqual(["静态页", false, false]);
});

test("preview explicitly selected sibling documents through the composer", async () => {
  expect(await windowCase("reader-files")).toEqual(["原始文档", "同批网页", "已编辑"]);
});

test("cycle reference scopes and insert only at the original selection", async () => {
  expect(await windowCase("references")).toEqual(["file", "m", "chat", "git", "int", "ssh", "s", "前文 @\"子目录/中文 1.md\" 后文"]);
});

test("fit semantic commands and distinguish completion from execution", async () => {
  const [wide, narrow, sends] = await windowCase<[number, number, number]>("commands");
  expect(wide).toBe(3);
  expect(narrow).toBe(2);
  expect(sends).toBe(0);
});

test("select prediction and usage actions without inserting command text", async () => {
  expect(await windowCase("list-actions")).toEqual([true, false, "概览", "上下文", 0]);
});

test("render inline attachment badges without splitting or changing draft content", async () => {
  expect(await windowCase("badges")).toEqual(["图片 1", "文档 2", "粘贴 3"]);
});

test("anchor slash and reference lists without displacing the welcome tray", async () => {
  expect(await windowCase("completion-placement")).toEqual([18, 0]);
});

test("update open completion surfaces across glass and solid themes", async () => {
  expect(await windowCase("completion-theme")).toEqual([20, 0]);
});

test("discover and resume side chat through slash completion", async () => {
  expect(await windowCase("btw-command")).toEqual(["侧边草稿", 0]);
});

test("switch reading and side chat in the same drawer geometry", async () => {
  expect(await windowCase("drawer-switch")).toEqual(["侧边草稿", "保留我的草稿"]);
});

test("scope model choices and accept only current inline predictions", async () => {
  await withModel(async lab => {
    expect(await windowCase("predictions", lab.p.root)).toEqual(["loopback", "Thank you", "reject", "accept"]);
    expect(lab.model.posts).toHaveLength(0);
  });
});

test("paste inline collapse and expand selected long text", async () => {
  expect(await windowCase("paste")).toEqual(["inline","capsule","capsule","local","inline","capsule"]);
});

test("cancel or reference protected paste without revealing values", async () => {
  const { detectPastedSecrets, isUnsafeSecretName } = await import(
    process.env.V5_SDK_ROOT + "/packages/coding-agent/src/secrets/detect.ts");
  const url = "postgres://demo:DummyExample123@localhost/test";
  const probes = [url, "含 " + url, "npm_abcdef0123456789ABCDEF0123456789", "@s:sample",
    "https://localhost/test", "普通文本"].map(text => detectPastedSecrets(text).length > 0);
  const blocked = ["synthetic_private_value", "SYNTHETIC-privateValUE", "sample"]
    .map(name => isUnsafeSecretName(name, "sk-syntheticPrivateValue0123456789"));
  expect(probes).toEqual([true, true, true, false, false, false]);
  expect(blocked).toEqual([true, true, false]);
  expect(await windowCase("protect")).toEqual(["前后", "前@s:sample后", "sample", probes, blocked]);
});

test("retain valid uploads around rejected media and preview at scale", async () => {
  expect(await windowCase("media")).toEqual([1, 4]);
});

test("isolate queued edits and run immediate commands during generation", async () => {
  expect(await windowCase("queue-ui")).toEqual(["b", "主草稿", 1, 0]);
});

test("fence retry by failed turn and preserve the unrelated draft", async () => {
  expect(await windowCase("queue-retry")).toEqual(["f1", "f2", "主草稿"]);
});

test("keep side question drafts and navigation independent", async () => {
  expect(await windowCase("aside-ui")).toEqual(["单独的草稿", "新的草稿"]);
});

test("theme transcript code cards and copy literal source", async () => {
  expect(await windowCase("code-cards")).toEqual(Array(3).fill("  let x = 1\n    print(x)"));
});

test("wrap transcript table cells without shifting adjacent columns", async () => {
  expect(await windowCase("table-cells")).toEqual([
    "姓名\t年龄\t科目\t成绩\n小明\t15\t数学\t92\n小红同学的名字比较长\t14\t物理\t95\n小刚\t16\t英语\t88",
    "下一条\n\n列\t列\nA|B\t第二列\n\t尾",
  ]);
});

test("keep visible spacing from rich replies to the next bubble", async () => {
  expect(await windowCase("rich-spacing")).toEqual(["代码", "表格", "预览", "图片"]);
});

test("reveal a reachable bubble copy action without moving the selection", async () => {
  expect(await windowCase("bubble-copy")).toEqual(["**原文**\n  保留缩进 🐾", "上一条消息"]);
});
