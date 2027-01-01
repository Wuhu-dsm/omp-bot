import { completeType } from "@omp-bot/omp-adapter/history";
import { measure, type Usage } from "../../omp-adapter/src/usage.ts";
import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, heldReply, loopbackModelRole, seedLoopbackModels, stopPrivateService, streamReply, withPrivateProfile, type FixtureOptions } from "./host.ts";
import { until } from "./fixture.ts";
import { queuedChoice } from "./queued-choice.ts";
import { compileShell, windowCase } from "./shell.ts";
import { contextReply, revisedResponse } from "./project-reply.ts";
import { callTools, command, lastResults, nonce, rows, startProject, type WirePost } from "./tool-scenario.ts";
import { profile, type Options, type Profile } from "../profile.ts";

beforeAll(compileShell, 360000);

type RequestBody = WirePost & {
  thinking?: unknown; output_config?: { effort: string }; reasoning?: { effort: string }; system?: unknown;
};
type Fixture = { options: FixtureOptions; p: Profile; posts: RequestBody[]; paths: string[] };
type Provider = (post: RequestBody, index: number, p: Profile) => Response | Promise<Response>;

async function projectWindow(answer: Provider, exercise: (fixture: Fixture) => Promise<void>,
  prepare?: (p: Profile) => void) {
  await withPrivateProfile(async base => {
    const posts: RequestBody[] = [], paths: string[] = [];
    const p = base.p;
    prepare?.(p);
    seedLoopbackModels(p);
    const configFile = join(p.agent, "config.yml");
    const config = existsSync(configFile) ? readFileSync(configFile, "utf8") : "";
    if (!/^modelRoles:/m.test(config)) writeFileSync(configFile, loopbackModelRole + config, { mode: 0o600 });
    const service = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 45, async fetch(req) {
      if (req.method !== "POST" || posts.length >= 16) return new Response("", { status: 403 });
      const body = await req.json() as RequestBody;
      posts.push(body);
      paths.push(new URL(req.url).pathname);
      return answer(body, posts.length - 1, p);
    } });
    const options: FixtureOptions = { ...base, port: service.port!, approvalMs: 15000, idleMs: 60000 };
    try {
      await startProject(options);
      await exercise({ options, p, posts, paths });
    } catch (error) {
      const log = join(p.bot, "runner.log");
      console.error("observed turns", posts.map((post, i) => [paths[i], post.model, post.output_config?.effort, post.reasoning?.effort]));
      if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-1400));
      throw error;
    } finally {
      if (existsSync(p.api)) await stopPrivateService(options);
      service.stop(true);
    }
  });
}

async function restart(options: Options) {
  await stopPrivateService(options);
  await startProject(options);
}

test("apply the selected model once and restore the session choice on reopen", async () => {
  await projectWindow((_, index, p) => {
    if (index === 0) return heldReply("首段", "结束", async () => {
      await until(() => existsSync(join(p.root, "steered")), 12000, "steer accepted");
    });
    return streamReply(["", "已处理补充", "恢复默认", "已保存", "继续成功", "已恢复项目模型"][index] ?? "unexpected");
  }, async ({ options, p, posts, paths }) => {
    const selected = await windowCase<string[]>("journey-project-choice", p.root);
    expect(selected[1]).toContain("Kimi K3.1 Pro");
    expect(selected[1]).toContain("最高");
    expect(posts.length).toBe(4);
    await restart(options);
    expect(await windowCase("journey-project-reopen", p.root)).toEqual(selected);
    expect(paths).toEqual(Array(6).fill("/v1/messages"));
    const expectations: [string, string, string][] = [
      ["k3.1-pro", "low", "仅首轮"], ["k3.1-pro", "low", "本轮补充"],
      ["k3.2-flash", "high", "回到默认"], ["k3.1-pro", "max", "以后用此模型"], ["k3.1-pro", "max", "继续之前的问题"],
      ["k3.2-flash", "high", "恢复默认后继续"],
    ];
    for (const [index, post] of posts.entries()) {
      const [model, effort, question] = expectations[index]!;
      expect(post.model).toBe(model);
      expect(post.thinking).toEqual({ type: "adaptive" });
      expect(post.output_config?.effort).toBe(effort);
      const last = JSON.stringify(post.messages.at(-1));
      expect(last).toContain(question!);
      expect(last).not.toContain("^k3.1-pro");
    }
    const observer = await attach(options, undefined, ["desktop", "models"]);
    try {
      const conversation = selected[0]!;
      const runs = await observer.rpc<{ seq: number; model: string; effort: string; state: string }[]>("runs.list", { conversation });
      expect(runs.sort((a, b) => a.seq - b.seq).map(r => [r.model, r.effort, r.state]))
        .toEqual(expectations.map(([id, level]) => [id, level, "completed"]));
      const current = await observer.rpc<{ model: string; effort: string; source: string }>("models.list", { conversation });
      expect([current.model, current.effort]).toEqual(["k3.2-flash", "high"]);
      expect(current.source).toBeDefined();
      expect(current.source).not.toBe("session");
    } finally { observer.close(); }
  });
  await queuedChoice(false);
  await queuedChoice(true);
}, 80000);

