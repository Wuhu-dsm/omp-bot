import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SubagentEvent } from '@omp-bot/protocol';
import type { Turn } from '../../model';
import { reduceEvents } from '../../runtime/reduce';
import { AgentAvatar } from '../avatar';
import { turnCollaboration } from '../model';
import { AgentEvent, BatchCard, collapseBatchDisclosures, type DisclosureMemory } from '../timeline';

function activity(toolName: string) {
  return renderToStaticMarkup(<AgentEvent event={{ id: 'activity', agentId: 'worker', batchId: 'batch', turnId: 'turn', at: 100,
    kind: 'tool', toolName, text: 'Write the notes without translating this sentence.' }}
    memory={{ disclosures: new Map(), offsets: new Map() }} expanded={false} />);
}

function batchOf(...events: Partial<SubagentEvent>[]) {
  const base: Turn = { id: 'view-turn', started: 100, user: '测试', blocks: [] };
  const turn = reduceEvents(base, events.map((event, index) => ({
    type: 'subagent' as const,
    subagent: {
      id: `e${index}`, kind: 'start', at: 1000 + index * 60_000, turnId: 't1', batchId: 'b1', agentId: 'a1',
      name: '审阅员', avatar: 2, ...event,
    } as SubagentEvent,
  })), 2000);
  return turnCollaboration(turn).batches.get('b1')!;
}

test('文件行动使用中文标签，仍可核对原生工具名且不把意图混进收起的标题', () => {
  const row = activity('write');
  expect(row).toContain('写入文件');
  expect(row).toContain('title="write"');
  expect(row).not.toContain('Write the notes');
});

test('未内置的工具仍显示准确标识，不能被误称为另一种动作', () => {
  const row = activity('vendor-tool');
  expect(row).toContain('调用工具');
  expect(row).toContain('<code>vendor-tool</code>');
});

test('像素头像在运行态标记 data-avatar-running，非运行态不标记', () => {
  expect(renderToStaticMarkup(<AgentAvatar avatar={1} active />)).toContain('data-avatar-running="true"');
  expect(renderToStaticMarkup(<AgentAvatar avatar={1} />)).not.toContain('data-avatar-running');
});

test('BatchCard 按派发实例原位更新状态并展示意图摘要，不追加重复完成行', () => {
  const batch = batchOf(
    { id: 's1', kind: 'start', agentId: 'a1', name: '探查员', avatar: 1, text: '检查接口定义' },
    { id: 't1', kind: 'tool', agentId: 'a1', toolName: 'grep', text: '搜索路由声明' },
    { id: 's2', kind: 'start', agentId: 'a2', name: '核验员', avatar: 3, text: '核验单元测试' },
    { id: 'r2', kind: 'retry', agentId: 'a2', attempt: 1, limit: 2, delayMs: 1000, text: '限流重试' },
    { id: 'f2', kind: 'finish', agentId: 'a2', status: 'done', text: '所有测试通过' },
  );
  const memory: DisclosureMemory = { disclosures: new Map([['batch:b1', true]]), offsets: new Map() };
  const html = renderToStaticMarkup(<BatchCard batch={batch} memory={memory} />);
  // 每位实例只占 1 个 <li> 行（共 2 位，而非 start+retry+finish 叠加成 4 行）
  expect(html.match(/<li\b/g)?.length).toBe(2);
  // 运行中实例：动效头像 + 活跃标记 + 实时工具意图
  expect(html).toContain('data-subagent-id="a1"');
  expect(html).toContain('data-subagent-active="true"');
  expect(html).toContain('data-avatar-running="true"');
  expect(html).toContain('搜索路由声明');
  // 已完成实例：原位更新为已完成 + 行内查看结果 + 回退任务标题
  expect(html).toContain('data-subagent-id="a2"');
  expect(html).toContain('已完成');
  expect(html).toContain('查看结果');
  expect(html).toContain('核验单元测试');
});

test('收起外层批次卡片时清除该批次内嵌 result 展开状态', () => {
  const batch = batchOf(
    { id: 's1', kind: 'start', agentId: 'a1', name: '甲', text: '任务一' },
    { id: 'f1', kind: 'finish', agentId: 'a1', status: 'done', text: '完成一' },
    { id: 's2', kind: 'start', agentId: 'a2', name: '乙', text: '任务二' },
    { id: 'f2', kind: 'finish', agentId: 'a2', status: 'failed', text: '失败原因' },
  );
  const memory: DisclosureMemory = {
    disclosures: new Map([
      ['batch:b1', true],
      ['result:f1', true],
      ['result:f2', true],
      ['result:other-batch', true],
    ]),
    offsets: new Map(),
  };
  collapseBatchDisclosures(memory, batch);
  expect(memory.disclosures.has('result:f1')).toBe(false);
  expect(memory.disclosures.has('result:f2')).toBe(false);
  expect(memory.disclosures.get('result:other-batch')).toBe(true);
});
