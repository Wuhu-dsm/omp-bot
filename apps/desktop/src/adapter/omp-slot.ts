import crypto from "node:crypto";
import {
  BlobCache,
  SurfaceStore,
  TspStreamDecoder,
  buildHelloReply,
  encodeTspOsc877,
  type CachedBlob,
  type OwnedWriteCommand,
  type SlotLifecycleState,
  type SurfaceSnapshot,
  type TspMessage,
} from "@omp-bot/protocol";

const PROBE_TAIL_BYTES = 24;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;
const DA1_REPLY = "\x1b[?1;0c";
const OSC11_REPLY = "\x1b]11;rgb:1111/1313/1818\x07";
const BRACKETED_PASTE_START = "\x1b[200~";
const BRACKETED_PASTE_END = "\x1b[201~";

export interface SlotTransport {
  readonly pid: number;
  readonly exited: Promise<number>;
  onData(cb: (chunk: Uint8Array) => void): () => void;
  onExit(cb: (exitCode: number) => void): () => void;
  write(data: string | Uint8Array): void;
  resize(cols: number, rows: number): void;
  close(graceMs?: number): Promise<number>;
}

export interface OmpSlotCallbacks {
  readonly onStateChange?: (slot: OmpSlot) => void;
  readonly onSurfaceSnapshot?: (slot: OmpSlot, snapshot: SurfaceSnapshot) => void;
}

export interface OmpSlotOptions {
  readonly rootId: string;
  readonly cwd: string;
  readonly hostInstance?: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly callbacks?: OmpSlotCallbacks;
}

interface VtProbeMatch {
  readonly endOffsetInChunk: number;
  readonly reply: string;
}

function collectProbeMatches(
  haystack: string,
  needle: string,
  prevLen: number,
  reply: string,
  out: VtProbeMatch[],
): void {
  let searchFrom = Math.max(0, prevLen - needle.length + 1);
  while (searchFrom < haystack.length) {
    const idx = haystack.indexOf(needle, searchFrom);
    if (idx < 0) {
      break;
    }
    const end = idx + needle.length;
    if (end > prevLen) {
      out.push({
        endOffsetInChunk: end - prevLen,
        reply,
      });
    }
    searchFrom = end;
  }
}

function encodeAuthorizedWrite(command: OwnedWriteCommand): string {
  switch (command.kind) {
    case "send":
      return encodeTspOsc877("e", {
        ev: "send",
        sf: command.surfaceId,
        id: command.nodeId,
        text: command.text,
      });
    case "edit":
      return encodeTspOsc877("e", {
        ev: "edit",
        sf: command.surfaceId,
        id: command.nodeId,
        from: command.from,
        to: command.to,
        text: command.text,
        cursor: command.cursor,
        len: command.len,
      });
    case "action":
      return encodeTspOsc877("e", {
        ev: "action",
        sf: command.surfaceId,
        id: command.nodeId,
        act: command.act,
        ...(command.value === undefined ? {} : { value: command.value }),
      });
    case "approval":
      return encodeTspOsc877("e", {
        ev: "action",
        sf: command.surfaceId,
        id: command.nodePath,
        act: command.decision,
      });
    case "key":
      return command.rawInput;
    case "paste":
      return `${BRACKETED_PASTE_START}${command.text}${BRACKETED_PASTE_END}`;
  }
}

export class OmpSlot {
  readonly rootId: string;
  readonly hostInstance: string;
  readonly cwd: string;

  readonly #decoder = new TspStreamDecoder();
  readonly #surfaces = new SurfaceStore();
  readonly #blobs = new BlobCache();
  readonly #callbacks: OmpSlotCallbacks;

  #state: SlotLifecycleState = "idle";
  #cols: number;
  #rows: number;
  #activeSurfaceId: string | null = null;
  #lastError: string | undefined;
  #lastActiveAtMs = Date.now();
  #probeTail = "";
  #transport: SlotTransport | null = null;
  #unsubscribeData: (() => void) | null = null;
  #unsubscribeExit: (() => void) | null = null;
  #closePromise: Promise<void> | null = null;

  constructor(options: OmpSlotOptions) {
    this.rootId = options.rootId;
    this.hostInstance = options.hostInstance ?? crypto.randomUUID();
    this.cwd = options.cwd;
    this.#cols = options.cols ?? DEFAULT_COLS;
    this.#rows = options.rows ?? DEFAULT_ROWS;
    this.#callbacks = options.callbacks ?? {};
  }

  get state(): SlotLifecycleState {
    return this.#state;
  }

  get pid(): number | null {
    const pid = this.#transport?.pid;
    return typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? pid : null;
  }

  get activeSurfaceId(): string | null {
    return this.#activeSurfaceId;
  }

