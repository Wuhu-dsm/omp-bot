import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SubagentEvent } from '@omp-bot/protocol';
import type { Turn } from '../../model';
import { reduceEvents } from '../../runtime/reduce';
import { SubagentContext, type SubagentNavigation } from '../context';
import { collaboration } from '../model';
import { RunningSubagentsBar } from '../running-bar';

function nav(...events: Partial<SubagentEvent>[]): SubagentNavigation {
  const base: Turn = { id: 't', started: 1, user: '任务', blocks: [] };
  const turn = reduceEvents(base, events.map((event, i) => ({
    type: 'subagent' as const,
    subagent: {
      id: `e${i}`, kind: 'start', at: 10 + i, turnId: 'wt', batchId: 'b', agentId: 'a1',
      ...(event.kind === undefined || event.kind === 'start' ? { name: '子代理甲', avatar: 4 } : {}),
      ...event,
    } as SubagentEvent,
  })), 50);
  return { view: collaboration([turn]), open() {}, stopping: () => false, covered: false };
}

test('没有运行中的子代理时不渲染胶囊条', () => {
  const settled = nav(
    { id: 's1', kind: 'start', agentId: 'a1', text: '检查' },
    { id: 'f1', kind: 'finish', agentId: 'a1', status: 'done', text: '完成' },
  );
  const html = renderToStaticMarkup(<SubagentContext.Provider value={settled}><RunningSubagentsBar /></SubagentContext.Provider>);
  expect(html).toBe('');
});

test('存在活跃子代理时渲染动效头像、名称、实时意图及多实例计数', () => {
  const active = nav(
    { id: 's1', kind: 'start', agentId: 'a1', name: '前端核查', avatar: 1, text: '核查组件样式' },
    { id: 't1', kind: 'tool', agentId: 'a1', toolName: 'read', text: '读取 workspace.css' },
    { id: 's2', kind: 'start', agentId: 'a2', name: '协议核查', avatar: 5, text: '检查协议定义' },
    { id: 's3', kind: 'start', agentId: 'a3', name: '已完成代理', avatar: 6, text: '旧任务' },
    { id: 'f3', kind: 'finish', agentId: 'a3', status: 'done', text: 'ok' },
  );
  const html = renderToStaticMarkup(<SubagentContext.Provider value={active}><RunningSubagentsBar /></SubagentContext.Provider>);
  expect(html).toContain('data-running-subagents="2"');
  expect(html).toContain('2 位运行中');
  expect(html).toContain('前端核查');
  expect(html).toContain('读取 workspace.css');
  expect(html).toContain('协议核查');
  expect(html).toContain('检查协议定义');
  expect(html).toContain('data-avatar-running="true"');
  expect(html).not.toContain('已完成代理');
});
