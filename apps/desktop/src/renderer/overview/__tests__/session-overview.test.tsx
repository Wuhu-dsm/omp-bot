/** 验证概览面板的静态标题、分支工作树信息行与隐藏卸载重置子分组契约。 */
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { OverviewWorkspaceBanner, SessionOverview } from '../index';

test('概览展开时使用静态「概览」标题、支持顶部分支与工作树行，隐藏时整块卸载', () => {
  const shown = renderToStaticMarkup(
    <SessionOverview
      shown
      context={<OverviewWorkspaceBanner
        chat={{ cwd: 'C:/wt/right_sidebar_optimization', name: 'omp-bot', projectCwd: 'D:/AI-STUDY/omp-bot' }}
        gitSummary={{
          isRepo: true,
          repoRoot: 'C:/wt/right_sidebar_optimization',
          worktreeName: 'right_sidebar_optimization',
          isLinkedWorktree: true,
          head: 'right_sidebar_optimization',
          scope: 'uncommitted',
          baseCandidates: ['dev'],
          files: [],
          totals: { added: 0, removed: 0 },
          sampledAt: Date.now(),
        }}
      />}
      trigger={{ current: null }}
      show={() => {}}
    >
      <details data-overview-agent-group="settled"><summary>已结束</summary></details>
    </SessionOverview>,
  );
  expect(shown).toContain('aria-label="概览"');
  expect(shown).toContain('<header class="overview-head">');
  expect(shown).toContain('<span>概览</span>');
  expect(shown).toContain('data-overview-workspace-context=""');
  expect(shown).toContain('data-workspace-kind="worktree"');
  expect(shown).toContain('right_sidebar_optimization');
  expect(shown).toContain('工作树 · right_sidebar_optimization');

  const mainWorktree = renderToStaticMarkup(
    <OverviewWorkspaceBanner
      chat={{ cwd: 'D:/AI-STUDY/omp-bot', name: 'omp-bot' }}
      gitSummary={{
        isRepo: true,
        repoRoot: 'D:/AI-STUDY/omp-bot',
        worktreeName: 'omp-bot',
        isLinkedWorktree: false,
        head: 'dev',
        scope: 'uncommitted',
        baseCandidates: ['main'],
        files: [],
        totals: { added: 0, removed: 0 },
        sampledAt: Date.now(),
      }}
    />,
  );
  expect(mainWorktree).toContain('data-workspace-kind="main"');
  expect(mainWorktree).toContain('dev');
  expect(mainWorktree).toContain('主工作区');

  const plainDir = renderToStaticMarkup(
    <OverviewWorkspaceBanner
      chat={{ cwd: 'C:/notes', name: 'notes' }}
      gitSummary={{ isRepo: false, scope: 'uncommitted', baseCandidates: [], files: [], totals: { added: 0, removed: 0 }, sampledAt: 0 }}
    />,
  );
  expect(plainDir).toContain('data-workspace-kind="plain"');
  expect(plainDir).toContain('非 Git');

  const hidden = renderToStaticMarkup(
    <SessionOverview shown={false} trigger={{ current: null }} show={() => {}}>
      <details open data-overview-agent-group="settled"><summary>已结束</summary></details>
    </SessionOverview>,
  );
  expect(hidden).toBe('');
});

test('概览在任何布局下都是右上角绝对定位浮层，不参与主对话与输入器的流式布局', () => {
  for (const floating of [false, true]) {
    const html = renderToStaticMarkup(
      <SessionOverview shown floating={floating} trigger={{ current: null }} show={() => {}}><div /></SessionOverview>,
    );
    const tokens = (/<aside[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '').split(/\s+/);
    expect(tokens).toContain('absolute');
    expect(tokens).toContain('top-0');
    expect(tokens).toContain('right-0');
    expect(tokens.some(token => token.includes('overview-side'))).toBe(false);
  }
});
