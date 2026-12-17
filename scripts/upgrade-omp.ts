/**
 * OMP 锁步版本升级自动化入口：
 * 1) 锁步提版与补丁迁移  2) 补丁规模与合规审计  3) SdkAdapter 契约与类型门禁
 * 4) 能力与 Schema 差异报告（可选 --refresh-allowlist）  5) 单文件编译与实机冒烟（--verify）
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PATCH_LINE_LIMIT,
  applyUpgradePlan,
  assertAllowlistRefreshSafe,
  assertExactSemver,
  auditPatchContent,
  buildUpgradePlan,
  type PatchAuditResult,
  type UpgradeDiffItem,
  type UpgradeReport,
  type UpgradeStageRecord,
} from "./upgrade-omp-lib.ts";

/** 解析后的命令行参数。 */
interface CliOptions {
  /** 目标精确版本号。 */
  targetVersion: string;
  /** 仅预览计划，不修改文件或安装依赖。 */
  dryRun: boolean;
  /** 跳过远端 npm 注册表核对。 */
  skipRegistry: boolean;
  /** 跳过 bun install。 */
  skipInstall: boolean;
  /** 人工复核后显式刷新 allowlist。 */
  refreshAllowlist: boolean;
  /** 追加执行 verify:s15:upgrade、build:worker 与编译态冒烟。 */
  verify: boolean;
  /** 可选：升级时替换为预先瘦身或变基好的补丁文件。 */
  patchFile?: string;
  /** 演练报告输出目录（相对或绝对路径）。 */
  outDir?: string;
}

/** verify-s15-upgrade-static.mjs 导出的静态核对接口。 */
interface VerifyStaticModule {
  /** 采集已安装 SDK 与补丁的静态事实。 */
  observeStatic(approved: Record<string, unknown>): Promise<{
    /** 已安装版本。 */ installedVersion: string;
    /** 补丁统计与摘要。 */ patch: { /** 增删合计。 */ changed: number; /** 路径。 */ path: string };
    /** 选择器快照。 */ selectors: {
      /** 原生选择器指纹表。 */ native: Record<string, string>;
      /** 桌面选择器路由表。 */ desktop: Record<string, { /** 派发或排除状态。 */ status: string }>;
    };
  }>;
  /** 逐路径比对两份快照。 */
  differences(expected: unknown, actual: unknown, prefix?: string): UpgradeDiffItem[];
}

/** verify-s15-upgrade.mjs 导出的运行时探针与静态评估接口。 */
interface VerifyGateModule {
  /** 在隔离临时目录运行 SDK 探针。 */
  runIsolatedRuntime(): Promise<Record<string, unknown>>;
  /** 按当前平台合并已审核的运行时差异。 */
  expectedRuntime(expected: Record<string, unknown>, platform?: string): Record<string, unknown>;
  /** 含选择器处置核对的静态差异评估。 */
  assessStatic(expected: Record<string, unknown>, actual: Record<string, unknown>): UpgradeDiffItem[];
}

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function parseArgs(argv: string[]): CliOptions {
  let targetVersion = "";
  let dryRun = false;
  let skipRegistry = false;
  let skipInstall = false;
  let refreshAllowlist = false;
  let verify = false;
  let patchFile: string | undefined;
  let outDir: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--skip-registry") skipRegistry = true;
    else if (arg === "--skip-install") skipInstall = true;
    else if (arg === "--refresh-allowlist") refreshAllowlist = true;
    else if (arg === "--verify") verify = true;
    else if (arg === "--patch") {
      patchFile = argv[++i];
      if (!patchFile) throw new Error("--patch 缺少补丁文件路径");
    } else if (arg === "--out-dir") {
      outDir = argv[++i];
      if (!outDir) throw new Error("--out-dir 缺少目录参数");
    } else if (arg === "--help" || arg === "-h") {
      console.log("用法: bun scripts/upgrade-omp.ts <targetVersion> [--dry-run] [--skip-registry] [--skip-install] [--patch <file>] [--refresh-allowlist] [--verify] [--out-dir <dir>]");
      process.exit(0);
    } else if (arg.startsWith("-")) {
      throw new Error(`未知参数：${arg}`);
    } else if (!targetVersion) {
      targetVersion = arg;
    } else {
      throw new Error(`多余的位置参数：${arg}`);
    }
  }
  if (!targetVersion) {
    throw new Error("缺少目标版本号，例如：bun scripts/upgrade-omp.ts 19.7.1");
  }
  assertExactSemver(targetVersion);
  return { targetVersion, dryRun, skipRegistry, skipInstall, refreshAllowlist, verify, patchFile, outDir };
}

/** 校验当前运行环境满足 Bun >= 1.4.4。 */
function assertBunRuntime(): void {
  if (!Bun.semver.satisfies(Bun.version, ">=1.4.4")) {
    throw new Error(`当前 Bun 版本为 ${Bun.version}，升级脚本要求 Bun >= 1.4.4`);
  }
}

