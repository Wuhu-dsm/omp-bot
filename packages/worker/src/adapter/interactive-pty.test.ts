/** M3-S3 交互式 Bash PTY 运行器单测：验证根会话绑定、真实读写/缩放、单停不杀整轮与进程树清理。 */
import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { interactivePtyRunners } from "@oh-my-pi/pi-coding-agent/tools/bash-interactive";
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
    const host = new InteractivePtyHost(rootSession, (event) => {
      events.push(event);
      if (event.type === "terminal_opened" && event.terminalOpened) {
        const id = event.terminalOpened.terminalId;
        expect(host.activeCount).toBe(1);
        expect(host.resize(id, 120, 36)).toBe(true);
      }
      if (event.type === "terminal_data" && event.terminalData?.chunk.includes("READY_FOR_INPUT")) {
        host.write(event.terminalData.terminalId, "hello-pty\n");
      }
    });

    try {
      const runner = interactivePtyRunners.get(rootSession)!;
      const result = await runner({
        toolCallId: "call-pty-1",
        command: "interactive read test",
        application: "/bin/sh",
        args: ["-c", "printf 'READY_FOR_INPUT\\n'; IFS= read -r line; printf 'ECHO:%s\\n' \"$line\""],
        cwd,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
        sanitizeOutput: (text) => text.replace(/hello-pty/g, "[REDACTED]"),
      });

      expect(result.cancelled).toBe(false);
      expect(result.timedOut).toBe(false);
      expect(result.exitCode).toBe(0);
      expect(result.output).toContain("ECHO:[REDACTED]");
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
    let spawnedPid = 0;
    let terminalId = "";
    const host = new InteractivePtyHost(rootSession, (event) => {
      if (event.type === "terminal_opened" && event.terminalOpened) {
        terminalId = event.terminalOpened.terminalId;
      }
      if (event.type === "terminal_data" && event.terminalData?.chunk.includes("SLEEPING")) {
        expect(host.kill(terminalId)).toBe(true);
      }
    });

    try {
      const runner = interactivePtyRunners.get(rootSession)!;
      const result = await runner({
        toolCallId: "call-pty-kill",
        command: "sleep 30",
        application: "/bin/sh",
        args: ["-c", "echo SLEEPING; exec sleep 30"],
        cwd,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
        onStart: (pid) => { spawnedPid = pid; },
      });

      expect(result.cancelled).toBe(true);
      expect(host.activeCount).toBe(0);
      expect(spawnedPid).toBeGreaterThan(0);
      // 等待极短内核回收窗口后确认进程已彻底消失
      await Bun.sleep(100);
      expect(() => process.kill(spawnedPid, 0)).toThrow();
    } finally {
      host.dispose();
      await rm(cwd, { recursive: true, force: true });
    }
  }, 15_000);
});
