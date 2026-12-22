import { z } from "zod";

const NonEmptyId = z.string().min(1);

export const OwnershipTupleSchema = z.strictObject({
  hostInstance: NonEmptyId,
  rootId: NonEmptyId,
  windowId: NonEmptyId,
  epoch: z.number().int().positive(),
  requestId: NonEmptyId,
  approvalId: NonEmptyId.optional(),
});

export type OwnershipTuple = z.infer<typeof OwnershipTupleSchema>;

export const OwnedWriteCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("send"),
    ownership: OwnershipTupleSchema,
    surfaceId: NonEmptyId,
    nodeId: NonEmptyId,
    text: z.string(),
  }),
  z.strictObject({
    kind: z.literal("edit"),
    ownership: OwnershipTupleSchema,
    surfaceId: NonEmptyId,
    nodeId: NonEmptyId,
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    text: z.string(),
    cursor: z.number().int().nonnegative(),
    len: z.number().int().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal("action"),
    ownership: OwnershipTupleSchema,
    surfaceId: NonEmptyId,
    nodeId: NonEmptyId,
    act: NonEmptyId,
    value: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("approval"),
    ownership: OwnershipTupleSchema,
    surfaceId: NonEmptyId,
    nodePath: NonEmptyId,
    decision: NonEmptyId,
  }),
  z.strictObject({
    kind: z.literal("key"),
    ownership: OwnershipTupleSchema,
    rawInput: NonEmptyId,
  }),
  z.strictObject({
    kind: z.literal("paste"),
    ownership: OwnershipTupleSchema,
    text: z.string(),
  }),
]);

export type OwnedWriteCommand = z.infer<typeof OwnedWriteCommandSchema>;

export type WindowRole = "writer" | "readonly";

export type OwnershipRejectionReason =
  | "invalid-command"
  | "unknown-root"
  | "host-instance-mismatch"
  | "window-not-attached"
  | "window-readonly"
  | "window-not-writer"
  | "window-refreshing"
  | "epoch-mismatch"
  | "duplicate-request"
  | "missing-approval-id"
  | "unknown-approval"
  | "approval-already-settled"
  | "approval-stale-host"
  | "approval-stale-epoch"
  | "approval-node-path-mismatch";

export type OwnershipDecision =
  | {
      readonly ok: true;
      readonly rootId: string;
      readonly hostInstance: string;
      readonly windowId: string;
      readonly epoch: number;
      readonly requestId: string;
      readonly approvalId?: string;
    }
  | {
      readonly ok: false;
      readonly reason: OwnershipRejectionReason;
      readonly message: string;
    };

export interface ApprovalBinding {
  readonly approvalId: string;
  readonly rootId: string;
  readonly hostInstance: string;
  readonly epoch: number;
  readonly nodePath: string;
  readonly settled: boolean;
}

export interface RootOwnershipState {
  readonly rootId: string;
  readonly hostInstance: string;
  readonly epoch: number;
  readonly writerWindowId: string | null;
  readonly readonlyWindowIds: readonly string[];
  readonly pendingApprovalIds: readonly string[];
}

export interface WindowOwnershipState {
  readonly windowId: string;
  readonly rootId: string;
  readonly role: WindowRole;
  readonly refreshing: boolean;
  readonly epoch: number;
}

export interface OwnershipRegistryOptions {
  readonly maxSeenRequestIds?: number;
  readonly maxSettledApprovals?: number;
}

interface MutableApprovalRecord {
  readonly approvalId: string;
  readonly rootId: string;
  readonly hostInstance: string;
  readonly epoch: number;
  readonly nodePath: string;
  settled: boolean;
}

interface MutableRootRecord {
  readonly rootId: string;
  hostInstance: string;
  epoch: number;
  writerWindowId: string | null;
  readonly attachedWindows: Set<string>;
  readonly seenRequestIds: Set<string>;
  readonly approvals: Map<string, MutableApprovalRecord>;
  readonly settledApprovalOrder: string[];
}

interface MutableWindowRecord {
  readonly windowId: string;
  rootId: string;
  role: WindowRole;
  refreshing: boolean;
}

const DEFAULT_MAX_SEEN_REQUEST_IDS = 4_096;
const DEFAULT_MAX_SETTLED_APPROVALS = 1_024;

function assertNonEmpty(value: string, label: string): void {
  if (value.trim().length === 0) {
    throw new RangeError(`${label} must be a non-empty string`);
  }
}

export class OwnershipRegistry {
  readonly #maxSeenRequestIds: number;
  readonly #maxSettledApprovals: number;
  readonly #roots = new Map<string, MutableRootRecord>();
  readonly #windows = new Map<string, MutableWindowRecord>();
  readonly #highestEpochByRoot = new Map<string, number>();

