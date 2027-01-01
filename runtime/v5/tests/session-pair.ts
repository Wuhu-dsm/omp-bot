import { expect } from "bun:test";
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profile, type Profile } from "../profile.ts";
import { alive, until, type Peer } from "./fixture.ts";
import { attach, instance, stopPrivateService, streamReply, withPrivateProfile, type FixtureOptions } from "./host.ts";
import { pasteImage } from "./input-pty.ts";
import { approveCalls, chooseEffort, seed, interceptProject, changes, observeWorkspace, type Live, type Script, type Step } from "./project-pair.ts";
import { openTUI } from "./tui.ts";
import { lastStop } from "./paired.ts";
import { windowCase } from "./shell.ts";
import { callTools, startProject } from "./tool-scenario.ts";

type Shake = { marker?: unknown; ops?: { entryId: string; kind: string }[];
  anchor?: { entryId: string; tokensRemoved?: number; contextSnapshot?: unknown } };
export type SessionRow = Live["rows"][number] & { data?: Shake; summary?: string; firstKeptEntryId?: string; fromId?: string;
  attribution?: string; content?: unknown; display?: boolean;
  details?: { readFiles?: string[]; prompt?: string; args?: string; name?: string; path?: string; lineCount?: number };
  purpose?: string; model?: string; provider?: string; usage?: unknown; stopReason?: string;
  method?: string; tokensBefore?: number; tokensAfter?: number; };
type Window = NonNullable<Live["view"]> & { decisions: { call: string; allow: boolean }[] };
type Wire = Live["requests"][number];
type Control = {
  pid: number; command: string; typed: string; visible: boolean; run: string; conversation: string;
  state: string; code: string; version: string; reply: string; queued: string;
};
type OptionsControl = { target?: string; prompt?: string; summarize?: boolean; interrupt?: boolean };
export type Action = Step & { command?: "/new"; overflow?: boolean; approvalIds?: string[]; expanded?: string };
export const thresholdConfig = "compaction:\n  enabled: true\n  asyncEnabled: false\n  idleEnabled: false\n" +
  "  thresholdTokens: 8192\n  keepRecentTokens: 64\n";
export type Plan = Omit<Script, "steps" | "inspect"> & {
  steps: Action[];
  alignProjectPaths?: boolean;
  recall?: (req: Request, p: Profile) => Promise<Response>;
  answer?: (request: Wire, n: number, lane: Live["lane"], p: Profile, signal: AbortSignal) => Promise<Response> | Response;
};
type TTY = Awaited<ReturnType<typeof openTUI>>;
type ApprovalDriver = { tui(tty: TTY): Promise<void>; ipc(peer: Peer): Promise<void> };
const historyTypes = new Set(["message", "compaction", "reset_boundary", "branch_summary"]);
function skillEntry(row: SessionRow) {
  return row.type === "custom_message" && row.customType === "skill-prompt" && row.attribution === "user";
}

export function readSessions(p: Profile) {
  return readdirSync(p.sessions).filter(f => f.endsWith(".jsonl")).map(f => {
    const path = join(p.sessions, f);
    const bytes = readFileSync(path, "utf8");
    expect(bytes.includes("isolated-placeholder")).toBe(false);
    const rows: SessionRow[] = bytes.trimEnd().split("\n").map(line => JSON.parse(line));
    const heads = rows.filter(row => row.type === "session");
    expect(heads).toHaveLength(1);
    expect(realpathSync(heads[0]!.cwd!)).toBe(p.workspace);
    return { path, rows, id: heads[0]!.id };
  });
}

