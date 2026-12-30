import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { childEnv, configuredModel, type Options } from "../profile.ts";
import type { Request, PromptChip } from "../protocol.ts";
import type { Ledger } from "./ledger.ts";

type Query = { before: string; prefix: string };
type Hint = Query & { suffix: string; ticket: string };
type Feedback = { ticket: string; accepted: boolean };

function worker(options: Options, mode: string, reply: (data: { id: string; value?: unknown }) => void) {
  const env = childEnv({ ...options, port: 0 });
  const sandbox = mode === "--mentions" ? mkdtempSync(join(options.p.temp, "mentions-")) : undefined;
  if (sandbox) env.PI_CODING_AGENT_DIR = sandbox;
  const proc = Bun.spawn([
    process.execPath, "--no-env-file", "--no-install",
    join(import.meta.dir, "../runner/main.ts"), mode,
  ], { env, cwd: options.p.home,
    stdin: "ignore", stdout: "ignore", stderr: "ignore", ipc: reply });
  if (sandbox) void proc.exited.finally(() => rmSync(sandbox, { force: true, recursive: true }));
  return proc;
}

/** One local engine per private service. Its IPC connection is the lifetime of the lease. */
class LocalWorker {
  private process?: ReturnType<typeof worker>;
  private jobs = new Map<string, (value?: unknown) => void>();
  private stopped?: Promise<unknown>;
  constructor(protected options: Options, private mode: string) {}

  protected async request<T>(job: object): Promise<T> {
    if (this.stopped) await this.stopped;
    if (!this.process) {
      const child = worker(this.options, this.mode, ({ id, value }) => this.jobs.get(id)?.(value));
      this.process = child;
      void child.exited.then(() => {
        if (this.process === child) this.process = undefined;
        for (const end of this.jobs.values()) end();
      });
    }
    const child = this.process;
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => this.jobs.get(id)?.(), this.mode === "--predict" ? 4000 : 10000);
      this.jobs.set(id, (value) => {
        this.jobs.delete(id);
        clearTimeout(timer);
        if (value === undefined) reject(Error("runner_unavailable"));
        else resolve(value as T);
      });
      try { child.send({ id, ...job }); }
      catch { this.jobs.get(id)?.(); }
    });
  }

  stop(last: boolean) {
    const child = this.process;
    if (!last || !child || this.stopped) return;
    this.stopped = child.exited.finally(() => { this.stopped = undefined; });
    child.disconnect();
  }
}

export class Predictions extends LocalWorker {
  private hints = new Map<object, Hint>();
  constructor(options: Options) { super(options, "--predict"); }
  release(owner: object, last: boolean) {
    this.hints.delete(owner);
    this.stop(last);
  }

  async complete(owner: object, query: Query, continuation?: string) {
    const id = randomUUID();
    const pending = { ...query, ticket: id, suffix: "" };
    this.hints.set(owner, pending);
    const suffix = continuation ?? await this.request<string>(query);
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

  private get model() {
    if (!configuredModel(this.options)) return;
    return this.options.kimi ? { kimiPro: this.options.kimiPro } : { port: this.options.port };
  }

  async search({ sessions, ...query }: Lookup) {
    const bound = sessions.flatMap(({ conversation, title }) => {
      const sdk = this.ledger.chatReference(conversation);
      return sdk ? [{ sdk, title }] : [];
    });
    const page = await this.request<Page>({ ...query, sessions: bound, model: this.model });
    return { ...page, items: page.items.map(({ path: _, ...item }) => item) };
  }

  async names(scope: "file" | "git" | "chat", query: string) {
    const sdk = scope === "chat" ? this.ledger.chatReference(query) : undefined;
    if (!sdk && scope === "chat") return { items: [] };
    const page = await this.request<Page>({ scope, query: sdk ? "" : query, token: "@",
      sessions: sdk ? [{ sdk, title: "会话" }] : [], aliases: [] });
    return { items: page.items.filter(item => !item.directory).map(item => item.path ?? item.value) };
  }

  async verify(text: string, chips?: PromptChip[]) {
    const verify = chips?.flatMap(({ offset, length, reference: ref }) =>
      ref ?
        [{ ...ref, value: text.slice(offset, offset + length) }] : []);
    if (verify?.length && !await this.request<boolean>({ model: this.model, verify, sessions: [], aliases: [] }))
      throw Error("attachment_unavailable");
  }
}
