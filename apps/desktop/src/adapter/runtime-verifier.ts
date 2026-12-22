import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const BUNDLE_SCHEMA = 1 as const;
export const BUNDLE_MANIFEST = "bundle.json" as const;
const HASH_CHUNK_BYTES = 1024 * 1024;

export const RuntimeBundleFileEntrySchema = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
  sha256: z.string().min(1),
});

export const RuntimeBundleManifestSchema = z.object({
  schema: z.literal(BUNDLE_SCHEMA),
  ompVersion: z.string().min(1),
  ompCommit: z.string().min(1),
  forkCommit: z.string().min(1),
  forkPatchedFiles: z.array(z.string()),
  bunVersion: z.string().min(1),
  platform: z.string().min(1),
  entrypoint: z.string().min(1),
  conptyVersion: z.string().optional(),
  files: z.array(RuntimeBundleFileEntrySchema).min(1),
});

export type RuntimeBundleFileEntry = z.infer<typeof RuntimeBundleFileEntrySchema>;
export type RuntimeBundleManifest = z.infer<typeof RuntimeBundleManifestSchema>;

export type RuntimeVerifyErrorCode =
  | "missing-bundle-dir"
  | "missing-manifest"
  | "invalid-json"
  | "invalid-schema"
  | "invalid-manifest"
  | "version-mismatch"
  | "commit-mismatch"
  | "invalid-path"
  | "duplicate-path"
  | "symlink-forbidden"
  | "path-escape"
  | "missing-file"
  | "size-mismatch"
  | "sha256-mismatch"
  | "missing-entrypoint"
  | "missing-conpty"
  | "unlisted-file"
  | "io-error";

export interface VerifyRuntimeBundleOptions {
  expectedVersion?: string;
  expectedCommit?: string;
}

export interface RuntimeVerificationSuccess {
  ok: true;
  bundleDir: string;
  manifest: RuntimeBundleManifest;
  ompExePath: string;
  conptyDllPath: string;
  openConsolePath: string;
}

export interface RuntimeVerificationFailure {
  ok: false;
  code: RuntimeVerifyErrorCode;
  message: string;
}

export type RuntimeVerificationResult = RuntimeVerificationSuccess | RuntimeVerificationFailure;

function fail(code: RuntimeVerifyErrorCode, message: string): RuntimeVerificationFailure {
  return { ok: false, code, message };
}

function isValidBundleRelPath(raw: string): boolean {
  if (!raw || raw.includes("\\") || raw.includes("\0") || raw.startsWith("/") || raw.endsWith("/")) {
    return false;
  }
  if (raw === BUNDLE_MANIFEST) {
    return false;
  }
  const parts = raw.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return false;
  }
  return path.posix.normalize(raw) === raw;
}

function isPathInsideDir(rootDir: string, candidatePath: string): boolean {
  const relative = path.relative(rootDir, candidatePath);
  if (relative === "") {
    return false;
  }
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}

function hashFileStream(filePath: string): Promise<{ size: number; sha256: string }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let size = 0;
    const stream = fs.createReadStream(filePath, { highWaterMark: HASH_CHUNK_BYTES });
    stream.on("data", (chunk: string | Buffer) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buf.byteLength;
      hash.update(buf);
    });
    stream.on("error", reject);
    stream.on("end", () => {
      resolve({ size, sha256: hash.digest("hex") });
    });
  });
}