function pathHistory(rows: SessionRow[]) {
  // The product records its own authorizations, while the TUI saves its UI preferences.
  // Validate every physical edge, then compare message ancestry across those private nodes.
  const parent = new Map<string | null, number | null>([[null, null]]);
  const history: unknown[] = [], billing: unknown[] = [];
  for (const row of rows) {
    if (row.type === "session" || row.type === "title") continue;
    if (!row.id || parent.has(row.id) || !parent.has(row.parentId)) throw Error("broken journal graph");
    const origin = parent.get(row.parentId)!;
    if (row.type === "model_usage") {
      const { purpose, model, provider, usage, stopReason } = row;
      billing.push({ parent: origin, purpose, model, provider, usage, stopReason });
    }
    if (!historyTypes.has(row.type) && row.customType !== "shake-delta-v1" && !skillEntry(row)) {
      parent.set(row.id, origin);
      continue;
    }
    parent.set(row.id, history.length);
    const { role, content, stopReason, model, provider, toolCallId, isError } = row.message ?? {};
    // Streaming duration is measured independently by each SDK process.
    const body = Array.isArray(content) ? content.map(block => {
      if (block.type !== "thinking") return block;
      const { duration: _duration, ...value } = block as typeof block & { duration?: number };
      return value;
    }) : content;
    history.push({ parent: origin, type: row.type, summary: row.summary, role, content: body, stopReason,
      model, provider, toolCallId, isError,
      ...(skillEntry(row) && { skill: row.customType, attribution: row.attribution, display: row.display,
        details: row.details, content: row.content }),
      ...(row.customType === "shake-delta-v1" && {
        marker: row.data?.marker,
        ops: row.data?.ops?.map(({ entryId, ...op }) => ({ ...op, target: parent.get(entryId) })),
        anchor: row.data?.anchor && { ...row.data.anchor, entryId: parent.get(row.data.anchor.entryId) },
      }),
      ...(row.type === "compaction" && { method: row.method, details: row.details,
        tokensBefore: row.tokensBefore, tokensAfter: row.tokensAfter }),
      ...(row.fromId && { from: parent.get(row.fromId) }),
      ...(row.firstKeptEntryId && { kept: parent.get(row.firstKeptEntryId) }) });
  }
  return { history, billing };
}

export class SessionRun {
  private tty?: TTY;
  private ipc?: { peer: Peer; conversation: string };
  private config?: string;
  private draft: string[] = [];
  private events: unknown[] = [];
  private controls: { at: number; command: string; state: string }[] = [];
  private upkeep: string[] = [];
  private entries: number[] = [];
  private runs: string[] = [];
  readonly sessions = new Map<string, string>();
  constructor(readonly lane: Live["lane"], readonly options: FixtureOptions, readonly plan: Plan, readonly requests: Wire[]) {}
  get p() { return this.options.p; }
  get root() { return this.p.root; }

  smallWindow = false;
  async open(resume?: { name: string; reply: string }, smallWindow = false,
             flags = this.plan.flags ?? []) {
    this.smallWindow = smallWindow;
    if (this.lane === "desktop") {
      await startProject(this.options);
      return;
    }
    const id = resume && this.sessions.get(resume.name);
    const previous = id ? readSessions(this.p).find(row => row.id === id) : undefined;
    if (resume && !previous) throw Error("resume target missing");
    const extra = previous ? ["--session", previous.path] : [];
    this.tty = await openTUI(this.options, this.config!, [
      ...flags, ...extra, ...smallWindow ? ["--provider", "openai", "--model", "gpt-4"] : [],
    ]);
    if (resume) {
      // The model bar and typed text can paint while the SDK still disables
      // submission. Wait for the caller's retained reply on the resumed branch.
      expect(previous!.rows.filter(row => row.message?.role === "assistant" &&
        row.message.content.some(b => b.type === "text" && b.text === resume.reply))).toHaveLength(1);
      expect(await this.tty.paint(resume.reply, "resumed transcript")).toBe(resume.reply);
    }
    if (smallWindow) await this.tty.paint("8.2K", "narrow context active");
    this.entries.push(this.tty.pid);
  }

  async release() {
    this.closeIPC();
    if (this.tty) {
      const tty = this.tty;
      this.tty = undefined;
      await tty.close();
      expect(alive(tty.pid)).toBeFalse();
      expect(existsSync(this.p.db)).toBeFalse();
    } else if (existsSync(this.p.api)) {
      const runner = instance(this.options, "runner").pid;
      await stopPrivateService(this.options);
      await until(() => !alive(runner), 9000, "release project writer");
    }
  }

  async start(address: URL) {
    if (this.lane === "tui") this.config = interceptProject(this.options, address);
    await this.open();
  }

  async cleanup() {
    this.closeIPC();
    if (this.tty) await this.tty.dispose();
    if (existsSync(this.p.api)) await stopPrivateService(this.options);
  }

  private closeIPC() {
    this.ipc?.peer.close();
    this.ipc = undefined;
  }

