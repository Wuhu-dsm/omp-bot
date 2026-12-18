/** 四景探索动作的实际指针、键盘与阶段断言。 */
import assert from 'node:assert/strict';
import { inspectContrast } from './panorama-contrast.mjs';
import {
  BASE, SCENES, enterExplore, frameDifference, landAction, leaveExplore, measureScene, openSettings, openTerminal, panoramaFixture,
  panoramaOutput, pickScene, prepareChat, closeSettings, recoverWindow, sceneShot, selectAppearance, thumbnails, waitPhase, waitScene,
} from './panorama-harness.mjs';

/** 在批准的逻辑坐标上验收每景的核心因果链，不用快捷动作替代物件命中。 */
export async function exerciseScene(page, scene, { middle = async () => {}, reduced = false, evidence = async () => {}, route = 'canal' } = {}) {
  switch (scene) {
    case 'vice':
      await waitPhase(page, 'idle');
      await page.mouse.click(1103, 705);
      await waitPhase(page, 'follow');
      await middle();
      await waitPhase(page, 'fork');
      await evidence('fork');
      if (route === 'canal') await page.mouse.click(678, 617);
      else await page.mouse.click(690, 712);
      await waitPhase(page, route);
      // 主动横拖必须脱离已选择路线的跟拍镜头，再通过交通互锁请求通船。
      await page.mouse.move(102, 526);
      await page.mouse.down();
      await page.mouse.move(1192, 526, { steps: 12 });
      await page.mouse.up();
      await waitPhase(page, 'pan');
      await page.mouse.click(795, 665);
      await waitPhase(page, 'raising');
      await waitPhase(page, 'open');
      await evidence('bridge-open');
      await waitPhase(page, 'closing');
      await waitPhase(page, 'cleared');
      break;
    case 'kingdom':
      await page.mouse.click(498, 675);
      if (!reduced) {
        await waitPhase(page, 'jump', 'land');
        await middle();
      }
      await waitPhase(page, 'lit');
      break;
    case 'hyrule':
      if (!reduced) {
        await page.mouse.move(260, 664);
        await page.mouse.move(445, 671, { steps: 8 });
        await waitPhase(page, 'gust');
        await evidence('gust');
      }
      await page.mouse.click(445, 671);
      if (!reduced) {
        await waitPhase(page, 'kindling');
        await middle();
      }
      await waitPhase(page, 'lit');
      break;
    case 'gameboy':
      if (reduced) await landAction(page, 'scan', true);
      else {
        await waitPhase(page, 'idle');
        await page.mouse.move(810, 400);
        await page.mouse.move(810, 657);
        await page.mouse.move(985, 657);
      }
      await waitPhase(page, 'scanned');
      await page.mouse.click(999, 657);
      if (!reduced) {
        await waitPhase(page, 'collecting', 'relaying');
        await middle();
      }
      await waitPhase(page, 'sent');
      break;
    default:
      assert.fail(`无此场景：${scene}`);
  }
}

/** M3-S2 的背景段也使用真实设置，然后实点机关并回到原工作台。 */
export async function migrateKingdom(win, capture = name => win.shot(name)) {
  const { page } = win;
  await pickScene(page, 'kingdom', 'light');
  await enterExplore(page, 'kingdom', 'light');
  await exerciseScene(page, 'kingdom');
  await capture('02b-kingdom-real-gear-lit');
  await leaveExplore(page, 'kingdom', 'light', true);
}

function assertGrid(cards, light) {
  assert.equal(new Set(cards.map(card => card.src)).size, SCENES.length, `${light} 四景缩略图不得共用同一画面`);
  assert.ok(cards[0].y === cards[1].y && cards[0].x === cards[2].x && cards[2].y > cards[0].y,
    `${light} 宽屏背景卡片应为两列两行`);
}

