import { expect, test } from "bun:test";
import { join } from "node:path";
import { childEnv, profile } from "../profile.ts";
import { run } from "./fixture.ts";
import { sample } from "./loopback.ts";

test(
  "resume Swift sessions and deny through the public socket",
  () =>
    run(async (lab) => {
      const client = join(lab.p.temp, process.platform === "win32" ? "client.exe" : "client");
      const source = join(import.meta.dir, "swift", "Headless.swift");
      // A separate client home gets neither SDK location nor Runner discovery settings.
      const env = childEnv({ ...lab.options, p: profile(join(lab.p.temp, "client-home")) });
      for (const key of Object.keys(env)) {
        if (key.startsWith("V5_") || key === "PI_NATIVES_DIR") delete env[key];
      }
      const buildEnv = { ...env };
      for (const key of ["SDKROOT", "DEVELOPER_DIR", "INCLUDE", "LIB", "LIBPATH", "WindowsSdkDir", "WindowsSDKVersion"]) {
        if (process.env[key]) buildEnv[key] = process.env[key]!;
      }
      const moduleCache = process.env.SWIFT_MODULECACHE_PATH ?? join(lab.p.temp, "swift-modules");
      const compiler = Bun.spawn(
        ["swiftc", "-swift-version", "6", "-module-cache-path", moduleCache, source, "-o", client],
        { cwd: lab.p.temp, env: buildEnv, stdout: "ignore", stderr: "inherit", timeout: 90000 },
      );
      expect(await compiler.exited).toBe(0);
      await lab.start();

      async function send(commands: string[]) {
        const proc = Bun.spawn([client, lab.p.api, join(lab.p.bot, "server.token")], {
          stdin: commands.length ? new TextEncoder().encode(commands.join("\n") + "\n") : "ignore",
          cwd: lab.p.temp,
          env,
          stdout: "pipe",
          stderr: "inherit",
          timeout: 20000,
        });
        const lines = (await new Response(proc.stdout).text()).trim().split("\n");
        expect(await proc.exited).toBe(0);
        expect(lines).toHaveLength(commands.length + 1);
        return JSON.parse(lines[0]!).rows;
      }

      const observer = await lab.connect();
      const before = await observer.status();
      expect(before.runnerPid).toBeNull();
      expect(await send([])).toBe(0);
      const after = await observer.status();
      expect(after.changes).toBe(before.changes);
      expect(after.runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(0);
      observer.close();

      expect(await send(["ask"])).toBe(0);
      expect(lab.model.posts).toHaveLength(2);
      expect(await send(["resume", "deny"])).toBe(2);
      expect(lab.model.posts).toHaveLength(5);
      const context = JSON.stringify(lab.model.posts[2]!.messages);
      expect(context).toContain("FINISH_V5_ALPHA");
      expect(context).not.toContain("V5_BETA");
      const tool = lab.model.posts[4]!.messages.find((m) => m.role === "tool");
      expect(tool).toBeDefined();
      expect(JSON.stringify(tool)).not.toContain(sample);
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "deny" }]);
      expect(lab.sql("SELECT count(*) AS n FROM runs WHERE state='completed'")).toEqual([{ n: 4 }]);
    }),
  150000,
);
