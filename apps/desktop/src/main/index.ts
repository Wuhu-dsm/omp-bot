import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, utilityProcess, type IpcMainInvokeEvent, type UtilityProcess } from "electron";
import { z } from "zod";
import {
  OwnedWriteCommandSchema,
  PROTOCOL_VERSION,
  UtilityEventSchema,
  type DesktopRendererState,
  type SlotSummary,
  type SurfaceSnapshot,
  type UtilityCommand,
  type UtilityEvent,
} from "@omp-bot/protocol";
import {
  IPC_CHANNELS,
  type DesktopDiagnostics,
  type SlotActionResponse,
  type VerifyRuntimeResponse,
  type WriteCommandResponse,
} from "../shared";
import { createSecureWebPreferences, hardenWindow } from "./security";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const UTILITY_ENTRY_PATH = path.join(currentDir, "utility.js");
const PRELOAD_PATH = path.join(currentDir, "../preload/index.cjs");
const RENDERER_DIR = path.join(currentDir, "../renderer");
const RENDERER_HTML_PATH = path.join(RENDERER_DIR, "index.html");

const UTILITY_REQUEST_TIMEOUT_MS = 30_000;
const UTILITY_SHUTDOWN_TIMEOUT_MS = 3_000;

const NonEmptyString = z.string().min(1);
const GitCommitSchema = z.string().regex(/^[0-9a-fA-F]{7,40}$/);

const VerifyRuntimeInputSchema = z
  .strictObject({
    bundleDir: NonEmptyString.optional(),
    expectedVersion: NonEmptyString.optional(),
    expectedCommit: GitCommitSchema.optional(),
  })
  .optional();

const OpenSlotInputSchema = z.strictObject({
  rootId: NonEmptyString,
  cwd: NonEmptyString,
  resumeSessionId: NonEmptyString.optional(),
});

const CloseSlotInputSchema = z.strictObject({
  rootId: NonEmptyString,
  keepSurface: z.boolean().optional(),
});

const SwitchRootInputSchema = z.strictObject({
  nextRootId: NonEmptyString,
});

const HandoverWriteInputSchema = z.strictObject({
  rootId: NonEmptyString,
});

const RegisterApprovalInputSchema = z.strictObject({
  rootId: NonEmptyString,
  approvalId: NonEmptyString,
  nodePath: NonEmptyString,
});

interface WindowRecord {
  readonly windowId: string;
  readonly window: BrowserWindow;
  refreshing: boolean;
}