/** 从原始工作台的欢迎态采集八态，再用同一会话与抽屉逐景执行互动。 */
export async function runSceneMatrix(output = panoramaOutput('m1-s1.1/moon')) {
  await panoramaFixture(output, async win => {
    const { page, app } = win;
    await waitScene(page, 'vice', 'dark');
    await page.waitForFunction(() => document.querySelector('#piHeroCanvas')?.width > 0);
    const hero = await page.locator('#piHeroCanvas').boundingBox();
    const draft = await page.locator('#draftSlot').boundingBox();
    assert.ok(hero && draft && draft.y - (hero.y + hero.height) < 120, '欢迎页输入器应紧贴 π 雕塑下方');
    assert.ok(Math.abs(hero.x + hero.width / 2 - draft.x - draft.width / 2) < 36, 'π 与输入器共用同一欢迎页中轴');
    const gpu = await app.evaluate(async ({ app }) => ({
      os: process.platform, arch: process.arch, electron: process.versions.electron,
      webgl: app.getGPUFeatureStatus().webgl, device: (await app.getGPUInfo('basic')).gpuDevice,
    }));
    console.log(`全景设备：${JSON.stringify(gpu)}`);
    await recoverWindow(win);

    const states = SCENES.flatMap(scene => ['dark', 'light'].map(light => [scene, light]));
    for (const [scene, light] of states) {
      if (scene !== 'vice' || light !== 'dark') await pickScene(page, scene, light);
      await sceneShot(win, `${scene}-${light}-01-welcome`);
      await measureScene(page, `${scene}/${light}/欢迎`);
    }

    await openSettings(page);
    const daylight = await thumbnails(page);
    assertGrid(daylight, '浅色');
    await sceneShot(win, 'settings-light-picker', { sample: false });
    await selectAppearance(page, 'vice', 'dark');
    const night = await thumbnails(page);
    assertGrid(night, '深色');
    assert.ok(night.every((card, index) => card.src !== daylight[index].src), '同一场景日夜缩略图应来自不同定帧');
    await sceneShot(win, 'settings-dark-picker', { sample: false });
    const search = page.getByLabel('搜索设置', { exact: true });
    await search.fill('动态背景');
    await page.locator('input[name="theme"]').first().waitFor({ state: 'detached' });
    await thumbnails(page);
    await search.clear();
    await closeSettings(page, 'vice', 'dark');

    await prepareChat(win);
    await openTerminal(page);
    await page.locator('.sa-workspace[data-workspace-layout="wide"]:not([data-workspace-covered])').waitFor();
    await page.locator('#sidebar').waitFor();
    for (const [scene, light] of states) {
      if (scene !== 'vice' || light !== 'dark') await pickScene(page, scene, light);
      const stem = `${scene}-${light}`;
      await sceneShot(win, `${stem}-02-chat-drawer`);
      await inspectContrast(win, `${stem}-02-chat-drawer`);
      await measureScene(page, `${scene}/${light}/会话`);
      await enterExplore(page, scene, light);
      const palette = scene === 'gameboy';
      if (scene === 'vice') await waitPhase(page, 'idle');
      if (scene === 'kingdom') {
        await page.mouse.click(309, 610);
        await waitPhase(page, 'mail');
        await sceneShot(win, `${stem}-extra-mailbox`, { inMotion: true });
        await waitPhase(page, 'idle');
      }
      const full = await sceneShot(win, `${stem}-03-explore-before`, { palette });
      if (palette) assert.ok(full.unique <= 4, `${stem} 未保持全景物件的四阶色调`);
      await exerciseScene(page, scene, {
        route: light === 'light' ? 'coast' : 'canal',
        middle: () => sceneShot(win, `${stem}-04-action-middle`, { inMotion: true }),
        evidence: name => sceneShot(win, `${stem}-extra-${name}`, { inMotion: true }),
      });
      await sceneShot(win, `${stem}-05-action-after`);
      assert.ok(await frameDifference(win, `${stem}-03-explore-before`, `${stem}-05-action-after`) > 0, `${stem} 实景动作前后必须有可见变化`);
      await measureScene(page, `${scene}/${light}/探索`);
      if (scene === 'vice') {
        await page.mouse.click(500, 320);
        await waitPhase(page, 'rain');
        await sceneShot(win, `${stem}-extra-rain`);
        await landAction(page, 'rain');
        await waitPhase(page, 'dry');
      }
      await leaveExplore(page, scene, light, light === 'dark');
      await page.locator('#rightDrawer[data-right-active-kind="terminal"]').waitFor();
    }
  }, { initialSize: BASE });
}
