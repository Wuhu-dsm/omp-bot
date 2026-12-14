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

const manifest: ManagedRuntimeManifest &
  Required<Pick<ManagedRuntimeManifest, "dependencies" | "optionalDependencies">> = JSON.parse(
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
    new URL("../../../../docs/codespec/specs/v19.6.1-golden-snapshot.json", import.meta.url),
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

  it.each(["19.6.0", "19.6.2", "^19.6.1", "~19.6.1", "*", "latest"])(
    "拒绝未精确锁定的 OMP 版本 %s",
    (version) => {
      const dependencies = { ...manifest.dependencies, [OMP_MAIN_PACKAGE]: version };
      expect(validateManagedRuntimeManifest({ bunVersion, manifest: { dependencies } })).toEqual({
        ok: false,
        error: {
          code: "invalid_package_version",
          packageName: OMP_MAIN_PACKAGE,
          expected: "19.6.1",
          actual: version,
          message: `受管清单中的 ${OMP_MAIN_PACKAGE} 必须精确锁定为 19.6.1`,
        },
      });
    },
  );

  it.each([OMP_MAIN_PACKAGE, "@oh-my-pi/pi-wire", OMP_PRIMARY_NATIVE_LEAF])(
    "必需包 %s 不可改为可选依赖",
    (name) => {
      const dependencies = { ...manifest.dependencies };
      const optionalDependencies = { ...manifest.optionalDependencies, [name]: PINNED_OMP_VERSION };
      delete dependencies[name];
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
          expected: "19.6.1",
          actual: null,
          message: `受管清单的 dependencies 缺少必需包 ${name}`,
        },
      });
    },
  );

  it("即使两个版本相同，也不允许重复声明同一个 OMP 包", () => {
    const optionalDependencies = {
      ...manifest.optionalDependencies,
      [OMP_PRIMARY_NATIVE_LEAF]: PINNED_OMP_VERSION,
    };
    expect(
      validateManagedRuntimeManifest({
        bunVersion,
        manifest: { ...manifest, optionalDependencies },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "duplicate_package", packageName: OMP_PRIMARY_NATIVE_LEAF },
    });
  });

  it.each([
    ["devDependencies", "^19.6.1"],
    ["peerDependencies", "^19.6.1"],
    ["devDependencies", "19.6.1"],
    ["peerDependencies", "19.6.1"],
  ])("拒绝在 %s 声明 OMP 包，不论版本为 %s", (section, version) => {
    expect(
      validateManagedRuntimeManifest({
        bunVersion,
        manifest: { ...manifest, [section]: { [OMP_MAIN_PACKAGE]: version } },
      }),
    ).toMatchObject({
      ok: false,
      error: {
        code: "disallowed_dependency_section",
        packageName: OMP_MAIN_PACKAGE,
        actual: section,
      },
    });
  });

  it.each([
    ["devDependencies", "npm:@oh-my-pi/pi-ai@latest", "disallowed_dependency_section"],
    ["peerDependencies", "npm:@oh-my-pi/pi-ai", "disallowed_dependency_section"],
    ["dependencies", "npm:@oh-my-pi/pi-ai@19.6.1", "disallowed_package_alias"],
    ["optionalDependencies", "npm:@oh-my-pi/pi-ai", "disallowed_package_alias"],
  ] as const)("拒绝在 %s 中通过非 OMP 键声明别名 %s", (section, spec, code) => {
    expect(
      validateManagedRuntimeManifest({
        bunVersion,
        manifest: { ...manifest, [section]: { ...manifest[section], sdk: spec } },
      }),
    ).toMatchObject({
      ok: false,
      error: { code, packageName: "@oh-my-pi/pi-ai" },
    });
  });

  it.each(["npm:unrelated@latest", "npm:@other-scope/pi-ai@19.6.0"])(
    "接受不指向 OMP 的别名 %s",
    (spec) => {
      expect(
        validateManagedRuntimeManifest({
          bunVersion,
          manifest: { ...manifest, devDependencies: { sdk: spec } },
        }),
      ).toEqual({ ok: true });
    },
  );

  it.each([OMP_MAIN_PACKAGE, "@oh-my-pi/pi-natives-other", "unrelated-package"])(
    "拒绝不在原生叶子包白名单中的目标 %s",
    (targetNativeLeaf) => {
      expect(
        validateManagedRuntimeManifest({ bunVersion, manifest, targetNativeLeaf }),
      ).toMatchObject({
        ok: false,
        error: { code: "invalid_target_native_leaf", actual: targetNativeLeaf },
      });
    },
  );

  it("非首发目标允许从可选依赖移入必装依赖，但仍须锁定精确版本", () => {
    const targetNativeLeaf = "@oh-my-pi/pi-natives-darwin-arm64";
    const optionalDependencies = { ...manifest.optionalDependencies };
    delete optionalDependencies[targetNativeLeaf];
    const check = (version: string) =>
      validateManagedRuntimeManifest({
        bunVersion,
        manifest: {
          dependencies: { ...manifest.dependencies, [targetNativeLeaf]: version },
          optionalDependencies,
        },
        targetNativeLeaf,
      });
    expect(check("19.6.1")).toEqual({ ok: true });
    expect(check("^19.6.1")).toMatchObject({
      ok: false,
      error: { code: "invalid_package_version", packageName: targetNativeLeaf },
    });
  });

  it("遗漏非首发平台包时，只有将它指定为目标才不通过", () => {
    const targetNativeLeaf = "@oh-my-pi/pi-natives-darwin-arm64";
    const optionalDependencies = { ...manifest.optionalDependencies };
    delete optionalDependencies[targetNativeLeaf];
    const input = { bunVersion, manifest: { ...manifest, optionalDependencies } };
    expect(validateManagedRuntimeManifest(input)).toEqual({ ok: true });
    expect(validateManagedRuntimeManifest({ ...input, targetNativeLeaf })).toMatchObject({
      ok: false,
      error: { code: "missing_package", packageName: targetNativeLeaf },
    });
  });
});
