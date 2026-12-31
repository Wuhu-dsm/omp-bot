import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { childEnv, modelArgs, type Options } from "../profile.ts";
import type { Request, PromptChip, LocalCatalog } from "../protocol.ts";
import type { Ledger } from "./ledger.ts";
import { isolatedCommand } from "../project.ts";

type Query = { before: string; prefix: string };
type Hint = Query & { suffix: string; ticket: string };
type Feedback = { ticket: string; accepted: boolean };

type Mode = "--catalog" | "--mentions" | "--predict" | "--preferences-reader";
function worker(options: Options, mode: Mode, reply: (data: { id: string; value?: unknown }) => void) {
  const env = childEnv(mode === "--predict" ? { ...options, port: 0 } : options);
  const sandbox = mode === "--mentions" ? mkdtempSync(join(options.p.temp, "mentions-")) : undefined;
  if (sandbox) env.PI_CODING_AGENT_DIR = sandbox;
  const read = mode === "--preferences-reader" ? "preferences" : mode === "--catalog";
  const command = read ? isolatedCommand(options, read) : [process.execPath];
  const proc = Bun.spawn([
    ...command, "--no-env-file", "--no-install",
    ...(read ? ["--config=" + join(options.sdkRoot, "bunfig.toml")] : []),
    join(import.meta.dir, "../runner/main.ts"), mode, ...(mode === "--predict" ? [] : modelArgs(options)),
  ], { env, cwd: options.p.home,
    stdin: "ignore", stdout: "ignore", stderr: "ignore", ipc: reply });
  if (sandbox) void proc.exited.finally(() => rmSync(sandbox, { force: true, recursive: true }));
  return proc;
}

/** One local engine per private service, with an idle lease for SDK preference reads. */
export class LocalWorker {
  private process?: ReturnType<typeof worker>;
  private jobs = new Map<string, (value?: unknown) => void>();
  private stopped?: Promise<unknown>;
  private idle?: ReturnType<typeof setTimeout>;
  private generation = 0;
  constructor(protected options: Options, private mode: Mode, private timeout = 10000) {}

  protected async request<T>(job: object): Promise<T> {
    clearTimeout(this.idle);
    if (this.stopped) {
      const generation = this.generation;
      await this.stopped;
      if (generation !== this.generation) throw Error("disconnected");
    }
    if (!this.process) {
      const child = worker(this.options, this.mode, ({ id, value }) => {
        const done = this.jobs.get(id);
        if (!done) return;
        done(value);
        if (this.mode === "--preferences-reader" && this.process === child && !this.stopped && !this.jobs.size)
          this.idle = setTimeout(() => this.close(), this.options.idleMs).unref();
      });
      this.process = child;
      void child.exited.then(() => {
        if (this.process === child) {
          clearTimeout(this.idle);
          this.process = undefined;
        }
        for (const end of this.jobs.values()) end();
      });
    }
    const child = this.process;
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const preferences = this.mode === "--preferences-reader";
      const timer = setTimeout(() => {
        if (preferences) this.close();
        this.jobs.get(id)?.();
      }, this.timeout);
      this.jobs.set(id, (value) => {
        this.jobs.delete(id);
        clearTimeout(timer);
        if (value === undefined) reject(Error(preferences ? "unavailable" : "runner_unavailable"));
        else resolve(value as T);
      });
      try { child.send({ id, ...job }); }
      catch {
        if (preferences) this.close();
        this.jobs.get(id)?.();
      }
    });
  }

  stop(last: boolean) {
    if (!last) return;
    this.generation++;
    this.close();
  }

  private close() {
    clearTimeout(this.idle);
    const child = this.process;
    if (!child || this.stopped) return;
    this.stopped = child.exited.finally(() => { this.stopped = undefined; });
    if (this.mode === "--preferences-reader") child.kill("SIGKILL");
    else child.disconnect();
  }
}

export class Predictions extends LocalWorker {
  private hints = new Map<object, Hint>();
  private localUsers = new Set<object>();
  constructor(options: Options) { super(options, "--predict", 4000); }
  invalidate(owner: object) {
    this.hints.delete(owner);
  }
  release(owner: object) {
    this.invalidate(owner);
    if (this.localUsers.delete(owner)) this.stop(!this.localUsers.size);
  }

  async complete(owner: object, query: Query, continuation?: string | Promise<string | undefined>) {
    const id = randomUUID();
    const pending = { ...query, ticket: id, suffix: "" };
    this.hints.set(owner, pending);
    if (continuation === undefined) this.localUsers.add(owner);
    const suffix = await (continuation ?? this.request<string>(query));
    if (!suffix || this.hints.get(owner) !== pending) return {};
    pending.suffix = suffix;
    return { ticket: id, suffix };
  }

  async feedback(owner: object, { ticket, accepted }: Feedback) {
    const hint = this.hints.get(owner);
    if (hint?.ticket !== ticket || !hint.suffix) return { saved: false };
    this.hints.delete(owner);
    if (!hint.prefix) return { saved: true };
    await this.request({ before: hint.before, prefix: hint.prefix, suffix: hint.suffix, accepted });
    return { saved: true };
  }
}

type Lookup = Extract<Request, { method: "editor.mentions" }>["params"];
type Page = {
  scope: string;
  typed?: string;
  items: { kind: string; value: string; path?: string; directory: boolean }[];
  protection?: { input: string; id: string };
};

export class Mentions extends LocalWorker {
  constructor(options: Options, private ledger: Ledger) { super(options, "--mentions"); }

  async search({ sessions, conversation: _, ...query }: Lookup, resources?: LocalCatalog) {
    const bound = sessions.flatMap(({ conversation, title }) => {
      const sdk = this.ledger.chatReference(conversation);
      return sdk ? [{ sdk, title }] : [];
    });
    const page = await this.request<Page>({ ...query, sessions: bound, resources });
    return { ...page, generation: resources?.generation, items: page.items.map(({ path: _, ...item }) => item) };
  }

  async names(scope: "file" | "git" | "chat", query: string) {
    const sdk = scope === "chat" ? this.ledger.chatReference(query) : undefined;
    if (!sdk && scope === "chat") return { items: [] };
    const page = await this.request<Page>({ scope, query: sdk ? "" : query, token: "@",
      sessions: sdk ? [{ sdk, title: "会话" }] : [], aliases: [] });
    return { items: page.items.filter(item => !item.directory).map(item => item.path ?? item.value) };
  }

  async verify(text: string, chips?: PromptChip[], resources?: LocalCatalog) {
    const verify = chips?.flatMap(({ offset, length, reference: ref }) =>
      ref ?
        [{ ...ref, value: text.slice(offset, offset + length) }] : []);
    if (verify?.length && !await this.request<boolean>({ verify, sessions: [], aliases: [], resources }))
      throw Error("attachment_unavailable");
  }
}
