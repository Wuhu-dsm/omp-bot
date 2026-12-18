/** M3-S4 离屏验收：目标胶囊与抽屉、模式互斥、全局暂停、定时取消与跨休眠唤醒。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { pidAlive, readTabs } from './stress-sessions.mjs';
import { checkScheduledDelivery } from './m3-s4-schedule.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s4');

async function switchTheme(page, target) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current === target) return;
  await page.locator('#themeToggleBtn').click();
  await page.waitForFunction(t => document.documentElement.dataset.theme === t, target);
}

/** 同时检查选中标签、对应目标正文和预算，避免命中概览或胶囊中的相同文案。 */
async function goalDetail(page, objective, status, budget) {
  const drawer = page.locator('#rightDrawer');
  const tab = drawer.locator('[data-right-tab-kind="goal"][aria-selected="true"]');
  await tab.waitFor();
  const pane = drawer.locator('[data-goal-detail-pane]');
  await pane.filter({ hasText: budget }).waitFor();
  assert.equal(await pane.getAttribute('data-goal-detail-status'), status);
  assert.equal(await pane.locator('[data-goal-detail-objective]').innerText(), objective);
  assert.equal(await page.locator('[data-session-overview]').count(), 0);
  return { pane, close: async () => {
    await tab.locator('[data-right-tab-close]').click();
    await pane.waitFor({ state: 'detached' });
    assert.equal(await tab.count(), 0);
  } };
}

/** 经输入器操作，对照真实待发快照；无效命令要同时保留指令芯片和可编辑正文。 */
async function checkCancellation({ page, shot }, stub, tabId) {
  const calls = stub.calls.length;
  const input = page.locator('#chatInput');
  const list = () => page.evaluate(id => window.ompDesktop.host.scheduleList(id), tabId);
  const section = page.locator('[data-schedule-summary]');
  const count = n => section.locator('[data-schedule-count]').filter({ hasText: String(n) }).waitFor();
  await send(page, '/schedule 30m 稍后复核发布清单');
  await count(1);
  const multiline = '核对第一项\n核对第二项';
  await send(page, `/schedule 40m ${multiline}`);
  await count(2);
  const before = await list();
  assert.deepEqual(before.items.map(item => item.text), ['稍后复核发布清单', multiline]);
  const [first, second] = before.items;
  await switchTheme(page, 'light');
  await shot('05-schedule-overview-light');
  await switchTheme(page, 'dark');

  await input.fill('/schedule cancel');
  const chip = page.locator('[data-slash-chip="schedule"]');
  await chip.waitFor();
  for (const body of ['cancel', 'cancel 0', 'cancel #x', `cancel ${first.id} ${second.id}`,
    `cancel ${first.id} all`, 'cancel all\n不能吞掉的正文', 'cancel\nall']) {
    await input.fill(body);
    await input.press('Enter');
    assert.ok(await chip.isVisible(), '无效取消不得清掉定时命令');
    assert.equal(await input.inputValue(), body);
    assert.deepEqual(await list(), before, '无效取消不得影响待发列表');
    if (body === 'cancel') await shot('05b-schedule-invalid-dark');
  }
  await input.fill(`cancel #${first.id}`);
  await input.press('Enter');
  await count(1);
  assert.deepEqual((await list()).items, [second]);
  await send(page, '/schedule 20m 验证按钮单撤');
  await count(2);
  await send(page, `/schedule cancel ${second.id}`);
  await count(1);
  assert.deepEqual((await list()).items.map(item => item.text), ['验证按钮单撤']);
  await section.locator('[data-schedule-cancel]').click();
  await section.waitFor({ state: 'detached' });
  assert.deepEqual((await list()).items, []);

  await send(page, '/schedule 30m 待撤甲');
  await count(1);
  await send(page, '/schedule 40m 待撤乙');
  await count(2);
  await send(page, '/schedule cancel all');
  await section.waitFor({ state: 'detached' });
  assert.deepEqual((await list()).items, []);
  assert.equal(stub.calls.length, calls, '管理定时任务不应请求模型');
  console.log('[m3-s4] 定时取消：7 组无效输入留稿，编号、#编号、按钮、显式全撤通过，模型请求 0');
}

