import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SubagentEvent } from '@omp-bot/protocol';
import { SystemUI } from '../../components/ui';
import type { Chat, Turn } from '../../model';
import { reduceEvents } from '../../runtime/reduce';
import { bootTestWorkbench } from '../../stream/__tests__/boot';
import type { TurnViewState } from '../../stream/tool-group';
import { SubagentContext } from '../context';
import { agentKey, collaboration } from '../model';
import { AgentDetail, AgentTree, collapseTreeBranch } from '../rail';

beforeAll(bootTestWorkbench);

function memory(): TurnViewState {
  return { live: true, groups: new Map(), readBundles: new Map(), offsets: new Map(), disclosures: new Map() };
}

function makeChat(turn: Turn): Chat {
  return {
    id: 'chat-1', name: 'repo', cwd: '', title: '测试会话', updated: 100, pinned: false,
    turns: [turn], running: true, requests: [], queue: [], paused: false,
    draft: { text: '', files: [], choices: {}, permission: 'always-ask-cached' },
  };
}

function sub(id: string, kind: SubagentEvent['kind'], patch: Partial<SubagentEvent> = {}) {
  return {
    type: 'subagent' as const,
    subagent: {
      id, kind, at: 100, turnId: 'wt', batchId: 'b1', agentId: 'a1', name: '分析员', avatar: 2, ...patch,
    } as SubagentEvent,
  };
}

test('子代理详情复用主会话流组件展示用户气泡、工具组与助手正文，无旧折叠消息框', () => {
  const turn = reduceEvents({ id: 't1', started: 10, user: '主任务', blocks: [] }, [
    sub('s1', 'start', { text: '请核查协议与测试', at: 10 }),
    sub('st0', 'stream', { at: 11, stream: { type: 'message_start', role: 'assistant' } }),
    sub('st1', 'stream', { at: 12, stream: { type: 'tool_start', toolCallId: 'c1', toolName: 'bash', intent: '运行协议测试', payload: { command: 'bun test' } } }),
    sub('st2', 'stream', { at: 15, stream: { type: 'tool_end', toolCallId: 'c1', toolName: 'bash', isError: false, payload: { text: '3 pass', exitCode: 0 } } }),
    sub('st3', 'stream', { at: 18, stream: { type: 'message_end', role: 'assistant', payload: { text: '核查完成，全部通过。' } } }),
    sub('m1', 'message', { at: 20, from: 'user', text: '再顺便看一下类型检查' }),
    sub('f1', 'finish', { at: 25, status: 'done', text: '核查完成，全部通过。' }),
  ], 30);
  const view = collaboration([turn]);
  const agent = view.agents.get(agentKey('wt', 'a1'))!;
  const html = renderToStaticMarkup(
    <SystemUI theme="light">
      <SubagentContext.Provider value={{ view, open() {}, stopping: () => false, covered: false }}>
        <AgentDetail agent={agent} turn={turn} memory={memory()} expanded={false} chat={makeChat(turn)} locate={() => {}} />
      </SubagentContext.Provider>
    </SystemUI>,
  );
  expect(html).toContain('desktop-stream');
  expect(html).toContain('user-bubble stream-user');
  expect(html).toContain('请核查协议与测试');
  expect(html).toContain('再顺便看一下类型检查');
  expect(html).toContain('data-group="c1"');
  expect(html).toContain('运行协议测试');
  expect(html).toContain('核查完成，全部通过。');
  expect(html).not.toContain('来自主代理的消息');
  expect(html).not.toContain('sa-message-scroll');
});

test('旧冷历史仅有 kind=tool 事实时也能平滑渲染到统一 ToolGroup', () => {
  const turn: Turn = {
    ...reduceEvents({ id: 't-cold', started: 10, user: '冷历史', blocks: [] }, [
      sub('s1', 'start', { text: '旧会话委派', at: 10 }),
      sub('tool-1', 'tool', { toolName: 'read', text: 'README.md', at: 12 }),
      sub('f1', 'finish', { status: 'done', text: '冷历史结果', at: 20 }),
    ], 20),
    replayed: true,
    ended: 25,
  };
  const view = collaboration([turn]);
  const agent = view.agents.get(agentKey('wt', 'a1'))!;
  const html = renderToStaticMarkup(
    <SystemUI theme="light">
      <SubagentContext.Provider value={{ view, open() {}, stopping: () => false, covered: false }}>
        <AgentDetail agent={agent} turn={turn} memory={memory()} expanded={false} chat={makeChat(turn)} locate={() => {}} />
      </SubagentContext.Provider>
    </SystemUI>,
  );
  expect(html).toContain('desktop-stream');
  expect(html).toContain('data-group="tool-1"');
  expect(html).toContain('README.md');
  expect(html).toContain('冷历史结果');
});

test('AgentTree 展示活跃工具意图，收起父节点时递归清除所有后代展开状态', () => {
  const turn = reduceEvents({ id: 't-tree', started: 1, user: '多层任务', blocks: [] }, [
    sub('s-root', 'start', { agentId: 'root', name: '根代理', text: '协调整体' }),
    sub('t-root', 'tool', { agentId: 'root', toolName: 'grep', text: '检索符号引用' }),
    sub('s-mid', 'start', { agentId: 'mid', parentId: 'root', batchId: 'b2', name: '中层代理', text: '中层任务' }),
    sub('s-leaf', 'start', { agentId: 'leaf', parentId: 'mid', batchId: 'b3', name: '叶代理', text: '叶任务' }),
  ], 10);
  const view = collaboration([turn]);
  const rootKey = agentKey('wt', 'root');
  const midKey = agentKey('wt', 'mid');
  const leafKey = agentKey('wt', 'leaf');
  const branches = new Map<string, boolean>([
    [rootKey, true],
    [midKey, true],
    [leafKey, true],
  ]);
  const html = renderToStaticMarkup(
    <AgentTree chat={makeChat(turn)} view={view} branches={branches} read={new Map()} open={() => {}} stopping={() => false} now={15} />,
  );
  expect(html).toContain('检索符号引用');
  expect(html).toContain('data-avatar-running="true"');

  const group = new Map<string | undefined, typeof view.agents extends Map<string, infer V> ? V[] : never>([
    [undefined, [view.agents.get(rootKey)!]],
    [rootKey, [view.agents.get(midKey)!]],
    [midKey, [view.agents.get(leafKey)!]],
  ]);
  collapseTreeBranch(branches, rootKey, group);
  expect(branches.get(rootKey)).toBe(false);
  expect(branches.has(midKey)).toBe(false);
  expect(branches.has(leafKey)).toBe(false);
});