async function scanDirectoryFiles(
  rootReal: string,
  manifestPath: string,
): Promise<{ ok: true; files: Set<string> } | RuntimeVerificationFailure> {
  const actualFiles = new Set<string>();

  async function walk(currentDir: string, relPrefix: readonly string[]): Promise<RuntimeVerificationFailure | null> {
    const entries = await fsp.readdir(currentDir);
    for (const name of entries) {
      const fullPath = path.join(currentDir, name);
      if (relPrefix.length === 0 && fullPath === manifestPath) {
        continue;
      }

      const relParts = [...relPrefix, name];
      const relPosix = relParts.join("/");
      const stat = await fsp.lstat(fullPath);

      if (stat.isSymbolicLink()) {
        return fail("symlink-forbidden", `运行时目录包含禁止的符号链接：${relPosix}`);
      }
      if (stat.isDirectory()) {
        const subErr = await walk(fullPath, relParts);
        if (subErr !== null) {
          return subErr;
        }
      } else if (stat.isFile()) {
        actualFiles.add(relPosix);
      } else {
        return fail("io-error", `运行时目录包含不支持的文件类型：${relPosix}`);
      }
    }
    return null;
  }

  const walkErr = await walk(rootReal, []);
  if (walkErr !== null) {
    return walkErr;
  }
  return { ok: true, files: actualFiles };
}

