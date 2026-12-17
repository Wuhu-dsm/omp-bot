/** 从 Markdown 计划正文提取章节标题（跳过围栏代码块），供按需目录浮层跳转。 */

/** 计划章节目录条目。 */
export interface PlanHeading {
  /** 标题序号（对应渲染后正文内第 N 个 h1-h3 节点）。 */ index: number;
  /** 标题层级（1-3）。 */ level: number;
  /** 去除 Markdown 标记后的标题文本。 */ text: string;
}

/** 扫描 H1–H3 标题并忽略代码围栏内的井号注释。 */
export function extractPlanHeadings(markdown: string): PlanHeading[] {
  const headings: PlanHeading[] = [];
  let inFence = false;
  for (const raw of markdown.split(/\r?\n/u)) {
    const line = raw.trim();
    if (/^(?:```|~~~)/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,3})\s+(.+?)\s*#*$/u.exec(line);
    if (!match) continue;
    const clean = match[2]!.replace(/`([^`]+)`/gu, '$1').replace(/\*\*([^*]+)\*\*/gu, '$1').trim();
    if (clean) headings.push({ index: headings.length, level: match[1]!.length, text: clean });
  }
  return headings;
}
