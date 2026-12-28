import { randomUUID } from "node:crypto";
import { readdir, realpath, lstat } from "node:fs/promises";
import { join } from "node:path";
import { childEnv, type Options } from "../profile.ts";

// Names only, never file contents. Search cannot supply a filesystem path.
export async function references(root: string, query: string, git: boolean) {
  if (query.includes("..") || query.startsWith("/")) return [];
  const start = git ? join(root, ".git", "refs") : root;
  if ((await realpath(start).catch(() => null)) !== start) return [];
  const queue = [""];
  const items: string[] = [];
  for (let i = 0; i < queue.length && i < 64 && items.length < 60; i++) {
    const dir = queue[i]!, path = join(start, dir);
    if ((await realpath(path).catch(() => null)) !== path) continue;
    const children = await readdir(path, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      if (items.length >= 60) break;
      if (child.name.startsWith(".") || /[\x00-\x1f"\\]/.test(child.name)) continue;
      const name = join(dir, child.name);
      if (name.length > 512) continue;
      if (child.isDirectory() && child.name !== "node_modules" && queue.length < 64) queue.push(name);
      if (!child.isFile() || !name.toLowerCase().includes(query.toLowerCase())) continue;
      const st = await lstat(join(start, name)).catch(() => null);
      if (st?.isFile() && st.nlink === 1) items.push(name);
    }
  }
  return items.sort();
}

type Query = { before: string; prefix: string };
type Hint = Query & { suffix: string; ticket: string };
type Feedback = { ticket: string; accepted: boolean };
type Job = Query & { suffix?: string; accepted?: boolean };

function worker(options: Options, reply: (data: { id: string; value?: string }) => void) {
  return Bun.spawn([
    process.execPath, "--no-env-file", "--no-install",
    join(import.meta.dir, "../runner/main.ts"), "--predict",
  ], { env: childEnv({ ...options, port: 0, kimi: undefined }), cwd: options.p.home,
    stdin: "ignore", stdout: "ignore", stderr: "ignore", ipc: reply });
}

/** One local engine per private service. Its IPC connection is the lifetime of the lease. */
export class Predictions {
  private process?: ReturnType<typeof worker>;
  private jobs = new Map<string, (value?: string) => void>();
  private hints = new Map<object, Hint>();
  private stopped?: Promise<unknown>;
  constructor(private options: Options) {}

  private async request(job: Job): Promise<string> {
    if (this.stopped) await this.stopped;
    if (!this.process) {
      const child = worker(this.options, ({ id, value }) => this.jobs.get(id)?.(value));
      this.process = child;
      void child.exited.then(() => {
        if (this.process === child) this.process = undefined;
        for (const end of this.jobs.values()) end();
      });
    }
    const child = this.process;
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => this.jobs.get(id)?.(), 4000);
      this.jobs.set(id, (value) => {
        this.jobs.delete(id);
        clearTimeout(timer);
        if (value === undefined) reject(Error("runner_unavailable"));
        else resolve(value);
      });
      try { child.send({ id, ...job }); }
      catch { this.jobs.get(id)?.(); }
    });
  }

  async complete(owner: object, query: Query, continuation?: string) {
    const id = randomUUID();
    const pending = { ...query, ticket: id, suffix: "" };
    this.hints.set(owner, pending);
    const suffix = continuation ?? await this.request(query);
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

  release(owner: object, last: boolean) {
    this.hints.delete(owner);
    const child = this.process;
    if (!last || !child || this.stopped) return;
    this.stopped = child.exited.finally(() => { this.stopped = undefined; });
    child.disconnect();
  }
}
