import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordedTurn, ToolSnapshot } from '@omp-bot/protocol';
import { SystemUI } from '../../components/ui';
import type { Chat } from '../../model';
import { historyTurns } from '../../runtime/reduce';
import { ReviewDrawer, ReviewSummary, useReviewPanel } from '../index';
import { GitReviewView } from '../git-review-view';
import type { GitReviewController } from '../use-git-review';

function replay(snapshot?: ToolSnapshot, name = 'write'): Chat {
  const path = '/项目/脚本.ts';
  const activities: RecordedTurn['activities'] = [
    { at: 1, after: 0, event: { type: 'tool_start', toolCallId: '调用', toolName: name, payload: { path } } },
    { at: 2, after: 0, event: { type: 'tool_end', toolCallId: '调用', toolName: name, payload: { snapshot } } },
  ];
  const turns = historyTurns([{ role: 'user', text: '核对历史', messageCount: 1,
    recording: { anchorId: '记录', activities, started: 0, ended: 2 } }]);
  return { id: '会话', title: '历史', cwd: '/项目', name: '项目', updated: 2, pinned: false,
    turns, running: false, paused: false, requests: [], queue: [], blocked: 'offline',
    draft: { text: '', files: [], choices: {}, permission: 'yolo' } };
}

function render(chat: Chat, open: boolean) {
  function ColdReview() {
    const panel = useReviewPanel(chat, { open, onOpen() {}, onClose() {} });
    return <><ReviewSummary panel={panel} /><ReviewDrawer panel={panel} /></>;
  }
  return renderToStaticMarkup(<SystemUI theme="light"><ColdReview /></SystemUI>);
}

test('只读冷开的原始写入快照保留增删和可读代码，不把快照文本当作页面内容执行', () => {
  const html = render(replay({ path: '/项目/脚本.ts', before: '旧行\n', text: '<script>不可执行</script>\n' }), true);
  expect(html).toContain('data-review-diff="verified"');
  expect(html).toContain('仅统计可核验的改动');
  expect(html).toContain('data-mark="remove"');
  expect(html).toContain('data-mark="add"');
  expect(html).toContain('&lt;script&gt;不可执行&lt;/script&gt;');
  expect(html).not.toContain('<script>不可执行</script>');
});

test('缺少基线时冷读显示写后快照，不把全文着色为新增', () => {
  const html = render(replay({ path: '/项目/脚本.ts', text: '保留的写后文本\n' }), true);
  expect(html).toContain('未留存改动前的版本');
  expect(html).toContain('保留的写后文本');
  expect(html).not.toContain('data-mark="add"');
  expect(html).not.toContain('data-review-counts');
});

test('成功调用没有快照时不能冒充文件内容或计入文件总数', () => {
  const html = render(replay(), true);
  expect(html).toContain('待核验');
  expect(html).toContain('data-review-file="/项目/脚本.ts"');
  expect(html).toContain('这次调用未留存文件快照');
  expect(html).not.toContain('data-review-diff');
  expect(html).not.toContain('data-review-counts');
});

test('没有改动时仍显示审阅入口，已打开的抽屉切为空态', () => {
  const chat = replay({ path: '/项目/脚本.ts', text: '读取文本\n' }, 'read');
  const closed = render(chat, false);
  expect(closed).toContain('data-review-summary');
  expect(closed).toContain('暂无改动');
  const open = render(chat, true);
  expect(open).toContain('当前会话还没有可审阅的文件改动');
  expect(open).not.toContain('data-review-file=');
});

test('GitReviewView 完整呈现未提交与对比分支视图的中文状态徽标、基线选择与只读差异正文', () => {
  const controller: GitReviewController = {
    isRepo: true,
    scope: 'uncommitted',
    baseRef: 'main',
    loading: false,
    selectedPath: 'src/app.ts',
    detailLoading: false,
    summary: {
      isRepo: true,
      repoRoot: '/repo',
      head: 'feat/demo',
      scope: 'uncommitted',
      baseCandidates: ['main', 'dev'],
      totals: { added: 4, removed: 1 },
      sampledAt: 1,
      files: [
        { path: 'src/app.ts', status: 'modified', staging: 'staged', added: 2, removed: 1 },
        { path: 'src/partial.ts', status: 'modified', staging: 'partial', added: 1, removed: 0 },
        { path: 'src/new.ts', status: 'untracked', staging: 'untracked', added: 1, removed: 0 },
        { path: 'src/old.ts', status: 'deleted', staging: 'unstaged', added: 0, removed: 0 },
      ],
    },
    detail: {
      path: 'src/app.ts',
      status: 'modified',
      before: 'const a = 1;\n',
      text: 'const a = 2;\nconst b = 3;\n',
    },
    setScope() {},
    setBaseRef() {},
    selectPath() {},
    refresh() {},
  };
  const uncommittedHtml = renderToStaticMarkup(<SystemUI theme="light"><GitReviewView git={controller} /></SystemUI>);
  expect(uncommittedHtml).toContain('已暂存');
  expect(uncommittedHtml).toContain('部分暂存');
  expect(uncommittedHtml).toContain('新增');
  expect(uncommittedHtml).toContain('已删除');
  expect(uncommittedHtml).toContain('实时只读');
  expect(uncommittedHtml).toContain('data-review-diff="verified"');

  const branchHtml = renderToStaticMarkup(<SystemUI theme="light">
    <GitReviewView git={{ ...controller, scope: 'branch', summary: { ...controller.summary!, scope: 'branch', baseRef: 'main' } }} />
  </SystemUI>);
  expect(branchHtml).toContain('对比 main');
  expect(branchHtml).toContain('data-git-base');
  expect(branchHtml).toContain('>main</option>');
  expect(branchHtml).toContain('>dev</option>');
});
