import {
  OwnershipRegistry,
  UtilityCommandSchema,
  type SlotSummary,
  type SurfaceSnapshot,
  type UtilityCommand,
  type UtilityEvent,
  type WindowOwnershipState,
} from "@omp-bot/protocol";
import { OmpSlot, type SlotTransport } from "./omp-slot";
import { verifyRuntimeBundle, type RuntimeVerificationSuccess } from "./runtime-verifier";
import { WindowsJobObject, spawnConPtyProcess } from "./windows";

const DEFAULT_MAX_HOT_SLOTS = 4;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;

export interface SlotSpawnRequest {
  readonly rootId: string;
  readonly hostInstance: string;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly runtime: RuntimeVerificationSuccess;
  readonly env: Readonly<Record<string, string>>;
  readonly args: readonly string[];
  readonly resumeSessionId?: string;
}

export type SlotTransportFactory = (request: SlotSpawnRequest) => SlotTransport;

export interface HostPoolManagerOptions {
  readonly maxHotSlots?: number;
  readonly cols?: number;
  readonly rows?: number;
  readonly spawnTransport?: SlotTransportFactory;
  readonly baseEnv?: Readonly<Record<string, string>>;
  readonly ompArgs?: readonly string[];
  readonly onAsyncEvent?: (event: UtilityEvent) => void;
}

function collectInheritedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}

function buildOmpEnv(baseEnv?: Readonly<Record<string, string>>): Record<string, string> {
  const seed = baseEnv ? { ...baseEnv } : collectInheritedEnv();
  return {
    ...seed,
    TERM_PROGRAM: "tern",
    COLORTERM: "truecolor",
    TERM: "xterm-256color",
    PI_NO_GLYPH_PROTOCOL: "1",
  };
}

export class HostPoolManager {
  readonly #ownership = new OwnershipRegistry();
  readonly #slots = new Map<string, OmpSlot>();
  readonly #eventListeners = new Set<(event: UtilityEvent) => void>();
  readonly #maxHotSlots: number;
  readonly #cols: number;
  readonly #rows: number;
  readonly #customSpawnTransport: SlotTransportFactory | undefined;
  readonly #baseEnv: Readonly<Record<string, string>> | undefined;
  readonly #ompArgs: readonly string[];

  #verifiedRuntime: RuntimeVerificationSuccess | null = null;
  #runtimeError: string | null = null;
  #jobObject: WindowsJobObject | null = null;

  constructor(options: HostPoolManagerOptions = {}) {
    const maxHotSlots = options.maxHotSlots ?? DEFAULT_MAX_HOT_SLOTS;
    if (!Number.isInteger(maxHotSlots) || maxHotSlots <= 0) {
      throw new RangeError(`maxHotSlots must be a positive integer (got ${String(maxHotSlots)})`);
    }
    this.#maxHotSlots = maxHotSlots;
    this.#cols = options.cols ?? DEFAULT_COLS;
    this.#rows = options.rows ?? DEFAULT_ROWS;
    this.#customSpawnTransport = options.spawnTransport;
    this.#baseEnv = options.baseEnv;
    this.#ompArgs = options.ompArgs ? [...options.ompArgs] : [];
    if (options.onAsyncEvent) {
      this.#eventListeners.add(options.onAsyncEvent);
    }
  }

  get runtimeVerified(): boolean {
    return this.#verifiedRuntime !== null;
  }

  get runtimeError(): string | null {
    return this.#runtimeError;
  }

  get verifiedRuntime(): RuntimeVerificationSuccess | null {
    return this.#verifiedRuntime;
  }

