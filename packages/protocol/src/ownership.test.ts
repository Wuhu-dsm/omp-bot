import { describe, expect, it } from "vitest";
import {
  OwnershipRegistry,
  type OwnedWriteCommand,
  type OwnershipDecision,
} from "./ownership";

interface DeliveredWrite {
  readonly rootId: string;
  readonly windowId: string;
  readonly kind: OwnedWriteCommand["kind"];
  readonly requestId: string;
  readonly text?: string;
  readonly settledApprovalId?: string;
}

interface PendingApproval {
  readonly approvalId: string;
  readonly nodePath: string;
  settled: boolean;
}

/**
 * Test-only naive baseline with NO ownership/epoch/host/approvalId guard.
 * Demonstrates all 5 G1 failure classes so tests prove the protection actually prevents real misdelivery.
 */
class UnprotectedDirectRelay {
  readonly delivered: DeliveredWrite[] = [];
  readonly #approvals = new Map<string, PendingApproval[]>();

  registerApproval(rootId: string, approvalId: string, nodePath: string): void {
    const list = this.#approvals.get(rootId) ?? [];
    list.push({ approvalId, nodePath, settled: false });
    this.#approvals.set(rootId, list);
  }

  pendingApprovals(rootId: string): readonly string[] {
    return (this.#approvals.get(rootId) ?? [])
      .filter((entry) => !entry.settled)
      .map((entry) => entry.approvalId);
  }

  submit(command: OwnedWriteCommand): boolean {
    if (command.kind === "approval") {
      // Naive bug: matches first unsettled approval by nodePath alone, ignoring approvalId/epoch/host.
      const list = this.#approvals.get(command.ownership.rootId) ?? [];
      const match = list.find((entry) => !entry.settled && entry.nodePath === command.nodePath);
      if (!match) {
        return false;
      }
      match.settled = true;
      this.delivered.push({
        rootId: command.ownership.rootId,
        windowId: command.ownership.windowId,
        kind: "approval",
        requestId: command.ownership.requestId,
        settledApprovalId: match.approvalId,
      });
      return true;
    }

    this.delivered.push({
      rootId: command.ownership.rootId,
      windowId: command.ownership.windowId,
      kind: command.kind,
      requestId: command.ownership.requestId,
      ...("text" in command ? { text: command.text } : {}),
    });
    return true;
  }
}

class ProtectedRelay {
  readonly registry: OwnershipRegistry;
  readonly delivered: DeliveredWrite[] = [];

  constructor(registry: OwnershipRegistry) {
    this.registry = registry;
  }

