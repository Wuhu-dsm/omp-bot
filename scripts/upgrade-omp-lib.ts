/** OMP 锁步升级自动化纯逻辑库：清单扫描、补丁审计、版本迁移与差异评估。 */
import * as fs from "node:fs/promises";
import * as path from "node:path";

/** 补丁增删总行数硬红线（严格小于此值）。 */
export const PATCH_LINE_LIMIT = 600;

/** 单个补丁文件的统计摘要。 */
export interface PatchFileAudit {
  /** 相对 SDK 包根的文件路径。 */
  path: string;
  /** 修改或新增类型。 */
  kind: "modified" | "added";
  /** 新增行数。 */
  added: number;
  /** 删除行数。 */
  removed: number;
}

/** 补丁整体合规审计结果。 */
export interface PatchAuditResult {
  /** 逐文件增删统计。 */
  files: PatchFileAudit[];
  /** 全部文件新增与删除总行数。 */
  totalChanged: number;
  /** 总新增行数。 */
  totalAdded: number;
  /** 总删除行数。 */
  totalRemoved: number;
  /** 超出单文件瘦身提醒阈值的路径（不阻断，用于辅助瘦身）。 */
  heavyFiles: string[];
}

/** 工作区中需要锁步更新的单个 manifest 条目。 */
export interface LockstepManifestUpdate {
  /** 相对仓库根目录的 package.json 路径。 */
  manifestPath: string;
  /** 所属依赖段名称。 */
  section: "dependencies" | "devDependencies" | "optionalDependencies";
  /** 包名（@oh-my-pi/*）。 */
  packageName: string;
  /** 更新前版本声明。 */
  fromVersion: string;
  /** 更新后精确版本声明。 */
  toVersion: string;
}

/** 一次锁步升级的文件改动计划。 */
export interface UpgradePlan {
  /** 当前锁定版本。 */
  fromVersion: string;
  /** 目标升级版本。 */
  toVersion: string;
  /** 工作区所有 @oh-my-pi/* 锁步依赖改动。 */
  manifests: LockstepManifestUpdate[];
  /** 旧补丁相对路径（若存在）。 */
  oldPatchPath: string | null;
  /** 新补丁相对路径（若存在补丁）。 */
  newPatchPath: string | null;
  /** 协议版本真相源是否同步更新。 */
  updateProtocolVersion: boolean;
}

/** 单个差异条目（对齐 verify-s15-upgrade-static.mjs）。 */
export interface UpgradeDiffItem {
  /** 差异路径。 */
  path: string;
  /** 变更类型。 */
  change: "added" | "removed" | "modified" | "unclassified";
  /** 期望值（可选）。 */
  expected?: unknown;
  /** 实际值（可选）。 */
  actual?: unknown;
}

/** 单个执行阶段的耗时与结果。 */
export interface UpgradeStageRecord {
  /** 阶段名称。 */
  stage: string;
  /** 是否通过。 */
  passed: boolean;
  /** 耗时（毫秒）。 */
  durationMs: number;
  /** 脱敏摘要说明。 */
  detail?: string;
}

/** 升级演练最终持久化报告。 */
export interface UpgradeReport {
  /** 演练开始时间（ISO 字符串）。 */
  startedAt: string;
  /** 演练完成时间（ISO 字符串）。 */
  finishedAt: string;
  /** 总耗时（毫秒）。 */
  totalDurationMs: number;
  /** 起始版本。 */
  fromVersion: string;
  /** 目标版本。 */
  toVersion: string;
  /** 运行时的 Bun 版本。 */
  bunVersion: string;
  /** 补丁规模审计结果（未含补丁时为 null）。 */
  patchAudit: PatchAuditResult | null;
  /** 静态事实差异列表。 */
  staticDifferences: UpgradeDiffItem[];
  /** 运行时事实差异列表。 */
  runtimeDifferences: UpgradeDiffItem[];
  /** 各阶段耗时与状态。 */
  stages: UpgradeStageRecord[];
  /** 整体是否放行通过。 */
  passed: boolean;
}

