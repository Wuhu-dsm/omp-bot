import { photo, upload } from "./photo.ts";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createServer } from "node:net";
import {
  chmodSync,
  existsSync,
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
import { attach, instance, launch, preloadSdk, redirectSdk, seedCredentials, start, stopPrivateService, streamReply, withModel, withPrivateProfile } from "./host.ts";
import { sample } from "./loopback.ts";

test("M5.1 choose an SDK model by its qualified registry identifier", () =>
  withPrivateProfile(async base => {
    const marker = crypto.randomUUID(), key = crypto.randomUUID();
    const requests: { model: string; source: string | null; auth: string | null }[] = [];
    const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      const body = await req.json() as { model: string };
      requests.push({ model: body.model, source: req.headers.get("source"), auth: req.headers.get("auth") });
      return streamReply(marker);
    } });
    let peer: Awaited<ReturnType<typeof attach>> | undefined;
    try {
      const opts = { ...base, sdkRoot: redirectSdk(base, local.url) };
      await seedCredentials(opts, [{ provider: "kimi-code", key }]);
      await start(opts);
      peer = await attach(opts, "a", ["desktop", "models"]);
      const menu = await peer.rpc<{ items: { id: string }[] }>("models.list", { conversation: "a" }, 11000);
      const pro = "kimi-code/k3.1-pro", flash = "kimi-code/k3.2-flash";
      expect(menu.items.map(row => row.id)).toEqual(expect.arrayContaining([pro, flash]));
      expect(JSON.stringify(menu)).not.toContain(key);
      for (const model of ["other/k3.1-pro", "kimi-code/unlisted", "Kimi K3.1 Pro"]) {
        await expect(peer.rpc("models.choose", { conversation: "a", model })).rejects.toThrow("not_configured");
      }
      expect(requests).toHaveLength(0);
      await peer.rpc("models.choose", { conversation: "a", model: pro });
      await peer.wait((await peer.submit("核对 SDK 模型 " + crypto.randomUUID())).id);
      expect((await peer.page()).items.at(-1)?.text).toBe(marker);
      expect(requests).toEqual([{ model: "k3.1-pro", source: "https://api.kimi.com/coding/v1/messages",
        auth: Bun.hash("Bearer " + key).toString() }]);
    } finally { peer?.close(); local.stop(true); }
  }), 30000);

test("use the SDK default role without changing the service identity", () =>
  withPrivateProfile(async opts => {
    const key = crypto.randomUUID(), answer = "PRO_" + crypto.randomUUID();
    const requests: string[] = [];
    const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      requests.push((await req.json() as { model: string }).model);
      return streamReply(answer);
    } });
    let peer: Awaited<ReturnType<typeof attach>> | undefined;
    try {
      const enabled = { ...opts, sdkRoot: redirectSdk(opts, local.url) };
      await seedCredentials(enabled, [{ provider: "kimi-code", key }]);
      writeFileSync(join(opts.p.agent, "config.yml"), "modelRoles:\n  default: kimi-code/k3.1-pro\n", { mode: 0o600 });
      const ready = await start(enabled);
      peer = await attach(opts, "a");
      expect(await peer.rpc("service.info", {}, 11000)).toMatchObject({ model: "K3.1 Pro", workspace: opts.p.workspace });
      expect(await start(enabled)).toEqual(ready);
      await peer.wait((await peer.submit("核对 SDK 默认角色")).id);
      expect(requests).toEqual(["k3.1-pro"]);
      expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    } finally { peer?.close(); local.stop(true); }
  }), 30000);