  get lastActiveAtMs(): number {
    return this.#lastActiveAtMs;
  }

  get lastError(): string | undefined {
    return this.#lastError;
  }

  get canWrite(): boolean {
    return (
      this.#transport !== null &&
      this.#state !== "closing" &&
      this.#state !== "closed" &&
      this.#state !== "error"
    );
  }

  getActiveSnapshot(): SurfaceSnapshot | null {
    if (this.#activeSurfaceId === null) {
      return null;
    }
    return this.#surfaces.toSnapshot(this.#activeSurfaceId) ?? null;
  }

  getSurfaceSnapshot(surfaceId: string): SurfaceSnapshot | undefined {
    return this.#surfaces.toSnapshot(surfaceId);
  }

  getBlob(id: string): CachedBlob | undefined {
    return this.#blobs.get(id);
  }

  start(spawnTransport: () => SlotTransport): void {
    if (this.#state !== "idle") {
      throw new Error(`OmpSlot '${this.rootId}' cannot start from state '${this.#state}'`);
    }

    this.#state = "starting";
    this.#lastError = undefined;
    this.#lastActiveAtMs = Date.now();
    this.#emitStateChange();

    let transport: SlotTransport;
    try {
      transport = spawnTransport();
    } catch (err) {
      this.#lastError = err instanceof Error ? err.message : String(err);
      this.#state = "error";
      this.#lastActiveAtMs = Date.now();
      this.#emitStateChange();
      throw err;
    }

    this.#transport = transport;
    this.#unsubscribeData = transport.onData((chunk) => {
      this.#handleIncomingChunk(chunk);
    });
    this.#unsubscribeExit = transport.onExit((exitCode) => {
      this.#handleTransportExit(exitCode);
    });

    this.#state = "handshaking";
    this.#lastActiveAtMs = Date.now();
    this.#emitStateChange();
  }

  dispatchAuthorizedWrite(command: OwnedWriteCommand): void {
    if (!this.canWrite || this.#transport === null) {
      throw new Error(`OmpSlot '${this.rootId}' is not writable in state '${this.#state}'`);
    }
    const wire = encodeAuthorizedWrite(command);
    this.#transport.write(wire);
    this.#lastActiveAtMs = Date.now();
  }

  resize(cols: number, rows: number): void {
    this.#cols = cols;
    this.#rows = rows;
    if (this.canWrite && this.#transport !== null) {
      this.#transport.resize(cols, rows);
      this.#lastActiveAtMs = Date.now();
    }
  }

  close(graceMs?: number): Promise<void> {
    if (this.#closePromise !== null) {
      return this.#closePromise;
    }
    if (this.#state === "closed" && this.#transport === null) {
      return Promise.resolve();
    }

    this.#closePromise = this.#performClose(graceMs);
    return this.#closePromise;
  }

  async #performClose(graceMs?: number): Promise<void> {
    this.#state = "closing";
    this.#lastActiveAtMs = Date.now();
    this.#emitStateChange();

    this.#unsubscribeData?.();
    this.#unsubscribeData = null;
    this.#unsubscribeExit?.();
    this.#unsubscribeExit = null;

    const transport = this.#transport;
    this.#transport = null;
    if (transport !== null) {
      try {
        await transport.close(graceMs);
      } catch {
        // Teardown must stay idempotent even if the child already terminated.
      }
    }

    this.#probeTail = "";
    this.#state = "closed";
    this.#lastActiveAtMs = Date.now();
    this.#emitStateChange();
  }

  #handleIncomingChunk(chunk: Uint8Array): void {
    if (this.#state === "closing" || this.#state === "closed" || chunk.byteLength === 0) {
      return;
    }

    this.#lastActiveAtMs = Date.now();
    const probes = this.#detectVtProbesInOrder(chunk);
    if (probes.length === 0) {
      this.#feedTspChunk(chunk);
      return;
    }

    // Interleave TSP decoding and VT probe replies in exact wire order so DA1
    // sentinels (CSI c) never overtake a preceding TSP q:hello reply.
    let cursor = 0;
    for (const probe of probes) {
      if (probe.endOffsetInChunk > cursor) {
        this.#feedTspChunk(chunk.subarray(cursor, probe.endOffsetInChunk));
        cursor = probe.endOffsetInChunk;
      }
      this.#safeWrite(probe.reply);
    }
    if (cursor < chunk.byteLength) {
      this.#feedTspChunk(chunk.subarray(cursor));
    }
  }

  #feedTspChunk(chunk: Uint8Array): void {
    if (chunk.byteLength === 0 || this.#state === "closing" || this.#state === "closed") {
      return;
    }
    const decoded = this.#decoder.feed(chunk);
    for (const item of decoded) {
      if (item.kind === "message") {
        this.#handleTspMessage(item.message);
      }
    }
  }

  #detectVtProbesInOrder(chunk: Uint8Array): VtProbeMatch[] {
    const incoming = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString("latin1");
    const prevLen = this.#probeTail.length;
    const window = this.#probeTail + incoming;
    this.#probeTail = window.length > PROBE_TAIL_BYTES ? window.slice(-PROBE_TAIL_BYTES) : window;

    const matches: VtProbeMatch[] = [];
    collectProbeMatches(window, "\x1b[c", prevLen, DA1_REPLY, matches);
    collectProbeMatches(window, "\x1b[0c", prevLen, DA1_REPLY, matches);
    collectProbeMatches(window, "\x1b]11;?", prevLen, OSC11_REPLY, matches);

    if (matches.length > 1) {
      matches.sort((a, b) => a.endOffsetInChunk - b.endOffsetInChunk);
    }
    return matches;
  }

  #handleTspMessage(message: TspMessage): void {
    switch (message.verb) {
      case "q": {
        if (message.payload.q === "hello") {
          const reply = buildHelloReply({
            term: "omp-bot",
            ver: "3.0.0-m0.2",
            cols: this.#cols,
            dark: true,
          });
          this.#safeWrite(encodeTspOsc877("r", reply));
        } else if (message.payload.q === "blobs") {
          const have = this.#blobs.hasMany(message.payload.ids);
          this.#safeWrite(encodeTspOsc877("r", { r: "blobs", have }));
        }
        return;
      }

      case "b": {
        const result = this.#blobs.put(message.payload);
        if (result.gone) {
          this.#safeWrite(encodeTspOsc877("e", result.gone));
        }
        return;
      }

      case "o": {
        this.#surfaces.open(message.payload);
        this.#activeSurfaceId = message.payload.id;
        this.#emitStateChange();
        return;
      }

      case "f": {
        const result = this.#surfaces.applyFrame(message.payload);
        if (result.ok) {
          this.#safeWrite(encodeTspOsc877("e", result.ack));
          if (result.gone) {
            this.#safeWrite(encodeTspOsc877("e", result.gone));
          }
          this.#activeSurfaceId = result.sf;
          if (
            this.#state === "starting" ||
            this.#state === "handshaking" ||
            this.#state === "desynced"
          ) {
            this.#state = "ready";
            this.#lastError = undefined;
            this.#emitStateChange();
          }
          const snapshot = this.#surfaces.toSnapshot(result.sf);
          if (snapshot) {
            this.#callbacks.onSurfaceSnapshot?.(this, snapshot);
          }
        } else {
          if (result.errorEvent) {
            this.#safeWrite(encodeTspOsc877("e", result.errorEvent));
          }
          if (result.code === "missing-frame-gap") {
            this.#state = "desynced";
            this.#lastError = result.message;
            this.#emitStateChange();
          }
        }
        return;
      }

      case "s": {
        const result = this.#surfaces.applyStylesheet(message.payload);
        if (!result.ok) {
          if (result.errorEvent) {
            this.#safeWrite(encodeTspOsc877("e", result.errorEvent));
          }
          return;
        }
        const snapshot = this.#surfaces.toSnapshot(result.sf);
        if (snapshot) {
          this.#callbacks.onSurfaceSnapshot?.(this, snapshot);
        }
        return;
      }

      case "x": {
        this.#surfaces.close(message.payload);
        if (!message.payload.keep && this.#activeSurfaceId === message.payload.id) {
          this.#activeSurfaceId = null;
        }
        const snapshot = this.#surfaces.toSnapshot(message.payload.id);
        if (snapshot) {
          this.#callbacks.onSurfaceSnapshot?.(this, snapshot);
        }
        this.#emitStateChange();
        return;
      }

      case "t":
      case "r":
      case "e":
        return;
    }
  }

  #handleTransportExit(exitCode: number): void {
    if (this.#state === "closing" || this.#state === "closed") {
      return;
    }
    this.#unsubscribeData?.();
    this.#unsubscribeData = null;
    this.#unsubscribeExit?.();
    this.#unsubscribeExit = null;
    this.#transport = null;
    this.#lastActiveAtMs = Date.now();

    if (exitCode === 0) {
      this.#state = "closed";
    } else {
      this.#state = "error";
      this.#lastError = `OMP 宿主进程异常退出（exitCode=${exitCode}）`;
    }
    this.#emitStateChange();
  }

  #safeWrite(data: string): void {
    if (!this.canWrite || this.#transport === null) {
      return;
    }
    try {
      this.#transport.write(data);
    } catch {
      // Ignore concurrent close races while replying to probes or frames.
    }
  }

  #emitStateChange(): void {
    this.#callbacks.onStateChange?.(this);
  }
}
