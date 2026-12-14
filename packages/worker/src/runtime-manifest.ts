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

const REQUIRED_PACKAGES = [OMP_MAIN_PACKAGE, ...OMP_REQUIRED_SUB_PACKAGES, OMP_PRIMARY_NATIVE_LEAF];
const NATIVE_LEAF_NAMES = new Set<string>(OMP_ALL_NATIVE_LEAVES);
const DEPENDENCY_SECTIONS = [
  "dependencies",
  "optionalDependencies",
  "devDependencies",
  "peerDependencies",
] as const;
const MIN_BUN_VERSION_PARTS = MANAGED_BUN_MIN_VERSION.split(".").map(Number);
const SEMVER_CORE = String.raw`(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)`;
const SEMVER_LABELS = String.raw`[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*`;
const SEMVER = new RegExp(`^${SEMVER_CORE}(?:-(${SEMVER_LABELS}))?(?:\\+${SEMVER_LABELS})?$`);

/** 受管 Bun 轨的依赖清单。 */
export interface ManagedRuntimeManifest {
  /** 清单中的必装依赖。 */
  dependencies?: Readonly<Record<string, string>>;
  /** 清单中的可选依赖，可以包含非首发平台的原生叶子包。 */
  optionalDependencies?: Readonly<Record<string, string>>;
  /** 清单中的开发依赖，不允许声明 OMP 包。 */
  devDependencies?: Readonly<Record<string, string>>;
  /** 清单中的对等依赖，不允许声明 OMP 包。 */
  peerDependencies?: Readonly<Record<string, string>>;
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
    | "invalid_package_version"
    | "duplicate_package"
    | "disallowed_dependency_section"
    | "disallowed_package_alias"
    | "invalid_target_native_leaf";
  /** 面向用户的诊断说明。 */
  message: string;
  /** 需要满足的版本、清单约束或目标平台白名单。 */
  expected: string;
  /** 实际版本、依赖段、别名声明或目标包；缺少必需包时为空值。 */
  actual: string | null;
  /** 发生依赖校验错误的包名。 */
  packageName?: string;
}

/** 返回通过结果或校验到的首个错误。 */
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

function parseNpmAlias(spec: string): { packageName: string; version: string } | undefined {
  if (!spec.startsWith("npm:") || spec.length === 4) return;
  // 跳过包名开头可能存在的作用域标记，再查找版本分隔符。
  const versionSeparator = spec.indexOf("@", 5);
  return versionSeparator === -1
    ? { packageName: spec.slice(4), version: "" }
    : { packageName: spec.slice(4, versionSeparator), version: spec.slice(versionSeparator + 1) };
}

function checkDependencySection(
  section: (typeof DEPENDENCY_SECTIONS)[number],
  { [section]: packages, dependencies }: ManagedRuntimeManifest,
): ManagedRuntimeManifestError | undefined {
  if (!packages) return;
  for (const [packageName, version] of Object.entries(packages)) {
    const direct = packageName.startsWith("@oh-my-pi/");
    const alias = parseNpmAlias(version);
    const aliasTarget = alias?.packageName.startsWith("@oh-my-pi/") ? alias.packageName : undefined;
    if (!direct && !aliasTarget) continue;
    if (section === "devDependencies" || section === "peerDependencies") {
      const ompPackage = aliasTarget ?? packageName;
      return {
        code: "disallowed_dependency_section",
        packageName: ompPackage,
        expected: "dependencies 或 optionalDependencies",
        actual: section,
        message: `受管清单不得在 ${section} 声明 ${ompPackage}`,
      };
    }
    if (aliasTarget) {
      return {
        code: "disallowed_package_alias",
        packageName: aliasTarget,
        expected: `${aliasTarget}@${PINNED_OMP_VERSION}`,
        actual: version,
        message: `受管清单不得在 ${section} 通过别名 ${packageName} 声明 ${aliasTarget}`,
      };
    }
    if (
      section === "optionalDependencies" &&
      dependencies &&
      Object.hasOwn(dependencies, packageName)
    ) {
      return {
        code: "duplicate_package",
        packageName,
        expected: "仅在一个依赖段声明",
        actual: "dependencies 和 optionalDependencies",
        message: `受管清单不得重复声明 ${packageName}`,
      };
    }
    if (version !== PINNED_OMP_VERSION) {
      return {
        code: "invalid_package_version",
        packageName,
        expected: PINNED_OMP_VERSION,
        actual: version,
        message: `受管清单中的 ${packageName} 必须精确锁定为 ${PINNED_OMP_VERSION}`,
      };
    }
  }
}

function missingPackage(
  packageName: string,
  sectionDescription: string,
): ManagedRuntimeManifestResult {
  return {
    ok: false,
    error: {
      code: "missing_package",
      packageName,
      expected: PINNED_OMP_VERSION,
      actual: null,
      message: `受管清单的 ${sectionDescription} 缺少必需包 ${packageName}`,
    },
  };
}

/** 校验受管 Bun 的 SemVer 下限、OMP 依赖声明与目标平台原生叶子包。 */
export function validateManagedRuntimeManifest({
  bunVersion,
  manifest,
  targetNativeLeaf = OMP_PRIMARY_NATIVE_LEAF,
}: ManagedRuntimeManifestInput): ManagedRuntimeManifestResult {
  const bunError = validateBunVersion(bunVersion);
  if (bunError) return { ok: false, error: bunError };
  if (!NATIVE_LEAF_NAMES.has(targetNativeLeaf)) {
    return {
      ok: false,
      error: {
        code: "invalid_target_native_leaf",
        packageName: targetNativeLeaf,
        expected: OMP_ALL_NATIVE_LEAVES.join(", "),
        actual: targetNativeLeaf,
        message: `受管清单的目标平台原生叶子包不受支持：${targetNativeLeaf}`,
      },
    };
  }

  for (const section of DEPENDENCY_SECTIONS) {
    const error = checkDependencySection(section, manifest);
    if (error) return { ok: false, error };
  }

  const { dependencies = {}, optionalDependencies } = manifest;
  for (const packageName of REQUIRED_PACKAGES) {
    if (!Object.hasOwn(dependencies, packageName)) {
      return missingPackage(packageName, "dependencies");
    }
  }
  if (
    targetNativeLeaf !== OMP_PRIMARY_NATIVE_LEAF &&
    !Object.hasOwn(dependencies, targetNativeLeaf) &&
    (!optionalDependencies || !Object.hasOwn(optionalDependencies, targetNativeLeaf))
  ) {
    return missingPackage(targetNativeLeaf, "dependencies 与 optionalDependencies");
  }
  return { ok: true };
}
