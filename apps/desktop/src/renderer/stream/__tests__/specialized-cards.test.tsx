import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordedTurn, ToolEventPayload } from '@omp-bot/protocol';
import { SystemUI } from '../../components/ui';
import { ReviewAccess } from '../../review/open';
import { historyTurns } from '../../runtime/reduce';
import { ToolRow } from '../tool-row';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function render(name: string, payload: ToolEventPayload, options: {
  /** 打开详情；与实时一样从轮次的手动选择恢复。 */ open?: boolean;
  /** 原生调用确实失败。 */ failed?: boolean;
  /** 原生调用参数。 */ args?: Record<string, unknown>;
} = {}) {
  const identity = { toolCallId: '专项调用', toolName: name };
  const activities: RecordedTurn['activities'] = [
    { at: 1, after: 0, event: { type: 'tool_start', ...identity, payload: options.args ?? {} } },
    { at: 2, after: 0, event: { type: 'tool_end', ...identity, isError: options.failed, payload } },
  ];
  const turns = historyTurns([{ role: 'user', text: '核对专项卡', messageCount: 1,
    recording: { anchorId: '记录', activities, started: 0, ended: 2 } }]);
  const block = turns[0]?.blocks.find(block => block.kind === 'tool');
  if (!block || block.kind !== 'tool') throw new Error('未恢复工具调用');
  const disclosures = new Map([['专项调用', options.open ?? false]]);
  return renderToStaticMarkup(<SystemUI theme="light"><ReviewAccess.Provider value={() => {}}>
    <ToolRow chatId="历史" tool={block.tool} live={false} visible disclosures={disclosures} />
  </ReviewAccess.Provider></SystemUI>);
}

test('多文件补丁默认直接平铺逐文件行，仅核验过的文件可审阅，展开原始记录显示原任务输出', () => {
  const payload: ToolEventPayload = {
    text: '原生部分编辑结果', snapshots: [{ path: '/项目/a.ts', before: '旧行\n', text: '新行\n新增\n' }],
    presentation: { kind: 'changes', total: 2, files: [
      { path: '/项目/a.ts', state: 'updated', snapshot: 0 }, { path: '/项目/b.ts', state: 'unverified' },
    ] },
  };
  // 默认收起原始记录时，两个文件行依然直接平铺展示，不再隐藏在「文件改动 > 2 个文件」折叠卡里
  const flat = render('apply_patch', payload, { open: false });
  expect(flat).toContain('data-specialized="changes"');
  expect(flat).not.toContain('文件改动');
  expect(flat).toContain('flat-change-row');
  expect(flat).toContain('已编辑');
  expect(flat).toContain('a.ts');
  expect(flat).toContain('b.ts');
  expect(flat).toContain('未核验');
  expect(flat).toContain('+2');
  expect(flat).toContain('-1');
  expect(flat).toContain('审阅 /项目/a.ts');
  expect(flat).not.toContain('审阅 /项目/b.ts');
  expect(flat).toContain('原始记录');
  expect(flat).not.toContain('原生部分编辑结果');

  // 展开原始记录后才渲染原生输出
  const expanded = render('apply_patch', payload, { open: true });
  expect(expanded).toContain('原生部分编辑结果');
});

test('单文件编辑与写入直接呈现为平铺文件行，支持差异预览且不把脱敏覆盖掉的变更当作零行', () => {
  const payload: ToolEventPayload = { snapshot: { path: '/项目/a.ts', before: '旧行\n', text: '新行\n' },
    presentation: { kind: 'changes', total: 1, files: [{ path: '/项目/a.ts', state: 'updated', snapshot: 0 }] } };
  const normal = render('edit', payload);
  expect(normal).toMatch(/class="[^"]*\btool-file-row\b[^"]*"/);
  expect(normal).toContain('已编辑');
  expect(normal).not.toContain('文件改动');
  expect(normal).toContain('查看 /项目/a.ts 的差异，新增 1 行，删除 1 行');

  const written = render('write', {
    snapshot: { path: '/项目/new.ts', before: '', text: 'export const x = 1;\n' },
    presentation: { kind: 'changes', total: 1, files: [{ path: '/项目/new.ts', state: 'created', snapshot: 0 }] },
  });
  expect(written).toMatch(/class="[^"]*\btool-file-row\b[^"]*"/);
  expect(written).toContain('已写入');
  expect(written).not.toContain('文件改动');

  const redacted = render('edit', { ...payload, snapshot: { ...payload.snapshot!,
    before: 'password=[REDACTED]\n', text: 'password=[REDACTED]\n' }, presentation: {
      kind: 'changes', total: 1, files: [{ path: '/项目/a.ts', state: 'updated', snapshot: 0, redacted: true }],
    } });
  expect(redacted).toContain('查看 /项目/a.ts 的脱敏差异');
  expect(redacted).not.toContain('新增 0 行');
});

test('部分的空检索不是确定无结果，收起时不渲染工具原文', () => {
  const html = render('glob', { text: '原生超时说明', presentation: {
    kind: 'glob', fileCount: 0, files: [], partial: true,
  } }, { args: { path: 'src/**/*.ts' } });
  expect(html).toContain('data-specialized="glob"');
  expect(html).toContain('src/**/*.ts');
  const row = html.slice(html.indexOf('data-specialized-toggle'), html.indexOf('</button>'));
  expect(row.indexOf('specialized-icon')).toBeGreaterThan(-1);
  expect(row.indexOf('tool-title')).toBeGreaterThan(row.indexOf('specialized-icon'));
  expect(row.indexOf('tool-chevron')).toBeGreaterThan(row.indexOf('tool-title'));
  expect(row.indexOf('specialized-warning')).toBeGreaterThan(row.indexOf('tool-chevron'));
  expect(html).toContain('结果不完整');
  expect(html).not.toContain('未找到文件');
  expect(html).not.toContain('原生超时说明');
});

test('网页来源只作文本显示，工具的原文仍可展开', () => {
  const html = render('web_search', {
    text: '<script>原生返回</script>', presentation: { kind: 'web_search', total: 1,
      sources: [{ host: 'moon.example', title: '<img src=x onerror=alert(1)>' }] },
  }, { open: true, args: { query: '月面' } });
  expect(html).toContain('1 个来源');
  expect(html).toContain('moon.example');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('&lt;script&gt;原生返回&lt;/script&gt;');
  expect(html).not.toContain('<img src=x');
});
