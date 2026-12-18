/** M3-S3 零内核本机终端 --local-pty 轻量 CLI 单测：验证读写、缩放、退出与断开自清理。 */
import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Process } from "@oh-my-pi/pi-natives";

const workerMain = fileURLToPath(new URL("../main.ts", import.meta.url));

async function readLines(stream: ReadableStream<Uint8Array>, onFrame: (frame: Record<string, unknown>) => void) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      onFrame(JSON.parse(line) as Record<string, unknown>);
    }
  }
}

function startLocalPty(cwd: string) {
  return Bun.spawn([process.execPath, "--no-env-file", workerMain, "--local-pty"], {
    cwd,
    env: { ...process.env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LOCALAPPDATA: cwd, ZDOTDIR: cwd },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    signal: AbortSignal.timeout(8_000),
  });
}

describe("local-pty-cli", () => {
  it("可启动真实本机 Shell、执行命令并干净退出", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omp-local-pty-"));
    const child = startLocalPty(cwd);

    let openedPid = 0;
    let output = "";
    let exitedCode: number | undefined;
    let exitSent = false;

    try {
      await readLines(child.stdout, (frame) => {
        if (frame.type === "ready") {
          child.stdin.write(`${JSON.stringify({ op: "open", cwd, cols: 100, rows: 28 })}\n`);
        } else if (frame.type === "opened") {
          openedPid = Number(frame.pid);
          child.stdin.write(`${JSON.stringify({ op: "resize", cols: 110, rows: 30 })}\n`);
          child.stdin.write(`${JSON.stringify({ op: "write", data: "echo LOCAL_PTY_MARKER_OK\r" })}\n`);
        } else if (frame.type === "data" && typeof frame.chunk === "string") {
          output += frame.chunk;
          if (!exitSent && Bun.stripANSI(output).split(/\r?\n/).some(line => line.trim() === "LOCAL_PTY_MARKER_OK")) {
            exitSent = true;
            child.stdin.write(`${JSON.stringify({ op: "write", data: "exit 0\r" })}\n`);
          }
        } else if (frame.type === "exit") {
          exitedCode = typeof frame.exitCode === "number" ? frame.exitCode : undefined;
        }
      });

      const code = await child.exited;
      expect(code).toBe(0);
      expect(openedPid).toBeGreaterThan(0);
      expect(exitSent).toBe(true);
      expect(exitedCode).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill();
      await child.exited;
      await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 15_000);

  it.each(["kill", "disconnect"])("%s 后回收底层本机 Shell 进程", async (closeBy) => {
    const cwd = await mkdtemp(join(tmpdir(), "omp-local-pty-kill-"));
    const child = startLocalPty(cwd);

    let openedPid = 0;
    const owned: Process[] = [];

    try {
      await readLines(child.stdout, (frame) => {
        if (frame.type === "ready") {
          child.stdin.write(`${JSON.stringify({ op: "open", cwd, cols: 80, rows: 24 })}\n`);
        } else if (frame.type === "opened") {
          openedPid = Number(frame.pid);
          owned.push(...(Process.fromPid(child.pid)?.children() ?? []));
          if (closeBy === "kill") child.stdin.write(`${JSON.stringify({ op: "kill" })}\n`);
          else child.stdin.end();
        }
      });

      expect(await child.exited).toBe(0);
      expect(owned.map(process => process.pid)).toContain(openedPid);
      expect(await Promise.all(owned.map(process => process.waitForExit({ timeoutMs: 1_000 }))))
        .toEqual(owned.map(() => true));
    } finally {
      if (child.exitCode === null) child.kill();
      await child.exited;
      for (const process of owned) process.killTree();
      await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 15_000);
});
