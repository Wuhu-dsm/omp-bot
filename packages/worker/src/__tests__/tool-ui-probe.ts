import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionUIResponse, SessionLeaseHeader } from "@omp-bot/contracts";
import type { UpBody } from "../channel.js";
import { ToolUi } from "../tool-ui.js";

const frames: UpBody[] = [];
const lease = { sessionId: "测试会话", workerInstanceId: "测试内核", leaseEpoch: 7 };
const header: SessionLeaseHeader = { ...lease, direction: "worker_to_daemon", seq: 1 };
const channel = {
  lease,
  header,
  send: (body: UpBody) => {
    frames.push(body);
  },
};
const tool = new ToolUi(channel, process.cwd());
const ui = tool.bind();

function request<P extends ExtensionUIResponse["primitive"]>(primitive: P) {
  const frame = frames.at(-1);
  assert(frame?.type === "extension_ui_request");
  assert.equal(frame.request.primitive, primitive);
  const { requestId } = frame.request;
  return { ...lease, requestId, primitive, wire: frame.request };
}

const select = ui.select("选择", ["甲", { label: "乙", description: "第二种" }]);
const { wire: _selection, ...selected } = request("select");
tool.answer({ ...selected, result: { kind: "submit", value: "乙" } });
assert.equal(await select, "乙");
tool.answer({ ...selected, result: { kind: "submit", value: "甲" } });
assert.equal(tool.context(selected.requestId), undefined);

const confirmation = ui.confirm("确认", "继续吗？");
const { wire: _confirmation, ...confirmed } = request("confirm");
tool.answer({ ...confirmed, result: { kind: "submit", confirmed: true } });
assert.equal(await confirmation, true);

const cancellation = new AbortController();
const secret = ui.input("密文", undefined, { secret: true, signal: cancellation.signal });
const { wire: inputWire, ...input } = request("input");
assert(inputWire.primitive === "input" && inputWire.secret);
cancellation.abort();
assert.equal(await secret, undefined);
assert(frames.at(-1)?.type === "extension_ui_cancel");
tool.answer({ ...input, result: { kind: "submit", value: "过期密文" } });
assert.equal(tool.context(input.requestId), undefined);
assert(!JSON.stringify(frames).includes("过期密文"));

const editor = ui.editor("编辑", "原文本", undefined, { promptStyle: true });
const { wire: _editor, ...edited } = request("editor");
tool.answer({ ...edited, result: { kind: "submit", value: "新文本\n下一行" } });
assert.equal(await editor, "新文本\n下一行");

assert(ui.askDialog && ui.formDialog && ui.declinableFormDialog && ui.approve);
const ask = ui.askDialog([{ id: "方向", question: "选一个方向", options: [{ label: "左" }] }]);
const { wire: _ask, ...question } = request("askDialog");
tool.answer({ ...question, result: { kind: "chat" } });
assert.deepEqual(await ask, { kind: "chat" });

const forgedAsk = ui.askDialog(
  [
    {
      id: "预设",
      question: "选一个方向",
      options: [{ label: "甲" }, { label: "乙" }],
      recommended: 1,
    },
  ],
  { timeout: 10 },
);
const { wire: _forgedAsk, ...forgedQuestion } = request("askDialog");
tool.answer({
  ...forgedQuestion,
  result: {
    kind: "submit",
    timedOut: true,
    answers: [
      {
        id: "预设",
        question: "选一个方向",
        options: ["甲", "乙"],
        multi: false,
        selectedOptions: ["甲"],
        timedOut: true,
      },
    ],
  },
});
assert.equal(await forgedAsk, undefined);
assert(frames.at(-1)?.type === "extension_ui_cancel");

const fullQuestion = "核对设置。".repeat(24_000);
const timedAsk = ui.askDialog(
  [
    {
      id: "预设",
      question: fullQuestion,
      options: [{ label: "甲" }, { label: "乙" }],
      recommended: 1,
    },
  ],
  { timeout: 1 },
);
const { wire: longAsk, ...longQuestion } = request("askDialog");
assert(longAsk.promptRef);
await delay(12);
assert(tool.context(longQuestion.requestId));
tool.answer({
  ...longQuestion,
  result: {
    kind: "submit",
    timedOut: true,
    answers: [
      {
        id: "预设",
        question: "",
        options: [],
        multi: false,
        selectedOptions: ["乙"],
        timedOut: true,
      },
    ],
  },
});
const acceptedAsk = await timedAsk;
assert(acceptedAsk?.kind === "submit");
assert.deepEqual(acceptedAsk.results, [
  {
    id: "预设",
    question: fullQuestion,
    options: ["甲", "乙"],
    multi: false,
    selectedOptions: ["乙"],
    timedOut: true,
  },
]);

