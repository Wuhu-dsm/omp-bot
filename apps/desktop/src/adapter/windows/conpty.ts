import fs from "node:fs";
import path from "node:path";
import koffi from "koffi";
import type { KoffiFunc } from "koffi";
import type { WindowsJobObject } from "./job-object";
import {
  COORD_STRUCT,
  CREATE_SUSPENDED,
  CREATE_UNICODE_ENVIRONMENT,
  EXTENDED_STARTUPINFO_PRESENT,
  HResultError,
  POINTER_SIZE,
  PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
  RESUME_THREAD_FAILED,
  STARTF_USESHOWWINDOW,
  STARTF_USESTDHANDLES,
  STARTUPINFOEXW_SIZE,
  SW_HIDE,
  WAIT_OBJECT_0,
  Win32Error,
  assertWindowsPlatform,
  closeHandleSafe,
  getKernel32,
  isNonNullHandle,
  type CoordStruct,
  type ProcessInformationStruct,
  type StartupInfoExWStruct,
  type Win32Handle,
} from "./kernel32";

const PIPE_BUFFER_SIZE = 1024 * 1024;
const READ_CHUNK_SIZE = 65536;
const WRITE_CHUNK_SIZE = 4096;
const EXIT_POLL_INTERVAL_MS = 20;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;
const DEFAULT_CLOSE_GRACE_MS = 3000;
const MAX_CONSOLE_DIM = 32767;
const READ_DRAIN_WAIT_MS = 250;
const TERMINATE_WAIT_MS = 2000;

interface ConPtyDllBindings {
  CreatePseudoConsole: KoffiFunc<
    (
      size: CoordStruct,
      hInput: Win32Handle,
      hOutput: Win32Handle,
      flags: number,
      phPcOut: [Win32Handle | null],
    ) => number
  >;
  ResizePseudoConsole: KoffiFunc<(hPc: Win32Handle, size: CoordStruct) => number>;
  ClosePseudoConsole: KoffiFunc<(hPc: Win32Handle) => void>;
}

const conPtyDllCache = new Map<string, ConPtyDllBindings>();

export interface ConPtySpawnOptions {
  command: string;
  args?: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  cols?: number;
  rows?: number;
  conptyDllPath: string;
  jobObject: WindowsJobObject;
}

function validateRegularFile(filePath: string, label: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new Error(`Bundled ${label} is missing or inaccessible: ${filePath}${code ? ` (${code})` : ""}`);
  }
  if (stat.isSymbolicLink()) {
    throw new Error(`Bundled ${label} must not be a symbolic link: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Bundled ${label} is not a regular file: ${filePath}`);
  }
}

function loadBundledConPty(conptyDllPath: string): ConPtyDllBindings {
  assertWindowsPlatform();
  if (!conptyDllPath || conptyDllPath.trim().length === 0) {
    throw new Error("conptyDllPath must be a non-empty path to the verified bundled conpty.dll");
  }

  const resolvedDllPath = path.resolve(conptyDllPath);
  validateRegularFile(resolvedDllPath, "conpty.dll");

  const openConsolePath = path.join(path.dirname(resolvedDllPath), "OpenConsole.exe");
  validateRegularFile(openConsolePath, "OpenConsole.exe");

  const cached = conPtyDllCache.get(resolvedDllPath);
  if (cached !== undefined) {
    return cached;
  }

  const dll = koffi.load(resolvedDllPath);
  const bindings: ConPtyDllBindings = {
    CreatePseudoConsole: dll.func("__stdcall", "CreatePseudoConsole", "int32", [
      COORD_STRUCT,
      "void *",
      "void *",
      "uint32",
      koffi.out(koffi.pointer("void *")),
    ]) as ConPtyDllBindings["CreatePseudoConsole"],
    ResizePseudoConsole: dll.func("__stdcall", "ResizePseudoConsole", "int32", [
      "void *",
      COORD_STRUCT,
    ]) as ConPtyDllBindings["ResizePseudoConsole"],
    ClosePseudoConsole: dll.func("__stdcall", "ClosePseudoConsole", "void", [
      "void *",
    ]) as ConPtyDllBindings["ClosePseudoConsole"],
  };

  conPtyDllCache.set(resolvedDllPath, bindings);
  return bindings;
}

