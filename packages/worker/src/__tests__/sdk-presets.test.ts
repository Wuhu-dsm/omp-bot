import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

test.each([
  ["selection", "无指定模型时采用预设，角色等级优先，未配置预设时恢复基础默认"],
  ["legacy", "无预设旧分支保留恢复选择器等级，删除预设不丢模型或重复写入"],
  ["route-level", "旧等级后缀不覆盖上游路由，真实目录中的同名字面模型仍严格区分"],
  ["literal-preset", "预设选中字面 :low 模型后，冷恢复沿用完整身份而不是同名基础模型"],
  ["restore-role", "无历史等级时仅同一模型的角色显式等级优先于预设，失效角色不阻断恢复"],
  ["branch", "活动分支的清除、会话编辑、历史模型和等级跨冷恢复隔离"],
  ["project", "项目只提供路由，缺失或不在许可范围的默认模型不得静默替换"],
])("受管预设 %s：%s", (scenario) => {
  const { cwd, env, args, cleanup } = createSandbox();
  try {
    execFileSync(
      managedBun(),
      [...args, join(import.meta.dirname, "sdk-presets.bun.ts"), scenario],
      {
        cwd,
        env,
        timeout: 15_000,
        stdio: "pipe",
      },
    );
  } finally {
    cleanup();
  }
});