interface PendingUtilityRequest<T extends UtilityEvent = UtilityEvent> {
  readonly match: (event: UtilityEvent) => event is T;
  readonly resolve: (event: T) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function resolveRuntimeDir(): string {
  const override = process.env.OMP_RUNTIME_DIR?.trim();
  if (override && override.length > 0) {
    return path.resolve(override);
  }
  return path.join(process.resourcesPath, "omp");
}

function isHeadlessTestMode(): boolean {
  return process.env.OMP_HEADLESS_TEST === "1";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

let nextWindowOrdinal = 0;
const windowsByWebContentsId = new Map<number, WindowRecord>();
const slotsByRoot = new Map<string, SlotSummary>();
const surfacesByRoot = new Map<string, SurfaceSnapshot>();

let utilityChild: UtilityProcess | null = null;
let utilityPid: number | null = null;
let utilityReadyPromise: Promise<void> = Promise.resolve();
let resolveUtilityReady: (() => void) | null = null;
let utilityExitPromise: Promise<number> = Promise.resolve(0);
let resolveUtilityExit: ((code: number) => void) | null = null;
let isShuttingDownUtility = false;
let utilityShutdownDone = false;

let runtimeVerified = false;
let runtimeError: string | null = "正在校验运行时完整性…";
let lastFatalError: string | null = null;

const pendingRequests = new Map<string, PendingUtilityRequest>();

function buildRendererState(record: WindowRecord): DesktopRendererState {
  let activeRootId: string | null = null;
  let writeRole: "none" | "writer" | "readonly" = "none";
  let epoch = 0;

  for (const slot of slotsByRoot.values()) {
    if (slot.writerWindowId === record.windowId) {
      activeRootId = slot.rootId;
      writeRole = "writer";
      epoch = slot.epoch;
      break;
    }
    if (slot.readonlyWindowIds.includes(record.windowId)) {
      activeRootId = slot.rootId;
      writeRole = "readonly";
      epoch = slot.epoch;
      break;
    }
  }

  return {
    protocolVersion: PROTOCOL_VERSION,
    windowId: record.windowId,
    activeRootId,
    writeRole,
    epoch,
    refreshing: record.refreshing,
    runtimeVerified,
    runtimeError,
    slots: [...slotsByRoot.values()],
    activeSurface: activeRootId ? (surfacesByRoot.get(activeRootId) ?? null) : null,
  };
}

function broadcastStateToWindow(record: WindowRecord): void {
  if (record.window.isDestroyed() || record.window.webContents.isDestroyed()) {
    return;
  }
  record.window.webContents.send(IPC_CHANNELS.stateChanged, buildRendererState(record));
}

function broadcastStateToAllWindows(): void {
  for (const record of windowsByWebContentsId.values()) {
    broadcastStateToWindow(record);
  }
}

function requireWindowRecord(event: IpcMainInvokeEvent): WindowRecord {
  const record = windowsByWebContentsId.get(event.sender.id);
  if (!record) {
    throw new Error(`Unknown renderer window sender ${event.sender.id}`);
  }
  return record;
}

function applyUtilityEvent(event: UtilityEvent): void {
  switch (event.type) {
    case "ready": {
      utilityPid = event.pid ?? utilityChild?.pid ?? utilityPid;
      resolveUtilityReady?.();
      resolveUtilityReady = null;
      broadcastStateToAllWindows();
      return;
    }

    case "runtimeVerified": {
      runtimeVerified = event.ok;
      runtimeError = event.ok ? null : (event.error ?? "运行时校验失败");
      broadcastStateToAllWindows();
      return;
    }

    case "slotState": {
      const { slot } = event;
      if (slot.state === "closed") {
        slotsByRoot.delete(slot.rootId);
        if (!slot.surfaceId) {
          surfacesByRoot.delete(slot.rootId);
        }
      } else if (slot.hostInstance !== "unverified") {
        slotsByRoot.set(slot.rootId, slot);
      }
      broadcastStateToAllWindows();
      return;
    }

    case "surfaceSnapshot": {
      surfacesByRoot.set(event.rootId, event.snapshot);
      broadcastStateToAllWindows();
      return;
    }

    case "poolStatus": {
      slotsByRoot.clear();
      for (const slot of event.activeSlots) {
        slotsByRoot.set(slot.rootId, slot);
      }
      for (const rootId of [...surfacesByRoot.keys()]) {
        if (!slotsByRoot.has(rootId)) {
          surfacesByRoot.delete(rootId);
        }
      }
      runtimeVerified = event.runtimeReady;
      broadcastStateToAllWindows();
      return;
    }

    case "writeResult":
      return;

    case "fatalError": {
      lastFatalError = event.message;
      if (!runtimeVerified && runtimeError === null) {
        runtimeError = event.message;
      }
      broadcastStateToAllWindows();
      return;
    }
  }
}

function rejectAllPendingRequests(reason: string): void {
  for (const [id, pending] of pendingRequests) {
    clearTimeout(pending.timer);
    pending.reject(new Error(reason));
    pendingRequests.delete(id);
  }
}

function startUtilityProcess(): void {
  if (utilityChild !== null) {
    return;
  }

  utilityShutdownDone = false;
  isShuttingDownUtility = false;

  utilityReadyPromise = new Promise<void>((resolve) => {
    resolveUtilityReady = resolve;
  });

  utilityExitPromise = new Promise<number>((resolve) => {
    resolveUtilityExit = resolve;
  });

  const child = utilityProcess.fork(UTILITY_ENTRY_PATH, [], {
    serviceName: "omp-host-pool",
  });
  utilityChild = child;

  child.on("spawn", () => {
    if (typeof child.pid === "number" && child.pid > 0) {
      utilityPid = child.pid;
      broadcastStateToAllWindows();
    }
  });

  child.on("message", (raw: unknown) => {
    const parsed = UtilityEventSchema.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    const event = parsed.data;
    applyUtilityEvent(event);

    for (const [requestId, pending] of pendingRequests) {
      if (pending.match(event)) {
        clearTimeout(pending.timer);
        pendingRequests.delete(requestId);
        pending.resolve(event);
        break;
      }
    }
  });

  child.once("exit", (code) => {
    const wasExpected = isShuttingDownUtility;
    utilityChild = null;
    utilityPid = null;
    utilityShutdownDone = true;
    resolveUtilityReady?.();
    resolveUtilityReady = null;
    resolveUtilityExit?.(code);
    resolveUtilityExit = null;
    rejectAllPendingRequests(`utilityProcess exited with code ${code}`);
    if (!wasExpected) {
      runtimeVerified = false;
      runtimeError = `宿主池进程异常退出（exitCode=${code}）`;
      slotsByRoot.clear();
      surfacesByRoot.clear();
      broadcastStateToAllWindows();
    }
  });
}

async function sendUtilityCommand<T extends UtilityEvent>(
  command: UtilityCommand,
  match: (event: UtilityEvent) => event is T,
  timeoutMs = UTILITY_REQUEST_TIMEOUT_MS,
): Promise<T> {
  if (utilityChild === null) {
    throw new Error("Host pool utilityProcess is not running");
  }

  await Promise.race([utilityReadyPromise, delay(5_000)]);

  if (utilityChild === null) {
    throw new Error("Host pool utilityProcess exited before command dispatch");
  }

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(command.requestId);
      reject(new Error(`Timed out waiting for utilityProcess reply to '${command.type}'`));
    }, timeoutMs);

