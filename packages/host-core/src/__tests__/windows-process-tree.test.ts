import { expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { forceKillProcessTree, isProcessAlive } from "../process-tree.ts";

/** 读取隔离子进程的单行就绪数据，不等待其退出。 */
async function readLine(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (!text.includes("\n")) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("进程在报告 PID 前退出");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text.slice(0, text.indexOf("\n"))) as number[];
  } finally {
    reader.releaseLock();
  }
}

it.skipIf(process.platform !== "win32")("强杀仅终止自有派生，不触碰 daemon 分支及其服务", async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-tree-"));
  const hold = "setInterval(() => {}, 1000)";
  const daemon = `const service = Bun.spawn([process.execPath, "-e", ${JSON.stringify(hold)}]);
    console.log(service.pid); ${hold};`;
  // 模拟 Win32 breakaway：两支均能越过父进程 Job Object 退出，只有 daemon 分支受保护。
  const worker = `import { spawn } from "node:child_process";
    import { once } from "node:events";
    const ordinary = spawn(process.execPath, ["-e", ${JSON.stringify(hold)}], {detached:true, stdio:"ignore"});
    const daemon = spawn(process.execPath, ["-e", ${JSON.stringify(daemon)}, "--", "__omp_worker_daemon"],
      {detached:true, stdio:["ignore","pipe","ignore"]});
    const [line] = await once(daemon.stdout, "data");
    console.log(JSON.stringify([ordinary.pid, daemon.pid, Number(line.toString())])); ${hold};`;
  const root = Bun.spawn([process.execPath, "-e", worker], { cwd, stdout: "pipe" });
  let service = 0;
  let sharedDaemon = 0;
  try {
    const [ordinary, daemonPid, servicePid] = await readLine(root.stdout);
    sharedDaemon = daemonPid!;
    service = servicePid!;
    expect(isProcessAlive(ordinary!)).toBe(true);
    expect(isProcessAlive(sharedDaemon)).toBe(true);
    expect(isProcessAlive(service)).toBe(true);
    await forceKillProcessTree(root.pid);
    await root.exited;
    expect(isProcessAlive(ordinary!)).toBe(false);
    expect(isProcessAlive(sharedDaemon)).toBe(true);
    expect(isProcessAlive(service)).toBe(true);
  } finally {
    if (sharedDaemon && isProcessAlive(sharedDaemon)) await forceKillProcessTree(sharedDaemon);
    if (service && isProcessAlive(service)) process.kill(service);
    if (isProcessAlive(root.pid)) await forceKillProcessTree(root.pid);
    await root.exited;
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});
