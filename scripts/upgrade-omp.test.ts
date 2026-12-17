/** OMP 锁步升级工具核心逻辑单测（隔离临时目录，不触碰真实仓库）。 */
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  PATCH_LINE_LIMIT,
  applyUpgradePlan,
  assertAllowlistRefreshSafe,
  assertExactSemver,
  auditPatchContent,
  buildUpgradePlan,
  patchRelativePath,
} from "./upgrade-omp-lib.ts";

function makePatch(file: string, added: number, removed: number): string {
  return [
    `diff --git a/${file} b/${file}`,
    "index 1111111..2222222 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${removed} +1,${added} @@`,
    ...Array.from({ length: removed }, () => "-old"),
    ...Array.from({ length: added }, () => "+new"),
    "",
  ].join("\n");
}

async function createFixtureRepo(version = "19.6.1"): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-upgrade-test-"));
  await fs.mkdir(path.join(root, "packages", "worker"), { recursive: true });
  await fs.mkdir(path.join(root, "packages", "protocol", "src"), { recursive: true });
  await fs.mkdir(path.join(root, "patches"), { recursive: true });
  const patchRel = patchRelativePath(version);
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify(
      {
        name: "fixture",
        workspaces: ["packages/*"],
        patchedDependencies: { [`@oh-my-pi/pi-coding-agent@${version}`]: patchRel },
      },
      null,
      2,
    ),
  );
  await fs.writeFile(
    path.join(root, "packages", "worker", "package.json"),
    JSON.stringify(
      {
        name: "@fixture/worker",
        dependencies: {
          "@oh-my-pi/pi-coding-agent": version,
          "@oh-my-pi/pi-ai": version,
          "@oh-my-pi/pi-natives": version,
          yaml: "2.9.1",
        },
      },
      null,
      2,
    ),
  );
  await fs.writeFile(
    path.join(root, "packages", "protocol", "src", "capabilities.ts"),
    `export const LOCKED_OMP_VERSION = "${version}";\n`,
  );
  // 故意以 CRLF 写入以验证迁移时统一为 LF。
  await fs.writeFile(path.join(root, patchRel), makePatch("src/sdk.ts", 2, 1).replaceAll("\n", "\r\n"));
  return root;
}

describe("OMP 锁步升级核心库", () => {
  test("拒绝范围前缀和非法版本号", () => {
    expect(() => assertExactSemver("19.7.1")).not.toThrow();
    expect(() => assertExactSemver("19.7.1-canary.1")).not.toThrow();
    expect(() => assertExactSemver("^19.7.1")).toThrow("精确 semver");
    expect(() => assertExactSemver("~19.7.1")).toThrow("精确 semver");
    expect(() => assertExactSemver("latest")).toThrow("精确 semver");
  });

  test("补丁审计严格拦截 Rust、超 600 行和损坏分块", () => {
    const ok = auditPatchContent(makePatch("src/sdk.ts", 10, 5) + makePatch("package.json", 3, 0));
    expect(ok.totalChanged).toBe(18);
    expect(ok.files.map((f) => f.path)).toEqual(["src/sdk.ts", "package.json"]);

    expect(() => auditPatchContent(makePatch("src/lib.rs", 1, 0))).toThrow("禁止路径");
    expect(() => auditPatchContent(makePatch("src/sdk.ts", PATCH_LINE_LIMIT, 0))).toThrow("超出红线");
    expect(() => auditPatchContent(makePatch("src/sdk.ts", 2, 1).replace("+new\n", ""))).toThrow("未完整结束");
  });

  test("发现所有锁步包并阻断版本漂移", async () => {
    const root = await createFixtureRepo("19.6.1");
    try {
      const plan = await buildUpgradePlan(root, "19.7.1");
      expect(plan.fromVersion).toBe("19.6.1");
      expect(plan.toVersion).toBe("19.7.1");
      expect(plan.manifests.map((m) => m.packageName)).toEqual([
        "@oh-my-pi/pi-ai",
        "@oh-my-pi/pi-coding-agent",
        "@oh-my-pi/pi-natives",
      ]);
      expect(plan.oldPatchPath).toBe(patchRelativePath("19.6.1"));
      expect(plan.newPatchPath).toBe(patchRelativePath("19.7.1"));
      expect(plan.updateProtocolVersion).toBe(true);

      // 制造单包漂移应立即报错
      const workerPkgPath = path.join(root, "packages", "worker", "package.json");
      const workerPkg = JSON.parse(await fs.readFile(workerPkgPath, "utf-8"));
      workerPkg.dependencies["@oh-my-pi/pi-ai"] = "19.6.0";
      await fs.writeFile(workerPkgPath, JSON.stringify(workerPkg, null, 2));
      await expect(buildUpgradePlan(root, "19.7.1")).rejects.toThrow("未锁步");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test("applyUpgradePlan 同步更新 manifest、补丁文件名（规范化 LF）与协议版本常量", async () => {
    const root = await createFixtureRepo("19.6.1");
    try {
      const plan = await buildUpgradePlan(root, "19.7.1");
      await applyUpgradePlan(root, plan);

      const workerPkg = JSON.parse(await fs.readFile(path.join(root, "packages", "worker", "package.json"), "utf-8"));
      expect(workerPkg.dependencies).toEqual({
        "@oh-my-pi/pi-coding-agent": "19.7.1",
        "@oh-my-pi/pi-ai": "19.7.1",
        "@oh-my-pi/pi-natives": "19.7.1",
        yaml: "2.9.1",
      });

      const rootPkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf-8"));
      expect(rootPkg.patchedDependencies).toEqual({
        "@oh-my-pi/pi-coding-agent@19.7.1": patchRelativePath("19.7.1"),
      });

      await expect(fs.access(path.join(root, patchRelativePath("19.6.1")))).rejects.toThrow();
      const migratedPatch = await fs.readFile(path.join(root, patchRelativePath("19.7.1")), "utf-8");
      expect(migratedPatch).not.toContain("\r\n");

      const caps = await fs.readFile(path.join(root, "packages", "protocol", "src", "capabilities.ts"), "utf-8");
      expect(caps).toContain('LOCKED_OMP_VERSION = "19.7.1"');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test("清单刷新守卫拒绝未分类选择器与超红线补丁", () => {
    expect(() =>
      assertAllowlistRefreshSafe(
        { __omp_worker_a: "existing", __omp_worker_b: "excluded" },
        ["__omp_worker_a", "__omp_worker_b"],
        { __omp_worker_a: { status: "dispatched" }, __omp_worker_b: { status: "excluded" } },
        280,
      ),
    ).not.toThrow();

    expect(() =>
      assertAllowlistRefreshSafe(
        { __omp_worker_a: "existing" },
        ["__omp_worker_a", "__omp_worker_new"],
        { __omp_worker_a: { status: "dispatched" }, __omp_worker_new: { status: "dispatched" } },
        280,
      ),
    ).toThrow("未分类的内部选择器 __omp_worker_new");

    expect(() =>
      assertAllowlistRefreshSafe(
        { __omp_worker_a: "excluded" },
        ["__omp_worker_a"],
        { __omp_worker_a: { status: "dispatched" } },
        280,
      ),
    ).toThrow("不一致");

    expect(() =>
      assertAllowlistRefreshSafe(
        { __omp_worker_a: "existing" },
        ["__omp_worker_a"],
        { __omp_worker_a: { status: "dispatched" } },
        PATCH_LINE_LIMIT,
      ),
    ).toThrow("未少于 600 行");
  });
});