    pendingRequests.set(command.requestId, {
      match,
      resolve: resolve as (event: UtilityEvent) => void,
      reject,
      timer,
    });

    try {
      utilityChild!.postMessage(command);
    } catch (err) {
      clearTimeout(timer);
      pendingRequests.delete(command.requestId);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function runStartupRuntimeVerification(): Promise<void> {
  const bundleDir = resolveRuntimeDir();
  const requestId = crypto.randomUUID();
  try {
    await sendUtilityCommand(
      {
        type: "verifyRuntime",
        requestId,
        bundleDir,
      },
      (event): event is Extract<UtilityEvent, { readonly type: "runtimeVerified" }> =>
        event.type === "runtimeVerified" && event.requestId === requestId,
    );
  } catch (err) {
    runtimeVerified = false;
    runtimeError = err instanceof Error ? err.message : String(err);
    broadcastStateToAllWindows();
  }
}

function createMainWindow(): BrowserWindow {
  const rendererUrl = process.env.ELECTRON_RENDERER_URL?.trim();
  const allowedRendererOrigin = rendererUrl ? new URL(rendererUrl).origin : null;

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 920,
    minHeight: 620,
    show: false,
    backgroundColor: "#111318",
    title: "omp-bot 3.0",
    webPreferences: createSecureWebPreferences(PRELOAD_PATH),
  });

  hardenWindow(win, {
    allowedRendererOrigin,
    allowedRendererDir: RENDERER_DIR,
  });

  nextWindowOrdinal += 1;
  const record: WindowRecord = {
    windowId: `win-${nextWindowOrdinal}`,
    window: win,
    refreshing: false,
  };
  const webContentsId = win.webContents.id;
  windowsByWebContentsId.set(webContentsId, record);

  win.once("ready-to-show", () => {
    if (!isHeadlessTestMode() && !win.isDestroyed()) {
      win.show();
    }
  });

  win.webContents.on("did-finish-load", () => {
    broadcastStateToWindow(record);
  });

  win.on("closed", () => {
    windowsByWebContentsId.delete(webContentsId);
  });