  onEvent(listener: (event: UtilityEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => {
      this.#eventListeners.delete(listener);
    };
  }

  getSlot(rootId: string): OmpSlot | undefined {
    return this.#slots.get(rootId);
  }

  getWindowState(windowId: string): WindowOwnershipState | undefined {
    return this.#ownership.getWindowState(windowId);
  }

  listSlotSummaries(): SlotSummary[] {
    const summaries: SlotSummary[] = [];
    for (const slot of this.#slots.values()) {
      summaries.push(this.#buildSlotSummary(slot));
    }
    return summaries;
  }

  listActivePids(): number[] {
    const pids: number[] = [];
    for (const slot of this.#slots.values()) {
      if (slot.pid !== null) {
        pids.push(slot.pid);
      }
    }
    return pids;
  }

  async handleCommand(rawCommand: unknown): Promise<UtilityEvent[]> {
    const parsed = UtilityCommandSchema.safeParse(rawCommand);
    if (!parsed.success) {
      return [
        {
          type: "fatalError",
          code: "invalid-command",
          message: parsed.error.message,
          recoverable: true,
        },
      ];
    }

    const command = parsed.data;
    switch (command.type) {
      case "verifyRuntime":
        return this.#handleVerifyRuntime(command);
      case "openSlot":
        return this.#handleOpenSlot(command);
      case "closeSlot":
        return this.#handleCloseSlot(command);
      case "attachWindow":
        return this.#handleAttachWindow(command);
      case "switchWindowRoot":
        return this.#handleSwitchWindowRoot(command);
      case "handoverWrite":
        return this.#handleHandoverWrite(command);
      case "beginRefresh":
        return this.#handleBeginRefresh(command);
      case "completeRefresh":
        return this.#handleCompleteRefresh(command);
      case "registerApproval":
        return this.#handleRegisterApproval(command);
      case "submitWrite":
        return this.#handleSubmitWrite(command);
      case "getPoolStatus":
        return [this.#buildPoolStatusEvent(command.requestId)];
      case "shutdown":
        await this.disposeAll();
        return [
          {
            type: "poolStatus",
            requestId: command.requestId,
            activeSlots: [],
            maxHotSlots: this.#maxHotSlots,
            runtimeReady: false,
          },
        ];
    }
  }

  async disposeAll(): Promise<void> {
    const slots = [...this.#slots.values()];
    this.#slots.clear();
    for (const slot of slots) {
      this.#ownership.unregisterRoot(slot.rootId);
    }

    const job = this.#jobObject;
    this.#jobObject = null;

    try {
      await Promise.allSettled(slots.map((slot) => slot.close()));
    } finally {
      job?.close();
    }
  }

  async #handleVerifyRuntime(
    command: Extract<UtilityCommand, { readonly type: "verifyRuntime" }>,
  ): Promise<UtilityEvent[]> {
    const result = await verifyRuntimeBundle(command.bundleDir, {
      ...(command.expectedVersion === undefined ? {} : { expectedVersion: command.expectedVersion }),
      ...(command.expectedCommit === undefined ? {} : { expectedCommit: command.expectedCommit }),
    });

    if (result.ok) {
      this.#verifiedRuntime = result;
      this.#runtimeError = null;
      return [
        {
          type: "runtimeVerified",
          requestId: command.requestId,
          ok: true,
          manifest: result.manifest,
        },
      ];
    }

    this.#verifiedRuntime = null;
    this.#runtimeError = result.message;
    return [
      {
        type: "runtimeVerified",
        requestId: command.requestId,
        ok: false,
        error: result.message,
      },
    ];
  }

  #handleOpenSlot(
    command: Extract<UtilityCommand, { readonly type: "openSlot" }>,
  ): UtilityEvent[] {
    const runtime = this.#verifiedRuntime;
    if (runtime === null) {
      const errorMessage =
        this.#runtimeError ?? "运行时尚未通过 SHA-256 校验，已拒绝启动 OMP 宿主";
      return [
        {
          type: "slotState",
          requestId: command.requestId,
          slot: {
            rootId: command.rootId,
            hostInstance: "unverified",
            cwd: command.cwd,
            state: "error",
            epoch: 0,
            writerWindowId: null,
            readonlyWindowIds: [],
            pid: null,
            lastActiveAtMs: Date.now(),
            surfaceId: null,
            lastError: errorMessage,
          },
        },
      ];
    }

    const existing = this.#slots.get(command.rootId);
    if (existing) {
      const prevWin = this.#ownership.getWindowState(command.windowId);
      const events: UtilityEvent[] = [];
      if (!prevWin || prevWin.rootId !== command.rootId) {
        const prevRootId = prevWin?.rootId;
        const existingRootState = this.#ownership.getRootState(command.rootId);
        if (existingRootState?.writerWindowId !== null) {
          this.#ownership.attachReadOnlyWindow(command.windowId, command.rootId);
        } else {
          this.#ownership.switchWindowRoot(command.windowId, command.rootId);
        }
        if (prevRootId && prevRootId !== command.rootId) {
          const prevSlot = this.#slots.get(prevRootId);
          if (prevSlot) {
            events.push({ type: "slotState", slot: this.#buildSlotSummary(prevSlot) });
          }
        }
      }
      events.push({
        type: "slotState",
        requestId: command.requestId,
        slot: this.#buildSlotSummary(existing),
      });
      return events;
    }

    const prevWin = this.#ownership.getWindowState(command.windowId);
    const prevRootId = prevWin?.rootId;

    const slot = new OmpSlot({
      rootId: command.rootId,
      cwd: command.cwd,
      cols: this.#cols,
      rows: this.#rows,
      callbacks: {
        onStateChange: (changedSlot) => {
          this.#handleSlotStateChange(changedSlot);
        },
        onSurfaceSnapshot: (changedSlot, snapshot) => {
          this.#handleSlotSurfaceSnapshot(changedSlot, snapshot);
        },
      },
    });

    this.#ownership.registerRoot(command.rootId, slot.hostInstance, command.windowId);
    this.#slots.set(command.rootId, slot);

    try {
      slot.start(() => this.#spawnSlotTransport(runtime, slot, command));
    } catch (err) {
      this.#slots.delete(command.rootId);
      this.#ownership.unregisterRoot(command.rootId);
      const message = err instanceof Error ? err.message : String(err);
      return [
        {
          type: "slotState",
          requestId: command.requestId,
          slot: {
            rootId: command.rootId,
            hostInstance: slot.hostInstance,
            cwd: command.cwd,
            state: "error",
            epoch: 0,
            writerWindowId: null,
            readonlyWindowIds: [],
            pid: null,
            lastActiveAtMs: Date.now(),
            surfaceId: null,
            lastError: message,
          },
        },
      ];
    }

    const events: UtilityEvent[] = [];
    if (prevRootId && prevRootId !== command.rootId) {
      const prevSlot = this.#slots.get(prevRootId);
      if (prevSlot) {
        events.push({ type: "slotState", slot: this.#buildSlotSummary(prevSlot) });
      }
    }
    events.push({
      type: "slotState",
      requestId: command.requestId,
      slot: this.#buildSlotSummary(slot),
    });
    return events;
  }

  async #handleCloseSlot(
    command: Extract<UtilityCommand, { readonly type: "closeSlot" }>,
  ): Promise<UtilityEvent[]> {
    const slot = this.#slots.get(command.rootId);
    if (!slot) {
      return [
        {
          type: "slotState",
          requestId: command.requestId,
          slot: {
            rootId: command.rootId,
            hostInstance: "closed",
            cwd: ".",
            state: "closed",
            epoch: 0,
            writerWindowId: null,
            readonlyWindowIds: [],
            pid: null,
            lastActiveAtMs: Date.now(),
            surfaceId: null,
          },
        },
      ];
    }

    const rootState = this.#ownership.getRootState(command.rootId);
    const epoch = rootState?.epoch ?? 0;
    const preservedSurfaceId = command.keepSurface ? slot.activeSurfaceId : null;

    this.#slots.delete(command.rootId);
    this.#ownership.unregisterRoot(command.rootId);
    await slot.close();

    return [
      {
        type: "slotState",
        requestId: command.requestId,
        slot: {
          rootId: slot.rootId,
          hostInstance: slot.hostInstance,
          cwd: slot.cwd,
          state: "closed",
          epoch,
          writerWindowId: null,
          readonlyWindowIds: [],
          pid: null,
          lastActiveAtMs: Date.now(),
          surfaceId: preservedSurfaceId,
        },
      },
    ];
  }

  #handleAttachWindow(
    command: Extract<UtilityCommand, { readonly type: "attachWindow" }>,
  ): UtilityEvent[] {
    const prevRootId = this.#ownership.getWindowState(command.windowId)?.rootId;
    try {
      if (command.mode === "readonly") {
        this.#ownership.attachReadOnlyWindow(command.windowId, command.rootId);
      } else {
        this.#ownership.handoverWriteAuthority(command.rootId, command.windowId);
      }
    } catch (err) {
      return this.#ownershipFailureEvents(command.requestId, err);
    }
    return this.#collectTransitionEvents(command.requestId, command.rootId, prevRootId);
  }

  #handleSwitchWindowRoot(
    command: Extract<UtilityCommand, { readonly type: "switchWindowRoot" }>,
  ): UtilityEvent[] {
    const prevRootId = this.#ownership.getWindowState(command.windowId)?.rootId;
    try {
      this.#ownership.switchWindowRoot(command.windowId, command.nextRootId);
    } catch (err) {
      return this.#ownershipFailureEvents(command.requestId, err);
    }
    return this.#collectTransitionEvents(command.requestId, command.nextRootId, prevRootId);
  }

  #handleHandoverWrite(
    command: Extract<UtilityCommand, { readonly type: "handoverWrite" }>,
  ): UtilityEvent[] {
    const prevRootId = this.#ownership.getWindowState(command.toWindowId)?.rootId;
    try {
      this.#ownership.handoverWriteAuthority(command.rootId, command.toWindowId);
    } catch (err) {
      return this.#ownershipFailureEvents(command.requestId, err);
    }
    return this.#collectTransitionEvents(command.requestId, command.rootId, prevRootId);
  }

  #handleBeginRefresh(
    command: Extract<UtilityCommand, { readonly type: "beginRefresh" }>,
  ): UtilityEvent[] {
    let rootId: string;
    try {
      rootId = this.#ownership.beginWindowRefresh(command.windowId).rootId;
    } catch (err) {
      return this.#ownershipFailureEvents(command.requestId, err);
    }
    return this.#collectTransitionEvents(command.requestId, rootId);
  }

  #handleCompleteRefresh(
    command: Extract<UtilityCommand, { readonly type: "completeRefresh" }>,
  ): UtilityEvent[] {
    let rootId: string;
    try {
      rootId = this.#ownership.completeWindowRefresh(command.windowId).rootId;
    } catch (err) {
      return this.#ownershipFailureEvents(command.requestId, err);
    }
    return this.#collectTransitionEvents(command.requestId, rootId);
  }

  #handleRegisterApproval(
    command: Extract<UtilityCommand, { readonly type: "registerApproval" }>,
  ): UtilityEvent[] {
    try {
      this.#ownership.registerApproval(command.rootId, command.approvalId, command.nodePath);
    } catch (err) {
      return this.#ownershipFailureEvents(command.requestId, err);
    }
    return this.#collectTransitionEvents(command.requestId, command.rootId);
  }

