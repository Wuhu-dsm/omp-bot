/** 仅从受管目录核验运行时；预检完成前不得求值任何上游模块。 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRecord } from "@omp-bot/contracts";
import {
  type ManagedRuntimeManifest,
  OMP_MAIN_PACKAGE,
  OMP_PRIMARY_NATIVE_LEAF,
  OMP_REQUIRED_SUB_PACKAGES,
  PINNED_OMP_VERSION,
  validateManagedRuntimeManifest,
} from "./runtime-manifest.js";

/** 源码和预打包入口都在距仓库根三层的位置。 */
export const runtimeRoot = resolve(import.meta.dir, "../../../runtime/bun-worker");

/** 清单锁定不等于磁盘实际装载版本；两者都须满足基线。 */
export function checkRuntime(): void {
  const manifest: ManagedRuntimeManifest = JSON.parse(
    readFileSync(resolve(runtimeRoot, "package.json"), "utf8"),
  );
  const result = validateManagedRuntimeManifest({ bunVersion: Bun.version, manifest });
  if (!result.ok) throw new Error(result.error.message);
  for (const name of [OMP_MAIN_PACKAGE, ...OMP_REQUIRED_SUB_PACKAGES, OMP_PRIMARY_NATIVE_LEAF]) {
    const path = resolve(runtimeRoot, "node_modules", name, "package.json");
    const pkg: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(pkg) || pkg.name !== name || pkg.version !== PINNED_OMP_VERSION) {
      throw new Error(`受管依赖版本不符：${name}`);
    }
  }
}