  if (rendererUrl) {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(RENDERER_HTML_PATH);
  }

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.getState, (event): DesktopRendererState => {
    const record = requireWindowRecord(event);
    return buildRendererState(record);
  });

  ipcMain.handle(IPC_CHANNELS.getDiagnostics, (event): DesktopDiagnostics => {
    const record = requireWindowRecord(event);
    const activePids = [...slotsByRoot.values()]
      .map((slot) => slot.pid)
      .filter((pid): pid is number => typeof pid === "number" && pid > 0);
    return {
      windowId: record.windowId,
      utilityPid,
      runtimeVerified,
      runtimeError,
      activePids,
      security: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.verifyRuntime,
    async (_event, rawInput: unknown): Promise<VerifyRuntimeResponse> => {
      const parsed = VerifyRuntimeInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message };
      }

      const input = parsed.data;
      const requestId = crypto.randomUUID();
      const reply = await sendUtilityCommand(
        {
          type: "verifyRuntime",
          requestId,
          bundleDir: input?.bundleDir ?? resolveRuntimeDir(),
          ...(input?.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion }),
          ...(input?.expectedCommit === undefined ? {} : { expectedCommit: input.expectedCommit }),
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "runtimeVerified" }> =>
          evt.type === "runtimeVerified" && evt.requestId === requestId,
      );

      return {
        ok: reply.ok,
        ...(reply.manifest === undefined ? {} : { manifest: reply.manifest }),
        ...(reply.error === undefined ? {} : { error: reply.error }),
      };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.openSlot,
    async (event, rawInput: unknown): Promise<SlotActionResponse> => {
      const record = requireWindowRecord(event);
      const parsed = OpenSlotInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message };
      }

      const requestId = crypto.randomUUID();
      const reply = await sendUtilityCommand(
        {
          type: "openSlot",
          requestId,
          rootId: parsed.data.rootId,
          cwd: parsed.data.cwd,
          windowId: record.windowId,
          ...(parsed.data.resumeSessionId === undefined
            ? {}
            : { resumeSessionId: parsed.data.resumeSessionId }),
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "slotState" }> =>
          evt.type === "slotState" && evt.requestId === requestId,
      );

      const ok = reply.slot.state !== "error";
      return {
        ok,
        slot: reply.slot,
        ...(ok || reply.slot.lastError === undefined ? {} : { error: reply.slot.lastError }),
      };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.closeSlot,
    async (_event, rawInput: unknown): Promise<SlotActionResponse> => {
      const parsed = CloseSlotInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message };
      }

      const requestId = crypto.randomUUID();
      const reply = await sendUtilityCommand(
        {
          type: "closeSlot",
          requestId,
          rootId: parsed.data.rootId,
          ...(parsed.data.keepSurface === undefined ? {} : { keepSurface: parsed.data.keepSurface }),
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "slotState" }> =>
          evt.type === "slotState" && evt.requestId === requestId,
      );

      return { ok: true, slot: reply.slot };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.switchRoot,
    async (event, rawInput: unknown): Promise<SlotActionResponse> => {
      const record = requireWindowRecord(event);
      const parsed = SwitchRootInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message };
      }

      lastFatalError = null;
      const requestId = crypto.randomUUID();
      await sendUtilityCommand(
        {
          type: "switchWindowRoot",
          requestId,
          windowId: record.windowId,
          nextRootId: parsed.data.nextRootId,
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "poolStatus" }> =>
          evt.type === "poolStatus" && evt.requestId === requestId,
      );

      const slot = slotsByRoot.get(parsed.data.nextRootId);
      if (lastFatalError !== null) {
        return { ok: false, error: lastFatalError };
      }
      return slot ? { ok: true, slot } : { ok: false, error: `Unknown root '${parsed.data.nextRootId}'` };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.handoverWrite,
    async (event, rawInput: unknown): Promise<SlotActionResponse> => {
      const record = requireWindowRecord(event);
      const parsed = HandoverWriteInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message };
      }

      lastFatalError = null;
      const requestId = crypto.randomUUID();
      await sendUtilityCommand(
        {
          type: "handoverWrite",
          requestId,
          rootId: parsed.data.rootId,
          toWindowId: record.windowId,
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "poolStatus" }> =>
          evt.type === "poolStatus" && evt.requestId === requestId,
      );

      const slot = slotsByRoot.get(parsed.data.rootId);
      if (lastFatalError !== null) {
        return { ok: false, error: lastFatalError };
      }
      return slot ? { ok: true, slot } : { ok: false, error: `Unknown root '${parsed.data.rootId}'` };
    },
  );

  ipcMain.handle(IPC_CHANNELS.beginRefresh, async (event): Promise<SlotActionResponse> => {
    const record = requireWindowRecord(event);
    record.refreshing = true;
    lastFatalError = null;
    const requestId = crypto.randomUUID();
    await sendUtilityCommand(
      {
        type: "beginRefresh",
        requestId,
        windowId: record.windowId,
      },
      (evt): evt is Extract<UtilityEvent, { readonly type: "poolStatus" }> =>
        evt.type === "poolStatus" && evt.requestId === requestId,
    );
    broadcastStateToWindow(record);
    return lastFatalError === null ? { ok: true } : { ok: false, error: lastFatalError };
  });

  ipcMain.handle(IPC_CHANNELS.completeRefresh, async (event): Promise<SlotActionResponse> => {
    const record = requireWindowRecord(event);
    lastFatalError = null;
    const requestId = crypto.randomUUID();
    await sendUtilityCommand(
      {
        type: "completeRefresh",
        requestId,
        windowId: record.windowId,
      },
      (evt): evt is Extract<UtilityEvent, { readonly type: "poolStatus" }> =>
        evt.type === "poolStatus" && evt.requestId === requestId,
    );
    record.refreshing = false;
    broadcastStateToWindow(record);
    return lastFatalError === null ? { ok: true } : { ok: false, error: lastFatalError };
  });

  ipcMain.handle(
    IPC_CHANNELS.registerApproval,
    async (_event, rawInput: unknown): Promise<SlotActionResponse> => {
      const parsed = RegisterApprovalInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message };
      }

      lastFatalError = null;
      const requestId = crypto.randomUUID();
      await sendUtilityCommand(
        {
          type: "registerApproval",
          requestId,
          rootId: parsed.data.rootId,
          approvalId: parsed.data.approvalId,
          nodePath: parsed.data.nodePath,
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "poolStatus" }> =>
          evt.type === "poolStatus" && evt.requestId === requestId,
      );
      return lastFatalError === null ? { ok: true } : { ok: false, error: lastFatalError };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.submitWrite,
    async (event, rawCommand: unknown): Promise<WriteCommandResponse> => {
      const record = requireWindowRecord(event);
      const parsed = OwnedWriteCommandSchema.safeParse(rawCommand);
      if (!parsed.success) {
        return {
          ok: false,
          rootId: "",
          reason: "invalid-command",
          message: parsed.error.message,
        };
      }

      const command = parsed.data;
      if (command.ownership.windowId !== record.windowId) {
        return {
          ok: false,
          rootId: command.ownership.rootId,
          reason: "window-not-writer",
          message: `Window '${record.windowId}' cannot submit writes on behalf of '${command.ownership.windowId}'`,
        };
      }

      const requestId = crypto.randomUUID();
      const reply = await sendUtilityCommand(
        {
          type: "submitWrite",
          requestId,
          command,
        },
        (evt): evt is Extract<UtilityEvent, { readonly type: "writeResult" }> =>
          evt.type === "writeResult" && evt.requestId === requestId,
      );

      return {
        ok: reply.ok,
        rootId: reply.rootId,
        ...(reply.reason === undefined ? {} : { reason: reply.reason }),
        ...(reply.message === undefined ? {} : { message: reply.message }),
        ...(reply.epoch === undefined ? {} : { epoch: reply.epoch }),
        ...(reply.approvalId === undefined ? {} : { approvalId: reply.approvalId }),
      };
    },
  );
}

