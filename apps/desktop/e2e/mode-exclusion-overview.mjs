/** 离屏 Electron 验收：/plan、/precise、/goal（含暂停中目标）两两互斥自动切换且不残留胶囊；概览为绝对定位浮层，开合不挤压主输入框。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/mode-exclusion-overview');

/** 只断言当前底栏胶囊槽位中唯一可见的模式。 */
async function expectOnlyMode(page, mode) {
  const plan = page.locator('#planTrigger');
  const other = page.locator('#modeTrigger');
  if (mode === 'plan') {
    await plan.waitFor({ timeout: 15000 });
    await page.waitForFunction(() => !document.querySelector('#modeTrigger'), undefined, { timeout: 10000 });
  } else if (mode === 'none') {
    await page.waitForFunction(() => !document.querySelector('#planTrigger, #modeTrigger'), undefined, { timeout: 10000 });
  } else {
    await page.locator(`#modeTrigger[data-mode-kind="${mode}"]`).waitFor({ timeout: 15000 });
    await page.waitForFunction(() => !document.querySelector('#planTrigger'), undefined, { timeout: 10000 });
    assert.equal(await other.count(), 1);
  }
}

async function inputBox(page) {
  const box = await page.locator('#chatInput').boundingBox();
  assert.ok(box, '主输入框不可见');
  return box;
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-mode-exclusion-e2e-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([workspace, agent, join(root, 'natives'), output].map(dir => mkdir(dir, { recursive: true })));
  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'README.md'), '# 模式互斥验收\n', 'utf8');

  const stub = await offlineProvider(agent);
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;
  try {
    await page.locator('#welcomeInput').waitFor({ timeout: 20000 });
    stub.queue.push({ parts: ['会话已建立。'] });
    await send(page, '建立验收会话');
    await settled(page, '会话已建立。');

    // 1. 概览为绝对定位浮层：开合前后主输入框的横向位置与宽度保持不变
    const toggle = page.locator('[data-overview-toggle]');
    const overview = page.locator('[data-session-overview]');
    if (await overview.isVisible()) await toggle.click();
    await overview.waitFor({ state: 'hidden' });
    const closedBox = await inputBox(page);
    await shot('01-overview-closed');
    await toggle.click();
    await overview.waitFor();
    const openBox = await inputBox(page);
    assert.equal(await overview.evaluate(node => getComputedStyle(node).position), 'absolute', '概览必须绝对定位');
    assert.ok(Math.abs(openBox.x - closedBox.x) < 1 && Math.abs(openBox.width - closedBox.width) < 1,
      `概览开合挤压了输入框：关闭 ${JSON.stringify(closedBox)}，打开 ${JSON.stringify(openBox)}`);
    await shot('02-overview-open-no-squeeze');

    // 2. 计划模式中切换目标：自动退出计划，只显示目标胶囊，概览不再残留计划草案
    await send(page, '/plan');
    await expectOnlyMode(page, 'plan');
    await overview.locator('[data-plan-summary]').waitFor();
    await shot('03-plan-active');
    await send(page, '/goal');
    await expectOnlyMode(page, 'goal');
    await overview.locator('[data-plan-summary]').waitFor({ state: 'hidden' });
    await shot('04-plan-to-goal');

    // 3. 目标撰写态切换精准，再切回计划：每次只保留一种模式
    await send(page, '/precise');
    await expectOnlyMode(page, 'precise');
    await send(page, '/plan');
    await expectOnlyMode(page, 'plan');
    await send(page, '/plan');
    await expectOnlyMode(page, 'none');

    // 4. 暂停中的目标切入计划后被彻底结束，退出计划不再冒出目标胶囊
    stub.queue.push({ parts: ['目标首轮完成。'] }, { parts: ['目标第二轮完成。'] });
    await send(page, '/goal 验证暂停目标互斥');
    await settled(page, '目标第二轮完成。', 25000);
    await send(page, '/goal pause');
    await expectOnlyMode(page, 'goal-paused');
    await send(page, '/plan');
    await expectOnlyMode(page, 'plan');
    await shot('05-paused-goal-to-plan');
    await send(page, '/plan');
    await expectOnlyMode(page, 'none');
    await page.locator('[data-overview-goal-item][data-goal-status="dropped"]').waitFor({ timeout: 8000 });
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    const next = before === 'dark' ? 'light' : 'dark';
    await shot(`06-after-exit-no-residue-${before}`);
    await page.locator('#themeToggleBtn').click();
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, next);
    await shot(`07-after-exit-no-residue-${next}`);

    await win.close();
    console.log('[mode-exclusion-overview] 离屏验收全部通过');
  } catch (error) {
    await win.failure(error);
  } finally {
    stub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

await run();