  async type(prompt: string, image?: string) {
    const tty = this.tty!;
    tty.clear();
    tty.write(prompt);
    // TUI turns a known skill into a chip. Keep the visible argument here
    // and require the full original user command in the committed SDK row.
    const received = await tty.paint(prompt.match(/^\/skill:\S+ (.+)$/)?.[1] ?? prompt, "editor input");
    if (image) {
      const png = readFileSync(join(this.root, image));
      await pasteImage(tty, png);
      await tty.paint(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), "attached picture");
    }
    tty.clear();
    tty.write("\r");
    return received;
  }

  async control(command: string, options: OptionsControl = {}) {
    writeFileSync(join(this.root, "action.json"), JSON.stringify({ conversation: "a", command, ...options }));
    const view = await windowCase<Control>("session-control", this.root);
    expect(view.visible).toBeFalse();
    expect(new Set([view.pid, instance(this.options).pid, instance(this.options, "runner").pid]).size).toBe(3);
    expect(view.command).toBe(command);
    expect(view.version).toBeTruthy();
    expect(view.state).toBe(options.interrupt ? "cancelled" : "completed");
    this.entries.push(view.pid);
    return view;
  }

  async consumeInput(command: string, notice: string) {
    const at = this.requests.length;
    if (this.tty) {
      const entered = await this.type(command);
      expect(await this.tty.paint(notice, "consumed input")).toBe(notice);
      this.controls.push({ at, command: entered, state: "cancelled" });
    } else {
      writeFileSync(join(this.root, "input.json"), JSON.stringify([command]));
      const view = await windowCase<{ pid: number; input: string; state: string }>("input-cancel-review", this.root);
      expect(new Set([view.pid, instance(this.options).pid, instance(this.options, "runner").pid]).size).toBe(3);
      expect(view.input).toBe(command);
      expect(view.state).toBe("cancelled");
      this.entries.push(view.pid);
      this.controls.push({ at, command: view.input, state: view.state });
    }
    expect(this.requests).toHaveLength(at);
  }

  async manage(command: string, message: string, codes: string[], options: OptionsControl = {}) {
    const at = this.requests.length;
    if (this.tty) {
      const entered = await this.type(command);
      await this.tty.paint(message, command);
      this.controls.push({ at, command: entered, state: "completed" });
    } else {
      const view = await this.control(command, options);
      expect(view.conversation).toBe("a");
      expect(codes).toContain(view.code);
      this.upkeep.push(view.run);
      this.controls.push({ at, command: view.command, state: view.state });
    }
  }

  async checkout(target: SessionRow, summarize: boolean) {
    const label = target.message!.content.find(block => block.type === "text")!.text!;
    const at = this.requests.length;
    const rows = this.history(), before = rows.filter(row => row.type !== "title");
    const index = rows.filter(r => r.message).findIndex(r => r.id === target.id);
    expect(index).toBeGreaterThan(0);
    let entered: string, state: string;
    if (this.tty) {
      const tty = this.tty;
      entered = await this.type("/tree");
      await tty.paint("Session Tree");
      tty.clear();
      tty.write(label);
      // The first tree shows the entry list. After a fork the SDK starts on its branch graph.
      await until(() => ["assistant: ", "→ "].some(prefix => tty.screen().includes(prefix + label)),
        17000, "focused historical answer");
      await tty.paint("Search: " + label);
      tty.clear();
      tty.write(summarize ? "\x1b[13;2u" : "\r");
      if (summarize) {
        await tty.paint("Summarizing branch", "summary in progress");
        writeFileSync(join(this.root, "seen-summary"), "");
        await tty.paint("branch ·", "summary committed");
      }
      await tty.paint(label, "restored response");
      state = "completed";
    } else {
      const owner = await attach(this.options, "a", ["desktop", "sessionActions"]);
      let version: string;
      try { version = (await owner.rpc<{version:string}>("sessions.snapshot", {conversation: "a"})).version; }
      finally { owner.close(); }
      const view = await this.control("/tree", { target: target.id, summarize });
      entered = view.command;
      state = view.state;
      const proof = this.history().filter(r => r.customType === "omp-bot.v5.checkout").at(-1);
      expect(proof?.data).toMatchObject({ answer: target.id, id: view.run });
      const next = await attach(this.options, "a", ["desktop", "sessionActions"]);
      try {
        await expect(next.rpc("sessions.checkout", { conversation: "a", target: target.id,
          version, request: crypto.randomUUID() })).rejects.toThrow("stale_version");
      } finally { next.close(); }
    }
    this.controls.push({ at, command: entered + ":" + index + ":" + summarize, state });
    expect(this.requests.length - at).toBe(summarize ? 1 : 0);
    const current = this.history().filter(row => row.type !== "title");
    expect(current.slice(0, before.length)).toEqual(before);
    const added = current.slice(before.length).filter(r => r.type === "branch_summary");
    expect(added).toHaveLength(summarize ? 1 : 0);
    if (summarize) expect(added[0]).toMatchObject({ parentId: target.id, fromId: target.id });
    return added[0];
  }

  async ask(index: number, approval?: ApprovalDriver) {
    const step = this.plan.steps[index]!;
    const { prompt, conversation = "a", image, model, effort, reply } = step;
    const offset = this.requests.length;
    if (this.tty) {
      if (step.command === "/new") {
        const entered = await this.newSession();
        this.controls.push({ at: offset, command: entered!, state: "completed" });
      }
      if (effort) await chooseEffort(this.tty, effort, this.requests[0]?.body.output_config?.effort);
      this.draft.push(await this.type(prompt, image));
      if (approval) await approval.tui(this.tty);
      else await approveCalls(this.tty, step.approvals);
      if (step.overflow) await this.tty.paint("Context overflow detected", "overflow reason");
      this.events.push(await this.tty.paint(reply, "live reply " + index));
    } else if (approval) {
      try {
        if (this.ipc?.conversation !== conversation) {
          this.closeIPC();
          const peer = await attach(this.options, conversation, ["desktop", "tools", "models"]);
          this.ipc = { peer, conversation };
          expect((await peer.rpc<{ model: string }>("models.list", { conversation }, 15000)).model).toBeTruthy();
        }
        const peer = this.ipc.peer;
        const run = await peer.rpc<{ id: string }>("runs.submit",
          { text: prompt, conversation, request: crypto.randomUUID() }, 15000);
        await approval.ipc(peer);
        await peer.wait(run.id);
        const output = (await peer.page(conversation)).items.at(-1);
        expect(output).toMatchObject({ role: "assistant", text: reply });
        this.runs.push(run.id);
        this.entries.push(instance(this.options).pid);
        this.draft.push(prompt);
        this.events.push(output!.text);
      } catch (cause) {
        const log = join(this.p.bot, "runner.log");
        if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-1600));
        throw Error("Desktop IPC approval step " + (index + 1) + " in conversation " + conversation, { cause });
      }
    } else if (step.command === "/new") {
      const view = await this.control(step.command, { prompt });
      expect(view.typed).toBe(prompt);
      expect(view.reply).toBe(reply);
      expect(view.conversation).not.toBe("a");
      this.controls.push({ at: offset, command: view.command, state: view.state });
      this.runs.push(view.run);
      this.draft.push(view.typed);
      this.events.push(view.reply);
    } else {
      writeFileSync(join(this.root, "steps.json"), JSON.stringify([{ prompt, conversation, model, effort, image,
        approvals: step.approvals, overflow: step.overflow, smallWindow: this.smallWindow }]));
      const view = await windowCase<Window>("paired", this.root);
      expect(view.visible).toBeFalse();
      expect(new Set([view.pid, instance(this.options).pid, instance(this.options, "runner").pid]).size).toBe(3);
      if (step.approvalIds) {
        expect(step.approvals).toHaveLength(step.approvalIds.length);
        expect(view.decisions).toEqual(step.approvalIds.map((call, i) => ({ call, allow: step.approvals![i]! })));
      }
      expect(view.drafts).toEqual([prompt]);
      expect(view.replies).toEqual([reply]);
      expect(view.runs.length).toBe(1);
      this.runs.push(view.runs[0]!);
      this.entries.push(view.pid);
      this.draft.push(view.drafts[0]!);
      this.events.push(view.replies[0]!);
    }
    const wire = this.requests.slice(offset);
    expect(wire.length).toBeGreaterThan(0);
    const actual = wire[0]!.body;
    if (!this.sessions.has(conversation)) {
      const id = JSON.parse(actual.metadata.user_id).session_id;
      expect(typeof id).toBe("string");
      expect([...this.sessions.values()]).not.toContain(id);
      this.sessions.set(conversation, id);
    }
    // Slash commands carry the typed text in draft/history but send an SDK
    // expansion. Assert its independently seeded body on the actual wire.
    if (step.expanded !== undefined) {
      expect(prompt.startsWith("/")).toBe(true);
      expect(step.expanded.length).toBeGreaterThan(0);
      if (prompt.startsWith("/skill:")) {
        const saved = await until(() => this.history(conversation).find(row =>
          skillEntry(row) && row.details?.prompt === prompt), 6000, "committed skill command");
        expect(saved.display).toBe(true);
        if (this.tty) {
          expect(this.draft.at(-1)).toBe(saved.details?.args);
          this.draft[this.draft.length - 1] = saved.details!.prompt!;
        }
      }
    }
    expect(JSON.stringify((this.smallWindow ? actual.input! : actual.messages).at(-1))).toContain(step.expanded ?? prompt);
    for (const turn of wire) expect(JSON.stringify(turn.body).includes("omp-bot.v5.")).toBeFalse();
    return wire;
  }

  async interrupt(command: string, follow?: number) {
    const step = follow !== undefined ? this.plan.steps[follow] : undefined;
    const signal = join(this.root, "in-progress");
    rmSync(signal, { force: true });
    const at = this.requests.length;
    const cuts = this.history().filter(row => row.type === "compaction");
    if (this.tty) {
      const tty = this.tty, entered = await this.type(command);
      const handoff = command.startsWith("/handoff");
      await tty.paint(handoff ? "Handing off" : "Soft compacting", command + " in progress");
      await until(() => existsSync(signal), 9500, command + " awaiting provider");
      if (step) {
        this.draft.push(await this.type(step.prompt));
        await tty.paint("Queued message for after compaction");
      }
      tty.clear();
      tty.write("\x1b");
      await tty.paint(handoff ? "Handoff cancelled" : "Soft compaction cancelled");
      this.controls.push({ at, command: entered, state: "cancelled" });
      if (step) this.events.push(await tty.paint(step.reply, "dispatch pending message"));
    } else {
      const view = await this.control(command, { interrupt: true, prompt: step?.prompt });
      this.controls.push({ at, command: view.command, state: view.state });
      expect(view.code).not.toMatch(/complete/);
      if (step) {
        expect(view.queued).toBeTruthy();
        expect(view.reply).toBe(step.reply);
        expect(view.typed).toBe(step.prompt);
        this.draft.push(view.typed);
        this.events.push(view.reply);
        this.runs.push(view.queued);
      } else expect(view.queued).toBe("");
    }
    expect(this.history().filter(row => row.type === "compaction")).toEqual(cuts);
  }

  async newSession() {
    if (this.tty) {
      const action = await this.type("/new");
      await this.tty.paint("workspace", "empty session");
      return action;
    }
  }

  history(name = "a") {
    const id = this.sessions.get(name);
    if (!id) throw Error("session was never observed");
    const file = readSessions(this.p).find(row => row.id === id);
    if (!file) throw Error("session file missing");
    return file.rows;
  }

  finish(fixture: unknown, before: Map<string, string>): Live {
    const { lane, requests } = this;
    expect(requests.length).toBeGreaterThan(0);
    expect(this.draft).toEqual(this.plan.steps.map(s => s.prompt));
    expect(this.events).toEqual(this.plan.steps.map(s => s.reply));
    expect(readSessions(this.p)).toHaveLength(this.sessions.size);
    const histories = [...this.sessions.keys()].map(name => this.history(name));
    const rows = histories.flat(), receipts = rows.filter(r => r.customType === "omp-bot.v5.completed");
    expect(receipts.map(r => r.data?.id).sort()).toEqual([...this.runs].sort());
    expect(rows.filter(r => r.customType === "omp-bot.v5.maintenance").map(r => r.data?.id)).toEqual(this.upkeep);
    expect(rows.filter(r => r.message?.role === "user" || skillEntry(r))).toHaveLength(this.plan.steps.length);
    for (const { reply } of this.plan.steps) {
      expect(rows.filter(r => r.message?.role === "assistant" &&
        r.message.content.some(b => b.type === "text" && b.text === reply))).toHaveLength(1);
    }
    const effects = changes(before, observeWorkspace(this.p.workspace));
    return { lane, pid: this.entries[0]!, roots: [this.root], fixture, input: [this.draft, this.controls], requests,
      events: [...this.events, ...this.controls], effects, session: this.sessions.get("a")!, history: histories.map(pathHistory), rows,
      stops: histories.filter(group => group.some(row => row.message)).map(lastStop) };
  }
}

