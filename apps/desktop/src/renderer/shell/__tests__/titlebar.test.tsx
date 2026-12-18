/** 验证顶栏在子代理设置按钮右侧依次渲染概览与右侧抽屉开关按钮并同步状态。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import { setRightDrawerForTest, useRightDrawerStore } from '../../right-drawer/store';
import { setWorkbenchForTest, useWorkbench } from '../../store';
import { Titlebar } from '../titlebar';
import { bootShellWorkbench } from './boot';

beforeAll(bootShellWorkbench);

test('顶栏在概览按钮右侧提供右侧抽屉开关按钮，并随活跃会话同步开合状态', () => {
  const liveStore = useWorkbench;
  liveStore.getState().setOverviewOpen(true);
  setWorkbenchForTest(liveStore.getState());
  const render = () => renderToStaticMarkup(<SystemUI theme="dark">
    <Titlebar home={() => {}} toggle={() => {}} search={() => {}} configure={() => {}} />
  </SystemUI>);

  const welcomeHtml = render();
  const agentsPos = welcomeHtml.indexOf('aria-label="子代理设置"');
  const overviewPos = welcomeHtml.indexOf('data-overview-toggle');
  const rightBtnPos = welcomeHtml.indexOf('data-right-drawer-toggle');
  expect(agentsPos).toBeGreaterThan(-1);
  expect(overviewPos).toBeGreaterThan(agentsPos);
  expect(rightBtnPos).toBeGreaterThan(overviewPos);
  expect(welcomeHtml).toMatch(/<button(?=[^>]*aria-label="切换概览")(?=[^>]*aria-pressed="true")(?=[^>]*data-overview-toggle)[^>]*>/);
  // 欢迎页无活跃会话时右侧抽屉按钮禁用。
  expect(welcomeHtml).toMatch(/<button(?=[^>]*id="rightDrawerToggleBtn")(?=[^>]*disabled="")[^>]*>/);

  // 切换到活跃会话后，右侧抽屉开关可用且与 store 同步。
  const chatId = 'chat-titlebar-test';
  setWorkbenchForTest({ ...liveStore.getState(), active: chatId });
  useRightDrawerStore.getState().setOpen(chatId, false);
  const closedDrawerHtml = render();
  expect(closedDrawerHtml).toMatch(/<button(?=[^>]*id="rightDrawerToggleBtn")(?=[^>]*aria-pressed="false")[^>]*>/);
  expect(closedDrawerHtml).not.toMatch(/<button(?=[^>]*id="rightDrawerToggleBtn")(?=[^>]*disabled="")[^>]*>/);

  useRightDrawerStore.getState().toggle(chatId);
  expect(useRightDrawerStore.getState().sessions[chatId]?.open).toBe(true);
  expect(useRightDrawerStore.getState().sessions[chatId]?.tabs.map(t => t.id)).toEqual(['files']);
  const restore = setRightDrawerForTest(useRightDrawerStore.getState());
  try {
    const openDrawerHtml = render();
    expect(openDrawerHtml).toMatch(/<button(?=[^>]*id="rightDrawerToggleBtn")(?=[^>]*aria-pressed="true")[^>]*>/);
  } finally {
    restore();
  }

  useRightDrawerStore.getState().purgeChat(chatId);
  liveStore.getState().setOverviewOpen(true);
});
