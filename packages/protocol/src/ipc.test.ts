import { describe, expect, it } from "vitest";
import {
  DesktopRendererStateSchema,
  RuntimeBundleManifestSchema,
  SlotSummarySchema,
  UtilityCommandSchema,
  UtilityEventSchema,
} from "./ipc";
import { SurfaceStore } from "./surface-view";

const VALID_SHA256 = "c25022bac1dec2f1f9cadba4075d377759a3943ec85d3a4b94aeead068365a52";

function makeValidWin32Manifest() {
  return {
    schema: 1 as const,
    ompVersion: "19.8.9",
    ompCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    forkCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    forkPatchedFiles: [] as string[],
    bunVersion: "1.4.5",
    platform: "win32-x64",
    entrypoint: "omp.exe",
    conptyVersion: "1.24.260710001",
    files: [
      { path: "omp.exe", size: 224_991_744, sha256: VALID_SHA256 },
      { path: "pi_natives.win32-x64.node", size: 174_896_384, sha256: VALID_SHA256 },
      { path: "conpty/conpty.dll", size: 109_920, sha256: VALID_SHA256 },
      { path: "conpty/OpenConsole.exe", size: 1_066_296, sha256: VALID_SHA256 },
      { path: "conpty/NOTICE.txt", size: 234, sha256: VALID_SHA256 },
    ],
  };
}

describe("RuntimeBundleManifestSchema", () => {
  it("accepts a valid M0.1 win32 manifest and a valid non-Windows manifest", () => {
    const winManifest = makeValidWin32Manifest();
    expect(RuntimeBundleManifestSchema.safeParse(winManifest).success).toBe(true);

    const linuxManifest = {
      schema: 1 as const,
      ompVersion: "19.8.9",
      ompCommit: "c6884ae",
      forkCommit: "c6884ae",
      forkPatchedFiles: [],
      bunVersion: "1.4.5",
      platform: "linux-x64",
      entrypoint: "omp",
      files: [{ path: "omp", size: 123_456, sha256: VALID_SHA256 }],
    };
    expect(RuntimeBundleManifestSchema.safeParse(linuxManifest).success).toBe(true);
  });

  it("rejects bad schema, path traversal, duplicates, missing entrypoint, missing Windows ConPTY files, and extra keys", () => {
    const base = makeValidWin32Manifest();

    expect(RuntimeBundleManifestSchema.safeParse({ ...base, schema: 2 }).success).toBe(false);
    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        files: [...base.files, { path: "../escape.dll", size: 10, sha256: VALID_SHA256 }],
      }).success,
    ).toBe(false);
    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        files: [...base.files, { path: "conpty\\bad.dll", size: 10, sha256: VALID_SHA256 }],
      }).success,
    ).toBe(false);
    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        files: [...base.files, { path: "bundle.json", size: 10, sha256: VALID_SHA256 }],
      }).success,
    ).toBe(false);
    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        files: [...base.files, { path: "omp.exe", size: 224_991_744, sha256: VALID_SHA256 }],
      }).success,
    ).toBe(false);
    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        entrypoint: "missing.exe",
      }).success,
    ).toBe(false);

    const { conptyVersion: _drop, ...withoutConptyVersion } = base;
    expect(RuntimeBundleManifestSchema.safeParse(withoutConptyVersion).success).toBe(false);

    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        files: base.files.filter((file) => file.path !== "conpty/conpty.dll"),
      }).success,
    ).toBe(false);

    expect(
      RuntimeBundleManifestSchema.safeParse({
        ...base,
        unexpectedField: true,
      }).success,
    ).toBe(false);
  });
});

