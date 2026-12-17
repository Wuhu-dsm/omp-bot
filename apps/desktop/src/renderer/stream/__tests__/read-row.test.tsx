/** 核对读取行中动作、图标、目标和范围的渲染顺序。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool } from '../../model';
import { ReadRow } from '../read-row';
import type { ToolRowStatus } from '../tool-data';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function renderRow(tool: Tool, status: ToolRowStatus = 'done') {
  return renderToStaticMarkup(<SystemUI theme="light"><ReadRow chatId="read-order" tool={tool} status={status} /></SystemUI>);
}

function childTokens(html: string) {
  const button = /<button[^>]*class="[^"]*\btool-file\b[^"]*\btool-read\b[^"]*"[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1] ?? '';
  const tokens: string[] = [];
  for (const match of button.matchAll(/<svg[^>]*class="[^"]*tool-mark[^"]*"|<span[^>]*class="([^"]+)"/g)) {
    if (!match[1]) tokens.push('icon');
    else if (match[1].includes('tool-verb')) tokens.push('verb');
    else if (match[1].includes('tool-name')) tokens.push('name');
    else if (match[1].includes('tool-range')) tokens.push('range');
  }
  return tokens;
}

test('所有读取行均将图标固定在最左侧，动作词与目标名紧随其后', () => {
  const base: Tool = {
    id: 'r1', name: 'read', status: 'success', output: '', started: 1, args: { path: 'src/app.ts' },
    read: { source: 'file', target: 'src/app.ts', result: 'lines', ranges: [{ start: 2, end: 8 }] },
  };
  expect(childTokens(renderRow(base, 'done'))).toEqual(['icon', 'verb', 'name', 'range']);
  expect(childTokens(renderRow({ ...base, status: 'running' }, 'running'))).toEqual(['icon', 'verb', 'name']);
  expect(childTokens(renderRow({ ...base, status: 'error', read: { source: 'file', target: 'src/app.ts', result: 'error' } }, 'error')))
    .toEqual(['icon', 'verb', 'name', 'range']);
  expect(childTokens(renderRow({ ...base, args: { path: 'docs' }, read: { source: 'directory', target: 'docs', result: 'directory' } }, 'done')))
    .toEqual(['icon', 'verb', 'name']);
  expect(childTokens(renderRow({ ...base, read: { source: 'file', target: 'src/app.ts', result: 'empty' } }, 'done')))
    .toEqual(['icon', 'name', 'range']);
});

test('批量读取和无目标失败保留图标在动作前', () => {
  const batch: Tool = {
    id: 'r2', name: 'read', status: 'success', output: '', started: 1, args: { path: 'a.ts;b.ts' },
    read: { source: 'batch', target: '', result: 'batch', targets: ['a.ts', 'b.ts'] },
  };
  expect(childTokens(renderRow(batch, 'done'))).toEqual(['icon', 'verb', 'range']);

  const failedWithoutTarget: Tool = {
    id: 'r3', name: 'read', status: 'error', output: 'missing', started: 1, args: {},
    read: { source: 'file', target: '', result: 'error' },
  };
  expect(childTokens(renderRow(failedWithoutTarget, 'error'))).toEqual(['icon', 'verb']);
});
