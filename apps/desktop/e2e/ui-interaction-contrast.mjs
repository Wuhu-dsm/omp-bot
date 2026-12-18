/** 离屏验收：转场中间帧、按下反馈与浅色会话对比度。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(process.env.OMP_UI_SHOT_DIR || '/opt/cursor/artifacts/ui-interaction-contrast');
const lastMidSnapshots = {};

/** 把动画时长规范成毫秒数，兼容 CSSNumericValue。 */
function durationMs(animation) {
  const duration = animation.effect?.getComputedTiming().duration;
  const value = typeof duration === 'number' ? duration : Number(duration);
  return Number.isFinite(value) ? value : 0;
}

/** 在页面内暂停界面短过渡，并停在时长的 40% 处。 */
function pauseUiMotion() {
  const durationMs = animation => {
    const duration = animation.effect?.getComputedTiming().duration;
    const value = typeof duration === 'number' ? duration : Number(duration);
    return Number.isFinite(value) ? value : 0;
  };
  const paused = [];
  const seen = [];
  for (const animation of document.getAnimations({ subtree: true })) {
    const duration = durationMs(animation);
    const name = `${animation.animationName || ''} ${animation.id || ''} ${animation.transitionProperty || ''}`.trim();
    seen.push({ name, duration, playState: animation.playState, iterations: animation.effect?.getTiming().iterations });
    if (animation.effect?.getTiming().iterations === Infinity) continue;
    const ui = Boolean(document.activeViewTransition) || Boolean(animation.transitionProperty)
      || /view-transition|-ua-|sa-enter|opacity|translate|overlay|display/.test(name);
    if (ui && duration > 20 && animation.playState !== 'finished') {
      animation.pause();
      animation.currentTime = duration * 0.4;
      paused.push({ name, duration, currentTime: animation.currentTime, playState: animation.playState });
    }
  }
  return {
    activeViewTransition: Boolean(document.activeViewTransition),
    paused,
    seen,
  };
}

async function pauseMid(page) {
  return page.evaluate(pauseUiMotion);
}