describe("UtilityCommandSchema, UtilityEventSchema, and DesktopRendererStateSchema", () => {
  it("validates all UtilityCommand variants and rejects malformed commands", () => {
    const commands = [
      { type: "verifyRuntime", requestId: "r1", bundleDir: "D:/omp/resources/omp", expectedVersion: "19.8.9" },
      { type: "openSlot", requestId: "r2", rootId: "root-1", cwd: "D:/repo", windowId: "win-1" },
      { type: "closeSlot", requestId: "r3", rootId: "root-1", keepSurface: true },
      { type: "attachWindow", requestId: "r4", windowId: "win-2", rootId: "root-1", mode: "readonly" },
      { type: "switchWindowRoot", requestId: "r5", windowId: "win-1", nextRootId: "root-2" },
      { type: "handoverWrite", requestId: "r6", rootId: "root-1", toWindowId: "win-2" },
      { type: "beginRefresh", requestId: "r7", windowId: "win-2" },
      { type: "completeRefresh", requestId: "r8", windowId: "win-2" },
      {
        type: "registerApproval",
        requestId: "r9",
        rootId: "root-1",
        approvalId: "app-1",
        nodePath: "layer/approval/allow",
      },
      {
        type: "submitWrite",
        requestId: "r10",
        command: {
          kind: "send",
          ownership: {
            hostInstance: "host-1",
            rootId: "root-1",
            windowId: "win-1",
            epoch: 1,
            requestId: "w-1",
          },
          surfaceId: "s:1",
          nodeId: "dock/input",
          text: "hello",
        },
      },
      { type: "getPoolStatus", requestId: "r11" },
      { type: "shutdown", requestId: "r12", reason: "app-quit" },
    ];

    for (const cmd of commands) {
      expect(UtilityCommandSchema.safeParse(cmd).success).toBe(true);
    }

    expect(UtilityCommandSchema.safeParse({ type: "unknownCmd", requestId: "bad" }).success).toBe(false);
    expect(
      UtilityCommandSchema.safeParse({
        type: "submitWrite",
        requestId: "bad-write",
        command: {
          kind: "send",
          ownership: { hostInstance: "h1", rootId: "r1", windowId: "w1", epoch: 0, requestId: "q1" },
          surfaceId: "s:1",
          nodeId: "n1",
          text: "bad epoch",
        },
      }).success,
    ).toBe(false);
    expect(
      UtilityCommandSchema.safeParse({ type: "getPoolStatus", requestId: "r11", extra: 1 }).success,
    ).toBe(false);
  });

  it("validates all UtilityEvent variants and DesktopRendererStateSchema", () => {
    const store = new SurfaceStore();
    store.open({ id: "s:1", mode: "inline" });
    store.applyFrame({
      sf: "s:1",
      s: 1,
      ops: [["add", "m1", "main", null, { id: "m1", k: "text", p: { text: "hello" } }]],
    });
    const snapshot = store.toSnapshot("s:1");
    expect(snapshot).toBeDefined();

    const slot = SlotSummarySchema.parse({
      rootId: "root-1",
      hostInstance: "host-1",
      cwd: "D:/repo",
      state: "ready",
      epoch: 1,
      writerWindowId: "win-1",
      readonlyWindowIds: ["win-2"],
      pid: 12345,
      lastActiveAtMs: 1_700_000_000_000,
      surfaceId: "s:1",
    });

    const events = [
      { type: "ready", protocolVersion: "3.0.0-m0.2", pid: 4321, startedAtMs: 1_700_000_000_000 },
      { type: "runtimeVerified", requestId: "r1", ok: true, manifest: makeValidWin32Manifest() },
      { type: "slotState", requestId: "r2", slot },
      { type: "surfaceSnapshot", rootId: "root-1", hostInstance: "host-1", epoch: 1, snapshot },
      { type: "writeResult", requestId: "r10", rootId: "root-1", ok: true, epoch: 1 },
      { type: "poolStatus", requestId: "r11", activeSlots: [slot], maxHotSlots: 4, runtimeReady: true },
      { type: "fatalError", code: "BUNDLE_TAMPERED", message: "SHA-256 mismatch", recoverable: false },
    ];

    for (const ev of events) {
      expect(UtilityEventSchema.safeParse(ev).success).toBe(true);
    }

    expect(UtilityEventSchema.safeParse({ type: "bogus" }).success).toBe(false);
    expect(
      UtilityEventSchema.safeParse({
        type: "slotState",
        slot: { ...slot, state: "nonexistent-state" },
      }).success,
    ).toBe(false);

    const rendererState = {
      protocolVersion: "3.0.0-m0.2",
      windowId: "win-1",
      activeRootId: "root-1",
      writeRole: "writer" as const,
      epoch: 1,
      refreshing: false,
      runtimeVerified: true,
      runtimeError: null,
      slots: [slot],
      activeSurface: snapshot ?? null,
    };
    expect(DesktopRendererStateSchema.safeParse(rendererState).success).toBe(true);
    expect(
      DesktopRendererStateSchema.safeParse({ ...rendererState, writeRole: "admin" }).success,
    ).toBe(false);
  });
});
