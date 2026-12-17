import * as path from "node:path";
import { CLONE_BRANCH_CAPABILITY, M1_WORKER_CAPABILITIES, M2_S2_REQUIRED_CAPABILITIES, PROMPT_EDIT_CAPABILITY, TERMINAL_PTY_CAPABILITY, WORKFLOW_MODES_CAPABILITY, WORKFLOW_PLAN_CAPABILITY } from "@omp-bot/protocol";
import {
  OmpSdkAdapter,
  getOmpVersion,
  probeNativeRuntime,
} from "./adapter/sdk-adapter.ts";
import { maybeDispatchInternalWorker } from "./adapter/worker-host.ts";
import { offlineModelCatalog } from "./adapter/model-options.ts";
import { desktopAgentDir, ProviderService } from "./adapter/provider-service.ts";
import { readProviderUsage } from "./adapter/provider-usage.ts";
import { runAgentSettingsCli } from "./adapter/agent-settings-cli.ts";
import { runInputClipboardCli } from "./adapter/input-clipboard-cli.ts";
import { runLocalPtyCli } from "./adapter/local-pty-cli.ts";
import { runUsageStatsCli } from "./adapter/usage-stats-cli.ts";
import { runWorktreeCli } from "./adapter/worktree-cli.ts";
import { WorkerDispatcher } from "./bridge/dispatcher.ts";
import { WorkerPipeServer } from "./bridge/pipe-server.ts";
import { consumeOneTimeToken } from "./bridge/token-auth.ts";

/** 解析后的 Worker 启动参数结构。 */
interface WorkerCliArgs {
  /** 通信管道端点路径。 */
  pipePath: string;
  /** 一次性认证令牌文件路径。 */
  tokenFile: string;
  /** 会话目标工作目录。 */
  cwd: string;
  /** 运行时纪元编号。 */
  runtimeEpoch: number;
  /** 可选独立 Agent 配置目录。 */
  agentDir?: string;
  /** 由成对升级的宿主显式启用，旧客户端仍走原能力集。 */
  requireS15: boolean;
  /** 只有成对启用时才向模型暴露委派。 */
  requireS2: boolean;
}

/** 解析 CLI 启动参数，缺失必填参数时直接抛出中文错误。 */
function parseCliArgs(argv: string[]): WorkerCliArgs {
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg && arg.startsWith("--")) {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`启动参数 ${arg} 缺少对应取值`);
      }
      map.set(arg, value);
      i += 1;
    }
  }

  const pipePath = map.get("--pipe");
  const tokenFile = map.get("--token-file");
  if (!pipePath || !tokenFile) {
    throw new Error("缺少必填启动参数：--pipe 与 --token-file");
  }

  const cwd = path.resolve(map.get("--cwd") ?? process.cwd());
  const rawEpoch = map.get("--runtime-epoch") ?? "1";
  const runtimeEpoch = Number.parseInt(rawEpoch, 10);
  if (!Number.isInteger(runtimeEpoch) || runtimeEpoch < 1) {
    throw new Error(`非法 --runtime-epoch 参数：${rawEpoch}`);
  }

  const agentDirRaw = map.get("--agent-dir");
  const agentDir = agentDirRaw ? path.resolve(agentDirRaw) : undefined;
  const requireS2 = map.get("--require-s2") === "true";
  return { pipePath, tokenFile, cwd, runtimeEpoch, agentDir, requireS2, requireS15: requireS2 || map.get("--require-s15") === "true" };
}

