import { describe, expect, test } from "bun:test";
import { parsePosixProcessTable, selectPosixOwnedDescendants } from "../posix-process-tree.ts";

describe("POSIX 进程树清理目标筛选", () => {
  test("同时捕获直系子孙、独立进程组与已被 PID 1 收养的 Bash 会话后代，并排除共享守护进程子树", () => {
    const table = parsePosixProcessTable([
      "  100     1   100 /opt/omp-bot-worker --pipe /tmp/omp-1.sock",
      "  101   100   100 /opt/omp-bot-worker __omp_worker_js_eval_process",
      "  102     1   102 /usr/local/bin/bun direct.mjs OMP_BASH_SESSION=sess-a@100 PATH=/usr/bin",
      "  103     1   103 /usr/local/bin/bun nohup.mjs FOO=1 OMP_BASH_SESSION=sess-a@100",
      "  104   103   103 /bin/sleep 60",
      "  105     1   105 /usr/local/bin/bun other.mjs OMP_BASH_SESSION=sess-a@1000",
      "  200     1   200 /opt/omp-bot-worker __omp_worker_daemon",
      "  201   200   201 /usr/local/bin/bun service.mjs",
      "  202   201   201 /bin/sleep 60",
      "  300   100   300 /opt/omp-bot-worker __omp_worker_daemon",
      "  301   300   301 /usr/local/bin/bun service-child.mjs OMP_BASH_SESSION=sess-a@100",
      "  999     1   999 /usr/local/bin/bun host-self.mjs",
    ].join("\n"));

    const result = selectPosixOwnedDescendants(table, 100, 999);
    expect(result.rootAlive).toBe(true);
    expect(result.descendants.sort((a, b) => a - b)).toEqual([101, 102, 103, 104]);
  });

  test("根进程崩溃退出后仍能按 OMP_BASH_SESSION 精确回收后代，且不误伤相似前缀 PID", () => {
    const table = parsePosixProcessTable([
      "  501     1   501 /usr/local/bin/bun nested.mjs OMP_BASH_SESSION=abc@50",
      "  502   501   502 /usr/local/bin/bun grand.mjs",
      "  503     1   503 /usr/local/bin/bun unrelated.mjs OMP_BASH_SESSION=abc@500",
    ].join("\n"));

    const result = selectPosixOwnedDescendants(table, 50, 999);
    expect(result.rootAlive).toBe(false);
    expect(result.descendants.sort((a, b) => a - b)).toEqual([501, 502]);
  });
});
