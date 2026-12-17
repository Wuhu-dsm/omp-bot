/**
 * OMP 版本监听与中间版本 Changelog 抓取脚本：
 * 1) --check：对比本地 LOCKED_OMP_VERSION 与 npm latest，输出结构化 JSON；
 * 2) --from <v1> --to <v2>：枚举 (v1, v2] 全部中间稳定版本，核对锁步包完整性，
 *    多通道拉取 GitHub Release Notes 并生成含风险预筛标签的审计 Markdown。
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** 单个中间版本的发布说明抓取结果。 */
export interface ReleaseAuditEntry {
  /** 版本号（不带 v 前缀）。 */
  version: string;
  /** 发布时间（若可获取）。 */
  publishedAt: string | null;
  /** 获取来源标识。 */
  source: "github-api" | "gh-cli" | "github-html" | "unavailable";
  /** 命中的高关注风险/审计信号标签。 */
  signals: string[];
  /** 发布说明正文（Markdown 或纯文本）。 */
  body: string;
}

/** 版本监听与中间版本枚举摘要。 */
export interface ChangelogAuditSummary {
  /** 检查时间（ISO 字符串）。 */
  checkedAt: string;
  /** 当前锁定起始版本。 */
  fromVersion: string;
  /** 目标版本（--check 时为 npm latest）。 */
  toVersion: string;
  /** 是否存在可升级的新稳定版本。 */
  updateAvailable: boolean;
  /** 按 semver 升序排列的 (fromVersion, toVersion] 全部中间及目标稳定版本。 */
  intermediateVersions: string[];
  /** 锁步包可用性核查结果。 */
  lockstepMissing: string[];
  /** 各版本发布说明抓取条目。 */
  releases: ReleaseAuditEntry[];
}

/** 命令行参数结构。 */
interface CliArgs {
  /** 仅检测 npm latest 是否高于当前锁定版并输出 JSON。 */
  check: boolean;
  /** 起始版本（默认读取 LOCKED_OMP_VERSION）。 */
  from?: string;
  /** 目标版本（默认读取 npm latest）。 */
  to?: string;
  /** 审计 Markdown 输出路径。 */
  out?: string;
  /** 额外输出结构化 JSON 路径。 */
  jsonOut?: string;
  /** 是否包含预发布版本。 */
  includePrerelease: boolean;
}

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const CAPABILITIES_PATH = path.join(REPO_ROOT, "packages", "protocol", "src", "capabilities.ts");
const WORKER_PKG_PATH = path.join(REPO_ROOT, "packages", "worker", "package.json");
const NPM_REGISTRY = "https://registry.npmjs.org";
const UPSTREAM_REPO = "can1357/oh-my-pi";
const STABLE_SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

/** 供预筛高价值变更的关键词规则。 */
const SIGNAL_RULES: ReadonlyArray<{ /** 标签名。 */ tag: string; /** 匹配正则。 */ re: RegExp }> = [
  { tag: "breaking", re: /\bbreaking\s+changes?\b|\bremoved?\b/i },
  { tag: "computer-use", re: /\bcomputer\b|presentCanvas|captureScoped|systemAudio|agentCursor|takeover/i },
  { tag: "approval-rpc", re: /\bapproval\b|toolCallId|parentToolCallId|ExtensionUI|searchSelect/i },
  { tag: "slash-commands", re: /\/(?:reload|refresh|wrapped|modelpreset|btw|plan|vibe|precise|loop|wt)\b/i },
  { tag: "prompt-cache", re: /appendOnlyContext|proposeHeadRefresh|WireTools|prompt[- ]cache|refreshBaseSystemPrompt/i },
  { tag: "tools-read-edit-task", re: /\b(?:read|edit|apply_patch|task|eval|glob|grep|lsp|wait)\b|wake:\s*"all"|\?q=/i },
  { tag: "daemon-leases", re: /\bdaemon\b|\blease[sd]?\b|launch\/services|stopLeasedProc/i },
  { tag: "providers-models", re: /providerDisplayName|providerConnectedName|models\.yml|OAuth|usage|antigravity-cli/i },
  { tag: "subagents-spawns", re: /\bsubagent\b|\bworkpool\b|\bspawns\b|discovery/i },
];

/** 比较两个三段式 semver（仅用于稳定版排序）。 */
export function compareSemver(a: string, b: string): number {
  const ma = STABLE_SEMVER_RE.exec(a);
  const mb = STABLE_SEMVER_RE.exec(b);
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i++) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 读取仓库当前锁定的 OMP 版本号。 */
async function readLockedVersion(): Promise<string> {
  const text = await fs.readFile(CAPABILITIES_PATH, "utf8");
  const match = /export const LOCKED_OMP_VERSION = "([^"]+)";/.exec(text);
  if (!match?.[1]) throw new Error(`未能从 ${CAPABILITIES_PATH} 解析 LOCKED_OMP_VERSION`);
  return match[1];
}