function assertConsoleDimension(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_CONSOLE_DIM) {
    throw new RangeError(`${name} must be an integer between 1 and ${MAX_CONSOLE_DIM} (got ${String(value)})`);
  }
  return value;
}

function quoteWindowsArg(arg: string): string {
  if (arg.includes("\0")) {
    throw new Error("Windows command-line arguments must not contain NUL characters");
  }
  if (arg.length === 0) {
    return '""';
  }
  if (!/[\s"]/.test(arg)) {
    return arg;
  }

  let out = '"';
  let backslashes = 0;
  for (let i = 0; i < arg.length; i += 1) {
    const ch = arg[i]!;
    if (ch === "\\") {
      backslashes += 1;
    } else if (ch === '"') {
      out += "\\".repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      if (backslashes > 0) {
        out += "\\".repeat(backslashes);
        backslashes = 0;
      }
      out += ch;
    }
  }
  if (backslashes > 0) {
    out += "\\".repeat(backslashes * 2);
  }
  out += '"';
  return out;
}

export function buildWindowsCommandLine(command: string, args: readonly string[] = []): string {
  if (!command || command.includes("\0")) {
    throw new Error("command must be a non-empty string without NUL characters");
  }
  const parts = [quoteWindowsArg(command)];
  for (const arg of args) {
    parts.push(quoteWindowsArg(arg));
  }
  return parts.join(" ");
}

export function buildUnicodeEnvBlock(env: Readonly<Record<string, string>>): Buffer {
  const deduped = new Map<string, [string, string]>();

  for (const [key, value] of Object.entries(env)) {
    if (key.length === 0) {
      throw new Error("Environment variable name must not be empty");
    }
    if (key.includes("\0") || value.includes("\0")) {
      throw new Error(`Environment variable "${key}" must not contain NUL characters`);
    }
    if (key.indexOf("=", 1) !== -1) {
      throw new Error(`Environment variable name "${key}" must not contain "="`);
    }
    deduped.set(key.toUpperCase(), [key, value]);
  }

  if (deduped.size === 0) {
    return Buffer.from("\0\0", "utf16le");
  }

  const sorted = [...deduped.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const payload = sorted.map(([, [k, v]]) => `${k}=${v}`).join("\0") + "\0\0";
  return Buffer.from(payload, "utf16le");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function closePseudoConsoleAsync(conptyDll: ConPtyDllBindings, hpc: Win32Handle): Promise<void> {
  return new Promise((resolve) => {
    conptyDll.ClosePseudoConsole.async(hpc, () => {
      resolve();
    });
  });
}

export class ConPtyProcess {
  readonly pid: number;
  readonly exited: Promise<number>;

  readonly #conptyDll: ConPtyDllBindings;
  #hpc: Win32Handle | null;
  #ptyInW: Win32Handle | null;
  #ptyOutR: Win32Handle | null;
  #hProcess: Win32Handle | null;
  #closing = false;
  #closePromise: Promise<number> | null = null;
  #exitCode: number | null = null;
  #resolveExited!: (exitCode: number) => void;
  #exitPollTimer: ReturnType<typeof setInterval> | null = null;
  #readLoopDone: Promise<void>;
  #resolveReadLoopDone!: () => void;
  #readLoopFinished = false;
  readonly #dataListeners = new Set<(chunk: Uint8Array) => void>();
  readonly #exitListeners = new Set<(exitCode: number) => void>();

  constructor(options: ConPtySpawnOptions) {
    assertWindowsPlatform();

    if (options.jobObject.isClosed) {
      throw new Error("Cannot spawn ConPtyProcess with a closed WindowsJobObject");
    }
    if (!options.cwd || options.cwd.includes("\0")) {
      throw new Error("cwd must be a non-empty string without NUL characters");
    }

    const cols = assertConsoleDimension("cols", options.cols ?? DEFAULT_COLS);
    const rows = assertConsoleDimension("rows", options.rows ?? DEFAULT_ROWS);
    const commandLine = buildWindowsCommandLine(options.command, options.args ?? []);
    const commandLineBuf = Buffer.from(`${commandLine}\0`, "utf16le");
    const envBlock = buildUnicodeEnvBlock(options.env);
    const conptyDll = loadBundledConPty(options.conptyDllPath);
    const k32 = getKernel32();

    let ptyInR: Win32Handle | null = null;
    let ptyInW: Win32Handle | null = null;
    let ptyOutR: Win32Handle | null = null;
    let ptyOutW: Win32Handle | null = null;
    let hpc: Win32Handle | null = null;
    let attrBuf: Buffer | null = null;
    let attrListInitialized = false;
    let hProcess: Win32Handle | null = null;
    let hThread: Win32Handle | null = null;
    let processResumed = false;

    try {
      const inReadOut: [Win32Handle | null] = [null];
      const inWriteOut: [Win32Handle | null] = [null];
      if (k32.CreatePipe(inReadOut, inWriteOut, null, PIPE_BUFFER_SIZE) === 0) {
        throw new Win32Error("CreatePipe(ptyIn)", k32.GetLastError());
      }
      if (!isNonNullHandle(inReadOut[0]) || !isNonNullHandle(inWriteOut[0])) {
        throw new Error("CreatePipe(ptyIn) returned null handle");
      }
      ptyInR = inReadOut[0];
      ptyInW = inWriteOut[0];

      const outReadOut: [Win32Handle | null] = [null];
      const outWriteOut: [Win32Handle | null] = [null];
      if (k32.CreatePipe(outReadOut, outWriteOut, null, PIPE_BUFFER_SIZE) === 0) {
        throw new Win32Error("CreatePipe(ptyOut)", k32.GetLastError());
      }
      if (!isNonNullHandle(outReadOut[0]) || !isNonNullHandle(outWriteOut[0])) {
        throw new Error("CreatePipe(ptyOut) returned null handle");
      }
      ptyOutR = outReadOut[0];
      ptyOutW = outWriteOut[0];

      const hpcOut: [Win32Handle | null] = [null];
      const hr = conptyDll.CreatePseudoConsole({ X: cols, Y: rows }, ptyInR, ptyOutW, 0, hpcOut);
      if (hr !== 0) {
        throw new HResultError("CreatePseudoConsole", hr);
      }
      if (!isNonNullHandle(hpcOut[0])) {
        throw new Error("CreatePseudoConsole succeeded without returning an HPCON handle");
      }
      hpc = hpcOut[0];

      closeHandleSafe(ptyInR);
      ptyInR = null;
      closeHandleSafe(ptyOutW);
      ptyOutW = null;

      const attrSizeOut: [number] = [0];
      k32.InitializeProcThreadAttributeList(null, 1, 0, attrSizeOut);
      if (attrSizeOut[0] <= 0) {
        throw new Win32Error("InitializeProcThreadAttributeList(size)", k32.GetLastError());
      }

      attrBuf = Buffer.alloc(attrSizeOut[0]);
      if (k32.InitializeProcThreadAttributeList(attrBuf, 1, 0, attrSizeOut) === 0) {
        throw new Win32Error("InitializeProcThreadAttributeList", k32.GetLastError());
      }
      attrListInitialized = true;

      if (
        k32.UpdateProcThreadAttribute(
          attrBuf,
          0,
          PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
          hpc,
          POINTER_SIZE,
          null,
          null,
        ) === 0
      ) {
        throw new Win32Error("UpdateProcThreadAttribute(PSEUDOCONSOLE)", k32.GetLastError());
      }

      const startupInfo: StartupInfoExWStruct = {
        StartupInfo: {
          cb: STARTUPINFOEXW_SIZE,
          lpReserved: null,
          lpDesktop: null,
          lpTitle: null,
          dwX: 0,
          dwY: 0,
          dwXSize: 0,
          dwYSize: 0,
          dwXCountChars: 0,
          dwYCountChars: 0,
          dwFillAttribute: 0,
          dwFlags: STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES,
          wShowWindow: SW_HIDE,
          cbReserved2: 0,
          lpReserved2: null,
          hStdInput: null,
          hStdOutput: null,
          hStdError: null,
        },
        lpAttributeList: attrBuf,
      };

      const processInfo: ProcessInformationStruct = {
        hProcess: null,
        hThread: null,
        dwProcessId: 0,
        dwThreadId: 0,
      };

      const created = k32.CreateProcessW(
        null,
        commandLineBuf,
        null,
        null,
        0,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
        envBlock,
        options.cwd,
        startupInfo,
        processInfo,
      );
      if (created === 0) {
        throw new Win32Error("CreateProcessW", k32.GetLastError());
      }
      if (!isNonNullHandle(processInfo.hProcess) || !isNonNullHandle(processInfo.hThread)) {
        throw new Error("CreateProcessW succeeded without valid process/thread handles");
      }

      hProcess = processInfo.hProcess;
      hThread = processInfo.hThread;

      k32.DeleteProcThreadAttributeList(attrBuf);
      attrListInitialized = false;

      options.jobObject.assignProcessHandle(hProcess);

      const resumeCount = k32.ResumeThread(hThread);
      if (resumeCount === RESUME_THREAD_FAILED) {
        throw new Win32Error("ResumeThread", k32.GetLastError());
      }
      processResumed = true;

      closeHandleSafe(hThread);
      hThread = null;

      this.pid = processInfo.dwProcessId;
      this.#conptyDll = conptyDll;
      this.#hpc = hpc;
      this.#ptyInW = ptyInW;
      this.#ptyOutR = ptyOutR;
      this.#hProcess = hProcess;

      this.exited = new Promise<number>((resolve) => {
        this.#resolveExited = resolve;
      });
      this.#readLoopDone = new Promise<void>((resolve) => {
        this.#resolveReadLoopDone = resolve;
      });

      this.#startExitWatcher();
      this.#startReadLoop();
    } catch (err) {
      if (attrListInitialized && attrBuf !== null) {
        k32.DeleteProcThreadAttributeList(attrBuf);
      }
      if (hProcess !== null && !processResumed) {
        k32.TerminateProcess(hProcess, 1);
      }
      closeHandleSafe(hThread);
      closeHandleSafe(hProcess);
      if (hpc !== null) {
        conptyDll.ClosePseudoConsole(hpc);
      }
      closeHandleSafe(ptyInR);
      closeHandleSafe(ptyInW);
      closeHandleSafe(ptyOutR);
      closeHandleSafe(ptyOutW);
      throw err;
    }
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.#dataListeners.add(cb);
    return () => {
      this.#dataListeners.delete(cb);
    };
  }

  onExit(cb: (exitCode: number) => void): () => void {
    if (this.#exitCode !== null) {
      const code = this.#exitCode;
      let active = true;
      queueMicrotask(() => {
        if (active) {
          cb(code);
        }
      });
      return () => {
        active = false;
      };
    }

    this.#exitListeners.add(cb);
    return () => {
      this.#exitListeners.delete(cb);
    };
  }

  write(data: string | Uint8Array): void {
    if (this.#closing || this.#ptyInW === null) {
      throw new Error("Cannot write to a closed ConPtyProcess");
    }

    const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    if (bytes.byteLength === 0) {
      return;
    }

    const k32 = getKernel32();
    const writtenOut = new Uint32Array(1);
    let offset = 0;

    while (offset < bytes.byteLength) {
      const end = Math.min(offset + WRITE_CHUNK_SIZE, bytes.byteLength);
      const slice = bytes.subarray(offset, end);
      writtenOut[0] = 0;
      const ok = k32.WriteFile(this.#ptyInW, slice, slice.byteLength, writtenOut, null);
      if (ok === 0) {
        throw new Win32Error("WriteFile(ptyIn)", k32.GetLastError());
      }
      const written = writtenOut[0] ?? 0;
      if (written === 0) {
        throw new Error("WriteFile(ptyIn) wrote 0 bytes");
      }
      offset += written;
    }
  }

  resize(cols: number, rows: number): void {
    if (this.#closing || this.#hpc === null) {
      throw new Error("Cannot resize a closed ConPtyProcess");
    }
    const validCols = assertConsoleDimension("cols", cols);
    const validRows = assertConsoleDimension("rows", rows);
    const hr = this.#conptyDll.ResizePseudoConsole(this.#hpc, { X: validCols, Y: validRows });
    if (hr !== 0) {
      throw new HResultError("ResizePseudoConsole", hr);
    }
  }

  close(graceMs: number = DEFAULT_CLOSE_GRACE_MS): Promise<number> {
    if (this.#closePromise !== null) {
      return this.#closePromise;
    }
    this.#closePromise = this.#performClose(Math.max(0, Math.floor(graceMs)));
    return this.#closePromise;
  }

  #startReadLoop(): void {
    const readBuf = Buffer.allocUnsafe(READ_CHUNK_SIZE);
    const bytesReadOut = new Uint32Array(1);
    const k32 = getKernel32();

    const finishReadLoop = (): void => {
      if (this.#readLoopFinished) {
        return;
      }
      this.#readLoopFinished = true;
      this.#resolveReadLoopDone();
      this.#pollProcessExit();
    };

    const pump = (): void => {
      const pipeHandle = this.#ptyOutR;
      if (pipeHandle === null) {
        finishReadLoop();
        return;
      }

      bytesReadOut[0] = 0;
      k32.ReadFile.async(pipeHandle, readBuf, READ_CHUNK_SIZE, bytesReadOut, null, (err: unknown, ok: number) => {
        const count = bytesReadOut[0] ?? 0;
        if (err || ok === 0 || count === 0) {
          finishReadLoop();
          return;
        }

        const chunk = new Uint8Array(count);
        chunk.set(readBuf.subarray(0, count));
        for (const listener of [...this.#dataListeners]) {
          listener(chunk);
        }

        pump();
      });
    };

    pump();
  }

  #startExitWatcher(): void {
    this.#exitPollTimer = setInterval(() => {
      this.#pollProcessExit();
    }, EXIT_POLL_INTERVAL_MS);
    this.#exitPollTimer.unref();
  }

  #stopExitWatcher(): void {
    if (this.#exitPollTimer !== null) {
      clearInterval(this.#exitPollTimer);
      this.#exitPollTimer = null;
    }
  }

  #pollProcessExit(): boolean {
    if (this.#exitCode !== null) {
      return true;
    }
    const hProcess = this.#hProcess;
    if (hProcess === null) {
      return false;
    }

    const k32 = getKernel32();
    const waitResult = k32.WaitForSingleObject(hProcess, 0);
    if (waitResult !== WAIT_OBJECT_0) {
      return false;
    }

    const exitCodeOut: [number] = [0];
    const ok = k32.GetExitCodeProcess(hProcess, exitCodeOut);
    this.#recordExit(ok !== 0 ? exitCodeOut[0] : 1);
    return true;
  }

  #recordExit(exitCode: number): void {
    if (this.#exitCode !== null) {
      return;
    }
    this.#exitCode = exitCode;
    this.#stopExitWatcher();
    this.#resolveExited(exitCode);
    for (const listener of [...this.#exitListeners]) {
      listener(exitCode);
    }
    this.#exitListeners.clear();
  }

  async #waitForExitWithTimeout(timeoutMs: number): Promise<boolean> {
    if (this.#pollProcessExit()) {
      return true;
    }
    if (timeoutMs <= 0) {
      return false;
    }

    const deadline = Date.now() + timeoutMs;
    while (this.#exitCode === null) {
      if (this.#pollProcessExit()) {
        return true;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        return false;
      }
      await Promise.race([this.exited, delay(Math.min(EXIT_POLL_INTERVAL_MS, remaining))]);
    }
    return true;
  }

  async #performClose(graceMs: number): Promise<number> {
    this.#closing = true;
    const k32 = getKernel32();

    if (this.#hpc !== null) {
      const hpc = this.#hpc;
      this.#hpc = null;
      await closePseudoConsoleAsync(this.#conptyDll, hpc);
    }

    let hasExited = await this.#waitForExitWithTimeout(graceMs);
    if (!hasExited && this.#hProcess !== null) {
      k32.TerminateProcess(this.#hProcess, 1);
      hasExited = await this.#waitForExitWithTimeout(TERMINATE_WAIT_MS);
    }

    if (!hasExited) {
      this.#recordExit(1);
    }

    if (!this.#readLoopFinished) {
      await Promise.race([this.#readLoopDone, delay(READ_DRAIN_WAIT_MS)]);
      if (!this.#readLoopFinished && this.#ptyOutR !== null) {
        k32.CancelIoEx(this.#ptyOutR, null);
        await this.#readLoopDone;
      }
    }

    this.#stopExitWatcher();

    const ptyInW = this.#ptyInW;
    this.#ptyInW = null;
    closeHandleSafe(ptyInW);

    const ptyOutR = this.#ptyOutR;
    this.#ptyOutR = null;
    closeHandleSafe(ptyOutR);

    const hProcess = this.#hProcess;
    this.#hProcess = null;
    closeHandleSafe(hProcess);

    return this.#exitCode ?? 1;
  }
}

export function spawnConPtyProcess(options: ConPtySpawnOptions): ConPtyProcess {
  return new ConPtyProcess(options);
}
