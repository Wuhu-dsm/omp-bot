/** 离屏 Electron 实景验收：统一右侧多标签抽屉、顶栏右侧开关、概览自动收起与分支/工作树条、VS Code 文件树与预览、Codex 目标胶囊。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/right-drawer');

async function prepareFixture(root) {
  const mainRepo = join(root, 'omp-main');
  const worktreeDir = join(root, 'wt-feature');
  const sessionsDir = join(root, 'agent', 'sessions', 'right-drawer');
  await Promise.all([
    mkdir(mainRepo, { recursive: true }),
    mkdir(sessionsDir, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);

  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: mainRepo, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'test@omp-bot.local'], { cwd: mainRepo, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'omp-bot'], { cwd: mainRepo, windowsHide: true });

  await mkdir(join(mainRepo, 'src', 'nested'), { recursive: true });
  await mkdir(join(mainRepo, 'data'), { recursive: true });
  await writeFile(join(mainRepo, 'README.md'), [
    '# 右侧抽屉验收项目',
    '',
    '这是用于验证 **VS Code 风格格式化预览** 的说明文档。',
    '',
    '| 指标 | 目标值 |',
    '| --- | --- |',
    '| 渲染延迟 | < 16ms |',
    '| 文件行数 | <= 400 |',
    '',
    '```ts',
    'export const ready = true;',
    '```',
  ].join('\n'), 'utf8');
  await writeFile(join(mainRepo, 'src', 'app.ts'), [
    '/** 入口模块示例。 */',
    'export interface DrawerConfig {',
    '  width: number;',
    '  autoCollapseOverview: boolean;',
    '}',
    '',
    'export function createConfig(): DrawerConfig {',
    '  return { width: 480, autoCollapseOverview: true };',
    '}',
  ].join('\n'), 'utf8');
  await writeFile(join(mainRepo, 'src', 'nested', 'helper.ts'), 'export const helper = (n: number) => n * 2;\n', 'utf8');
  await writeFile(join(mainRepo, 'data', 'metrics.csv'), '模块,状态,耗时\n抽屉,通过,12ms\n文件树,通过,8ms\n', 'utf8');

  execFileSync('git', ['add', '.'], { cwd: mainRepo, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init', '--quiet'], { cwd: mainRepo, windowsHide: true });

  // 创建独立链接工作树，验证概览顶部工作树与分支信息行。
  execFileSync('git', ['worktree', 'add', '-b', 'wt-feature', worktreeDir, 'dev'], { cwd: mainRepo, windowsHide: true });
  // 在工作树制造一处实时未提交改动供「改动审阅」读取。
  await writeFile(join(worktreeDir, 'src', 'app.ts'), [
    '/** 入口模块示例（工作树已修改）。 */',
    'export interface DrawerConfig {',
    '  width: number;',
    '  autoCollapseOverview: boolean;',
    '  resizable: boolean;',
    '}',
    '',
    'export function createConfig(): DrawerConfig {',
    '  return { width: 520, autoCollapseOverview: true, resizable: true };',
    '}',
  ].join('\n'), 'utf8');

  const sessionTitle = '右侧抽屉统一标签验收会话';
  const sessionLines = [
    { type: 'session', version: 3, id: 'rd-e2e-session', cwd: worktreeDir, title: sessionTitle },
    {
      type: 'custom',
      id: 'mc-goal-1',
      customType: 'goal-completed',
      data: {
        id: 'goal-e2e-1',
        objective: '完成统一右侧多标签抽屉、可展开文件树、VS Code 预览与 Codex 目标胶囊优化',
        tokensUsed: 12800,
        tokenBudget: 50000,
        timeUsedSeconds: 95,
        updatedAt: Date.now() - 60000,
      },
    },
    { type: 'message', id: 'm-user-1', message: { role: 'user', content: '请检查工作区核心代码并汇总进展。' } },
    {
      type: 'message',
      id: 'm-assistant-1',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: '已核对入口文件 `src/app.ts` 与说明文档 `README.md`，可以直接点击查看详情。' }],
      },
    },
  ];
  await writeFile(join(sessionsDir, 'rd-e2e-session.jsonl'), `${sessionLines.map(l => JSON.stringify(l)).join('\n')}\n`, 'utf8');

  return { mainRepo, worktreeDir, sessionTitle };
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-right-drawer-e2e-'));
  const agent = join(root, 'agent');
  const { worktreeDir, sessionTitle } = await prepareFixture(root);
  const stub = await offlineProvider(agent);
  const win = await openWindow(root, worktreeDir, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;

  try {
    // 欢迎页右侧抽屉按钮应处于禁用态
    await page.locator('#rightDrawerToggleBtn').waitFor({ timeout: 10000 });
    assert.equal(await page.locator('#rightDrawerToggleBtn').isDisabled(), true, '欢迎页无活跃会话时右侧抽屉按钮应禁用');

    // 打开预置的工作树会话
    await page.locator('#sidebar').getByText(sessionTitle, { exact: true }).click();
    await page.locator('#chatInput').waitFor({ timeout: 15000 });

    // 需求 6：验证概览顶部显示当前分支与工作树信息行（等待主进程真实 Git 分支探测就绪）
    const contextRow = page.locator('[data-overview-workspace-context]');
    await contextRow.waitFor({ timeout: 10000 });
    await page.waitForFunction(
      () => document.querySelector('[data-overview-workspace-context]')?.getAttribute('data-workspace-branch') === 'wt-feature',
      undefined,
      { timeout: 10000 },
    );
    const contextText = await contextRow.innerText();
    assert.ok(contextText.includes('wt-feature'), `概览顶部应显示当前分支 wt-feature，实际：${contextText}`);
    assert.ok(contextText.includes('工作树'), `概览顶部应标识独立工作树，实际：${contextText}`);
    assert.equal(await contextRow.getAttribute('data-workspace-kind'), 'worktree');
    await shot('01-overview-branch-worktree-dark');

    // 需求 5：触发目标模式起草态（输入 /goal 后回车），校验 Codex 风格紧凑胶囊与正常大小的关闭按钮
    const chatInput = page.locator('#chatInput');
    await chatInput.click();
    await chatInput.fill('/goal');
    await chatInput.press('Enter');
    const goalTrigger = page.locator('#modeTrigger[data-mode-kind="goal"]');
    await goalTrigger.waitFor({ timeout: 5000 });
    const goalExit = page.locator('[data-goal-exit]');
    await goalExit.waitFor({ timeout: 5000 });
    const exitBox = await goalExit.boundingBox();
    assert.ok(exitBox && exitBox.width <= 26 && exitBox.height <= 26, `目标模式关闭按钮应为紧凑尺寸，实际：${JSON.stringify(exitBox)}`);
    await shot('02-goal-codex-capsule-dark');
    await goalExit.click();
    await page.waitForFunction(() => document.querySelectorAll('[data-goal-exit]').length === 0, undefined, { timeout: 5000 });

    // 需求 1 & 3：点击顶栏右上角「右侧抽屉」按钮打开抽屉，校验默认「文件」Tab 且概览自动收起
    const rightBtn = page.locator('#rightDrawerToggleBtn');
    assert.equal(await rightBtn.isDisabled(), false, '进入会话后右侧抽屉按钮应可用');
    await rightBtn.click();
    const drawer = page.locator('#rightDrawer[data-right-drawer]');
    await drawer.waitFor({ timeout: 5000 });
    assert.equal(await rightBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-overview-toggle]').getAttribute('aria-pressed'), 'false', '右侧抽屉打开后概览开关应同步为未按下');
    assert.equal(await page.locator('[data-session-overview]').count(), 0, '右侧抽屉打开后概览面板应自动收起');
    assert.equal(await page.locator('[data-right-tab="files"]').count(), 1, '空态打开抽屉应默认开启文件标签');

    // 再点顶栏按钮关闭抽屉，再次点击恢复且保留标签
    await rightBtn.click();
    await drawer.waitFor({ state: 'hidden', timeout: 5000 });
    assert.equal(await rightBtn.getAttribute('aria-pressed'), 'false');
    await rightBtn.click();
    await drawer.waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-right-tab="files"]').count(), 1);

    // 需求 2：验证从概览打开「审阅」「插件」「目标」及从对话流点击文件链接，全部作为 Tab 加入同一个右侧抽屉，且每次均自动收起概览
    const openOverview = async () => {
      await page.locator('[data-overview-toggle]').click();
      await page.locator('[data-session-overview][data-floating="true"]').waitFor({ timeout: 5000 });
    };

    await openOverview();
    await page.locator('[data-review-summary]').click();
    await page.locator('[data-right-tab="review"][aria-selected="true"]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-session-overview]').count(), 0, '点开审阅后概览应自动收起');

    await openOverview();
    await page.locator('[data-overview-plugins]').click();
    await page.locator('[data-right-tab="plugins"][aria-selected="true"]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('#overlay[open]').count(), 0, '点击插件应在右侧抽屉加 Tab，不得弹出设置模态框');
    assert.equal(await page.locator('[data-session-overview]').count(), 0, '点开插件后概览应自动收起');

    await openOverview();
    await page.locator('[data-overview-goal-item]').first().click();
    await page.locator('[data-right-tab-kind="goal"][aria-selected="true"]').waitFor({ timeout: 5000 });
    await page.locator('[data-goal-detail-pane]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-goal-detail-dialog]').count(), 0, '点击目标项应在右侧抽屉加 Tab，不得弹居中弹窗');
    assert.equal(await page.locator('[data-session-overview]').count(), 0);

    // 对话流中点击文件链接 `app.ts` -> 汇入同一个右侧抽屉作为 preview Tab
    await page.locator('.md-file, button').filter({ hasText: 'app.ts' }).first().click();
    await page.locator('[data-right-tab-kind="preview"][aria-selected="true"]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('#rightDrawer').count(), 1);
    assert.equal(await page.locator('[data-right-tab]').count(), 5, '右侧抽屉应共存 5 个标签（文件/审阅/插件/目标/预览）');
    await shot('03-unified-tabs-dark');

    // 需求 3：拖拽右侧抽屉左缘分隔条调整宽度
    const beforeBox = await drawer.boundingBox();
    const handleBox = await page.locator('[data-right-drawer-resize]').boundingBox();
    assert.ok(beforeBox && handleBox, '应存在可拖拽的抽屉分隔条');
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x - 140, handleBox.y + handleBox.height / 2, { steps: 6 });
    await page.mouse.up();
    const afterBox = await drawer.boundingBox();
    assert.ok(afterBox.width - beforeBox.width >= 100, `拖拽调宽应显著增加抽屉宽度，拖前 ${beforeBox.width}，拖后 ${afterBox.width}`);
    await shot('04-resized-drawer-dark');

    // 需求 4：切回「文件」Tab，验证目录树就地多级展开 + VS Code 风格代码/Markdown/CSV 预览
    await page.locator('[data-right-tab="files"]').click();
    const srcDir = page.locator('[data-file-path="src"]');
    await srcDir.waitFor({ timeout: 5000 });
    await srcDir.click();
    assert.equal(await srcDir.getAttribute('data-dir-expanded'), 'true', '点击目录应就地展开而非跳转');
    await page.locator('[data-file-path="src/nested"]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-file-path="README.md"]').isVisible(), true, '展开子目录时顶层文件仍应保留在同一树中');
    assert.equal(await page.getByText('返回上级').count(), 0, '不得再出现跳转式返回上级按钮');

    await page.locator('[data-file-path="src/nested"]').click();
    await page.locator('[data-file-path="src/nested/helper.ts"]').waitFor({ timeout: 5000 });

    // 预览 TypeScript 源码（行号槽 + Shiki 语言标识）
    await page.locator('[data-file-path="src/app.ts"]').click();
    await page.locator('[data-file-code-preview]').waitFor({ timeout: 5000 });
    assert.ok((await page.locator('[data-file-code-preview] .pv-line').count()) >= 8, '代码预览应展示行号槽');
    assert.equal(await page.locator('[data-file-language="ts"]').innerText(), 'TypeScript');
    await shot('05-vscode-code-preview-dark');

    // 预览 Markdown（默认富文本渲染 + 源码切换）
    await page.locator('[data-file-path="README.md"]').click();
    await page.locator('[data-file-markdown-preview]').waitFor({ timeout: 5000 });
    assert.ok((await page.locator('[data-file-markdown-preview] h1').innerText()).includes('右侧抽屉验收项目'));
    await shot('06-vscode-markdown-preview-dark');

    await page.locator('[data-viewer-mode="source"]').click();
    await page.locator('[data-file-code-preview]').waitFor({ timeout: 5000 });

    // 预览 CSV 表格
    await page.locator('[data-file-path="data"]').click();
    await page.locator('[data-file-path="data/metrics.csv"]').waitFor({ timeout: 5000 });
    await page.locator('[data-file-path="data/metrics.csv"]').click();
    await page.locator('[data-file-table-preview]').waitFor({ timeout: 5000 });

    // 切换浅色主题截取浅色实景图（回到 Markdown 富文本预览）
    await page.locator('[data-file-path="README.md"]').click();
    await page.locator('[data-viewer-mode="preview"]').click();
    await page.locator('[data-file-markdown-preview]').waitFor({ timeout: 5000 });
    await page.locator('#themeToggleBtn').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', undefined, { timeout: 5000 });
    await shot('07-right-drawer-light');

    console.log('right-drawer 离屏 Electron 全量验收通过（6 项需求 + 7 张双主题实景截图）');
    await win.close();
  } catch (error) {
    await win.failure(error);
  } finally {
    await stub.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

await run();
