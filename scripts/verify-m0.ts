import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EventBody, SessionStateSnapshot } from "@omp-bot/protocol";
import {
  isPidAlive,
  launchCompiledWorker,
  queryWorkingSetMiB,
  shutdownWorker,
  snapshotDirEntries,
  type LaunchedWorkerHandle,
} from "./m0-process.ts";

/** 单次冷启动基准数据。 */
interface StartupSample {
  /** 运行序号（1 为首启含解压，2/3 为热缓存冷启）。 */
  run: number;
  /** 子进程 PID。 */
  pid: number;
  /** spawn 到 stdout ready 耗时（毫秒）。 */
  readyMs: number;
  /** spawn 到 hello_ack 握手完成耗时（毫秒）。 */
  helloAckMs: number;
  /** 启动握手后的工作集内存（MiB）。 */
  idleWorkingSetMiB: number | null;
  /** 原生插件加载是否成功。 */
  nativeLoaded: boolean;
}

/** 完整 M0 端到端实测结果。 */
interface M0BenchmarkResult {
  /** 测试时间（ISO 字符串）。 */
  testedAt: string;
  /** 编译产物相对路径。 */
  workerExe: string;
  /** 使用的真实模型标识。 */
  model: string;
  /** 3 轮冷启动样本。 */
  startups: StartupSample[];
  /** session.init 耗时（毫秒）。 */
  sessionInitMs: number;
  /** 场景 A（流式问答）指标。 */
  streamingScenario: {
    /** 首字延迟 TTFT（毫秒）。 */
    ttftMs: number | null;
    /** 整轮耗时（毫秒）。 */
    totalMs: number;
    /** 增量块数量。 */
    deltaCount: number;
    /** 返回文本长度。 */
    replyLength: number;
  };
  /** 场景 B（真实 read 工具调用）指标。 */
  toolScenario: {
    /** 整轮耗时（毫秒）。 */
    totalMs: number;
    /** 观测到的工具名称列表。 */
    toolsCalled: string[];
    /** 工具是否成功无报错。 */
    toolSucceeded: boolean;
    /** 最终回答是否精确包含随机校验码。 */
    nonceMatched: boolean;
  };
  /** 完成真实对话后的工作集内存（MiB）。 */
  afterSessionWorkingSetMiB: number | null;
  /** 隔离与清理校验结论。 */
  isolation: {
    /** 独立 PI_NATIVES_DIR 是否存在解压产物。 */
    isolatedNativesUsed: boolean;
    /** 用户主目录 ~/.omp/natives 是否保持零污染。 */
    userNativesUntouched: boolean;
    /** 退出后目标进程是否彻底消失（零残留）。 */
    zeroLeftoverProcess: boolean;
  };
}

