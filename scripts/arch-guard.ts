import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isBuiltin } from "node:module";
import ts from "typescript";

/** 单文件物理行数硬上限（业务/工具/脚本）。 */
const MAX_SOURCE_LINES = 400;

/** 架构守卫违规项描述。 */
interface GuardViolation {
  /** 违规文件相对路径。 */
  file: string;
  /** 违规规则与说明。 */
  reason: string;
}

/** 递归收集目录下的 TypeScript 与 React 源码。 */
async function collectTsFiles(rootDir: string): Promise<string[]> {
  const result: string[] = [];
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await collectTsFiles(fullPath)));
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      result.push(fullPath);
    }
  }
  return result;
}

/** 校验单向依赖、SdkAdapter 防腐边界与单文件 400 行上限。 */
async function runArchGuard(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const targets = [
    ...(await collectTsFiles(path.join(repoRoot, "packages", "protocol", "src"))),
    ...(await collectTsFiles(path.join(repoRoot, "packages", "worker", "src"))),
    ...(await collectTsFiles(path.join(repoRoot, "packages", "host-core", "src"))),
    ...(await collectTsFiles(path.join(repoRoot, "scripts"))),
    ...(await collectTsFiles(path.join(repoRoot, "apps", "desktop", "src"))),
  ];

  const violations: GuardViolation[] = [];
  const ompImportPattern = /from\s+["']@oh-my-pi\/|require\(["']@oh-my-pi\//;

  for (const fullPath of targets) {
    const rel = path.relative(repoRoot, fullPath).replace(/\\/g, "/");
    const content = await fs.readFile(fullPath, "utf-8");
    const lines = content.split(/\r?\n/).length;
    const isTest = rel.includes("/__tests__/") || rel.endsWith(".test.ts");

    if (!isTest && lines > MAX_SOURCE_LINES) {
      violations.push({
        file: rel,
        reason: `文件行数 ${lines} 超过上限 ${MAX_SOURCE_LINES} 行`,
      });
    }

    if (rel.startsWith("packages/protocol/")) {
      if (ompImportPattern.test(content) || /from\s+["']@omp-bot\//.test(content)) {
        violations.push({
          file: rel,
          reason: "@omp-bot/protocol 禁止依赖 @oh-my-pi/* 或其他工作区业务包",
        });
      }
    }

    if (rel.startsWith("packages/host-core/")) {
      if (/from\s+["']@omp-bot\/worker/.test(content)) {
        violations.push({
          file: rel,
          reason: "@omp-bot/host-core 禁止反向依赖 @omp-bot/worker",
        });
      }
    }

    if (rel.startsWith("apps/desktop/src/")) {
      const main = rel.includes("/main/");
      const renderer = rel.includes("/renderer/");
      for (const { fileName: specifier } of ts.preProcessFile(content, true, true).importedFiles) {
        if (isTest && specifier === "bun:test") continue;
        const target = path.resolve(path.dirname(fullPath), specifier).replace(/\\/g, "/");
        if (specifier.startsWith("@oh-my-pi/") || specifier.startsWith("@omp-bot/worker") ||
            (!main && specifier.startsWith("@omp-bot/host-core")) ||
            (renderer && (isBuiltin(specifier) || specifier === "electron" ||
              /\/(?:main|preload|host-core|worker)\//.test(target)))) {
          violations.push({ file: rel, reason: `桌面分层禁止导入 ${specifier}` });
        }
      }
    }
    const allowOmpImport =
      rel.startsWith("packages/worker/src/adapter/") ||
      rel === "scripts/build-worker.ts";
    if (!allowOmpImport && ompImportPattern.test(content)) {
      violations.push({
        file: rel,
        reason:
          "违反防腐层边界：仅 packages/worker/src/adapter/ 允许导入 @oh-my-pi/*",
      });
    }
  }

  if (violations.length > 0) {
    console.error("架构边界守卫未通过：");
    for (const item of violations) {
      console.error(`  - [${item.file}] ${item.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `[arch-guard] 通过（扫描 ${targets.length} 个 TS/TSX 文件，0 项违规）`,
  );
}

await runArchGuard();