  constructor(options: OwnershipRegistryOptions = {}) {
    const maxSeenRequestIds = options.maxSeenRequestIds ?? DEFAULT_MAX_SEEN_REQUEST_IDS;
    const maxSettledApprovals = options.maxSettledApprovals ?? DEFAULT_MAX_SETTLED_APPROVALS;
    if (!(maxSeenRequestIds > 0) || !(maxSettledApprovals > 0)) {
      throw new RangeError("OwnershipRegistry bounds must be positive");
    }
    this.#maxSeenRequestIds = maxSeenRequestIds;
    this.#maxSettledApprovals = maxSettledApprovals;
  }

  registerRoot(
    rootId: string,
    hostInstance: string,
    writerWindowId: string | null = null,
  ): { readonly epoch: number } {
    assertNonEmpty(rootId, "rootId");
    assertNonEmpty(hostInstance, "hostInstance");
    if (writerWindowId !== null) {
      assertNonEmpty(writerWindowId, "writerWindowId");
    }
    if (this.#roots.has(rootId)) {
      throw new Error(`Root '${rootId}' is already registered`);
    }

    if (writerWindowId !== null) {
      this.detachWindow(writerWindowId);
    }

    const epoch = (this.#highestEpochByRoot.get(rootId) ?? 0) + 1;
    this.#highestEpochByRoot.set(rootId, epoch);

    const attachedWindows = new Set<string>();
    if (writerWindowId !== null) {
      attachedWindows.add(writerWindowId);
      this.#windows.set(writerWindowId, {
        windowId: writerWindowId,
        rootId,
        role: "writer",
        refreshing: false,
      });
    }

