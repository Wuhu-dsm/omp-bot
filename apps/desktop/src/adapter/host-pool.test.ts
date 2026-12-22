import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  encodeTspApc,
  encodeTspJson,
  encodeTspOsc877,
  type SurfaceSnapshot,
  type UtilityEvent,
} from "@omp-bot/protocol";
import { HostPoolManager, type SlotSpawnRequest } from "./host-pool";
import { OmpSlot, type SlotTransport } from "./omp-slot";
import { BUNDLE_MANIFEST, BUNDLE_SCHEMA } from "./runtime-verifier";
import { isProcessAlive } from "./windows";

const REAL_M01_BUNDLE_DIR = "D:\\AI-STUDY\\omp-bot\\out\\m0-1\\resources\\omp";
const TEST_TMP_ROOT = path.resolve(process.cwd(), "out", "test-tmp");
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  await fsp.mkdir(TEST_TMP_ROOT, { recursive: true });
  const dir = await fsp.mkdtemp(path.join(TEST_TMP_ROOT, prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(content: Buffer | string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

async function createSyntheticBundle(options?: { tamperConpty?: boolean }): Promise<string> {
  const dir = await makeTempDir("omp-bundle-");
  const filesMap: Record<string, Buffer> = {
    "omp.exe": Buffer.from("MZ-fake-omp-binary-v19.8.9"),
    "pi_natives.win32-x64.node": Buffer.from("fake-pi-natives"),
    "conpty/conpty.dll": Buffer.from("fake-conpty-dll-0123456789"),
    "conpty/OpenConsole.exe": Buffer.from("fake-openconsole-exe"),
  };

  for (const [rel, data] of Object.entries(filesMap)) {
    const full = path.join(dir, ...rel.split("/"));
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, data);
  }

  const manifest = {
    schema: BUNDLE_SCHEMA,
    ompVersion: "19.8.9",
    ompCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    forkCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    forkPatchedFiles: [],
    bunVersion: "1.4.5",
    platform: "win32-x64",
    entrypoint: "omp.exe",
    conptyVersion: "1.24.260710001",
    files: Object.entries(filesMap).map(([rel, data]) => ({
      path: rel,
      size: data.byteLength,
      sha256: sha256Hex(data),
    })),
  };

  await fsp.writeFile(path.join(dir, BUNDLE_MANIFEST), JSON.stringify(manifest, null, 2), "utf8");

  if (options?.tamperConpty) {
    const dllPath = path.join(dir, "conpty", "conpty.dll");
    const tampered = Buffer.from(filesMap["conpty/conpty.dll"]!);
    tampered[0] = (tampered[0]! ^ 0xff) & 0xff;
    await fsp.writeFile(dllPath, tampered);
  }

  return dir;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs: number,
  intervalMs = 25,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (predicate()) {
      return true;
    }
    await sleep(intervalMs);
  }
  return predicate();
}

function buildIsolatedOmpEnv(baseDir: string): Record<string, string> {
  const home = path.join(baseDir, "home");
  const agent = path.join(baseDir, "agent");
  const daemon = path.join(baseDir, "daemon");
  const tmp = path.join(baseDir, "tmp");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(agent, { recursive: true });
  fs.mkdirSync(daemon, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });

  return {
    SystemRoot: process.env.SystemRoot ?? "C:\\Windows",
    COMSPEC: process.env.COMSPEC ?? "C:\\Windows\\System32\\cmd.exe",
    PATH: process.env.PATH ?? "C:\\Windows\\System32;C:\\Windows",
    PATHEXT: process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    TEMP: tmp,
    TMP: tmp,
    PI_CODING_AGENT_DIR: agent,
    OMP_DAEMON_DIR: daemon,
    OMP_DAEMON_IDLE_GRACE_MS: "1000",
    NO_PROXY: "localhost,127.0.0.1,::1",
  };
}

class FakeTransport implements SlotTransport {
  readonly pid: number;
  readonly exited: Promise<number>;
  readonly writes: string[] = [];
  readonly resizes: Array<{ cols: number; rows: number }> = [];
  closed = false;

