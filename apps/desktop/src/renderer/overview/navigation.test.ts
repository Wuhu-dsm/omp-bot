import { expect, test } from 'bun:test';
import { initialNavigation, isNarrowWorkspace, navigateWorkspace, workspaceLayout } from './navigation';

test('宽窗默认显示综合摘要；窄窗只有主动打开时才请求摘要', () => {
  const state = initialNavigation();
  expect(workspaceLayout(state, isNarrowWorkspace(830), true)).toMatchObject({ overview: true, display: 'overview', covered: false });
  expect(workspaceLayout(state, isNarrowWorkspace(829), true)).toMatchObject({ overview: false, display: undefined, covered: false });
  const opened = navigateWorkspace(state, { type: 'overview', open: true });
  expect(workspaceLayout(opened, true, true)).toMatchObject({ overview: true, display: 'overview', covered: false });
});

test('从窄窗打开具体详情后，关闭返回原概览；预览遮挡或失焦停止展示请求但保留详情', () => {
  const shown = navigateWorkspace(initialNavigation(), { type: 'overview', open: true });
  const jobs = navigateWorkspace(shown, { type: 'open', drawer: 'jobs', fromOverview: true });
  expect(workspaceLayout(jobs, true, true)).toMatchObject({ overview: false, display: 'full', covered: true });
  expect(workspaceLayout(jobs, true, false)).toMatchObject({ overview: false, display: undefined, covered: true });
  const restored = navigateWorkspace(jobs, { type: 'close', drawer: 'jobs' });
  expect(workspaceLayout(restored, true, true)).toMatchObject({ overview: true, display: 'overview', covered: false });
});

test('宽窗可以从详情切换抽屉；迟到的关闭和放大事件不影响新抽屉', () => {
  const jobs = navigateWorkspace(initialNavigation(), { type: 'open', drawer: 'jobs', fromOverview: true });
  expect(workspaceLayout(jobs, false, true)).toMatchObject({ overview: false, display: 'full', covered: false });
  const browsing = navigateWorkspace(jobs, { type: 'overview', open: true });
  expect(workspaceLayout(browsing, false, true)).toMatchObject({ overview: true, display: 'full', covered: false });
  const review = navigateWorkspace(browsing, { type: 'open', drawer: 'review', fromOverview: true });
  const stillReview = navigateWorkspace(navigateWorkspace(review, { type: 'close', drawer: 'jobs' }),
    { type: 'expand', drawer: 'jobs', expanded: true });
  expect(stillReview.drawer).toBe('review');
  expect(workspaceLayout(stillReview, false, true)).toMatchObject({ overview: false, display: undefined, covered: false });
  const expanded = navigateWorkspace(stillReview, { type: 'expand', drawer: 'review', expanded: true });
  expect(workspaceLayout(expanded, false, true)).toMatchObject({ overview: false, display: undefined, covered: true });
});

test('计划抽屉与其他右栏互斥，且在窄窗下自动转为覆盖层', () => {
  const openedReview = navigateWorkspace(initialNavigation(), { type: 'open', drawer: 'review', fromOverview: true });
  const openedPlan = navigateWorkspace(openedReview, { type: 'open', drawer: 'plan', fromOverview: false });
  expect(openedPlan.drawer).toBe('plan');
  expect(workspaceLayout(openedPlan, false, true)).toMatchObject({ overview: false, covered: false });
  expect(workspaceLayout(openedPlan, true, true)).toMatchObject({ overview: false, covered: true });
  const expandedPlan = navigateWorkspace(openedPlan, { type: 'expand', drawer: 'plan', expanded: true });
  expect(workspaceLayout(expandedPlan, false, true)).toMatchObject({ overview: false, covered: true });
});

test('顶栏概览开关可显式隐藏或显示概览，打开右抽屉时自动让位并在关闭后恢复', () => {
  const base = initialNavigation();
  expect(workspaceLayout(base, false, true, false)).toMatchObject({ overview: false, display: undefined, covered: false });
  expect(workspaceLayout(base, true, true, true)).toMatchObject({ overview: true, display: 'overview', covered: false });
  expect(workspaceLayout(base, true, true, false)).toMatchObject({ overview: false, display: undefined, covered: false });

  const withDrawer = navigateWorkspace(base, { type: 'open', drawer: 'jobs', fromOverview: true });
  expect(workspaceLayout(withDrawer, false, true, true)).toMatchObject({ overview: false, display: 'full', covered: false });
  const closedDrawer = navigateWorkspace(withDrawer, { type: 'close', drawer: 'jobs' });
  expect(workspaceLayout(closedDrawer, false, true, true)).toMatchObject({ overview: true, display: 'overview', covered: false });
  expect(workspaceLayout(closedDrawer, false, true, false)).toMatchObject({ overview: false, display: undefined, covered: false });
});