async function shutdownUtilityProcess(): Promise<void> {
  const child = utilityChild;
  if (child === null || utilityShutdownDone) {
    utilityShutdownDone = true;
    return;
  }

  isShuttingDownUtility = true;
  const requestId = crypto.randomUUID();
  try {
    child.postMessage({
      type: "shutdown",
      requestId,
      reason: "app-before-quit",
    } satisfies UtilityCommand);
  } catch {
    // Process may already have disconnected.
  }

  await Promise.race([utilityExitPromise, delay(UTILITY_SHUTDOWN_TIMEOUT_MS)]);

  if (utilityChild !== null && !utilityShutdownDone) {
    utilityChild.kill();
    await Promise.race([utilityExitPromise, delay(500)]);
  }
  utilityShutdownDone = true;
}

app.on("before-quit", (event) => {
  if (utilityChild !== null && !utilityShutdownDone) {
    event.preventDefault();
    if (!isShuttingDownUtility) {
      void shutdownUtilityProcess().finally(() => {
        app.quit();
      });
    }
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

const userDataOverride = process.env.OMP_USER_DATA_DIR?.trim();
if (userDataOverride && userDataOverride.length > 0) {
  app.setPath("userData", path.resolve(userDataOverride));
}

void app.whenReady().then(() => {
  startUtilityProcess();
  registerIpcHandlers();
  createMainWindow();
  void runStartupRuntimeVerification();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});
