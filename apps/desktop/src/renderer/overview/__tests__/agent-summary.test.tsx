import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SubagentEvent } from '@omp-bot/protocol';
import { reduceEvents } from '../../runtime/reduce';
import { collaboration } from '../../subagents/model';
import { AgentSummary } from '../index';

function overview(...events: Partial<SubagentEvent>[]) {
  const turn = reduceEvents({ id: 'turn', started: 1, user: '核对', blocks: [] },
    events.map((event, i) => ({ type: 'subagent', subagent: {
      kind: 'start', id: String(i), at: i + 2, turnId: 'turn', batchId: 'batch', agentId: 'agent', ...event,
    } })), 10);
  return renderToStaticMarkup(<AgentSummary view={collaboration([turn])} requests={[]} read={new Map()}
    stopping={() => false} pane={false} openList={() => {}} open={() => {}} />);
}

test('会话概览在代理名下展示当前工具意图', () => {
  const html = overview({ name: 'AgentMotion', text: '检查动画' },
    { kind: 'tool', toolName: 'read', text: '检查代理动画开关' });
  expect(html).toContain('AgentMotion');
  expect(html).toContain('>检查代理动画开关</small>');
});

test('尚未使用工具时概览显示委派内容', () => {
  expect(overview({ name: 'AgentMotion', text: '检查动画' })).toContain('>检查动画</small>');
});

test('连续工具仅取最后一次说明，不使用后续消息或最终输出', () => {
  const events: Partial<SubagentEvent>[] = [{ name: 'AgentMotion', text: '检查动画' },
    { kind: 'tool', text: '旧工具' }, { kind: 'tool', text: '检查\n开关' },
    { kind: 'message', text: '补充消息', from: 'child' }];
  const html = overview(...events);
  expect(html).toContain('>检查 开关</small>');
  expect(html).not.toContain('旧工具');
  expect(html).not.toContain('补充消息');
  const settled = overview(...events, { kind: 'finish', text: '最终输出', status: 'done' });
  expect(settled).toContain('检查动画');
  expect(settled).not.toContain('最终输出');
  expect(settled).not.toContain('检查 开关');
  expect(overview(...events, { kind: 'tool' })).toContain('检查动画');
  expect(overview({ name: 'AgentMotion' })).not.toContain('overview-agent-intent');
});
