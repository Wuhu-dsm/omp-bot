import { describe, expect, it } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@oh-my-pi/pi-coding-agent";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { parseSessionEntries } from "@oh-my-pi/pi-coding-agent/session/session-loader";
import { resolveSessionLeafId, type SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { DESKTOP_TURN, type EventBody, type RecordedTurn } from "@omp-bot/protocol";
import { branchSession, DesktopRecording } from "./desktop-history.ts";
import { JobHistory } from "./job-history.ts";
import { OmpSdkAdapter } from "./sdk-adapter.ts";
import { EditResultUnknown } from "./sdk-types.ts";
import { openDesktopSession } from "./session-bootstrap.ts";
import { SessionEdit } from "./session-edit.ts";
import { openExistingSession, targetEntryId } from "./session-entry-target.ts";
import { textContent } from "./session-events.ts";

const user = (content: string) => ({ role: "user" as const, content, timestamp: Date.now() });
function assistant(text: string): AssistantMessage {
  return { role: "assistant", content: [{ type: "text", text }], timestamp: Date.now(),
    provider: "rewrite-fixture", model: "rewrite-model", api: "openai-completions", stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
}
const toolResult = (id: string) => ({ role: "toolResult" as const, toolCallId: id, toolName: "ask",
  content: [{ type: "text" as const, text: `真实结果 ${id}` }], isError: false, timestamp: Date.now() });
const tools = (id: string, after: number): RecordedTurn["activities"] => [
  { after, at: 1, event: { type: "tool_start", toolCallId: id, toolName: "ask" } },
  { after, at: 2, rows: [{ title: "所选选项", text: id }] },
  { after, at: 3, event: { type: "tool_end", toolCallId: id, toolName: "ask" } },
];

async function withDirectory(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "omp-edit-worker-"));
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

async function inWorkerProcess(pattern: string, run: (root: string) => Promise<void>): Promise<void> {
  const isolated = process.env.OMP_EDIT_WORKER_TEST_ROOT;
  if (isolated) return run(isolated);
  // SDK 的模型库和历史库跟进程同寿命，Windows 上须让测试 Worker 退出后才能清理。
  await withDirectory(async root => {
    const child = Bun.spawnSync([process.execPath, "test", import.meta.path, "--test-name-pattern", pattern], {
      env: { ...process.env, OMP_EDIT_WORKER_TEST_ROOT: root },
    });
    if (child.exitCode !== 0) throw new Error(child.stderr.toString() + child.stdout.toString());
  });
}

function diskJournal(file: string): SessionEntry[] {
  return parseSessionEntries(readFileSync(file, "utf8")).filter(entry => entry.type !== "session");
}

function modelResponse(): Response {
  const chunk = { id: "edit-completion", object: "chat.completion.chunk", created: 1, model: "rewrite-model" };
  return new Response([
    `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: "assistant", content: "新回答" }, finish_reason: null }] })}`,
    `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}`,
    "data: [DONE]", "",
  ].join("\n\n"), { headers: { "Content-Type": "text/event-stream" } });
}

it("同 ID 更换端点与凭据后只影响下一轮，移除模型时不落盘也不改选", () => inWorkerProcess("同 ID 更换端点", async root => {
  const provider = "refresh-fixture";
  const modelId = "rewrite-model";
  const selection = { provider, modelId };
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const requests: Array<{ target: string; key: string | null }> = [];
  let sentNewKeyToOldEndpoint = false;
  function endpoint(target: string) {
    return Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      if (request.method !== "POST") return Response.json({ data: [{ id: modelId }] });
      const body = await request.json() as { messages?: { role: string; content: unknown }[] };
      const text = textContent(body.messages?.findLast(message => message.role === "user")?.content) ?? "";
      const key = request.headers.get("Authorization");
      sentNewKeyToOldEndpoint ||= target === "old" && key === "Bearer new-test-key";
      // 后台拟题会引用原消息；区分它的包装文本与聊天消息。
      if (!text.includes("<user>") && !text.includes("<chat>") && /等待中的首轮|应当发往新端点|不可发送/.test(text)) {
        requests.push({ target, key });
        if (text.includes("等待中的首轮")) { started.resolve(); await release.promise; }
      }
      return modelResponse();
    } });
  }
  const original = endpoint("old");
  const fresh = endpoint("new");
  const modelsPath = join(root, "models.yml");
  const configure = (url: URL, apiKey: string) => Bun.write(modelsPath, JSON.stringify({ providers: { [provider]: {
    api: "openai-completions", apiKey, baseUrl: `${url.origin}/v1`, models: [{ id: modelId, name: modelId }],
  } } }));
  await configure(original.url, "old-test-key");
  await Bun.write(join(root, "config.yml"), JSON.stringify({ retry: { enabled: false }, rules: { enabled: false }, skills: { enabled: false } }));
  const adapter = new OmpSdkAdapter({ cwd: root, agentDir: root, onUiRequest: async () => ({ cancelled: true }), onEvent() {} });
  try {
    const state = await adapter.initSession({ ...selection, ephemeral: false, deferProviderRefresh: false });
    const first = adapter.prompt({ ...selection, message: "等待中的首轮" });
    await started.promise;
    await configure(fresh.url, "new-test-key");
    adapter.invalidateModels();
    expect(adapter.getState().isStreaming).toBe(true);
    release.resolve();
    await expect(first).resolves.toBe(true);
    const read = () => diskJournal(state.sessionFile!);
    const changes = () => read().filter(entry => entry.type === "model_change");
    const previous = changes();
    await expect(adapter.prompt({ message: "应当发往新端点" })).resolves.toBe(true);
    expect(changes()).toEqual(previous);
    expect(requests).toEqual([{ target: "old", key: "Bearer old-test-key" }, { target: "new", key: "Bearer new-test-key" }]);

    await Bun.write(modelsPath, "{}");
    adapter.invalidateModels();
    expect((await adapter.listModels()).some(model => model.provider === provider)).toBe(false);
    const messages = () => read().filter(entry => entry.type === "message" || entry.type === "model_change");
    const journal = messages();
    await expect(adapter.prompt({ ...selection, message: "不可发送" })).rejects.toThrow("请重新选择模型");
    expect(messages()).toEqual(journal);
    expect(requests).toHaveLength(2);
    expect(sentNewKeyToOldEndpoint).toBe(false);
  } finally {
    release.resolve();
    try { await adapter.dispose(); }
    finally { await Promise.all([original.stop(true), fresh.stop(true)]); }
  }
}), 20_000);

