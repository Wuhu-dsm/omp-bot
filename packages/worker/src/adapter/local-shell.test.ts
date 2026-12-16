import { expect, test } from "bun:test";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { BashResult } from "@oh-my-pi/pi-coding-agent/exec/bash-executor";
import type { EventBody, SessionPromptParams } from "@omp-bot/protocol";
import { DESKTOP_LOCAL_SHELL, type LocalShellFact } from "../../../protocol/src/local-shell.ts";
import { LocalShell } from "./local-shell.ts";

function driver(cwd = "D:/本地项目") {
  const execution = Promise.withResolvers<BashResult>();
  const completed = Promise.withResolvers<Parameters<AgentSession["executeBash"]>>();
  const flushed = Promise.withResolvers<void>();
  const rows: LocalShellFact[] = [];
  const events: EventBody[] = [];
  const shell = new LocalShell();
  let aborts = 0;
  const session = {
    isStreaming: false,
    sessionManager: {
      getCwd: () => cwd,
      appendCustomEntry(type: string, data: LocalShellFact) {
        if (type === DESKTOP_LOCAL_SHELL) rows.push(data);
      },
      ensureOnDisk: () => flushed.promise,
      flush: () => flushed.promise,
    },
    executeBash(...params: Parameters<AgentSession["executeBash"]>) {
      completed.resolve(params);
      return execution.promise;
    },
    abortBash() { aborts++; },
  } as unknown as AgentSession;
  return {
    execution, completed, flushed, events, rows, shell, session,
    run(params: SessionPromptParams) { return shell.run(session, params, event => events.push(event)); },
    aborts: () => aborts,
  };
}

function result(output: string, exitCode?: number, cancelled = false): BashResult {
  const lines = output.split("\n").length;
  const bytes = Buffer.byteLength(output);
  return { output, exitCode, cancelled, truncated: false, totalLines: lines, outputLines: lines,
    totalBytes: bytes, outputBytes: bytes };
}

test("仅允许明确匹配的手动发送；附件、排队、插话和改发绝不执行", async () => {
  const f = driver();
  const base = { message: "!printf OK", localBash: "context" } as const;
  for (const params of [
    { message: base.message },
    { ...base, message: "!!printf OK" },
    { ...base, message: "!!!printf OK", localBash: "private" },
    { ...base, message: "!   " },
    { ...base, attachments: [{}] },
    { ...base, streamingBehavior: "steer" },
    { ...base, streamingBehavior: "followUp" },
    { ...base, editTarget: "entry-1" },
  ]) await expect(f.run(params as SessionPromptParams)).rejects.toThrow();
  expect(f.events).toEqual([]);
  expect(f.shell.active).toBe(false);
});

test("原生非零退出持久化成独立本地事实；输出脱敏，终态在落盘后发布", async () => {
  const f = driver();
  const promise = f.run({ localBash: "private", message: "!!printf 'password=opaque-input'; exit 7 " });
  const [command, chunk, options] = await f.completed.promise;
  expect(command).toBe("printf 'password=opaque-input'; exit 7 ");
  expect(options?.excludeFromContext).toBe(true);
  const initial = f.events.at(-1)?.localShell;
  expect(initial).toMatchObject({ cwd: "D:/本地项目", mode: "private", status: "running" });
  expect(initial?.command).not.toContain("opaque-input");

  chunk?.("开始\npassword='一段分");
  expect(f.events.at(-1)?.localShell?.output).toBe("开始\n");
  chunk?.("块口令'\n");
  expect(f.events.at(-1)?.localShell?.output).toContain("[REDACTED]");
  expect(JSON.stringify(f.events)).not.toMatch(/一段分|块口令/);

  f.execution.resolve(result("开始\npassword='一段分块口令'\n", 7));
  // 让结算到达持久化屏障，不能先发布成功或失败终态。
  await Promise.resolve();
  expect(f.events.at(-1)?.localShell?.status).toBe("running");
  f.flushed.resolve();
  await expect(promise).resolves.toBe(true);
  const end = f.events.at(-1)?.localShell;
  expect(end).toMatchObject({ id: initial?.id, status: "failed", exitCode: 7 });
  expect(f.rows).toEqual([end!]);
  expect(JSON.stringify(f.rows)).not.toMatch(/opaque-input|一段分块口令/);
});

test("停止只取消原生 Bash 并等待终态；并发发送不能占同一会话", async () => {
  const f = driver();
  const params = { localBash: "context", message: "!printf OK" } as const;
  const run = f.run(params);
  const [, , options] = await f.completed.promise;
  expect(options?.excludeFromContext).toBe(false);
  await expect(f.run(params)).rejects.toThrow("正在运行");
  const first = f.shell.stop(), again = f.shell.stop();
  expect(f.aborts()).toBe(1);
  f.execution.resolve(result("部分输出", undefined, true));
  f.flushed.resolve();
  await expect(run).resolves.toBe(false);
  await expect(first).resolves.toBe(true);
  await expect(again).resolves.toBe(true);
  expect(f.rows[0]).toMatchObject({ status: "stopped", output: "部分输出" });
  expect(f.rows[0]).not.toHaveProperty("exitCode");
  await expect(f.shell.stop()).resolves.toBe(false);
});
