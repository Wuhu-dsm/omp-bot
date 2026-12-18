/** 真受限会话的定时投递回环；从窗口协议、HTTP 请求及原生 JSONL 分别核对结果。 */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { readScheduledPrompts } from "@oh-my-pi/pi-coding-agent/session/scheduled-prompts";
import {
  DESKTOP_TURN, type EventBody, type MessageEndPayload, type ScheduledPromptItem, type UiRequestBody, type UiResponseBody,
} from "@omp-bot/protocol";
import { OmpSdkAdapter } from "./sdk-adapter.ts";

const selection = { provider: "schedule-loopback", modelId: "delivery-test" };
const original = "定时回环原文\n第二行完整保留";
const answer = "回环模型答复";
const modelError = "回环模型拒绝此请求";
const confirmed = { cancelled: false, value: true };
const refused = { cancelled: true };

type ReturnResponder = (request: UiRequestBody) => Promise<UiResponseBody>;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(part => part?.type === "text").map(part => part.text).join("");
}

async function until<T>(description: string, read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const deadline = performance.now() + 4_000;
  do {
    const result = await read();
    if (result !== undefined) return result;
    await Bun.sleep(5);
  } while (performance.now() < deadline);
  throw new Error(`等待超时：${description}`);
}

// 使用真实时钟验证原生持久化的绝对到期点，不伪造 Worker 的超时器或接纳回调。
async function afterDue(item: ScheduledPromptItem): Promise<void> {
  while (Date.now() < item.dueAt) await Bun.sleep(Math.max(1, item.dueAt - Date.now()));
}

function reply(): Response {
  const header = { id: "schedule-completion", object: "chat.completion.chunk", created: 1, model: selection.modelId };
  const chunk = (delta: Record<string, string>, finish_reason: string | null) =>
    `data: ${JSON.stringify({ ...header, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  const usage = { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 };
  return new Response(chunk({ role: "assistant", content: answer }, null) + chunk({}, "stop") +
    `data: ${JSON.stringify({ ...header, choices: [], usage })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } });
}

