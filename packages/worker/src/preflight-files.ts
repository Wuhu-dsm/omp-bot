/** 预检只沿本地普通目录读取实际配置，不跟随链接或重解析到别处。 */
import { type BigIntStats, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative } from "node:path";
import { decodeConfig } from "./preflight-format.js";

function optionalStat(file: string): BigIntStats | undefined {
  try {
    return lstatSync(file, { bigint: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw new Error("无法读取文件或目录状态");
  }
}

/** 核对所有存在的祖先，避免把悬空的链接误判为未安装。 */
export function configDirectoryExists(directory: string): boolean {
  const existing = existingDirectoryAncestor(directory);
  if (existing && relative(existing, realpathSync.native(existing)) !== "") {
    throw new Error("配置目录被重定向");
  }
  return existing === directory;
}

function existingDirectoryAncestor(directory: string): string | undefined {
  const parent = dirname(directory);
  const ancestor = parent === directory ? undefined : existingDirectoryAncestor(parent);
  if (parent !== directory && ancestor !== parent) return ancestor;
  const stat = optionalStat(directory);
  if (!stat) return ancestor;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("配置目录被重定向或不是目录");
  return directory;
}

/** 仅接受普通单链接文件，包括数据库附属文件。 */
export function configFileStat(file: string): BigIntStats | undefined {
  const stat = optionalStat(file);
  if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n)) {
    throw new Error("配置目标被重定向或不是普通文件");
  }
  return stat;
}

/** 使用 UTF-8 严格解码，缺失是唯一允许忽略的读取情形。 */
export function readConfigText(file: string): string | undefined {
  if (!configFileStat(file)) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(file);
  } catch {
    throw new Error("无法读取配置文件");
  }
  return decodeConfig(bytes);
}

/** 比较两次观测是否属于同一份未发生变化的文件。 */
export function sameFileGeneration(
  a: BigIntStats | undefined,
  b: BigIntStats | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}
