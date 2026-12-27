import { canSelect } from "./entry.ts";
import { readFileSync, mkdirSync, realpathSync, lstatSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  completeType,
  checkoutType,
  project,
  sessionPath,
  current,
  indexThreshold,
  type Binding,
  type Marker,
} from "./history.ts";

// Deliberately narrow host ABI. The pinned upstream package exports TS sources and
// uses its own loaders. Check the version and exercise these calls with the real package.
type Entry = {
  id: string;
  type: string;
  customType?: string;
  data?: unknown;
  message?: { role: string; stopReason?: string };
};
type Store = {
  getSessionId(): string;
  getSessionFile(): string | undefined;
  ensureOnDisk(): Promise<void>;
  getBranch(): Entry[];
  getEntry(id: string): Entry | undefined;
  getLeafId(): string | null;
  flush(): Promise<void>;
  close(): Promise<void>;
  appendCustomEntry(name: string, data?: Marker): string;
  onPersistenceNotice(cb: () => void): () => void;
  onPersistenceError(cb: () => void): () => void;
};
type Event = { type: string; assistantMessageEvent?: { type: string; delta: string } };
type Agent = {
  subscribe(cb: (event: Event) => void): () => void;
  prompt(
    text: string,
    options: { runCommands: false; expandPromptTemplates: false; throwOnDrop: true },
  ): Promise<void>;
  navigateTree(
    id: string,
    options: { summarize: false; requireIdle: true },
  ): Promise<{ cancelled: boolean }>;
  waitForRunEnd(): Promise<void>;
  isRunActive: boolean;
  abort(): Promise<void>;
  dispose(): Promise<void>;
};
type UI = { approve: (prompt: { full: string }) => Promise<"once" | "deny">; notify: () => void };
type SDK = {
  AuthStorage: { create(path: string): Promise<unknown> };
  ModelRegistry: new (
    auth: unknown,
    file: string,
  ) => { find(provider: string, id: string): { baseUrl: string } | undefined };
  SessionManager: {
    open(
      file: string,
      dir: string,
      unused: undefined,
      options: { throwIfMissing: true; suppressBreadcrumb: true },
    ): Promise<Store>;
    create(cwd: string, dir: string): Store;
  };
  AgentRegistry: new () => object;
  Settings: { isolated(settings: Record<string, unknown>): unknown };
  createAgentSession(options: Record<string, unknown>): Promise<{
    session: Agent;
    setToolUIContext(ui: UI, enabled: boolean): void;
  }>;
};
type Init = {
  initializeExtensions(
    agent: Agent,
    options: {
      reportSendError: () => void;
      reportRuntimeError: () => void;
      uiContext: UI;
    },
  ): Promise<void>;
};
type Config = {
  sdkRoot: string;
  workspace: string;
  agent: string;
  sessions: string;
  port: number;
  offsets: (sdk: string, hint: string) => void;
};
type Approval = (description: string) => Promise<"once" | "deny">;

async function initialize(config: Config) {
  const { sdkRoot, agent, port } = config;
  const pkg = join(sdkRoot, "packages/coding-agent");
  const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  if (manifest.name !== "@oh-my-pi/pi-coding-agent" || manifest.version !== "19.8.14")
    throw Error("wrong_sdk_version");
  const sdk: SDK = await import(pathToFileURL(join(pkg, "src/index.ts")).href);
  const init: Init = await import(pathToFileURL(join(pkg, "src/modes/runtime-init.ts")).href);
  const authStorage = await sdk.AuthStorage.create(join(agent, "validation-auth.db"));
  const modelRegistry = new sdk.ModelRegistry(authStorage, join(agent, "models.yml"));
  const model = modelRegistry.find("validation", "loopback");
  if (!model || model.baseUrl !== "http://127.0.0.1:" + port + "/v1") throw Error("expected_loopback");
  return { sdk, init, authStorage, modelRegistry, model };
}
type Opened = {
  session: Agent;
  store: Store;
  binding: Binding;
  approve?: Approval;
  invalid: boolean;
  busy: boolean;
  issued: boolean;
  version: string;
};

export class OmpAdapter {
  private sessions = new Map<string, Opened>();
  private retiring = new Map<string, Promise<void>>();
  get resident() {
    return this.sessions.size;
  }

  private async close(entry: Opened) {
    await entry.session.dispose();
    // The SDK can append a shutdown record. Refresh only after the writer has closed.
    try {
      const path = sessionPath(this.config.sessions, entry.binding);
      if (entry.invalid || lstatSync(path).size < indexThreshold || current(path) === entry.version) return;
      const page = await project(this.config.sessions, entry.binding);
      if (page.hint) this.config.offsets(entry.binding.sdk, page.hint);
    } catch {
      /* An absent projection never blocks release. */
    }
  }

