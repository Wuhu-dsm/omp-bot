/** 一个用例一份原生配置，子进程退出释放 SQLite 等句柄后再由父进程清理。 */
import { test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 从指定测试文件只运行带唯一编号的场景，不继承用户模型、密钥与缓存。 */
export function isolatedSession(file: string) {
  return (key: string, title: string, run: (root: string) => Promise<void>) => {
    const prefix = `${key}：`;
    test(`${prefix}${title}`, async () => {
      const isolated = process.env.OMP_SESSION_TEST_ROOT;
      if (isolated) return run(isolated);
      const root = await mkdtemp(join(tmpdir(), "omp-session-"));
      try {
        const child = Bun.spawn([process.execPath, "--no-env-file", "test", file, "--test-name-pattern", prefix], {
          cwd: root, stdout: "pipe", stderr: "pipe", timeout: 14_000, windowsHide: true,
          env: {
            PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
            HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
            XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, XDG_DATA_HOME: root, XDG_STATE_HOME: root,
            TEMP: root, TMP: root, TMPDIR: root, PI_CODING_AGENT_DIR: join(root, "agent"),
            OMP_SESSION_TEST_ROOT: root, PI_NO_TITLE: "1", PI_AUTH_NO_BORROW: "1",
          },
        });
        const [code, stdout, stderr] = await Promise.all([
          child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
        ]);
        if (code !== 0) throw new Error(stderr + stdout);
      } finally {
        await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    }, 17_000);
  };
}
