import { photo, upload } from "./photo.ts";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createServer } from "node:net";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { acquire, childEnv, credential } from "../profile.ts";
import { alive, until } from "./fixture.ts";
import { attach, errorReply, instance, launch, preloadSdk, redirectSdk, start, streamReply, withModel, withPrivateProfile } from "./host.ts";
import { sample } from "./loopback.ts";

test("M5.1 bind a personal launch to one permitted registry identity", () =>
  withPrivateProfile(async base => {
    const marker = crypto.randomUUID(), key = join(base.p.root, "kimi.key");
    const observations: { model: string; source: string | null }[] = [];
    const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      const body = await req.json() as { model: string };
      observations.push({ model: body.model, source: req.headers.get("source") });
      return streamReply(marker);
    } });
    try {
      const opts = { ...base, port: 0, sdkRoot: redirectSdk(base, local.url, false) };
      const token = crypto.randomUUID();
      writeFileSync(key, token, { mode: 0o600 });
      for (const denied of ["openai/gpt-4", "kimi-code/unlisted", "k3.1-pro", "Kimi K3.1 Pro", "other/k3.1-pro"]) {
        expect(await launch(opts, ["--personal", denied]).exited).not.toBe(0);
        expect(existsSync(opts.p.api)).toBe(false);
      }
      const args = ["--personal", "kimi-code/k3.1-pro"];
      expect(await launch(opts, args).exited).toBe(0);
      const peer = await attach(opts, "a", ["desktop", "models"]);
      const catalog = await peer.rpc<{ items: object[] }>("models.list", { conversation: "a" });
      expect(catalog.items).toMatchObject([{ id: "k3.1-pro", provider: "kimi-code", vision: true, tools: true }]);
      expect(JSON.stringify(catalog)).not.toContain(token);
      expect(await launch(opts, ["--personal", "kimi-code/k3.2-flash"]).exited).not.toBe(0);
      expect(observations).toHaveLength(0);
      await peer.wait((await peer.submit("probe " + crypto.randomUUID())).id);
      expect((await peer.page()).items.at(-1)?.text).toBe(marker);
      unlinkSync(key);
      expect(await peer.rpc("models.list")).toEqual({ items: [], model: "" });
      await expect(peer.submit("revoked")).rejects.toThrow("not_configured");
      expect(observations).toEqual([{ model: "k3.1-pro", source: "https://api.kimi.com/coding/v1/messages" }]);
      peer.close();
    } finally { local.stop(true); }
  }), 30000);

test("select the allowed Pro preset without reusing a Flash service", () =>
  withPrivateProfile(async opts => {
    const key = crypto.randomUUID(), answer = "PRO_" + crypto.randomUUID();
    const requests: { model: string; source: string | null }[] = [];
    const local = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = await request.json() as { model: string };
        requests.push({ model: body.model, source: request.headers.get("source") });
        return streamReply(answer);
      },
    });
    try {
      const sdkRoot = redirectSdk(opts, local.url, false);
      writeFileSync(join(opts.p.root, "kimi.key"), key, { mode: 0o600 });
      const enabled = { ...opts, port: 0, sdkRoot };
      const child = launch(enabled, ["--personal", "kimi-code/k3.1-pro"]);
      expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      const peer = await attach(opts, "a");
      expect(await peer.rpc("service.info")).toMatchObject({ model: "Kimi K3.1 Pro", project: true });
      expect(await launch(enabled, ["--personal"]).exited).not.toBe(0);
      const task = await peer.submit("核对 Kimi 联调模型");
      await peer.wait(task.id);
      expect(requests).toEqual([{ model: "k3.1-pro", source: "https://api.kimi.com/coding/v1/messages" }]);
      expect((await peer.page()).items.at(-1)?.text).toBe(answer);
      peer.close();
    } finally {
      local.stop(true);
    }
  }), 30000);

test("discover one private service without implicitly enabling a model", () =>
  withPrivateProfile(async (opts) => {
    writeFileSync(join(opts.p.root, "kimi.key"), crypto.randomUUID(), { mode: 0o600 });
    const [a, b] = await Promise.all([start(opts), start(opts)]);
    expect(a).toEqual({ version: 1, epoch: 1 });
    expect(b).toEqual(a);
    const { p } = opts;
    for (const path of [p.root, p.bot, p.api, join(p.bot, "server.token")]) {
      const st = lstatSync(path);
      expect(st.uid).toBe(process.getuid!());
      expect(st.mode & 0o077).toBe(0);
    }
    const peer = await attach(opts);
    expect(await peer.rpc("service.info")).toMatchObject({ configured: false, running: false, active: 0 });
    expect(await peer.rpc("sessions.list")).toEqual([]);
    await expect(peer.submit("never transmitted")).rejects.toThrow("not_configured");
    expect(await peer.rpc("runs.list")).toEqual([]);
    expect(existsSync(p.internal)).toBe(false);
    expect(existsSync(join(p.bot, "runner.lock"))).toBe(false);
    peer.close();
  }));