  /** Evict only idle handles. A new prepare for the same file must wait for its old writer to close. */
  trim(pinned: ReadonlySet<string>, limit: number) {
    for (const [id, entry] of this.sessions) {
      if (this.sessions.size <= limit) break;
      if (entry.busy || pinned.has(id)) continue;
      void this.retire(id, entry).catch(() => console.error("session release failed"));
    }
  }
  private retire(id: string, entry: Opened) {
    this.sessions.delete(id);
    const closed = this.close(entry).then(() => {
      this.retiring.delete(id);
    });
    // A failed disposal fences future opens of this same conversation.
    this.retiring.set(id, closed);
    return closed;
  }
  private ready?: ReturnType<typeof initialize>;
  constructor(private config: Config) {
    mkdirSync(config.sessions, { recursive: true, mode: 0o700 });
  }

  async prepare(conversation: string, prior: Binding | null, expectedVersion?: string): Promise<Binding> {
    const { sessions: dir, workspace: cwd, agent: agentDir } = this.config;
    await this.retiring.get(conversation);
    if (expectedVersion && (!prior || current(sessionPath(dir, prior)) !== expectedVersion))
      throw Error("stale_version");
    const cached = this.sessions.get(conversation);
    if (cached) {
      // Before first authorization a cancelled prepare can leave an unused, unbound handle.
      if (
        cached.invalid ||
        cached.busy ||
        (!prior && cached.issued) ||
        (prior && (prior.sdk !== cached.binding.sdk || prior.file !== cached.binding.file)) ||
        current(sessionPath(dir, cached.binding)) !== cached.version
      )
        throw Error("stale_session");
      this.sessions.delete(conversation);
      this.sessions.set(conversation, cached);
      return cached.binding;
    }
    if (prior) {
      const verified = await project(dir, prior);
      if (expectedVersion && verified.version !== expectedVersion) throw Error("stale_version");
    }
    const { sdk, init, authStorage, modelRegistry, model } = await (this.ready ??= initialize(this.config));
    const store = prior
      ? await sdk.SessionManager.open(sessionPath(dir, prior), dir, undefined, {
          throwIfMissing: true,
          suppressBreadcrumb: true,
        })
      : sdk.SessionManager.create(cwd, dir);
    let session: Agent | undefined;
    try {
      await store.ensureOnDisk();
      await store.flush();
      const file = store.getSessionFile();
      if (!file) throw Error("no_session_file");
      const binding = { sdk: store.getSessionId(), file: basename(file) };
      if (
        realpathSync(file) !== realpathSync(sessionPath(dir, binding)) ||
        (prior && (prior.sdk !== binding.sdk || prior.file !== binding.file))
      )
        throw Error("binding_changed");
      const result = await sdk.createAgentSession({
        cwd,
        agentDir,
        sessionManager: store,
        authStorage,
        modelRegistry,
        model,
        agentRegistry: new sdk.AgentRegistry(),
        agentId: "v5-" + conversation,
        bindProcessState: false,
        settings: sdk.Settings.isolated({
          "tools.approvalMode": "always-ask",
          "tools.approval": { read: "prompt" },
        }),
        hasUI: true,
        cacheWarming: "off",
        disableExtensionDiscovery: true,
        skills: [],
        contextFiles: [],
        promptTemplates: [],
        slashCommands: [],
        enableMCP: false,
        enableLsp: false,
        skipPythonPreflight: true,
        spawns: "",
        toolNames: ["read"],
        restrictToolNames: true,
      });
      session = result.session;
      const item: Opened = {
        session,
        store,
        binding,
        busy: false,
        invalid: false,
        issued: !!prior,
        version: "",
      };
      const invalidate = () => {
        item.invalid = true;
      };
      store.onPersistenceNotice(invalidate);
      store.onPersistenceError(invalidate);
      const ui: UI = {
        approve: async (prompt) => item.approve?.(prompt.full) ?? "deny",
        notify: () => {},
      };
      result.setToolUIContext(ui, true);
      await init.initializeExtensions(session, {
        reportSendError: invalidate,
        reportRuntimeError: invalidate,
        uiContext: ui,
      });
      await store.flush();
      item.version = current(sessionPath(dir, binding));
      if (item.invalid) throw Error("unsafe_session");
      this.sessions.set(conversation, item);
      return binding;
    } catch (e) {
      if (session) await session.dispose();
      else await store.close();
      throw e;
    }
  }