  readonly #dataListeners = new Set<(chunk: Uint8Array) => void>();
  readonly #exitListeners = new Set<(exitCode: number) => void>();
  #resolveExited!: (code: number) => void;
  #exitCode: number | null = null;

  constructor(pid: number) {
    this.pid = pid;
    this.exited = new Promise<number>((resolve) => {
      this.#resolveExited = resolve;
    });
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.#dataListeners.add(cb);
    return () => {
      this.#dataListeners.delete(cb);
    };
  }

  onExit(cb: (exitCode: number) => void): () => void {
    this.#exitListeners.add(cb);
    return () => {
      this.#exitListeners.delete(cb);
    };
  }

  write(data: string | Uint8Array): void {
    if (this.closed) {
      throw new Error("FakeTransport is closed");
    }
    const text = typeof data === "string" ? data : Buffer.from(data).toString("utf8");
    this.writes.push(text);
  }

  resize(cols: number, rows: number): void {
    if (this.closed) {
      throw new Error("FakeTransport is closed");
    }
    this.resizes.push({ cols, rows });
  }

  async close(): Promise<number> {
    if (!this.closed) {
      this.closed = true;
      this.emitExit(0);
    }
    return this.#exitCode ?? 0;
  }

  emitStdout(text: string): void {
    const bytes = new Uint8Array(Buffer.from(text, "utf8"));
    for (const listener of [...this.#dataListeners]) {
      listener(bytes);
    }
  }

  emitExit(code: number): void {
    if (this.#exitCode !== null) {
      return;
    }
    this.#exitCode = code;
    this.#resolveExited(code);
    for (const listener of [...this.#exitListeners]) {
      listener(code);
    }
    this.#exitListeners.clear();
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

describe("OmpSlot VT probe and TSP protocol handling", () => {
  it("answers split DA1 and OSC 11 probes immediately and handles hello/blobs/frames/desync", async () => {
    const transport = new FakeTransport(1001);
    const snapshots: SurfaceSnapshot[] = [];
    const states: string[] = [];

    const slot = new OmpSlot({
      rootId: "root-slot-test",
      cwd: "D:\\work",
      cols: 128,
      rows: 42,
      callbacks: {
        onStateChange: (s) => states.push(s.state),
        onSurfaceSnapshot: (_s, snap) => snapshots.push(snap),
      },
    });

    slot.start(() => transport);
    expect(slot.state).toBe("handshaking");

    // Split DA1 across two chunks and verify a single immediate reply, plus OSC 11 and DA1 0c
    transport.emitStdout("boot\x1b[");
    expect(transport.writes).toHaveLength(0);
    transport.emitStdout("c");
    expect(transport.writes).toEqual(["\x1b[?1;0c"]);

    // Subsequent unrelated chunk must NOT re-trigger the already-answered DA1 in the sliding tail
    transport.emitStdout("plain-output");
    expect(transport.writes).toHaveLength(1);

    transport.emitStdout("\x1b[0c\x1b]11;?\x07");
    expect(transport.writes.slice(1)).toEqual(["\x1b[?1;0c", "\x1b]11;rgb:1111/1313/1818\x07"]);

    // TSP hello handshake followed immediately by DA1 sentinel in the same chunk:
    // r:hello MUST be written BEFORE the DA1 sentinel reply.
    const writesBeforeHello = transport.writes.length;
    transport.emitStdout(
      `${encodeTspJson("q", { q: "hello", v: [1], app: "omp", ver: "19.8.9" })}\x1b[c`,
    );
    expect(transport.writes.length).toBe(writesBeforeHello + 2);
    const helloWire = transport.writes[writesBeforeHello]!;
    const sentinelWire = transport.writes[writesBeforeHello + 1]!;
    expect(helloWire.startsWith("\x1b]877;tsp;r;")).toBe(true);
    expect(helloWire).toContain('"r":"hello"');
    expect(helloWire).toContain('"term":"omp-bot"');
    expect(helloWire).toContain('"cols":128');
    expect(sentinelWire).toBe("\x1b[?1;0c");

    // Blob upload + blobs query
    transport.emitStdout(encodeTspApc("b", "QUJD", { id: "blob-1", mime: "image/png" }));
    transport.emitStdout(encodeTspJson("q", { q: "blobs", ids: ["blob-1", "blob-missing"] }));
    expect(transport.writes.at(-1)).toBe(encodeTspOsc877("r", { r: "blobs", have: ["blob-1"] }));

    // Open surface + first frame -> transitions to ready + sends ack + emits snapshot
    transport.emitStdout(encodeTspJson("o", { id: "sf-1", mode: "screen", title: "OMP" }));
    transport.emitStdout(
      encodeTspJson("f", {
        sf: "sf-1",
        s: 1,
        ops: [
          ["add", "dock/composer", "dock", null, { id: "dock/composer", k: "editor", p: { text: "" } }],
        ],
      }),
    );

    expect(slot.state).toBe("ready");
    expect(transport.writes.at(-1)).toBe(encodeTspOsc877("e", { ev: "ack", sf: "sf-1", s: 1 }));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.nodes["dock/composer"]?.kind).toBe("editor");

    // Missing frame gap -> transitions to desynced + sends error event
    transport.emitStdout(encodeTspJson("f", { sf: "sf-1", s: 5, ops: [] }));
    expect(slot.state).toBe("desynced");
    expect(transport.writes.at(-1)).toContain('"ev":"error"');

    // Idempotent close
    await slot.close();
    await slot.close();
    expect(slot.state).toBe("closed");
    expect(transport.closed).toBe(true);
    expect(states).toContain("ready");
    expect(states).toContain("desynced");
    expect(states.at(-1)).toBe("closed");
  });
});

describe("HostPoolManager runtime gate & G1 ownership enforcement", () => {
  it("refuses openSlot with 0 spawns when runtime is unverified or tampered", async () => {
    let spawnCount = 0;
    const pool = new HostPoolManager({
      spawnTransport: () => {
        spawnCount += 1;
        return new FakeTransport(2000 + spawnCount);
      },
    });

    try {
      // 1) Before verifyRuntime
      const unverifiedEvents = await pool.handleCommand({
        type: "openSlot",
        requestId: "req-open-unverified",
        rootId: "root-a",
        cwd: "D:\\work",
        windowId: "win-1",
      });
      expect(spawnCount).toBe(0);
      expect(unverifiedEvents).toHaveLength(1);
      expect(unverifiedEvents[0]?.type).toBe("slotState");
      if (unverifiedEvents[0]?.type === "slotState") {
        expect(unverifiedEvents[0].slot.state).toBe("error");
        expect(unverifiedEvents[0].slot.lastError).toBeTruthy();
      }
      expect(pool.listSlotSummaries()).toHaveLength(0);

      // 2) After verifying a tampered bundle
      const tamperedDir = await createSyntheticBundle({ tamperConpty: true });
      const verifyEvents = await pool.handleCommand({
        type: "verifyRuntime",
        requestId: "req-verify-tampered",
        bundleDir: tamperedDir,
      });
      expect(verifyEvents[0]?.type).toBe("runtimeVerified");
      if (verifyEvents[0]?.type === "runtimeVerified") {
        expect(verifyEvents[0].ok).toBe(false);
        expect(verifyEvents[0].error).toContain("SHA-256");
      }
      expect(pool.runtimeVerified).toBe(false);

      const postTamperOpen = await pool.handleCommand({
        type: "openSlot",
        requestId: "req-open-tampered",
        rootId: "root-a",
        cwd: "D:\\work",
        windowId: "win-1",
      });
      expect(spawnCount).toBe(0);
      expect(postTamperOpen[0]?.type).toBe("slotState");
      if (postTamperOpen[0]?.type === "slotState") {
        expect(postTamperOpen[0].slot.state).toBe("error");
      }
    } finally {
      await pool.disposeAll();
    }
  });

  it("enforces G1 ownership isolation across 2 roots and 2 windows with 0 bytes on every rejected write", async () => {
    const bundleDir = await createSyntheticBundle();
    const transports = new Map<string, FakeTransport>();
    const spawnRequests: SlotSpawnRequest[] = [];
    let nextPid = 4000;

    const pool = new HostPoolManager({
      spawnTransport: (req) => {
        spawnRequests.push(req);
        const transport = new FakeTransport(++nextPid);
        transports.set(req.rootId, transport);
        return transport;
      },
    });

    try {
      const verifyRes = await pool.handleCommand({
        type: "verifyRuntime",
        requestId: "req-verify",
        bundleDir,
      });
      expect(verifyRes[0]?.type).toBe("runtimeVerified");
      expect(pool.runtimeVerified).toBe(true);

      // Open two concurrent roots in two separate windows
      const openA = await pool.handleCommand({
        type: "openSlot",
        requestId: "req-open-a",
        rootId: "root-a",
        cwd: "D:\\proj-a",
        windowId: "win-1",
      });
      const openB = await pool.handleCommand({
        type: "openSlot",
        requestId: "req-open-b",
        rootId: "root-b",
        cwd: "D:\\proj-b",
        windowId: "win-2",
      });

      const slotA = openA.find((e) => e.type === "slotState")!;
      const slotB = openB.find((e) => e.type === "slotState")!;
      expect(slotA.type).toBe("slotState");
      expect(slotB.type).toBe("slotState");
      if (slotA.type !== "slotState" || slotB.type !== "slotState") {
        throw new Error("Expected slotState events");
      }

      const hostA = slotA.slot.hostInstance;
      const epochA1 = slotA.slot.epoch;
      const hostB = slotB.slot.hostInstance;
      const epochB1 = slotB.slot.epoch;
      const transportA = transports.get("root-a")!;
      const transportB = transports.get("root-b")!;
      expect(spawnRequests).toHaveLength(2);
      expect(hostA).not.toBe(hostB);

      const totalWrites = () => transportA.writes.length + transportB.writes.length;

      // 1) Valid write delivers OSC 877 ev:"send" to root-a exactly once, 0 bytes to root-b
      const validWrite = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-valid-1",
        command: {
          kind: "send",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-1",
            epoch: epochA1,
            requestId: "wr-1",
          },
          surfaceId: "s:1",
          nodeId: "dock/composer",
          text: "hello root-a",
        },
      });
      expect(validWrite[0]).toMatchObject({
        type: "writeResult",
        requestId: "cmd-valid-1",
        rootId: "root-a",
        ok: true,
        epoch: epochA1,
      });
      expect(transportA.writes).toEqual([
        encodeTspOsc877("e", { ev: "send", sf: "s:1", id: "dock/composer", text: "hello root-a" }),
      ]);
      expect(transportB.writes).toHaveLength(0);

      // 2) Duplicate requestId rejected -> 0 bytes
      const writesBefore = totalWrites();
      const dupWrite = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-dup",
        command: {
          kind: "send",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-1",
            epoch: epochA1,
            requestId: "wr-1",
          },
          surfaceId: "s:1",
          nodeId: "dock/composer",
          text: "duplicate",
        },
      });
      expect(dupWrite[0]).toMatchObject({ type: "writeResult", ok: false, reason: "duplicate-request" });
      expect(totalWrites()).toBe(writesBefore);

      // 3) Cross-root write (win-1 targeting root-b) rejected -> 0 bytes
      const crossRoot = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-cross-root",
        command: {
          kind: "send",
          ownership: {
            hostInstance: hostB,
            rootId: "root-b",
            windowId: "win-1",
            epoch: epochB1,
            requestId: "wr-cross-1",
          },
          surfaceId: "s:1",
          nodeId: "dock/composer",
          text: "cross-root-leak",
        },
      });
      expect(crossRoot[0]).toMatchObject({ type: "writeResult", ok: false, reason: "window-not-attached" });
      expect(totalWrites()).toBe(writesBefore);

      // 4) Switch win-1 from root-a -> root-b -> root-a; stale epochA1 MUST fail
      await pool.handleCommand({
        type: "switchWindowRoot",
        requestId: "req-switch-to-b",
        windowId: "win-1",
        nextRootId: "root-b",
      });
      const switchBack = await pool.handleCommand({
        type: "switchWindowRoot",
        requestId: "req-switch-back-a",
        windowId: "win-1",
        nextRootId: "root-a",
      });
      const slotAAfterSwitch = switchBack.find(
        (e): e is Extract<UtilityEvent, { readonly type: "slotState" }> =>
          e.type === "slotState" && e.slot.rootId === "root-a",
      )!;
      const epochA2 = slotAAfterSwitch.slot.epoch;
      expect(epochA2).toBeGreaterThan(epochA1);

      const staleAfterSwitch = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-stale-switch",
        command: {
          kind: "paste",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-1",
            epoch: epochA1,
            requestId: "wr-stale-1",
          },
          text: "stale paste",
        },
      });
      expect(staleAfterSwitch[0]).toMatchObject({
        type: "writeResult",
        ok: false,
        reason: "epoch-mismatch",
      });
      expect(totalWrites()).toBe(writesBefore);

      // 5) Refresh pause blocks writes; completeRefresh bumps epoch
      await pool.handleCommand({
        type: "beginRefresh",
        requestId: "req-refresh-begin",
        windowId: "win-1",
      });
      const duringRefresh = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-during-refresh",
        command: {
          kind: "key",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-1",
            epoch: epochA2,
            requestId: "wr-refresh-1",
          },
          rawInput: "\r",
        },
      });
      expect(duringRefresh[0]).toMatchObject({
        type: "writeResult",
        ok: false,
        reason: "window-refreshing",
      });
      expect(totalWrites()).toBe(writesBefore);

      const completeRefresh = await pool.handleCommand({
        type: "completeRefresh",
        requestId: "req-refresh-end",
        windowId: "win-1",
      });
      const slotAAfterRefresh = completeRefresh.find(
        (e): e is Extract<UtilityEvent, { readonly type: "slotState" }> =>
          e.type === "slotState" && e.slot.rootId === "root-a",
      )!;
      const epochA3 = slotAAfterRefresh.slot.epoch;
      expect(epochA3).toBeGreaterThan(epochA2);

      // 6) Readonly observer (win-2 attached readonly to root-a) rejected -> 0 bytes
      await pool.handleCommand({
        type: "attachWindow",
        requestId: "req-attach-ro",
        windowId: "win-2",
        rootId: "root-a",
        mode: "readonly",
      });
      const readonlyWrite = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-readonly",
        command: {
          kind: "send",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-2",
            epoch: epochA3,
            requestId: "wr-ro-1",
          },
          surfaceId: "s:1",
          nodeId: "dock/composer",
          text: "readonly-attempt",
        },
      });
      expect(readonlyWrite[0]).toMatchObject({
        type: "writeResult",
        ok: false,
        reason: "window-readonly",
      });
      expect(totalWrites()).toBe(writesBefore);

      // 7) Handover write authority to win-2 -> old writer win-1 rejected (0 bytes)
      const handover = await pool.handleCommand({
        type: "handoverWrite",
        requestId: "req-handover",
        rootId: "root-a",
        toWindowId: "win-2",
      });
      const slotAAfterHandover = handover.find(
        (e): e is Extract<UtilityEvent, { readonly type: "slotState" }> =>
          e.type === "slotState" && e.slot.rootId === "root-a",
      )!;
      const epochA4 = slotAAfterHandover.slot.epoch;
      expect(epochA4).toBeGreaterThan(epochA3);
      expect(slotAAfterHandover.slot.writerWindowId).toBe("win-2");
      expect(slotAAfterHandover.slot.readonlyWindowIds).toContain("win-1");

      const oldWriterAttempt = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-old-writer",
        command: {
          kind: "send",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-1",
            epoch: epochA4,
            requestId: "wr-old-writer",
          },
          surfaceId: "s:1",
          nodeId: "dock/composer",
          text: "demoted-writer",
        },
      });
      expect(oldWriterAttempt[0]).toMatchObject({
        type: "writeResult",
        ok: false,
        reason: "window-readonly",
      });
      expect(totalWrites()).toBe(writesBefore);

      // 8) Approval bound to approvalId on identical nodePath: settle once, replay rejected (0 bytes)
      const nodePath = "layer/approval/confirm";
      await pool.handleCommand({
        type: "registerApproval",
        requestId: "req-appr-1",
        rootId: "root-a",
        approvalId: "appr-1",
        nodePath,
      });

      const approveOnce = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-appr-1",
        command: {
          kind: "approval",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-2",
            epoch: epochA4,
            requestId: "wr-appr-1",
            approvalId: "appr-1",
          },
          surfaceId: "s:1",
          nodePath,
          decision: "allow",
        },
      });
      expect(approveOnce[0]).toMatchObject({
        type: "writeResult",
        ok: true,
        epoch: epochA4,
        approvalId: "appr-1",
      });
      expect(transportA.writes.at(-1)).toBe(
        encodeTspOsc877("e", { ev: "action", sf: "s:1", id: nodePath, act: "allow" }),
      );

      // Register a second approval on the EXACT same nodePath, then replay appr-1 -> must reject with 0 bytes
      await pool.handleCommand({
        type: "registerApproval",
        requestId: "req-appr-2",
        rootId: "root-a",
        approvalId: "appr-2",
        nodePath,
      });

      const writesBeforeReplay = totalWrites();
      const replayedApproval = await pool.handleCommand({
        type: "submitWrite",
        requestId: "cmd-appr-replay",
        command: {
          kind: "approval",
          ownership: {
            hostInstance: hostA,
            rootId: "root-a",
            windowId: "win-2",
            epoch: epochA4,
            requestId: "wr-appr-replay",
            approvalId: "appr-1",
          },
          surfaceId: "s:1",
          nodePath,
          decision: "allow",
        },
      });
      expect(replayedApproval[0]).toMatchObject({
        type: "writeResult",
        ok: false,
        reason: "approval-already-settled",
      });
      expect(totalWrites()).toBe(writesBeforeReplay);
      expect(transportB.writes).toHaveLength(0);
    } finally {
      await pool.disposeAll();
    }
  });
});