/** 在过渡出现的第一帧就暂停，避免短过渡在截图前结束。 */
async function armMidPause(page) {
  await page.evaluate(() => {
    window.__uiMid = null;
    window.__uiMidPending = false;
    const durationMs = animation => {
      const duration = animation.effect?.getComputedTiming().duration;
      const value = typeof duration === 'number' ? duration : Number(duration);
      return Number.isFinite(value) ? value : 0;
    };
    const animations = () => document.getAnimations({ subtree: true });
    const uiRunning = () => Boolean(document.activeViewTransition) || animations().some(animation => {
      if (animation.effect?.getTiming().iterations === Infinity) return false;
      const duration = durationMs(animation);
      const name = `${animation.animationName || ''} ${animation.id || ''} ${animation.transitionProperty || ''}`;
      const ui = Boolean(animation.transitionProperty) || /view-transition|-ua-|sa-enter|opacity|translate|overlay|display/.test(name);
      return ui && duration > 20 && animation.playState === 'running';
    });
    const freeze = () => {
      const paused = [];
      const seen = [];
      for (const animation of animations()) {
        const duration = durationMs(animation);
        const iterations = animation.effect?.getTiming().iterations;
        const name = `${animation.animationName || ''} ${animation.id || ''} ${animation.transitionProperty || ''}`.trim();
        seen.push({ name, duration, playState: animation.playState, iterations });
        if (iterations === Infinity || iterations == null && duration >= 1000) continue;
        const ui = Boolean(document.activeViewTransition) || Boolean(animation.transitionProperty)
          || /view-transition|-ua-|sa-enter|opacity|translate|overlay|display/.test(name);
        if (ui && duration > 20 && animation.playState !== 'finished') {
          try {
            animation.pause();
            animation.currentTime = duration * 0.4;
            paused.push({ name, duration, currentTime: Number(animation.currentTime), playState: animation.playState });
          } catch (error) {
            paused.push({ name, duration, error: String(error) });
          }
        }
      }
      window.__uiMid = { activeViewTransition: Boolean(document.activeViewTransition), paused, seen };
    };
    const tick = () => {
      if (window.__uiMid || window.__uiMidPending) return;
      if (document.activeViewTransition) {
        window.__uiMidPending = true;
        Promise.resolve(document.activeViewTransition.ready).then(() => {
          requestAnimationFrame(() => freeze());
        }).catch(() => freeze());
        return;
      }
      if (uiRunning()) {
        freeze();
        return;
      }
      window.__uiMidRaf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(window.__uiMidRaf);
    window.__uiMidRaf = requestAnimationFrame(tick);
  });
}

async function resumeMotion(page) {
  await page.evaluate(() => {
    for (const animation of document.getAnimations({ subtree: true })) animation.play();
  });
}

async function waitIdle(page) {
  await page.waitForFunction(() => !document.activeViewTransition && document.getAnimations({ subtree: true }).every(animation => {
    if (animation.effect?.getTiming().iterations === Infinity) return true;
    const duration = animation.effect?.getComputedTiming().duration;
    const ms = typeof duration === 'number' ? duration : Number(duration);
    const ui = Boolean(animation.transitionProperty) || /view-transition|-ua-|sa-enter/.test(`${animation.animationName || ''} ${animation.id || ''}`);
    return !(ui && Number.isFinite(ms) && ms > 20 && animation.playState === 'running');
  }), null, { timeout: 3000 });
}

async function midShot(page, name, trigger, { expectMotion = true } = {}) {
  await waitIdle(page);
  await armMidPause(page);
  await trigger();
  const started = await page.waitForFunction(() => window.__uiMid !== null, null, { timeout: expectMotion ? 1200 : 280 }).then(() => true).catch(() => false);
  const snapshot = started
    ? await page.evaluate(() => window.__uiMid)
    : { activeViewTransition: false, paused: [] };
  lastMidSnapshots[name] = snapshot;
  const moving = snapshot.activeViewTransition || snapshot.paused.some(item => item.currentTime >= 0 && item.currentTime < item.duration);
  await page.screenshot({ path: join(output, `${name}.png`), scale: 'css' });
  await resumeMotion(page);
  await page.waitForTimeout(280);
  return moving;
}

/** 用真实 Esc 关闭弹层；暂停循环已在页面内待命，不会把短退场等完。 */
async function pressEscape(page) {
  await page.keyboard.press('Escape');
}

async function pressShot(page, selector, name) {
  const target = page.locator(selector).first();
  await target.waitFor();
  const before = await target.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.filter, style.transform, style.opacity];
  });
  const box = await target.boundingBox();
  assert.ok(box, `${selector} 不可见`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(80);
  const pressed = await target.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.filter, style.transform, style.opacity];
  });
  await page.screenshot({ path: join(output, `${name}.png`), scale: 'css' });
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await page.waitForTimeout(320);
  const after = await target.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.filter, style.transform, style.opacity];
  });
  assert.notDeepEqual(pressed, before, `${selector} 按下后外观未变化`);
  assert.deepEqual(after, before, `${selector} 松开后未恢复`);
}

