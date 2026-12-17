import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mac, primaryName } from './shortcuts.mjs';

/** 首屏模型控件、快捷键和资源面板不应唤醒 Worker。 */
export async function appearance({ page, shot, app }, workspace) {
  const $ = selector => page.locator(selector);
  await page.waitForFunction(() => window.OmpParticles && document.querySelector('#piHeroCanvas').width > 0);
  await shot('welcome-dark');
  assert.deepEqual(await page.evaluate(() => ['#titlebar', '#sidebar', '#statusBar', '.cp-send'].map((s, i) => {
    const rect = document.querySelector(s).getBoundingClientRect();
    return i === 1 ? rect.width : rect.height;
  })), [38, 268, 26, 32]);
  const close = mac ? '隐藏主窗口' : '关闭到系统托盘';
  assert.equal(await page.getByRole('button', { name: close, exact: true }).getAttribute('title'), close);
  assert.equal(await $('#branchTrigger').count(), 0);
  await $('#projectTrigger').click();
  await page.getByText('不选项目', { exact: true }).click();
  assert.equal(await $('#branchTrigger').count(), 0);
  await $('#projectTrigger').click();
  await $('#projectSearch').fill('验收项目');
  await $('.cp-list').getByText('验收项目', { exact: true }).click();
  await $('#modelTrigger').click();
  assert.deepEqual(await $('.cp-stops button').allInnerTexts(), ['低', '高', '最大']);
  assert.equal(await $('#effortSlider').getAttribute('aria-valuetext'), '高');
  assert.equal(await $('[data-mode=off], [data-speed]').count(), 0);
  await $('[data-mode=auto]').click();
  assert.equal(await $('#modelTrigger .cp-detail').innerText(), '自动');
  await $('[data-mode=manual]').click();
  await $('#effortSlider').press('Home');
  const edge = async side => {
    const offset = await $('.cp-track').evaluate(async (el, side) => {
      await Promise.all(el.querySelector('.cp-knob').getAnimations().map(animation => animation.finished));
      const track = el.getBoundingClientRect();
      const knob = el.querySelector('.cp-knob').getBoundingClientRect();
      return Math.abs(knob.left + knob.width / 2 - track[side]) - track.height / 2;
    }, side);
    assert.ok(Math.abs(offset) < 1, `滑块端点偏移 ${offset}px`);
  };
  await edge('left');
  const track = await $('.cp-track').boundingBox();
  await page.mouse.move(track.x + 12, track.y + 12);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 12, track.y + 12, { steps: 6 });
  await page.mouse.up();
  await $('.cp-track.has-flow').waitFor();
  await edge('right');
  await $('#resetEffort').click();
  await page.keyboard.press('Escape');
  const welcome = $('#welcomeInput');
  await welcome.fill('保留草稿');
  await welcome.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.equal(await welcome.inputValue(), '保留草稿');
  await $('#attachmentInput').setInputFiles([join(workspace, 'probe.txt'), join(workspace, 'second.txt')]);
  await $('.cp-files [data-remove]').first().click();
  assert.equal(await $('.cp-files [data-remove]').count(), 1);
  await $('.cp-files [data-remove]').click();
  await $('#themeToggleBtn').click();
  await $('#modelTrigger').click();
  await $('#effortSlider').press('End');
  await $('.cp-track.has-flow').waitFor();
  await edge('right');
  await shot('model-light');
  await $('#currentModel').click();
  await $('#modelSearch').fill('offline-fast');
  await $('#provider-1').click();
  assert.equal(await $('#modelSearch').inputValue(), 'offline-fast');
  await $('#modelList [data-model="offline-fast"]').click();
  assert.equal(await $('.cp-level, .cp-no-effort, #modelTrigger .cp-detail').count(), 0);
  await $('#currentModel').click();
  await $('#modelList [data-model="gpt-5.4"]').click();
  // 中转支持快速但没有极速通道；不能把回落别名作为第四个速度。
  assert.deepEqual(await $('[data-speed]').allInnerTexts(), ['标准', '慢速', '快速']);
  await $('[data-mode=off]').click();
  assert.equal(await $('#effortSlider').count(), 0);
  await $('[data-speed=fast]').click();
  assert.equal(await $('#modelTrigger .cp-detail').innerText(), '关闭 · 快速');
  await $('#currentModel').click();
  await $('#modelList [data-model="offline-chat"]').click();
  assert.equal(await $('#effortSlider').getAttribute('aria-valuetext'), '最大');
  await $('#effortSlider').press('Home');
  await $('.cp-track:not(.has-flow)').waitFor();
  await edge('left');
  await $('#resetEffort').click();
  assert.equal(await $('#effortSlider').getAttribute('aria-valuetext'), '高');
  await $('#effortSlider').press('End');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+,');
  await $('#overlay[open] input[name=sendKey]').first().waitFor({ state: 'attached' });
  const sendKey = primaryName('Enter');
  const modified = $('#overlay').getByRole('radio', { name: sendKey, exact: true });
  await shot('settings-light');
  await modified.press('Space');
  await page.keyboard.press('Escape');
  assert.ok((await $('#sbSendModeText').innerText()).startsWith(`${sendKey} 发送`));
  assert.equal(await welcome.inputValue(), '保留草稿');
  await $('#welcomeSendBtn').hover();
  assert.equal(await $('.desktop-tip kbd').filter({ hasText: sendKey }).innerText(), sendKey);
  await welcome.focus();
  // 组合键在选词期间也不能发出当前草稿；实际提交在后续场景走真实按键。
  await welcome.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: !mac, metaKey: mac,
    isComposing: true, bubbles: true, cancelable: true });
  assert.equal(await welcome.inputValue(), '保留草稿');
  await welcome.press('Enter');
  await welcome.press('Shift+Enter');
  assert.equal((await welcome.inputValue()).split('\n').length, 3);
  await $('#themeToggleBtn').click();
  await page.keyboard.press('ControlOrMeta+,');
  await modified.and($('input:checked')).waitFor({ state: 'attached' });
  await shot('settings-dark');
  await page.keyboard.press('Escape');
  await $('#workerPoolBtn').click();
  await $('#resource-view').waitFor();
  await $('#resource-view details[data-group=desktop] summary').filter({ hasText: '工作台' }).waitFor();
  assert.equal(await $('#resource-view details[data-group=worker]').count(), 0);
  // 首屏的 PID 列表可能早于系统工作集计数器，等本次打开触发的异步采样完成。
  await $('.pool-usage strong').filter({ hasText: /^\d+(?:\.\d+)? (MB|GB)$/ }).waitFor();
  const pids = await $('.pool-process .pool-pid').allTextContents();
  assert.equal(new Set(pids).size, pids.length);
  const mainPid = await app.evaluate(() => process.pid);
  assert.equal(await $('.pool-process').filter({ hasText: '主进程' }).locator('.pool-pid').textContent(), String(mainPid));
  if (mac) {
    const { total, processes } = await page.evaluate(() => window.ompDesktop.workspace.resources());
    assert.ok(total > 0 && processes.some(p => p.group === 'workbench' && p.pid === mainPid && p.bytes > 0));
  }
  assert.match(await $('#workerPoolBtn b').innerText(), /^\d+\.\d%$/);
  await shot('resources-dark');
  await page.keyboard.press('Escape');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(850, 590));
  await $('#m2Shell.sidebar-collapsed').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('narrow');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1392, 900));
  await $('#m2Shell:not(.sidebar-collapsed)').waitFor();
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
}
