/** P5：真实 Worker 进程退出后核对外部原生日志与共享配置的完整目录树。 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const exec = promisify(execFile);
const probe = fileURLToPath(new URL("./managed-storage-probe.ts", import.meta.url));

function sha256Tree(dir: string): [string, string][] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry): [string, string] => {
      const path = join(entry.parentPath, entry.name);
      const relative = path.slice(dir.length + 1).replaceAll("\\", "/");
      return [
        relative,
        entry.isDirectory()
          ? "目录"
          : createHash("sha256").update(readFileSync(path)).digest("hex"),
      ];
    })
    .sort(([a], [b]) => a.localeCompare(b));
}

it("P5：真实会话创建、恢复、工作树移动、分叉及异常不改动外部日志", async () => {
  const { cwd, env, args, cleanup } = createSandbox();
  try {
    const agent = join(cwd, ".omp", "agent");
    const tui = join(agent, "sessions");
    const externalDir = join(tui, "external");
    const sourceArtifacts = join(externalDir, "source");
    const sandboxTemp = join(cwd, "Nested Temp");
    env.TEMP = env.TMP = env.TMPDIR = sandboxTemp;
    mkdirSync(sandboxTemp);
    mkdirSync(sourceArtifacts, { recursive: true });
    mkdirSync(join(tui, "empty", "nested"), { recursive: true });
    const stamp = "2026-01-01T00:00:00.000Z";
    writeFileSync(
      join(externalDir, "source.jsonl"),
      `${JSON.stringify({ type: "session", version: 3, id: "external-probe", timestamp: stamp, cwd })}\n${JSON.stringify({ type: "custom", id: "source-record", parentId: null, timestamp: stamp, customType: "p5_source", data: { seed: true } })}\n`,
    );
    writeFileSync(join(sourceArtifacts, "first.txt"), "外部只读工件");
    const sharedConfig = join(agent, "config.yml");
    const sentinel = "# P5 共用配置\n{}\n";
    writeFileSync(sharedConfig, sentinel);
    const before = sha256Tree(tui);
    const launch = (id?: string) =>
      exec(managedBun(), [...args, probe, ...(id ? [id] : [])], {
        cwd,
        env,
        timeout: 25_000,
        maxBuffer: 1024 * 1024,
      });
    await launch();
    for (const id of ["parallel-first", "parallel-second"]) mkdirSync(join(cwd, id));
    const parallel = await Promise.allSettled([
      launch("parallel-first"),
      launch("parallel-second"),
    ]);
    for (const result of parallel) if (result.status === "rejected") throw result.reason;

    expect(sha256Tree(tui)).toEqual(before);
    expect(readFileSync(sharedConfig, "utf8")).toBe(sentinel);
    const registry = join(agent, "custom-session-files");
    const pointers = readdirSync(registry).map((name) =>
      readFileSync(join(registry, name), "utf8"),
    );
    expect(pointers.some((file) => file.endsWith("_parallel-first.jsonl"))).toBe(true);
    expect(pointers.some((file) => file.endsWith("_parallel-second.jsonl"))).toBe(true);
    expect(pointers.every((file) => file.startsWith(`${resolve(cwd, "managed sessions")}`))).toBe(
      true,
    );
    const allowedShared =
      /^(?:sessions(?:\/.*)?|config\.yml|custom-session-files(?:\/[^/]+)?|terminal-sessions(?:\/[^/]+)?|blobs(?:\/.*)?|history\.db(?:-(?:shm|wal))?|agent\.db(?:-(?:shm|wal))?|models\.db(?:-(?:shm|wal))?|last-changelog-version)$/;
    expect(sha256Tree(agent).filter(([file]) => !allowedShared.test(file))).toEqual([]);
  } finally {
    cleanup();
  }
}, 35_000);
