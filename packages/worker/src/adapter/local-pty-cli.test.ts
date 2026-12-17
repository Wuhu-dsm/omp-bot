/** M3-S3 零内核本机终端 --local-pty 轻量 CLI 单测：验证读写、缩放、退出与断开自清理。 */
import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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
      try {
        onFrame(JSON.parse(line) as Record<string, unknown>);
      } catch {
        // 忽略非 JSON 行
      }
    }
  }
}

describe("local-pty-cli", () => {
  it("可启动真实本机 Shell、执行命令并干净退出", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omp-local-pty-"));
    const child = Bun.spawn([process.execPath, workerMain, "--local-pty"], {
      cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });

    let openedPid = 0;
    let output = "";
    let exitedCode: number | undefined;
    let commandSent = false;

    try {
      await readLines(child.stdout, (frame) => {
        if (frame.type === "ready") {
          child.stdin.write(`${JSON.stringify({ op: "open", cwd, cols: 100, rows: 28 })}\n`);
        } else if (frame.type === "opened") {
          openedPid = Number(frame.pid);
          child.stdin.write(`${JSON.stringify({ op: "resize", cols: 110, rows: 30 })}\n`);
          if (!commandSent) {
            commandSent = true;
            child.stdin.write(`${JSON.stringify({ op: "write", data: "echo LOCAL_PTY_MARKER_OK; exit 0\n" })}\n`);
          }
        } else if (frame.type === "data" && typeof frame.chunk === "string") {
          output += frame.chunk;
        } else if (frame.type === "exit") {
          exitedCode = typeof frame.exitCode === "number" ? frame.exitCode : undefined;
        }
      });

      const code = await child.exited;
      expect(code).toBe(0);
      expect(openedPid).toBeGreaterThan(0);
      expect(output).toContain("LOCAL_PTY_MARKER_OK");
      expect(exitedCode).toBe(0);
    } finally {
      try { child.kill(); } catch { /* 已退出 */ }
      await rm(cwd, { recursive: true, force: true });
    }
  }, 15_000);

  it("收到 kill 指令后立即回收底层本机 Shell 进程树", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omp-local-pty-kill-"));
    const child = Bun.spawn([process.execPath, workerMain, "--local-pty"], {
      cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });

    let openedPid = 0;
    try {
      await readLines(child.stdout, (frame) => {
        if (frame.type === "ready") {
          child.stdin.write(`${JSON.stringify({ op: "open", cwd, cols: 80, rows: 24 })}\n`);
        } else if (frame.type === "opened") {
          openedPid = Number(frame.pid);
          child.stdin.write(`${JSON.stringify({ op: "kill" })}\n`);
          child.stdin.end();
        }
      });

      await child.exited;
      expect(openedPid).toBeGreaterThan(0);
      await Bun.sleep(100);
      expect(() => process.kill(openedPid, 0)).toThrow();
    } finally {
      try { child.kill(); } catch { /* 已退出 */ }
      await rm(cwd, { recursive: true, force: true });
    }
  }, 15_000);
});