test("keep local model selection explicit and reject unsafe or revoked credentials", () =>
  withPrivateProfile(async (opts) => {
    const { p } = opts;
    const key = join(p.root, "kimi.key"), other = join(p.root, "other");
    expect(await launch(opts, ["--loopback", "--personal"]).exited).not.toBe(0);
    expect(await launch(opts, ["--personal"]).exited).not.toBe(0);
    const enabled = { ...opts, port: 0 };
    const child = launch(enabled, ["--personal"]);
    expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
    const peer = await attach(opts);
    const disabled = async () => {
      expect(await peer.rpc("service.info")).toMatchObject({ configured: false, running: false });
      await expect(peer.submit("本轮不可投递")).rejects.toThrow("not_configured");
    };
    await disabled();
    writeFileSync(key, "", { mode: 0o600 });
    await disabled();
    writeFileSync(key, "x".repeat(514));
    await disabled();
    writeFileSync(key, crypto.randomUUID());
    chmodSync(key, 0o644);
    await disabled();
    chmodSync(key, 0o600);
    linkSync(key, other);
    await disabled();
    unlinkSync(key);
    symlinkSync(other, key);
    await disabled();
    unlinkSync(key);
    renameSync(other, key);
    expect(await peer.rpc("service.info")).toMatchObject({ configured: true, model: "Kimi K3.2 Flash", project: true });
    expect(await launch(opts, ["--loopback"]).exited).not.toBe(0);
    expect(await launch(opts).exited).not.toBe(0);
    unlinkSync(key);
    await disabled();
    expect(await peer.rpc("runs.list")).toEqual([]);
    expect(existsSync(p.internal)).toBe(false);
    peer.close();
  }));