async function run() {
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(tmpdir(), 'omp-ui-contrast-'));
  const workspace = join(root, '验收项目');
  const agent = join(root, 'agent');
  await mkdir(workspace, { recursive: true });
  await mkdir(agent, { recursive: true });
  await mkdir(join(root, 'natives'), { recursive: true });
  await writeFile(join(workspace, 'probe.txt'), '离线对照\n');
  const stub = await offlineProvider(agent);
  stub.queue.push(
    { tool: 'read', args: { path: 'probe.txt' } },
    { parts: ['浅色对照回复：次要文字与工具元信息应可阅读。'] },
    { parts: ['另一会话回复。'] },
  );
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, app } = win;
  const report = { hidden: false, transitions: {}, presses: {}, contrast: {} };
  try {
    const hidden = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return {
        offscreen: win.webContents.isOffscreen(),
        visible: win.isVisible(),
        focused: win.isFocused(),
        focusable: win.isFocusable(),
      };
    });
    assert.deepEqual(hidden, { offscreen: true, visible: false, focused: false, focusable: false });
    report.hidden = true;

    const drawerDisabled = await page.locator('#rightDrawerToggleBtn').evaluate(el => {
      const style = getComputedStyle(el);
      return { disabled: el.disabled, opacity: style.opacity, saturate: style.filter };
    });
    const searchEnabled = await page.locator('#searchBtn').evaluate(el => getComputedStyle(el).opacity);
    assert.equal(drawerDisabled.disabled, true);
    assert.ok(Number(drawerDisabled.opacity) < 0.5, `欢迎页抽屉禁用不够弱：${drawerDisabled.opacity}`);
    assert.equal(searchEnabled, '1');
    await page.screenshot({ path: join(output, 'welcome-drawer-disabled.png'), scale: 'css' });

    await pressShot(page, '#newChatBtn', 'press-new-chat');
    await pressShot(page, '#searchBtn', 'press-search');
    await pressShot(page, '#sidebarToggleBtn', 'press-sidebar-toggle');
    await pressShot(page, '#openSettingsBtn', 'press-settings');
    await pressShot(page, '#themeToggleBtn', 'press-theme');
    await page.locator('#welcomeInput').fill('按下发送');
    await page.locator('#welcomeSendBtn:enabled').waitFor();
    await page.waitForTimeout(200);
    await pressShot(page, '#welcomeSendBtn', 'press-send');
    report.presses.welcome = true;

    report.transitions.searchOpen = await midShot(page, 'mid-search-open', () => page.locator('#searchBtn').evaluate(el => el.click()));
    await page.locator('#overlay').waitFor();
    report.transitions.searchClose = await midShot(page, 'mid-search-close', () => pressEscape(page));
    await page.locator('#overlay').waitFor({ state: 'hidden' });

    report.transitions.settingsOpen = await midShot(page, 'mid-settings-open', () => page.locator('#openSettingsBtn').evaluate(el => el.click()));
    await page.locator('#overlay').waitFor();
    report.transitions.settingsClose = await midShot(page, 'mid-settings-close', () => pressEscape(page));
    await page.locator('#overlay').waitFor({ state: 'hidden' });

    await waitIdle(page);
    await armMidPause(page);
    await page.locator('#sidebarToggleBtn').evaluate(el => el.click());
    await page.waitForFunction(() => window.__uiMid !== null, null, { timeout: 1200 });
    await page.screenshot({ path: join(output, 'mid-sidebar-collapse.png'), scale: 'css' });
    const sidebarMidWidth = await page.locator('#sidebar').evaluate(el => el.getBoundingClientRect().width);
    report.transitions.sidebarMidWidth = sidebarMidWidth;
    report.transitions.sidebarCollapse = true;
    assert.ok(sidebarMidWidth > 24 && sidebarMidWidth < 240, `侧栏折叠中间宽度异常：${sidebarMidWidth}`);
    await resumeMotion(page);
    await page.waitForTimeout(280);
    await page.locator('#sidebarToggleBtn').click();
    await waitIdle(page);

    report.transitions.explore = await midShot(page, 'mid-explore-fade', () => page.locator('#exploreBackgroundBtn').evaluate(el => el.click()));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(240);

    await send(page, '请阅读浅色会话对比', 'button');
    await settled(page, '浅色对照回复');
    if (await page.locator('[data-session-overview]').count()) {
      await page.locator('[data-overview-toggle]').click();
      await page.locator('[data-session-overview]').waitFor({ state: 'hidden' });
    }
    await page.locator('#themeToggleBtn').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await page.locator('.user-bubble').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: join(output, 'session-light.png'), scale: 'css' });
    const light = await page.evaluate(() => {
      const secondary = getComputedStyle(document.querySelector('.stream-stage')).getPropertyValue('--stream-secondary').trim();
      const bubble = document.querySelector('.user-bubble');
      const bubbleStyle = bubble ? getComputedStyle(bubble) : null;
      const tool = document.querySelector('.tool-range, .tool-title, .mixed-title');
      return {
        secondary,
        bubbleBg: bubbleStyle?.backgroundColor ?? null,
        bubbleColor: bubbleStyle?.color ?? null,
        toolColor: tool ? getComputedStyle(tool).color : null,
      };
    });
    report.contrast.light = light;
    assert.ok(light.bubbleBg, '浅色会话缺少用户气泡');

    await page.locator('#themeToggleBtn').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.locator('.user-bubble').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: join(output, 'session-dark.png'), scale: 'css' });

    await page.locator('#chatInput').fill('按下发送');
    await page.locator('#sendChatBtn:enabled').waitFor();
    await page.waitForTimeout(200);
    await pressShot(page, '#sendChatBtn', 'press-send-chat');
    const row = page.locator('[data-session-row]').first();
    assert.ok(await row.count(), '会话行不存在');
    await pressShot(page, '[data-session-row]', 'press-session-row');

    report.transitions.overviewOpen = await midShot(page, 'mid-overview-open', () => page.locator('[data-overview-toggle]').evaluate(el => el.click()));
    await page.locator('[data-session-overview]').waitFor();
    report.transitions.overviewClose = await midShot(page, 'mid-overview-close', () => page.locator('[data-overview-toggle]').evaluate(el => el.click()));

    report.transitions.drawerOpen = await midShot(page, 'mid-drawer-open', () => page.locator('#rightDrawerToggleBtn').evaluate(el => el.click()));
    await page.locator('#rightDrawer').waitFor();
    const drawerShift = await page.locator('#rightDrawer').evaluate(el => {
      const style = getComputedStyle(el);
      return { transform: style.transform, opacity: style.opacity };
    });
    report.transitions.drawerOpenStyle = drawerShift;
    await page.locator('[data-right-tab-add]').click();
    await page.locator('[data-right-add=terminal]').click();
    await page.locator('[data-right-tab-kind=terminal]').waitFor();
    report.transitions.drawerTab = await midShot(page, 'mid-drawer-tab', () => page.locator('[data-right-tab-kind=files]').evaluate(el => el.click()));
    report.transitions.drawerClose = await midShot(page, 'mid-drawer-close', () => page.locator('[data-right-drawer-close]').evaluate(el => el.click()));

    report.transitions.home = await midShot(page, 'mid-welcome-from-session', () => page.locator('#brandHomeBtn').evaluate(el => el.click()));
    await page.locator('#welcomeInput').waitFor();
    const sessionRow = page.locator('[data-session-row]').first();
    report.transitions.sessionOpen = await midShot(page, 'mid-session-from-welcome', () => sessionRow.evaluate(el => el.click()));
    await page.locator('#chatInput').waitFor();

    await page.locator('#newChatBtn').click();
    await page.locator('#welcomeInput').waitFor();
    await send(page, '再开一轮以便切换会话', 'button');
    await settled(page, '另一会话回复');
    const rows = page.locator('[data-session-row]');
    assert.ok(await rows.count() >= 2, '需要至少两个会话才能切换');
    report.transitions.sessionSwitch = await midShot(page, 'mid-session-switch', () => rows.nth(1).evaluate(el => el.click()));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await page.locator('#welcomeInput').waitFor();
    const reduced = await midShot(page, 'mid-reduced-search-open', () => page.locator('#searchBtn').evaluate(el => el.click()), { expectMotion: false });
    report.transitions.reducedMotionMoving = reduced;
    await page.keyboard.press('Escape');

    for (const [name, moving] of Object.entries(report.transitions)) {
      if (name === 'drawerOpenStyle' || name === 'reducedMotionMoving' || name === 'sidebarMidWidth') continue;
      assert.equal(moving, true, `${name} 未截到过渡中间帧`);
    }
    assert.equal(reduced, false, '减少动态效果时仍出现可暂停的过渡');
    report.snapshots = lastMidSnapshots;

    await writeFile(join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    await win.close();
  } catch (error) {
    await win.failure(error);
  } finally {
    stub.close();
  }
}

await run();
