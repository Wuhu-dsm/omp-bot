/** SDK 不能把缺失或多单元结果投影成单个 Eval 作业退出码。 */
import { expect, it } from "bun:test";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { reportedExit } from "./job-history.ts";

it("仅补取单个 Eval 单元的真实数值退出码", async () => {
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
  const cases = [
    { cells: [{ exitCode: 0 }], expected: 0 },
    { cells: [{ exitCode: 37 }], expected: 37 },
    { cells: [{ exitCode: "23", output: "exit 23" }], expected: undefined },
    { cells: [{ output: "exit 23" }], expected: undefined },
    { cells: [{ exitCode: 23 }, {}], expected: undefined },
    { cells: [{ exitCode: 23 }, { exitCode: 23 }], expected: undefined },
    { cells: [{ exitCode: 0 }, { exitCode: 23 }], expected: undefined },
  ];
  try {
    for (const { cells, expected } of cases) {
      const id = manager.register("eval", "退出事实回归", async ({ reportProgress }) => {
        await reportProgress("exit 23", { cells });
        throw new Error("exit 23");
      });
      const job = manager.getJob(id)!;
      await job.promise;
      expect(reportedExit(job)).toBe(expected);
    }
  } finally {
    await manager.dispose();
  }
});
