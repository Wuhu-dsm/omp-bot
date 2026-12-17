import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool, Turn } from '../../model';
import { historyTurns } from '../../runtime/reduce';
import { shortNames } from '../groups';
import { ToolGroup, type TurnViewState } from '../tool-group';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function view(): TurnViewState {
  return { historyOpen: true, live: false, groups: new Map(), offsets: new Map(), disclosures: new Map() };
}

function read(id: string, patch: Partial<Tool> = {}): Tool {
  return { id, name: 'read', status: 'success', output: '', started: 1, args: { path: `${id}.ts` },
    read: { source: 'file', target: `${id}.ts`, result: 'lines', ranges: [{ start: 7, end: 9 }] }, ...patch };
}

function render(tools: Tool[], memory: TurnViewState, live = false) {
  const blocks: Turn['blocks'] = tools.map(tool => ({ kind: 'tool', tool }));
  return renderToStaticMarkup(<SystemUI theme="light"><ToolGroup chatId="read-bundle" tools={tools} memory={memory}
    live={live} active={live} names={shortNames(blocks)} /></SystemUI>);
}

test('单次读取保留原预览；连续读取冷读默认折叠，不把段落计为不同文件', () => {
  const [cold] = historyTurns([{ role: 'user', text: '读两个文件', messageCount: 1, recording: {
    anchorId: 'read-history', started: 1, ended: 8,
    activities: ['first', 'same', 'other'].flatMap((id, index) => {
      const at = 1 + index * 2;
      const path = `${id === 'other' ? 'other' : 'first'}.ts`;
      const snapshot = { path, text: '代码', read: { source: 'file' as const, target: path, result: 'lines' as const,
        ranges: [{ start: 7 + index, end: 9 + index }] } };
      return [
        { at, after: 0, event: { type: 'tool_start' as const, toolCallId: id, toolName: 'read', payload: { path } } },
        { at: at + 1, after: 0, event: { type: 'tool_end' as const, toolCallId: id, payload: { snapshot, read: snapshot.read } } },
      ];
    }),
  } }]);
  const tools = cold.blocks.flatMap(block => block.kind === 'tool' ? [block.tool] : []);
  const single = render(tools.slice(0, 1), view());
  expect(single).not.toContain('data-read-bundle');
  expect(single).toContain('first.ts 的第 7–9 行');
  const memory = view();
  memory.groups.set('first', true);
  const collapsed = render(tools, memory);
  expect(collapsed).toContain('data-read-bundle="first"');
  expect(collapsed).toContain('已读取 2 个文件');
  expect(collapsed).not.toContain('data-call="first"');
  expect(collapsed).not.toContain('data-call="same"');
  expect(collapsed).not.toContain('data-call="other"');
});

test('收起时仍保留真实失败和执行中，显式展开回放逐项保留顺序及行段', () => {
  const successful = read('ok');
  const failure = read('denied', { read: { source: 'file', target: 'denied.ts', result: 'error' }, output: '拒绝访问' });
  const running = read('last', { status: 'running' });
  const memory = view();
  const collapsed = render([successful, failure, running], memory, true);
  expect(collapsed).toContain('1 次失败');
  expect(collapsed).toContain('data-call="denied" data-tool="read" data-state="error"');
  expect(collapsed).toContain('拒绝访问');
  expect(collapsed).toContain('data-call="last" data-tool="read" data-state="running"');
  expect(collapsed).not.toContain('data-call="ok"');
  memory.readBundles = new Map([['ok', true]]);
  const replay = render([successful, failure, { ...running, status: 'success' }], memory);
  expect([...replay.matchAll(/data-call="([^"]+)"/g)].map(match => match[1])).toEqual(['ok', 'denied', 'last']);
  expect(replay).toContain('ok.ts 的第 7–9 行');
});

test('流式阶段后续工具不收起用户打开的读取段，轮次结束后默认收起，显式展开后再按手选显示', () => {
  const tools = [read('first'), read('second'), read('shell-a', { name: 'bash' }), read('shell-b', { name: 'bash' })];
  const memory = view();
  delete memory.historyOpen;
  expect(render(tools, memory, true)).not.toContain('data-read-bundle');
  memory.readBundles = new Map([['first', true]]);
  expect(render(tools, memory, true)).toContain('data-call="first"');
  const turn: Turn = { id: 'done', user: '', started: 1, ended: 2, blocks: tools.map(tool => ({ kind: 'tool', tool })) };
  const settled = () => renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="read-bundle" turn={turn}
    pending={false} latest memory={memory} editable={false} editReady={false} editSubmitting={false} /></SystemUI>);
  // 整轮结束后默认收起，不因流式期间展开过读取段而强行展开整轮过程。
  expect(settled()).not.toContain('data-read-bundle');
  memory.historyOpen = true;
  expect(settled()).toContain('data-call="first"');
  memory.readBundles.set('first', false);
  expect(settled()).not.toContain('data-call="first"');
  memory.readBundles.set('first', true);
  memory.groups.set('first', false);
  expect(settled()).not.toContain('data-read-bundle');
  memory.groups.delete('first');
  memory.historyOpen = false;
  expect(settled()).not.toContain('data-read-bundle');
});