const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SDK_PACKAGE_NAME = "@oh-my-pi/pi-coding-agent";
const PROTOCOL_CAPABILITIES_REL = "packages/protocol/src/capabilities.ts";
const LOCKED_VERSION_RE = /(export const LOCKED_OMP_VERSION = ")([^"]+)(";)/;

/** 校验目标版本号必须为精确 semver，禁用范围前缀。 */
export function assertExactSemver(version: string): void {
  if (!EXACT_SEMVER_RE.test(version)) {
    throw new Error(`目标版本号必须为精确 semver（禁止 ^ / ~）：${version}`);
  }
}

/** 根据版本构造根 package.json 登记的标准补丁相对路径。 */
export function patchRelativePath(version: string): string {
  return `patches/@oh-my-pi%2Fpi-coding-agent@${version}.patch`;
}

/** 审计补丁内容：核对路径类型、无 Rust/删除/换名、总行数严格少于 600 行。 */
export function auditPatchContent(rawPatch: string, heavyThreshold = 40): PatchAuditResult {
  const patch = rawPatch.replaceAll("\r\n", "\n");
  if (!patch.startsWith("diff --git ")) {
    throw new Error("补丁缺少有效的 diff --git 文件分块");
  }
  const files: PatchFileAudit[] = [];
  const seen = new Set<string>();
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const block of patch.split(/(?=^diff --git )/m)) {
    const modified = /^diff --git a\/(\S+) b\/\1\n(?:index [\da-f]+\.\.[\da-f]+ 100644\n)?--- a\/\1\n\+\+\+ b\/\1\n(?=@@ )/u.exec(block);
    const addedHeader = /^diff --git a\/(\S+) b\/\1\nnew file mode 100644\nindex 0+\.\.[\da-f]+\n--- \/dev\/null\n\+\+\+ b\/\1\n(?=@@ )/u.exec(block);
    const match = modified ?? addedHeader;
    if (!match) {
      throw new Error("补丁包含无效分块（禁止删除文件、更换路径或二进制补丁）");
    }
    const filePath = match[1]!;
    const kind: "modified" | "added" = modified ? "modified" : "added";
    const isTs = /^(?:src\/(?:[\w-]+\/)*[\w.-]+\.ts|dist\/types\/(?:[\w-]+\/)*[\w.-]+\.d\.ts)$/.test(filePath);
    const isAllowedSeam = kind === "modified" && (filePath === "package.json" || filePath === "src/prompts/tools/wait.md");
    if (!isTs && !isAllowedSeam) {
      throw new Error(`补丁触及禁止路径（仅允许 TS/类型声明、package.json 或既有 wait.md）：${filePath}`);
    }
    if (seen.has(filePath)) {
      throw new Error(`补丁包含重复路径：${filePath}`);
    }
    seen.add(filePath);

    let added = 0;
    let removed = 0;
    let oldLeft: number | undefined;
    let newLeft: number | undefined;
    const settled = () => oldLeft === undefined || (oldLeft === 0 && newLeft === 0);
    for (const line of block.slice(match[0].length).replace(/\n$/, "").split("\n")) {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(line);
      if (hunk && settled()) {
        oldLeft = Number(hunk[2] ?? 1);
        newLeft = Number(hunk[4] ?? 1);
      } else if (line[0] === "+" && newLeft !== undefined && newLeft > 0) {
        added++;
        newLeft--;
      } else if (line[0] === "-" && oldLeft !== undefined && oldLeft > 0) {
        removed++;
        oldLeft--;
      } else if (line[0] === " " && oldLeft !== undefined && newLeft !== undefined && oldLeft > 0 && newLeft > 0) {
        oldLeft--;
        newLeft--;
      } else {
        throw new Error(`补丁分块行数与正文不符：${filePath}`);
      }
    }
    if (!settled() || added + removed === 0) {
      throw new Error(`补丁分块未完整结束或无有效变更：${filePath}`);
    }
    files.push({ path: filePath, kind, added, removed });
    totalAdded += added;
    totalRemoved += removed;
  }

  const totalChanged = totalAdded + totalRemoved;
  if (totalChanged >= PATCH_LINE_LIMIT) {
    throw new Error(`补丁增删合计 ${totalChanged} 行，超出红线（须严格少于 ${PATCH_LINE_LIMIT} 行）`);
  }
  const heavyFiles = files
    .filter((item) => item.added + item.removed >= heavyThreshold)
    .map((item) => `${item.path} (+${item.added}/-${item.removed})`);
  return { files, totalChanged, totalAdded, totalRemoved, heavyFiles };
}

/** 扫描仓库根与子工作区 manifest，生成锁步升级计划。 */
export async function buildUpgradePlan(repoRoot: string, toVersion: string): Promise<UpgradePlan> {
  assertExactSemver(toVersion);
  const rootPkgPath = path.join(repoRoot, "package.json");
  const rootPkg = JSON.parse(await fs.readFile(rootPkgPath, "utf-8")) as {
    workspaces?: string[];
    patchedDependencies?: Record<string, string>;
  };

  const manifestPaths = ["package.json"];
  for (const pattern of rootPkg.workspaces ?? []) {
    const parent = pattern.replace(/\/\*$/, "");
    const entries = await fs.readdir(path.join(repoRoot, parent), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = `${parent}/${entry.name}/package.json`;
      try {
        await fs.access(path.join(repoRoot, candidate));
        manifestPaths.push(candidate);
      } catch {}
    }
  }

  const sections = ["dependencies", "devDependencies", "optionalDependencies"] as const;
  const manifests: LockstepManifestUpdate[] = [];
  let sdkVersion: string | undefined;

  for (const rel of manifestPaths.sort()) {
    const data = JSON.parse(await fs.readFile(path.join(repoRoot, rel), "utf-8")) as Record<string, Record<string, string> | undefined>;
    for (const section of sections) {
      const deps = data[section];
      if (!deps) continue;
      for (const [pkg, ver] of Object.entries(deps).sort(([a], [b]) => a.localeCompare(b))) {
        if (!pkg.startsWith("@oh-my-pi/")) continue;
        assertExactSemver(ver);
        if (pkg === SDK_PACKAGE_NAME) sdkVersion = ver;
        manifests.push({ manifestPath: rel, section, packageName: pkg, fromVersion: ver, toVersion });
      }
    }
  }

  if (!sdkVersion) {
    throw new Error(`未在工作区 manifest 中找到 ${SDK_PACKAGE_NAME} 依赖`);
  }
  const drifted = manifests.filter((item) => item.fromVersion !== sdkVersion);
  if (drifted.length > 0) {
    throw new Error(`发现未锁步的 @oh-my-pi/* 依赖：${drifted.map((d) => `${d.packageName}@${d.fromVersion}`).join(", ")}`);
  }

  const patchKey = `${SDK_PACKAGE_NAME}@${sdkVersion}`;
  const oldPatchPath = rootPkg.patchedDependencies?.[patchKey] ?? null;
  const newPatchPath = oldPatchPath ? patchRelativePath(toVersion) : null;

  let updateProtocolVersion = false;
  try {
    const capText = await fs.readFile(path.join(repoRoot, PROTOCOL_CAPABILITIES_REL), "utf-8");
    updateProtocolVersion = LOCKED_VERSION_RE.test(capText);
  } catch {}

  return { fromVersion: sdkVersion, toVersion, manifests, oldPatchPath, newPatchPath, updateProtocolVersion };
}