test("send a private chat through the pinned Kimi model at the isolated transport boundary", () =>
  withPrivateProfile(async (opts) => {
    const { p } = opts;
    const key = crypto.randomUUID(), answer = crypto.randomUUID(), resumed = crypto.randomUUID();
    const absolute = join(p.temp, "absolute.txt");
    const prompt = "/skill:demo @AGENTS.md @../kimi.key @s:provider-key @" + absolute + " " + crypto.randomUUID();
    const followup = "!touch live-command @AGENTS.md";
    const privateText = crypto.randomUUID(), nextKey = crypto.randomUUID();
    const pause = Promise.withResolvers<void>();
    const requests: { source: string | null; auth: string | null; body: string }[] = [];
    const local = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(req) {
        if (req.headers.has("authorization") || req.headers.has("x-api-key")) return new Response(null, { status: 400 });
        requests.push({ source: req.headers.get("source"), auth: req.headers.get("auth"), body: await req.text() });
        if (requests.length === 9) await pause.promise;
        if (requests.length >= 9 && requests.length <= 11) return streamReply(resumed);
        if (requests.length === 2) return errorReply("api_error", nextKey, 503);
        if (requests.length === 4) return errorReply("overloaded_error", nextKey);
        if (requests.length === 5) return streamReply("");
        if (requests.length === 6) return streamReply({ type: "redacted_thinking", data: "hidden" });
        if (requests.length === 7 || requests.length === 8) return streamReply(resumed);
        if (requests.length > 2) return errorReply("authentication_error", nextKey, 401);
        return streamReply(answer, " " + key.slice(0, 17), key.slice(17));
      },
    });
    try {
      const sdkRoot = redirectSdk(opts, local.url);
      const workspaceFile = join(p.workspace, ":memory:");
      writeFileSync(workspaceFile, privateText);
      chmodSync(workspaceFile, 0o400);
      writeFileSync(join(p.workspace, "AGENTS.md"), privateText);
      writeFileSync(absolute, privateText);
      writeFileSync(join(p.agent, "models.yml"), JSON.stringify({
        providers: { "kimi-code": { baseUrl: local.url + privateText } },
      }));
      writeFileSync(join(p.root, "kimi.key"), key + "\n", { mode: 0o600 });
      const child = launch({ ...opts, port: 0, sdkRoot }, ["--personal"]);
      expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      const peer = await attach(opts, "a");
      const hold = join(sdkRoot, "registration");
      const cancelled = await peer.submit("待撤回");
      try {
        await until(() => existsSync(hold), 10000, "SDK registration");
        expect((await peer.get(cancelled.id)).state).toBe("running");
        expect(await peer.rpc("runs.cancel", { id: cancelled.id })).toMatchObject({ state: "cancelling" });
        const before = readdirSync(p.sessions);
        const rejectedProfile = await attach(opts, "bad");
        writeFileSync(join(p.root, "kimi.key"), "wrong\n" + key);
        const invalid = await rejectedProfile.submit("无效格式", "bad");
        await rejectedProfile.wait(invalid.id, "failed");
        expect(readdirSync(p.sessions)).toEqual(before);
        rejectedProfile.close();
        writeFileSync(join(p.root, "kimi.key"), key + "\n");
      } finally {
        if (existsSync(hold)) unlinkSync(hold);
      }
      const state = await until(async () => {
        const { state } = await peer.get(cancelled.id);
        return state !== "cancelling" && state;
      });
      expect({ state, posts: requests.length }).toEqual({ state: "cancelled", posts: 0 });
      expect((await peer.page()).items).toEqual([]);
      const turn = await peer.submit(prompt);
      await peer.wait(turn.id);
      const visible = (await peer.page()).items.map((m) => m.text);
      expect(visible[0]).toBe(prompt);
      const deltas = peer.frames.filter((f) => f.method === "message.delta").map((f) => f.params?.text).join("");
      for (const text of [visible[1]!, deltas]) {
        expect(text).toContain(answer);
        expect(text.includes(key)).toBe(false);
      }
      expect(requests).toHaveLength(1);
      const { source, auth, body } = requests[0]!;
      expect(source?.split("?")[0]).toBe("https://api.kimi.com/coding/v1/messages");
      expect(auth).toBe(Bun.hash("Bearer " + key).toString());
      expect(JSON.parse(body)).toMatchObject({
        model: "k3.2-flash", thinking: { type: "adaptive" }, output_config: { effort: "high" }, stream: true,
      });
      expect(JSON.parse(body).tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining(["read", "bash", "edit", "write"]));
      expect(JSON.stringify(JSON.parse(body).system ?? [])).toContain(privateText);
      expect(body).toContain(prompt);
      expect(body).not.toContain("待撤回");
      expect(body.replace(prompt, "").includes(key)).toBe(false);
      writeFileSync(join(p.root, "kimi.key"), nextKey);
      const rejected = await peer.submit(followup);
      await peer.wait(rejected.id, "uncertain");
      expect(requests).toHaveLength(2);
      expect(requests[1]?.auth).toBe(Bun.hash("Bearer " + nextKey).toString());
      for (const turn of [prompt, answer, followup]) expect(requests[1]?.body).toContain(turn);
      for (const word of [key, nextKey]) expect(requests[1]?.body.replace(prompt, "").includes(word)).toBe(false);
      for (const cwd of [p.workspace, p.home]) expect(existsSync(join(cwd, "live-command"))).toBe(false);
      expect(JSON.stringify(await peer.page()).includes(nextKey)).toBe(false);
      for (const conversation of ["unauthorized", "overloaded", "empty", "private-only"]) {
        const other = await attach(opts, conversation);
        const run = await other.submit(conversation, conversation);
        await other.wait(run.id, "uncertain");
        expect(requests.at(-1)?.body).toContain(conversation);
        expect(requests.at(-1)?.body.includes(answer)).toBe(false);
        other.close();
      }
      expect(requests).toHaveLength(6);
      const id = rejected.id;
      const { token } = await peer.rpc<{ token: string }>("runs.review", { id });
      await peer.rpc("runs.resolve", { id, token, request: crypto.randomUUID(), action: "retry", acceptReplayRisk: true });
      await peer.wait(id);
      expect((await peer.page()).items.at(-1)?.text).toBe(resumed);
      expect(requests.at(-1)?.body).toContain(followup);
      expect(requests.at(-1)?.body).toContain(answer);
      const selected = await attach(opts, "photo");
      const part = upload(photo(32), "photo");
      const send = { conversation: "photo", request: part.request, text: "只识别选择的图片", images: [part.sha256],
        chips: [{ offset: 8, length: 0, label: "〔图片 #7〕", imageIndex: 0 }] };
      await selected.rpc("attachments.put", part);
      expect(requests).toHaveLength(7);
      const imageRun = await selected.rpc<{ id: string }>("runs.submit", send);
      await selected.wait(imageRun.id);
      const last = requests.at(-1)!.body;
      expect(last.includes(part.data)).toBe(true);
      expect(JSON.parse(last).messages.at(-1).content.some((part: { text?: string }) => part.text === send.text + '<IMG id="1" size="32x32"/> ')).toBe(true);
      expect(last.includes("〔图片") || last.includes("ompBotPromptChips") || last.includes("file://")).toBe(false);
      expect(last.includes(prompt)).toBe(false);
      await selected.rpc("attachments.put", part);
      expect(await selected.rpc("runs.submit", send)).toMatchObject({ duplicate: true, id: imageRun.id });
      const other = upload(photo(32), "photo");
      await selected.rpc("attachments.put", other);
      await expect(selected.rpc("runs.submit", { ...send, images: [other.sha256] })).rejects.toThrow("conflict");
      selected.close();
      const during = await attach(opts, "delivery", ["desktop", "queue"]);
      const main = await during.submit("原始请求", "delivery");
      await until(() => requests.length === 9);
      const next = "插话继续", after = "结束后发送";
      for (const [mode, text] of [["steer", next], ["followUp", after]] as const) {
        await during.rpc("queue.add", { conversation: "delivery", request: mode, text, mode });
      }
      const steering = await during.rpc<{ id: string }>("runs.lookup", { request: "steer" });
      await during.event("run.changed", f => f.params?.id === steering.id && f.params.reason === "steer_queued");
      expect(requests).toHaveLength(9);
      pause.resolve();
      await during.wait(main.id);
      for (const request of ["steer", "followUp"]) {
        const current = await during.rpc<{ id: string }>("runs.lookup", { request });
        await during.wait(current.id);
      }
      expect(requests).toHaveLength(11);
      expect(requests[9]?.body).toContain(next);
      expect(requests[9]?.body).not.toContain(after);
      expect(requests[10]?.body).toContain(after);
      for (const message of requests.slice(8)) {
        expect(message.auth).toBe(Bun.hash("Bearer " + nextKey).toString());
        expect(message.body.includes(key) || message.body.includes(nextKey)).toBe(false);
      }
      during.close();
      for (const req of requests) expect(req.body.includes(key) || req.body.includes(nextKey)).toBe(false);
      await peer.rpc("service.stop");
      peer.close();
      await until(() => !existsSync(p.api) && !existsSync(p.internal), 12000, "isolated Kimi service exit");
      expect(requests.map((r) => r.source?.split("?")[0])).toEqual(Array(11).fill("https://api.kimi.com/coding/v1/messages"));
      expect(readFileSync(workspaceFile, "utf8")).toBe(privateText);
      for (const base of [p.bot, p.agent, p.home, p.temp]) {
        for (const path of readdirSync(base, { recursive: true, encoding: "utf8" })) {
          const file = join(base, path);
          if (lstatSync(file).isFile()) {
            const bytes = readFileSync(file);
            expect(bytes.includes(key) || bytes.includes(nextKey), path).toBe(false);
          }
        }
      }
    } finally {
      pause.resolve();
      local.stop(true);
    }
  }));