/** 构造带隔离临时目录与优先当前 Bun 路径的子进程环境。 */
function buildChildEnv(): Record<string, string> {
  const env = { ...process.env } as Record<string, string>;
  const bunDir = path.dirname(process.execPath);
  const currentPath = env.PATH ?? env.Path ?? "";
  env.PATH = currentPath.startsWith(bunDir) ? currentPath : `${bunDir}${path.delimiter}${currentPath}`;
  const temp = env.TEMP || env.TMP || env.TMPDIR || os.tmpdir();
  env.TEMP = temp;
  env.TMP = temp;
  env.TMPDIR = temp;
  return env;
}

/** 执行子命令并在失败时抛出带摘要的异常。 */
async function runStepCommand(label: string, cmd: string[], cwd = REPO_ROOT): Promise<void> {
  const child = Bun.spawn(cmd, { cwd, env: buildChildEnv(), stdin: "ignore", stdout: "inherit", stderr: "inherit" });
  const code = await child.exited;
  if (code !== 0) {
    throw new Error(`${label} 失败（退出码 ${code}）`);
  }
}

/** 核对所有锁步 @oh-my-pi/* 包与当前平台原生叶包已在 npm 注册表发布目标版本。 */
async function verifyRegistryVersions(packages: readonly string[], version: string): Promise<void> {
  const platformTag = `${process.platform}-${process.arch}`;
  const targets = [...new Set([...packages, `@oh-my-pi/pi-natives-${platformTag}`])];
  const registry = (process.env.npm_config_registry || "https://registry.npmjs.org").replace(/\/+$/, "");
  await Promise.all(
    targets.map(async (pkg) => {
      const encoded = pkg.replace("/", "%2F");
      const response = await fetch(`${registry}/${encoded}/${version}`, {
        headers: { accept: "application/vnd.npm.install-v1+json, application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new Error(`注册表未找到 ${pkg}@${version}（HTTP ${response.status}）`);
      }
    }),
  );
}

/** 统一计时并记录阶段执行结果。 */
async function recordStage<T>(
  stages: UpgradeStageRecord[],
  stage: string,
  fn: () => Promise<{ detail?: string; value: T }>,
): Promise<T> {
  const start = performance.now();
  try {
    const { detail, value } = await fn();
    stages.push({ stage, passed: true, durationMs: Math.round(performance.now() - start), detail });
    return value;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stages.push({ stage, passed: false, durationMs: Math.round(performance.now() - start), detail: message });
    throw error;
  }
}

async function main(): Promise<void> {
  assertBunRuntime();
  const options = parseArgs(process.argv.slice(2));
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const stages: UpgradeStageRecord[] = [];
  const plan = await buildUpgradePlan(REPO_ROOT, options.targetVersion);

  console.log(`[upgrade-omp] 计划锁步升级：${plan.fromVersion} -> ${plan.toVersion}（${plan.manifests.length} 项依赖）`);
  if (options.dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  let patchAudit: PatchAuditResult | null = null;
  let staticDifferences: UpgradeDiffItem[] = [];
  let runtimeDifferences: UpgradeDiffItem[] = [];
  let passed = false;

  try {
    // 步骤 1：核对注册表、落盘锁步提版与安装依赖
    if (!options.skipRegistry) {
      await recordStage(stages, "registry-check", async () => {
        const names = plan.manifests.map((m) => m.packageName);
        await verifyRegistryVersions(names, plan.toVersion);
        return { value: undefined, detail: `${names.length} 个包及平台原生叶包均存在 ${plan.toVersion}` };
      });
    }

    await recordStage(stages, "lockstep-bump", async () => {
      if (plan.fromVersion !== plan.toVersion) {
        await applyUpgradePlan(REPO_ROOT, plan);
      }
      if (options.patchFile && plan.newPatchPath) {
        const replacement = (await fs.readFile(path.resolve(REPO_ROOT, options.patchFile), "utf-8")).replaceAll("\r\n", "\n");
        auditPatchContent(replacement);
        await fs.writeFile(path.join(REPO_ROOT, plan.newPatchPath), replacement, "utf-8");
      }
      return { value: undefined, detail: `工作区与补丁已对齐至 ${plan.toVersion}` };
    });

    if (!options.skipInstall) {
      await recordStage(stages, "bun-install", async () => {
        await runStepCommand("bun install", [process.execPath, "install"]);
        return { value: undefined, detail: "依赖与补丁安装完成" };
      });
    }

    // 步骤 2：补丁规模与合规审计
    patchAudit = await recordStage(stages, "patch-audit", async () => {
      if (!plan.newPatchPath) return { value: null, detail: "零补丁" };
      const raw = await fs.readFile(path.join(REPO_ROOT, plan.newPatchPath), "utf-8");
      const result = auditPatchContent(raw);
      console.log(
        `[upgrade-omp] 补丁审计：${result.files.length} 文件，+${result.totalAdded}/-${result.totalRemoved}（合计 ${result.totalChanged} / ${PATCH_LINE_LIMIT} 行）`,
      );
      if (result.heavyFiles.length > 0) {
        console.log(`[upgrade-omp] 建议后续瘦身关注：${result.heavyFiles.join("；")}`);
      }
      return { value: result, detail: `${result.files.length} 文件，合计 ${result.totalChanged} 行` };
    });

    // 步骤 3：SdkAdapter 防腐与类型契约门禁
    await recordStage(stages, "adapter-contracts", async () => {
      await runStepCommand("arch:guard", [process.execPath, "run", "arch:guard"]);
      await runStepCommand("typecheck", [process.execPath, "run", "typecheck"]);
      await runStepCommand("契约与单测", [
        process.execPath,
        "test",
        "packages/protocol/src/__tests__",
        "packages/worker/src",
        "packages/host-core/src/__tests__",
      ]);
      return { value: undefined, detail: "arch:guard、typecheck 与协议/Worker/宿主单测全部通过" };
    });

    // 步骤 4：能力与 Schema 差异检查（及受控清单刷新）
    await recordStage(stages, "capability-diff", async () => {
      const staticMod = (await import(new URL("./verify-s15-upgrade-static.mjs", import.meta.url).href)) as VerifyStaticModule;
      const gateMod = (await import(new URL("./verify-s15-upgrade.mjs", import.meta.url).href)) as VerifyGateModule;
      const allowlistPath = path.join(REPO_ROOT, "scripts", "verify-s15-upgrade.allowlist.json");
      const previous = JSON.parse(await fs.readFile(allowlistPath, "utf-8")) as {
        static: Record<string, unknown>;
        selectorDisposition: Record<string, string>;
        runtime: Record<string, unknown>;
        platformOverrides?: Record<string, unknown>;
      };

      const candidateStaticSpec = {
        installedVersion: plan.toVersion,
        patch: {
          path: plan.newPatchPath,
          files: Object.fromEntries((patchAudit?.files ?? []).map((f) => [f.path, { kind: f.kind }])),
        },
      };
      const actualStatic = await staticMod.observeStatic(candidateStaticSpec);
      const actualRuntime = await gateMod.runIsolatedRuntime();

      staticDifferences = gateMod.assessStatic(previous, actualStatic);
      runtimeDifferences = staticMod.differences(gateMod.expectedRuntime(previous), actualRuntime, "runtime");
      const totalDiffs = staticDifferences.length + runtimeDifferences.length;

      if (options.refreshAllowlist) {
        assertAllowlistRefreshSafe(
          previous.selectorDisposition,
          Object.keys(actualStatic.selectors.native),
          actualStatic.selectors.desktop,
          actualStatic.patch.changed,
        );
        const nextAllowlist = {
          static: actualStatic,
          selectorDisposition: previous.selectorDisposition,
          runtime: actualRuntime,
          ...(previous.platformOverrides ? { platformOverrides: previous.platformOverrides } : {}),
        };
        await fs.writeFile(allowlistPath, `${JSON.stringify(nextAllowlist, null, 2)}\n`, "utf-8");
        console.log(`[upgrade-omp] 已刷新 allowlist（记录 ${totalDiffs} 项历史差异）`);
        return { value: undefined, detail: `已复核并刷新 allowlist（历史差异 ${totalDiffs} 项）` };
      }

      if (totalDiffs > 0) {
        throw new Error(
          `检测到 ${staticDifferences.length} 项静态差异与 ${runtimeDifferences.length} 项运行时差异；复核报告后可传 --refresh-allowlist 更新清单`,
        );
      }
      return { value: undefined, detail: "静态与运行时能力清单零漂移" };
    });

    // 步骤 5：单文件编译与实机冒烟
    if (options.verify) {
      await recordStage(stages, "verify-and-smoke", async () => {
        await runStepCommand("verify:s15:upgrade", [process.execPath, "--no-env-file", "scripts/verify-s15-upgrade.mjs"]);
        await runStepCommand("verify-s15-upgrade.test", [process.execPath, "--no-env-file", "test", "scripts/verify-s15-upgrade.test.mjs"]);
        await runStepCommand("build:worker", [process.execPath, "run", "build:worker"]);
        await runStepCommand("verify:m0", [process.execPath, "run", "verify:m0"]);
        return { value: undefined, detail: "升级门禁、单文件编译与 M0 实机冒烟全部通过" };
      });
    }

    passed = true;
  } finally {
    const outDir = options.outDir
      ? path.resolve(REPO_ROOT, options.outDir)
      : path.join(REPO_ROOT, "out", "upgrade-omp", `${plan.fromVersion}-to-${plan.toVersion}`);
    await fs.mkdir(outDir, { recursive: true });
    const report: UpgradeReport = {
      startedAt,
      finishedAt: new Date().toISOString(),
      totalDurationMs: Math.round(performance.now() - t0),
      fromVersion: plan.fromVersion,
      toVersion: plan.toVersion,
      bunVersion: Bun.version,
      patchAudit,
      staticDifferences,
      runtimeDifferences,
      stages,
      passed,
    };
    const reportFile = path.join(outDir, "report.json");
    await fs.writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    console.log(`[upgrade-omp] 报告已写入 ${reportFile}（总耗时 ${(report.totalDurationMs / 1000).toFixed(1)} 秒，结果=${passed ? "通过" : "阻断"}）`);
  }
}

await main();