export async function verifyRuntimeBundle(
  bundleDir: string,
  options?: VerifyRuntimeBundleOptions,
): Promise<RuntimeVerificationResult> {
  let rootReal: string;
  try {
    const dirStat = await fsp.stat(bundleDir);
    if (!dirStat.isDirectory()) {
      return fail("missing-bundle-dir", `运行时目录不是有效目录：${bundleDir}`);
    }
    rootReal = await fsp.realpath(bundleDir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return fail("missing-bundle-dir", `缺少运行时目录：${bundleDir}`);
    }
    return fail("io-error", `无法访问运行时目录：${bundleDir} (${String(err)})`);
  }

  const manifestPath = path.join(rootReal, BUNDLE_MANIFEST);
  let manifestStat: fs.Stats;
  try {
    manifestStat = await fsp.lstat(manifestPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return fail("missing-manifest", `缺少校验清单：${manifestPath}`);
    }
    return fail("io-error", `无法读取校验清单状态：${manifestPath} (${String(err)})`);
  }

  if (manifestStat.isSymbolicLink()) {
    return fail("symlink-forbidden", `校验清单禁止为符号链接：${manifestPath}`);
  }
  if (!manifestStat.isFile()) {
    return fail("missing-manifest", `校验清单不是常规文件：${manifestPath}`);
  }

  let rawJson: unknown;
  try {
    const content = await fsp.readFile(manifestPath, "utf8");
    rawJson = JSON.parse(content);
  } catch (err) {
    return fail("invalid-json", `bundle.json 解析失败：${err instanceof Error ? err.message : String(err)}`);
  }

  if (typeof rawJson !== "object" || rawJson === null || Array.isArray(rawJson)) {
    return fail("invalid-manifest", "bundle.json 顶层必须为 JSON 对象");
  }

  const rawRecord = rawJson as Record<string, unknown>;
  if ("schema" in rawRecord && rawRecord.schema !== BUNDLE_SCHEMA) {
    return fail("invalid-schema", `不支持的 bundle.json schema：${String(rawRecord.schema)}`);
  }

  const parsed = RuntimeBundleManifestSchema.safeParse(rawJson);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`);
    return fail("invalid-manifest", `bundle.json 结构无效：${details.join("; ")}`);
  }

  const manifest = parsed.data;

  if (options?.expectedVersion && manifest.ompVersion !== options.expectedVersion) {
    return fail(
      "version-mismatch",
      `OMP 版本不匹配：清单 ${manifest.ompVersion}，期望 ${options.expectedVersion}`,
    );
  }
  if (options?.expectedCommit && manifest.ompCommit !== options.expectedCommit) {
    return fail(
      "commit-mismatch",
      `OMP 提交不匹配：清单 ${manifest.ompCommit}，期望 ${options.expectedCommit}`,
    );
  }

  const expectedPaths = new Set<string>();

  for (const item of manifest.files) {
    if (!isValidBundleRelPath(item.path)) {
      return fail("invalid-path", `无效或越界的清单相对路径：${item.path}`);
    }
    if (expectedPaths.has(item.path)) {
      return fail("duplicate-path", `bundle.json 存在重复路径：${item.path}`);
    }
    expectedPaths.add(item.path);

    const targetPath = path.join(rootReal, ...item.path.split("/"));
    let targetStat: fs.Stats;
    try {
      targetStat = await fsp.lstat(targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        return fail("missing-file", `缺少运行时文件：${item.path}`);
      }
      return fail("io-error", `无法读取运行时文件状态：${item.path} (${String(err)})`);
    }

    if (targetStat.isSymbolicLink()) {
      return fail("symlink-forbidden", `禁止符号链接：${item.path}`);
    }
    if (!targetStat.isFile()) {
      return fail("missing-file", `运行时条目不是常规文件：${item.path}`);
    }

    let targetReal: string;
    try {
      targetReal = await fsp.realpath(targetPath);
    } catch (err) {
      return fail("io-error", `无法解析运行时文件真实路径：${item.path} (${String(err)})`);
    }

    if (!isPathInsideDir(rootReal, targetReal)) {
      return fail("path-escape", `路径逃逸出运行时目录：${item.path}`);
    }

    if (targetStat.size !== item.size) {
      return fail("size-mismatch", `文件大小不匹配：${item.path}（实际 ${targetStat.size}，期望 ${item.size}）`);
    }

    let actualSize: number;
    let actualSha: string;
    try {
      const hashed = await hashFileStream(targetReal);
      actualSize = hashed.size;
      actualSha = hashed.sha256;
    } catch (err) {
      return fail("io-error", `计算运行时文件 SHA-256 失败：${item.path} (${String(err)})`);
    }

    if (actualSize !== item.size) {
      return fail("size-mismatch", `文件大小不匹配：${item.path}（实际 ${actualSize}，期望 ${item.size}）`);
    }
    if (actualSha !== item.sha256.toLowerCase()) {
      return fail(
        "sha256-mismatch",
        `SHA-256 校验失败：${item.path}（实际 ${actualSha}，期望 ${item.sha256}）`,
      );
    }
  }

  if (!isValidBundleRelPath(manifest.entrypoint)) {
    return fail("invalid-path", `无效的 entrypoint 路径：${manifest.entrypoint}`);
  }
  if (!expectedPaths.has(manifest.entrypoint)) {
    return fail("missing-entrypoint", `entrypoint 不在 files 清单内：${manifest.entrypoint}`);
  }

  if (manifest.platform.startsWith("win32-")) {
    if (!manifest.conptyVersion || manifest.conptyVersion.trim().length === 0) {
      return fail("missing-conpty", "Windows 运行时清单缺少 conptyVersion");
    }
    for (const requiredConpty of ["conpty/conpty.dll", "conpty/OpenConsole.exe"]) {
      if (!expectedPaths.has(requiredConpty)) {
        return fail("missing-conpty", `Windows 运行时清单缺少官方 ConPTY 文件：${requiredConpty}`);
      }
    }
  }

  let scanned: { ok: true; files: Set<string> } | RuntimeVerificationFailure;
  try {
    scanned = await scanDirectoryFiles(rootReal, manifestPath);
  } catch (err) {
    return fail("io-error", `扫描运行时目录失败：${String(err)}`);
  }
  if (!scanned.ok) {
    return scanned;
  }

  const extras = [...scanned.files].filter((rel) => !expectedPaths.has(rel)).sort();
  if (extras.length > 0) {
    return fail("unlisted-file", `运行时目录包含未登记文件：${extras.slice(0, 8).join(", ")}`);
  }

  return {
    ok: true,
    bundleDir: rootReal,
    manifest,
    ompExePath: path.join(rootReal, ...manifest.entrypoint.split("/")),
    conptyDllPath: path.join(rootReal, "conpty", "conpty.dll"),
    openConsolePath: path.join(rootReal, "conpty", "OpenConsole.exe"),
  };
}
