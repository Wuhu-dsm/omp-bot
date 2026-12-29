import { dispatch, Steering, type DeliveryTask, type DeliverySession, type Chat } from "./delivery.ts";
import { suggestion } from "./suggestion.ts";
import { measure, type MeteredSession, type ContextMeter } from "./usage.ts";
import { canSelect } from "./entry.ts";
import { composeTurn, providerProjection, type RichSDK } from "./rich-input.ts";
import { bindProvider, selectModel, type PromptImage, type ModelSource, type ModelTarget, type ProtectedSession } from "./model.ts";
import { dlopen } from "bun:ffi";
import * as fs from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  completeType,
  checkoutType,
  project,
  sessionPath,
  current,
  type Binding,
  type Marker,
} from "./history.ts";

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
  seal(): void;
  close(): Promise<void>;
  appendCustomEntry(name: string, data?: Marker): string;
  onPersistenceNotice(cb: () => void): () => void;
  onPersistenceError(cb: () => void): () => void;
};
type Event = { type: string; assistantMessageEvent?: { type: string; delta: string } };
type Agent = ProtectedSession & DeliverySession & MeteredSession & Parameters<typeof suggestion>[1] & {
  subscribe(cb: (event: Event) => void): () => void;
  navigateTree(id: string, options: { summarize: false; requireIdle: true }): Promise<{ cancelled: boolean }>;
  waitForRunEnd(): Promise<void>;
  isRunActive: boolean;
  abort(): Promise<void>;
  dispose(): Promise<void>;
};
type UI = {
  approve: (prompt: { full: string; shellCommand?: string }) => Promise<"once" | "deny">;
  notify: () => void;
};
const writeMarker = "printf 'OMP_APPROVED\\n'";
const markerName = "approval-sentinel.txt";
const approvedCommand = writeMarker + " >> " + markerName;

function controlledBash(workspace: string) {
  return {
    name: "bash",
    label: "受控命令",
    loadMode: "essential",
    description: "仅支持在工作区追加一次验证标记：" + approvedCommand,
    parameters: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
      additionalProperties: false,
    },
    async execute(
      _id: string,
      args: Record<string, unknown>,
      _update: unknown,
      _context: unknown,
      signal?: AbortSignal,
    ) {
      if (args.command !== approvedCommand || Object.keys(args).length !== 1 || signal?.aborted)
        throw Error("command_not_allowed");
      let fd: number;
      try {
        if (fs.realpathSync(workspace) !== workspace) throw Error("invalid_workspace");
        fd = fs.openSync(
          join(workspace, markerName),
          fs.constants.O_WRONLY |
            fs.constants.O_APPEND |
            fs.constants.O_CREAT |
            fs.constants.O_NOFOLLOW |
            fs.constants.O_NONBLOCK,
          0o600,
        );
      } catch {
        throw Error("command_not_allowed");
      }
      try {
        const file = fs.fstatSync(fd);
        if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.())
          throw Error("command_not_allowed");
        // The adapter performs the redirection once. Bash receives no model text or file path.
        const result = Bun.spawnSync(["/bin/bash", "--noprofile", "--norc", "-c", writeMarker], {
          env: {
            ...Object.fromEntries(
              [
                "HOME",
                "USERPROFILE",
                "TMPDIR",
                "TEMP",
                "TMP",
                "XDG_CACHE_HOME",
                "OMP_BOT_HOME",
                "OMP_DAEMON_DIR",
                "PI_CODING_AGENT_DIR",
              ].map((key) => [key, process.env[key]]),
            ),
            PATH: "/usr/bin:/bin",
            LANG: "en_US.UTF-8",
          },
          cwd: workspace,
          stdin: "ignore",
          stdout: fd,
          stderr: "ignore",
          timeout: 3000,
        });
        if (!result.success) throw Error("shell_write_failed");
        return {
          content: [{ type: "text", text: "已追加一行验证标记" }],
          details: { exitCode: result.exitCode },
        };
      } finally {
        fs.closeSync(fd);
      }
    },
  };
}

