import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool, Turn } from '../../model';
import type { TurnViewState } from '../tool-group';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function render(memory: TurnViewState, status: Tool['status'] = 'success', another = false, finished = false) {
  const tool: Tool = { id: 'first', name: 'bash', status, started: 1, args: { command: 'echo test' }, output: '' };
  const turn: Turn = { id: 'stream', user: '查看文件', started: 1, ended: finished ? 5 : undefined, blocks: [
    { kind: 'tool', tool },
    ...(another ? [{ kind: 'tool' as const, tool: { ...tool, id: 'second' } }] : []),
    { kind: 'text', text: '继续检查' },
    ...(finished ? [] : [{ kind: 'tool' as const, tool: { ...tool, id: 'next', status: 'running' as const } }]),
  ] };
  return renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="stream" turn={turn}
    pending={false} latest memory={memory} editable={false} editReady={false} editSubmitting={false} /></SystemUI>);
}

function state(): TurnViewState {
  return { live: true, groups: new Map(), offsets: new Map(), disclosures: new Map() };
}

test('流式输出进入新组时，旧组成功后自动收起，当前工具继续显示', () => {
  const memory = state();
  const html = render(memory);
  expect(html).toContain('data-call="next"');
  expect(html).toContain('data-group="first"');
  expect(html).not.toContain('data-call="first"');
});

test('旧组运行中和失败行仍可见，手动收起优先，回看单次操作沿用展开规则', () => {
  const memory = state();
  expect(render(memory, 'running')).toContain('data-call="first"');
  expect(render(memory, 'error')).toContain('data-call="first"');
  expect(render(memory, 'success', true)).not.toContain('data-call="first"');
  memory.historyOpen = true;
  expect(render(memory, 'success', false, true)).toContain('data-call="first"');
  memory.groups.set('first', true);
  expect(render(memory)).toContain('data-call="first"');
  memory.groups.set('first', false);
  expect(render(memory, 'error')).not.toContain('data-call="first"');
});

test('手动查看的工具明细不随旧组自动隐藏，手动收起组仍生效', () => {
  const memory = state();
  memory.disclosures.set('first', true);
  expect(render(memory, 'success', true)).toContain('data-call="first"');
  memory.groups.set('first', false);
  expect(render(memory, 'success', true)).not.toContain('data-call="first"');
});
