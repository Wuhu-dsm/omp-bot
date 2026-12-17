/** 核对本轮底部 Diff 卡的展示门禁、单轮隔离、展开明细、缺基线降级与冷读回放。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordedTurn } from '@omp-bot/protocol';
import { SystemUI } from '../../components/ui';
import type { Block, Snapshot, Tool, Turn } from '../../model';
import { ReviewAccess } from '../../review/open';
import { historyTurns } from '../../runtime/reduce';
import type { TurnViewState } from '../tool-group';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function memory(diffOpen?: boolean): TurnViewState {
  return { live: false, groups: new Map(), offsets: new Map(), disclosures: new Map(), diffOpen };
}

function writeTool(id: string, snapshot?: Snapshot, overrides: Partial<Tool> = {}): Block {
  return {
    kind: 'tool',
    tool: { id, name: 'edit', args: {}, output: '', status: 'success', started: 1, ended: 2, snapshot, ...overrides },
  };
}

function renderTurn(turn: Turn, view: TurnViewState, withReview = true) {
  const node = <TurnView chatId="diff-card" cwd="D:/AI-STUDY/omp-bot" turn={turn} pending={false} latest
    memory={view} editable={false} editReady={false} editSubmitting={false} />;
  return renderToStaticMarkup(<SystemUI theme="light">
    {withReview ? <ReviewAccess.Provider value={() => {}}>{node}</ReviewAccess.Provider> : node}
  </SystemUI>);
}

test('活跃轮等待无工具调用正文后立即展示，不阻塞于未结算后台任务；前台工具运行中不提前显示', () => {
  const editBlock = writeTool('e1', { path: 'D:/AI-STUDY/omp-bot/packages/host-core/src/pipe-client.ts', before: 'a\nb\n', text: 'a\nc\nd\n' });
  const base: Turn = {
    id: 'active', user: '改代码并跑后台任务', started: 1, blocks: [editBlock, { kind: 'text', text: '已改完文件，后台任务仍在运行。' }],
  };
  // 未确认无工具调用前不展示。
  expect(renderTurn(base, memory())).not.toContain('data-turn-diff');

  // 确认无后续工具调用（diffReady=true）即使 turn.ended 为空也立即展示。
  const readyHtml = renderTurn({ ...base, diffReady: true }, memory());
  expect(readyHtml).toContain('data-turn-diff');
  expect(readyHtml).toContain('1 个文件已改动');
  expect(readyHtml).toContain('data-added="2" data-removed="1"');
  expect(readyHtml).toContain('data-turn-diff-review');
  expect(readyHtml).not.toContain('data-turn-diff-file');

  // 若仍有前台工具处于 running 状态，不提前展示。
  const runningHtml = renderTurn({
    ...base, diffReady: true,
    blocks: [...base.blocks, writeTool('e2', undefined, { status: 'running', ended: undefined })],
  }, memory());
  expect(runningHtml).not.toContain('data-turn-diff');
});

test('展开态按文件展示文件名、左截断目录与增删行，失败和只读调用不计入，位置在正文后操作栏前', () => {
  const turn: Turn = {
    id: 'settled', user: '重构两处', started: 1, ended: 10,
    usage: { input: 10, output: 20 },
    blocks: [
      { kind: 'tool', tool: { id: 'r1', name: 'read', args: { path: 'README.md' }, output: '', status: 'success', started: 1, ended: 2,
        snapshot: { path: 'D:/AI-STUDY/omp-bot/README.md', text: '只读' } } },
      writeTool('e1', { path: 'D:/AI-STUDY/omp-bot/packages/host-core/src/pipe-client.ts', before: 'old1\nold2\n', text: 'new1\nnew2\nnew3\n' }),
      writeTool('e2', { path: 'D:/AI-STUDY/omp-bot/package.json', before: '{"a":1}\n', text: '{"a":2}\n' }, { started: 3, ended: 4 }),
      writeTool('bad', { path: 'D:/AI-STUDY/omp-bot/failed.ts', before: 'x\n', text: 'y\n' }, { status: 'error', started: 5, ended: 6 }),
      { kind: 'text', text: '两处文件均已更新。' },
    ],
  };
  const html = renderTurn(turn, memory(true));
  expect(html).toContain('2 个文件已改动');
  expect(html).toContain('data-added="4" data-removed="3"');
  expect(html).toContain('data-turn-diff-file="D:/AI-STUDY/omp-bot/packages/host-core/src/pipe-client.ts"');
  expect(html).toContain('pipe-client.ts');
  expect(html).toContain('D:/AI-STUDY/omp-bot/packages/host-core/src');
  expect(html).toContain('package.json');
  expect(html).not.toContain('failed.ts');
  expect(html).not.toContain('README.md');
  // 顺序：助手正文 -> Diff 卡 -> 底部操作栏。
  const proseIndex = html.indexOf('两处文件均已更新。');
  const diffIndex = html.indexOf('data-turn-diff');
  const footerIndex = html.indexOf('class="stream-footer"');
  expect(proseIndex).toBeGreaterThan(-1);
  expect(diffIndex).toBeGreaterThan(proseIndex);
  expect(footerIndex).toBeGreaterThan(diffIndex);
});

test('缺少基线与无快照文件如实标注待核验和降级状态，冷重开历史同样展示', () => {
  const activities: RecordedTurn['activities'] = [
    { at: 1, after: 0, event: { type: 'tool_start', toolCallId: 'c1', toolName: 'write', payload: { path: 'docs/note.md' } } },
    { at: 2, after: 0, event: { type: 'tool_end', toolCallId: 'c1', toolName: 'write', payload: { snapshot: { path: '/p/docs/note.md', text: '仅写后\n' } } } },
    { at: 3, after: 0, event: { type: 'tool_start', toolCallId: 'c2', toolName: 'edit', payload: { path: 'src/empty.ts' } } },
    { at: 4, after: 0, event: { type: 'tool_end', toolCallId: 'c2', toolName: 'edit', payload: {} } },
  ];
  const [cold] = historyTurns([
    { role: 'user', text: '冷历史写入', messageCount: 2, recording: { anchorId: 'h1', started: 0, ended: 5, activities } },
    { role: 'assistant', text: '已完成历史写入。' },
  ]);
  const html = renderTurn(cold, memory(true));
  expect(html).toContain('2 个文件已改动');
  expect(html).toContain('待核验');
  expect(html).toContain('无基线');
  expect(html).toContain('无快照');
  expect(html).not.toContain('data-turn-diff-counts');
});

test('主代理仅委派子代理或通过 bash 写文件时，依赖 turnDiff 全树摘要完整展示并区分脱敏/超大/二进制降级', () => {
  const turn: Turn = {
    id: 'sub-only',
    user: '让子代理和脚本改代码',
    started: 1,
    ended: 50,
    blocks: [{ kind: 'text', text: '子代理与脚本均已完成修改。' }],
    turnDiff: {
      turnId: 'w-sub',
      source: 'journal',
      partial: true,
      totals: { added: 5, removed: 1 },
      files: [
        {
          path: 'D:/AI-STUDY/omp-bot/src/sub-worker.ts',
          state: 'created',
          added: 3,
          removed: 0,
          tools: ['write'],
          snapshot: { path: 'D:/AI-STUDY/omp-bot/src/sub-worker.ts', before: '', text: 'a\nb\nc\n' },
        },
        {
          path: 'D:/AI-STUDY/omp-bot/src/big.ts',
          state: 'updated',
          added: 2,
          removed: 1,
          reason: 'too_large',
          tools: ['bash'],
        },
        {
          path: 'D:/AI-STUDY/omp-bot/src/secret.env',
          state: 'updated',
          redacted: true,
          tools: ['edit'],
          snapshot: { path: 'D:/AI-STUDY/omp-bot/src/secret.env', before: '', text: 'KEY=[REDACTED]\n' },
        },
        {
          path: 'D:/AI-STUDY/omp-bot/assets/logo.png',
          state: 'unverified',
          reason: 'binary',
          tools: ['bash'],
        },
      ],
    },
  };
  const html = renderTurn(turn, memory(true));
  expect(html).toContain('4 个文件已改动');
  expect(html).toContain('data-added="5" data-removed="1"');
  expect(html).toContain('sub-worker.ts');
  expect(html).toContain('已脱敏');
  expect(html).toContain('二进制文件');
});
