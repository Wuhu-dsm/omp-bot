/** 用离线网页夹具验证真实 Electron 内嵌视图不会盖住全窗探索。 */
import assert from 'node:assert/strict';
import { enterExplore, leaveExplore, sceneShot } from './panorama-harness.mjs';

/** 只替换隔离网页分区的网络响应，不注入主页面状态或直接控制原生视图。 */
export async function inspectNativeBrowser(win, scene, light) {
  const { app, page } = win;
  await app.evaluate(({ session }) => {
    const fixture = session.fromPartition('omp-browser').protocol;
    fixture.handle('https', () => new Response(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>离线原生网页</title><h1>浏览器抽屉验收</h1><p>该网页只来自本次离屏运行的夹具。</p></html>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    ));
  });
  const browser = page.locator('#rightDrawer[data-right-active-kind="browser"]');
  // 从真实文件页打开统一标签菜单，核验文件/网页的选中态分别保留。
  await page.locator('#rightDrawerToggleBtn').click();
  const drawer = page.locator('#rightDrawer');
  await drawer.waitFor();
  if (await drawer.getAttribute('data-right-active-kind') !== 'files') {
    const files = drawer.locator('[data-right-tab="files"]');
    if (await files.count()) await files.click();
    else {
      await drawer.locator('[data-right-tab-add]').click();
      await page.locator('[data-right-add="files"]').click();
    }
  }
  await drawer.locator('[data-files-drawer]').waitFor();
  await sceneShot(win, 'desktop-file-drawer');
  await drawer.locator('[data-right-tab-add]').click();
  await page.locator('[data-right-add="browser"]').click();
  await browser.locator('[data-browser-frame]').waitFor();

  // 等待真实子视图的原生状态，不能用 React 容器是否显示冒充网页合成层状态。
  const waitView = (visible, loaded = false) => app.evaluate(async ({ BrowserWindow }, { visible, loaded }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const until = Date.now() + 12000;
    while (Date.now() < until) {
      const view = win.contentView.children.find(child => child.webContents && child.webContents !== win.webContents);
      if (view?.getVisible() === visible && (!loaded || view.webContents.getTitle() === '离线原生网页'))
        return { id: view.webContents.id, visible, bounds: view.getBounds() };
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error(`未观测到原生网页视图：visible=${visible} loaded=${loaded}`);
  }, { visible, loaded });
  const original = await waitView(true, true);
  assert.ok(original.visible && original.bounds.width > 1, '原生视图应渲染在右侧抽屉');
  await sceneShot(win, 'desktop-native-browser-drawer');
  await enterExplore(page, scene, light);
  await browser.getByText('网页已暂时隐藏').waitFor({ state: 'attached' });
  const hidden = await waitView(false);
  assert.equal(hidden.id, original.id, '探索仅隐藏原生网页，不应销毁会话内网页实例');
  await sceneShot(win, 'desktop-explore-over-native-browser');
  await leaveExplore(page, scene, light, true);
  await browser.getByText('网页已暂时隐藏').waitFor({ state: 'detached' });
  assert.deepEqual(await waitView(true, true), original, '退出应恢复原生视图实例和位置');
  await sceneShot(win, 'desktop-native-browser-restored');
  await drawer.locator('[data-right-drawer-close]').click();
  await drawer.waitFor({ state: 'hidden' });
}
