/** 只在独立子进程和临时守护进程下验证服务控制。 */
import { expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

it("核对真实服务的停止权限、PTY / 非 PTY 日志尾窗和代次", async () => {
  const tmp = tmpdir();
  await mkdir(tmp, { recursive: true });
  const root = await mkdtemp(join(await realpath(tmp), "omp-lease-probe-"));
  try {
    const fixture = fileURLToPath(new URL("./verification/project-services-probe.mjs", import.meta.url));
    const child = Bun.spawn([process.execPath, "--no-env-file", fixture, root], {
      cwd: root, stdin: "ignore", stdout: "ignore", stderr: "pipe",
    });
    const [exit, error] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    expect({ exit, error }).toEqual({ exit: 0, error: "" });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 20_000);