test("discover one private service without implicitly enabling a model", () =>
  withPrivateProfile(async (opts) => {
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

test("reject obsolete startup arguments and reuse one unconfigured service", () =>
  withPrivateProfile(async opts => {
    const { p } = opts;
    const failure = Bun.spawn([
      process.execPath, "--no-env-file", "--no-install", join(import.meta.dir, "../host/main.ts"), "--loopback",
    ], { cwd: p.workspace, env: childEnv(opts), stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    expect(await failure.exited, await new Response(failure.stderr).text()).not.toBe(0);
    expect(existsSync(p.api)).toBe(false);
    const ready = await start(opts);
    expect(await start(opts)).toEqual(ready);
    const peer = await attach(opts);
    try {
      expect(await peer.rpc("service.info")).toMatchObject({ configured: false, running: false, workspace: p.workspace });
      await expect(peer.submit("无模型时不可投递")).rejects.toThrow("not_configured");
      expect(await peer.rpc("runs.list")).toEqual([]);
      expect(existsSync(join(p.bot, "domain"))).toBe(false);
      expect(existsSync(p.internal)).toBe(false);
    } finally { peer.close(); }
  }));

test("send and reopen a Kimi conversation through the SDK", () =>
  withPrivateProfile(async base => {
    const { p } = base;
    const key = crypto.randomUUID(), answer = crypto.randomUUID(), resumed = crypto.randomUUID();
    const prompt = "核对普通入口 " + crypto.randomUUID();
    const instructions = "工作区规则 " + crypto.randomUUID();
    const requests: { source: string | null; auth: string | null; body: string }[] = [];
    const local = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(req) {
        if (req.headers.has("authorization") || req.headers.has("x-api-key")) return new Response(null, { status: 400 });
        requests.push({ source: req.headers.get("source"), auth: req.headers.get("auth"), body: await req.text() });
        return streamReply(requests.length === 1 ? answer : resumed);
      },
    });
    const options = { ...base, sdkRoot: redirectSdk(base, local.url) };
    let peer: Awaited<ReturnType<typeof attach>> | undefined;
    try {
      await seedCredentials(options, [{ provider: "kimi-code", key }]);
      writeFileSync(join(p.workspace, "AGENTS.md"), instructions);
      writeFileSync(join(p.agent, "config.yml"), "modelRoles:\n  default: kimi-code/k3.2-flash:high\n", { mode: 0o600 });
      await start(options);
      peer = await attach(options, "a", ["desktop", "models", "tools"]);
      await peer.wait((await peer.submit(prompt)).id);
      expect((await peer.page()).items.at(-1)?.text).toBe(answer);
      expect(requests).toHaveLength(1);
      const first = JSON.parse(requests[0]!.body);
      expect(first).toMatchObject({ model: "k3.2-flash", thinking: { type: "adaptive" }, output_config: { effort: "high" } });
      expect(first.tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining(["read", "bash", "edit", "write"]));
      expect(JSON.stringify(first.system)).toContain(instructions);
      expect(requests[0]!.body).toContain(prompt);

      writeFileSync(join(options.p.agent, "config.yml"), "images:\n  noAutoResize: true\n", { mode: 0o600 });
      const selected = await attach(options, "photo", ["desktop", "models", "tools"]);
      try {
        const part = upload(photo(32), "photo");
        const send = { conversation: "photo", request: part.request, text: "只识别选择的图片", images: [part.sha256],
          chips: [{ offset: 8, length: 0, label: "〔图片 #7〕", imageIndex: 0 }] };
        await selected.rpc("attachments.put", part);
        const imageRun = await selected.rpc<{ id: string }>("runs.submit", send);
        await selected.wait(imageRun.id);
        const last = requests[1]!.body;
        expect(last).toContain(part.data);
        expect(last).not.toContain(prompt);
        expect(JSON.parse(last).messages.at(-1).content.some((block: { text?: string }) =>
          block.text?.includes('<IMG id="1" size="32x32"/>'))).toBe(true);
        await selected.rpc("attachments.put", part);
        expect(await selected.rpc("runs.submit", send)).toMatchObject({ duplicate: true, id: imageRun.id });
        expect(requests).toHaveLength(2);
      } finally { selected.close(); }

      peer.close();
      await stopPrivateService(options);
      await start(options);
      peer = await attach(options, "a", ["desktop", "models", "tools"]);
      const followup = "重开后继续 " + crypto.randomUUID();
      await peer.wait((await peer.submit(followup)).id);
      expect((await peer.page()).items.at(-1)?.text).toBe(resumed);
      expect(requests).toHaveLength(3);
      for (const text of [prompt, answer, followup]) expect(requests[2]!.body).toContain(text);
      for (const request of requests) {
        expect(request.source?.split("?")[0]).toBe("https://api.kimi.com/coding/v1/messages");
        expect(request.auth).toBe(Bun.hash("Bearer " + key).toString());
        expect(request.body).not.toContain(key);
      }
    } finally { peer?.close(); local.stop(true); }
  }), 60000);

test("never report ready for a competing workspace during first launch", () =>
  withPrivateProfile(async (opts) => {
    const other = mkdtempSync(join(opts.p.root, "other-"));
    // Match the private file opened by the host without changing the test process's umask.
    const lock = join(opts.p.bot, "host.lock");
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
    const lease = acquire(opts.p, "host")!;
    expect(lstatSync(lock).mode & 0o777).toBe(0o600);
    const a = launch(opts);
    const b = launch(opts, { V5_WORKSPACE: other });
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
      expect(await launch(opts, { V5_WORKSPACE: p.temp }).exited).not.toBe(0);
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
          if (process.argv[1]?.endsWith("/runner/main.ts") && process.argv.length === 2) {
            const path = import.meta.dir + "/starts";
            const first = !existsSync(path);
            appendFileSync(path, first ? "failed;" : "retry;");
            if (first) process.exit(71);
          }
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

test("read the SDK quota only after negotiating dashboard access", () =>
  withPrivateProfile(async opts => {
    const key = crypto.randomUUID(), secret = crypto.randomUUID(), reset = Date.now() + 5_000_000;
    const received: unknown[] = [];
    const local = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(req) {
        received.push(await req.json());
        return Response.json({ usage: { limit: 100, remaining: 81, resetTime: reset }, private: secret });
      },
    });
    let reader: Awaited<ReturnType<typeof attach>> | undefined, observer: typeof reader;
    try {
      const sdkRoot = preloadSdk(opts, `
        const send = globalThis.fetch;
        globalThis.fetch = (input, init) => {
          const request = new Request(input, init);
          return send("${local.url}", { method: "POST", body: JSON.stringify({
            url: request.url, method: request.method, noBody: request.body === null,
            digest: Bun.hash(request.headers.get("authorization") ?? "").toString(),
          }) });
        };
      `);
      const options = { ...opts, sdkRoot };
      await seedCredentials(options, [{ provider: "kimi-code", key }]);
      await start(options);
      reader = await attach(options, undefined, ["desktop", "usageDashboard", "usageDetails"]);
      observer = await attach(options);
      expect(await reader.rpc("service.info")).toMatchObject({ running: false, active: 0 });
      await expect(observer.rpc("usage.dashboard", { refresh: true })).rejects.toThrow("capability_required");
      expect(received).toHaveLength(0);
      const view = await reader.rpc("usage.dashboard", { refresh: true, details: true });
      expect(view).toMatchObject({ quotaStatus: "available", details: { accountQuotas: [{
        provider: "kimi-code", report: { limits: [expect.objectContaining({ remaining: 81, resetAt: reset })] },
      }] } });
      expect(received).toEqual([{ url: "https://api.kimi.com/coding/v1/usages", method: "GET", noBody: true,
        digest: Bun.hash("Bearer " + key).toString() }]);
      for (const word of [secret, key, opts.p.root]) expect(JSON.stringify(view)).not.toContain(word);
      expect(await reader.rpc("service.info")).toMatchObject({ running: false, active: 0 });
    } finally { reader?.close(); observer?.close(); local.stop(true); }
  }), 30000);
