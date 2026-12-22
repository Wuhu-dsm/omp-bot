import { PROTOCOL_VERSION, type UtilityEvent } from "@omp-bot/protocol";
import { HostPoolManager } from "./host-pool";

const parentPort = process.parentPort;

if (!parentPort) {
  throw new Error("utility-entry must run inside an Electron utilityProcess with process.parentPort");
}

function postEvent(event: UtilityEvent): void {
  try {
    parentPort.postMessage(event);
  } catch {
    // Parent port may already be closed during teardown.
  }
}

const hostPool = new HostPoolManager({
  onAsyncEvent: (event) => {
    postEvent(event);
  },
});

let shuttingDown = false;
let commandQueue: Promise<void> = Promise.resolve();

async function teardownAndExit(exitCode: number): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  try {
    await hostPool.disposeAll();
  } finally {
    process.exit(exitCode);
  }
}

parentPort.on("message", (messageEvent) => {
  const payload: unknown = messageEvent.data;
  commandQueue = commandQueue
    .then(async () => {
      if (shuttingDown) {
        return;
      }
      const events = await hostPool.handleCommand(payload);
      for (const event of events) {
        postEvent(event);
      }
      if (
        typeof payload === "object" &&
        payload !== null &&
        (payload as { readonly type?: unknown }).type === "shutdown"
      ) {
        shuttingDown = true;
        process.exit(0);
      }
    })
    .catch((err: unknown) => {
      postEvent({
        type: "fatalError",
        code: "utility-unhandled-error",
        message: err instanceof Error ? err.message : String(err),
        recoverable: true,
      });
    });
});

(parentPort as NodeJS.EventEmitter).on("close", () => {
  void teardownAndExit(0);
});

process.on("SIGTERM", () => {
  void teardownAndExit(0);
});

process.on("SIGINT", () => {
  void teardownAndExit(0);
});

process.on("disconnect", () => {
  void teardownAndExit(0);
});

postEvent({
  type: "ready",
  protocolVersion: PROTOCOL_VERSION,
  pid: process.pid,
  startedAtMs: Date.now(),
});
