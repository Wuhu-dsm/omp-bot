import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error Node CLI 源文件未生成声明文件。
import { runBoundaryChecks } from "../check-boundaries.mjs";

const snapshotFile = "docs/codespec/specs/v19.6.0-golden-snapshot.json";
const golden = readFileSync(path.resolve(snapshotFile), "utf8");
const { pinnedPackages: pins } = JSON.parse(golden) as {
  pinnedPackages: {
    /** SDK 主包名。 */
    mainPackage: string;
    /** 与主包同版本的子包。 */
    subPackages: string[];
    /** 原生平台依赖。 */
    nativeLeafPackages: {
      /** 主发布平台依赖。 */
      primary: string;
      /** 全部平台依赖。 */
      allPlatforms: string[];
    };
  };
};
const runtime = "runtime/bun-worker/package.json";
const contracts = "packages/contracts/src/index.ts";
const preload = "apps/desktop/src/preload/index.ts";
const allPackages = [
  "packages/contracts",
  "packages/daemon",
  "packages/worker",
  "apps/web",
  "apps/desktop",
];
const config = { compilerOptions: { module: "ESNext", moduleResolution: "Bundler" } };
const tempParent = path.resolve("attachments/.tmp");
let root: string;

function text(file: string, contents: string): void {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

function json(file: string, contents: unknown): void {
  text(file, JSON.stringify(contents));
}

function runtimeManifest() {
  return {
    dependencies: Object.fromEntries(
      [pins.mainPackage, ...pins.subPackages, pins.nativeLeafPackages.primary].map((name) => [
        name,
        "19.6.0",
      ]),
    ),
    optionalDependencies: Object.fromEntries(
      pins.nativeLeafPackages.allPlatforms
        .filter((name) => name !== pins.nativeLeafPackages.primary)
        .map((name) => [name, "19.6.0"]),
    ),
  };
}

describe("静态工作区边界", () => {
  beforeEach(() => {
    mkdirSync(tempParent, { recursive: true });
    root = mkdtempSync(path.join(tempParent, "boundaries-"));
    json("package.json", { type: "module", private: true });
    text(snapshotFile, golden);
    json(runtime, runtimeManifest());
    for (const dir of allPackages) {
      const name = path.basename(dir);
      json(`${dir}/package.json`, {
        name: `@omp-bot/${name}`,
        type: "module",
        exports: { ".": { types: "./src/index.ts", default: "./src/index.ts" } },
        dependencies: name === "contracts" ? {} : { "@omp-bot/contracts": "workspace:*" },
      });
      json(`${dir}/tsconfig.json`, config);
      text(`${dir}/src/index.ts`, "export const name = 'sample';\n");
    }
    text(contracts, 'export { value } from "./value.js";\n');
    text(
      "packages/contracts/src/value.ts",
      [
        "export interface Example {",
        "  /** 契约值。 */",
        "  value: string;",
        "}",
        'export const value: Example = { value: "ok" };',
        "",
      ].join("\n"),
    );
    text(preload, 'import { value } from "@omp-bot/contracts";\nexport { value };\n');
  });

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function check() {
    return runBoundaryChecks({ rootDir: root, goldenSnapshotPath: snapshotFile });
  }

  it("解析完整合法工作区且 CLI 正常退出", () => {
    const result = check();
    expect(result).toMatchObject({ ok: true, violations: [] });
    expect(result.parsedSourceFiles).toBeGreaterThan(0);
    const cli = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../check-boundaries.mjs", import.meta.url))],
      { cwd: root, encoding: "utf8" },
    );
    expect(cli.status).toBe(0);
    expect(cli.stderr).toBe("");
    expect(cli.stdout).toMatch(/已解析源码文件: [1-9]\d*/);
  });

  it("仅允许 Worker 源码用不同导入形式引用 SDK", () => {
    const source = [
      `import "${pins.mainPackage}";`,
      `void import("${pins.mainPackage}");`,
      `export * from "${pins.mainPackage}";`,
      `require("${pins.mainPackage}");`,
    ].join("\n");
    const daemon = "packages/daemon/src/index.ts";
    text(daemon, source);
    text("packages/worker/src/index.ts", source);
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.violations).toMatchObject(
      [1, 2, 3, 4].map((line) => ({ rule: "sdk-isolation", file: daemon, line })),
    );
  });

  it("检查根及子包清单中的每种依赖段", () => {
    const worker = "packages/worker/package.json";
    json(worker, {
      name: "@omp-bot/worker",
      dependencies: { [pins.mainPackage]: "19.6.0" },
      devDependencies: { [pins.mainPackage]: "19.6.0" },
      peerDependencies: { [pins.mainPackage]: "19.6.0" },
    });
    json("package.json", { optionalDependencies: { [pins.mainPackage]: "19.6.0" } });
    expect(check().violations).toMatchObject([
      {
        rule: "sdk-isolation",
        file: "package.json",
        message: expect.stringContaining("optionalDependencies"),
      },
      { rule: "sdk-isolation", file: worker, message: expect.stringContaining("dependencies") },
      { rule: "sdk-isolation", file: worker, message: expect.stringContaining("devDependencies") },
      { rule: "sdk-isolation", file: worker, message: expect.stringContaining("peerDependencies") },
    ]);
  });

  it("拒绝 SDK 浮动版本、非必装主平台和缺少其他平台包", () => {
    const manifest = runtimeManifest();
    const otherPlatform = "@oh-my-pi/pi-natives-linux-arm64";
    manifest.dependencies[pins.mainPackage] = "^19.6.0";
    delete manifest.dependencies[pins.nativeLeafPackages.primary];
    delete manifest.optionalDependencies[otherPlatform];
    manifest.optionalDependencies[pins.nativeLeafPackages.primary] = "19.6.0";
    json(runtime, manifest);
    expect(check().violations).toMatchObject([
      {
        rule: "sdk-isolation",
        file: runtime,
        message: expect.stringContaining(pins.nativeLeafPackages.primary),
      },
      { rule: "sdk-isolation", file: runtime, message: expect.stringContaining(otherPlatform) },
      { rule: "sdk-isolation", file: runtime, message: expect.stringContaining("^19.6.0") },
    ]);
  });

  it("报告 Preload 直接和完整传递导入链及非字面量导入", () => {
    const helper = "apps/desktop/src/preload/helper.ts";
    const leaf = "packages/contracts/src/value.ts";
    const web = "apps/web/src/index.ts";
    text(preload, 'import "node:fs";\nimport "./helper.js";\n');
    text(
      helper,
      [
        'import "@omp-bot/contracts";',
        'const dyn = "./x.js";',
        "void import(dyn);",
        `import "${pins.mainPackage}";`,
      ].join("\n"),
    );
    text(leaf, 'export { readFile as value } from "fs/promises";\n');
    text(web, 'export * from "child_process";\n');
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.violations).toEqual(
      expect.arrayContaining([
        {
          rule: "host-isolation",
          file: preload,
          line: 1,
          message: expect.stringContaining(`${preload} → node:fs`),
        },
        {
          rule: "host-isolation",
          file: leaf,
          line: 1,
          message: expect.stringContaining(
            `${preload} → ${helper} → ${contracts} → ${leaf} → fs/promises`,
          ),
        },
        {
          rule: "host-isolation",
          file: helper,
          line: 3,
          message: expect.stringContaining(`${preload} → ${helper} → import(…)`),
        },
        {
          rule: "host-isolation",
          file: helper,
          line: 4,
          message: expect.stringContaining(`${preload} → ${helper} → ${pins.mainPackage}`),
        },
        {
          rule: "host-isolation",
          file: web,
          line: 1,
          message: expect.stringContaining("child_process"),
        },
      ]),
    );
  });

  it("仅标记未绑定的 Node 全局引用，包括对象属性简写", () => {
    const leaf = "packages/contracts/src/value.ts";
    text(
      preload,
      [
        "function local(process: string) { return { process }; }",
        "{ const Buffer = 1; void Buffer; }",
        'void local("x").process;',
        "void { Buffer: 1 };",
        "type Local = typeof process;",
        "void Buffer;",
        "void { process };",
      ].join("\n"),
    );
    text(leaf, "export const value = process.env;\n");
    expect(check().violations).toMatchObject([
      {
        rule: "host-isolation",
        file: preload,
        line: 6,
        message: expect.stringContaining("Buffer"),
      },
      {
        rule: "host-isolation",
        file: preload,
        line: 7,
        message: expect.stringContaining("process"),
      },
      { rule: "host-isolation", file: leaf, line: 1, message: expect.stringContaining("process") },
    ]);
  });

  it("拒绝反向依赖、跨包相对路径、路径别名和宿主依赖", () => {
    const daemon = "packages/daemon/src/index.ts";
    const pkg = "packages/contracts/package.json";
    json(pkg, {
      name: "@omp-bot/contracts",
      exports: "./src/index.ts",
      peerDependencies: { "@omp-bot/daemon": "workspace:*" },
    });
    json("packages/daemon/tsconfig.json", {
      compilerOptions: {
        ...config.compilerOptions,
        paths: { "@omp-bot/contracts": ["../contracts/src/value.ts"] },
      },
    });
    text(
      contracts,
      [
        'import "@omp-bot/daemon";',
        'import "../../daemon/src/index.js";',
        'import "electron";',
        'import "react/jsx-runtime";',
      ].join("\n"),
    );
    text(daemon, 'import "@omp-bot/contracts";\nimport "../../contracts/src/index.js";\n');
    expect(check().violations).toMatchObject([
      {
        rule: "workspace-dependencies",
        file: pkg,
        message: expect.stringContaining("@omp-bot/daemon"),
      },
      ...[1, 2, 3, 4].map((line) => ({ rule: "workspace-dependencies", file: contracts, line })),
      ...[1, 2].map((line) => ({
        rule: "workspace-dependencies",
        file: daemon,
        line,
        message: expect.stringContaining("公开包出口"),
      })),
    ]);
  });

  it("按物理行数检查 .mts，而不限制测试和声明文件", () => {
    const source = "packages/daemon/src/long.mts";
    text(source, "// 源码\n".repeat(401));
    text("packages/daemon/src/at-limit.cts", "// 源码\r\n".repeat(400));
    text("packages/daemon/src/long.test.tsx", "// 测试\n".repeat(450));
    text("packages/daemon/src/__tests__/helper.ts", "// 测试辅助\n".repeat(450));
    text("packages/daemon/src/long.d.ts", "// 声明\n".repeat(450));
    expect(check().violations).toMatchObject([
      { rule: "file-length", file: source, message: expect.stringContaining("401 行") },
    ]);
  });

  it("报告公开接口及对象联合中的无中文说明成员", () => {
    const file = "packages/contracts/src/models.ts";
    text(
      file,
      [
        "export interface Payload {",
        "  /** English only. */",
        "  bytes: number;",
        "}",
        "export type Response = {",
        "  /** 提交标记。 */",
        '  kind: "submitted";',
        "} | ({",
        "  // 普通注释不能代替 TSDoc。",
        '  kind: "cancelled";',
        "});",
        "interface Internal { undecorated: string }",
      ].join("\n"),
    );
    expect(check().violations).toMatchObject([
      { rule: "contract-tsdoc", file, line: 3, message: expect.stringContaining("bytes") },
      { rule: "contract-tsdoc", file, line: 10, message: expect.stringContaining("kind") },
    ]);
  });
});
