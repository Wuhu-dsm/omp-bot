import { strict as assert } from "node:assert";
import { connect, type Socket } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { channel } from "../channel.ts";
import { childEnv, credential, profile, type Options } from "../profile.ts";
import type { State } from "../protocol.ts";
import { Loopback } from "./loopback.ts";

const fileLock = `
import fcntl, sys
with open(sys.argv[1], "r+b") as f:
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(73)
    print("locked", flush=True)
    sys.stdin.read()
`;

export function writer(options: Options, file: string) {
  const env = childEnv(options);
  const command = ["/usr/bin/python3", "-Ic", fileLock, file];
  const locked = () => Bun.spawnSync(command, { env, stdin: "ignore", stdout: "ignore" }).exitCode === 73;
  return {
    locked,
    async hold(action: () => Promise<void>) {
      const process = Bun.spawn(command, { env, stdin: "pipe", stdout: "pipe" });
      try {
        const result = await process.stdout.getReader().read();
        assert.equal(new TextDecoder().decode(result.value).trim(), "locked");
        assert(locked());
        await action();
        assert(locked());
      } finally {
        process.stdin.end();
        assert.equal(await process.exited, 0);
      }
      assert(!locked());
    },
  };
}

type Frame = {
  method?: string;
  params?: Record<string, unknown>;
  id?: number | string;
  result?: unknown;
  error?: { message: string };
};
type Response = { id: string; state: State; duplicate?: boolean; reason?: string };
export type Status = {
  pid: number;
  runnerPid: number | null;
  resident: number;
  indexHits: number;
  epoch: number;
  changes: number;
};
export async function until<T>(
  check: () => T | Promise<T>,
  ms = 12000,
  why = "condition",
): Promise<NonNullable<T>> {
  const until = performance.now() + ms;
  do {
    const result = await check();
    if (result) return result as NonNullable<T>;
    await Bun.sleep(15);
  } while (performance.now() < until);
  throw Error("timed out: " + why);
}

export class Peer {
  frames: Frame[] = [];
  private seq = 0;
  send: (value: unknown) => boolean;
  private calls = new Map<number, { pass: (value: unknown) => void; fail: (e: Error) => void }>();
  constructor(readonly socket: Socket) {
    this.send = channel(
      socket,
      (data) => {
        const f = data as Frame;
        const call = typeof f.id === "number" ? this.calls.get(f.id) : undefined;
        if (call) {
          this.calls.delete(f.id as number);
          if (f.error) call.fail(Error(f.error.message));
          else call.pass(f.result);
        } else this.frames.push(f);
      },
      () => {
        for (const call of this.calls.values()) call.fail(Error("disconnected"));
        this.calls.clear();
      },
    );
  }
  rpc<T>(method: string, params: object = {}, timeoutMs = 5000): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((pass, fail) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        fail(Error("timeout " + method));
      }, timeoutMs);
      this.calls.set(id, {
        pass: (v) => {
          clearTimeout(timer);
          pass(v as T);
        },
        fail: (e) => {
          clearTimeout(timer);
          fail(e);
        },
      });
      if (!this.send({ jsonrpc: "2.0", method, id, params })) this.calls.get(id)?.fail(Error("closed"));
    });
  }
  event(method: string, match: (f: Frame) => boolean = () => true) {
    return until(() => this.frames.find((f) => f.method === method && match(f)), 15000, method);
  }
  answer(id: unknown, decision: "once" | "deny") {
    this.send({ jsonrpc: "2.0", id, result: { decision } });
  }
  submit(text: string, conversation = "a", request: string = crypto.randomUUID()) {
    return this.rpc<Response>("runs.submit", { text, conversation, request });
  }
  get(id: string) {
    return this.rpc<Response>("runs.get", { id });
  }
  async wait(id: string, state: State = "completed") {
    return until(
      async () => {
        const r = await this.get(id);
        if (r.state === state) return r;
        if (["failed", "completed", "uncertain", "cancelled", "resolved"].includes(r.state))
          throw Error("expected " + state + ", got " + JSON.stringify(r));
        return null;
      },
      16000,
      state,
    );
  }
  status() {
    return this.rpc<Status>("service.status");
  }
  page(conversation = "a") {
    return this.rpc<{ items: { text: string; role: string; id: string }[] }>("sessions.snapshot", {
      conversation,
    });
  }
  close() {
    this.socket.destroy();
  }
}

function open(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connect(path, () => resolve(s));
    s.once("error", reject);
  });
}
export type Cut =
  | "afterSubmit"
  | "beforeFinish"
  | "afterAuthorize"
  | "afterDecision"
  | "afterFinish"
  | "beforeResolution"
  | "duringResolution"
  | "afterResolution";
