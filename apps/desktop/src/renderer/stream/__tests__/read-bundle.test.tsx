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

test('连续读取取消二次折叠：展开工具组后按顺序直接平铺每项读取，组头仍按文件去重计数', () => {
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
  const expanded = render(tools, memory);
  expect(expanded).not.toContain('data-read-bundle');
  expect(expanded).not.toContain('已读取 2 个文件');
  expect(expanded).toContain('读取了 2 个文件');
  expect([...expanded.matchAll(/data-call="([^"]+)"/g)].map(match => match[1])).toEqual(['first', 'same', 'other']);
  expect(expanded).toContain('first.ts 的第 7–9 行');
});

test('包含失败与运行中的连续读取在同组按顺序平铺，不生成二次读取折叠段', () => {
  const successful = read('ok');
  const failure = read('denied', { read: { source: 'file', target: 'denied.ts', result: 'error' }, output: '拒绝访问' });
  const running = read('last', { status: 'running' });
  const memory = view();
  const liveHtml = render([successful, failure, running], memory, true);
  expect(liveHtml).not.toContain('data-read-bundle');
  expect(liveHtml).toContain('data-call="ok"');
  expect(liveHtml).toContain('data-call="denied" data-tool="read" data-state="error"');
  expect(liveHtml).toContain('拒绝访问');
  expect(liveHtml).toContain('data-call="last" data-tool="read" data-state="running"');
  expect([...liveHtml.matchAll(/data-call="([^"]+)"/g)].map(match => match[1])).toEqual(['ok', 'denied', 'last']);
});

test('检索、读取、写入与命令在同组按顺序平铺，轮次结束后默认收起，手动展开组后完整平铺', () => {
  const tools = [
    read('search-1', { name: 'grep', args: { pattern: 'foo' }, read: undefined, presentation: { kind: 'grep', matches: 2, fileCount: 1, files: [] } }),
    read('first'),
    read('second'),
    read('write-1', { name: 'write', args: { path: 'out.ts' }, read: undefined }),
    read('shell-a', { name: 'bash', args: { command: 'bun test' }, read: undefined }),
  ];
  const memory = view();
  delete memory.historyOpen;
  const turn: Turn = { id: 'done', user: '', started: 1, ended: 2, blocks: tools.map(tool => ({ kind: 'tool', tool })) };
  const settled = () => renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="read-bundle" turn={turn}
    pending={false} latest memory={memory} editable={false} editReady={false} editSubmitting={false} /></SystemUI>);
  // 整轮结束后默认收起
  expect(settled()).not.toContain('data-call="first"');
  memory.historyOpen = true;
  memory.groups.set('search-1', true);
  const expanded = settled();
  expect(expanded).not.toContain('data-read-bundle');
  expect([...expanded.matchAll(/data-call="([^"]+)"/g)].map(match => match[1])).toEqual(['search-1', 'first', 'second', 'write-1', 'shell-a']);
  memory.groups.set('search-1', false);
  expect(settled()).not.toContain('data-call="first"');
});
