/** 核对所有工具执行行最左侧均统一展示语义图标，展开箭头保持在标题右侧。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool } from '../../model';
import { ToolRow } from '../tool-row';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function renderTool(tool: Tool, live = false) {
  return renderToStaticMarkup(
    <SystemUI theme="light">
      <ToolRow chatId="icons" tool={tool} live={live} visible disclosures={new Map()} />
    </SystemUI>,
  );
}

function summaryTokens(html: string) {
  const button = /<button[^>]*class="[^"]*tool-summary[^"]*"[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1] ?? '';
  const tokens: string[] = [];
  for (const match of button.matchAll(/<svg[^>]*class="([^"]*)"|<(?:span|bdi)[^>]*class="([^"]*)"/g)) {
    const cls = match[1] ?? match[2] ?? '';
    if (cls.includes('tool-lead-icon') || cls.includes('specialized-icon')) tokens.push('icon');
    else if (cls.includes('tool-chevron')) tokens.push('chevron');
    else if (cls.includes('tool-verb')) tokens.push('verb');
    else if (cls.includes('tool-title')) tokens.push('title');
  }
  return tokens;
}

test('带意图与无意图的命令、目录和通用工具行均在最左侧显示图标且箭头在标题右侧', () => {
  const bashWithIntent: Tool = {
    id: 'b1', name: 'bash', intent: '运行单元测试', status: 'success', started: 1, ended: 2,
    args: { command: 'bun test' }, output: 'ok',
  };
  expect(summaryTokens(renderTool(bashWithIntent))).toEqual(['icon', 'title', 'chevron']);

  const bashRunning: Tool = {
    id: 'b2', name: 'bash', status: 'running', started: 1,
    args: { command: 'bun test' }, output: '',
  };
  expect(summaryTokens(renderTool(bashRunning, true))).toEqual(['icon', 'verb', 'title', 'chevron']);

  const lsTool: Tool = {
    id: 'ls1', name: 'ls', status: 'success', started: 1, ended: 2,
    args: { path: 'src' }, output: 'app.ts',
  };
  expect(summaryTokens(renderTool(lsTool))).toEqual(['icon', 'verb', 'title', 'chevron']);

  const genericTool: Tool = {
    id: 'g1', name: 'custom_tool', status: 'success', started: 1, ended: 2,
    args: { q: 'abc' }, output: 'done',
  };
  expect(summaryTokens(renderTool(genericTool))).toEqual(['icon', 'verb', 'title', 'chevron']);
});

test('写入与编辑文件行（含运行中与失败态）最左侧显示统一图标，位于动作词之前', () => {
  const failedWrite: Tool = {
    id: 'w1', name: 'write', status: 'error', started: 1, ended: 2,
    args: { path: 'src/new.ts' }, output: 'permission denied',
  };
  const runningEdit: Tool = {
    id: 'e1', name: 'edit', status: 'running', started: 1,
    args: { path: 'src/app.ts' }, output: '',
  };
  for (const [tool, live] of [[failedWrite, false], [runningEdit, true]] as const) {
    const html = renderTool(tool, live);
    const row = /<div class="[^"]*\btool-file-row\b[^"]*">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
    const iconIdx = row.indexOf('tool-lead-icon');
    const verbIdx = row.indexOf('tool-verb');
    expect(iconIdx).toBeGreaterThan(-1);
    expect(verbIdx).toBeGreaterThan(iconIdx);
  }
});

test('多文件改动平铺行、生图行与电脑操作记录均在最左侧显示图标，可展开项箭头在右', () => {
  const patchTool: Tool = {
    id: 'p1', name: 'apply_patch', status: 'success', started: 1, ended: 2, args: {}, output: 'ok',
    snapshots: [
      { path: 'src/a.ts', before: 'a\n', text: 'b\n' },
      { path: 'src/b.ts', before: '', text: 'c\n' },
      { path: 'src/c.ts', before: 'd\n', text: '' },
    ],
    presentation: {
      kind: 'changes', total: 3, files: [
        { path: 'src/a.ts', state: 'updated', snapshot: 0 },
        { path: 'src/b.ts', state: 'created', snapshot: 1 },
        { path: 'src/c.ts', state: 'deleted', snapshot: 2 },
      ],
    },
  };
  const patchHtml = renderTool(patchTool);
  const flatRows = [...patchHtml.matchAll(/<div class="[^"]*\btool-file-row\b[^"]*\bflat-change-row\b[^"]*"[^>]*>([\s\S]*?)<\/div>/g)].map(m => m[1]);
  expect(flatRows).toHaveLength(3);
  for (const row of flatRows) {
    const iconIdx = row.indexOf('tool-lead-icon');
    const verbIdx = row.indexOf('tool-verb');
    expect(iconIdx).toBeGreaterThan(-1);
    expect(verbIdx).toBeGreaterThan(iconIdx);
  }
  expect(patchHtml).toContain('已编辑');
  expect(patchHtml).toContain('已写入');
  expect(patchHtml).toContain('已删除');

  const imgTool: Tool = { id: 'img1', name: 'generate_image', status: 'success', started: 1, ended: 2, args: { aspect_ratio: '16:9' }, output: '' };
  const imgHtml = renderTool(imgTool);
  const caption = /<div class="[^"]*\bimage-caption\b[^"]*">([\s\S]*?)<\/div>/.exec(imgHtml)?.[1] ?? '';
  expect(caption.startsWith('<svg')).toBe(true);

  const computerTool: Tool = {
    id: 'c1', name: 'eval', status: 'success', started: 1, ended: 5, args: { code: 'x' }, output: 'ok',
    computer: [
      { id: 1, action: 'inspect', status: 'complete', started: 1, ended: 2 },
      { id: 2, action: 'screenshot', status: 'complete', started: 3, ended: 4 },
    ],
  };
  const computerHtml = renderTool(computerTool);
  const compBtn = /<button[^>]*class="[^"]*\bcomputer-disclosure\b[^"]*"[^>]*>([\s\S]*?)<\/button>/.exec(computerHtml)?.[1] ?? '';
  expect(compBtn.startsWith('<svg')).toBe(true);
  expect(compBtn.lastIndexOf('<svg')).toBeGreaterThan(compBtn.indexOf('电脑操作'));
});
