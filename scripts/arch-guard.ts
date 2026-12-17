import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isBuiltin } from "node:module";
import ts from "typescript";

/** 单文件物理行数硬上限（业务/工具/脚本）。 */
const MAX_SOURCE_LINES = 400;

/** 桌面端唯一允许保留的 Tailwind CSS v4 入口路径（相对仓库根）。 */
const ALLOWED_DESKTOP_CSS = "apps/desktop/src/renderer/styles/tailwind.css";

/** 桌面端按需引入的第三方 npm 包样式白名单。 */
const ALLOWED_VENDOR_CSS = new Set([
  "katex/dist/katex.min.css",
  "@xterm/xterm/css/xterm.css",
]);

/** 架构守卫违规项描述。 */
interface GuardViolation {
  /** 违规文件相对路径。 */
  file: string;
  /** 违规规则与说明。 */
  reason: string;
}

/** 递归收集目录下的匹配文件。 */
async function collectFiles(rootDir: string, pattern: RegExp): Promise<string[]> {
  const result: string[] = [];
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await collectFiles(fullPath, pattern)));
    } else if (entry.isFile() && pattern.test(entry.name)) {
      result.push(fullPath);
    }
  }
  return result;
}

/** 剥离块注释，避免误把字符串中的 `/*.js` 当作注释起点。 */
function stripCssComments(css: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]!;
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < css.length) out += css[++i]!;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** 剥离 CSS 顶层允许区块，检查是否混入业务组件选择器规则。 */
function findDisallowedTailwindCssRules(css: string): string[] {
  const cleaned = stripCssComments(css);
  const allowedBlockHeads = new Set([
    "@theme",
    "@theme inline",
    "@layer base",
    ":root",
    '[data-theme="dark"]',
    '[data-theme="light"]',
    "[data-theme=dark]",
    "[data-theme=light]",
  ]);
  const disallowed: string[] = [];
  let i = 0;
  while (i < cleaned.length) {
    while (i < cleaned.length && /\s/.test(cleaned[i]!)) i++;
    if (i >= cleaned.length) break;
    const semi = cleaned.indexOf(";", i);
    const brace = cleaned.indexOf("{", i);
    if (semi !== -1 && (brace === -1 || semi < brace)) {
      const stmt = cleaned.slice(i, semi).trim();
      if (/^@import\b/.test(stmt)) {
        if (/prototypes\//.test(stmt) || /['"]\.\.?\//.test(stmt)) {
          disallowed.push(`禁止在 tailwind.css 中导入本地或原型样式：${stmt}`);
        }
      } else if (!/^@(?:source|custom-variant)\b/.test(stmt)) {
        disallowed.push(`不允许的顶层 CSS 语句：${stmt}`);
      }
      i = semi + 1;
      continue;
    }
    if (brace === -1) break;
    const head = cleaned.slice(i, brace).trim().replace(/\s+/g, " ");
    let depth = 0;
    let end = brace;
    for (; end < cleaned.length; end++) {
      if (cleaned[end] === "{") depth++;
      else if (cleaned[end] === "}") {
        depth--;
        if (depth === 0) {
          end++;
          break;
        }
      }
    }
    const isAllowed =
      allowedBlockHeads.has(head) ||
      /^html\[data-bg(?:="[a-z0-9_-]+")?\](?:\[data-theme="(?:dark|light)"\])?$/.test(head) ||
      /^@keyframes\s+[a-zA-Z0-9_-]+$/.test(head) ||
      /^@property\s+--[a-zA-Z0-9_-]+$/.test(head);
    if (!isAllowed) {
      disallowed.push(`tailwind.css 禁止编写业务组件 CSS 选择器规则，请改用 Tailwind CSS v4 工具类：${head}`);
    }
    i = end;
  }
  return disallowed;
}

/** 校验桌面端 Tailwind CSS v4 唯一样式约束：禁止业务 CSS 文件与原型样式导入。 */
async function guardDesktopStyles(repoRoot: string, violations: GuardViolation[]): Promise<void> {
  const desktopSrc = path.join(repoRoot, "apps", "desktop", "src");
  const styleFiles = await collectFiles(desktopSrc, /\.(?:css|scss|sass|less)$/);
  for (const fullPath of styleFiles) {
    const rel = path.relative(repoRoot, fullPath).replace(/\\/g, "/");
    if (rel !== ALLOWED_DESKTOP_CSS) {
      violations.push({
        file: rel,
        reason: `桌面端禁止新增或保留业务样式文件，请统一使用 Tailwind CSS v4 工具类（唯一入口：${ALLOWED_DESKTOP_CSS}）`,
      });
    }
  }
  const entryPath = path.join(repoRoot, ALLOWED_DESKTOP_CSS);
  const entryCss = await fs.readFile(entryPath, "utf-8").catch(() => null);
  if (entryCss === null) {
    violations.push({
      file: ALLOWED_DESKTOP_CSS,
      reason: "缺少桌面端唯一 Tailwind CSS v4 入口样式表",
    });
    return;
  }
  for (const reason of findDisallowedTailwindCssRules(entryCss)) {
    violations.push({ file: ALLOWED_DESKTOP_CSS, reason });
  }
}

/** 校验单向依赖、SdkAdapter 防腐边界、Tailwind CSS v4 样式约束与单文件 400 行上限。 */
async function runArchGuard(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const tsPattern = /\.tsx?$/;
  const targets = [
    ...(await collectFiles(path.join(repoRoot, "packages", "protocol", "src"), tsPattern)),
    ...(await collectFiles(path.join(repoRoot, "packages", "worker", "src"), tsPattern)),
    ...(await collectFiles(path.join(repoRoot, "packages", "host-core", "src"), tsPattern)),
    ...(await collectFiles(path.join(repoRoot, "scripts"), tsPattern)),
    ...(await collectFiles(path.join(repoRoot, "apps", "desktop", "src"), tsPattern)),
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
        if (/\.(?:css|scss|sass|less)$/.test(specifier)) {
          const isEntryImport =
            rel === "apps/desktop/src/renderer/index.tsx" && specifier === "./styles/tailwind.css";
          if (!isEntryImport && !ALLOWED_VENDOR_CSS.has(specifier)) {
            violations.push({
              file: rel,
              reason: `桌面端禁止导入业务或原型 CSS（${specifier}），请统一使用 Tailwind CSS v4 工具类`,
            });
          }
          continue;
        }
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

  await guardDesktopStyles(repoRoot, violations);

  if (violations.length > 0) {
    console.error("架构边界守卫未通过：");
    for (const item of violations) {
      console.error(`  - [${item.file}] ${item.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `[arch-guard] 通过（扫描 ${targets.length} 个 TS/TSX 文件及桌面端 Tailwind CSS v4 约束，0 项违规）`,
  );
}

await runArchGuard();
