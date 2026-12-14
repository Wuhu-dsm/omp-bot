import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const contracts = { config: "packages/contracts/tsconfig.json", dir: "packages/contracts/src" };
const preload = {
  config: "apps/desktop/tsconfig.preload.json",
  dir: "apps/desktop/src/preload",
};
const targets = [
  contracts,
  { config: "packages/daemon/tsconfig.json", dir: "packages/daemon/src" },
  { config: "packages/worker/tsconfig.json", dir: "packages/worker/src" },
  { config: "apps/web/tsconfig.json", dir: "apps/web/src" },
  { config: "apps/desktop/tsconfig.main.json", dir: "apps/desktop/src/main" },
  preload,
];

type Target = (typeof targets)[number];

function withProject(target: Target, run: (root: string) => void): void {
  const temp = path.resolve("attachments/.tmp");
  mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(path.join(temp, "tsconfig-isolation-"));
  try {
    mkdirSync(path.join(root, target.dir), { recursive: true });
    copyFileSync(path.resolve("tsconfig.base.json"), path.join(root, "tsconfig.base.json"));
    copyFileSync(path.resolve(target.config), path.join(root, target.config));
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function parseProject(root: string, target: Target): ts.ParsedCommandLine {
  const config = path.join(root, target.config);
  const loaded = ts.readConfigFile(config, ts.sys.readFile);
  expect(loaded.error).toBeUndefined();
  const parsed = ts.parseJsonConfigFileContent(
    loaded.config,
    ts.sys,
    path.dirname(config),
    undefined,
    config,
  );
  expect(parsed.errors).toEqual([]);
  return parsed;
}

function diagnostics(program: ts.Program) {
  return ts.getPreEmitDiagnostics(program).map(({ code, file, start, length }) => {
    const location =
      file && start !== undefined ? file.getLineAndCharacterOfPosition(start) : undefined;
    return {
      code,
      file: file && path.normalize(file.fileName),
      name:
        file && start !== undefined && length !== undefined
          ? file.text.slice(start, start + length)
          : undefined,
      line: location && location.line + 1,
      column: location && location.character + 1,
    };
  });
}

describe("生产 TypeScript 宿主隔离", () => {
  it("Preload 的窄 contextBridge 声明不引入 Node 全局类型", () => {
    withProject(preload, (root) => {
      const dir = path.join(root, preload.dir);
      const file = path.join(dir, "index.ts");
      copyFileSync(path.resolve(preload.dir, "bridge.d.ts"), path.join(dir, "bridge.d.ts"));
      const configFile = path.join(root, preload.config);
      const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
      expect(error).toBeUndefined();
      config.compilerOptions.paths = {
        "@omp-bot/contracts": [path.resolve(contracts.dir, "index.ts")],
      };
      writeFileSync(configFile, JSON.stringify(config));
      writeFileSync(
        file,
        [
          'import type { NarrowContextBridge, OmpDesktopBridge } from "./bridge.js";',
          'export const expose = (bridge: NarrowContextBridge, api: OmpDesktopBridge) => bridge.exposeInMainWorld("api", api);',
          "void Buffer;",
          "void process;",
          'export type { RendererChatCommand } from "@omp-bot/contracts";',
        ].join("\n"),
      );
      const parsed = parseProject(root, preload);
      expect(diagnostics(ts.createProgram(parsed.fileNames, parsed.options))).toEqual([
        { code: 2591, file, name: "Buffer", line: 3, column: 6 },
        { code: 2591, file, name: "process", line: 4, column: 6 },
      ]);
    });
  });

  it("契约源码没有 Buffer 和 process 的类型声明", () => {
    withProject(contracts, (root) => {
      const file = path.join(root, contracts.dir, "index.ts");
      writeFileSync(file, "export const values = [Buffer, process];\n");
      const parsed = parseProject(root, contracts);
      expect(diagnostics(ts.createProgram(parsed.fileNames, parsed.options))).toEqual([
        { code: 2591, file, name: "Buffer", line: 1, column: 24 },
        { code: 2591, file, name: "process", line: 1, column: 32 },
      ]);
    });
  });

  it.each(targets)("生产配置 $config 不编译导入 node:fs 的测试", (target) => {
    withProject(target, (root) => {
      const dir = path.join(root, target.dir);
      const main = path.join(dir, "index.ts");
      writeFileSync(main, "export const value = 1;\n");
      mkdirSync(path.join(dir, "__tests__"));
      for (const file of ["index.test.ts", "index.test.tsx", "__tests__/fixture.ts"]) {
        writeFileSync(
          path.join(dir, file),
          'import { readFile } from "node:fs";\nvoid readFile;\n',
        );
      }
      const parsed = parseProject(root, target);
      expect(parsed.fileNames.map((file) => path.normalize(file))).toEqual([main]);
    });
  });
});