test("never report ready for a competing workspace during first launch", () =>
  withPrivateProfile(async (opts) => {
    const other = mkdtempSync(join(opts.p.root, "other-"));
    // Match the private file opened by the host without changing the test process's umask.
    const lock = join(opts.p.bot, "host.lock");
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
    const lease = acquire(opts.p, "host")!;
    expect(lstatSync(lock).mode & 0o777).toBe(0o600);
    const a = launch(opts);
    const b = launch(opts, ["--browse"], { V5_WORKSPACE: other });
    try {
      await Bun.sleep(250);
      expect([a.exitCode, b.exitCode]).toEqual([null, null]);
      expect(existsSync(opts.p.api)).toBe(false);
    } finally {
      lease.close();
    }
    const status = await Promise.all([a.exited, b.exited]);
    const errors = await Promise.all([a, b].map((child) => new Response(child.stderr).text()));
    expect(status.toSorted(), errors.join(" ")).toEqual([0, 1]);
    expect(errors[status.indexOf(1)]?.trim()).toBe("workspace_mismatch");
    expect(readFileSync(join(opts.p.bot, "workspace"), "utf8")).toBe(status[0] ? other : opts.p.workspace);
  }));

test("leave untrusted profiles and foreign listeners intact", () =>
  withPrivateProfile(async (opts) => {
    const { p } = opts;
    chmodSync(p.root, 0o755);
    expect(await launch(opts).exited).not.toBe(0);
    chmodSync(p.root, 0o700);
    const token = join(p.bot, "server.token");
    symlinkSync(join(p.root, "untouched"), token);
    expect(await launch(opts).exited).not.toBe(0);
    expect(existsSync(join(p.root, "untouched"))).toBe(false);
    unlinkSync(token);
    const outside = join(p.root, "outside");
    symlinkSync(outside, p.db);
    expect(await launch(opts).exited).not.toBe(0);
    expect(existsSync(outside)).toBe(false);
    unlinkSync(p.db);
    let received = 0;
    const other = createServer((client) => {
      client.on("data", (bytes) => {
        received += bytes.length;
        client.destroy();
      });
    });
    await new Promise<void>((ok) => other.listen(p.api, ok));
    try {
      const original = lstatSync(p.api).ino;
      expect(await launch(opts).exited).not.toBe(0);
      expect(received).toBe(0);
      expect(lstatSync(p.api).ino).toBe(original);
      expect(existsSync(p.db)).toBe(false);
    } finally {
      other.close();
    }
  }));

