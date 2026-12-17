import { expect, it } from "bun:test";
import { serialize } from "bun:jsc";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentFileCache } from "@oh-my-pi/pi-coding-agent/task/discovery-cache";
import { LOCKED_OMP_VERSION } from "@omp-bot/protocol";

it("升级后不信任旧缓存错误展开的子派发通配授权", async () => {
  const root = await mkdtemp(join(tmpdir(), "omp-role-cache-"));
  try {
    const filePath = join(root, "no-spawn.md");
    await Bun.write(filePath, '---\nname: no-spawn\ndescription: 禁派\ntools: [task]\nspawns: ""\n---\n\n只执行本级。\n');
    const { dev, ino, size, mtimeNs, ctimeNs } = await stat(filePath, { bigint: true });
    // 原生 19.6.1 旧版缓存可持久化错误推断，且原定义没有发生修改。
    const entries = new Map([[filePath, { signature: `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`,
      agent: { filePath, source: "project", name: "no-spawn", description: "禁派", tools: ["task"],
        systemPrompt: "旧快照。", spawns: "*" },
    }]]);
    const snapshot = join(root, "previous.cache");
    await Bun.write(snapshot, serialize({ version: `${LOCKED_OMP_VERSION}:4`, entries }));
    const role = await createAgentFileCache(snapshot).load(filePath, "project");
    expect(role?.spawns).toEqual([]);
    expect(role?.systemPrompt.trim()).toBe("只执行本级。");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