  submit(command: OwnedWriteCommand): OwnershipDecision {
    const decision = this.registry.authorizeWrite(command);
    if (!decision.ok) {
      return decision;
    }
    this.delivered.push({
      rootId: decision.rootId,
      windowId: decision.windowId,
      kind: command.kind,
      requestId: decision.requestId,
      ...("text" in command ? { text: command.text } : {}),
      ...(decision.approvalId ? { settledApprovalId: decision.approvalId } : {}),
    });
    return decision;
  }
}

function sendCommand(params: {
  hostInstance: string;
  rootId: string;
  windowId: string;
  epoch: number;
  requestId: string;
  text: string;
}): OwnedWriteCommand {
  return {
    kind: "send",
    ownership: {
      hostInstance: params.hostInstance,
      rootId: params.rootId,
      windowId: params.windowId,
      epoch: params.epoch,
      requestId: params.requestId,
    },
    surfaceId: `sf:${params.rootId}`,
    nodeId: "dock/composer/input",
    text: params.text,
  };
}

function approvalCommand(params: {
  hostInstance: string;
  rootId: string;
  windowId: string;
  epoch: number;
  requestId: string;
  approvalId?: string;
  nodePath: string;
  decision?: string;
}): OwnedWriteCommand {
  return {
    kind: "approval",
    ownership: {
      hostInstance: params.hostInstance,
      rootId: params.rootId,
      windowId: params.windowId,
      epoch: params.epoch,
      requestId: params.requestId,
      ...(params.approvalId === undefined ? {} : { approvalId: params.approvalId }),
    },
    surfaceId: `sf:${params.rootId}`,
    nodePath: params.nodePath,
    decision: params.decision ?? "allow_once",
  };
}

describe("OwnershipRegistry G1 paired proof (unprotected baseline vs protected path)", () => {
  it("class 1 (cross-root send): unprotected misdelivers to root B while protected rejects with 0 side effects", () => {
    const unprotected = new UnprotectedDirectRelay();
    const registry = new OwnershipRegistry();
    const protectedRelay = new ProtectedRelay(registry);

    const { epoch: epochA } = registry.registerRoot("root-A", "host-A1", "win-1");
    const { epoch: epochB } = registry.registerRoot("root-B", "host-B1", "win-2");

    // win-1 (attached to root-A) erroneously submits a command targeting root-B
    const crossRootCmd = sendCommand({
      hostInstance: "host-B1",
      rootId: "root-B",
      windowId: "win-1",
      epoch: epochB,
      requestId: "req-cross-1",
      text: "leaked prompt",
    });

    expect(unprotected.submit(crossRootCmd)).toBe(true);
    expect(unprotected.delivered).toHaveLength(1);
    expect(unprotected.delivered[0]?.rootId).toBe("root-B");

    const decision = protectedRelay.submit(crossRootCmd);
    expect(decision).toMatchObject({ ok: false, reason: "window-not-attached" });
    expect(protectedRelay.delivered).toHaveLength(0);

    // Legitimate root-A write by win-1 still executes exactly once
    const validA = protectedRelay.submit(
      sendCommand({
        hostInstance: "host-A1",
        rootId: "root-A",
        windowId: "win-1",
        epoch: epochA,
        requestId: "req-valid-a",
        text: "intended for A",
      }),
    );
    expect(validA).toMatchObject({ ok: true, rootId: "root-A", epoch: epochA });
    expect(protectedRelay.delivered).toHaveLength(1);
  });

  it("class 2 (switch A -> B -> A stale epoch): unprotected delivers stale epoch while protected rejects and accepts new epoch once", () => {
    const unprotected = new UnprotectedDirectRelay();
    const registry = new OwnershipRegistry();
    const protectedRelay = new ProtectedRelay(registry);

    const { epoch: epochA1 } = registry.registerRoot("root-A", "host-A1", "win-1");
    registry.registerRoot("root-B", "host-B1", null);

    // Delayed event captured on root-A at epoch 1
    const staleA = sendCommand({
      hostInstance: "host-A1",
      rootId: "root-A",
      windowId: "win-1",
      epoch: epochA1,
      requestId: "req-stale-a1",
      text: "delayed before switch",
    });

    // Switch A -> B -> A
    const onB = registry.switchWindowRoot("win-1", "root-B");
    expect(onB.role).toBe("writer");
    const backOnA = registry.switchWindowRoot("win-1", "root-A");
    expect(backOnA.role).toBe("writer");
    expect(backOnA.epoch).toBeGreaterThan(epochA1);

    // Unprotected baseline misdelivers stale epoch-1 event
    expect(unprotected.submit(staleA)).toBe(true);
    expect(unprotected.delivered).toHaveLength(1);

    // Protected path rejects stale epoch-1 event with 0 side effects
    expect(protectedRelay.submit(staleA)).toMatchObject({ ok: false, reason: "epoch-mismatch" });
    expect(protectedRelay.delivered).toHaveLength(0);

    // Fresh current-epoch write executes exactly once
    const fresh = protectedRelay.submit(
      sendCommand({
        hostInstance: "host-A1",
        rootId: "root-A",
        windowId: "win-1",
        epoch: backOnA.epoch,
        requestId: "req-fresh-a",
        text: "fresh after return",
      }),
    );
    expect(fresh).toMatchObject({ ok: true, epoch: backOnA.epoch });
    expect(protectedRelay.delivered).toHaveLength(1);
  });

  it("class 3 (mid-refresh and post-refresh stale send): blocks during refresh, rejects pre-refresh epoch, accepts post-refresh epoch once", () => {
    const unprotected = new UnprotectedDirectRelay();
    const registry = new OwnershipRegistry();
    const protectedRelay = new ProtectedRelay(registry);

    const { epoch: beforeRefreshEpoch } = registry.registerRoot("root-A", "host-A1", "win-1");
    registry.attachReadOnlyWindow("win-ro", "root-A");

    const preRefreshCmd = sendCommand({
      hostInstance: "host-A1",
      rootId: "root-A",
      windowId: "win-1",
      epoch: beforeRefreshEpoch,
      requestId: "req-pre-refresh",
      text: "typed before reload",
    });

    // Refreshing a readonly observer window must NOT disrupt the active writer's epoch
    registry.beginWindowRefresh("win-ro");
    const roDone = registry.completeWindowRefresh("win-ro");
    expect(roDone.epoch).toBe(beforeRefreshEpoch);

    // Begin writer refresh: writes must be blocked
    registry.beginWindowRefresh("win-1");
    expect(unprotected.submit(preRefreshCmd)).toBe(true);
    expect(protectedRelay.submit(preRefreshCmd)).toMatchObject({ ok: false, reason: "window-refreshing" });
    expect(protectedRelay.delivered).toHaveLength(0);

    // Complete writer refresh: epoch bumps so pre-refresh write is permanently stale
    const { epoch: afterRefreshEpoch } = registry.completeWindowRefresh("win-1");
    expect(afterRefreshEpoch).toBeGreaterThan(beforeRefreshEpoch);
    expect(protectedRelay.submit(preRefreshCmd)).toMatchObject({ ok: false, reason: "epoch-mismatch" });
    expect(protectedRelay.delivered).toHaveLength(0);

    // Fresh post-refresh write executes exactly once
    const postRefresh = protectedRelay.submit(
      sendCommand({
        hostInstance: "host-A1",
        rootId: "root-A",
        windowId: "win-1",
        epoch: afterRefreshEpoch,
        requestId: "req-post-refresh",
        text: "typed after reload",
      }),
    );
    expect(postRefresh).toMatchObject({ ok: true, epoch: afterRefreshEpoch });
    expect(protectedRelay.delivered).toHaveLength(1);
  });

  it("class 4 (post-handover old-writer send): demotes old writer to readonly, rejects its delayed send, grants new writer authority", () => {
    const unprotected = new UnprotectedDirectRelay();
    const registry = new OwnershipRegistry();
    const protectedRelay = new ProtectedRelay(registry);

    const { epoch: initialEpoch } = registry.registerRoot("root-A", "host-A1", "win-1");
    registry.attachReadOnlyWindow("win-2", "root-A");

    // Readonly window cannot write before handover
    expect(
      protectedRelay.submit(
        sendCommand({
          hostInstance: "host-A1",
          rootId: "root-A",
          windowId: "win-2",
          epoch: initialEpoch,
          requestId: "req-ro-attempt",
          text: "unauthorized",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "window-readonly" });

    // Handover write authority from win-1 to win-2
    const handover = registry.handoverWriteAuthority("root-A", "win-2");
    expect(handover.previousWriterWindowId).toBe("win-1");
    expect(handover.epoch).toBeGreaterThan(initialEpoch);
    expect(registry.getWindowState("win-1")?.role).toBe("readonly");
    expect(registry.getWindowState("win-2")?.role).toBe("writer");

    const delayedOldWriter = sendCommand({
      hostInstance: "host-A1",
      rootId: "root-A",
      windowId: "win-1",
      epoch: initialEpoch,
      requestId: "req-old-writer",
      text: "from demoted window",
    });

    expect(unprotected.submit(delayedOldWriter)).toBe(true);
    expect(unprotected.delivered).toHaveLength(1);

    expect(protectedRelay.submit(delayedOldWriter)).toMatchObject({ ok: false, reason: "window-readonly" });
    expect(protectedRelay.delivered).toHaveLength(0);

    // New writer executes exactly once with new epoch
    const validNewWriter = protectedRelay.submit(
      sendCommand({
        hostInstance: "host-A1",
        rootId: "root-A",
        windowId: "win-2",
        epoch: handover.epoch,
        requestId: "req-new-writer",
        text: "from new writer",
      }),
    );
    expect(validNewWriter).toMatchObject({ ok: true, windowId: "win-2", epoch: handover.epoch });
    expect(protectedRelay.delivered).toHaveLength(1);
  });

  it("class 5 (replayed approval on identical button node path): unprotected settles second approval while protected rejects replay", () => {
    const unprotected = new UnprotectedDirectRelay();
    const registry = new OwnershipRegistry();
    const protectedRelay = new ProtectedRelay(registry);

    const { epoch } = registry.registerRoot("root-A", "host-A1", "win-1");
    const sharedButtonPath = "layer/approval/buttons/allow";

    // First approval registered and validly settled on both relays
    unprotected.registerApproval("root-A", "app-1", sharedButtonPath);
    registry.registerApproval("root-A", "app-1", sharedButtonPath);

    const firstApproval = approvalCommand({
      hostInstance: "host-A1",
      rootId: "root-A",
      windowId: "win-1",
      epoch,
      requestId: "req-app-1",
      approvalId: "app-1",
      nodePath: sharedButtonPath,
    });
    expect(unprotected.submit(firstApproval)).toBe(true);
    expect(protectedRelay.submit(firstApproval)).toMatchObject({ ok: true, approvalId: "app-1" });

    // Second approval raised on the EXACT SAME button node path
    unprotected.registerApproval("root-A", "app-2", sharedButtonPath);
    registry.registerApproval("root-A", "app-2", sharedButtonPath);

    // Delayed replay of app-1 arrives (even with a distinct requestId)
    const replayedFirst = approvalCommand({
      hostInstance: "host-A1",
      rootId: "root-A",
      windowId: "win-1",
      epoch,
      requestId: "req-app-1-replay",
      approvalId: "app-1",
      nodePath: sharedButtonPath,
    });

    // Unprotected baseline misdelivers and WRONGLY settles app-2!
    expect(unprotected.submit(replayedFirst)).toBe(true);
    expect(unprotected.pendingApprovals("root-A")).toEqual([]);
    expect(unprotected.delivered[1]?.settledApprovalId).toBe("app-2");

    // Protected path rejects the replay and leaves app-2 strictly pending!
    expect(protectedRelay.submit(replayedFirst)).toMatchObject({
      ok: false,
      reason: "approval-already-settled",
    });
    expect(registry.getRootState("root-A")?.pendingApprovalIds).toEqual(["app-2"]);
    expect(protectedRelay.delivered).toHaveLength(1);

    // Approval without approvalId or wrong nodePath is also rejected
    expect(
      protectedRelay.submit(
        approvalCommand({
          hostInstance: "host-A1",
          rootId: "root-A",
          windowId: "win-1",
          epoch,
          requestId: "req-missing-id",
          nodePath: sharedButtonPath,
        }),
      ),
    ).toMatchObject({ ok: false, reason: "missing-approval-id" });

    expect(
      protectedRelay.submit(
        approvalCommand({
          hostInstance: "host-A1",
          rootId: "root-A",
          windowId: "win-1",
          epoch,
          requestId: "req-wrong-path",
          approvalId: "app-2",
          nodePath: "layer/other/allow",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "approval-node-path-mismatch" });

    // Legitimate approval for app-2 succeeds exactly once
    const validSecond = protectedRelay.submit(
      approvalCommand({
        hostInstance: "host-A1",
        rootId: "root-A",
        windowId: "win-1",
        epoch,
        requestId: "req-app-2",
        approvalId: "app-2",
        nodePath: sharedButtonPath,
      }),
    );
    expect(validSecond).toMatchObject({ ok: true, approvalId: "app-2" });
    expect(registry.getRootState("root-A")?.pendingApprovalIds).toEqual([]);
    expect(protectedRelay.delivered).toHaveLength(2);
  });
});

describe("OwnershipRegistry duplicate requestId, host rebind, and boundary validation", () => {
  it("rejects duplicate requestIds without burning requestIds on failed checks, and invalidates hostInstance on rebind", () => {
    const registry = new OwnershipRegistry();
    const { epoch } = registry.registerRoot("root-1", "host-v1", "win-1");
    registry.registerApproval("root-1", "app-old", "layer/approval/allow");

    // Failed attempt with stale epoch must NOT burn requestId "req-1"
    expect(
      registry.authorizeWrite(
        sendCommand({
          hostInstance: "host-v1",
          rootId: "root-1",
          windowId: "win-1",
          epoch: epoch + 99,
          requestId: "req-1",
          text: "wrong epoch",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "epoch-mismatch" });

    // Valid request with "req-1" succeeds once, then replay is rejected as duplicate
    const okCmd = sendCommand({
      hostInstance: "host-v1",
      rootId: "root-1",
      windowId: "win-1",
      epoch,
      requestId: "req-1",
      text: "once",
    });
    expect(registry.authorizeWrite(okCmd)).toMatchObject({ ok: true, requestId: "req-1" });
    expect(registry.authorizeWrite(okCmd)).toMatchObject({ ok: false, reason: "duplicate-request" });

    // Rebinding hostInstance (hibernate wake / restart) invalidates old hostInstance, bumps epoch, and clears pending approvals
    const rebound = registry.rebindHostInstance("root-1", "host-v2");
    expect(rebound.hostInstance).toBe("host-v2");
    expect(rebound.epoch).toBeGreaterThan(epoch);
    expect(registry.getRootState("root-1")?.pendingApprovalIds).toEqual([]);

    expect(
      registry.authorizeWrite(
        sendCommand({
          hostInstance: "host-v1",
          rootId: "root-1",
          windowId: "win-1",
          epoch: rebound.epoch,
          requestId: "req-old-host",
          text: "stale host",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "host-instance-mismatch" });

    expect(
      registry.authorizeWrite(
        approvalCommand({
          hostInstance: "host-v2",
          rootId: "root-1",
          windowId: "win-1",
          epoch: rebound.epoch,
          requestId: "req-cleared-app",
          approvalId: "app-old",
          nodePath: "layer/approval/allow",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "unknown-approval" });

    // Zod boundary rejects malformed commands cleanly
    expect(registry.authorizeWrite({ kind: "send", ownership: { epoch: 0 } })).toMatchObject({
      ok: false,
      reason: "invalid-command",
    });

    // Unregister + re-register continues monotonic epoch
    expect(registry.unregisterRoot("root-1")).toBe(true);
    expect(registry.listRoots()).toEqual([]);
    const reopened = registry.registerRoot("root-1", "host-v3", "win-1");
    expect(reopened.epoch).toBeGreaterThan(rebound.epoch);
  });

  it("attaches a window switching onto an already-owned root as readonly without disrupting the existing writer", () => {
    const registry = new OwnershipRegistry();
    const { epoch: epochA } = registry.registerRoot("root-A", "host-A1", "win-1");
    const { epoch: epochB } = registry.registerRoot("root-B", "host-B1", "win-2");

    // win-1 switches to root-B (which win-2 already owns): win-1 becomes readonly, win-2 keeps epochB
    const switched = registry.switchWindowRoot("win-1", "root-B");
    expect(switched).toEqual({ rootId: "root-B", epoch: epochB, role: "readonly" });
    expect(registry.getRootState("root-A")?.writerWindowId).toBeNull();
    expect(registry.getRootState("root-A")?.epoch).toBeGreaterThan(epochA);

    expect(
      registry.authorizeWrite(
        sendCommand({
          hostInstance: "host-B1",
          rootId: "root-B",
          windowId: "win-1",
          epoch: epochB,
          requestId: "req-win1-ro",
          text: "cannot steal write",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "window-readonly" });

    expect(
      registry.authorizeWrite(
        sendCommand({
          hostInstance: "host-B1",
          rootId: "root-B",
          windowId: "win-2",
          epoch: epochB,
          requestId: "req-win2-valid",
          text: "still writer",
        }),
      ),
    ).toMatchObject({ ok: true, windowId: "win-2", epoch: epochB });
  });
});