test("refuse competing identities and incompatible versions without replacing a live writer", () =>
  withPrivateProfile(async (opts) => {
    const ready = await start(opts);
    const peer = await attach(opts);
    const { p } = opts;
    const token = join(p.bot, "server.token");
    const marker = join(p.bot, "server.instance");
    const original = instance(opts);
    const secret = credential(p, "server");
    try {
      writeFileSync(token, "e".repeat(64));
      expect(await launch(opts).exited).not.toBe(0);
      writeFileSync(token, secret);
      expect(await launch(opts, ["--browse"], { V5_WORKSPACE: p.temp }).exited).not.toBe(0);
      writeFileSync(marker, JSON.stringify({ ...original, version: 99 }));
      expect(await launch(opts).exited).not.toBe(0);
    } finally {
      writeFileSync(token, secret);
      writeFileSync(marker, JSON.stringify(original));
    }
    expect(await start(opts)).toEqual(ready);
    expect(instance(opts).pid).toBe(original.pid);
    expect(await peer.rpc("runs.list")).toEqual([]);
    peer.close();
  }));

test("recover interrupted socket publication without replacing unrelated files", () =>
  withPrivateProfile(async (opts) => {
    const { p } = opts;
    const leftover = join(p.bot, "server.instance.new");
    writeFileSync(leftover, "unrelated", { mode: 0o600 });
    writeFileSync(join(p.bot, "server.instance"), "{", { mode: 0o600 });
    const first = await start(opts);
    const service = instance(opts);
    const stage = join(p.root, service.stage);
    process.kill(service.supervisor, "SIGSTOP");
    try {
      process.kill(service.pid, "SIGKILL");
      renameSync(p.api, stage);
      expect((await start(opts)).epoch).toBe(first.epoch + 1);
      expect(readFileSync(leftover, "utf8")).toBe("unrelated");
      expect(existsSync(stage)).toBe(false);
      expect(lstatSync(p.api).isSocket()).toBe(true);
      renameSync(p.api, stage);
      const replacement = createServer();
      try {
        await new Promise<void>((ok) => replacement.listen(p.api, ok));
        const original = lstatSync(p.api).ino;
        expect(await launch(opts).exited).not.toBe(0);
        expect(lstatSync(p.api).ino).toBe(original);
      } finally {
        await new Promise<void>((ok) => replacement.close(() => ok()));
        renameSync(stage, p.api);
      }
    } finally {
      process.kill(service.supervisor, "SIGCONT");
      await until(() => !alive(service.supervisor), 4000, "old supervisor exited");
    }
  }));

