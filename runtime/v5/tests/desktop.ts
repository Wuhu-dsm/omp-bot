import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { childEnv, profile } from "../profile.ts";

const folder = mkdtempSync(join(tmpdir(), "omp-swift-"));
const client = join(folder, "desktop");
export const swiftModuleCache = process.env.SWIFT_MODULECACHE_PATH ?? join(folder, "modules");

export function desktopEnvironment(root: string) {
  const env = childEnv({ p: profile(root), port: 0, sdkRoot: root, idleMs: 0, approvalMs: 0 });
  for (const key of Object.keys(env)) {
    if (key.startsWith("V5_") || key === "PI_NATIVES_DIR") delete env[key];
  }
  return env;
}

async function withClientHome<T>(execute: (env: Record<string, string>) => Promise<T>) {
  const root = mkdtempSync("/private/tmp/omp-client-");
  try {
    return await execute(desktopEnvironment(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function swiftCompile(args: string[]) {
  return withClientHome(async (env) => {
    for (const key of ["SDKROOT", "DEVELOPER_DIR"]) {
      if (process.env[key]) env[key] = process.env[key]!;
    }
    const proc = Bun.spawn(
      ["swiftc", "-swift-version", "6", "-module-cache-path", swiftModuleCache, ...args],
      {
        cwd: folder,
        env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "inherit",
        timeout: 180000,
      },
    );
    if ((await proc.exited) !== 0) throw Error("failed to compile Swift consumer");
  });
}

let building: Promise<void> | undefined;
export function compileDesktop() {
  return (building ??= build());
}

async function build() {
  const lib = join(import.meta.dir, "../../../clients/swift/Sources/OmpClient");
  const source = join(import.meta.dir, "swift/Desktop.swift");
  const object = join(folder, "OmpClient.o");
  await swiftCompile([
    "-parse-as-library",
    "-whole-module-optimization",
    "-module-name",
    "OmpClient",
    "-emit-object",
    "-emit-module",
    "-emit-module-path",
    join(folder, "OmpClient.swiftmodule"),
    ...readdirSync(lib)
      .filter((name) => name.endsWith(".swift"))
      .sort()
      .map((name) => join(lib, name)),
    "-o",
    object,
  ]);
  await swiftCompile(["-parse-as-library", "-I", folder, source, object, "-o", client]);
}

export function desktop<T>(root: string, action: string): Promise<T> {
  return withClientHome(async (env) => {
    const proc = Bun.spawn([client, root, action], {
      env,
      cwd: folder,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
      timeout: 30000,
    });
    const output = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0)
      throw Error("Swift " + action + " failed with " + (proc.signalCode ?? proc.exitCode));
    return JSON.parse(output);
  });
}