/** 将升级计划原子落盘：更新所有锁步 manifest、补丁文件（统一 LF）与协议版本常量。 */
export async function applyUpgradePlan(repoRoot: string, plan: UpgradePlan): Promise<void> {
  const byManifest = new Map<string, LockstepManifestUpdate[]>();
  for (const item of plan.manifests) {
    const list = byManifest.get(item.manifestPath) ?? [];
    list.push(item);
    byManifest.set(item.manifestPath, list);
  }

  for (const [rel, updates] of byManifest) {
    const full = path.join(repoRoot, rel);
    const data = JSON.parse(await fs.readFile(full, "utf-8")) as Record<string, Record<string, string>>;
    for (const item of updates) {
      data[item.section]![item.packageName] = item.toVersion;
    }
    await fs.writeFile(full, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
  }

  if (plan.oldPatchPath && plan.newPatchPath) {
    const oldAbs = path.join(repoRoot, plan.oldPatchPath);
    const newAbs = path.join(repoRoot, plan.newPatchPath);
    const raw = (await fs.readFile(oldAbs, "utf-8")).replaceAll("\r\n", "\n");
    auditPatchContent(raw);
    await fs.writeFile(newAbs, raw, "utf-8");
    if (oldAbs !== newAbs) {
      await fs.rm(oldAbs, { force: true });
    }
    const rootPkgPath = path.join(repoRoot, "package.json");
    const rootPkg = JSON.parse(await fs.readFile(rootPkgPath, "utf-8")) as {
      patchedDependencies?: Record<string, string>;
    };
    const nextPatched: Record<string, string> = {};
    for (const [key, value] of Object.entries(rootPkg.patchedDependencies ?? {})) {
      if (key === `${SDK_PACKAGE_NAME}@${plan.fromVersion}`) {
        nextPatched[`${SDK_PACKAGE_NAME}@${plan.toVersion}`] = plan.newPatchPath;
      } else {
        nextPatched[key] = value;
      }
    }
    rootPkg.patchedDependencies = nextPatched;
    await fs.writeFile(rootPkgPath, `${JSON.stringify(rootPkg, null, 2)}\n`, "utf-8");
  }

  if (plan.updateProtocolVersion) {
    const capPath = path.join(repoRoot, PROTOCOL_CAPABILITIES_REL);
    const current = await fs.readFile(capPath, "utf-8");
    const updated = current.replace(LOCKED_VERSION_RE, `$1${plan.toVersion}$3`);
    await fs.writeFile(capPath, updated, "utf-8");
  }
}

/** 校验刷新 allowlist 前全部原生选择器均已登记正式处置，且补丁处于安全红线内。 */
export function assertAllowlistRefreshSafe(
  selectorDisposition: Record<string, string>,
  nativeSelectors: readonly string[],
  desktopSelectors: Record<string, { status: string }>,
  patchChangedLines: number,
): void {
  if (patchChangedLines >= PATCH_LINE_LIMIT) {
    throw new Error(`无法刷新清单：补丁增删 ${patchChangedLines} 行未少于 ${PATCH_LINE_LIMIT} 行`);
  }
  const allowed = new Set(["existing", "added", "conditional", "excluded"]);
  for (const selector of nativeSelectors) {
    const disposition = selectorDisposition[selector];
    const status = desktopSelectors[selector]?.status;
    if (!disposition || !allowed.has(disposition)) {
      throw new Error(`无法刷新清单：发现未分类的内部选择器 ${selector}，请先人工补充处置`);
    }
    const expectedStatus = disposition === "excluded" ? "excluded" : "dispatched";
    if (status !== expectedStatus) {
      throw new Error(`无法刷新清单：选择器 ${selector} 的处置(${disposition})与桌面派发状态(${status ?? "缺失"})不一致`);
    }
  }
}