it("首图改发按原件在视觉与非视觉模型间切换，提供方不接收原正文或额外图块", () => inWorkerProcess("首图改发", async root => {
  const provider = "position-fixture";
  const imageModel = "vision";
  const textModel = "text-only";
  const events: EventBody[] = [];
  const requests: { text: string; images: number }[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method !== "POST") return Response.json({ data: [{ id: imageModel }, { id: textModel }] });
    const body = await request.json() as { messages?: { role: string; content: unknown }[] };
    const content = body.messages?.findLast(item => item.role === "user")?.content;
    const text = (textContent(content) ?? "").replace(/^<system-reminder>[\s\S]*?<\/system-reminder>/u, "");
    if (/^(?:<IMG |甲🙂|新甲)/u.test(text)) {
      requests.push({ text: text.replace(/<IMG [^>]+\/>/gu, "◈")
        .replace(/附件（图片）：local:\/\/attached-image-[\w.-]+（[^）]+）/gu, "◈"),
      images: Array.isArray(content) ? content.filter(part => part.type === "image_url").length : 0 });
    }
    return modelResponse();
  } });
  await Bun.write(join(root, "models.yml"), JSON.stringify({ providers: { [provider]: {
    api: "openai-completions", apiKey: "test-key", baseUrl: `${server.url.origin}/v1`,
    models: [{ id: imageModel, name: imageModel, input: ["text", "image"] }, { id: textModel, name: textModel, input: ["text"] }],
  } } }));
  await Bun.write(join(root, "config.yml"), JSON.stringify({ retry: { enabled: false }, rules: { enabled: false }, skills: { enabled: false } }));
  const filename = join(root, "pixel.png");
  await Bun.write(filename, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==", "base64"));
  const adapter = new OmpSdkAdapter({ cwd: root, agentDir: root, onUiRequest: async () => ({ cancelled: true }),
    onEvent: event => events.push(event) });
  try {
    await adapter.initSession({ provider, modelId: imageModel, ephemeral: false, deferProviderRefresh: false });
    await expect(adapter.prompt({ message: "", startedAt: 1, attachments: [{ kind: "image", path: filename, name: "图.png" }],
      imagePositions: [{ index: 0, offset: 0 }] })).resolves.toBe(true);
    const first = events.findLast(event => event.settlement)?.settlement;
    const target = first!.anchorId;
    const ref = first!.inputs?.[0]?.items[0]?.ref;
    expect(ref).toMatch(/^local:\/\/attached-image-/);
    expect(events.findLast(event => event.type === "message_end" && event.role === "user")?.payload)
      .toMatchObject({ text: "", positionedInputs: [{ offset: 0, ref, delivery: "original" }] });
    await rm(filename);

    await expect(adapter.prompt({ message: "甲🙂乙#1", provider, modelId: textModel, editTarget: target, editImageOffsets: [2],
      startedAt: 2 })).rejects.toThrow("图片位置无效");
    await expect(adapter.prompt({ message: "甲🙂乙#1", provider, modelId: textModel, editTarget: target, editImageOffsets: [0, 3],
      startedAt: 3 })).rejects.toThrow("不能添加或删除原图片");

    await expect(adapter.prompt({ message: "甲🙂乙#1", provider, modelId: textModel, editTarget: target, editImageOffsets: [3],
      startedAt: 4 })).resolves.toBe(true);
    const second = events.findLast(event => event.settlement)?.settlement;
    expect(second?.inputs?.[0]?.items).toMatchObject([{ offset: 3, ref, delivery: "reference" }]);
    expect(events.findLast(event => event.type === "message_end" && event.role === "user")?.payload)
      .toMatchObject({ text: "甲🙂乙#1", positionedInputs: [{ offset: 3, ref, delivery: "reference" }] });
    await expect(adapter.prompt({ message: "新甲", provider, modelId: imageModel, editTarget: second!.anchorId, editImageOffsets: [2],
      startedAt: 5 })).resolves.toBe(true);
    expect(events.findLast(event => event.settlement)?.settlement?.inputs?.[0]?.items)
      .toMatchObject([{ offset: 2, ref, delivery: "original" }]);
    expect(requests).toEqual([{ text: "◈", images: 1 }, { text: "甲🙂◈乙#1", images: 0 }, { text: "新甲◈", images: 1 }]);
  } finally {
    await adapter.dispose();
    await server.stop(true);
  }
}), 20_000);

