import { spawn, type ChildProcess } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { HelloAckBody } from "@omp-bot/protocol";
import { M0PipeClient } from "./m0-client.ts";

/** 拉起已编译 Worker 的参数配置。 */
export interface LaunchWorkerOptions {
  /** 可执行文件路径。 */
  exePath: string;
  /** 工作目录。 */
  cwd: string;
  /** 独立 agentDir 目录。 */
  agentDir: string;
  /** 独立原生插件缓存目录。 */
  nativesDir: string;
  /** 临时令牌存放目录。 */
  tmpDir: string;
  /** 运行时纪元编号。 */
  epoch: number;
}

/** 已启动并完成握手的 Worker 实例句柄。 */
export interface LaunchedWorkerHandle {
  /** 底层子进程对象。 */
  child: ChildProcess;
  /** 协议客户端连接。 */
  client: M0PipeClient;
  /** 握手确认体。 */
  ack: HelloAckBody;
  /** 从 spawn 到 stdout ready 耗时（毫秒）。 */
  readyMs: number;
  /** 从 spawn 到 hello_ack 完成耗时（毫秒）。 */
  helloAckMs: number;
}

/** 查询指定 Windows 进程当前 Working Set 内存（MiB）。 */
export async function queryWorkingSetMiB(pid: number): Promise<number | null> {
  const proc = Bun.spawn(
    [
      "powershell",
      "-NoProfile",
      "-Command",
      `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).WorkingSet64`,
    ],
    { stdout: "pipe", stderr: "ignore" },
  );
  const text = (await new Response(proc.stdout).text()).trim();
  const bytes = Number.parseInt(text, 10);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  return Number((bytes / 1024 / 1024).toFixed(2));
}

/** 校验指定 PID 是否仍在系统中存活。 */
export async function isPidAlive(pid: number): Promise<boolean> {
  const proc = Bun.spawn(
    [
      "powershell",
      "-NoProfile",
      "-Command",
      `if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { "ALIVE" } else { "GONE" }`,
    ],
    { stdout: "pipe", stderr: "ignore" },
  );
  const text = (await new Response(proc.stdout).text()).trim();
  return text === "ALIVE";
}

/** 读取目录文件清单快照（用于校验零污染）。 */
export async function snapshotDirEntries(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath);
    return entries.sort();
  } catch {
    return [];
  }
}

/** 拉起已编译的 omp-bot-worker.exe 并完成 Named Pipe 鉴权握手。 */
export async function launchCompiledWorker(
  options: LaunchWorkerOptions,
): Promise<LaunchedWorkerHandle> {
  const id = crypto.randomUUID();
  const pipePath = `\\\\.\\pipe\\omp-bot-m0-${id}`;
  const token = crypto.randomBytes(24).toString("hex");
  const tokenFile = path.join(options.tmpDir, `tok-${id}.txt`);
  await fs.writeFile(tokenFile, token, "utf-8");

  const t0 = performance.now();
  const child = spawn(
    options.exePath,
    [
      "--pipe",
      pipePath,
      "--token-file",
      tokenFile,
      "--cwd",
      options.cwd,
      "--agent-dir",
      options.agentDir,
      "--runtime-epoch",
      String(options.epoch),
    ],
    {
      cwd: options.tmpDir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        PI_NATIVES_DIR: options.nativesDir,
      },
    },
  );

  let stderrBuf = "";
  child.stderr?.on("data", (d: Buffer) => {
    stderrBuf += d.toString("utf-8");
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`等待 Worker ready 超时\nstderr:\n${stderrBuf}`)),
      30_000,
    );
    let stdoutBuf = "";
    child.stdout?.on("data", (d: Buffer) => {
      stdoutBuf += d.toString("utf-8");
      if (stdoutBuf.includes('"ready":true')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Worker 提前退出 (code=${code})\nstderr:\n${stderrBuf}`));
    });
  });

  const readyMs = Math.round(performance.now() - t0);
  const client = await M0PipeClient.connect(pipePath, token, 15_000);
  const helloAckMs = Math.round(performance.now() - t0);
  if (!client.helloAck) {
    throw new Error("未收到 hello_ack");
  }
  return { child, client, ack: client.helloAck, readyMs, helloAckMs };
}

/** 优雅关闭 Worker 并等待子进程退出。 */
export async function shutdownWorker(
  client: M0PipeClient,
  child: ChildProcess,
): Promise<number | null> {
  const exitPromise = new Promise<number | null>((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
      return;
    }
    child.once("exit", (code) => resolve(code));
  });
  await client.call("runtime.shutdown", undefined, 10_000);
  client.close();
  return exitPromise;
}
