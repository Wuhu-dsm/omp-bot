/** 与 /context 的分类顺序、占比取整及方格覆盖规则一致。 */
import type { ContextCategory, ContextSnapshot } from '@omp-bot/protocol';

export const labels = {
  'system-prompt': '系统提示', 'instruction-files': '指令文件', skills: '技能',
  'built-in-tools': '内置工具定义', 'custom-tools': '自定义工具定义',
  'user-messages': '用户与开发者消息', 'assistant-messages': '助手回复', 'assistant-thinking': '助手思考',
  'tool-calls': '工具调用', 'tool-output': '工具输出',
} satisfies Record<ContextCategory, string>;
const keys = Object.keys(labels) as ContextCategory[];
export const count = new Intl.NumberFormat('zh-CN').format;
export const cellCount = 16 * 16;

/** 不能让非零占用四舍五入成零，也不能把未满的窗口报作已满。 */
export function share(part: number, total: number) {
  if (!total) return '未知';
  const value = Math.round(part / total * 1000) / 10;
  if (!value && part > 0) return '<0.1%';
  if (value === 100 && part < total) return '>99.9%';
  return `${value}%`;
}

export interface Segment {
  /** 标识及配色。 */ id: ContextCategory | 'used' | 'free' | 'reserve';
  /** 分类名称。 */ label: string;
  /** 实际分摊的词元数。 */ tokens: number;
  /** 左闭右开的词元区间。 */ start: number;
  /** 结束边界。 */ end: number;
}

/** 用真实词元范围求每格的主要分类；不为极小分类强占一格。 */
export function contextMap({ tokens, categories, reserve = 0 }: ContextSnapshot, limit: number) {
  let cursor = 0;
  function segment(id: Segment['id'], label: string, amount: number): Segment {
    const start = cursor;
    cursor += amount;
    return { id, label, tokens: amount, start, end: cursor };
  }
  const used = categories ? keys.map(key => segment(key, labels[key], categories[key] ?? 0))
    : [segment('used', '已用', tokens)];
  const free = segment('free', '可用空间', Math.max(0, limit - tokens - reserve));
  const buffer = segment('reserve', '自动压缩预留', reserve);
  const ranges = [...used, free, buffer];
  const cells = [];
  let first = 0;
  const width = limit / cellCount;
  for (let i = 0; width > 0 && i < cellCount; i++) {
    const start = i * width;
    const end = start + width;
    while (ranges[first].end <= start) first++;
    let owner = ranges[first];
    let coverage = 0;
    for (let j = first; j < ranges.length && ranges[j].start < end; j++) {
      const part = ranges[j];
      const overlap = Math.min(end, part.end) - Math.max(start, part.start);
      if (overlap > coverage) {
        owner = part;
        coverage = overlap;
      }
    }
    cells.push({ owner, start, end, full: coverage / width >= 0.7 });
  }
  return { cells, used, free, buffer };
}
