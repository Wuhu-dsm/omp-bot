/** M3-S3 交互式 Bash PTY 运行器单测：验证根会话绑定、真实读写/缩放、单停不杀整轮与进程树清理。 */
import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { interactivePtyRunners } from "@oh-my-pi/pi-coding-agent/tools/bash-interactive";
import { Process } from "@oh-my-pi/pi-natives";
import type { EventBody } from "@omp-bot/protocol";
import { InteractivePtyHost } from "./interactive-pty.ts";

describe("InteractivePtyHost", () => {
  it("仅绑定根会话对象，不向子代理或其他会话对象泄漏 runner", () => {
    const rootSession = {} as AgentSession;
    const subagentSession = {} as AgentSession;
    const host = new InteractivePtyHost(rootSession, () => {});
    try {
      expect(interactivePtyRunners.get(rootSession)).toBeDefined();
      expect(interactivePtyRunners.get(subagentSession)).toBeUndefined();
    } finally {
      host.dispose();
    }
    expect(interactivePtyRunners.get(rootSession)).toBeUndefined();
  });

  it("支持真实交互式读写、尺寸调整并将脱敏结果回传模型", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omp-pty-rw-"));
    const rootSession = {} as AgentSession;
    const events: EventBody[] = [];
    let sent = false;
    let output = "";
    const host = new InteractivePtyHost(rootSession, (event) => {
      events.push(event);
      if (event.type === "terminal_opened" && event.terminalOpened) {
        const id = event.terminalOpened.terminalId;
        expect(host.activeCount).toBe(1);
        expect(host.resize(id, 120, 36)).toBe(true);
      }
      if (event.type === "terminal_data" && event.terminalData) {
        output += event.terminalData.chunk;
        if (!sent && Bun.stripANSI(output).includes("READY_FOR_INPUT")) {
          sent = true;
          expect(host.write(event.terminalData.terminalId, "hello-pty\r")).toBe(true);
        }
      }
    });

    try {
      const runner = interactivePtyRunners.get(rootSession)!;
      const result = await runner({
        toolCallId: "call-pty-1",
        command: "interactive read test",
        application: process.execPath,
        args: ["--no-env-file", "-e", `
          import { once } from "node:events";
          import { createInterface } from "node:readline";
          const input = createInterface({ input: process.stdin });
          console.log("READY_FOR_INPUT");
          const [line] = await once(input, "line");
          input.close();
          console.log("ECHO:" + line);
        `],
        cwd,
        timeoutMs: 4_000,
        env: {},
        sanitizeOutput: (text) => text.replace(/hello-pty/g, "[REDACTED]"),
      });

      expect(result.cancelled).toBe(false);
      expect(result.timedOut).toBe(false);
      expect(result.exitCode).toBe(0);
      expect(result.output).toContain("ECHO:[REDACTED]");
      expect(Bun.stripANSI(output)).toContain("ECHO:[REDACTED]");
      expect(output).not.toContain("hello-pty");
      expect(host.activeCount).toBe(0);

      const opened = events.find((e) => e.type === "terminal_opened");
      const closed = events.find((e) => e.type === "terminal_closed");
      expect(opened?.terminalOpened?.toolCallId).toBe("call-pty-1");
      expect(closed?.terminalClosed?.exitCode).toBe(0);
      expect(closed?.terminalClosed?.cancelled).toBe(false);
    } finally {
      host.dispose();
      await rm(cwd, { recursive: true, force: true });
    }
  }, 15_000);

  it("单停命令仅返回 cancelled=true 并彻底清理进程树", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omp-pty-kill-"));
    const rootSession = {} as AgentSession;
    let spawned: Process | null | undefined;
    let descendant: Process | null | undefined;
    let terminalId = "";
    let output = "";
    let killSent = false;
    const turn = new AbortController();
    const host = new InteractivePtyHost(rootSession, (event) => {
      if (event.type === "terminal_opened" && event.terminalOpened) {
        terminalId = event.terminalOpened.terminalId;
      }
      if (event.type === "terminal_data" && event.terminalData) {
        output += event.terminalData.chunk;
        const childPid = /SLEEPING:(\d+)\r?\n/.exec(Bun.stripANSI(output))?.[1];
        if (!killSent && childPid) {
          killSent = true;
          descendant = Process.fromPid(Number(childPid));
          expect(host.kill(terminalId)).toBe(true);
        }
      }
    });

    try {
      const runner = interactivePtyRunners.get(rootSession)!;
      const result = await runner({
        toolCallId: "call-pty-kill",
        command: "interactive wait test",
        application: process.execPath,
        args: ["--no-env-file", "-e", `
          // 真实后代保持存活直到被回收；自身时限仅用于验收异常时避免残留。
          const child = Bun.spawn([process.execPath, "--no-env-file", "-e", "await Bun.sleep(10000)"], {
            stdin: "ignore", stdout: "ignore", stderr: "ignore",
          });
          console.log("SLEEPING:" + child.pid);
          await child.exited;
        `],
        cwd,
        signal: turn.signal,
        timeoutMs: 4_000,
        env: {},
        onStart: (pid) => { spawned = Process.fromPid(pid); },
      });

      expect(result.cancelled).toBe(true);
      expect(result.timedOut).toBe(false);
      expect(turn.signal.aborted).toBe(false);
      expect(host.activeCount).toBe(0);
      expect(await spawned?.waitForExit({ timeoutMs: 1_000 })).toBe(true);
      expect(await descendant?.waitForExit({ timeoutMs: 1_000 })).toBe(true);
    } finally {
      host.dispose();
      descendant?.killTree();
      await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 15_000);
});