test("recover the original approval after a supervised server crash", () =>
  withModel(async (lab) => {
    const peer = await attach(lab.options, "a");
    const task = await peer.submit("V5_READ913");
    const question = await peer.event("approval.request");
    const runner = instance(lab.options, "runner").pid;
    const server = instance(lab.options).pid;
    const contention = new Database(lab.p.db);
    contention.exec("BEGIN IMMEDIATE");
    try {
      process.kill(server, "SIGKILL");
      await until(() => !alive(server));
      await Bun.sleep(720);
    } finally {
      contention.exec("ROLLBACK");
      contention.close();
    }
    await until(
      () => lab.sql<{ epoch: number }>("SELECT epoch FROM controller")[0]!.epoch > 1,
      4000,
      "new epoch after contention",
    );
    const next = await until(() => attach(lab.options, "a").catch(() => null));
    const again = await next.event("approval.request");
    expect(again.id).not.toBe(question.id);
    expect(again.params?.expires).toBe(question.params?.expires);
    expect(instance(lab.options, "runner").pid).toBe(runner);
    expect(instance(lab.options).pid).not.toBe(server);
    next.answer(question.id, "once");
    await next.event("approval.rejected", (frame) => frame.params?.token === question.id);
    expect(lab.model.posts).toHaveLength(1);
    await Bun.sleep(515);
    next.answer(again.id, "once");
    await next.wait(task.id);
    expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
    expect(lab.model.posts).toHaveLength(2);
    expect(JSON.stringify(lab.model.posts[1]!.messages.filter((m) => m.role === "tool"))).toContain(sample);
  }));

test("freeze unconfirmed work when both supervised processes vanish", () =>
  withModel(async (lab) => {
    const peer = await attach(lab.options, "a");
    const task = await peer.submit("V5_HOLD914");
    await peer.event("message.delta");
    const server = instance(lab.options).pid;
    const runner = instance(lab.options, "runner").pid;
    process.kill(server, "SIGKILL");
    process.kill(runner, "SIGKILL");
    await until(() => !alive(server) && !alive(runner));
    lab.model.release("V5_HOLD914");
    const next = await until(() => attach(lab.options, "a").catch(() => null));
    await next.wait(task.id, "uncertain");
    expect(existsSync(lab.p.internal) || existsSync(join(lab.p.bot, "runner.instance"))).toBe(false);
    const queued = await next.submit("V5_FROZEN");
    await next.rpc("sessions.edit", { conversation: "b" });
    const independent = await next.submit("V5_GO", "b");
    await next.wait(independent.id);
    expect((await next.get(queued.id)).state).toBe("queued");
    expect(lab.model.posts).toHaveLength(2);
    expect(JSON.stringify(lab.model.posts[1])).not.toContain("V5_HOLD914");
    expect(JSON.stringify(lab.model.posts)).not.toContain("V5_FROZEN");
  }));

test("drain held loopback replies on fixture failure without masking the cause", async () => {
  const cause = Error("intentional interruption"), tag = "V5_HOLDTEARDOWN";
  let emergency: ReturnType<typeof setTimeout> | undefined, rescued = false, root = "";
  let processes: number[] = [];
  try {
    await withModel(async lab => {
      const peer = await attach(lab.options, "cleanup");
      try {
        await peer.submit(tag, "cleanup");
        await peer.event("message.delta");
        const owner = instance(lab.options);
        root = lab.p.root;
        processes = [owner.pid, owner.supervisor, instance(lab.options, "runner").pid];
        emergency = setTimeout(() => { rescued = true; lab.model.release(tag); }, 5000);
        throw cause;
      } finally { peer.close(); }
    });
    throw Error("fixture swallowed failure");
  } catch (error) {
    expect(error).toBe(cause);
  } finally {
    clearTimeout(emergency);
  }
  expect(rescued).toBeFalse();
  await until(() => processes.every(pid => !alive(pid)), 3500, "isolated processes exited");
  expect(existsSync(root)).toBeFalse();
}, 60000);

test("drain accepted work before stopping and keep its receipts on relaunch", () =>
  withModel(async (lab) => {
    const peer = await attach(lab.options, "a");
    const first = await peer.submit("V5_HOLD915");
    await peer.event("message.delta");
    const second = await peer.submit("V5_AFTER915");
    const server = instance(lab.options).pid;
    const runner = instance(lab.options, "runner").pid;
    peer.close();
    await Bun.sleep(lab.options.idleMs + 150);
    expect(alive(server) && alive(runner)).toBe(true);
    const next = await attach(lab.options, "a");
    try {
      expect(await next.rpc("service.stop")).toMatchObject({ stopping: true, active: 1 });
      await expect(next.submit("V5_NEVER")).rejects.toThrow("stopping");
    } finally {
      lab.model.release("V5_HOLD915");
    }
    await until(() => !alive(server) && !alive(runner), 15000, "service and runner exit");
    expect(existsSync(lab.p.api) || existsSync(lab.p.internal)).toBe(false);
    expect(readdirSync(lab.p.temp)).toEqual([]);
    for (const role of ["host", "server", "runner"] as const) {
      const lock = acquire(lab.p, role);
      expect(lock).not.toBeNull();
      lock?.close();
    }
    expect(
      lab.sql("SELECT id FROM runs WHERE state='completed' AND receipt IS NOT NULL ORDER BY seq"),
    ).toEqual([{ id: first.id }, { id: second.id }]);
    expect(lab.model.posts).toHaveLength(2);
    expect(JSON.stringify(lab.model.posts[1]!.messages)).toContain("FINISH_V5_HOLD915");
    expect((await start(lab.options)).epoch).toBe(2);
    const read = await attach(lab.options);
    expect((await read.page()).items.at(-1)?.text).toContain("FINISH_V5_AFTER915");
    expect(existsSync(lab.p.internal)).toBe(false);
    expect(lab.model.posts).toHaveLength(2);
  }));

