import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error Node CLI 源文件未生成声明文件。
import { runBoundaryChecks } from "../check-boundaries.mjs";

const snapshotFile = "docs/codespec/specs/v19.6.1-golden-snapshot.json";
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
        "19.6.1",
      ]),
    ),
    optionalDependencies: Object.fromEntries(
      pins.nativeLeafPackages.allPlatforms
        .filter((name) => name !== pins.nativeLeafPackages.primary)
        .map((name) => [name, "19.6.1"]),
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
      'void import("@oh-my-pi/" + "pi-ai");',
      'module.require("@oh-my-pi/pi-ai");',
      'import "../../runtime/bun-worker/node_modules/@oh-my-pi/pi-coding-agent/index.js";',
      'createRequire(import.meta.url)("@oh-my-pi/pi-ai");',
      `void import(\`@oh-my-pi/\${"pi-ai"}\`);`,
      "void import(name);",
      "require(name);",
      "module.require(name);",
      "createRequire(import.meta.url)(name);",
    ].join("\n");
    const daemon = "packages/daemon/src/index.ts";
    text(daemon, source);
    text("packages/worker/src/index.ts", source);
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.violations).toMatchObject(
      source.split("\n").map((_, index) => ({
        rule: "sdk-isolation",
        file: daemon,
        line: index + 1,
      })),
    );
  });

  it("识别 createRequire 返回的本地加载器及其词法作用域", () => {
    const daemon = "packages/daemon/src/index.ts";
    text(
      daemon,
      [
        'import { createRequire, createRequire as alias } from "node:module";',
        'import * as module from "node:module";',
        "const load = createRequire(import.meta.url);",
        'load("@oh-my-pi/pi-ai");',
        "const { createRequire: cr } = module;",
        "const fromDestructuring = cr(import.meta.url);",
        "fromDestructuring(name);",
        "const fromNamespace = module.createRequire(import.meta.url);",
        'fromNamespace("@oh-my-pi/pi-ai");',
        "const fromImport = alias(import.meta.url);",
        'fromImport("@oh-my-pi/pi-ai");',
        'function local(load: (id: string) => void) { load("@oh-my-pi/pi-ai"); }',
      ].join("\n"),
    );
    expect(check()).toMatchObject({
      ok: false,
      violations: [4, 7, 9, 11].map((line) => ({ rule: "sdk-isolation", file: daemon, line })),
    });
  });

  it("检查根及子包清单中的每种依赖段", () => {
    const worker = "packages/worker/package.json";
    json(worker, {
      name: "@omp-bot/worker",
      dependencies: { [pins.mainPackage]: "19.6.1" },
      devDependencies: { [pins.mainPackage]: "19.6.1" },
      peerDependencies: { [pins.mainPackage]: "19.6.1" },
    });
    json("package.json", { optionalDependencies: { sdk: `npm:${pins.mainPackage}@19.6.1` } });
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

  it("要求主平台原生包安装，允许省略其他平台原生包", () => {
    const manifest = runtimeManifest();
    json(runtime, { dependencies: manifest.dependencies });
    expect(check().violations).toEqual([]);

    delete manifest.dependencies[pins.nativeLeafPackages.primary];
    manifest.optionalDependencies[pins.nativeLeafPackages.primary] = "19.6.1";
    json(runtime, manifest);
    expect(check().violations).toMatchObject([
      {
        rule: "sdk-isolation",
        file: runtime,
        message: expect.stringContaining(
          `dependencies 缺少必需 SDK 包 ${pins.nativeLeafPackages.primary}`,
        ),
      },
    ]);
  });

  it("受管清单也禁止精确锁版或未指定版本的 SDK 别名", () => {
    const manifest = runtimeManifest();
    manifest.dependencies.sdk = "npm:@oh-my-pi/pi-ai@19.6.1";
    manifest.optionalDependencies.otherSdk = "npm:@oh-my-pi/pi-ai";
    json(runtime, manifest);
    expect(check().violations).toMatchObject([
      { rule: "sdk-isolation", file: runtime, message: expect.stringContaining("别名 sdk ") },
      { rule: "sdk-isolation", file: runtime, message: expect.stringContaining("别名 otherSdk ") },
    ]);
  });

  it("拒绝运行时清单中的浮动版本、错误别名、禁用依赖段和重复原生包", () => {
    const manifest = runtimeManifest();
    manifest.dependencies[pins.mainPackage] = "^19.6.1";
    manifest.optionalDependencies[pins.nativeLeafPackages.primary] = "19.6.1";
    manifest.optionalDependencies.wrongAlias = "npm:@oh-my-pi/pi-ai@19.5.0";
    json(runtime, {
      ...manifest,
      devDependencies: { "@oh-my-pi/pi-ai": "latest" },
      peerDependencies: { sdk: "npm:@oh-my-pi/pi-ai@^19.6.1" },
    });
    const violations = check().violations;
    for (const match of [
      "^19.6.1",
      "npm:@oh-my-pi/pi-ai@19.5.0",
      "devDependencies 禁止",
      "latest",
      "peerDependencies 禁止",
      "npm:@oh-my-pi/pi-ai@^19.6.1",
      `重复声明 ${pins.nativeLeafPackages.primary}`,
    ]) {
      expect(violations).toContainEqual({
        rule: "sdk-isolation",
        file: runtime,
        message: expect.stringContaining(match),
      });
    }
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

  it("沿 Preload 的配置解析目录外的助手并报告未解析的完整链", () => {
    const helper = "apps/desktop/src/shared/helper.ts";
    const alias = "apps/desktop/src/shared/alias.ts";
    json("apps/desktop/tsconfig.preload.json", {
      compilerOptions: {
        ...config.compilerOptions,
        paths: { "#preload-alias": ["./src/shared/alias.ts"] },
      },
    });
    text(preload, 'import "../shared/helper.js";');
    text(helper, 'import "#preload-alias";');
    text(alias, 'import "./missing.js";\nvoid process;');
    expect(check().violations).toEqual(
      expect.arrayContaining([
        {
          rule: "host-isolation",
          file: alias,
          line: 1,
          message: expect.stringContaining(`${preload} → ${helper} → ${alias} → ./missing.js`),
        },
        {
          rule: "host-isolation",
          file: alias,
          line: 2,
          message: expect.stringContaining("process"),
        },
      ]),
    );
    expect(check().violations).not.toContainEqual({
      rule: "host-isolation",
      file: helper,
      line: 1,
      message: expect.stringContaining("无法解析"),
    });
  });

  it("拒绝共享助手通过 Preload 专用路径别名越过工作区边界", () => {
    const helper = "apps/desktop/src/shared/helper.ts";
    json("apps/desktop/tsconfig.preload.json", {
      compilerOptions: {
        ...config.compilerOptions,
        paths: { "#secret-daemon": ["../../packages/daemon/src/index.ts"] },
      },
    });
    text(preload, 'import "../shared/helper.js";');
    text(helper, 'import "#secret-daemon";');
    expect(check()).toMatchObject({
      ok: false,
      violations: [
        {
          rule: "workspace-dependencies",
          file: helper,
          line: 1,
          message: expect.stringContaining("#secret-daemon 越过工作区边界进入 @omp-bot/daemon"),
        },
      ],
    });
  });

  it("检查默认出口之外的所有非类型条件，包括未启用的嵌套条件", () => {
    const pkgDir = "node_modules/sample";
    const dev = `${pkgDir}/dist/dev.js`;
    const electron = `${pkgDir}/dist/electron.js`;
    json("apps/desktop/tsconfig.preload.json", {
      compilerOptions: { ...config.compilerOptions, customConditions: ["development"] },
    });
    json(`${pkgDir}/package.json`, {
      exports: {
        ".": {
          types: "./src/index.ts",
          development: "./dist/dev.js",
          workerd: { types: "./dist/ignored.js", electron: "./dist/electron.js" },
          default: "./dist/index.js",
        },
      },
    });
    text(`${pkgDir}/src/index.ts`, "export {};");
    text(`${pkgDir}/dist/index.js`, "export {};");
    text(`${pkgDir}/dist/ignored.js`, 'import "node:path";');
    text(dev, 'import "node:fs";');
    text(electron, 'import "node:os";');
    text(preload, 'import "sample";');
    expect(check()).toMatchObject({
      ok: false,
      violations: [
        {
          rule: "host-isolation",
          file: dev,
          line: 1,
          message: expect.stringContaining(`${preload} → ${dev} → node:fs`),
        },
        {
          rule: "host-isolation",
          file: electron,
          line: 1,
          message: expect.stringContaining(`${preload} → ${electron} → node:os`),
        },
      ],
    });
  });

  it("即使包有默认出口也会追踪 TypeScript 单独解析的运行时文件", () => {
    const runtimeFile = "apps/desktop/src/shared/runtime.js";
    json("apps/desktop/tsconfig.preload.json", {
      compilerOptions: {
        ...config.compilerOptions,
        paths: { sample: ["./src/shared/runtime.js"] },
      },
    });
    json("node_modules/sample/package.json", { exports: "./index.js" });
    text("node_modules/sample/index.js", "export {};");
    text("apps/desktop/src/shared/runtime.d.ts", "export {};");
    text(runtimeFile, 'import "node:fs";');
    text(preload, 'import "sample";');
    expect(check().violations).toContainEqual({
      rule: "host-isolation",
      file: runtimeFile,
      line: 1,
      message: expect.stringContaining(`${preload} → ${runtimeFile} → node:fs`),
    });
  });

  it.each(["default", "import", "browser", "main"])(
    "检查类型出口指向 TS 源码时的 %s 运行时入口",
    (condition) => {
      const entry = "packages/contracts/dist/index.js";
      json("packages/contracts/package.json", {
        name: "@omp-bot/contracts",
        type: "module",
        exports: {
          ".": {
            types: "./src/index.ts",
            ...(condition === "main" ? {} : { [condition]: "./dist/index.js" }),
          },
        },
        ...(condition === "main" ? { main: "./dist/index.js" } : {}),
      });
      text(entry, 'import "node:fs";');
      expect(check().violations).toContainEqual({
        rule: "host-isolation",
        file: entry,
        line: 1,
        message: expect.stringContaining(`${preload} → ${entry} → node:fs`),
      });
    },
  );

  it("解析仅通过省略扩展名的 main 提供的运行时入口", () => {
    const pkgDir = "node_modules/sample";
    const entry = `${pkgDir}/dist/index.js`;
    json(`${pkgDir}/package.json`, { main: "./dist/index", types: "./index.d.ts" });
    text(`${pkgDir}/index.d.ts`, "export {};");
    text(entry, 'import "node:fs";');
    text(preload, 'import "sample";');
    expect(check().violations).toContainEqual({
      rule: "host-isolation",
      file: entry,
      line: 1,
      message: expect.stringContaining(`${preload} → ${entry} → node:fs`),
    });
  });

  it.each([
    ["./feature", "./dist/feature.js"],
    ["./*", "./dist/*.js"],
  ])("检查第三方包子路径 %s 的自定义运行时出口", (subpath, target) => {
    const pkgDir = "node_modules/sample";
    const entry = `${pkgDir}/dist/feature.js`;
    json(`${pkgDir}/package.json`, {
      exports: { [subpath]: { types: "./src/index.ts", workerd: target } },
    });
    text(`${pkgDir}/src/index.ts`, "export {};");
    text(entry, 'import "node:fs";');
    text(preload, 'import "sample/feature";');
    expect(check().violations).toContainEqual({
      rule: "host-isolation",
      file: entry,
      line: 1,
      message: expect.stringContaining(`${preload} → ${entry} → node:fs`),
    });
  });

  it("允许可静态解析的模板动态导入和不加载模块的类型引用", () => {
    text(
      preload,
      [
        'import type { Mock } from "./ambient.js";',
        "export type Bridge = Mock;",
        `void import(\`./safe-\${1 + 1}.js\`);`,
      ].join("\n"),
    );
    text("apps/desktop/src/preload/safe-2.ts", "export {};");
    expect(check().violations).toEqual([]);
  });

  it("不把只有声明文件的模块当成可核验的 Preload 运行时入口", () => {
    text(preload, 'import "./ambient.js";');
    text("apps/desktop/src/preload/ambient.d.ts", "export declare const value: number;");
    expect(check().violations).toContainEqual({
      rule: "host-isolation",
      file: preload,
      line: 1,
      message: expect.stringContaining(`${preload} → ./ambient.js`),
    });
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
    text(preload, "export {};");
    expect(check().violations).toMatchObject([
      {
        rule: "workspace-dependencies",
        file: pkg,
        message: expect.stringContaining("@omp-bot/daemon"),
      },
      ...[1, 2].map((line) => ({ rule: "workspace-dependencies", file: contracts, line })),
      ...[3, 4].map((line) => ({ rule: "host-isolation", file: contracts, line })),
      ...[1, 2].map((line) => ({
        rule: "workspace-dependencies",
        file: daemon,
        line,
        message: expect.stringContaining("公开包出口"),
      })),
    ]);
  });

  it.each([
    ["packages/worker", "electron", "electron"],
    ["packages/worker", "react", "react"],
    ["packages/daemon", "electron", "electron"],
    ["packages/daemon", "host-alias", "react-dom"],
    ["apps/web", "electron", "electron"],
    ["apps/web", "host-alias", "electron"],
  ])("拒绝 %s 通过 %s 导入宿主包 %s", (dir, specifier, forbidden) => {
    const file = `${dir}/src/index.ts`;
    text(file, `import "${specifier}";`);
    if (specifier !== forbidden) {
      const dependency = `node_modules/${forbidden}/index.js`;
      text(dependency, "export {};");
      json(`${dir}/tsconfig.json`, {
        compilerOptions: {
          ...config.compilerOptions,
          paths: { [specifier]: [`../../${dependency}`] },
        },
      });
    }
    expect(check().violations).toContainEqual({
      rule: "host-isolation",
      file,
      line: 1,
      message: expect.stringContaining(specifier),
    });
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
        "interface Private { undecorated: string }",
        "interface Internal { value: string }",
        "type Alias = Internal;",
        "export type Public = Alias;",
      ].join("\n"),
    );
    expect(check().violations).toMatchObject([
      { rule: "contract-tsdoc", file, line: 3, message: expect.stringContaining("bytes") },
      { rule: "contract-tsdoc", file, line: 10, message: expect.stringContaining("kind") },
      { rule: "contract-tsdoc", file, line: 13, message: expect.stringContaining("value") },
    ]);
  });

  it("检查契约 index.ts 中直接声明的公开接口", () => {
    text(contracts, 'export { value } from "./value.js";\nexport interface Bad { x: string }');
    expect(check().violations).toMatchObject([
      { rule: "contract-tsdoc", file: contracts, line: 2, message: expect.stringContaining("x") },
    ]);
  });
});
