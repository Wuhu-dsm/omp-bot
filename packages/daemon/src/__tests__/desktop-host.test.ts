/** 用真实端口和重启后的账本验证宿主核对，不以界面按钮的可见性替代授权。 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { DesktopHistoryIndex } from "../desktop/history.js";
import { DesktopHost } from "../desktop/host.js";
import { RuntimeStore } from "../store.js";

let root: string;
let host: DesktopHost | undefined;
const sessionId = "one";
const lease = { sessionId, leaseEpoch: 1, workerInstanceId: "first" };
const timestamp = "2026-12-01T01:00:00.000Z";

beforeEach(() => {
  const parent = resolve("attachments");
  mkdirSync(parent, { recursive: true });
  root = realpathSync.native(mkdtempSync(join(parent, "host-")));
});
afterEach(async () => {
  await host?.close();
  host = undefined;
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

function arrange(receipt: boolean, longText?: string) {
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  const cwd = join(root, "project");
  mkdirSync(cwd);
  const file = join(dataDir, "one.jsonl");
  const records: object[] = [{ type: "session", version: 3, id: sessionId, cwd, timestamp }];
  for (let i = 0; i < 103; i++)
    records.push({
      type: "message",
      id: `node${i}`,
      parentId: i ? `node${i - 1}` : null,
      timestamp,
      message: {
        role: "user",
        timestamp: 42,
        content: i === 2 && longText ? longText : `消息 ${i}`,
        providerMetadata: "不应外泄",
      },
    });
  writeFileSync(file, `${records.map((row) => JSON.stringify(row)).join("\n")}\n`);
  const store = new RuntimeStore(join(dataDir, "omp-bot.sqlite"));
  const operationId = "unsettled";
  try {
    store.register({
      sessionId,
      cwd,
      modelId: null,
      sessionFile: file,
      sourceKind: "gui_native",
      inheritedThrough: 0,
      schedulesReconfirmedAt: null,
      importBoundaryEntryId: null,
    });
    store.beginLease(lease, process.pid);
    store.dispatch({
      sessionId,
      leaseEpoch: 1,
      clientRequestId: "r",
      operationId,
      operationKind: { type: "send_prompt", hasSideEffect: true },
      targetSummary: "本地会话",
    });
    store.adjudicate(lease);
    if (receipt)
      store.receipt({
        operationId,
        sessionId,
        leaseEpoch: 1,
        status: "failed",
        reason: "工具拒绝",
      });
    store.endLease(lease);
  } finally {
    store.close();
  }
  host = new DesktopHost(
    { dataDir, agentDir: join(root, "agent"), bun: process.env.OMP_BOT_BUN ?? "" },
    cwd,
  );
  return { runtime: host, operationId };
}

it("不启动写者即可按原始身份读取冷热边界，伪造游标及未授权项目被拒", async () => {
  const { runtime } = arrange(false);
  const first = await runtime.request({ type: "history", sessionId });
  if (!first || !("messages" in first) || !first.next) throw new Error("缺少历史页");
  expect(JSON.stringify(first)).not.toContain("不应外泄");
  expect(first.messages[0]).toEqual({ messageId: "user:42", text: "消息 0", role: "user" });
  const next = await runtime.request({ type: "history", after: first.next, sessionId });
  expect(next).toMatchObject({
    next: null,
    messages: [100, 101, 102].map((n) => ({ messageId: `user:42:${n}`, text: `消息 ${n}` })),
  });
  await expect(runtime.request({ type: "history", after: "other", sessionId })).rejects.toThrow();
  await expect(runtime.request({ type: "create", cwd: root })).rejects.toThrow();
  expect(await runtime.request({ type: "snapshot", sessionId })).toMatchObject({
    worker: { state: "cold" },
    running: false,
  });
});

it("单条长中文、转义符和补充平面字符分段读取，水位内逐字还原", async () => {
  const text = '\\u0001中"𠮷'.repeat(32000);
  const { runtime } = arrange(false, text);
  let cursor: string | null = null;
  let restored = "";
  const ids = new Set<string>();
  do {
    const page = await runtime.request({
      type: "history",
      sessionId,
      ...(cursor ? { after: cursor } : {}),
    });
    if (!page || !("messages" in page)) throw new Error("未返回历史");
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(128 * 1024);
    for (const message of page.messages) {
      ids.add(message.messageId);
      if (message.messageId === "user:42:2") {
        expect(message.text?.isWellFormed()).toBe(true);
        restored += message.text;
      }
    }
    cursor = page.next;
  } while (cursor);
  expect(restored).toBe(text);
  expect(ids.size).toBe(103);
});

it("暂停与队列独立：恢复运行只解除暂停，旧租约退出才清除剩余队列", () => {
  const index = new DesktopHistoryIndex();
  const identity = { sessionId, emittedAt: timestamp };
  const queue = {
    type: "queue_update" as const,
    steering: ["已实时采纳"],
    followUp: ["等待投递"],
    liveSteered: 1,
  };
  const pause = {
    type: "agent_pause" as const,
    messages: [],
    yielded: false,
    awaiting: true,
    wakeSources: { jobs: ["检查"], agents: ["子任务"], queued: true },
  };
  index.observe({ ...identity, eventCursor: 1, payload: { type: "session_event", event: queue } });
  index.observe({ ...identity, eventCursor: 2, payload: { type: "session_event", event: pause } });
  expect(index.live(sessionId)).toEqual({ queue, pause });
  index.observe({
    ...identity,
    eventCursor: 3,
    payload: { type: "session_event", event: { type: "agent_start" } },
  });
  expect(index.live(sessionId)).toEqual({ queue });
  index.observe({
    ...identity,
    eventCursor: 4,
    payload: {
      type: "worker_state",
      snapshot: {
        state: "cold",
        exitConfirmed: true,
        isolationState: "normal",
        lockReleased: true,
        pinReasons: [],
      },
    },
  });
  expect(index.live(sessionId)).toBeUndefined();
});

it.each([false, true])(
  "有真实迟到凭据：%s；仅宿主能选择保留或采纳原始失败终态",
  async (receipt) => {
    const { runtime, operationId } = arrange(receipt);
    const target = { sessionId, operationId };
    await expect(
      runtime.request({ type: "candidate", ...target, sessionId: "forged" }),
    ).rejects.toThrow();
    const original = await runtime.request({ type: "candidate", ...target });
    expect(original).toMatchObject({
      record: { sessionId, operationId, status: "outcome_unknown", autoRetryForbidden: true },
    });
    await runtime.request({ type: "decide", ...target, decision: "keep_unknown" });
    expect(await runtime.request({ type: "candidate", ...target })).toEqual(original);
    const accept = () => runtime.request({ type: "decide", ...target, decision: "accept_receipt" });
    if (receipt) {
      expect(original).toMatchObject({ late: { status: "failed", reason: "工具拒绝" } });
      await accept();
      expect(await runtime.request({ type: "snapshot", sessionId })).toMatchObject({
        pendingOutcomeUnknown: [],
      });
      await expect(accept()).rejects.toThrow();
    } else {
      await expect(accept()).rejects.toThrow();
      expect(await runtime.request({ type: "candidate", ...target })).toEqual(original);
    }
  },
);