/** 轮次完成不是休眠证据：对照同一会话的两代内核、触发事件和回环请求。 */
async function checkWake({ page, events }, stub, before) {
  const { tabId } = before;
  const prompt = '执行跨休眠唤醒验证';
  const reply = '定时唤醒验证已完成。';
  const callStart = stub.calls.length;
  const eventStart = events.length;
  stub.queue.push({ parts: [reply] });
  await send(page, `/schedule 2s ${prompt}`);
  const item = page.locator('[data-schedule-item]').filter({ hasText: prompt });
  await item.waitFor();
  const scheduledId = Number(await item.getAttribute('data-schedule-item'));
  await page.evaluate(id => window.ompDesktop.host.sleepTab(id), tabId);
  const [asleep] = await readTabs(page);
  assert.equal(asleep.status, 'asleep');
  assert.equal(asleep.pid, null);
  assert.equal(pidAlive(before.pid), false);
  assert.equal(stub.calls.length, callStart);

  await page.locator('.stream-turn[data-latest] .stream-user').filter({ hasText: prompt }).waitFor({ timeout: 30000 });
  await settled(page, reply);
  await page.locator('[data-schedule-summary]').waitFor({ state: 'detached' });
  const [awake] = await readTabs(page);
  assert.equal(awake.tabId, tabId);
  assert.equal(awake.sessionPath, before.sessionPath);
  assert.equal(awake.status, 'ready');
  assert.equal(awake.runtimeEpoch, before.runtimeEpoch + 1);
  assert.ok(awake.pid && pidAlive(awake.pid));
  const turns = events.slice(eventStart).filter(e => e.kind === 'session_event' && e.tabId === tabId
    && e.runtimeEpoch === awake.runtimeEpoch).map(e => e.event);
  assert.deepEqual(turns.filter(e => e.type === 'schedule_fired').map(e => e.scheduleFired.item.id), [scheduledId]);
  assert.equal(turns.filter(e => e.type === 'agent_end').length, 1);
  assert.equal(stub.calls.length, callStart + 1);
  const request = stub.calls.at(-1).messages.findLast(m => m.role === 'user');
  assert.ok(JSON.stringify(request.content).includes(prompt), '模型未收到定时正文');
  assert.deepEqual((await page.evaluate(id => window.ompDesktop.host.scheduleList(id), tabId)).items, []);
  console.log(`[m3-s4] 2 秒定时：休眠→唤醒，纪元 ${before.runtimeEpoch}→${awake.runtimeEpoch}，触发、请求、结算各 1 次`);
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
  let layout;

  try {
    // 安装 CLS 观察器
    await page.evaluate(() => {
      window.__m3s4Cls = 0;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry.hadRecentInput) continue;
          window.__m3s4Cls += entry.value;
          if (entry.value > (window.__m3s4Peak?.value ?? 0)) {
            // 伪元素和已卸载节点没有可用的 DOM 标识，仍保留偏移前后矩形用于归因。
            const rect = r => [r.x, r.y, r.width, r.height].map(Math.round).join(',');
            const elements = entry.sources.map(({ node, previousRect, currentRect }) =>
              `${node?.classList?.[0] || node?.nodeName || '无节点'} ${rect(previousRect)} → ${rect(currentRect)}`);
            window.__m3s4Peak = { value: entry.value, ms: Math.round(entry.startTime), elements };
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });

    await switchTheme(page, 'dark');
    await page.locator('#welcomeInput').waitFor({ timeout: 20000 });

    // 1. /goal 正文直接进入目标模式，编辑框不再插入目标芯片
    const welcomeInput = page.locator('#welcomeInput');
    await welcomeInput.click();
    const objective = '补齐全部 M3-S4 单元测试';
    await welcomeInput.fill(`/goal ${objective}`);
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
    await modeTrigger.filter({ hasText: /目标中 · 2轮 · \d/ }).waitFor();
    // 验证第二个请求确实带有 OMP 续跑上下文，同时只允许显示用户输入的那一条气泡。
    assert.equal(stub.calls.length, 2);
    const continuation = stub.calls[1].messages.at(-1);
    assert.ok(JSON.stringify(continuation.content).includes('<objective>') &&
      JSON.stringify(continuation.content).includes(objective), '第二轮应携带原生目标续跑提示');
    assert.deepEqual(await page.locator('.stream-user').allTextContents(), [`目标${objective}`],
      '内部续跑提示不得出现在用户气泡中');

    // 点击目标胶囊展开详情浮层，验证目标全文、轮次、词元、内联预算调整与暂停/放弃动作
    await modeTrigger.click();
    const goalPop = page.locator('[data-mode-popover="goal"]');
    await goalPop.waitFor({ timeout: 5000 });
    const popText = await goalPop.innerText();
    assert.ok(popText.includes(objective), '浮层应展示目标全文');
    assert.ok(popText.includes('已执行轮次'), '浮层应展示已执行轮次');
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

    // 暂停后从概览打开目标全貌标签，编辑后取消应保留 50k。
    await page.locator('[data-goal-toggle-pause]').click();
    await page.locator('#modeTrigger[data-mode-kind="goal-paused"]').waitFor({ timeout: 10000 });
    await page.locator('[data-overview-goal-item][data-goal-status="paused"]').waitFor({ timeout: 5000 });
    assert.equal(await firstGoalRow.locator('[data-goal-animated="false"]').count(), 1, '暂停态目标不应播放运行动效');
    await firstGoalRow.click();
    const detail = await goalDetail(page, objective, 'paused', '50.0k');
    await detail.pane.locator('[data-goal-detail-edit-budget]').click();
    const budget = detail.pane.locator('[data-goal-budget-input]');
    assert.equal(await budget.inputValue(), '50000');
    await budget.fill('200000');
    await shot('02b-goal-overview-detail-dark');
    await detail.pane.locator('[data-goal-budget-cancel]').click();
    await budget.waitFor({ state: 'detached' });
    assert.match(await detail.pane.innerText(), /50\.0k/);
    await detail.pane.locator('[data-goal-detail-toggle-pause]').click();
    await modeTrigger.waitFor();
    await page.locator('[data-goal-detail-pane][data-goal-detail-status="active"]').waitFor();
    await detail.close();
    assert.equal(await goalOverview.count(), 0, '概览已卸载，命令仍须一次打开目标');

    await send(page, '/goal budget 100k');
    await send(page, '/goal show');
    const reopened = await goalDetail(page, objective, 'active', '100.0k');
    await switchTheme(page, 'light');
    await shot('02d-goal-show-light');
    await switchTheme(page, 'dark');
    await reopened.close();
    await page.locator('[data-overview-toggle]').click();
    await goalOverview.waitFor();
    await send(page, '/goal show');
    await goalDetail(page, objective, 'active', '100.0k');
    await modeTrigger.click();
    await page.locator('[data-goal-open-drawer]').click();
    assert.equal(await page.locator('#rightDrawer [data-right-tab-kind="goal"]').count(), 1);
    await reopened.pane.locator('[data-goal-detail-ask-drop]').click();
    await reopened.pane.locator('[data-goal-detail-confirm-drop]').click();
    await page.locator('#modeTrigger').waitFor({ state: 'detached' });
    await page.locator('[data-goal-detail-pane][data-goal-detail-status="dropped"]').waitFor();
    await reopened.close();

    // 创建第 2 个目标，重新打开已随抽屉收起的概览，核对本会话全部目标。
    await page.locator('[data-overview-toggle]').click();
    await goalOverview.waitFor();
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
    assert.equal(stub.queue.length, 0);
    assert.equal(stub.calls.length, 4, '两个目标应各产生首轮和一次续跑请求');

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
    await page.locator('#planTrigger').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#modeTrigger').count(), 0);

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
    await assert.rejects(readFile(join(workspace, 'pause-probe.txt')), { code: 'ENOENT' });

    // 点击停止旁的琥珀色 ▶ 按钮恢复运行，NoticeBar 立即消失
    await page.locator('#pauseToggleBtn[data-paused="true"]').click();
    await page.locator('[data-pause-noticebar]').waitFor({ state: 'hidden', timeout: 8000 });
    await approvalCard.locator('.qa-commit').click();
    await settled(page, '暂停恢复后已完成写入。', 25000);

    assert.equal((await readFile(join(workspace, 'pause-probe.txt'), 'utf8')).trim(), 'ok');
    assert.ok(stub.calls.at(-1).messages.some(m => m.role === 'tool'), '恢复后模型应收到写入结果');

    const [tab] = await readTabs(page);
    assert.ok(tab?.pid && tab.status === 'ready' && tab.sessionPath);
    await checkCancellation(win, stub, tab.tabId);
    const beforeWake = await page.evaluate(() => window.__m3s4Cls);
    await checkWake(win, stub, tab);
    const afterWake = await page.evaluate(() => window.__m3s4Cls);
    await checkScheduledDelivery(win, stub, agent, switchTheme);
    const afterDelivery = await page.evaluate(() => window.__m3s4Cls);
    console.log(`[F2] CLS：定时唤醒前 ${beforeWake.toFixed(4)}，唤醒增量 ${(afterWake - beforeWake).toFixed(4)}，` +
      `跟进、失败与退回增量 ${(afterDelivery - afterWake).toFixed(4)}`);

    layout = await page.evaluate(() => ({ cls: window.__m3s4Cls, peak: window.__m3s4Peak }));
    await win.close();
  } catch (error) {
    await win.failure(error);
  } finally {
    stub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
  // 即使布局门禁失败，也必须先核实各纪元的内核均已释放。
  console.log(`[m3-s4] 实测 CLS = ${layout.cls.toFixed(4)}，最大单次偏移`, layout.peak);
  assert.ok(layout.cls <= 0.05, `CLS 超出红线：${layout.cls}`);
  console.log('[m3-s4] 离屏全链路验收全部通过！');
}

await run();