/** Worker 进程主入口。 */
async function main(): Promise<void> {
  // 同一二进制的单次元数据查询，不启动会话服务；标准输出只含脱敏摘要。
  if (process.argv[2] === "--agent-directory" && process.argv.length === 3) {
    process.stdout.write(JSON.stringify(desktopAgentDir()), () => process.exit(0));
    return;
  }
  if (process.argv[2] === "--input-clipboard" && process.argv.length === 4) {
    await runInputClipboardCli();
    return;
  }
  if (process.argv[2] === "--local-pty" && process.argv.length === 3) {
    await runLocalPtyCli();
    return;
  }
  if (process.argv[2] === "--worktree" && process.argv.length === 4) {
    await runWorktreeCli(path.resolve(process.argv[3]!));
    return;
  }
  if (process.argv[2] === "--agent-settings" && process.argv.length === 4) {
    await runAgentSettingsCli(path.resolve(process.argv[3]!));
    return;
  }
  if (process.argv[2] === "--usage-stats" && process.argv.length === 4) {
    await runUsageStatsCli(path.resolve(process.argv[3]!));
    return;
  }
  if (process.argv[2] === "--model-catalog" && process.argv.length === 4) {
    const catalog = await offlineModelCatalog(path.resolve(process.argv[3]!));
    process.stdout.write(JSON.stringify(catalog), () => process.exit(0));
    return;
  }
  const providersOnly = process.argv[2] === "--providers";
  const usageOnly = process.argv[2] === "--provider-usage";
  const settingsOnly = providersOnly || usageOnly;
  const args = parseCliArgs(process.argv.slice(settingsOnly ? 3 : 2));
  process.chdir(args.cwd);
  const expectedToken = await consumeOneTimeToken(args.tokenFile);
  const nativeInfo = probeNativeRuntime();
  if (settingsOnly) {
    const agentDir = args.agentDir ?? desktopAgentDir();
    const service = providersOnly ? new ProviderService(agentDir, args.cwd) : undefined;
    const shutdown = () => {
      service?.cancel();
      process.exit(0);
    };
    const server = new WorkerPipeServer({
      ...args, nativeInfo, expectedToken, ompVersion: getOmpVersion(),
      capabilities: [usageOnly ? "providers.usage" : "providers"],
      onDisconnect: shutdown, onHandshakeTimeout: shutdown,
      onUiResponse: shutdown,
      onRequest: (requestId, { command, params }) => {
        server.sendFrame("accepted", { command }, { requestId });
        const request = service ? service.request(command, params)
          : command === "providers.usage" ? readProviderUsage(agentDir, args.cwd, params)
          : Promise.reject(new Error("此管道只允许查询剩余用量"));
        void request.then(data => {
          server.sendFrame("result", { command, ok: true, data }, { requestId });
        }).catch((error: unknown) => {
          const code = typeof (error as NodeJS.ErrnoException)?.code === "string"
            ? ` (${(error as NodeJS.ErrnoException).code})` : "";
          const name = error instanceof Error ? error.name : "Error";
          process.stderr.write(`[worker-providers] ${command} 失败：${name}${code}\n`);
          server.sendFrame("result", { command, ok: false, message: usageOnly
            ? "无法读取剩余用量，请检查配置和认证服务" : "供应商操作失败，请检查配置和认证服务" }, { requestId });
        });
      },
    });
    await server.start();
    process.stdout.write('{"ready":true}\n');
    return;
  }

  let pipeServer: WorkerPipeServer | null = null;
  let dispatcher: WorkerDispatcher | null = null;
  let shuttingDown = false;

  const adapter = new OmpSdkAdapter({
    cwd: args.cwd,
    agentDir: args.agentDir,
    requireS15: args.requireS15,
    requireS2: args.requireS2,
    onEvent: (event) => {
      dispatcher?.emitEvent(event);
    },
    onUiRequest: (request, signal) => {
      if (!dispatcher || shuttingDown) {
        return Promise.resolve({ cancelled: true });
      }
      return dispatcher.requestUi(request, signal);
    },
  });

  const shutdown = async (): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    const abort = adapter.abort();
    dispatcher?.cancelAllPendingUi();
    await abort.catch(() => {});
    await adapter.dispose().catch(() => {});
    await pipeServer?.close().catch(() => {});
    process.exit(0);
  };

  pipeServer = new WorkerPipeServer({
    pipePath: args.pipePath,
    expectedToken,
    runtimeEpoch: args.runtimeEpoch,
    ompVersion: getOmpVersion(),
    cwd: args.cwd,
    nativeInfo,
    capabilities: args.requireS2
      ? [...M2_S2_REQUIRED_CAPABILITIES, PROMPT_EDIT_CAPABILITY, CLONE_BRANCH_CAPABILITY, WORKFLOW_PLAN_CAPABILITY, TERMINAL_PTY_CAPABILITY, WORKFLOW_MODES_CAPABILITY]
      : args.requireS15 ? undefined : M1_WORKER_CAPABILITIES,
    onRequest: (requestId, body) => {
      dispatcher?.handleRequest(requestId, body);
    },
    onUiResponse: (requestId, body) => {
      dispatcher?.handleUiResponse(requestId, body);
    },
    onDisconnect: () => {
      void shutdown();
    },
    onHandshakeTimeout: () => {
      void shutdown();
    },
  });

  dispatcher = new WorkerDispatcher({
    runtimeEpoch: args.runtimeEpoch,
    controller: adapter,
    sendFrame: (kind, body, extra) => {
      pipeServer?.sendFrame(kind, body, extra);
    },
    onShutdown: shutdown,
  });

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });

  await pipeServer.start();
  // 通过单行 JSON 告知宿主管道已就绪监听（不含敏感信息）
  process.stdout.write(
    `${JSON.stringify({ ready: true, pid: process.pid, pipe: args.pipePath })}\n`,
  );
}

const internalWorkerRun = maybeDispatchInternalWorker();
if (internalWorkerRun) {
  internalWorkerRun.catch((err) => {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`[omp-bot-worker] 内部 Worker 失败：${message}\n`);
    process.exit(1);
  });
} else {
  main().catch((err) => {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`[omp-bot-worker] 启动失败：${message}\n`);
    process.exit(1);
  });
}