export class Lab {
  readonly p = profile(
    mkdtempSync(join(process.platform === "darwin" ? "/private/tmp" : tmpdir(), "ov5-")),
  );
  readonly model = new Loopback();
  readonly sdkRoot = resolve(process.env.V5_SDK_ROOT ?? join(import.meta.dir, "../../../vendor/oh-my-pi"));
  readonly options = {
    p: this.p,
    port: 0,
    sdkRoot: this.sdkRoot,
    approvalMs: 10000,
    idleMs: 60000,
  };
  readonly secret = credential(this.p, "server");
  readonly barrier = join(this.p.root, "barrier");
  private clients: Peer[] = [];
  private child?: ReturnType<typeof this.launch>;
  private runner?: number;

  constructor() {
    if (!existsSync(join(this.sdkRoot, "packages/natives/native")))
      throw Error("build pinned SDK first (V5_SDK_ROOT)");
    this.model.configure(this.p.agent, this.p.workspace);
  }
  launch(cut?: Cut) {
    const entry = cut
      ? [join(import.meta.dir, "fault.ts"), cut]
      : [join(import.meta.dir, "fault.ts"), "none"];
    return Bun.spawn([process.execPath, "--no-env-file", ...entry], {
      env: childEnv(this.options),
      cwd: this.p.workspace,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
  }
  async start(cut?: Cut) {
    if (this.child) throw Error("already started");
    const child = (this.child = this.launch(cut));
    await until(
      async () => {
        if (child.exitCode !== null) throw Error(await new Response(child.stderr).text());
        try {
          const s = await open(this.p.api);
          s.destroy();
          return true;
        } catch {
          return false;
        }
      },
      6000,
      "server listening",
    );
  }
  async connect() {
    const peer = new Peer(await open(this.p.api));
    this.clients.push(peer);
    await peer.rpc("hello", { version: 1, token: this.secret, capabilities: ["tools"] });
    return peer;
  }
  async runnerPid(peer: Peer) {
    return (this.runner = await until(async () => (await peer.status()).runnerPid, 12000, "runner PID"));
  }
  async stopServer() {
    const c = this.child;
    if (!c) throw Error("no server");
    c.kill("SIGKILL");
    await c.exited;
    if (c.signalCode !== "SIGKILL" && process.platform !== "win32") throw Error("server was not killed");
    this.child = undefined;
  }
  async stopRunner(pid: number) {
    process.kill(pid, "SIGKILL");
    this.runner = undefined;
    await until(() => !alive(pid), 5000, "runner exit");
  }
  sql<T>(query: string) {
    const db = new Database(this.p.db, { readonly: true });
    try {
      return db.query<T, []>(query).all();
    } finally {
      db.close();
    }
  }
  async cleanup() {
    if (this.child) {
      try {
        const peer = await this.connect();
        const st = await peer.status();
        this.runner = st.runnerPid ?? this.runner;
        await peer.rpc("runner.release");
        if (st.runnerPid) await until(() => !alive(st.runnerPid!), 3500, "runner cleanup");
      } catch {
        /* a stopped test barrier must be killed */
      }
      if (this.child.exitCode === null) this.child.kill("SIGKILL");
      await this.child.exited;
    }
    this.clients.forEach((c) => c.close());
    if (this.runner && alive(this.runner)) {
      try {
        process.kill(this.runner, "SIGKILL");
      } catch {
        /* stopped */
      }
    }
    this.model.stop();
    rmSync(this.p.root, { recursive: true, force: true });
  }
}

export function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function run(fn: (lab: Lab) => Promise<void>) {
  const lab = new Lab();
  try {
    await fn(lab);
  } catch (e) {
    const log = join(lab.p.bot, "runner.log");
    if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-1600));
    throw e;
  } finally {
    await lab.cleanup();
  }
}

export function linkedRepository(options: Options, extraBranches: string[] = []) {
  const root = options.p.workspace, cwd = join(root, ".source");
  mkdirSync(cwd);
  const git = (...args: string[]) => {
    const child = Bun.spawnSync(["/usr/bin/git", ...args], {
      env: childEnv(options), cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 5000,
    });
    if (child.exitCode !== 0) throw Error(child.stderr.toString());
  };
  git("init", "-q", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-q", "--allow-empty", "-m", "fixture");
  git("branch", "topic/new");
  for (const branch of extraBranches) git("branch", branch);
  git("tag", "topic/new");
  git("tag", "topic/punct!");
  git("pack-refs", "--all");
  git("worktree", "add", "-q", "-b", "topic/loose", "../.linked");
  renameSync(join(root, ".linked/.git"), join(root, ".git"));
  git("worktree", "repair", root);
  return join(cwd, ".git");
}