describe("Worker 同文件改发", () => {
  it("按全部消息的物理序号迁移，不接受变过空白的快照或工具消息", () => withDirectory(async root => {
    const filename = join(root, "legacy.jsonl");
    const raw = [
      { type: "session", version: 1, id: randomUUID(), timestamp: new Date().toISOString(), cwd: root },
      { type: "message", message: user("同文") },
      { type: "model_change", provider: "rewrite-fixture", modelId: "rewrite-model" },
      { type: "message", message: toolResult("first") },
      { type: "message", message: user("同文") },
    ].map(entry => JSON.stringify(entry)).join("\r\n") + "\r\n  \r\n{断尾";
    await Bun.write(filename, raw);
    const { sessionManager, migratedUsers } = await openExistingSession(filename);
    try {
      const migrated = sessionManager.getEntriesView().filter(entry => entry.type === "message");
      const snapshot = createHash("sha256").update(raw).digest("hex");
      expect(targetEntryId({ snapshot, messageIndex: 0 }, migratedUsers)).toBe(migrated[0].id);
      expect(targetEntryId({ snapshot, messageIndex: 2 }, migratedUsers)).toBe(migrated[2].id);
      expect(targetEntryId({ snapshot, messageIndex: 1 }, migratedUsers)).toBeUndefined();
      // 改动中间行尾空白，保持坏尾行。不能把文本相同的另一条补成目标。
      const changedWhitespace = createHash("sha256").update(raw.replace("  \r\n", " \r\n")).digest("hex");
      expect(targetEntryId({ snapshot: changedWhitespace, messageIndex: 2 }, migratedUsers)).toBeUndefined();
    } finally {
      await sessionManager.close();
    }
  }));

  it("提交事件晚于真实 SDK 落盘且早于新轮，改首条重复文本不会发送原分支", () => inWorkerProcess("提交事件晚于", async root => {
    const provider = "rewrite-fixture";
    const modelId = "rewrite-model";
    const requests: string[][] = [];
    const replacement = "替换首条 @notes.txt 和 \\@literal，联系 dev@example.org";
    const contents = "不能因改发而附带的本地内容";
    await Bun.write(join(root, "notes.txt"), contents);
    let readAttachment = false;
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      if (request.method !== "POST") return Response.json({ data: [{ id: modelId }] });
      const body = await request.json() as { messages: { role: string; content: unknown }[] };
      if (JSON.stringify(body.messages).includes(contents)) readAttachment = true;
      const users = body.messages.filter(message => message.role === "user").map(message => textContent(message.content) ?? "");
      if (users.some(text => /替换首条|重复旧输入|落盘后失败|拒绝离支/.test(text))) requests.push(users);
      if (users.some(text => text.endsWith("落盘后失败"))) {
        return Response.json({ error: { message: "服务拒绝请求" } }, { status: 400 });
      }
      return modelResponse();
    } });
    const source = SessionManager.create(root, root);
    const first = source.appendMessage(user("重复旧输入"));
    source.appendMessage(assistant("旧回答一"));
    const second = source.appendMessage(user("重复旧输入"));
    source.appendMessage(assistant("旧回答二"));
    const file = source.getSessionFile()!;
    await source.flush();
    await source.close();
    await Bun.write(join(root, "models.yml"), JSON.stringify({ providers: { [provider]: {
      api: "openai-completions", apiKey: "local-unit-fixture", baseUrl: `${server.url.origin}/v1`,
      models: [{ id: modelId, name: modelId }],
    } } }));
    await Bun.write(join(root, "config.yml"), JSON.stringify({ retry: { enabled: false }, rules: { enabled: false }, skills: { enabled: false } }));
    const events: EventBody[] = [];
    let atCommit: SessionEntry[] | undefined;
    const adapter = new OmpSdkAdapter({ cwd: root, agentDir: root, onUiRequest: async () => ({ cancelled: true }),
      onEvent(event) {
        events.push(event);
        if (event.type === "edit_committed") atCommit = diskJournal(file);
      },
    });
    try {
      const before = await adapter.initSession({ sessionPath: file, provider, modelId });
      await expect(adapter.prompt({ message: replacement, editTarget: first, startedAt: 123 })).resolves.toBe(true);
      const commit = events.findIndex(event => event.type === "edit_committed");
      const firstNew = events.findIndex(event => event.type === "agent_start" || event.type === "message_start");
      expect(commit).toBeGreaterThanOrEqual(0);
      expect(firstNew).toBeGreaterThan(commit);
      const newId = events[commit].userEntryId;
      expect(atCommit?.find(entry => entry.id === newId)).toMatchObject({ type: "message", message: { role: "user" } });
      expect(requests).toEqual([[expect.stringContaining(replacement)]]);
      expect(readAttachment).toBe(false);
      expect(atCommit?.some(entry => entry.type === "message" && entry.message.role === "fileMention")).toBe(false);
      expect(requests[0][0]).not.toContain("重复旧输入");
      const end = events.findLast(event => event.type === "agent_end")?.settlement;
      expect(end).toMatchObject({ userEntryIds: [newId], anchorId: newId,
        context: { provider, modelId, categories: expect.any(Object) } });
      const preview = { anchorId: newId, category: "user-messages", offset: 0 };
      const page = adapter.previewContext(preview);
      expect(page).toMatchObject({
        entries: expect.arrayContaining([expect.objectContaining({ preview: expect.stringContaining("替换首条") })]),
      });
      expect(JSON.stringify(page)).not.toContain("重复旧输入");
      expect(adapter.previewContext({ ...preview, anchorId: first })).toBeNull();
      const journal = diskJournal(file);
      expect(resolveSessionLeafId(journal)).toBe(end?.settlementId!);
      // JSONL 不保存值为 undefined 的可选缓存字段，按协议实际传输的完整上下文比对。
      const context = JSON.parse(JSON.stringify(end!.context));
      expect(journal.find(entry => entry.id === end?.settlementId)).toMatchObject({
        type: "custom", data: { selection: { provider, id: modelId }, context, userEntryIds: [newId] },
      });
      expect(journal.some(entry => entry.id === second)).toBe(true);
      await expect(adapter.prompt({ message: "拒绝离支", editTarget: second })).rejects.toThrow("当前对话路径");
      expect(requests).toHaveLength(1);
      await expect(adapter.prompt({ message: "落盘后失败", editTarget: newId!, startedAt: 456 })).rejects.toThrow();
      const failureId = events.findLast(event => event.type === "edit_committed")?.userEntryId;
      expect(failureId).toBeDefined();
      expect(failureId).not.toBe(newId);
      const active = await SessionManager.open(file);
      try {
        const userIds = active.getBranchView().filter(entry => entry.type === "message" && entry.message.role === "user").map(entry => entry.id);
        expect(userIds).toEqual([failureId!]);
      } finally { await active.close(); }
      expect(adapter.getState().sessionId).toBe(before.sessionId);
    } finally {
      await adapter.dispose();
      await server.stop(true);
    }
  }), 20_000);

  it("委派回执保留来源与头像，敏感输入不落盘，跨轮消息独立追记", () => inWorkerProcess("委派回执", async root => {
    const { session } = await openDesktopSession({ cwd: root, agentDir: root,
      onUiRequest: async () => ({ cancelled: true }), onEvent: () => {},
    }, { ephemeral: false });
    const history = new JobHistory(session);
    const manager = session.sessionManager;
    const file = manager.getSessionFile()!;
    try {
      history.begin(true);
      const capture = new DesktopRecording(session, 1, "always-ask-cached", undefined, "t1");
      const origin = { turnId: "t1", agentId: "a", name: "审阅" };
      const start = { ...origin, at: 1, id: "a1", kind: "start", batchId: "b1", avatar: 9, canControl: true } as const;
      const anchor = manager.appendMessage(user("委派"));
      capture.observe({ type: "subagent", subagent: start });
      capture.answered({ method: "confirm", meta: { subagent: origin, toolCallId: "call" } },
        { cancelled: false, receipt: [{ title: "写入", text: "拒绝", operation: "写入文件" }] });
      capture.answered({ method: "input", meta: { subagent: origin, secret: true } },
        { cancelled: false, receipt: [{ title: "密钥", text: "不得记录" }] });
      manager.appendMessage(assistant("已派发"));
      capture.observe({ type: "agent_end" });
      await capture.finish(false, history);
      manager.appendMessage(user("新轮"));
      history.appendSubagent({ ...start, id: "a2", at: 5, kind: "finish", status: "done", text: "上一轮已完成" });
      await history.close();
      const journal = diskJournal(file).filter(entry => entry.type === "custom");
      expect(journal).toMatchObject([
        { customType: DESKTOP_TURN, data: { anchorId: anchor, turnId: "t1", activities: [
          { after: 0, event: { type: "subagent", subagent: { turnId: "t1", avatar: 9 } } },
          { after: 0, subagent: origin, toolCallId: "call", rows: [{ title: "写入", text: "拒绝" }] },
        ] } },
        { customType: "omp-bot.subagent.v1", data: { turnId: "t1", id: "a2", text: "上一轮已完成" } },
      ]);
      expect(JSON.stringify(journal)).not.toMatch(/不得记录|canControl/);
    } finally { await session.dispose(); }
  }), 20_000);

  it("保留插话前已完成的工具与问答；写入前失败恢复旧叶，未知写入不回滚", () => inWorkerProcess("保留插话前", async root => {
    const source = SessionManager.create(root, root);
    const anchor = source.appendMessage(user("开头"));
    source.appendMessage(assistant("已完成部分"));
    source.appendMessage(toolResult("保留"));
    const steer = source.appendMessage(user("原插话"));
    source.appendMessage(assistant("被舍弃部分"));
    source.appendMessage(toolResult("舍弃"));
    const oldMarker = source.appendCustomEntry(DESKTOP_TURN, { anchorId: anchor, started: 5, ended: 90,
      activities: [...tools("保留", 1), ...tools("舍弃", 3)], stopped: true } satisfies RecordedTurn);
    const file = source.getSessionFile()!;
    await source.flush();
    await source.close();
    const { session } = await openDesktopSession({ cwd: root, agentDir: root,
      onUiRequest: async () => ({ cancelled: true }), onEvent: () => {},
    }, { sessionPath: file });
    const manager = session.sessionManager;
    const events: EventBody[] = [];
    try {
      const failed = new SessionEdit(session, steer, event => events.push(event));
      await failed.navigate(() => {}, "新插话");
      manager.appendCustomMessageEntry("准备阶段的隐藏上下文", "准备内容", false);
      await manager.flush();
      expect(resolveSessionLeafId(diskJournal(file))).toBe(oldMarker);
      failed.forward({ type: "agent_start" });
      await failed.finish();
      expect(events).toEqual([]);
      expect(manager.getBranchView().some(entry => entry.id === oldMarker)).toBe(true);
      expect(resolveSessionLeafId(diskJournal(file))).toBe(manager.getLeafId());
      expect(session.messages.some(message => message.role === "user" && textContent(message.content) === "原插话")).toBe(true);

      const unknown = new SessionEdit(session, steer, event => events.push(event));
      await unknown.navigate(() => {}, "新插话");
      const partial = manager.getBranchView().at(-1)!;
      expect(partial).toMatchObject({ type: "custom", data: { anchorId: anchor, partial: true,
        userEntryIds: [anchor], started: 5, ended: 5, activities: tools("保留", 1) } });
      const flush = manager.flush;
      const failure = new Error("写入未确认");
      manager.flush = async () => { throw failure; };
      const newId = manager.appendMessage(user("新插话"));
      unknown.forward({ type: "agent_start" });
      try { await expect(unknown.finish()).rejects.toBeInstanceOf(EditResultUnknown); }
      finally { manager.flush = flush; }
      expect(events).toEqual([]);
      expect(manager.getBranchView().some(entry => entry.id === oldMarker)).toBe(false);
      expect(manager.getLeafId()).toBe(newId);
      await manager.flush();

      await expect(branchSession({ sourcePath: file, anchorId: anchor, answerIndex: 1, title: "不应取旧分支" }, root, root))
        .rejects.toThrow("无法定位所选问答");
      const fork = await branchSession({ sourcePath: file, anchorId: anchor, settlementId: partial.id, answerIndex: 0, title: "截取问答" }, root, root);
      try {
        expect(fork.getBranchView().some(entry => entry.type === "message" && entry.message.role === "toolResult" &&
          entry.message.toolCallId === "保留")).toBe(true);
        expect(fork.getBranchView().some(entry => entry.id === newId || entry.id === steer)).toBe(false);
      } finally { await fork.close(); }
    } finally { await session.dispose(); }
  }), 20_000);
});