    this.#roots.set(rootId, {
      rootId,
      hostInstance,
      epoch,
      writerWindowId,
      attachedWindows,
      seenRequestIds: new Set<string>(),
      approvals: new Map<string, MutableApprovalRecord>(),
      settledApprovalOrder: [],
    });

    return { epoch };
  }

  unregisterRoot(rootId: string): boolean {
    const root = this.#roots.get(rootId);
    if (!root) {
      return false;
    }
    for (const windowId of root.attachedWindows) {
      this.#windows.delete(windowId);
    }
    this.#roots.delete(rootId);
    return true;
  }

  attachReadOnlyWindow(
    windowId: string,
    rootId: string,
  ): { readonly rootId: string; readonly epoch: number; readonly role: "readonly" } {
    assertNonEmpty(windowId, "windowId");
    const root = this.#requireRoot(rootId);

    this.detachWindow(windowId);
    root.attachedWindows.add(windowId);
    this.#windows.set(windowId, {
      windowId,
      rootId,
      role: "readonly",
      refreshing: false,
    });

    return { rootId, epoch: root.epoch, role: "readonly" };
  }

  detachWindow(windowId: string): boolean {
    const win = this.#windows.get(windowId);
    if (!win) {
      return false;
    }
    const root = this.#roots.get(win.rootId);
    if (root) {
      root.attachedWindows.delete(windowId);
      if (root.writerWindowId === windowId) {
        root.writerWindowId = null;
        this.#bumpEpoch(root);
      }
    }
    this.#windows.delete(windowId);
    return true;
  }

  switchWindowRoot(
    windowId: string,
    nextRootId: string,
  ): { readonly rootId: string; readonly epoch: number; readonly role: WindowRole } {
    assertNonEmpty(windowId, "windowId");
    const nextRoot = this.#requireRoot(nextRootId);

    const existingWin = this.#windows.get(windowId);
    if (existingWin) {
      const prevRoot = this.#roots.get(existingWin.rootId);
      if (prevRoot) {
        prevRoot.attachedWindows.delete(windowId);
        if (prevRoot.writerWindowId === windowId) {
          prevRoot.writerWindowId = null;
          this.#bumpEpoch(prevRoot);
        }
      }
      this.#windows.delete(windowId);
    }

    let role: WindowRole;
    if (nextRoot.writerWindowId === null) {
      nextRoot.writerWindowId = windowId;
      this.#bumpEpoch(nextRoot);
      role = "writer";
    } else {
      role = "readonly";
    }

    nextRoot.attachedWindows.add(windowId);
    this.#windows.set(windowId, {
      windowId,
      rootId: nextRootId,
      role,
      refreshing: false,
    });

    return { rootId: nextRootId, epoch: nextRoot.epoch, role };
  }

  handoverWriteAuthority(
    rootId: string,
    toWindowId: string,
  ): {
    readonly rootId: string;
    readonly epoch: number;
    readonly previousWriterWindowId: string | null;
  } {
    assertNonEmpty(toWindowId, "toWindowId");
    const root = this.#requireRoot(rootId);

    const targetWin = this.#windows.get(toWindowId);
    if (targetWin && targetWin.rootId !== rootId) {
      this.detachWindow(toWindowId);
    }

    const previousWriterWindowId = root.writerWindowId;
    if (previousWriterWindowId !== null && previousWriterWindowId !== toWindowId) {
      const prevWin = this.#windows.get(previousWriterWindowId);
      if (prevWin) {
        prevWin.role = "readonly";
      }
    }

    root.writerWindowId = toWindowId;
    root.attachedWindows.add(toWindowId);
    this.#windows.set(toWindowId, {
      windowId: toWindowId,
      rootId,
      role: "writer",
      refreshing: false,
    });
    const epoch = this.#bumpEpoch(root);

    return { rootId, epoch, previousWriterWindowId };
  }

  beginWindowRefresh(windowId: string): { readonly rootId: string; readonly epoch: number } {
    const win = this.#requireWindow(windowId);
    const root = this.#requireRoot(win.rootId);
    win.refreshing = true;
    return { rootId: root.rootId, epoch: root.epoch };
  }

  completeWindowRefresh(windowId: string): { readonly rootId: string; readonly epoch: number } {
    const win = this.#requireWindow(windowId);
    const root = this.#requireRoot(win.rootId);
    win.refreshing = false;
    const epoch = root.writerWindowId === windowId ? this.#bumpEpoch(root) : root.epoch;
    return { rootId: root.rootId, epoch };
  }

  rebindHostInstance(
    rootId: string,
    nextHostInstance: string,
  ): { readonly hostInstance: string; readonly epoch: number } {
    assertNonEmpty(nextHostInstance, "nextHostInstance");
    const root = this.#requireRoot(rootId);
    root.hostInstance = nextHostInstance;
    const epoch = this.#bumpEpoch(root);
    for (const [approvalId, record] of root.approvals) {
      if (!record.settled) {
        root.approvals.delete(approvalId);
      }
    }
    return { hostInstance: root.hostInstance, epoch };
  }

  registerApproval(rootId: string, approvalId: string, nodePath: string): ApprovalBinding {
    assertNonEmpty(approvalId, "approvalId");
    assertNonEmpty(nodePath, "nodePath");
    const root = this.#requireRoot(rootId);
    if (root.approvals.has(approvalId)) {
      throw new Error(`Approval '${approvalId}' is already registered on root '${rootId}'`);
    }
    const record: MutableApprovalRecord = {
      approvalId,
      rootId,
      hostInstance: root.hostInstance,
      epoch: root.epoch,
      nodePath,
      settled: false,
    };
    root.approvals.set(approvalId, record);
    return { ...record };
  }

  authorizeWrite(command: unknown): OwnershipDecision {
    const parsed = OwnedWriteCommandSchema.safeParse(command);
    if (!parsed.success) {
      return {
        ok: false,
        reason: "invalid-command",
        message: parsed.error.message,
      };
    }

    const cmd = parsed.data;
    const own = cmd.ownership;

    const root = this.#roots.get(own.rootId);
    if (!root) {
      return {
        ok: false,
        reason: "unknown-root",
        message: `Unknown root '${own.rootId}'`,
      };
    }

    if (own.hostInstance !== root.hostInstance) {
      return {
        ok: false,
        reason: "host-instance-mismatch",
        message: `Stale hostInstance '${own.hostInstance}' for root '${own.rootId}'`,
      };
    }

    const win = this.#windows.get(own.windowId);
    if (!win || win.rootId !== own.rootId) {
      return {
        ok: false,
        reason: "window-not-attached",
        message: `Window '${own.windowId}' is not attached to root '${own.rootId}'`,
      };
    }

    if (win.role === "readonly") {
      return {
        ok: false,
        reason: "window-readonly",
        message: `Read-only window '${own.windowId}' cannot write to root '${own.rootId}'`,
      };
    }

    if (root.writerWindowId !== own.windowId) {
      return {
        ok: false,
        reason: "window-not-writer",
        message: `Window '${own.windowId}' does not hold write authority for root '${own.rootId}'`,
      };
    }

    if (win.refreshing) {
      return {
        ok: false,
        reason: "window-refreshing",
        message: `Window '${own.windowId}' is refreshing and cannot submit writes`,
      };
    }

    if (own.epoch !== root.epoch) {
      return {
        ok: false,
        reason: "epoch-mismatch",
        message: `Stale epoch ${own.epoch} for root '${own.rootId}' (current=${root.epoch})`,
      };
    }

    if (root.seenRequestIds.has(own.requestId)) {
      return {
        ok: false,
        reason: "duplicate-request",
        message: `Duplicate requestId '${own.requestId}' for root '${own.rootId}'`,
      };
    }

    let approvalRecord: MutableApprovalRecord | undefined;
    if (cmd.kind === "approval") {
      if (!own.approvalId) {
        return {
          ok: false,
          reason: "missing-approval-id",
          message: "Approval command requires ownership.approvalId",
        };
      }
      approvalRecord = root.approvals.get(own.approvalId);
      if (!approvalRecord) {
        return {
          ok: false,
          reason: "unknown-approval",
          message: `Unknown approvalId '${own.approvalId}' on root '${own.rootId}'`,
        };
      }
      if (approvalRecord.settled) {
        return {
          ok: false,
          reason: "approval-already-settled",
          message: `Approval '${own.approvalId}' is already settled`,
        };
      }
      if (approvalRecord.hostInstance !== root.hostInstance) {
        return {
          ok: false,
          reason: "approval-stale-host",
          message: `Approval '${own.approvalId}' was bound to a stale hostInstance`,
        };
      }
      if (approvalRecord.epoch !== root.epoch) {
        return {
          ok: false,
          reason: "approval-stale-epoch",
          message: `Approval '${own.approvalId}' was bound to stale epoch ${approvalRecord.epoch}`,
        };
      }
      if (approvalRecord.nodePath !== cmd.nodePath) {
        return {
          ok: false,
          reason: "approval-node-path-mismatch",
          message: `Approval '${own.approvalId}' nodePath mismatch`,
        };
      }
    }

    this.#recordSeenRequest(root, own.requestId);
    if (approvalRecord) {
      approvalRecord.settled = true;
      root.settledApprovalOrder.push(approvalRecord.approvalId);
      while (root.settledApprovalOrder.length > this.#maxSettledApprovals) {
        const oldest = root.settledApprovalOrder.shift();
        if (oldest) {
          root.approvals.delete(oldest);
        }
      }
    }

    return {
      ok: true,
      rootId: root.rootId,
      hostInstance: root.hostInstance,
      windowId: own.windowId,
      epoch: root.epoch,
      requestId: own.requestId,
      ...(own.approvalId === undefined ? {} : { approvalId: own.approvalId }),
    };
  }

  getRootState(rootId: string): RootOwnershipState | undefined {
    const root = this.#roots.get(rootId);
    return root ? this.#toRootState(root) : undefined;
  }

  getWindowState(windowId: string): WindowOwnershipState | undefined {
    const win = this.#windows.get(windowId);
    if (!win) {
      return undefined;
    }
    const root = this.#roots.get(win.rootId);
    if (!root) {
      return undefined;
    }
    return {
      windowId: win.windowId,
      rootId: win.rootId,
      role: win.role,
      refreshing: win.refreshing,
      epoch: root.epoch,
    };
  }

  listRoots(): readonly RootOwnershipState[] {
    return [...this.#roots.values()].map((root) => this.#toRootState(root));
  }

  #requireRoot(rootId: string): MutableRootRecord {
    const root = this.#roots.get(rootId);
    if (!root) {
      throw new Error(`Unknown root '${rootId}'`);
    }
    return root;
  }

  #requireWindow(windowId: string): MutableWindowRecord {
    const win = this.#windows.get(windowId);
    if (!win) {
      throw new Error(`Unknown window '${windowId}'`);
    }
    return win;
  }

  #bumpEpoch(root: MutableRootRecord): number {
    root.epoch += 1;
    const prevMax = this.#highestEpochByRoot.get(root.rootId) ?? 0;
    if (root.epoch > prevMax) {
      this.#highestEpochByRoot.set(root.rootId, root.epoch);
    }
    return root.epoch;
  }

  #recordSeenRequest(root: MutableRootRecord, requestId: string): void {
    root.seenRequestIds.add(requestId);
    if (root.seenRequestIds.size > this.#maxSeenRequestIds) {
      const oldest = root.seenRequestIds.values().next().value;
      if (oldest !== undefined) {
        root.seenRequestIds.delete(oldest);
      }
    }
  }

  #toRootState(root: MutableRootRecord): RootOwnershipState {
    const readonlyWindowIds: string[] = [];
    for (const windowId of root.attachedWindows) {
      if (windowId !== root.writerWindowId) {
        readonlyWindowIds.push(windowId);
      }
    }
    const pendingApprovalIds: string[] = [];
    for (const [approvalId, record] of root.approvals) {
      if (
        !record.settled &&
        record.hostInstance === root.hostInstance &&
        record.epoch === root.epoch
      ) {
        pendingApprovalIds.push(approvalId);
      }
    }
    return {
      rootId: root.rootId,
      hostInstance: root.hostInstance,
      epoch: root.epoch,
      writerWindowId: root.writerWindowId,
      readonlyWindowIds,
      pendingApprovalIds,
    };
  }
}