test("retire an idle service only after every client disconnects", () =>
  withPrivateProfile(async (opts) => {
    const first = await start(opts);
    const server = instance(opts).pid;
    const peer = await attach(opts);
    await Bun.sleep(opts.idleMs + 100);
    expect(await peer.rpc("runs.list")).toEqual([]);
    peer.close();
    await until(() => !alive(server), 4000, "automatic idle shutdown");
    expect(existsSync(opts.p.api)).toBe(false);
    expect(readdirSync(opts.p.temp)).toEqual([]);
    expect((await start(opts)).epoch).toBeGreaterThan(first.epoch);
  }));

test("do not resurrect an explicitly stopped replacement during restart backoff", () =>
  withPrivateProfile(async (opts) => {
    const first = await start(opts);
    const old = instance(opts);
    process.kill(old.supervisor, "SIGSTOP");
    try {
      process.kill(old.pid, "SIGKILL");
      const [next, other] = await Promise.all([start(opts), start(opts)]);
      expect(other).toEqual(next);
      const supervisor = instance(opts).supervisor;
      expect(next.epoch).toBe(first.epoch + 1);
      const peer = await attach(opts);
      await peer.rpc("service.stop");
      await until(() => !existsSync(opts.p.api) && !alive(supervisor), 2000, "replacement stopped");
    } finally {
      process.kill(old.supervisor, "SIGCONT");
    }
    await until(() => !alive(old.supervisor), 4000, "old supervisor released");
    expect(existsSync(opts.p.api)).toBe(false);
    expect((await start(opts)).epoch).toBe(first.epoch + 2);
  }));

test(
  "recover a short idle runner after the first launch fails before attachment",
  () =>
    withModel(
      async (lab) => {
        const client = await attach(lab.options, "a");
        try {
          const submit = () => client.submit("V5_FIRSTSTART", "a", "recover-once");
          const task = await submit();
          await client.wait(task.id);
          expect(readFileSync(join(lab.options.sdkRoot, "starts"), "utf8")).toBe("failed;retry;");
          expect(await submit()).toMatchObject({ id: task.id, duplicate: true });
          expect(lab.model.posts).toHaveLength(1);
          expect((await client.page()).items.at(-1)?.text).toContain("FINISH_V5_FIRSTSTART");
        } finally {
          client.close();
        }
      },
      (lab) => {
        lab.options.idleMs = 1200;
        lab.options.sdkRoot = preloadSdk(lab.options, `
          import { appendFileSync, existsSync } from "node:fs";
          const path = import.meta.dir + "/starts";
          const first = !existsSync(path);
          appendFileSync(path, first ? "failed;" : "retry;");
          if (first) process.exit(71);
        `);
      },
    ),
  30000,
);

test(
  "stop retrying a broken runner installation before dispatch",
  () =>
    withModel(
      async (lab) => {
        const client = await attach(lab.options, "a");
        const config = join(lab.options.sdkRoot, "bunfig.toml");
        try {
          let unexpected: string | undefined;
          try {
            await expect(
              client.submit("do not accept").then((run) => {
                unexpected = run.id;
              }),
            ).rejects.toThrow("runner_unavailable");
          } finally {
            if (unexpected) await client.rpc("runs.cancel", { id: unexpected });
          }
          expect(await client.rpc("runs.list")).toEqual([]);
          writeFileSync(config, "[broken installation\n", { mode: 0o600 });
          const task = await client.submit("preserve me");
          try {
            const failed = await client.wait(task.id, "failed");
            expect(failed.reason).toBe("runner_unavailable");
            expect(lab.sql("SELECT input,attempt,inputExpiresAt IS NOT NULL AS expires FROM runs")).toEqual([
              { input: "preserve me", attempt: null, expires: 1 },
            ]);
            expect(existsSync(join(lab.p.bot, "runner.instance"))).toBe(false);
            expect(lab.model.posts).toEqual([]);
          } finally {
            if ((await client.get(task.id)).state === "queued")
              await client.rpc("runs.cancel", { id: task.id });
          }
          expect(await client.rpc("service.stop")).toEqual({ stopping: true, active: 0 });
          await until(() => !existsSync(lab.p.api), 5000, "broken install stopped");
        } finally {
          client.close();
        }
      },
      (lab) => {
        lab.options.sdkRoot = mkdtempSync(join(lab.p.root, "missing-sdk-"));
      },
    ),
  30000,
);