type SDK = ModelSource & {
  SessionManager: {
    open(file: string, dir: string, unused: undefined,
      options: { throwIfMissing: true; suppressBreadcrumb: true }): Promise<Store>;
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
  initializeExtensions(agent: Agent, options: {
    reportSendError: () => void;
    reportRuntimeError: () => void;
    uiContext: UI;
  }): Promise<void>;
};
type Config = {
  sdkRoot: string;
  workspace: string;
  agent: string;
  sessions: string;
  model: ModelTarget;
  offsets: (sdk: string, hint: string) => void;
};
type Approval = (description: string) => Promise<"once" | "deny">;

async function initialize(config: Config) {
  const { sdkRoot, agent, model: target } = config;
  const pkg = join(sdkRoot, "packages/coding-agent");
  const manifest = JSON.parse(fs.readFileSync(join(pkg, "package.json"), "utf8"));
  if (manifest.name !== "@oh-my-pi/pi-coding-agent" || manifest.version !== "19.8.14")
    throw Error("wrong_sdk_version");
  const sdk: SDK & { computeSessionContextBreakdown?: ContextMeter } = await import(pathToFileURL(join(pkg, "src/index.ts")).href);
  const init: Init = await import(pathToFileURL(join(pkg, "src/modes/runtime-init.ts")).href);
  const meter: ContextMeter = sdk.computeSessionContextBreakdown ??
    (await import(pathToFileURL(join(pkg, "src/session/context-usage-runtime.ts")).href)).computeSessionContextBreakdown;
  const rich: RichSDK = "SessionAtomRefs" in sdk && "btwPromptMessage" in sdk ? sdk as SDK & RichSDK : {
    ...await import(pathToFileURL(join(pkg, "src/atoms/index.ts")).href),
    ...await import(pathToFileURL(join(pkg, "src/utils/image-resize.ts")).href),
    ...await import(pathToFileURL(join(pkg, "src/session/btw-turn.ts")).href),
    ...await import(pathToFileURL(join(pkg, "src/session/date-cwd-reminder.ts")).href),
  };
  return { sdk, init, meter, rich, ...await selectModel(sdk, agent, target) };
}
type Opened = {
  rich: RichSDK;
  meter: ContextMeter;
  session: Agent;
  steering?: Steering;
  chat?: Chat;
  store: Store;
  binding: Binding;
  approve?: Approval;
  invalid: boolean;
  busy: boolean;
  issued: boolean;
  version: string;
};

const { flock } = dlopen("/usr/lib/libSystem.B.dylib", {
  flock: { args: ["i32", "i32"], returns: "i32" },
}).symbols;
const LOCK_EX = 2,
  LOCK_NB = 4;

export class OmpAdapter {
  static async predictor(root: string, stateDir: string) {
    const dir = join(root, "packages/natives/native");
    const file = fs.existsSync(join(dir, "sdk.js")) ? "sdk.js" : "index.js";
    const api = await import(pathToFileURL(join(dir, file)).href);
    return new api.TextPredictor({ method: "ngram", stateDir });
  }
  reserve(binding: Binding) {
    const path = sessionPath(this.config.sessions, binding);
    const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
      fs.closeSync(fd);
      throw Error("read_only");
    }
    return () => fs.closeSync(fd);
  }

  private sessions = new Map<string, Opened>();
  private retiring = new Map<string, Promise<void>>();
  get resident() {
    return this.sessions.size;
  }

  private close(store: Store, session?: Agent) {
    // SDK dispose appends session_exit, even after another writer takes the file lock.
    store.seal();
    return session ? session.dispose() : store.close();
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
    const closed = this.close(entry.store, entry.session).then(() => {
      this.retiring.delete(id);
    });
    // A failed disposal fences future opens of this same conversation.
    this.retiring.set(id, closed);
    return closed;
  }
  private ready?: ReturnType<typeof initialize>;
  constructor(private config: Config) {
    fs.mkdirSync(config.sessions, { recursive: true, mode: 0o700 });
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
    const { sdk, init, rich, meter, modelRegistry, model, chat } = await (this.ready ??= initialize(this.config));
    const access = chat?.();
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
        fs.realpathSync(file) !== fs.realpathSync(sessionPath(dir, binding)) ||
        (prior && (prior.sdk !== binding.sdk || prior.file !== binding.file))
      )
        throw Error("binding_changed");
      const result = await sdk.createAgentSession({
        cwd,
        agentDir,
        sessionManager: store,
        modelRegistry,
        model,
        ...access?.options,
        agentRegistry: new sdk.AgentRegistry(),
        agentId: "v5-" + conversation,
        bindProcessState: false,
        settings: sdk.Settings.isolated({
          ...(chat && { "retry.enabled": false }),
          "tools.approvalMode": "always-ask",
          "tools.approval": { read: "prompt", bash: "prompt" },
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
        allowRestrictedCustomTools: !chat,
        customTools: chat ? [] : [controlledBash(cwd)],
        toolNames: chat ? [] : ["read", "bash"],
        restrictToolNames: true,
      });
      session = result.session;
      const projectRequest = providerProjection(rich, store);
      if (!access) bindProvider(session, projectRequest);
      const item: Opened = {
        session, rich, meter,
        chat: access?.bind(session, projectRequest),
        store,
        binding,
        busy: false,
        invalid: false,
        issued: !!prior,
        version: "",
      };
      const invalidate = () => { item.invalid = true; };
      store.onPersistenceNotice(invalidate);
      store.onPersistenceError(invalidate);
      const ui: UI = {
        approve: async (prompt) => {
          if (prompt.shellCommand !== undefined && prompt.shellCommand !== approvedCommand) return "deny";
          return item.approve?.(prompt.shellCommand ? "bash\n" + prompt.shellCommand : prompt.full) ?? "deny";
        },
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
      await this.close(store, session);
      throw e;
    }
  }

  async sentence(conversation: string, signal: AbortSignal) {
    const item = this.sessions.get(conversation);
    if (!item || item.busy || item.invalid || item.chat || current(sessionPath(this.config.sessions, item.binding)) !== item.version) return;
    const src = join(this.config.sdkRoot, "packages/coding-agent/src");
    const file = fs.existsSync(join(src, "session/composer-prediction.ts")) ? "session/composer-prediction.ts" : "index.ts";
    const source = await import(pathToFileURL(join(src, file)).href);
    if (!signal.aborted) return suggestion(source, item.session, signal);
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

  steer(conversation: string, id: string, input: string, images?: PromptImage[], chips?: DeliveryTask["chips"]) {
    return this.sessions.get(conversation)?.steering?.join(id, input, images, chips) ?? false;
  }

  async execute(
    task: DeliveryTask,
    events: { delta: (part: string) => void; approve: Approval; cancelled: () => boolean },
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
      if (current(sessionPath(this.config.sessions, binding)) !== item.version) throw Error("stale_session");
      const target = task.checkout?.target ?? task.rewind;
      if (target) {
        const move = await session.navigateTree(target, { summarize: false, requireIdle: true });
        if (move.cancelled || !store.getBranch().some((e) => e.id === target)) throw Error("branch_changed");
        if (task.checkout) return await this.record(item, task, target, checkoutType);
      }
      const before = store.getBranch().at(-1)?.id;
      const steering = item.steering = new Steering(session.agent, composeTurn(item.rich, store, task.aside));
      const state = await dispatch(task, session, item.chat, steering, events.cancelled);
      if (state) return { state };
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
      const joined = steering.confirmed(branch.slice(from));
      return { ...await this.record(item, task, answer.id, completeType), joined };
    } catch (error) {
      // An incomplete SDK turn may have appended a partial answer and changed
      // in-memory context. Retire its writer *before* offering a manual retry.
      item.invalid = true;
      throw error;
    } finally {
      item.steering = undefined;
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
    const tip = store.getLeafId();
    const receipt = store.appendCustomEntry(type, {
      id: task.id,
      attempt: task.attempt,
      sdk: binding.sdk,
      answer,
      usage: measure(item.session, item.meter),
      ...(tip && tip !== answer && type === completeType ? { tip } : {}),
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
    const item = this.sessions.get(conversation);
    if (item?.steering?.authorized) item.session.clearQueue({ forInterrupt: true });
    await item?.session.abort();
  }
  async dispose() {
    for (const { store, session } of this.sessions.values()) await this.close(store, session);
    this.sessions.clear();
    await Promise.allSettled(this.retiring.values());
  }
}