describe.skipIf(process.platform !== "win32")(
  "HostPoolManager live Windows ConPTY omp.exe integration",
  () => {
    it("verifies real M0.1 bundle, handshakes live omp.exe over hidden ConPTY, blocks stale write, and cleans up", async () => {
      expect(fs.existsSync(path.join(REAL_M01_BUNDLE_DIR, BUNDLE_MANIFEST))).toBe(true);

      const isolatedDir = await makeTempDir("omp-live-hostpool-");
      const workCwd = path.join(isolatedDir, "workspace");
      await fsp.mkdir(workCwd, { recursive: true });
      const isolatedEnv = buildIsolatedOmpEnv(isolatedDir);

      // Write minimal isolated config so unmodified omp.exe opens directly into the main composer surface
      const agentDir = isolatedEnv.PI_CODING_AGENT_DIR!;
      await fsp.writeFile(
        path.join(agentDir, "config.yml"),
        JSON.stringify(
          { setupVersion: 3, update: { auto: false }, startup: { checkUpdate: false } },
          null,
          2,
        ),
        "utf8",
      );

      const snapshots: SurfaceSnapshot[] = [];
      let readyAtMs: number | null = null;
      const pool = new HostPoolManager({
        baseEnv: isolatedEnv,
        ompArgs: ["--no-extensions", "--no-skills", "--no-lsp"],
        onAsyncEvent: (event) => {
          if (event.type === "slotState" && event.slot.state === "ready" && readyAtMs === null) {
            readyAtMs = performance.now();
          }
          if (event.type === "surfaceSnapshot") {
            snapshots.push(event.snapshot);
          }
        },
      });

      let ompPid: number | null = null;

      try {
        const verifyEvents = await pool.handleCommand({
          type: "verifyRuntime",
          requestId: "live-verify-1",
          bundleDir: REAL_M01_BUNDLE_DIR,
          expectedVersion: "19.8.9",
          expectedCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
        });
        expect(verifyEvents[0]?.type).toBe("runtimeVerified");
        if (verifyEvents[0]?.type === "runtimeVerified") {
          expect(verifyEvents[0].ok).toBe(true);
        }

        const spawnStartedMs = performance.now();
        const openEvents = await pool.handleCommand({
          type: "openSlot",
          requestId: "live-open-1",
          rootId: "live-root-1",
          cwd: workCwd,
          windowId: "win-live-1",
        });

        const openSlotEvent = openEvents.find(
          (e): e is Extract<UtilityEvent, { readonly type: "slotState" }> => e.type === "slotState",
        );
        expect(openSlotEvent).toBeDefined();
        expect(openSlotEvent!.slot.state).not.toBe("error");
        expect(openSlotEvent!.slot.pid).toBeGreaterThan(0);
        ompPid = openSlotEvent!.slot.pid!;
        const hostInstance = openSlotEvent!.slot.hostInstance;
        const initialEpoch = openSlotEvent!.slot.epoch;
        expect(isProcessAlive(ompPid)).toBe(true);

        const composerReady = await waitUntil(() => {
          const slot = pool.getSlot("live-root-1");
          const snap = slot?.getActiveSnapshot();
          return (
            slot?.state === "ready" &&
            snap !== null &&
            snap !== undefined &&
            snap.status === "open" &&
            snap.lastSeq >= 1 &&
            "dock/composer/composer/line/input" in snap.nodes
          );
        }, 12_000);

        const handshakeElapsedMs = Math.round(performance.now() - spawnStartedMs);
        if (!composerReady) {
          const slot = pool.getSlot("live-root-1");
          const snap = slot?.getActiveSnapshot();
          throw new Error(
            `Live omp.exe did not reach ready composer within 12s: state=${slot?.state} surfaceId=${slot?.activeSurfaceId} lastError=${slot?.lastError} snapshots=${snapshots.length} snapStatus=${snap?.status} lastSeq=${snap?.lastSeq} nodeIds=${snap ? Object.keys(snap.nodes).slice(0, 30).join(",") : "none"}`,
          );
        }
        expect(composerReady).toBe(true);
        expect(snapshots.length).toBeGreaterThanOrEqual(1);

        const slot = pool.getSlot("live-root-1")!;
        const activeSnapshot = slot.getActiveSnapshot()!;
        expect(slot.state).toBe("ready");
        expect(activeSnapshot.status).toBe("open");
        expect(activeSnapshot.lastSeq).toBeGreaterThanOrEqual(1);
        expect(activeSnapshot.nodes["dock/composer/composer/line/input"]).toBeDefined();
        console.info(
          `[host-pool live omp.exe] ready=${readyAtMs ? Math.round(readyAtMs - spawnStartedMs) : handshakeElapsedMs}ms composer=${handshakeElapsedMs}ms lastSeq=${activeSnapshot.lastSeq} nodes=${Object.keys(activeSnapshot.nodes).length}`,
        );

        // Bump epoch via refresh cycle, then verify stale-epoch submitWrite is rejected
        await pool.handleCommand({
          type: "beginRefresh",
          requestId: "live-refresh-begin",
          windowId: "win-live-1",
        });
        await pool.handleCommand({
          type: "completeRefresh",
          requestId: "live-refresh-end",
          windowId: "win-live-1",
        });

        const staleWrite = await pool.handleCommand({
          type: "submitWrite",
          requestId: "live-stale-write",
          command: {
            kind: "send",
            ownership: {
              hostInstance,
              rootId: "live-root-1",
              windowId: "win-live-1",
              epoch: initialEpoch,
              requestId: "live-wr-stale-1",
            },
            surfaceId: activeSnapshot.id,
            nodeId: "dock/composer/composer/line/input",
            text: "should-never-deliver",
          },
        });
        expect(staleWrite[0]).toMatchObject({
          type: "writeResult",
          rootId: "live-root-1",
          ok: false,
          reason: "epoch-mismatch",
        });

        await pool.disposeAll();
        const exitedCleanly = await waitUntil(() => !isProcessAlive(ompPid!), 3_000);
        expect(exitedCleanly).toBe(true);
        expect(isProcessAlive(ompPid)).toBe(false);
        expect(pool.listSlotSummaries()).toHaveLength(0);
        expect(pool.listActivePids()).toHaveLength(0);
      } finally {
        await pool.disposeAll();
        if (ompPid !== null) {
          await waitUntil(() => !isProcessAlive(ompPid!), 2_000);
        }
      }
    }, 45_000);
  },
);
