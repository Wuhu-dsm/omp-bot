/** 正式离屏桌面与单文件 Worker 验收本轮底部 Diff 卡：无工具正文即现、后台并发、唤醒更新、审阅定位与冷读。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const baseTemp = process.env.TEMP || tmpdir();
const root = await mkdtemp(join(baseTemp, 'omp-turn-diff-'));
const workspace = join(root, 'omp-bot');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/turn-diff-card');
const files = {
  pipe: 'packages/host-core/src/pipe-client.ts',
  tools: 'docs/specs/m2-s1-review/tools.md',
  pkg: 'package.json',
  lease: 'packages/worker/src/adapter/service-leases.ts',
  script: 'scripts/verify-diff-card.ts',
};
let provider;

async function until(fn, message, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await delay(40);
  }
  throw new Error(message);
}

async function run(action, options = { initialSize: { width: 1360, height: 860 }, switches: ['--force-device-scale-factor=1'] }) {
  const win = await openWindow(root, workspace, output, false, options);
  try {
    const hidden = await win.app.evaluate(({ BrowserWindow }) => {
      const [w] = BrowserWindow.getAllWindows();
      return !w.isVisible() && !w.isFocused();
    });
    assert.ok(hidden, '离屏窗口不得可见或抢占焦点');
    await action(win);
    await win.close();
  } catch (error) {
    await win.failure(error);
  }
}

try {
  await mkdir(output, { recursive: true });
  await mkdir(join(workspace, 'packages/host-core/src'), { recursive: true });
  await mkdir(join(workspace, 'docs/specs/m2-s1-review'), { recursive: true });
  await mkdir(join(workspace, 'packages/worker/src/adapter'), { recursive: true });
  await mkdir(join(workspace, 'scripts'), { recursive: true });
  await mkdir(agent, { recursive: true });

  await writeFile(join(workspace, files.pipe), 'export const proto = 1;\nexport const retry = false;\n');
  await writeFile(join(workspace, files.tools), '# 工具卡片\n\n旧版说明。\n');
  await writeFile(join(workspace, files.pkg), '{\n  "name": "omp-bot",\n  "version": "0.1.0"\n}\n');
  await writeFile(join(workspace, files.lease), 'export const leases = [];\n');
  await writeFile(join(workspace, files.script), 'export const ready = false;\n');
  await writeFile(join(workspace, 'bg-gate.mjs'), `import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
console.log('BG_TASK_RUNNING');
for (let i = 0; i < 600 && !existsSync('release.gate'); i++) {
  if (i % 4 === 0) console.log('BG_TICK_' + i);
  await sleep(50);
}
console.log('BG_TASK_DONE');
`);

  provider = await offlineProvider(agent);
  // 禁用原生组件模型调用，避免消耗离线队列步骤。
  await writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\ntitle:\n  icons: boring\nasync:\n  widgets: false\n');

  await run(async ({ page, shot, app, events }) => {
    const holdMiddle = Promise.withResolvers();
    const holdWake = Promise.withResolvers();

    provider.queue.push(
      // 步骤 1：带过渡文字的工具调用（stopReason=toolUse），不能提前展示 Diff 卡。
      { parts: ['先更新三处核心文件。'], tool: 'write', args: {
        path: files.pipe, content: 'export const proto = 1;\nexport const retry = true;\nexport const backoff = 200;\nexport const maxRetry = 3;\n',
      } },
      // 步骤 2：等待检查中途状态，再写第二、第三个文件。
      { waitFor: holdMiddle.promise, tool: 'write', args: {
        path: files.tools, content: '# 工具卡片\n\n已补充本轮底部改动卡说明。\n',
      } },
      { tool: 'write', args: {
        path: files.pkg, content: '{\n  "name": "omp-bot",\n  "version": "0.2.0"\n}\n',
      } },
      // 步骤 4：启动长耗时命令，等待插话把它转成后台运行中作业。
      { tool: 'bash', args: { command: 'node bg-gate.mjs', timeout: 160 }, intent: '运行后台验证任务' },
      // 步骤 5：后台作业仍在运行时，输出最终正文（无工具调用），应立即出现 Diff 卡。
      { parts: ['前 3 个核心文件已修改完毕，后台验证任务仍在继续运行。'] },
      // 步骤 6：后台任务完成后唤醒模型，先暂挂响应验证卡片收起，再改第 4 个文件。
      { waitFor: holdWake.promise, tool: 'write', args: {
        path: files.lease, content: 'export const leases = ["primary"];\nexport const releaseOnClose = true;\n',
      } },
      // 步骤 7：唤醒后续写完成，输出最终正文并结算。
      { parts: ['后台验证已通过，同时补齐了服务租约文件，全部 4 个文件已更新。'] },
    );

    await send(page, '第一轮：修改核心文件并运行后台检查');
    // 等第一个 write 完成并进入步骤 2 的 waitFor。
    await until(() => provider.calls.length >= 2, '未进入第二次模型请求');
    const firstTurn = page.locator('.stream-turn').first();
    assert.equal(await firstTurn.locator('[data-turn-diff]').count(), 0, '带工具调用的中间过渡文字后不得提前显示 Diff 卡');
    holdMiddle.resolve();

    // 等后台脚本真实启动后发送插话，使 SDK 将 Bash 转入后台并保持本轮运行中。
    await until(() => events.some(e => e.kind === 'session_event' && e.event.type === 'tool_update'
      && e.event.payload?.text?.includes('BG_TASK_RUNNING')), '后台检查脚本未启动');
    // 同时模拟外部/并发进程写入无关文件，验证基于 ChangeJournal 的本轮卡片不串台。
    await writeFile(join(workspace, 'external-untouched.ts'), 'export const foreign = true;\n');
    await page.locator('#chatInput').fill('先总结已完成的文件改动，后台检查继续跑。');
    await page.locator('#sendChatBtn[data-action=steer]').click();

    // 等步骤 5 无工具调用的正文到达：此时后台任务仍在运行（turn 未结算），但 Diff 卡应立即展示。
    const diffCard = firstTurn.locator('[data-turn-diff]');
    await diffCard.waitFor({ timeout: 15000 });
    assert.equal(await firstTurn.getAttribute('data-stage'), 'answer', '后台任务未结束时本轮仍应处于未结算态');
    assert.match(await diffCard.innerText(), /3 个文件已改动/);
    assert.equal(await diffCard.locator('[data-turn-diff-counts]').getAttribute('data-added'), '5');
    assert.equal(await diffCard.locator('[data-turn-diff-counts]').getAttribute('data-removed'), '3');
    await page.locator('[data-job-summary]').waitFor();
    await page.mouse.move(2, 2);
    await shot('bg-running-collapsed');

    // 在后台任务仍运行时原地展开列表。
    await diffCard.locator('[data-turn-diff-toggle]').click();
    await diffCard.locator('[data-turn-diff-file]').first().waitFor();
    assert.equal(await diffCard.locator('[data-turn-diff-file]').count(), 3);
    await page.mouse.move(2, 2);
    await shot('bg-running-expanded');

    // 放行后台任务使其结束并唤醒模型：唤醒后模型开始新消息时旧 Diff 卡应暂时收起。
    const callsBeforeWake = provider.calls.length;
    await writeFile(join(workspace, 'release.gate'), 'go\n');
    await until(() => provider.calls.length > callsBeforeWake, '后台任务结束后未唤醒模型');
    await until(async () => (await firstTurn.locator('[data-turn-diff]').count()) === 0, '后台任务唤醒模型后旧 Diff 卡未先收起');
    holdWake.resolve();

    await settled(page, '全部 4 个文件已更新。');
    await diffCard.waitFor();
    assert.match(await diffCard.innerText(), /4 个文件已改动/);
    // 之前已手动展开，跨暂隐与结算后记忆仍保留展开态。
    assert.equal(await diffCard.locator('[data-turn-diff-toggle]').getAttribute('aria-expanded'), 'true');
    assert.equal(await diffCard.locator('[data-turn-diff-file]').count(), 4);

    // 核对卡片位于最终正文之后、底部操作栏之前，且卡片标题靠左对齐。
    const layout = await firstTurn.evaluate(node => {
      const flow = node.querySelector('.mixed-flow');
      const card = node.querySelector('[data-turn-diff]');
      const summary = card?.querySelector('.turn-diff-summary');
      const footer = node.querySelector('.stream-footer');
      const leftOffset = card && summary ? summary.getBoundingClientRect().left - card.getBoundingClientRect().left : 999;
      return {
        ordered: Boolean(flow && card && footer
          && (flow.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
          && (card.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING)),
        leftOffset,
      };
    });
    assert.ok(layout.ordered, 'Diff 卡必须位于最终正文之后、轮次底部操作栏之前');
    assert.ok(layout.leftOffset >= 10 && layout.leftOffset <= 24, `标题应靠左对齐，实际左偏移 ${layout.leftOffset}px`);
    await page.mouse.move(2, 2);
    await shot('dark-expanded');

    // 收起态截图。
    await diffCard.locator('[data-turn-diff-toggle]').click();
    assert.equal(await diffCard.locator('[data-turn-diff-toggle]').getAttribute('aria-expanded'), 'false');
    assert.equal(await diffCard.locator('[data-turn-diff-file]').count(), 0);
    await page.mouse.move(2, 2);
    await shot('dark-collapsed');

    // 再展开并点击单行文件（package.json），验证打开右侧改动审阅抽屉并定位到该文件，关闭后焦点归还原按钮。
    await diffCard.locator('[data-turn-diff-toggle]').click();
    const pkgRow = diffCard.locator('[data-turn-diff-file]').filter({ hasText: 'package.json' });
    await pkgRow.click();
    const drawer = page.locator('[data-review-drawer]');
    await drawer.waitFor();
    const selected = await drawer.locator('[data-review-file][aria-current=true]').getAttribute('data-review-file');
    assert.ok(selected?.replaceAll('\\', '/').endsWith('/package.json'), `应精准定位 package.json，实际为 ${selected}`);
    await page.mouse.move(2, 2);
    await shot('dark-review-drawer');
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    assert.ok(await pkgRow.evaluate(el => el === document.activeElement), '关闭审阅抽屉后应回焦至原文件行按钮');

    // 点击卡片右侧「审阅」按钮，验证打开抽屉并关闭后回焦至「审阅」按钮。
    const firstListed = await diffCard.locator('[data-turn-diff-file]').first().getAttribute('data-turn-diff-file');
    const reviewBtn = diffCard.locator('[data-turn-diff-review]');
    await reviewBtn.click();
    await drawer.waitFor();
    const firstSelected = await drawer.locator('[data-review-file][aria-current=true]').getAttribute('data-review-file');
    assert.equal(firstSelected, firstListed, `审阅按钮应定位本轮首个文件 ${firstListed}，实际为 ${firstSelected}`);
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    assert.ok(await reviewBtn.evaluate(el => el === document.activeElement), '关闭审阅抽屉后应回焦至审阅按钮');

    // 第二轮仅改 1 个新文件，验证单轮隔离 + 右上角概览保留全会话 5 个文件。
    provider.queue.push(
      { tool: 'write', args: { path: files.script, content: 'export const ready = true;\nexport const checked = 5;\n' } },
      { parts: ['第二轮验证脚本已更新。'] },
    );
    await send(page, '第二轮：只更新验证脚本');
    await settled(page, '第二轮验证脚本已更新。');
    const secondTurn = page.locator('.stream-turn').nth(1);
    const secondCard = secondTurn.locator('[data-turn-diff]');
    await secondCard.waitFor();
    assert.match(await secondCard.innerText(), /1 个文件已改动/);
    assert.match(await firstTurn.locator('[data-turn-diff]').innerText(), /4 个文件已改动/);
    const overviewSummary = page.locator('[data-review-summary]');
    await overviewSummary.waitFor();
    assert.match(await overviewSummary.innerText(), /5 个文件/, '右上角会话概览应保留全会话 5 个文件汇总');

    // 切换浅色主题，截折叠与展开双态。
    await page.locator('#themeToggleBtn').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await secondCard.locator('[data-turn-diff-toggle]').click();
    await secondCard.locator('[data-turn-diff-file]').waitFor();
    await page.mouse.move(2, 2);
    await shot('light-expanded');
    await secondCard.locator('[data-turn-diff-toggle]').click();
    await page.mouse.move(2, 2);
    await shot('light-collapsed');

    // 窄窗验收：不截断文件名、增删与审阅按钮。
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(540, 760));
    await secondCard.locator('[data-turn-diff-toggle]').click();
    await secondCard.locator('[data-turn-diff-file]').waitFor();
    const clipped = await secondCard.evaluate(el => el.scrollWidth > el.clientWidth + 1);
    assert.ok(!clipped, '窄窗下 Diff 卡出现水平溢出');
    await page.mouse.move(2, 2);
    await shot('light-narrow');
  });

  // 重启冷重开验收：不启动 Worker，历史两轮各自正确恢复 Diff 卡并能打开只读审阅。
  await run(async ({ page, shot }) => {
    await page.locator('[data-session-row]').first().click();
    const cards = page.locator('[data-turn-diff]');
    await cards.nth(1).waitFor();
    assert.equal(await cards.count(), 2);
    assert.match(await cards.nth(0).innerText(), /4 个文件已改动/);
    assert.match(await cards.nth(1).innerText(), /1 个文件已改动/);
    assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), [], '冷重开不应启动 Worker');
    await cards.nth(0).locator('[data-turn-diff-toggle]').click();
    await cards.nth(0).locator('[data-turn-diff-file]').first().click();
    await page.locator('[data-review-drawer] [data-review-diff=verified]').waitFor();
    await page.mouse.move(2, 2);
    await shot('cold-replay');
  });

  await rm(join(output, 'failure.png'), { force: true });
  console.log(`通过：本轮底部 Diff 卡全部离屏验收与实景截图已保存至 ${output}`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
}
