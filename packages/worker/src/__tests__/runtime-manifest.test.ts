import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ManagedRuntimeManifest } from "../runtime-manifest.js";
import {
  MANAGED_BUN_MIN_VERSION,
  OMP_ALL_NATIVE_LEAVES,
  OMP_MAIN_PACKAGE,
  OMP_PRIMARY_NATIVE_LEAF,
  OMP_REQUIRED_SUB_PACKAGES,
  PINNED_OMP_VERSION,
  validateManagedRuntimeManifest,
} from "../runtime-manifest.js";

const manifest: Required<ManagedRuntimeManifest> = JSON.parse(
  readFileSync(new URL("../../../../runtime/bun-worker/package.json", import.meta.url), "utf8"),
);
const golden: {
  pinnedPackages: {
    managedBunMinVersion: string;
    verifiedBunVersion: string;
    ompVersion: string;
    mainPackage: string;
    subPackages: string[];
    nativeLeafPackages: { primary: string; allPlatforms: string[] };
  };
} = JSON.parse(
  readFileSync(
    new URL("../../../../docs/codespec/specs/v19.6.0-golden-snapshot.json", import.meta.url),
    "utf8",
  ),
);
const baseline = golden.pinnedPackages;
const bunVersion = baseline.verifiedBunVersion;

describe("validateManagedRuntimeManifest", () => {
  it("精确采用黄金快照中的版本与包名", () => {
    expect(MANAGED_BUN_MIN_VERSION).toBe(baseline.managedBunMinVersion);
    expect(PINNED_OMP_VERSION).toBe(baseline.ompVersion);
    expect(OMP_MAIN_PACKAGE).toBe(baseline.mainPackage);
    expect(OMP_REQUIRED_SUB_PACKAGES).toEqual(baseline.subPackages);
    expect(OMP_PRIMARY_NATIVE_LEAF).toBe(baseline.nativeLeafPackages.primary);
    expect(OMP_ALL_NATIVE_LEAVES).toEqual(baseline.nativeLeafPackages.allPlatforms);
  });

  it.each(baseline.nativeLeafPackages.allPlatforms)("真实清单支持目标平台包 %s", (target) => {
    expect(
      validateManagedRuntimeManifest({ bunVersion, manifest, targetNativeLeaf: target }),
    ).toEqual({ ok: true });
  });

  it.each(["1.4.4", "1.4.4+release.001", "1.4.5-rc.1", "1.10.0", "2.0.0"])(
    "接受不低于下限的 Bun 版本 %s",
    (version) => {
      expect(validateManagedRuntimeManifest({ bunVersion: version, manifest })).toEqual({
        ok: true,
      });
    },
  );

  it.each(["1.4.3", "1.3.99", "1.4.4-rc.1"])("拒绝低于下限的 Bun 版本 %s", (version) => {
    expect(validateManagedRuntimeManifest({ bunVersion: version, manifest })).toEqual({
      ok: false,
      error: {
        code: "bun_version_too_low",
        expected: ">=1.4.4",
        actual: version,
        message: "受管 Bun 版本不得低于 1.4.4",
      },
    });
  });

  it.each(["1.4", "1.04.4", "1.4.4-rc.01", "1.4.4+build_id"])(
    "拒绝非 SemVer 的 Bun 版本 %s",
    (version) => {
      expect(validateManagedRuntimeManifest({ bunVersion: version, manifest })).toMatchObject({
        ok: false,
        error: { code: "invalid_bun_version", actual: version },
      });
    },
  );

  it.each(["19.6.1", "^19.6.0", "~19.6.0", "*", "latest"])(
    "拒绝未精确锁定的 OMP 版本 %s",
    (version) => {
      const dependencies = { ...manifest.dependencies, [OMP_MAIN_PACKAGE]: version };
      expect(validateManagedRuntimeManifest({ bunVersion, manifest: { dependencies } })).toEqual({
        ok: false,
        error: {
          code: "invalid_package_version",
          packageName: OMP_MAIN_PACKAGE,
          expected: "19.6.0",
          actual: version,
          message: `受管清单中的 ${OMP_MAIN_PACKAGE} 必须精确锁定为 19.6.0`,
        },
      });
    },
  );

  it.each(["@oh-my-pi/pi-wire", OMP_PRIMARY_NATIVE_LEAF])("诊断缺失的必需包 %s", (name) => {
    const dependencies = { ...manifest.dependencies };
    const optionalDependencies = { ...manifest.optionalDependencies };
    delete dependencies[name];
    delete optionalDependencies[name];
    expect(
      validateManagedRuntimeManifest({
        bunVersion,
        manifest: { dependencies, optionalDependencies },
      }),
    ).toEqual({
      ok: false,
      error: {
        code: "missing_package",
        packageName: name,
        expected: "19.6.0",
        actual: null,
        message: `受管清单缺少必需包 ${name}`,
      },
    });
  });

  it("可选依赖中的浮动声明不能被同名精确声明掩盖", () => {
    const optionalDependencies = {
      ...manifest.optionalDependencies,
      [OMP_PRIMARY_NATIVE_LEAF]: "^19.6.0",
    };
    expect(
      validateManagedRuntimeManifest({
        bunVersion,
        manifest: { ...manifest, optionalDependencies },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "invalid_package_version", packageName: OMP_PRIMARY_NATIVE_LEAF },
    });
  });
});
