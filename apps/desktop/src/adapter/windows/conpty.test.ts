import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  WindowsJobObject,
  buildUnicodeEnvBlock,
  buildWindowsCommandLine,
  getCurrentProcessHandleCount,
  getProcessMemoryInfo,
  isProcessAlive,
  spawnConPtyProcess,
} from "./index";

const REAL_CONPTY_DLL = "D:\\AI-STUDY\\omp-bot\\out\\m0-1\\resources\\omp\\conpty\\conpty.dll";
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitUntil(predicate: () => boolean, timeoutMs: number, intervalMs = 25): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (predicate()) {
      return true;
    }
    await sleep(intervalMs);
  }
  return predicate();
}

function inheritedWindowsEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return { ...env, ...extra };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe("Windows command-line & environment encoding helpers", () => {
  it("quotes Windows command-line arguments according to CommandLineToArgvW rules", () => {
    expect(buildWindowsCommandLine("omp.exe", ["--mode", "tui"])).toBe("omp.exe --mode tui");
    expect(buildWindowsCommandLine("C:\\Program Files\\omp.exe", ["hello world", ""])).toBe(
      '"C:\\Program Files\\omp.exe" "hello world" ""',
    );
    expect(buildWindowsCommandLine("node.exe", ["C:\\dir with space\\", 'a"b', 'a\\"b'])).toBe(
      'node.exe "C:\\dir with space\\\\" "a\\"b" "a\\\\\\"b"',
    );
    expect(buildWindowsCommandLine("node.exe", ['{"r":"hello"}'])).toBe(
      'node.exe "{\\"r\\":\\"hello\\"}"',
    );
    expect(() => buildWindowsCommandLine("")).toThrow();
    expect(() => buildWindowsCommandLine("node.exe", ["bad\0arg"])).toThrow();
  });

  it("encodes sorted, case-insensitively deduplicated UTF-16LE environment blocks", () => {
    const empty = buildUnicodeEnvBlock({});
    expect(empty.equals(Buffer.from("\0\0", "utf16le"))).toBe(true);

    const encoded = buildUnicodeEnvBlock({
      Z_VAR: "last",
      Path: "old-path",
      a_var: "first",
      PATH: "new-path",
      "=C:": "C:\\work",
    });

    expect(encoded.toString("utf16le")).toBe("=C:=C:\\work\0a_var=first\0PATH=new-path\0Z_VAR=last\0\0");
    expect(() => buildUnicodeEnvBlock({ "": "value" })).toThrow();
    expect(() => buildUnicodeEnvBlock({ "BAD=KEY": "value" })).toThrow();
    expect(() => buildUnicodeEnvBlock({ GOOD: "bad\0val" })).toThrow();
  });
});