/** 读取 worker package.json 声明的全部 @oh-my-pi/* 包名与当前平台原生包。 */
async function readLockstepPackageNames(): Promise<string[]> {
  const pkg = JSON.parse(await fs.readFile(WORKER_PKG_PATH, "utf8")) as { dependencies?: Record<string, string> };
  const names = Object.keys(pkg.dependencies ?? {}).filter((name) => name.startsWith("@oh-my-pi/"));
  const nativePkg = `@oh-my-pi/pi-natives-${process.platform}-${process.arch}`;
  if (!names.includes(nativePkg)) names.push(nativePkg);
  return names.sort();
}

/** 从 npm 精简元数据接口获取 dist-tags 与全部已发布版本号。 */
async function fetchNpmPackageIndex(packageName: string): Promise<{ latest: string; versions: string[] }> {
  const encoded = packageName.replace("/", "%2F");
  const res = await fetch(`${NPM_REGISTRY}/${encoded}`, {
    headers: { Accept: "application/vnd.npm.install-v1+json", "User-Agent": "omp-bot-upgrade-skill" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`查询 npm 包 ${packageName} 失败：HTTP ${res.status}`);
  const data = (await res.json()) as {
    "dist-tags"?: Record<string, string>;
    versions?: Record<string, unknown>;
  };
  const latest = data["dist-tags"]?.latest;
  if (!latest) throw new Error(`npm 包 ${packageName} 缺少 latest dist-tag`);
  return { latest, versions: Object.keys(data.versions ?? {}) };
}

/** 核对所有锁步包是否均已发布目标版本。 */
async function checkLockstepAvailability(version: string): Promise<string[]> {
  const packages = await readLockstepPackageNames();
  const missing: string[] = [];
  await Promise.all(
    packages.map(async (pkg) => {
      const encoded = pkg.replace("/", "%2F");
      const res = await fetch(`${NPM_REGISTRY}/${encoded}/${encodeURIComponent(version)}`, {
        method: "HEAD",
        headers: { "User-Agent": "omp-bot-upgrade-skill" },
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (!res || !res.ok) missing.push(`${pkg}@${version}`);
    }),
  );
  return missing.sort();
}

/** 提取正文中的高关注审计信号标签。 */
function detectSignals(body: string): string[] {
  return SIGNAL_RULES.filter((rule) => rule.re.test(body)).map((rule) => rule.tag);
}

/** 将 HTML Release 片段清理为可读纯文本（仅用于 GitHub API 限流时的兜底）。 */
function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<(?:br|\/p|\/li|\/h[1-6]|\/div)[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 按优先级多通道获取单个版本的 GitHub Release Notes，规避匿名 API 限流。 */
async function fetchReleaseNotes(version: string): Promise<ReleaseAuditEntry> {
  const tag = `v${version}`;
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;

  // 1) GitHub REST API（带 Token 时优先；无 Token 也会先尝试一次）
  try {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "omp-bot-upgrade-skill",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const res = await fetch(`https://api.github.com/repos/${UPSTREAM_REPO}/releases/tags/${tag}`, {
      headers,
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { body?: string; published_at?: string };
      const body = (json.body ?? "").trim();
      return { version, publishedAt: json.published_at ?? null, source: "github-api", signals: detectSignals(body), body };
    }
  } catch {
    // 继续走后续兜底通道
  }

  // 2) 本地已登录的 gh CLI
  try {
    const proc = Bun.spawn(["gh", "api", `repos/${UPSTREAM_REPO}/releases/tags/${tag}`], {
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    });
    const [code, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
    if (code === 0 && stdout.trim()) {
      const json = JSON.parse(stdout) as { body?: string; published_at?: string };
      const body = (json.body ?? "").trim();
      return { version, publishedAt: json.published_at ?? null, source: "gh-cli", signals: detectSignals(body), body };
    }
  } catch {
    // gh 未安装或未登录，继续走 HTML 兜底
  }

  // 3) 公开 GitHub Release HTML 页面兜底（不消耗 API 配额）
  try {
    const res = await fetch(`https://github.com/${UPSTREAM_REPO}/releases/tag/${tag}`, {
      headers: { "User-Agent": "omp-bot-upgrade-skill" },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const html = await res.text();
      const bodyMatch = /<div[^>]*class="[^"]*markdown-body[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
      const timeMatch = /<relative-time[^>]*datetime="([^"]+)"/i.exec(html);
      if (bodyMatch?.[1]) {
        const body = stripHtml(bodyMatch[1]);
        return { version, publishedAt: timeMatch?.[1] ?? null, source: "github-html", signals: detectSignals(body), body };
      }
    }
  } catch {
    // 所有远端通道失败
  }

  return {
    version,
    publishedAt: null,
    source: "unavailable",
    signals: [],
    body: `未能自动拉取 ${tag} 的发布说明，请手动访问 https://github.com/${UPSTREAM_REPO}/releases/tag/${tag} 或对比 npm tarball 源码。`,
  };
}

/** 渲染面向人工与 Agent 的中间版本审计 Markdown 报告。 */
function renderMarkdown(summary: ChangelogAuditSummary): string {
  const lines: string[] = [
    `# OMP 中间版本升级审计底稿（${summary.fromVersion} → ${summary.toVersion}）`,
    "",
    `- **生成时间**：${summary.checkedAt}`,
    `- **涵盖版本（按序）**：${summary.intermediateVersions.length ? summary.intermediateVersions.join(" → ") : "无（版本相同）"}`,
    `- **锁步包缺失**：${summary.lockstepMissing.length ? summary.lockstepMissing.join(", ") : "无（全部就绪）"}`,
    "",
    "## 1. 中间版本风险信号总览",
    "",
    "| 版本 | 发布时间 | 抓取来源 | 命中信号标签 |",
    "| --- | --- | --- | --- |",
  ];
  for (const rel of summary.releases) {
    lines.push(`| ${rel.version} | ${rel.publishedAt ?? "未知"} | ${rel.source} | ${rel.signals.length ? rel.signals.join(", ") : "无"} |`);
  }
  lines.push(
    "",
    "## 2. 强制审计清单（人工 / Agent 逐项填写结论）",
    "",
    "- [ ] **Breaking / API 与类型变化**：已核对全部导出、签名、设置项与子路径变更",
    "- [ ] **语义与安全边界变化**：已核对 Computer 确认类别、工具审批、`read`/`edit`/`task`/Eval 投影与前缀缓存策略",
    "- [ ] **Slash 与前端契约**：已核对内置 Slash 目录、协议联合类型与中文展示标签",
    "- [ ] **过期兼容逻辑瘦身**：已核对 `patches/` 与 `packages/worker/src/adapter/` 是否存在可删除的冗余补丁或绕过",
    "",
    "## 3. 各版本原始 Release Notes",
    "",
  );
  for (const rel of summary.releases) {
    lines.push(`### v${rel.version}${rel.publishedAt ? ` (${rel.publishedAt})` : ""}`, "", rel.body, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

function parseCli(argv: string[]): CliArgs {
  let check = false;
  let from: string | undefined;
  let to: string | undefined;
  let out: string | undefined;
  let jsonOut: string | undefined;
  let includePrerelease = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--check") check = true;
    else if (arg === "--include-prerelease") includePrerelease = true;
    else if (arg === "--from") from = argv[++i];
    else if (arg === "--to") to = argv[++i];
    else if (arg === "--out") out = argv[++i];
    else if (arg === "--json-out") jsonOut = argv[++i];
    else throw new Error(`未知参数：${arg}`);
  }
  return { check, from, to, out, jsonOut, includePrerelease };
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2));
  const fromVersion = args.from ?? (await readLockedVersion());
  const index = await fetchNpmPackageIndex("@oh-my-pi/pi-coding-agent");
  const toVersion = args.to ?? index.latest;

  const intermediateVersions = index.versions
    .filter((v) => args.includePrerelease || STABLE_SEMVER_RE.test(v))
    .filter((v) => compareSemver(v, fromVersion) > 0 && compareSemver(v, toVersion) <= 0)
    .sort(compareSemver);

  const lockstepMissing = await checkLockstepAvailability(toVersion);
  const updateAvailable = compareSemver(toVersion, fromVersion) > 0;

  if (args.check) {
    console.log(
      JSON.stringify(
        { checkedAt: new Date().toISOString(), fromVersion, toVersion, updateAvailable, intermediateVersions, lockstepMissing },
        null,
        2,
      ),
    );
    return;
  }

  const releases: ReleaseAuditEntry[] = [];
  for (const version of intermediateVersions) {
    releases.push(await fetchReleaseNotes(version));
  }

  const summary: ChangelogAuditSummary = {
    checkedAt: new Date().toISOString(),
    fromVersion,
    toVersion,
    updateAvailable,
    intermediateVersions,
    lockstepMissing,
    releases,
  };

  if (args.out) {
    const outPath = path.resolve(REPO_ROOT, args.out);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, renderMarkdown(summary), "utf8");
    console.log(`[omp-changelog] 已写入审计底稿：${path.relative(REPO_ROOT, outPath)}`);
  }
  if (args.jsonOut) {
    const jsonPath = path.resolve(REPO_ROOT, args.jsonOut);
    await fs.mkdir(path.dirname(jsonPath), { recursive: true });
    await fs.writeFile(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  }
  if (!args.out && !args.jsonOut) {
    console.log(renderMarkdown(summary));
  }
}

await main();