type NativeContext = {
  conversation: string; model: string; tokens: number[]; free: number; reserve: number;
  capacity: number; threshold: number; total: number; used: number; cost: string;
};

function installSkill(p: Profile, purpose: string, body: string) {
  const dir = join(p.workspace, ".omp/skills/native-demo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: native-demo\ndescription: ${purpose}\n---\n${body}\n`);
}

// Replay receipt totals with opaque keys. The SDK allocates by object identity in display order.
function contextProjection(usage: Usage, detail: NonNullable<Usage["context"]>) {
  const { model, input, output, cacheRead, cacheWrite, total, cost } = usage;
  const groups = usage.categories.map(tokens => ({ id: nonce(), tokens }));
  const rows = detail.tokens.map(() => ({ id: nonce() }));
  const allocated = new Map(rows.map((row, index) => [row, detail.tokens[index]!]));
  const read = () => measure({
    model: { id: model },
    getSessionStatsWithoutAiu: () => ({ tokens: { input, output, cacheRead, cacheWrite, total }, cost }),
  }, {
    computeSessionContextBreakdown: () => ({ categories: groups, contextWindow: usage.capacity,
      usedTokens: usage.used, freeTokens: detail.free, autoCompactBufferTokens: detail.reserve }),
    buildSessionContextView: () => ({ categories: rows }),
    allocateUsage: () => allocated,
  });
  const complete = read();
  expect(complete?.categories).toEqual(usage.categories);
  expect(complete?.context).toEqual(detail);
  allocated.delete(rows[0]!);
  const partial = read();
  expect(partial?.categories).toEqual(usage.categories);
  expect(partial?.context).toBeUndefined();
  groups.pop();
  expect(read()).toBeUndefined();
}

test("match native context categories to project requests and cold SDK usage", async () => {
  const instructions = nonce(), purpose = nonce(), secret = nonce();
  const stages = ["blank", "tools", "policy", "skills", "missing"];
  await projectWindow((_, index) => contextReply(stages[index]!), async ({ p, posts, options }) => {
    const visible: NativeContext[] = [];
    for (const [index, stage] of stages.entries()) {
      if (index === 1) writeFileSync(join(p.agent, "config.yml"), loopbackModelRole + "tools:\n  commands: false\n");
      if (index === 2) writeFileSync(join(p.workspace, "AGENTS.md"), ("项目约定 " + instructions + "\n").repeat(15));
      if (index === 3) installSkill(p, "核对合成项目 " + purpose, "未调用时不读取 " + secret);
      if (index > 0) await restart(options);
      if (stage === "missing") {
        const cold = await windowCase<NativeContext>("journey-project-context-reopened", p.root);
        expect(cold).toEqual(visible.at(-1)!);
        expect(posts.length).toBe(index);
      }
      const current = await windowCase<NativeContext>("journey-project-context-" + stage, p.root);
      visible.push(current);
      expect(posts).toHaveLength(index + 1);
      const post = posts[index]!;
      expect(post.model).toBe(current.model);
      expect(post.tools.map(t => t.name)).toContain("read");
      expect(JSON.stringify(post).includes(instructions)).toBe(index >= 2);
      expect(JSON.stringify(post).includes(purpose)).toBe(index >= 3);
      expect(JSON.stringify(post)).not.toContain(secret);
      expect(JSON.stringify(post.messages.at(-1))).toContain("项目上下文 " + stage);
      const marker = rows(p, current.conversation).filter(r => r.customType === completeType).at(-1);
      const usage = (marker?.data as { usage?: Usage } | undefined)?.usage;
      if (!usage?.context || usage.threshold === undefined) throw Error("missing SDK receipt or threshold");
      expect(usage.categories[1]).toBeGreaterThan(0);
      expect(usage.categories[3]! > 0).toBe(index >= 2);
      expect(usage.categories[4]! > 0).toBe(index >= 3);
      if (stage === "skills") contextProjection(usage, usage.context);
      expect(current.tokens).toEqual(usage.context.tokens);
      expect([current.free, current.reserve, current.capacity, current.threshold, current.used, current.total])
        .toEqual([usage.context.free, usage.context.reserve, usage.capacity, usage.threshold, usage.used, usage.total]);
      expect(current.model).toBe(usage.model);
      expect(current.tokens[0]).toBeGreaterThan(0);
      expect(current.tokens[3]).toBeGreaterThan(0);
      expect(current.tokens[1]! > 0).toBe(index >= 2);
      expect(current.tokens[2]! > 0).toBe(index >= 3);
      expect(current.tokens[5]).toBeGreaterThan(0);
      expect(current.tokens[6]).toBeGreaterThan(0);
      expect(current.tokens[4]).toBe(0);
      expect(current.used + current.free).toBe(current.threshold);
      expect(current.threshold + current.reserve).toBe(current.capacity);
      if (stage === "missing") {
        expect(current.conversation).not.toBe(visible[0]!.conversation);
        expect(current.cost).toBe("—");
        expect(current.total).toBe(0);
      } else {
        expect(current.conversation).toBe(visible[0]!.conversation);
        expect(current.used).toBe(32768);
        expect(current.total).toBe(32778 * (index + 1));
      }
    }
  });
}, 120000);

async function mixedReply() {
  const marker = nonce(), trace = "PRIVATE_TRACE_" + nonce(), signature = "PRIVATE_SIGNATURE_" + nonce();
  const read = command("read", { i: "Read context", path: "target.txt" });
  let closed = false;
  await projectWindow(async (_, index, p) => {
    const wait = async (key: string) => {
      await until(() => closed || existsSync(join(p.root, key)), 15000, key);
    };
    if (index === 0) return revisedResponse(trace, signature, wait, { call: read });
    if (index > 1) return new Response(null, { status: 403 });
    writeFileSync(join(p.root, "tool-seen"), "");
    await wait("mixed-ready");
    return revisedResponse(trace, signature, wait, { draft: "准备读取" });
  }, async ({ posts, options, paths, p }) => {
    const peer = await attach(options, undefined, ["desktop", "tools", "richReply"]);
    try {
      const [conversation, call, output] = await windowCase<[string, string, string]>("journey-project-mixed", p.root);
      expect(output).toContain(marker);
      expect(paths).toEqual(["/v1/responses", "/v1/responses"]);
      expect(JSON.stringify(posts[0])).not.toContain(marker);
      const next = posts[1] as RequestBody & { input: { type: string; call_id?: string; output?: unknown }[] };
      const results = next.input.filter(item => item.type === "function_call_output");
      expect(results.map(item => item.call_id)).toEqual([read.id]);
      expect(JSON.stringify(results[0]!.output)).toContain(marker);
      const events = peer.frames.filter(frame => frame.method === "message.delta").map(frame => frame.params!);
      expect(events.map(d => [d.seq, d.kind, d.text])).toEqual([
        [1, "summary", "先确认资料"], [2, undefined, "准备读取"], [3, "summary", "\n已核对两个步骤"],
        [4, undefined, "准备读取"], [5, "replace", "最终答案🐾"],
      ]);
      expect(events.at(-1)!.replaceBytes).toBe(Buffer.byteLength("准备读取"));
      const journal = rows(p, conversation);
      expect(journal.filter(row => row.message?.toolCallId === call)).toHaveLength(1);
      expect(journal.filter(row => row.message?.role === "assistant")).toHaveLength(2);
      const history = await peer.rpc("sessions.history", { conversation });
      const visible = JSON.stringify([peer.frames, history]);
      expect(visible).not.toContain(trace);
      expect(visible).not.toContain(signature);
    } finally { closed = true; peer.close(); }
  }, p => writeFileSync(join(p.workspace, "target.txt"), marker));
}

test("expose only public reasoning and the revised answer through restart", async () => {
  await mixedReply();
  const trace = "PRIVATE_TRACE_" + nonce(), signature = "PRIVATE_SIGNATURE_" + nonce();
  await projectWindow((_, index, p) => {
    if (index > 0) return new Response("", { status: 400 });
    return revisedResponse(trace, signature, async step => {
      await until(() => existsSync(join(p.root, step)), 12000, "native window observed " + step);
    });
  }, async ({ p, posts, options, paths }) => {
    const peer = await attach(options, undefined, ["desktop", "richReply"]);
    const legacy = await attach(options);
    let first: string[];
    try {
      first = await windowCase<string[]>("journey-project-reply", p.root);
      const deltas = peer.frames.filter(f => f.method === "message.delta").map(f => f.params!);
      expect(deltas.map(d => [d.seq, d.kind, d.text])).toEqual([
        [1, "summary", "已核对两个步骤"], [2, undefined, "修订前的草稿🐈 "], [3, "replace", "最终答案🐾"],
      ]);
      expect(deltas[2]!.replaceBytes).toBe(Buffer.byteLength("修订前的草稿🐈 "));
      expect(legacy.frames.filter(f => f.method === "message.delta").map(f => f.params?.text))
        .toEqual(["", "修订前的草稿🐈 ", ""]);
      const conversation = first[0]!;
      const history = await peer.rpc("sessions.history", { conversation });
      const snapshot = await peer.rpc("sessions.snapshot", { conversation });
      const publicData = JSON.stringify([peer.frames, legacy.frames, history, snapshot, first]);
      expect(publicData).not.toContain(trace);
      expect(publicData).not.toContain(signature);
      expect(publicData).not.toContain("PRIVATE");
      expect(JSON.stringify([history, snapshot])).not.toContain("修订前");
      expect(JSON.stringify(rows(p, conversation))).toContain(trace);
      expect(first[1]).toBe("只看结论\n\n已核对两个步骤\n\n最终答案🐾");
      expect(first[2]).toBe("只看结论\n\n最终答案🐾");
    } finally { peer.close(); legacy.close(); }
    await restart(options);
    expect(await windowCase("journey-project-history", p.root)).toEqual(first);
    expect(paths).toEqual(["/v1/responses"]);
    expect(posts[0]!.model).toBe("gpt-5.4-mini");
    expect(posts[0]!.reasoning).toMatchObject({ effort: "medium", summary: "auto" });
  });
}, 75000);

type TaskReport = { conversation: string; task: string; calls: string[]; progress: string[]; model: string; tokens: number[] };

test("follow a project skill approval refusal and continuation from the ordinary window", async () => {
  const path = "note-" + nonce() + ".txt", approved = nonce(), refused = nonce();
  const first = command("write", { path, content: approved, i: "写入已选项目" });
  const second = command("write", { path, content: refused, i: "尝试第二次写入" });
  const repository = "repo-" + nonce(), description = nonce(), body = nonce();
  const answer = "已按授权修改并停止第二次写入";
  let active: Profile | undefined;
  await projectWindow(async (_, index) => {
    if (index === 0) return callTools(first, second);
    if (index === 1) {
      await until(() => !!active && existsSync(join(active.root, "progress-seen")), 12000, "cards reflected writes");
      return contextReply("task", answer);
    }
    return contextReply("continued", "第一次写入的版本");
  }, async ({ p, options, posts, paths }) => {
    const workspace = join(p.workspace, repository);
    mkdirSync(workspace);
    const selection = JSON.stringify({ workspace: new URL("file://" + workspace).href, file: path });
    writeFileSync(join(p.root, "selection.json"), selection);
    const [root, chosen] = await windowCase<[string, string]>("journey-project-task-picker", p.root);
    expect(posts).toHaveLength(0);
    expect(chosen).toBe(workspace);
    expect(root.startsWith(p.root + "/")).toBeTrue();
    active = profile(root, chosen);
    const target = { ...options, p: active };
    const destination = join(chosen, path);
    installSkill(active, "按要求更新说明 " + description, "按用户提供的文件名执行写入，等待审批。" + body);
    writeFileSync(join(root, "selection.json"), selection);
    seedLoopbackModels(active);
    writeFileSync(join(active.agent, "config.yml"), loopbackModelRole + "tools:\n  approval:\n    write: prompt\n",
      { mode: 0o600 });
    await startProject(target);
    try {
      const task = await windowCase<TaskReport>("journey-project-task-first", root);
      expect(task.calls).toEqual([first.id, second.id]);
      expect(task.progress[0]).toContain("完成");
      expect(task.progress[1]).toMatch(/阻止|失败/);
      expect(task.model).toBe("k3.1-pro");
      expect(posts).toHaveLength(2);
      for (const post of posts) {
        expect([post.model, post.output_config?.effort]).toEqual(["k3.1-pro", "low"]);
        expect(JSON.stringify(post.system)).toContain(description);
        expect(JSON.stringify(post.messages)).toContain(body);
        expect(JSON.stringify(post.messages)).toContain("修改 " + path);
      }
      expect(lastResults(posts[1]!).map(r => [r.tool_use_id, !!r.is_error])).toEqual([[first.id, false], [second.id, true]]);
      expect(readFileSync(destination, "utf8").trimEnd()).toBe(approved);
      expect(existsSync(join(p.workspace, path))).toBeFalse();
      await restart(target);
      const resumed = await windowCase<TaskReport>("journey-project-task-reopen", root);
      expect(resumed.conversation).toBe(task.conversation);
      expect(resumed.task).not.toBe(task.task);
      expect(resumed.model).toBe("k3.2-flash");
      expect(paths).toEqual(Array(3).fill("/v1/messages"));
      const next = posts[2]!;
      expect([next.model, next.output_config?.effort]).toEqual(["k3.2-flash", "high"]);
      expect(JSON.stringify(next.messages)).toContain(answer);
      expect(JSON.stringify(next.messages.at(-1))).toContain("保留哪个版本");
      expect(next.messages.flatMap(m => m.content.filter(r => r.type === "tool_result").map(r => r.tool_use_id)))
        .toEqual([first.id, second.id]);
      const history = rows(active, task.conversation);
      const receipts = history.filter(r => r.customType === completeType);
      expect(receipts.map(r => r.data?.id)).toEqual([task.task, resumed.task]);
      expect(history.filter(r => r.message?.role === "toolResult").map(r => [r.message!.toolCallId, !!r.message!.isError]))
        .toEqual([[first.id, false], [second.id, true]]);
      for (const [i, report] of [task, resumed].entries()) {
        const data = receipts[i]?.data as { usage: { context: { tokens: number[] } } } | undefined;
        expect(report.tokens).toEqual(data!.usage.context.tokens);
        for (const index of [2, 3, 6, 8, 9]) expect(report.tokens[index]).toBeGreaterThan(0);
      }
      expect(readFileSync(destination, "utf8").trimEnd()).toBe(approved);
    } catch (error) {
      const log = join(active.bot, "runner.log");
      if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-1150));
      throw error;
    } finally {
      if (existsSync(active.api)) await stopPrivateService(target);
    }
  });
}, 80000);
