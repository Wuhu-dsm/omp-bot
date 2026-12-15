import { spawn, type ChildProcess } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EventBody, UiRequestBody } from "@omp-bot/protocol";
import { WorkerPipeClient } from "./pipe-client.ts";
import { HostError, type WorkerLaunchConfig } from "./types.ts";

/** 拉起单个受管 Worker 实例所需的上下文参数。 */
export interface SpawnWorkerInput {
  /** 全局启动配置。 */
  config: WorkerLaunchConfig;
  /** 归属 Tab ID。 */
  tabId: string;
  /** 目标工作区绝对路径。 */
  cwd: string;
  /** 运行时纪元号。 */
  runtimeEpoch: number;
  /** 实时事件回调。 */
  onEvent: (event: EventBody) => void;
  /** 双向 UI 请求回调。 */
  onUiRequest: (requestId: string, request: UiRequestBody) => void;
  /** 进程或管道意外退出回调。 */
  onUnexpectedExit: (exitCode: number | null, reason: string) => void;
}

/** 已启动并完成握手的 Worker 进程句柄。 */
export interface RunningWorker {
  /** 子进程句柄。 */
  child: ChildProcess;
  /** 操作系统 PID。 */
  pid: number;
  /** 已完成鉴权握手的协议客户端。 */
  client: WorkerPipeClient;
  /** 管道端点路径（POSIX 关闭时清理）。 */
  pipePath: string;
}

/** 归一化路径作为跨平台锁键（仅 Windows 大小写不敏感）。 */
export function normalizeLockPath(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** 生成跨平台短路径通信端点（规避 macOS 104 字节 sun_path 上限）。 */
export function createPipeEndpoint(): string {
  const shortId = crypto.randomBytes(6).toString("hex");
  if (process.platform === "win32") {
    return `\\\\.\\pipe\\omp-bot-${shortId}`;
  }
  return path.join(os.tmpdir(), `omp-${shortId}.sock`);
}

/** 跨平台探测指定 PID 是否存活（零外部进程开销）。 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** 按平台强制终止 Worker 及其子进程树。 */
export async function forceKillProcessTree(pid: number): Promise<void> {
  if (!isProcessAlive(pid)) {
    return;
  }

  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("exit", () => resolve());
      killer.once("error", () => resolve());
    });
    return;
  }

  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // 进程已退出
    }
  }
}

/** 拉起受管 Worker 进程并完成 Named Pipe / UDS 令牌握手。 */
export async function spawnManagedWorker(
  input: SpawnWorkerInput,
): Promise<RunningWorker> {
  const tmpDir = input.config.tempDir ?? os.tmpdir();
  await fs.mkdir(tmpDir, { recursive: true });

  const pipePath = createPipeEndpoint();
  const token = crypto.randomBytes(24).toString("hex");
  const tokenFile = path.join(
    tmpDir,
    `omp-tok-${crypto.randomBytes(8).toString("hex")}.txt`,
  );
  await fs.writeFile(tokenFile, token, { encoding: "utf-8", mode: 0o600 });

  const args = [
    ...(input.config.workerPrefixArgs ?? []),
    "--pipe",
    pipePath,
    "--token-file",
    tokenFile,
    "--cwd",
    input.cwd,
    "--runtime-epoch",
    String(input.runtimeEpoch),
  ];
  if (input.config.agentDir) {
    args.push("--agent-dir", input.config.agentDir);
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  if (input.config.nativesDir) {
    env.PI_NATIVES_DIR = input.config.nativesDir;
  }

  const child = spawn(input.config.workerExecutable, args, {
    cwd: input.cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    detached: process.platform !== "win32",
  });

  const timeoutMs = input.config.startupTimeoutMs ?? 30_000;
  let stderrTail = "";
  child.stderr?.on("data", (d: Buffer) => {
    stderrTail = (stderrTail + d.toString("utf-8")).slice(-2000);
  });

  try {
    await waitForWorkerReady(child, timeoutMs, () => stderrTail, input);

    let notified = false;
    const notifyUnexpected = (exitCode: number | null, reason: string): void => {
      if (notified) {
        return;
      }
      notified = true;
      input.onUnexpectedExit(exitCode, reason);
    };

    const client = await WorkerPipeClient.connect(
      pipePath,
      token,
      {
        tabId: input.tabId,
        runtimeEpoch: input.runtimeEpoch,
        onEvent: input.onEvent,
        onUiRequest: input.onUiRequest,
        onClose: (reason) => notifyUnexpected(child.exitCode, reason),
      },
      timeoutMs,
    );

    child.once("exit", (code) => {
      notifyUnexpected(code, `Worker 进程退出（code=${code}）`);
    });

    const pid = child.pid ?? client.helloAck?.pid ?? 0;
    return { child, pid, client, pipePath };
  } catch (err) {
    await fs.rm(tokenFile, { force: true }).catch(() => {});
    if (child.pid) {
      await forceKillProcessTree(child.pid);
    }
    throw err;
  }
}

/** 等待 Worker 输出单行 JSON 就绪标记。 */
function waitForWorkerReady(
  child: ChildProcess,
  timeoutMs: number,
  getStderr: () => string,
  input: SpawnWorkerInput,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new HostError(
          "WORKER_START_FAILED",
          `等待 Worker 启动就绪超时（${timeoutMs} ms）\n${getStderr()}`,
          { tabId: input.tabId, runtimeEpoch: input.runtimeEpoch },
        ),
      );
    }, timeoutMs);

    let stdoutBuf = "";
    const onData = (d: Buffer): void => {
      stdoutBuf += d.toString("utf-8");
      if (stdoutBuf.includes('"ready":true')) {
        cleanup();
        resolve();
      }
    };
    const onExit = (code: number | null): void => {
      cleanup();
      reject(
        new HostError(
          "WORKER_START_FAILED",
          `Worker 在就绪前退出（code=${code}）\n${getStderr()}`,
          { tabId: input.tabId, runtimeEpoch: input.runtimeEpoch },
        ),
      );
    };
    const onError = (err: Error): void => {
      cleanup();
      reject(
        new HostError(
          "WORKER_START_FAILED",
          `拉起 Worker 进程失败：${err.message}`,
          { tabId: input.tabId, runtimeEpoch: input.runtimeEpoch },
        ),
      );
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.off("exit", onExit);
      child.off("error", onError);
    };

    child.stdout?.on("data", onData);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

/** 优雅关闭 Worker（超时 3 秒后按平台强杀整棵进程树）。 */
export async function stopManagedWorker(worker: RunningWorker): Promise<void> {
  const exitPromise = new Promise<void>((resolve) => {
    if (worker.child.exitCode !== null || !isProcessAlive(worker.pid)) {
      resolve();
      return;
    }
    worker.child.once("exit", () => resolve());
  });

  try {
    await worker.client.call("runtime.shutdown", undefined, 3_000);
  } catch {
    // 优雅停机失败时交由后续强杀兜底
  } finally {
    worker.client.close();
  }

  const exitedCleanly = await Promise.race([
    exitPromise.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3_000)),
  ]);

  if (!exitedCleanly && worker.pid > 0) {
    await forceKillProcessTree(worker.pid);
  }

  if (process.platform !== "win32") {
    await fs.rm(worker.pipePath, { force: true }).catch(() => {});
  }
}
