/** 从 Bun 解析出的文件反查发行包，拒绝跨树别名和混装。 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { OMP_MAIN_PACKAGE, OMP_REQUIRED_SUB_PACKAGES } from "../runtime-manifest.js";

const codingSubpaths = [
  "config/model-registry",
  "config/model-resolver",
  "config/settings",
  "sdk",
  "session/agent-session",
  "session/model-restore-error",
  "session/session-context",
  "session/session-loader",
  "session/session-manager",
  "session/session-paths",
];

/** 核验探针直接接点及本平台的依赖入口，返回实际 SDK 导出清单。 */
export async function inspectUpgradeResolution(tree: string) {
  const modules = join(realpathSync(tree), "node_modules");
  async function inspect(specifier: string, resolved: string) {
    const entry = realpathSync(resolved.startsWith("file:") ? fileURLToPath(resolved) : resolved);
    const name = specifier.split("/", 2).join("/");
    const expected = join(modules, name);
    const inside = relative(expected, entry);
    assert.ok(
      inside && !isAbsolute(inside) && inside !== ".." && !inside.startsWith(`..${sep}`),
      `${specifier} 解析到了预期依赖树之外：${entry}`,
    );
    // 从实际入口向上定位最近的清单；不能把同树另一份嵌套副本当作已装载包。
    for (let folder = dirname(entry); ; folder = dirname(folder)) {
      const file = Bun.file(join(folder, "package.json"));
      if (await file.exists()) {
        assert.equal(folder, expected, `${specifier} 解析到了嵌套包：${entry}`);
        const manifest = await file.json();
        assert.equal(manifest.name, name);
        return { entry, manifest };
      }
      assert.notEqual(folder, expected, `${specifier} 缺少实际发行包清单`);
    }
  }

  const root = await inspect(OMP_MAIN_PACKAGE, import.meta.resolve(OMP_MAIN_PACKAGE));
  const { version, exports } = root.manifest;
  const nativeLeaf = `@oh-my-pi/pi-natives-${process.platform}-${process.arch}`;
  for (const specifier of [
    ...codingSubpaths.map((path) => `${OMP_MAIN_PACKAGE}/${path}`),
    ...OMP_REQUIRED_SUB_PACKAGES,
    nativeLeaf,
  ]) {
    const { manifest } = await inspect(specifier, import.meta.resolve(specifier));
    assert.equal(manifest.version, version, `${specifier} 与实际 SDK 版本混装`);
  }
  return { version, entry: root.entry, subpaths: Object.keys(exports) };
}