async function fixture(root: string, capped: boolean) {
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  await Promise.all([mkdir(cwd), mkdir(agentDir, { recursive: true })]);
  const requests: string[][] = [];
  const events: EventBody[] = [];
  const returns: UiRequestBody[] = [];
  const returnAt: number[] = [];
  const release = Promise.withResolvers<void>();
  let firstHeld = false;
  let fail = false;
  let respond: ReturnResponder = async () => confirmed;
  const endpoint = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions") {
      return new Response("非预期测试请求", { status: 404 });
    }
    const body = await request.json() as { messages: { role: string; content: unknown }[] };
    requests.push(body.messages.filter(message => message.role === "user").map(message => textOf(message.content)));
    if (firstHeld && requests.length === 1) await release.promise;
    return fail ? Response.json({ error: { message: modelError } }, { status: 400 }) : reply();
  } });
  const modelsPath = join(agentDir, "models.yml");
  const configureModel = (available: boolean) => Bun.write(modelsPath, JSON.stringify({ providers: available ? {
    [selection.provider]: {
      api: "openai-completions", baseUrl: `${endpoint.url.origin}/v1`, apiKey: "local-fixture-only",
      models: [{ id: selection.modelId, name: selection.modelId, reasoning: false, supportsTools: true,
        contextWindow: 64_000, maxTokens: 2_048, cost: { input: 0, output: 100, cacheRead: 0, cacheWrite: 0 } }],
    },
  } : {} }));
  let adapter: OmpSdkAdapter | undefined;
  try {
    await configureModel(true);
    await Bun.write(join(agentDir, "config.yml"), JSON.stringify({
      retry: { enabled: false }, eval: { py: false }, rules: { enabled: false }, skills: { enabled: false },
      ...(capped && { session: { maxCost: 0.0001 } }),
    }));
    adapter = new OmpSdkAdapter({ cwd, agentDir, requireS2: true, onEvent: event => events.push(event),
      async onUiRequest(request) {
        if (request.method !== "schedule_return") return refused;
        returns.push(request);
        returnAt.push(events.length);
        return respond(request);
      },
    });
    const sdk = adapter;
    const open = (sessionPath?: string) => sdk.initSession({ ...selection, ephemeral: false, localOnly: true, sessionPath });
    return {
      sdk, open, events, returns, returnAt, requests,
      holdFirst() { firstHeld = true; return release.resolve; },
      failModel() { fail = true; },
      async setModelAvailable(available: boolean) { await configureModel(available); sdk.invalidateModels(); },
      onReturn(responder: ReturnResponder) { respond = responder; },
      add: (when = "1h", text = original) => sdk.scheduleAdd({ when, text }).then(result => result.item),
      fire: (item: ScheduledPromptItem) => sdk.scheduleRunNow({ id: item.id }),
      ends: () => events.filter(event => event.type === "agent_end"),
      fired: () => events.filter(event => event.type === "schedule_fired"),
      lists: () => events.filter(event => event.type === "schedule_state").map(event => event.schedule?.items),
      users: () => events.filter(event => event.type === "message_end" && event.role === "user")
        .map(event => event.payload as MessageEndPayload),
      async idle() {
        // 仅在用例无需再运行后探测可休眠，避免将原生刚停流误当成适配器已释放。
        await until("定时轮释放执行占位", async () => (await sdk.trySleepIfIdle()).outcome === "sleeping" ? true : undefined);
      },
      async journal(file: string) {
        const entries = (await Bun.file(file).text()).trim().split("\n").map(line => JSON.parse(line) as SessionEntry);
        return {
          schedules: readScheduledPrompts(entries).prompts,
          users: entries.flatMap(entry => entry.type === "message" && entry.message.role === "user"
            ? [{ id: entry.id, text: textOf(entry.message.content) }] : []),
          assistants: entries.flatMap(entry => entry.type === "message" && entry.message.role === "assistant" ? [entry.message] : []),
          settlements: entries.filter(entry => entry.type === "custom" && entry.customType === DESKTOP_TURN),
        };
      },
      async close() { release.resolve(); try { await sdk.dispose(); } finally { await endpoint.stop(true); } },
    };
  } catch (error) {
    try { await adapter?.dispose(); } finally { await endpoint.stop(true); }
    throw error;
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** 每个用例一个真实 Worker 进程，退出后释放 Windows 原生库持有的配置文件。 */
function scenario(id: number, label: string, run: (fx: Fixture) => Promise<void>, capped = false): void {
  const prefix = `定时回环 ${id}：`;
  test(`${prefix}${label}`, async () => {
    const isolated = process.env.OMP_SCHEDULE_TEST_ROOT;
    if (isolated) {
      const fx = await fixture(isolated, capped);
      try { await run(fx); }
      finally { await fx.close(); }
      return;
    }
    const root = await mkdtemp(join(tmpdir(), "omp-scheduled-delivery-"));
    try {
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", import.meta.path, "--test-name-pattern", prefix], {
        cwd: root, stdout: "pipe", stderr: "pipe", timeout: 14_000, windowsHide: true,
        env: {
          PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
          HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
          XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, XDG_DATA_HOME: root, XDG_STATE_HOME: root,
          TEMP: root, TMP: root, TMPDIR: root, PI_CODING_AGENT_DIR: join(root, "agent"),
          OMP_SCHEDULE_TEST_ROOT: root, PI_NO_TITLE: "1", PI_AUTH_NO_BORROW: "1",
        },
      });
      const [code, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      if (code !== 0) throw new Error(stderr + stdout);
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 17_000);
}

const starts = (fx: Fixture) => fx.events.filter(event => event.type === "agent_start");
const assertAcknowledged = (fx: Fixture, item: ScheduledPromptItem) => {
  expect(fx.returns).toEqual([expect.objectContaining({ method: "schedule_return", scheduleReturn: item,
    message: expect.stringMatching(/\p{Script=Han}/u) })]);
};

async function assertDelivered(fx: Fixture, file: string, item: ScheduledPromptItem, failed = false) {
  await until("唯一的定时轮结算", () => fx.ends()[0]);
  await fx.idle();
  expect(fx.fired()).toEqual([expect.objectContaining({ scheduleFired: expect.objectContaining({ item }) })]);
  expect(fx.fired()[0]?.scheduleFired?.queued).not.toBe(true);
  const firstVisible = fx.events.findIndex(event => event.type === "agent_start" || event.type === "message_start");
  expect(firstVisible).toBeGreaterThan(fx.events.indexOf(fx.fired()[0]!));
  expect(starts(fx)).toHaveLength(1);
  expect(fx.users().map(user => user.text)).toEqual([item.text]);
  expect(fx.requests).toEqual([expect.arrayContaining([expect.stringContaining(item.text)])]);
  expect(fx.returns).toEqual([]);
  expect(fx.sdk.scheduleList().items).toEqual([]);
  expect(fx.lists()).toEqual([[item], []]);
  const { users, assistants, settlements, schedules } = await fx.journal(file);
  expect(users.map(user => user.text)).toEqual([item.text]);
  expect(schedules).toEqual([]);
  expect(settlements).toHaveLength(1);
  expect(fx.ends()).toEqual([expect.objectContaining({ settlement: expect.objectContaining({
    userEntryIds: [users[0]?.id], settlementId: settlements[0]?.id,
  }) })]);
  if (failed) {
    expect(assistants).toEqual([expect.objectContaining({ stopReason: "error" })]);
    const last = fx.events.findLast(event => event.type === "message_end" && event.role === "assistant");
    const payload = last?.payload as MessageEndPayload | undefined;
    expect(payload?.error).toMatch(/模型请求失败/u);
  } else {
    expect(assistants.map(message => textOf(message.content))).toEqual([answer]);
  }
}

scenario(1, "全局暂停期间不发送，恢复时立即双击和逾期竞争只接纳一次", async fx => {
  const state = await fx.open();
  fx.sdk.pauseSet({ paused: true });
  const item = await fx.add("1s");
  await afterDue(item);
  expect(fx.sdk.scheduleList().items).toEqual([item]);
  expect(fx.requests).toEqual([]);
  expect(fx.fired()).toEqual([]);
  fx.sdk.pauseSet({ paused: false });
  const results = await Promise.all([fx.fire(item), fx.fire(item)]);
  expect(results.filter(result => result.fired).length).toBeLessThanOrEqual(1);
  await assertDelivered(fx, state.sessionFile!, item);
});

scenario(2, "模型在接纳前不可用，窗口确认收回完整原文之前保留定时项", async fx => {
  const state = await fx.open();
  const item = await fx.add();
  const receipt = Promise.withResolvers<UiResponseBody>();
  fx.onReturn(() => receipt.promise);
  await fx.setModelAvailable(false);
  const sent = fx.fire(item);
  try {
    await until("接纳前退回", () => fx.returns[0]);
    assertAcknowledged(fx, item);
    expect(fx.sdk.scheduleList().items).toEqual([item]);
    expect(fx.lists()).toEqual([[item]]);
  } finally { receipt.resolve(confirmed); }
  expect((await sent).fired).toBe(false);
  await until("确认后移除原项", () => fx.lists().find(items => items?.length === 0));
  await fx.idle();
  expect(fx.requests).toEqual([]);
  expect(fx.fired()).toEqual([]);
  expect(fx.ends()).toEqual([]);
  expect(fx.users()).toEqual([]);
  assertAcknowledged(fx, item);
  await fx.sdk.dispose();
  expect(await fx.journal(state.sessionFile!)).toMatchObject({ users: [], settlements: [], schedules: [] });
});

scenario(3, "真实费用预检在接纳后拒绝，返还原文且只发一次错误结算", async fx => {
  const state = await fx.open();
  const seed = "先完成一轮并由模型回报实际词元费用";
  expect(await fx.sdk.prompt({ message: seed, startedAt: Date.now() })).toBe(true);
  const item = await fx.add();
  const receipt = Promise.withResolvers<UiResponseBody>();
  fx.onReturn(() => receipt.promise);
  const sent = fx.fire(item);
  try {
    await until("原生预检退回", () => fx.returns[0]);
    assertAcknowledged(fx, item);
    expect(fx.fired()).toEqual([expect.objectContaining({ scheduleFired: expect.objectContaining({ item }) })]);
    expect(fx.events.indexOf(fx.fired()[0]!)).toBeLessThan(fx.returnAt[0]!);
    expect(fx.sdk.scheduleList().items).toEqual([item]);
    expect(fx.requests).toEqual([expect.arrayContaining([expect.stringContaining(seed)])]);
  } finally { receipt.resolve(confirmed); }
  expect((await sent).fired).toBe(true);
  await until("预检拒绝的轮次终态", () => fx.ends()[1]);
  await fx.idle();
  expect(fx.ends()).toHaveLength(2);
  expect(fx.ends()[1]).toMatchObject({ isError: true, message: expect.stringMatching(/\p{Script=Han}/u) });
  expect(fx.events.indexOf(fx.fired()[0]!)).toBeLessThan(fx.events.indexOf(fx.ends()[1]!));
  expect(fx.users().map(user => user.text)).toEqual([seed]);
  expect(fx.lists()).toEqual([[item], []]);
  assertAcknowledged(fx, item);
  await fx.sdk.dispose();
  const journal = await fx.journal(state.sessionFile!);
  expect(journal.users.map(user => user.text)).toEqual([seed]);
  expect(journal.settlements).toHaveLength(1);
  expect(journal.schedules).toEqual([]);
}, true);

scenario(4, "模型已收到相同正文但 HTTP 请求失败，不把已送达输入放回待发", async fx => {
  const state = await fx.open();
  fx.failModel();
  const item = await fx.add();
  expect((await fx.fire(item)).fired).toBe(true);
  await assertDelivered(fx, state.sessionFile!, item, true);
});

scenario(5, "流式期间到期只接纳 followUp，真实用户消息用定时编号归属原轮", async fx => {
  const state = await fx.open();
  const release = fx.holdFirst();
  const main = "正在运行的主会话输入";
  const running = fx.sdk.prompt({ message: main, startedAt: Date.now() });
  let item: ScheduledPromptItem;
  try {
    await until("主轮 HTTP 已开始", () => fx.requests[0]);
    item = await fx.add("1s");
    const fired = await until("流式时到期入队", () => fx.fired()[0]);
    expect(fired.scheduleFired).toMatchObject({ item, queued: true });
    expect(fx.events.indexOf(fired)).toBeGreaterThan(fx.events.indexOf(starts(fx)[0]!));
    expect(fx.requests).toEqual([expect.arrayContaining([expect.stringContaining(main)])]);
    expect(fx.requests[0]?.some(text => text.includes(item.text))).toBe(false);
    expect(fx.users().map(user => user.text)).toEqual([main]);
    expect(fx.ends()).toEqual([]);
    expect(fx.sdk.scheduleList().items).toEqual([]);
  } finally { release(); }
  expect(await running).toBe(true);
  await fx.idle();
  expect(fx.users()).toEqual([expect.objectContaining({ text: main }),
    expect.objectContaining({ text: item.text, scheduleId: item.id })]);
  expect(fx.requests).toHaveLength(2);
  expect(fx.requests[1]?.filter(text => text.includes(item.text))).toHaveLength(1);
  expect(starts(fx)).toHaveLength(1);
  expect(fx.fired()).toHaveLength(1);
  expect(fx.returns).toEqual([]);
  expect(fx.lists()).toEqual([[item], []]);
  const journal = await fx.journal(state.sessionFile!);
  expect(journal.users.map(user => user.text)).toEqual([main, item.text]);
  expect(journal.settlements).toHaveLength(1);
  expect(journal.schedules).toEqual([]);
  expect(fx.ends()).toEqual([expect.objectContaining({ settlement: expect.objectContaining({
    userEntryIds: journal.users.map(user => user.id), settlementId: journal.settlements[0]?.id,
  }) })]);
});

scenario(6, "接纳前取消击中在途项，不得派发或误删同文新项", async fx => {
  const state = await fx.open();
  const old = await fx.add();
  const sent = fx.fire(old);
  expect(fx.sdk.scheduleCancel({ id: old.id })).toEqual({ cancelled: 1, snapshot: { items: [] } });
  const next = await fx.add();
  expect(next.id).not.toBe(old.id);
  expect((await sent).fired).toBe(false);
  expect(fx.sdk.scheduleList().items).toEqual([next]);
  expect(fx.returns).toEqual([]);

  const receipt = Promise.withResolvers<UiResponseBody>();
  fx.onReturn(() => receipt.promise);
  await fx.setModelAvailable(false);
  const rejected = fx.fire(next);
  let successor: ScheduledPromptItem;
  try {
    await until("取消时正在等待退回回执", () => fx.returns[0]);
    expect(fx.sdk.scheduleCancel({ id: next.id }).cancelled).toBe(1);
    successor = await fx.add();
  } finally { receipt.resolve(confirmed); }
  expect((await rejected).fired).toBe(false);
  await fx.idle();
  expect(fx.fired()).toEqual([]);
  expect(fx.requests).toEqual([]);
  expect(fx.ends()).toEqual([]);
  assertAcknowledged(fx, next);
  expect(fx.sdk.scheduleList().items).toEqual([successor]);
  await fx.sdk.dispose();
  expect(await fx.journal(state.sessionFile!)).toMatchObject({ users: [], settlements: [], schedules: [successor] });
});

scenario(7, "销毁后重开补发已逾期项，消耗原生快照后再次重开不重播", async fx => {
  const state = await fx.open();
  fx.sdk.pauseSet({ paused: true });
  const item = await fx.add("1s");
  await fx.sdk.dispose();
  expect(await fx.journal(state.sessionFile!)).toMatchObject({ users: [], settlements: [], schedules: [item] });
  await afterDue(item);
  expect(fx.requests).toEqual([]);
  expect(fx.fired()).toEqual([]);
  const reopened = await fx.open(state.sessionFile!);
  expect(reopened.sessionId).toBe(state.sessionId);
  expect(reopened.sessionInstanceId).not.toBe(state.sessionInstanceId);
  await assertDelivered(fx, state.sessionFile!, item);
  await fx.sdk.dispose();
  const clean = await fx.open(state.sessionFile!);
  expect(clean.schedule?.items).toEqual([]);
  await fx.idle();
  expect(fx.fired()).toHaveLength(1);
  expect(fx.requests).toHaveLength(1);
  expect(fx.ends()).toHaveLength(1);
});

scenario(8, "窗口回执不是布尔真值时保留原项，恢复模型、到期和再结算都不盲重试", async fx => {
  const state = await fx.open();
  const item = await fx.add("2s");
  fx.onReturn(async () => ({ cancelled: false, value: "true" }));
  await fx.setModelAvailable(false);
  expect((await fx.fire(item)).fired).toBe(false);
  await until("原文退回请求", () => fx.returns[0]);
  assertAcknowledged(fx, item);
  expect(fx.sdk.scheduleList().items).toEqual([item]);
  fx.sdk.pauseSet({ paused: true });
  await afterDue(item);
  await fx.setModelAvailable(true);
  fx.sdk.pauseSet({ paused: false });
  const manual = "窗口另行提交的新消息";
  expect(await fx.sdk.prompt({ message: manual, startedAt: Date.now() })).toBe(true);
  expect(await fx.sdk.trySleepIfIdle()).toMatchObject({ outcome: "busy", reasons: ["pending_delivery"] });
  expect(fx.sdk.scheduleList().items).toEqual([item]);
  expect(fx.fired()).toEqual([]);
  expect(fx.requests).toEqual([expect.arrayContaining([expect.stringContaining(manual)])]);
  expect(fx.ends()).toHaveLength(1);
  expect(fx.lists()).toEqual([[item]]);
  assertAcknowledged(fx, item);
  const journal = await fx.journal(state.sessionFile!);
  expect(journal.users.map(user => user.text)).toEqual([manual]);
  expect(journal.schedules).toEqual([item]);
  expect(journal.settlements).toHaveLength(1);
});

scenario(9, "退回未确认的首项不重发，也不阻塞恢复后同批逾期的后项", async fx => {
  const state = await fx.open();
  const first = await fx.add("1s");
  const next = await fx.add("1s", "后项独立发送");
  fx.onReturn(async () => refused);
  await fx.setModelAvailable(false);
  expect((await fx.fire(first)).fired).toBe(false);
  await until("原窗口拒收", () => fx.returns[0]);
  fx.sdk.pauseSet({ paused: true });
  await fx.setModelAvailable(true);
  await afterDue(next);
  fx.sdk.pauseSet({ paused: false });
  await until("后项结算", () => fx.ends()[0]);
  expect(fx.fired().map(event => event.scheduleFired?.item)).toEqual([next]);
  expect(fx.requests).toEqual([expect.arrayContaining([expect.stringContaining(next.text)])]);
  expect(fx.sdk.scheduleList().items).toEqual([first]);
  assertAcknowledged(fx, first);
  const journal = await fx.journal(state.sessionFile!);
  expect(journal.users.map(user => user.text)).toEqual([next.text]);
  expect(journal.schedules).toEqual([first]);
  expect(journal.settlements).toHaveLength(1);
});
