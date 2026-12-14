/** 受管 Bun 的最低版本。 */
export const MANAGED_BUN_MIN_VERSION = "1.4.4";
/** 受管 OMP 依赖统一锁定的版本。 */
export const PINNED_OMP_VERSION = "19.6.0";
/** OMP SDK 主包。 */
export const OMP_MAIN_PACKAGE = "@oh-my-pi/pi-coding-agent";
/** 黄金快照中的全部同版本子包。 */
export const OMP_REQUIRED_SUB_PACKAGES = [
  "@oh-my-pi/omp-stats",
  "@oh-my-pi/omptype",
  "@oh-my-pi/pi-agent-core",
  "@oh-my-pi/pi-ai",
  "@oh-my-pi/pi-catalog",
  "@oh-my-pi/pi-mnemopi",
  "@oh-my-pi/pi-natives",
  "@oh-my-pi/pi-tui",
  "@oh-my-pi/pi-utils",
  "@oh-my-pi/pi-wire",
  "@oh-my-pi/snapcompact",
] as const;
/** 首发平台的原生叶子包。 */
export const OMP_PRIMARY_NATIVE_LEAF = "@oh-my-pi/pi-natives-win32-x64";
/** 黄金快照中的全部平台原生叶子包。 */
export const OMP_ALL_NATIVE_LEAVES = [
  OMP_PRIMARY_NATIVE_LEAF,
  "@oh-my-pi/pi-natives-win32-arm64",
  "@oh-my-pi/pi-natives-darwin-arm64",
  "@oh-my-pi/pi-natives-darwin-x64",
  "@oh-my-pi/pi-natives-linux-x64",
  "@oh-my-pi/pi-natives-linux-arm64",
] as const;

const REQUIRED_PACKAGES = [OMP_MAIN_PACKAGE, ...OMP_REQUIRED_SUB_PACKAGES];
const MIN_BUN_VERSION_PARTS = MANAGED_BUN_MIN_VERSION.split(".").map(Number);
const SEMVER_CORE = String.raw`(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)`;
const SEMVER_LABELS = String.raw`[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*`;
const SEMVER = new RegExp(`^${SEMVER_CORE}(?:-(${SEMVER_LABELS}))?(?:\\+${SEMVER_LABELS})?$`);

/** 受管 Bun 轨的依赖清单。 */
export interface ManagedRuntimeManifest {
  /** 清单中的必装依赖。 */
  dependencies?: Readonly<Record<string, string>>;
  /** 清单中的可选依赖，包含各平台原生叶子包。 */
  optionalDependencies?: Readonly<Record<string, string>>;
}

/** 受管运行时校验输入。 */
export interface ManagedRuntimeManifestInput {
  /** 待启动的受管 Bun 版本。 */
  bunVersion: string;
  /** 待校验的独立 Bun 轨清单。 */
  manifest: ManagedRuntimeManifest;
  /** 目标平台原生叶子包，省略时使用首发平台。 */
  targetNativeLeaf?: string;
}

/** 受管运行时不满足锁定基线时的诊断。 */
export interface ManagedRuntimeManifestError {
  /** 可编程判断的失败原因。 */
  code:
    | "invalid_bun_version"
    | "bun_version_too_low"
    | "missing_package"
    | "invalid_package_version";
  /** 面向用户的诊断说明。 */
  message: string;
  /** 需要满足的版本或精确锁定值。 */
  expected: string;
  /** 实测版本，缺少必需包时为空值。 */
  actual: string | null;
  /** 发生依赖校验错误的包名。 */
  packageName?: string;
}

/** 仅返回按 Bun 版本、必需包、目标叶子包顺序遇到的首个错误。 */
export type ManagedRuntimeManifestResult =
  | {
      /** 校验已通过。 */
      ok: true;
    }
  | {
      /** 校验未通过。 */
      ok: false;
      /** 导致拒绝的结构化诊断。 */
      error: ManagedRuntimeManifestError;
    };

function validateBunVersion(actual: string): ManagedRuntimeManifestError | undefined {
  const expected = `>=${MANAGED_BUN_MIN_VERSION}`;
  const version = SEMVER.exec(actual);
  const prerelease = version?.[4];
  if (!version || /(?:^|\.)0\d+(?:\.|$)/.test(prerelease ?? "")) {
    return { code: "invalid_bun_version", expected, actual, message: "受管 Bun 版本格式无效" };
  }

  let order = 0;
  for (const [index, minimum] of MIN_BUN_VERSION_PARTS.entries()) {
    order = Number(version[index + 1]) - minimum;
    if (order !== 0) break;
  }
  if (order < 0 || (order === 0 && prerelease !== undefined)) {
    return {
      code: "bun_version_too_low",
      expected,
      actual,
      message: `受管 Bun 版本不得低于 ${MANAGED_BUN_MIN_VERSION}`,
    };
  }
}

function validatePackageVersion(
  { dependencies, optionalDependencies }: ManagedRuntimeManifest,
  packageName: string,
): ManagedRuntimeManifestError | undefined {
  const expected = PINNED_OMP_VERSION;
  const required = dependencies?.[packageName];
  const optional = optionalDependencies?.[packageName];
  if (required === undefined && optional === undefined) {
    return {
      code: "missing_package",
      packageName,
      expected,
      actual: null,
      message: `受管清单缺少必需包 ${packageName}`,
    };
  }

  const mismatch = required !== undefined && required !== expected ? required : optional;
  if (mismatch !== undefined && mismatch !== expected) {
    return {
      code: "invalid_package_version",
      packageName,
      expected,
      actual: mismatch,
      message: `受管清单中的 ${packageName} 必须精确锁定为 ${expected}`,
    };
  }
}

/** 校验受管 Bun 的 SemVer 下限以及 OMP 必需依赖的精确版本。 */
export function validateManagedRuntimeManifest({
  bunVersion,
  manifest,
  targetNativeLeaf = OMP_PRIMARY_NATIVE_LEAF,
}: ManagedRuntimeManifestInput): ManagedRuntimeManifestResult {
  const bunError = validateBunVersion(bunVersion);
  if (bunError) return { ok: false, error: bunError };
  for (const packageName of REQUIRED_PACKAGES) {
    const error = validatePackageVersion(manifest, packageName);
    if (error) return { ok: false, error };
  }
  const leafError = validatePackageVersion(manifest, targetNativeLeaf);
  return leafError ? { ok: false, error: leafError } : { ok: true };
}