test("fetch Kimi quota only for a negotiated dashboard and never redirect credentials", () =>
  withPrivateProfile(async opts => {
    const key = crypto.randomUUID(), secret = crypto.randomUUID(), reset = Date.now() + 5_000_000;
    const received: unknown[] = [];
    const local = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(request) {
        received.push(await request.json());
        if (received.length > 1) return new Response(null, { status: 307, headers: { location: "https://invalid.invalid/" } });
        return Response.json({
          usage: { limit: 100, remaining: 81, resetTime: reset },
          limits: [{ detail: { limit: 200, used: 180, resetTime: reset }, window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" } }],
          private: secret,
        });
      },
    });
    try {
      const sdkRoot = preloadSdk(opts, `
        const send = globalThis.fetch;
        globalThis.fetch = (input, init) => {
          const request = new Request(input, init);
          const seen = {
            url: request.url, method: request.method, redirect: request.redirect, noBody: request.body === null,
            headers: [...request.headers.keys()], digest: Bun.hash(request.headers.get("authorization") ?? "").toString(),
          };
          return send("${local.url}", { method: "POST", body: JSON.stringify(seen), redirect: "manual" });
        };
      `);
      const path = join(opts.p.root, "kimi.key");
      writeFileSync(path, key, { mode: 0o600 });
      const denied = Bun.spawn([
        "/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network-outbound)",
        process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
        join(import.meta.dir, "../runner/main.ts"), "--dashboard", "--personal",
      ], { cwd: opts.p.home, env: childEnv({ ...opts, port: 0, sdkRoot }),
        stdin: new Blob(["[]"]), stdout: "ignore", stderr: "ignore" });
      expect(await denied.exited).not.toBe(0);
      const child = launch({ ...opts, port: 0, sdkRoot }, ["--personal"]);
      expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      const reader = await attach(opts, undefined, ["desktop", "usageDashboard"]);
      const legacy = await attach(opts);
      const load = (refresh: boolean) => reader.rpc("usage.dashboard", { refresh });
      try {
        expect(await reader.rpc("service.info")).toMatchObject({ running: false, active: 0 });
        expect(received).toHaveLength(0);
        const view = await load(false);
        expect(view).toMatchObject({
          quotaStatus: "available", providers: [{ provider: "kimi-code", windows: [
            { label: "Weekly limit", fraction: 0.19, resetAt: reset },
            { label: "5h limit", fraction: 0.9, resetAt: reset },
          ] }], totalRequests: 0, models: [],
        });
        for (const word of [secret, key, opts.p.root]) expect(JSON.stringify(view).includes(word)).toBe(false);
        await expect(legacy.rpc("usage.dashboard", { refresh: true })).rejects.toThrow("capability_required");
        expect(await load(false)).toMatchObject({ quotaStatus: "available" });
        expect(received).toHaveLength(1);
        expect(existsSync(join(opts.p.agent, "kimi-device-id"))).toBe(false);
        chmodSync(path, 0o400);
        expect(await load(false)).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(received).toHaveLength(1);
        chmodSync(path, 0o600);
        expect(await load(true)).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(received).toHaveLength(2);
        unlinkSync(path);
        expect(await load(false)).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(received).toHaveLength(2);
        for (const probe of received) expect(probe).toEqual({
          url: "https://api.kimi.com/coding/v1/usages", method: "GET", redirect: "error", noBody: true,
          headers: ["authorization"], digest: Bun.hash("Bearer " + key).toString(),
        });
        expect(await reader.rpc("service.info")).toMatchObject({ running: false, active: 0 });
        expect(await reader.rpc("sessions.list")).toEqual([]);
      } finally { reader.close(); legacy.close(); }
    } finally { local.stop(true); }
  }), 30000);