async function lane(lane: Live["lane"], plan: Plan, act: (run: SessionRun) => Promise<void>, parent?: FixtureOptions) {
  async function exercise(base: FixtureOptions) {
    const requests: Wire[] = [];
    const rounds = plan.steps.flatMap(s => [...(s.calls ?? []).map(calls => ({ reply: s.reply, calls })),
      { reply: s.reply, calls: undefined }]);
    let failure = "";
    const server = Bun.serve({
      hostname: "127.0.0.1", port: 0, idleTimeout: 40,
      async fetch(req) {
        const deny = (message: string) => { failure ||= message; return new Response("", { status: 403 }); };
        if (plan.recall && new URL(req.url).pathname.startsWith("/v1/default/banks/")) {
          try { return await plan.recall(req, base.p); }
          catch { return deny("invalid memory access"); }
        }
        const source = req.headers.get("source");
        const endpoint = run.smallWindow ? "https://api.openai.com/v1/responses" : "https://api.kimi.com/coding/v1/messages";
        if (req.method !== "POST" || source !== endpoint ||
            new URL(req.url).pathname !== (run.smallWindow ? "/v1/responses" : "/v1/messages") || req.headers.has("authorization") ||
            req.headers.has("x-api-key")) return deny("unexpected endpoint or credentials");
        const raw = await req.text();
        const index = requests.length, round = rounds[index];
        if ((!round && !plan.answer) || index >= 32 || raw.includes("isolated-placeholder")) return deny("unexpected turn");
        const body = JSON.parse(raw) as Wire["body"];
        if (!(run.smallWindow ? body.input : body.messages)?.length || !body.stream || !body.model) return deny("missing request");
        const request = { source, body, calls: round?.calls };
        requests.push(request);
        if (plan.answer) return plan.answer(request, index, lane, base.p, req.signal);
        return round!.calls ? callTools(...round!.calls) : streamReply(round!.reply);
      },
    });
    const options = { ...base, port: server.port!, idleMs: 90000 };
    const run = new SessionRun(lane, options, plan, requests);
    try {
      const files = seed(options, plan);
      await plan.prepare?.(options.p, lane);
      await plan.before?.(options, lane);
      const before = observeWorkspace(options.p.workspace);
      await run.start(server.url);
      await act(run);
      await run.release();
      if (failure) throw Error(failure);
      return run.finish({ files, before: [...before], steps: plan.steps }, before);
    } catch (error) {
      if (failure) throw Error(lane + " " + failure);
      throw error;
    } finally {
      // On a failed assertion, retire any held synthetic responses before asking the service to drain.
      server.stop(true);
      await run.cleanup();
    }
  }
  if (!parent) return withPrivateProfile(exercise);
  // getProjectDir() spells /private/tmp as /tmp. The random parent is
  // common so the model tokenizer sees the same random fragment. The two
  // profiles, homes, workspaces, sessions and service endpoints are disjoint.
  const subdirectory = lane === "tui" && process.platform === "darwin" ? "project/profile" : "profile";
  return exercise({ ...parent, p: profile(join(parent.p.root, subdirectory)) });
}

export async function sessionPair(plan: Plan, act: (run: SessionRun) => Promise<void>) {
  const run = (parent?: FixtureOptions) => Promise.allSettled([lane("tui", plan, act, parent), lane("desktop", plan, act, parent)]);
  if (plan.alignProjectPaths && process.platform === "darwin")
    expect(realpathSync("/tmp")).toBe(realpathSync("/private/tmp"));
  const [t, d] = plan.alignProjectPaths ? await withPrivateProfile(run) : await run();
  if (t.status === "rejected" && d.status === "rejected")
    throw new AggregateError([t.reason, d.reason], "both session entries failed");
  if (t.status === "rejected") throw t.reason;
  if (d.status === "rejected") throw d.reason;
  expect(t.value.session).not.toEqual(d.value.session);
  return [t.value, d.value] as const;
}