  async checkpoint(conversation: string, checkout?: { target: string }, rewind?: string) {
    const item = this.sessions.get(conversation)!;
    const { store } = item;
    if (checkout) {
      const target = store.getEntry(checkout.target);
      if (!target || !canSelect(target)) throw Error("invalid_branch");
      return;
    }
    if (rewind && !store.getBranch().some((e) => e.id === rewind)) throw Error("missing_checkpoint");
    // A completely empty SDK session also needs an unambiguous pre-dispatch position.
    if (store.getLeafId() === null) {
      store.appendCustomEntry("omp-bot.v5.origin");
      await store.flush();
      item.version = current(sessionPath(this.config.sessions, item.binding));
    }
    return store.getLeafId()!;
  }

  async execute(
    task: {
      conversation: string;
      input: string;
      id: string;
      attempt: string;
      checkout?: { target: string };
      rewind?: string;
    },
    events: { delta: (part: string) => void; approve: Approval },
  ) {
    const item = this.sessions.get(task.conversation);
    if (!item || item.invalid || item.busy) throw Error("not_ready");
    const { store, session, binding } = item;
    item.busy = true;
    item.issued = true;
    item.approve = events.approve;
    let ended = false;
    const remove = session.subscribe((event) => {
      if (event.type === "agent_end") ended = true;
      const m = event.assistantMessageEvent;
      if (event.type === "message_update" && m?.type === "text_delta") events.delta(m.delta);
    });
    try {
      if (current(sessionPath(this.config.sessions, binding)) !== item.version)
        throw Error("stale_session");
      const target = task.checkout?.target ?? task.rewind;
      if (target) {
        // The SDK rebuilds model context and tool state. Never replay a UI projection.
        const move = await session.navigateTree(target, { summarize: false, requireIdle: true });
        if (move.cancelled || !store.getBranch().some((e) => e.id === target))
          throw Error("branch_changed");
        if (task.checkout) return await this.record(item, task, target, checkoutType);
      }
      const before = store.getBranch().at(-1)?.id;
      await session.prompt(task.input, {
        throwOnDrop: true,
        runCommands: false,
        expandPromptTemplates: false,
      });
      await session.waitForRunEnd();
      await store.flush();
      if (!ended || session.isRunActive || item.invalid) throw Error("unconfirmed_turn");
      const branch = store.getBranch();
      const from = before ? branch.findIndex((e) => e.id === before) + 1 : 0;
      if (before && !from) throw Error("branch_changed");
      const answer = branch
        .slice(from)
        .findLast((e) => e.type === "message" && e.message?.role === "assistant");
      if (answer?.message?.stopReason === "aborted") {
        item.version = current(sessionPath(this.config.sessions, binding));
        return { state: "cancelled" } as const;
      }
      if (!answer || answer.message?.stopReason !== "stop") throw Error("unknown_stop");
      return await this.record(item, task, answer.id, completeType);
    } catch (error) {
      // An incomplete SDK turn may have appended a partial answer and changed
      // in-memory context. Retire its writer *before* offering a manual retry.
      item.invalid = true;
      throw error;
    } finally {
      item.busy = false;
      item.approve = undefined;
      remove();
      if (item.invalid) await this.retire(task.conversation, item);
    }
  }

  // A bare navigateTree changes memory only. Appending through the same SessionManager
  // persists the selected path and gives a restarted Server a verifiable receipt.
  private async record(item: Opened, task: { id: string; attempt: string }, answer: string, type: string) {
    const { store, binding } = item;
    const receipt = store.appendCustomEntry(type, {
      id: task.id,
      attempt: task.attempt,
      sdk: binding.sdk,
      answer,
    });
    await store.flush();
    const saved = await project(this.config.sessions, binding);
    if (
      item.invalid ||
      binding.sdk !== store.getSessionId() ||
      saved.proof?.receipt !== receipt ||
      saved.proof.id !== task.id ||
      saved.proof.attempt !== task.attempt ||
      saved.proof.answer !== answer ||
      saved.proof.checkout !== (type === checkoutType)
    )
      throw Error("receipt_missing");
    item.version = saved.version;
    if (saved.hint) this.config.offsets(binding.sdk, saved.hint);
    return { state: "completed", receipt } as const;
  }

  async abort(conversation: string) {
    await this.sessions.get(conversation)?.session.abort();
  }
  async dispose() {
    for (const entry of this.sessions.values()) await this.close(entry);
    this.sessions.clear();
    await Promise.allSettled(this.retiring.values());
  }
}
