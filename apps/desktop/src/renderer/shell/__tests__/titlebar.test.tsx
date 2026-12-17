/** 验证顶栏在子代理设置按钮右侧渲染概览显隐切换按钮并同步状态。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import { setWorkbenchForTest, useWorkbench } from '../../store';
import { Titlebar } from '../titlebar';
import { bootShellWorkbench } from './boot';

beforeAll(bootShellWorkbench);

test('顶栏在子代理设置图标右侧提供概览显隐切换按钮并随 store 同步状态', () => {
  const liveStore = useWorkbench;
  liveStore.getState().setOverviewOpen(true);
  setWorkbenchForTest(liveStore.getState());
  const render = () => renderToStaticMarkup(<SystemUI theme="dark">
    <Titlebar home={() => {}} toggle={() => {}} search={() => {}} configure={() => {}} />
  </SystemUI>);

  const openHtml = render();
  const agentsPos = openHtml.indexOf('aria-label="子代理设置"');
  const overviewPos = openHtml.indexOf('data-overview-toggle');
  expect(agentsPos).toBeGreaterThan(-1);
  expect(overviewPos).toBeGreaterThan(agentsPos);
  expect(openHtml).toMatch(/<button(?=[^>]*aria-label="切换概览")(?=[^>]*aria-pressed="true")(?=[^>]*data-overview-toggle)[^>]*>/);

  liveStore.getState().toggleOverview();
  expect(liveStore.getState().overviewOpen).toBe(false);
  setWorkbenchForTest(liveStore.getState());
  const closedHtml = render();
  expect(closedHtml).toMatch(/<button(?=[^>]*aria-label="切换概览")(?=[^>]*aria-pressed="false")(?=[^>]*data-overview-toggle)[^>]*>/);

  liveStore.getState().setOverviewOpen(true);
  expect(liveStore.getState().overviewOpen).toBe(true);
});