  #handleSubmitWrite(
    command: Extract<UtilityCommand, { readonly type: "submitWrite" }>,
  ): UtilityEvent[] {
    const targetRootId = command.command.ownership.rootId;
    const decision = this.#ownership.authorizeWrite(command.command);
    if (!decision.ok) {
      return [
        {
          type: "writeResult",
          requestId: command.requestId,
          rootId: targetRootId,
          ok: false,
          reason: decision.reason,
          message: decision.message,
        },
      ];
    }

    const slot = this.#slots.get(decision.rootId);
    if (!slot || !slot.canWrite) {
      return [
        {
          type: "writeResult",
          requestId: command.requestId,
          rootId: decision.rootId,
          ok: false,
          reason: "slot-not-writable",
          message: `Slot '${decision.rootId}' is not writable`,
        },
      ];
    }

    try {
      slot.dispatchAuthorizedWrite(command.command);
    } catch (err) {
      return [
        {
          type: "writeResult",
          requestId: command.requestId,
          rootId: decision.rootId,
          ok: false,
          reason: "transport-write-failed",
          message: err instanceof Error ? err.message : String(err),
        },
      ];
    }

    return [
      {
        type: "writeResult",
        requestId: command.requestId,
        rootId: decision.rootId,
        ok: true,
        epoch: decision.epoch,
        ...(decision.approvalId === undefined ? {} : { approvalId: decision.approvalId }),
      },
    ];
  }

  #collectTransitionEvents(
    requestId: string,
    targetRootId: string,
    prevRootId?: string,
  ): UtilityEvent[] {
    const events: UtilityEvent[] = [];
    if (prevRootId && prevRootId !== targetRootId) {
      const prevSlot = this.#slots.get(prevRootId);
      if (prevSlot) {
        events.push({ type: "slotState", slot: this.#buildSlotSummary(prevSlot) });
      }
    }
    const targetSlot = this.#slots.get(targetRootId);
    if (targetSlot) {
      events.push({
        type: "slotState",
        requestId,
        slot: this.#buildSlotSummary(targetSlot),
      });
    }
    events.push(this.#buildPoolStatusEvent(requestId));
    return events;
  }

  #ownershipFailureEvents(requestId: string, err: unknown): UtilityEvent[] {
    return [
      {
        type: "fatalError",
        code: "ownership-transition-failed",
        message: err instanceof Error ? err.message : String(err),
        recoverable: true,
      },
      this.#buildPoolStatusEvent(requestId),
    ];
  }

  #buildPoolStatusEvent(requestId: string): UtilityEvent {
    return {
      type: "poolStatus",
      requestId,
      activeSlots: this.listSlotSummaries(),
      maxHotSlots: this.#maxHotSlots,
      runtimeReady: this.#verifiedRuntime !== null,
    };
  }

  #buildSlotSummary(slot: OmpSlot): SlotSummary {
    const rootState = this.#ownership.getRootState(slot.rootId);
    return {
      rootId: slot.rootId,
      hostInstance: slot.hostInstance,
      cwd: slot.cwd,
      state: slot.state,
      epoch: rootState?.epoch ?? 0,
      writerWindowId: rootState?.writerWindowId ?? null,
      readonlyWindowIds: rootState ? [...rootState.readonlyWindowIds] : [],
      pid: slot.pid,
      lastActiveAtMs: slot.lastActiveAtMs,
      surfaceId: slot.activeSurfaceId,
      ...(slot.lastError === undefined ? {} : { lastError: slot.lastError }),
    };
  }

  #handleSlotStateChange(slot: OmpSlot): void {
    const current = this.#slots.get(slot.rootId);
    if (current !== slot) {
      return;
    }
    if (slot.state === "starting") {
      return;
    }
    this.#emitAsyncEvent({
      type: "slotState",
      slot: this.#buildSlotSummary(slot),
    });
  }

  #handleSlotSurfaceSnapshot(slot: OmpSlot, snapshot: SurfaceSnapshot): void {
    const current = this.#slots.get(slot.rootId);
    if (current !== slot) {
      return;
    }
    const rootState = this.#ownership.getRootState(slot.rootId);
    if (!rootState || rootState.hostInstance !== slot.hostInstance) {
      return;
    }
    this.#emitAsyncEvent({
      type: "surfaceSnapshot",
      rootId: slot.rootId,
      hostInstance: slot.hostInstance,
      epoch: rootState.epoch,
      snapshot,
    });
  }

  #emitAsyncEvent(event: UtilityEvent): void {
    for (const listener of [...this.#eventListeners]) {
      listener(event);
    }
  }

  #ensureJobObject(): WindowsJobObject {
    if (this.#jobObject === null || this.#jobObject.isClosed) {
      this.#jobObject = new WindowsJobObject();
    }
    return this.#jobObject;
  }

  #spawnSlotTransport(
    runtime: RuntimeVerificationSuccess,
    slot: OmpSlot,
    command: Extract<UtilityCommand, { readonly type: "openSlot" }>,
  ): SlotTransport {
    const env = buildOmpEnv(this.#baseEnv);
    const args = [
      ...this.#ompArgs,
      ...(command.resumeSessionId ? ["--session", command.resumeSessionId] : []),
    ];

    if (this.#customSpawnTransport) {
      return this.#customSpawnTransport({
        rootId: slot.rootId,
        hostInstance: slot.hostInstance,
        cwd: slot.cwd,
        cols: this.#cols,
        rows: this.#rows,
        runtime,
        env,
        args,
        ...(command.resumeSessionId === undefined ? {} : { resumeSessionId: command.resumeSessionId }),
      });
    }

    return spawnConPtyProcess({
      command: runtime.ompExePath,
      args,
      cwd: slot.cwd,
      env,
      cols: this.#cols,
      rows: this.#rows,
      conptyDllPath: runtime.conptyDllPath,
      jobObject: this.#ensureJobObject(),
    });
  }
}