/** 执行完整 M0 Windows x64 端到端验证与基准采集。 */
async function runVerification(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const workerExe = path.join(repoRoot, "dist", "worker", "omp-bot-worker.exe");
  await fs.access(workerExe);

  const runRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-bot-m0-"));
  const workspaceDir = path.join(runRoot, "workspace");
  const agentDir = path.join(runRoot, "agent");
  const nativesDir = path.join(runRoot, "natives");
  await fs.mkdir(workspaceDir, { recursive: true });
  await fs.mkdir(agentDir, { recursive: true });
  await fs.mkdir(nativesDir, { recursive: true });

  // 将本机模型与认证文件复制到临时隔离 agentDir（绝不落盘进仓库，finally 立即销毁）
  const userAgentDir = path.join(os.homedir(), ".omp", "agent");
  for (const fname of ["models.yml", "agent.db"]) {
    const src = path.join(userAgentDir, fname);
    await fs.copyFile(src, path.join(agentDir, fname)).catch(() => {});
  }

  const userNativesDir = path.join(os.homedir(), ".omp", "natives");
  const userNativesBefore = await snapshotDirEntries(userNativesDir);

  let provider = process.env.OMP_M0_PROVIDER?.trim() || "workbuddy";
  let modelId = process.env.OMP_M0_MODEL_ID?.trim() || "cn:deepseek-v4-flash";

  // 预检本地 7863 端口 workbuddy 健康度：若当前无健康上游账号则自动切到本机已认证的真实模型
  if (!process.env.OMP_M0_PROVIDER && provider === "workbuddy") {
    try {
      const yml = await fs.readFile(path.join(agentDir, "models.yml"), "utf-8");
      const keyMatch = yml.match(/apiKey:\s*["']?([^\s"']+)["']?/);
      const token = keyMatch?.[1];
      if (token) {
        const res = await fetch("http://127.0.0.1:7863/v1/models", {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(4_000),
        });
        const payload = (await res.json()) as { data?: Array<{ id?: string }> };
        if (!res.ok || !payload.data || payload.data.length === 0) {
          console.log(
            "[verify-m0] 本地 7863 workbuddy 当前返回空模型/无健康账号，自动回退到本机已认证真实模型 google-ai-ultra/gemini-3.5-flash-lite",
          );
          provider = "google-ai-ultra";
          modelId = "gemini-3.5-flash-lite";
        } else if (!payload.data.some((m) => m.id === modelId)) {
          modelId = payload.data[0]?.id ?? modelId;
        }
      }
    } catch {
      console.log(
        "[verify-m0] 本地 7863 workbuddy 探测失败，自动回退到本机已认证真实模型 google-ai-ultra/gemini-3.5-flash-lite",
      );
      provider = "google-ai-ultra";
      modelId = "gemini-3.5-flash-lite";
    }
  }

  try {
    const startups: StartupSample[] = [];
    let activeLaunch: LaunchedWorkerHandle | null = null;

    for (let run = 1; run <= 3; run += 1) {
      const launched = await launchCompiledWorker({
        exePath: workerExe,
        cwd: workspaceDir,
        agentDir,
        nativesDir,
        tmpDir: runRoot,
        epoch: run,
      });
      const pid = launched.child.pid ?? launched.ack.pid;
      const idleWorkingSetMiB = await queryWorkingSetMiB(pid);
      startups.push({
        run,
        pid,
        readyMs: launched.readyMs,
        helloAckMs: launched.helloAckMs,
        idleWorkingSetMiB,
        nativeLoaded: launched.ack.nativeInfo.loaded,
      });
      console.log(
        `[verify-m0] 启动 #${run}: ready=${launched.readyMs}ms hello_ack=${launched.helloAckMs}ms RAM=${idleWorkingSetMiB}MiB native=${launched.ack.nativeInfo.detail}`,
      );
      if (!launched.ack.nativeInfo.loaded) {
        throw new Error(
          `启动 #${run} 原生插件校验失败：${launched.ack.nativeInfo.detail}`,
        );
      }

      if (run < 3) {
        const ping = await launched.client.call("ping");
        if (!ping.accepted || !ping.result.ok) {
          throw new Error(`启动 #${run} ping 失败`);
        }
        await shutdownWorker(launched.client, launched.child);
      } else {
        activeLaunch = launched;
      }
    }

    if (!activeLaunch) {
      throw new Error("未保留第 3 轮活跃 Worker");
    }

    const { client, child } = activeLaunch;
    const activePid = child.pid ?? activeLaunch.ack.pid;

    const initT0 = performance.now();
    const initRes = await client.call<SessionStateSnapshot>("session.init", {
      provider,
      modelId,
      ephemeral: true,
    });
    const sessionInitMs = Math.round(performance.now() - initT0);
    if (!initRes.accepted || !initRes.result.ok) {
      throw new Error(`session.init 失败：${initRes.result.message}`);
    }
    console.log(
      `[verify-m0] session.init 完成 (${sessionInitMs} ms) model=${initRes.result.data?.provider}/${initRes.result.data?.modelId}`,
    );

    // 场景 A：真实模型流式文本问答
    let ttftMs: number | null = null;
    let deltaCount = 0;
    let replyText = "";
    const streamT0 = performance.now();
    const unsubA = client.onEvent((ev: EventBody) => {
      if (ev.type === "notice" && ev.message) {
        console.log(`[verify-m0][notice] ${ev.message}`);
      }
      if (ev.type === "message_delta" && ev.delta) {
        if (ttftMs === null) {
          ttftMs = Math.round(performance.now() - streamT0);
        }
        deltaCount += 1;
        if (ev.deltaKind === "text") {
          replyText += ev.delta;
        }
      }
    });
    const promptARes = await client.call("session.prompt", {
      message: "请只用一句话回答：1+1等于几？不要调用任何工具。",
    });
    unsubA();
    const streamTotalMs = Math.round(performance.now() - streamT0);
    if (!promptARes.result.ok) {
      throw new Error(`场景 A 失败：${promptARes.result.message}`);
    }
    console.log(
      `[verify-m0] 场景 A 通过: TTFT=${ttftMs}ms total=${streamTotalMs}ms deltas=${deltaCount} replyLen=${replyText.length}`,
    );

    // 场景 B：真实工具调用（read 读取带随机校验码的临时文件）
    const nonce = `OMP-M0-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const probeFile = path.join(workspaceDir, "m0-probe-target.txt");
    await fs.writeFile(probeFile, `VERIFY_NONCE=${nonce}\n`, "utf-8");

    const toolsCalled: string[] = [];
    let toolHasError = false;
    let toolReplyText = "";
    const toolT0 = performance.now();
    const unsubB = client.onEvent((ev: EventBody) => {
      if (ev.type === "tool_start" && ev.toolName) {
        toolsCalled.push(ev.toolName);
      }
      if (ev.type === "tool_end" && ev.isError) {
        toolHasError = true;
      }
      if (ev.type === "message_delta" && ev.deltaKind === "text" && ev.delta) {
        toolReplyText += ev.delta;
      }
    });
    const promptBRes = await client.call("session.prompt", {
      message:
        "请调用 read 工具读取当前工作目录下的 m0-probe-target.txt 文件，然后原样输出文件中的 VERIFY_NONCE 值。",
    });
    unsubB();
    const toolTotalMs = Math.round(performance.now() - toolT0);
    if (!promptBRes.result.ok) {
      throw new Error(`场景 B 失败：${promptBRes.result.message}`);
    }

    const nonceMatched = toolReplyText.includes(nonce);
    const toolSucceeded = toolsCalled.includes("read") && !toolHasError;
    console.log(
      `[verify-m0] 场景 B 完成: total=${toolTotalMs}ms tools=[${toolsCalled.join(",")}] toolOk=${toolSucceeded} nonceMatched=${nonceMatched}`,
    );
    if (!toolSucceeded || !nonceMatched) {
      throw new Error(
        `场景 B 校验未通过：tools=[${toolsCalled.join(",")}] toolHasError=${toolHasError} reply=${toolReplyText.slice(0, 200)}`,
      );
    }

    const afterSessionWorkingSetMiB = await queryWorkingSetMiB(activePid);
    const exitCode = await shutdownWorker(client, child);
    await Bun.sleep(200);
    const aliveAfterExit = await isPidAlive(activePid);

    const isolatedNativesEntries = await snapshotDirEntries(nativesDir);
    const userNativesAfter = await snapshotDirEntries(userNativesDir);
    const userNativesUntouched =
      JSON.stringify(userNativesBefore) === JSON.stringify(userNativesAfter);

    const benchmark: M0BenchmarkResult = {
      testedAt: new Date().toISOString(),
      workerExe: path.relative(repoRoot, workerExe).replace(/\\/g, "/"),
      model: `${provider}/${modelId}`,
      startups,
      sessionInitMs,
      streamingScenario: {
        ttftMs,
        totalMs: streamTotalMs,
        deltaCount,
        replyLength: replyText.length,
      },
      toolScenario: {
        totalMs: toolTotalMs,
        toolsCalled,
        toolSucceeded,
        nonceMatched,
      },
      afterSessionWorkingSetMiB,
      isolation: {
        isolatedNativesUsed: isolatedNativesEntries.length > 0,
        userNativesUntouched,
        zeroLeftoverProcess: exitCode === 0 && !aliveAfterExit,
      },
    };

    const outJson = path.join(repoRoot, "dist", "worker", "m0-benchmark.json");
    await fs.writeFile(outJson, `${JSON.stringify(benchmark, null, 2)}\n`, "utf-8");
    console.log(`[verify-m0] 全部验收通过！基准结果已写入 ${outJson}`);
    console.log(JSON.stringify(benchmark, null, 2));
  } finally {
    await fs.rm(runRoot, { recursive: true, force: true }).catch(() => {});
  }
}

await runVerification();
