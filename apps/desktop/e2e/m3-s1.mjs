/** M3-S1 离屏 Electron 全链路验收：并发审批、嵌套子工具透视、工具行双向联动、活会话无损分支与侧栏菜单分支。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s1');

async function choosePermission(page, value) {
  await page.locator('#permissionTrigger').click();
  await page.locator(`.cp-menu-permissions [data-choice="${value}"]`).click();
  await page.locator('#permissionTrigger .cp-label')
    .filter({ hasText: value === 'yolo' ? /^免审批$/ : /^请求批准$/ })
    .waitFor();
}

async function switchTheme(page, theme) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current === theme) return;
  await page.locator('#themeToggleBtn').click();
  await page.waitForFunction(expected => document.documentElement.dataset.theme === expected, theme);
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-m3-s1-e2e-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(agent, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);
  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'notes.txt'), '第一行验收内容\n第二行验收内容\n', 'utf8');

  const stub = await offlineProvider(agent);
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { app, page, shot } = win;

  try {
    await switchTheme(page, 'dark');
    // 等待冷模型目录加载就绪（避免首帧尚未完成异步拉取时立即点击发送）
    await page.getByText('离线模型', { exact: false }).first().waitFor({ timeout: 20000 });
    // 默认先切为请求批准模式，便于精确观察并发嵌套审批
    await choosePermission(page, 'always-ask-cached');

    const evalCode = [
      'await tool.read({ path: "notes.txt" });',
      'await Promise.all([',
      '  tool.write({ path: "branch-a.txt", content: "alpha-ok" }),',
      '  tool.bash({ command: "echo concurrent-ok" }),',
      ']);',
      'print("eval-all-done");',
    ].join('\n');

    stub.queue.push(
      { tool: 'eval', args: { language: 'js', title: '并行检查与写入', code: evalCode }, intent: '并行检查与写入' },
      { parts: ['第一轮全部完成'] },
    );

    await send(page, '执行并行工具检查', 'button');

    // 1. 单请求基线：外层 eval 审批到达，不得出现多请求切换条
    const approvalCard = page.locator('.qa-card[data-prompt=approval]');
    await approvalCard.waitFor({ timeout: 25000 });
    assert.equal(await page.locator('[data-request-switcher]').count(), 0, '单请求时不应出现并发切换条');
    await shot('01-single-approval-dark');
    await approvalCard.locator('.qa-commit').click();

    // 1b. always-ask-cached 模式下，Eval 内先执行的 tool.read 也会触发一次嵌套单审批，放行后进入 Promise.all 并发双审批
    await page.locator('[data-request-source]').filter({ hasText: /read/i }).waitFor({ timeout: 20000 });
    assert.equal(await page.locator('[data-request-switcher]').count(), 0, '单个嵌套审批时同样不应出现切换条');
    await approvalCard.locator('.qa-commit').click();

    // 2. Eval 内并发触发 tool.write 与 tool.bash 审批：Dock 出现 2 个并发页签，父工具下挂载统一 ToolRow 嵌套行
    const switcher = page.locator('[data-request-switcher]');
    await switcher.waitFor({ timeout: 25000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-req-tab]').length === 2, undefined, { timeout: 25000 });
    assert.equal(await page.locator('.dk-switcher-count').textContent(), '1 / 2');

    // 验证嵌套容器存在、复用统一 ToolRow 且含「审批中」「待审批」联动徽标
    const nestedWrap = page.locator('[data-nested-parent]');
    await nestedWrap.waitFor();
    assert.ok(await nestedWrap.locator('.tool-row.stream-fold').count() >= 2, '嵌套子工具应直接复用既有 ToolRow 渲染');
    const activeBadge = nestedWrap.locator('.tool-approval-pill[data-active]');
    const pendingBadge = nestedWrap.locator('.tool-approval-pill:not([data-active])');
    await activeBadge.waitFor();
    await pendingBadge.waitFor();
    assert.equal(await activeBadge.textContent(), '审批中');
    assert.equal(await pendingBadge.textContent(), '待审批');

    // 深色宽窗实景截图
    await shot('02-concurrent-nested-dark-wide');

    // 3. 验证独立草稿保留 + 脏态圆点 + 点击「待审批」切卡 + Alt+← 快捷键切回 + 「定位调用」高亮
    const altInput = approvalCard.locator('.qa-write textarea');
    await altInput.click();
    await altInput.fill('稍后核对');
    await pendingBadge.click();
    assert.equal(await page.locator('.dk-switcher-count').textContent(), '2 / 2');
    assert.equal(await page.locator('[data-req-tab][data-dirty]').count(), 1, '已修改的第 1 项页签应显示脏态圆点');

    // 切到浅色主题并截宽窗图，再截窄窗深色图
    await switchTheme(page, 'light');
    await shot('03-concurrent-nested-light-wide');
    await switchTheme(page, 'dark');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(640, 820));
    await page.waitForTimeout(150);
    await shot('04-concurrent-nested-dark-narrow');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820));
    await page.waitForTimeout(150);

    // Alt+← 切回第 1 项并验证草稿完整保留
    await page.keyboard.press('Alt+ArrowLeft');
    assert.equal(await page.locator('.dk-switcher-count').textContent(), '1 / 2');
    assert.equal(await approvalCard.locator('.qa-write textarea').inputValue(), '稍后核对');

    // 点击「定位调用」验证工具行触发高亮属性
    const locateBtn = page.locator('[data-locate-call]');
    await locateBtn.waitFor();
    await locateBtn.click();
    await page.locator('.tool-row[data-located="true"]').waitFor({ timeout: 5000 });

    // 4. 乱序先批准第 2 项（不遵循 FIFO）
    await page.keyboard.press('Alt+ArrowRight');
    assert.equal(await page.locator('.dk-switcher-count').textContent(), '2 / 2');
    await approvalCard.locator('[data-pick="0"]').click();
    await approvalCard.locator('.qa-commit').click();

    // 第 2 项结束后只剩第 1 项：切换条消失，且第 1 项草稿完好保留
    await switcher.waitFor({ state: 'hidden', timeout: 15000 });
    assert.equal(await approvalCard.locator('.qa-write textarea').inputValue(), '稍后核对');

    // 改选第 1 项「仅允许这一次」并提交完成整轮
    await approvalCard.locator('[data-pick="0"]').click();
    await approvalCard.locator('.qa-commit').click();
    await settled(page, '第一轮全部完成', 30000);

    // 校验真实磁盘落盘与父工具组汇总计数（只计主 Eval，不计入 3 个嵌套子工具）
    assert.equal(await readFile(join(workspace, 'branch-a.txt'), 'utf8'), 'alpha-ok');
    await page.locator('.stream-duration').first().click();
    const groupTitle = await page.locator('.mixed-group .mixed-title span').first().textContent();
    assert.equal(groupTitle?.trim(), '执行了 1 次代码', `父工具组不应计入嵌套子工具，实际为：${groupTitle}`);
    const nestedToggle = page.locator('.nested-toggle').first();
    await nestedToggle.waitFor();
    if ((await nestedToggle.getAttribute('aria-expanded')) === 'true') {
      assert.equal(await page.locator('[data-nested-parent] .tool-row.stream-fold').count(), 3, '展开态应看到全部 3 条嵌套子工具');
      await nestedToggle.click();
      assert.equal(await page.locator('[data-nested-parent] .tool-row.stream-fold').count(), 0, '手动收起后应隐藏嵌套子工具');
    }
    await nestedToggle.click();
    assert.equal(await page.locator('[data-nested-parent] .tool-row.stream-fold').count(), 3, '展开后应看到全部 3 条嵌套子工具');
    await shot('05-settled-nested-expanded-dark');

    // 5. 活会话无损分支 + 左侧栏会话菜单「创建分支」
    const turn2Gate = Promise.withResolvers();
    stub.queue.push({ waitFor: turn2Gate.promise, parts: ['第二轮顺利结束'] });
    await send(page, '开始第二轮长任务', 'button');
    await page.locator('#sendChatBtn[data-action="stop"]').waitFor({ timeout: 15000 });

    const beforeRows = await page.locator('[data-session-row]').count();
    const firstRow = page.locator('[data-session-row]').first();
    await firstRow.hover();
    await firstRow.locator('[data-session-more]').click();
    const forkMenuItem = page.locator('[data-session-menu] [data-act="fork"]');
    await forkMenuItem.waitFor();
    assert.equal((await forkMenuItem.textContent())?.trim(), '创建分支');
    await shot('06-sidebar-fork-menu-dark');

    // 点击侧栏菜单「创建分支」：运行中会话不中断，左侧新增独立分支，弹出非阻塞成功提示
    await forkMenuItem.click();
    await page.waitForFunction(expected => document.querySelectorAll('[data-session-row]').length === expected,
      beforeRows + 1, { timeout: 15000 });
    assert.ok(await page.locator('#sendChatBtn[data-action="stop"]').isVisible(), '活会话分支不得中断正在运行的原会话');
    await page.getByText('已创建分支', { exact: false }).first().waitFor({ timeout: 5000 });
    await shot('07-live-branched-running-dark');

    // 在第二轮运行期间，第一轮底部的「从此处分支」按钮也应保持可用且不中断原会话
    await page.locator('.stream-turn').first().locator('[data-action="fork"]').click();
    await page.waitForFunction(expected => document.querySelectorAll('[data-session-row]').length === expected,
      beforeRows + 2, { timeout: 15000 });
    assert.ok(await page.locator('#sendChatBtn[data-action="stop"]').isVisible(), '历史轮次分支不得中断正在运行的原会话');

    // 放行第二轮并确认原会话顺利结算
    turn2Gate.resolve();
    await settled(page, '第二轮顺利结束', 30000);

    // 6. 冷开刚创建的活分支：应完整保留第 1 轮正文与嵌套子工具，不含第 2 轮，且冷态从侧栏再次创建分支不拉起新 Worker
    const tabsBeforeCold = (await page.evaluate(() => window.ompDesktop.host.listTabs())).length;
    const branchRow = page.locator('[data-session-row]').filter({ hasText: '分支 ·' }).first();
    await branchRow.click();
    await page.locator('.stream-turn').first().getByText('第一轮全部完成', { exact: false }).waitFor({ timeout: 10000 });
    assert.equal(await page.locator('.stream-turn').count(), 1, '分支会话只应包含分叉点及之前的轮次');
    await page.locator('.stream-duration').first().click();
    await page.locator('.nested-toggle').first().waitFor({ timeout: 5000 });

    // 从冷态分支的侧栏菜单再次点击「创建分支」（0 Worker）
    await branchRow.hover();
    await branchRow.locator('[data-session-more]').click();
    await page.locator('[data-session-menu] [data-act="fork"]').click();
    await page.waitForFunction(expected => document.querySelectorAll('[data-session-row]').length === expected,
      beforeRows + 3, { timeout: 10000 });
    const tabsAfterCold = (await page.evaluate(() => window.ompDesktop.host.listTabs())).length;
    assert.equal(tabsAfterCold, tabsBeforeCold, '冷态侧栏创建分支不得额外拉起 Worker 进程');

    console.log('M3-S1 离屏 Electron 全链路验收全部通过！');
    await win.close();
  } catch (err) {
    await win.failure(err);
  } finally {
    stub.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

await run();
