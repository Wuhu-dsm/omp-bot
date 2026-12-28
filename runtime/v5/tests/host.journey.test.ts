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
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { acquire, credential, profile, type Options } from "../profile.ts";
import { alive, until } from "./fixture.ts";
import { attach, instance, launch, start, withModel } from "./host.ts";
import { sample } from "./loopback.ts";

async function withoutModel(testBody: (opts: Options) => Promise<void>) {
  const p = profile(mkdtempSync("/private/tmp/ob-host-"));
  const options = { p, sdkRoot: process.env.V5_SDK_ROOT!, port: 17238, approvalMs: 5000, idleMs: 1000 };
  try {
    await testBody(options);
  } finally {
    if (existsSync(p.api) && existsSync(join(p.bot, "server.instance"))) {
      const peer = await attach(options);
      await peer.rpc("service.stop");
      peer.close();
      await until(() => !existsSync(p.api), 4000, "service stopped");
    }
    rmSync(p.root, { recursive: true, force: true });
  }
}

test("discover one private service without implicitly enabling a model", () =>
  withoutModel(async (opts) => {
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

test("never report ready for a competing workspace during first launch", () =>
  withoutModel(async (opts) => {
    const other = mkdtempSync(join(opts.p.root, "other-"));
    const lease = acquire(opts.p, "host")!;
    const a = launch(opts);
    const b = launch(opts, false, { V5_WORKSPACE: other });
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
  withoutModel(async (opts) => {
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
  withoutModel(async (opts) => {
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
      expect(await launch(opts, false, { V5_WORKSPACE: p.temp }).exited).not.toBe(0);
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
  withoutModel(async (opts) => {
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
  withoutModel(async (opts) => {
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
  withoutModel(async (opts) => {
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
