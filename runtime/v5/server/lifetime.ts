import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { releasedRunner } from "../host/endpoint.ts";
import { hasModelSource, privateFile, type Options } from "../profile.ts";
import type { Coordinator } from "./coordinator.ts";
import type { Ledger } from "./ledger.ts";
import type { SignIn } from "./sign-in.ts";

export class Lifetime {
  private timer?: ReturnType<typeof setTimeout>;
  private readonly marker: string;
  stopping: boolean;

  constructor(
    private options: Options,
    private db: Ledger,
    private coordinator: Coordinator,
    private clients: ReadonlySet<unknown>,
    private signIn: SignIn,
  ) {
    this.marker = join(options.p.bot, "stopping");
    this.stopping = privateFile(this.marker);
    process.once("SIGTERM", () => this.stop());
    this.activity();
  }

  ensureAccepting() {
    if (this.stopping) throw Error("stopping");
    if (this.signIn.publishing) throw Error("busy");
    if (!hasModelSource(this.options)) throw Error("not_configured");
    if (!this.coordinator.installed) throw Error("runner_unavailable");
  }

  stop() {
    if (!this.stopping) {
      writeFileSync(this.marker, "", { mode: 0o600, flag: "wx" });
      this.stopping = true;
      this.signIn.stop();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.drain(), 40);
    }
    return { stopping: true, active: this.db.live().length };
  }

  activity() {
    if (this.stopping && this.timer) return;
    clearTimeout(this.timer);
    if (this.stopping || !this.clients.size)
      this.timer = setTimeout(() => this.drain(), this.stopping ? 40 : this.options.idleMs);
  }

  private drain() {
    if (!this.stopping && this.clients.size) return;
    if (this.coordinator.busy || this.coordinator.hasWork || this.signIn.busy) {
      this.timer = setTimeout(() => this.drain(), this.stopping ? 150 : this.options.idleMs);
      return;
    }
    if (this.coordinator.pid) this.coordinator.release();
    const p = this.options.p;
    if (existsSync(join(p.bot, "runner.lock"))) {
      const guard = releasedRunner(p);
      if (!guard) {
        this.timer = setTimeout(() => this.drain(), 75);
        return;
      }
      guard.close();
    }
    this.db.close();
    if (this.stopping) unlinkSync(this.marker);
    process.exit(0);
  }
}
