import { writePasteRules } from "../../../scripts/gate_lib/paste_rules.ts";
import { chmodSync, lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Socket } from "node:net";
import { channel } from "../channel.ts";
import { childEnv, credential, profile } from "../profile.ts";
import frames from "./desktop.json";

export const swiftWork = mkdtempSync(join(tmpdir(), "omp-swift-"));
export const desktopBinary = process.env.OMP_TEST_DESKTOP ?? join(swiftWork, "desktop");
const swiftModuleCache = process.env.SWIFT_MODULECACHE_PATH ?? join(swiftWork, "modules");

function desktopEnvironment(root: string) {
  const env = childEnv({ p: profile(root), port: 0, sdkRoot: root, idleMs: 0, approvalMs: 0 });
  for (const key of Object.keys(env)) {
    if (key.startsWith("V5_") || key === "PI_NATIVES_DIR") delete env[key];
  }
  return env;
}

// WebKit may flush files from another process after the Swift host exits. Recheck
// for a complete quiet period, restricted to the temporary home we just created.
export async function drainPreview(root: string, limitMs = 4500) {
  if (!/^\/private\/tmp\/omp-client-[a-zA-Z0-9]{6}$/.test(root)) throw Error("invalid preview root");
  const start = performance.now();
  let quiet = start;
  while (performance.now() - start < limitMs) {
    const item = lstatSync(root, { throwIfNoEntry: false });
    if (item) {
      if (!item.isDirectory() || item.uid !== process.getuid?.()) throw Error("invalid preview root");
      try { rmSync(root, { recursive: true, force: true }); }
      catch (e) {
        if (!["ENOENT", "ENOTEMPTY", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      }
      quiet = performance.now();
    } else if (performance.now() - quiet >= 350) return;
    await Bun.sleep(25);
  }
  throw Error("preview storage is still active");
}

async function withClientHome<T>(execute: (env: Record<string, string>) => Promise<T>, preview = false) {
  const root = mkdtempSync("/private/tmp/omp-client-");
  try {
    return await execute(desktopEnvironment(root));
  } finally {
    if (preview) await drainPreview(root);
    else rmSync(root, { recursive: true, force: true });
  }
}

let rules: Promise<string> | undefined;
export function swiftCompile(args: string[]) {
  return withClientHome(async (env) => {
    for (const key of ["SDKROOT", "DEVELOPER_DIR"]) {
      if (process.env[key]) env[key] = process.env[key]!;
    }
    if (args.some(name => name.endsWith("/AttachmentShelf.swift"))) {
      args.push(await (rules ??= writePasteRules(process.env.V5_SDK_ROOT, join(swiftWork, "SDKPasteRules.swift"))));
    }
    const proc = Bun.spawn(
      ["swiftc", "-swift-version", "6", "-module-cache-path", swiftModuleCache, ...args],
      {
        cwd: swiftWork,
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

let moduleBuild: Promise<string[]> | undefined;
export function compileClient() {
  return (moduleBuild ??= library());
}

async function library() {
  const lib = join(import.meta.dir, "../../../clients/swift/Sources/OmpClient");
  const object = join(swiftWork, "OmpClient.o");
  await swiftCompile([
    "-parse-as-library",
    "-whole-module-optimization",
    "-module-name",
    "OmpClient",
    "-emit-object",
    "-emit-module",
    "-emit-module-path",
    join(swiftWork, "OmpClient.swiftmodule"),
    ...readdirSync(lib)
      .filter((name) => name.endsWith(".swift"))
      .sort()
      .map((name) => join(lib, name)),
    "-o",
    object,
  ]);
  return ["-parse-as-library", "-I", swiftWork, object];
}

// Parallel files share read-only binaries from the same gate run. Direct
// test invocations still build locally in each fixture's private directory.
export async function requireFixture(binary: string, digest: string | undefined) {
  const bytes = await Bun.file(binary).arrayBuffer();
  if (new Bun.SHA256().update(bytes).digest("hex") !== digest) throw Error("wrong Swift fixture");
}

async function build() {
  if (process.env.OMP_TEST_DESKTOP) return requireFixture(desktopBinary, process.env.OMP_TEST_DESKTOP_SHA256);
  await swiftCompile([
    ...(await compileClient()),
    join(import.meta.dir, "../../../clients/swift/UI/shell/ServiceLaunch.swift"),
    join(import.meta.dir, "../../../clients/swift/UI/composer/AttachmentShelf.swift"),
    join(import.meta.dir, "../../../clients/swift/UI/completion/CommandMenu.swift"),
    join(import.meta.dir, "swift/Preferences.swift"),
    join(import.meta.dir, "swift/Providers.swift"),
    join(import.meta.dir, "swift/SignIn.swift"),
    join(import.meta.dir, "swift/AccountJourney.swift"),
    join(import.meta.dir, "swift/ModelCenter.swift"),
    join(import.meta.dir, "swift/Desktop.swift"), "-o", desktopBinary,
  ]);
}

export function desktop<T>(root: string, action: string, binary = desktopBinary, ...args: string[]): Promise<T> {
  return withClientHome(async (env) => {
    const vectors = action === "appearance-assets";
    const proc = Bun.spawn([binary, root, action, ...args], {
      env: vectors ? { ...env, CORESVG_VERBOSE: "1" } : env,
      cwd: swiftWork,
      stdin: "ignore",
      stdout: "pipe",
      stderr: vectors ? "pipe" : "inherit",
      timeout: action.startsWith("appearance-") ? 90000 : 30000,
    });
    const [output, errors, status] = await Promise.all([
      new Response(proc.stdout).text(),
      vectors ? new Response(proc.stderr).text() : "",
      proc.exited,
    ]);
    if (errors) process.stderr.write(errors);
    if (status !== 0)
      throw Error("Swift " + action + " failed with " + (proc.signalCode ?? proc.exitCode));
    if (/CoreSVG (?:warning|error|has logged an error)/i.test(errors)) throw Error("invalid desktop SVG");
    return JSON.parse(output);
  }, ["reader-preview", "reader-files", "project-preview"].includes(action));
}

export type Query = { id: number; method: string; params: Record<string, string | number> };
type Reply = (frame: object) => boolean;
export async function peer<T>(
  mode: string,
  receive: (q: Query, send: Reply, socket: Socket) => void,
  launch: (root: string, mode: string) => Promise<T> = desktop,
  optionalCapabilities: string[] = [],
): Promise<T> {
  const p = profile(mkdtempSync("/private/tmp/omp-wire-"));
  const token = credential(p, "server");
  const server = createServer((socket) => {
    const send = channel(
      socket,
      (frame) => {
        const query = frame as Query;
        if (query.method === "hello") {
          if (query.params.token !== token || query.params.version !== 1) socket.destroy();
          else {
            const requested = query.params.capabilities;
            const enabled = optionalCapabilities.filter(k => Array.isArray(requested) && requested.includes(k));
            send({ ...frames.hello, result: { ...frames.hello.result, capabilities: [...frames.hello.result.capabilities, ...enabled] } });
          }
        } else receive(query, send, socket);
      },
      () => {},
    );
  });
  try {
    await new Promise<void>((ready) => server.listen(p.api, ready));
    chmodSync(p.api, 0o600);
    return await launch(p.root, mode);
  } finally {
    server.close();
    rmSync(p.root, { recursive: true, force: true });
  }
}
