/** M3-S4 离屏 Electron 全链路验收：斜杠内联徽标、Goal 极简胶囊+浮层、Precise/Plan 互斥、顶部 Pause NoticeBar+独立按钮、Schedule 概览与跨休眠自动唤醒。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s4');

async function switchTheme(page, target) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current === target) return;
  await page.locator('#themeToggleBtn').click();
  await page.waitForFunction(t => document.documentElement.dataset.theme === t, target);
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-m3-s4-e2e-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(agent, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);
  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'README.md'), '# M3-S4 E2E\n', 'utf8');
  execFileSync('git', ['config', 'user.email', 'test@omp-bot.local'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'omp-bot'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['add', 'README.md'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init', '--quiet'], { cwd: workspace, windowsHide: true });

  const stub = await offlineProvider(agent);
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;

  try {
    // 安装 CLS 观察器
    await page.evaluate(() => {
      window.__m3s4Cls = 0;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__m3s4Cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });

    await page.locator('#welcomeInput').waitFor({ timeout: 20000 });

    // 1. /goal 正文直接进入目标模式，编辑框不再插入目标芯片
    const welcomeInput = page.locator('#welcomeInput');
    await welcomeInput.click();
    await welcomeInput.fill('/goal 补齐全部 M3-S4 单元测试');
    assert.equal(await page.locator('.wf-slash-chip[data-slash-chip="goal"]').count(), 0);
    await shot('01-slash-chip-composer-dark');

    // 发送 /goal：验证用户气泡同款内联指令样式 + 目标胶囊实时轮次/词元 + 自动续跑第 2 轮 + 零额外卡片/横条
    stub.queue.push({ parts: ['目标首轮已完成基础模块整理。'] });
    stub.queue.push({ parts: ['目标自动续跑第 2 轮已检查边界。'] });
    await welcomeInput.press('Enter');
    await settled(page, '目标自动续跑第 2 轮已检查边界。', 25000);

    await page.locator('.wf-bubble-slash[data-bubble-slash="goal"]').first().waitFor({ timeout: 5000 });
    const modeTrigger = page.locator('#modeTrigger[data-mode-kind="goal"]');
    await modeTrigger.waitFor({ timeout: 10000 });
    const pillText = await modeTrigger.innerText();
    assert.match(pillText, /目标中 · \d+轮 · /, `目标胶囊应展示状态/轮次/词元，实际：${pillText}`);

    // 点击目标胶囊展开详情浮层，验证目标全文、轮次、词元、内联预算调整与暂停/放弃动作
    await modeTrigger.click();
    const goalPop = page.locator('[data-mode-popover="goal"]');
    await goalPop.waitFor({ timeout: 5000 });
    const popText = await goalPop.innerText();
    assert.ok(popText.includes('补齐全部 M3-S4 单元测试'), '浮层应展示目标全文');
    assert.ok(popText.includes('已执行轮次'), '浮层应展示已执行轮次');
    // 确认自动续跑的 synthetic 开发者提示未泄漏到任何可见气泡
    const bodyText = await page.locator('main').innerText();
    assert.ok(!bodyText.includes('Continue working toward the active goal'), '目标自动续跑 synthetic 提示不应泄漏到用户气泡');
    // 内联调整词元预算：展开编辑器 -> 选择 50k 预设 -> 验证预算显示与进度条
    await page.locator('[data-goal-edit-budget]').click();
    await page.locator('[data-goal-budget-editor]').waitFor({ timeout: 5000 });
    await page.locator('[data-goal-budget-preset="50000"]').click();
    await page.waitForFunction(() => document.querySelector('[data-mode-popover="goal"]')?.textContent?.includes('50.0k'), undefined, { timeout: 8000 });
    await shot('02-goal-capsule-popover-dark');

    // 验证右侧概览「目标」分组实时展示运行中目标及运行态动效
    const goalOverview = page.locator('[data-goal-overview]');
    await goalOverview.waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-goal-overview-count]').innerText(), '1');
    const firstGoalRow = page.locator('[data-overview-goal-item]').first();
    assert.equal(await firstGoalRow.getAttribute('data-goal-status'), 'active');
    assert.equal(await firstGoalRow.locator('[data-goal-animated="true"]').count(), 1, '运行中目标应展示运行态动效图标');

    // 暂停 -> 验证右侧概览切为静态暂停态图标 -> 点击目标项展示目标全貌弹窗
    await page.locator('[data-goal-toggle-pause]').click();
    await page.locator('#modeTrigger[data-mode-kind="goal-paused"]').waitFor({ timeout: 10000 });
    await page.locator('[data-overview-goal-item][data-goal-status="paused"]').waitFor({ timeout: 5000 });
    assert.equal(await firstGoalRow.locator('[data-goal-animated="false"]').count(), 1, '暂停态目标不应播放运行动效');
    await firstGoalRow.click();
    const detailDialog = page.locator('[data-goal-detail-dialog]');
    await detailDialog.waitFor({ timeout: 5000 });
    assert.ok((await page.locator('[data-goal-detail-objective]').innerText()).includes('补齐全部 M3-S4 单元测试'), '全貌弹窗应完整展示目标正文');
    assert.equal(await detailDialog.getAttribute('data-goal-detail-status'), 'paused');
    // 在目标全貌弹窗中展开内联预算编辑器截图验收（零额外弹窗）
    await page.locator('[data-goal-detail-edit-budget]').click();
    await page.locator('[data-goal-detail-dialog] [data-goal-budget-editor]').waitFor({ timeout: 5000 });
    await shot('02b-goal-overview-detail-dark');
    await page.locator('[data-goal-detail-dialog] [data-goal-budget-cancel]').click();

    // 在全貌弹窗内直接点击「继续目标」恢复运行，再关闭弹窗测试 /goal budget 与 /goal show 斜杠指令
    await page.locator('[data-goal-detail-toggle-pause]').click();
    await page.locator('#modeTrigger[data-mode-kind="goal"]').waitFor({ timeout: 10000 });
    await page.locator('[data-goal-detail-dialog][data-goal-detail-status="active"]').waitFor({ timeout: 5000 });
    await page.locator('[data-goal-detail-close]').click();
    await detailDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await send(page, '/goal budget 100k');
    await send(page, '/goal show');
    await detailDialog.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('[data-goal-detail-dialog]')?.textContent?.includes('100.0k'), undefined, { timeout: 8000 });
    await page.locator('[data-goal-detail-ask-drop]').click();
    await page.locator('[data-goal-detail-confirm-drop]').click();
    await page.waitForFunction(() => document.querySelectorAll('#modeTrigger').length === 0, undefined, { timeout: 10000 });
    await page.locator('[data-goal-detail-close]').click();
    await detailDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // 创建第 2 个目标，验证概览保留本会话全部目标（运行中 + 历史已放弃共 2 项）
    stub.queue.push({ parts: ['目标二首轮已推进。'] });
    stub.queue.push({ parts: ['目标二第 2 轮已核验。'] });
    await send(page, '/goal 验收条件：1. 核验多目标历史 2. 支持点击展示全貌');
    await settled(page, '目标二第 2 轮已核验。', 25000);
    await page.locator('[data-goal-overview-count]').filter({ hasText: '2' }).waitFor({ timeout: 8000 });
    assert.equal(await page.locator('[data-overview-goal-item][data-goal-status="active"]').count(), 1);
    assert.equal(await page.locator('[data-overview-goal-item][data-goal-status="dropped"]').count(), 1);
    await shot('02c-goal-overview-multi-dark');
    // 放弃第 2 个目标继续后续模式互斥测试
    await page.locator('#modeTrigger').click();
    await page.locator('[data-goal-ask-drop]').click();
    await page.locator('[data-goal-confirm-drop]').click();
    await page.waitForFunction(() => document.querySelectorAll('#modeTrigger').length === 0, undefined, { timeout: 10000 });
    stub.queue.length = 0;

    // 2. 验证 Precise 模式复用同一互斥胶囊位，并与 /plan 严格互斥
    await send(page, '/precise');
    await page.locator('#modeTrigger[data-mode-kind="precise"]').waitFor({ timeout: 10000 });
    assert.equal(await page.locator('#modeTrigger').innerText(), '精准');
    await shot('03-precise-capsule-dark');

    // 切入 /plan 自动退出 Precise，#planTrigger 接管同一槽位
    await send(page, '/plan');
    await page.locator('#planTrigger[data-plan-status="planning"]').waitFor({ timeout: 15000 });
    assert.equal(await page.locator('#modeTrigger').count(), 0);
    await send(page, '/plan');
    await page.waitForFunction(() => document.querySelectorAll('#modeTrigger').length === 0, undefined, { timeout: 10000 });

    // 3. 验证全局暂停：独立暂停按钮 + 会话顶部单行 NoticeBar（无输入器上方横条）
    await page.locator('#permissionTrigger').click();
    await page.locator('.cp-menu-permissions [data-choice="always-ask-cached"]').click();
    stub.queue.push(
      { tool: 'write', args: { path: 'pause-probe.txt', content: 'ok' } },
      { parts: ['暂停恢复后已完成写入。'] },
    );
    await send(page, '写入 pause-probe.txt 验证暂停恢复');
    const approvalCard = page.locator('.qa-card[data-prompt=approval]');
    await approvalCard.waitFor({ timeout: 20000 });

    // 运行期间独立暂停按钮可见，点击进入全局暂停并显示顶部 NoticeBar
    const pauseBtn = page.locator('#pauseToggleBtn[data-paused="false"]');
    await pauseBtn.waitFor({ timeout: 5000 });
    await pauseBtn.click();
    await page.locator('[data-pause-noticebar]').waitFor({ timeout: 8000 });
    await page.locator('#pauseToggleBtn[data-paused="true"]').waitFor({ timeout: 5000 });
    await shot('04-pause-top-noticebar-dark');

    // 点击停止旁的琥珀色 ▶ 按钮恢复运行，NoticeBar 立即消失
    await page.locator('#pauseToggleBtn[data-paused="true"]').click();
    await page.locator('[data-pause-noticebar]').waitFor({ state: 'hidden', timeout: 8000 });
    await approvalCard.locator('.qa-commit').click();
    await settled(page, '暂停恢复后已完成写入。', 25000);

    // 4. 验证 Schedule 定时任务收进右侧概览 + 取消 + 跨休眠自动唤醒派发
    await send(page, '/schedule 30m 稍后复核发布清单');
    if (!(await page.locator('[data-session-overview]').isVisible())) {
      await page.locator('[data-overview-toggle]').click();
    }
    const schedSection = page.locator('[data-schedule-summary]');
    await schedSection.waitFor({ timeout: 10000 });
    assert.equal(await page.locator('[data-schedule-count]').innerText(), '1');
    await switchTheme(page, 'light');
    await page.waitForTimeout(120);
    await shot('05-schedule-overview-light');
    await switchTheme(page, 'dark');

    // 点击取消定时项，列表清空后整块自动隐藏
    await page.locator('[data-schedule-cancel]').first().click();
    await schedSection.waitFor({ state: 'hidden', timeout: 8000 });

    // 验证短定时任务（2s）跨休眠自动唤醒并真实派发执行！
    stub.queue.push({ parts: ['SCHEDULE_WAKE_VERIFIED_OK'] });
    await send(page, '/schedule 2s 执行跨休眠唤醒验证');
    await page.locator('[data-schedule-count]').filter({ hasText: '1' }).waitFor({ timeout: 8000 });
    // 立即主动休眠当前会话 Worker，验证 host-core 跨休眠闹钟在 2s 后自动唤醒并派发
    const tabId = await page.evaluate(async () => (await window.ompDesktop.host.listTabs())[0]?.tabId);
    assert.ok(tabId, '应存在已注册 Tab');
    await page.evaluate(id => window.ompDesktop.host.sleepTab(id), tabId);
    // 等待跨休眠闹钟自动唤醒 Worker 并完成该轮回复
    await settled(page, 'SCHEDULE_WAKE_VERIFIED_OK', 30000);
    await schedSection.waitFor({ state: 'hidden', timeout: 8000 });

    const cls = await page.evaluate(() => window.__m3s4Cls ?? 0);
    console.log(`[m3-s4] 实测 CLS = ${cls.toFixed(4)}`);
    assert.ok(cls <= 0.05, `CLS 超出红线：${cls}`);

    await win.close();
    console.log('[m3-s4] 离屏全链路验收全部通过！');
  } catch (error) {
    await win.failure(error);
  } finally {
    stub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

await run();
