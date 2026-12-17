/** 计划 Markdown 标题提取工具测试（跳过围栏代码块并裁剪尾缀井号）。 */
import { expect, test } from "bun:test";
import { extractPlanHeadings } from "./toc";

test("extractPlanHeadings 提取 H1-H3 且忽略围栏代码块内的伪标题", () => {
  const md = [
    "# 重构冷读索引 ##",
    "正文说明",
    "```bash",
    "# 这是注释不是标题",
    "## 也不是标题",
    "```",
    "## 1. 目标与边界",
    "~~~md",
    "### 代码块里的标题",
    "~~~",
    "### 1.1 关键约束",
    "#### 四级标题忽略",
    "## 2. 验证方案",
  ].join("\n");

  expect(extractPlanHeadings(md)).toEqual([
    { level: 1, text: "重构冷读索引", index: 0 },
    { level: 2, text: "1. 目标与边界", index: 1 },
    { level: 3, text: "1.1 关键约束", index: 2 },
    { level: 2, text: "2. 验证方案", index: 3 },
  ]);
});