describe.skipIf(process.platform !== "win32")("WindowsJobObject & process metrics", () => {
  it("terminates both parent and nested grandchild processes on job close without handle leaks", async () => {
    const workDir = await makeTempDir("omp-job-test-");
    const scriptPath = path.join(workDir, "spawn-tree.mjs");
    await fsp.writeFile(
      scriptPath,
      [
        'import { spawn } from "node:child_process";',
        'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });',
        'process.stdout.write(`GRANDCHILD:${child.pid}\\n`);',
        "setInterval(() => {}, 1000);",
      ].join("\n"),
      "utf8",
    );

    const job = new WindowsJobObject();
    const child = spawn(process.execPath, [scriptPath], {
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });

    let grandchildPid = 0;
    try {
      expect(child.pid).toBeDefined();
      const parentPid = child.pid!;

      let stdout = "";
      grandchildPid = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for grandchild PID: ${stdout}`)), 5000);
        child.stdout.on("data", (buf: Buffer) => {
          stdout += buf.toString("utf8");
          const match = /GRANDCHILD:(\d+)/.exec(stdout);
          if (match) {
            clearTimeout(timer);
            resolve(Number(match[1]));
          }
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`Parent exited early with code ${String(code)}`));
        });
      });

      expect(isProcessAlive(parentPid)).toBe(true);
      expect(isProcessAlive(grandchildPid)).toBe(true);

      const mem = getProcessMemoryInfo(parentPid);
      expect(mem).not.toBeNull();
      expect(mem!.workingSetBytes).toBeGreaterThan(0);
      expect(mem!.privateUsageBytes).toBeGreaterThan(0);

      job.assignProcessId(parentPid);
      expect(job.isClosed).toBe(false);

      job.close();
      expect(job.isClosed).toBe(true);
      job.close();

      const bothDead = await waitUntil(
        () => !isProcessAlive(parentPid) && !isProcessAlive(grandchildPid),
        2000,
      );
      expect(bothDead).toBe(true);
      expect(isProcessAlive(parentPid)).toBe(false);
      expect(isProcessAlive(grandchildPid)).toBe(false);
    } finally {
      job.close();
      child.kill();
      if (grandchildPid > 0 && isProcessAlive(grandchildPid)) {
        try {
          process.kill(grandchildPid);
        } catch {
          // Process already exited.
        }
      }
    }

    const beforeHandles = getCurrentProcessHandleCount();
    for (let i = 0; i < 20; i += 1) {
      const tempJob = new WindowsJobObject();
      tempJob.close();
    }
    const afterHandles = getCurrentProcessHandleCount();
    expect(afterHandles).toBeLessThanOrEqual(beforeHandles);
  }, 15_000);
});

describe.skipIf(process.platform !== "win32")("Bundled Windows ConPTY bridge", () => {
  it("rejects missing bundled conpty.dll or missing sibling OpenConsole.exe without falling back", async () => {
    const tempDir = await makeTempDir("omp-conpty-neg-");
    const job = new WindowsJobObject();

    try {
      const missingDll = path.join(tempDir, "does-not-exist", "conpty.dll");
      expect(() =>
        spawnConPtyProcess({
          command: process.execPath,
          args: ["-e", "process.exit(0)"],
          cwd: tempDir,
          env: inheritedWindowsEnv(),
          conptyDllPath: missingDll,
          jobObject: job,
        }),
      ).toThrow(/conpty\.dll/i);

      const lonelyDll = path.join(tempDir, "conpty.dll");
      await fsp.copyFile(REAL_CONPTY_DLL, lonelyDll);
      expect(() =>
        spawnConPtyProcess({
          command: process.execPath,
          args: ["-e", "process.exit(0)"],
          cwd: tempDir,
          env: inheritedWindowsEnv(),
          conptyDllPath: lonelyDll,
          jobObject: job,
        }),
      ).toThrow(/OpenConsole\.exe/i);
    } finally {
      job.close();
    }
  });

  it("passes 15,374-byte outbound APC and inbound OSC 877 byte-exact with clean exit and zero handle leaks", async () => {
    expect(fs.existsSync(REAL_CONPTY_DLL)).toBe(true);

    const workDir = await makeTempDir("omp-conpty-tsp-");
    const scriptPath = path.join(workDir, "tsp-echo.mjs");

    const apcPrefix = "\x1b_tsp;f;";
    const apcSuffix = "\x1b\\";
    const payloadLength = 15_374 - apcPrefix.length - apcSuffix.length;
    const expectedApc = apcPrefix + "A".repeat(payloadLength - 12) + "END_OF_FRAME" + apcSuffix;
    const expectedApcBytes = Buffer.from(expectedApc, "utf8");
    expect(expectedApcBytes.byteLength).toBe(15_374);

    const inboundOsc877 = '\x1b]877;tsp;r;{"r":"hello"}\x07';

    await fsp.writeFile(
      scriptPath,
      [
        'const apcPrefix = "\\x1b_tsp;f;";',
        'const apcSuffix = "\\x1b\\\\";',
        `const payloadLen = ${payloadLength};`,
        'const apc = apcPrefix + "A".repeat(payloadLen - 12) + "END_OF_FRAME" + apcSuffix;',
        `const expectedOsc = ${JSON.stringify(inboundOsc877)};`,
        'let stdinBuf = "";',
        'if (process.stdin.isTTY && typeof process.stdin.setRawMode === "function") {',
        "  process.stdin.setRawMode(true);",
        "}",
        "process.stdin.resume();",
        "const timeout = setTimeout(() => process.exit(42), 10_000);",
        'process.stdin.on("data", (chunk) => {',
        '  stdinBuf += chunk.toString("utf8");',
        "  if (stdinBuf.includes(expectedOsc)) {",
        "    clearTimeout(timeout);",
        '    process.stdout.write("OSC877_CONFIRMED:hello\\n", () => {',
        "      process.exit(0);",
        "    });",
        "  }",
        "});",
        "process.stdout.write(apc);",
      ].join("\n"),
      "utf8",
    );

    const runCycle = async (): Promise<void> => {
      const job = new WindowsJobObject();
      const proc = spawnConPtyProcess({
        command: process.execPath,
        args: [scriptPath],
        cwd: workDir,
        env: inheritedWindowsEnv(),
        cols: 120,
        rows: 40,
        conptyDllPath: REAL_CONPTY_DLL,
        jobObject: job,
      });

      try {
        const chunks: Buffer[] = [];
        let repliedDa1 = false;
        let sentInbound = false;
        let receivedApc = false;
        let receivedConfirmation = false;
        let eventLoopTicks = 0;
        const tickTimer = setInterval(() => {
          eventLoopTicks += 1;
        }, 10);

        let resolveConfirmed!: () => void;
        const confirmed = new Promise<void>((resolve) => {
          resolveConfirmed = resolve;
        });

        const unsubscribeData = proc.onData((chunk) => {
          chunks.push(Buffer.from(chunk));
          const combined = Buffer.concat(chunks);
          const combinedText = combined.toString("utf8");
          if (!repliedDa1 && combinedText.includes("\x1b[c")) {
            repliedDa1 = true;
            // Reply to OpenConsole.exe's startup DA1 capability query so passthrough flushes immediately instead of waiting 3s.
            proc.write("\x1b[?1;0c");
          }
          if (!receivedApc && combined.indexOf(expectedApcBytes) !== -1) {
            receivedApc = true;
            if (!sentInbound) {
              sentInbound = true;
              proc.resize(132, 43);
              proc.write(inboundOsc877);
            }
          }
          if (!receivedConfirmation && combinedText.includes("OSC877_CONFIRMED:hello")) {
            receivedConfirmation = true;
            resolveConfirmed();
          }
        });

        const exitEvents: number[] = [];
        const unsubscribeExit = proc.onExit((code) => {
          exitEvents.push(code);
        });

        await Promise.race([
          confirmed,
          sleep(10_000).then(() => {
            const combined = Buffer.concat(chunks);
            throw new Error(
              `Timed out waiting for OSC 877 confirmation (receivedApc=${receivedApc}, bytes=${combined.byteLength})`,
            );
          }),
        ]);

        const exitCode = await proc.exited;
        clearInterval(tickTimer);
        unsubscribeData();
        unsubscribeExit();

        expect(receivedApc).toBe(true);
        expect(receivedConfirmation).toBe(true);
        expect(eventLoopTicks).toBeGreaterThan(0);
        expect(exitCode).toBe(0);
        expect(exitEvents).toEqual([0]);

        const closeCode = await proc.close();
        expect(closeCode).toBe(0);
        expect(await proc.close()).toBe(0);

        const dead = await waitUntil(() => !isProcessAlive(proc.pid), 2000);
        expect(dead).toBe(true);
      } finally {
        await proc.close();
        job.close();
      }
    };

    // Warm up one cycle so Koffi/libuv lazy threadpool/DLL handles settle, then check 0 leaks across subsequent cycles.
    await runCycle();
    await sleep(100);
    const baselineHandles = getCurrentProcessHandleCount();

    await runCycle();
    await runCycle();
    await sleep(100);
    const afterHandles = getCurrentProcessHandleCount();

    expect(afterHandles - baselineHandles).toBeLessThanOrEqual(0);
  }, 30_000);

  it("terminates a long-running ConPTY child cleanly on close(graceMs) and rejects writes after close", async () => {
    const workDir = await makeTempDir("omp-conpty-close-");
    const job = new WindowsJobObject();
    const proc = spawnConPtyProcess({
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: workDir,
      env: inheritedWindowsEnv(),
      conptyDllPath: REAL_CONPTY_DLL,
      jobObject: job,
    });

    try {
      expect(isProcessAlive(proc.pid)).toBe(true);
      await proc.close(150);
      expect(await waitUntil(() => !isProcessAlive(proc.pid), 2000)).toBe(true);
      expect(() => proc.write("after-close")).toThrow(/closed/i);
      expect(() => proc.resize(80, 24)).toThrow(/closed/i);
    } finally {
      await proc.close();
      job.close();
    }
  }, 15_000);
});