const form = ui.formDialog('<form><input name="note"></form>', { timeout: 1 });
const { wire: _form, ...values } = request("formDialog");
await delay(12);
assert(tool.context(values.requestId));
tool.answer({
  ...values,
  result: { kind: "submit", data: { note: "保留当前值" }, timedOut: true },
});
assert.deepEqual(await form, { data: { note: "保留当前值" }, timedOut: true });

for (const [kind, expected] of [
  ["declined", "decline"],
  ["cancelled", "cancel"],
] as const) {
  const declinable = ui.declinableFormDialog("<form></form>");
  const { wire: _declinable, ...choice } = request("declinableFormDialog");
  tool.answer({ ...choice, result: { kind } });
  assert.equal(await declinable, expected);
}

for (const control of [
  '<input autocomplete="section-test&#32;new-password" name="note">',
  '< input type=password name="note">',
]) {
  const dismissed = await ui.declinableFormDialog(`<form>${control}</form>`, { timeout: 1 });
  assert.equal(dismissed, "decline");
  const warning = frames.at(-1);
  assert(warning?.type === "extension_ui_signal" && warning.signal.type === "notify");
  assert.match(warning.signal.message, /已拒绝整张表单/);
  assert(!tool.waiting);
}

const approval = ui.approve({ full: "删改项目文件", compact: "执行写操作", session: "放行本会话" });
const { wire: _approval, ...permission } = request("approve");
tool.answer({
  ...permission,
  leaseEpoch: lease.leaseEpoch - 1,
  result: { kind: "submit", answer: "once" },
});
tool.answer({ ...permission, result: { kind: "submit", answer: "session" } });
assert(tool.context(permission.requestId));
tool.answer({ ...permission, result: { kind: "submit", answer: "once" } });
assert.equal(await approval, "once");

const timedApproval = ui.approve({ full: "项目写入", compact: "写入" }, { timeout: 1 });
const { wire: _timedApproval, ...timed } = request("approve");
assert.equal(await timedApproval, "deny");
tool.answer({ ...timed, result: { kind: "submit", answer: "once" } });
assert.equal(tool.context(timed.requestId), undefined);

const full = "完整审批正文".repeat(16_000);
const spilled = ui.approve({ full, compact: "较长说明" });
const { wire: shell, ...external } = request("approve");
assert(shell.promptRef);
const path = join(process.cwd(), `ui_prompt-${shell.promptRef.artifactId}`);
const bytes = readFileSync(path);
assert.deepEqual(JSON.parse(bytes.toString()), {
  ...external,
  prompt: { full, compact: "较长说明" },
});
bytes[0] = 0x20;
writeFileSync(path, bytes);
tool.answer({ ...external, result: { kind: "submit", answer: "once" } });
assert.equal(await spilled, "deny");
assert.equal(tool.waiting, false);

const start = frames.length;
tool.sync({ revision: 5, editorText: "会话草稿", toolsExpanded: true });
tool.sync({ revision: 4, editorText: "较早草稿", toolsExpanded: false });
assert.equal(ui.getEditorText(), "会话草稿");
assert.equal(ui.getToolsExpanded(), true);
ui.notify("通知", "warning");
ui.setStatus("项目", undefined);
ui.setWorkingMessage("工作中");
ui.setTitle("会话标题");
ui.setEditorText("替换草稿");
ui.pasteToEditor("粘贴文本");
ui.setWidget("纯文本", ["挂件"], { placement: "belowEditor" });
ui.setToolsExpanded(false);
assert.deepEqual(
  frames.slice(start).map((frame) => frame.type === "extension_ui_signal" && frame.signal),
  [
    { type: "notify", message: "通知", level: "warning" },
    { type: "setStatus", key: "项目", text: null },
    { type: "setWorkingMessage", message: "工作中" },
    { type: "setTitle", title: "会话标题" },
    { type: "setEditorText", text: "替换草稿", revision: 6 },
    { type: "pasteToEditor", text: "粘贴文本", revision: 7 },
    { type: "setWidget", key: "纯文本", lines: ["挂件"], placement: "belowEditor" },
    { type: "setToolsExpanded", expanded: false },
  ],
);
