/** 离屏桌面端验收：递归子代理 + Bash 全树本轮 Diff 卡（零并发串台）与右上角实时只读 Git 分支审阅。 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const execFileAsync = promisify(execFile);
const baseTemp = process.env.TEMP || tmpdir();
const root = await mkdtemp(join(baseTemp, 'omp-git-branch-e2e-'));
const workspace = join(root, 'omp-bot-repo');
const agent = join(root, 'agent');
// 将子进程的 os.tmpdir() 隔离到独立子目录，避免 workspace 落入 OMP 的临时目录隐私排除范围。
const childTmp = join(root, 'sys-tmp');
await mkdir(childTmp, { recursive: true });
process.env.TEMP = process.env.TMP = process.env.TMPDIR = childTmp;
const output = resolve(import.meta.dirname, '../../../out/git-branch-review');
let provider;

async function git(cwd, ...args) {
  await execFileAsync('git', args, { cwd, windowsHide: true });
}

async function run(action, options = { initialSize: { width: 1392, height: 880 }, switches: ['--force-device-scale-factor=1'] }) {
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
  await mkdir(join(workspace, 'src'), { recursive: true });
  await mkdir(join(workspace, '.omp', 'agents'), { recursive: true });
  await mkdir(agent, { recursive: true });

  // 初始化真实 Git 仓库：main 基线 + 预置子代理定义 + feat 分支已提交改动 + 未提交多状态改动。
  await git(workspace, 'init', '-b', 'main');
  await git(workspace, 'config', 'user.email', 'e2e@omp-bot.local');
  await git(workspace, 'config', 'user.name', 'OMP E2E');
  await git(workspace, 'config', 'core.autocrlf', 'false');

  await writeFile(join(workspace, 'README.md'), '# omp-bot\n\n基线文档。\n');
  await writeFile(join(workspace, 'src', 'core.ts'), 'export const version = 1;\nexport const stable = true;\n');
  await writeFile(join(workspace, 'src', 'remove-me.ts'), 'export const deprecated = true;\n');
  await writeFile(join(workspace, '.omp', 'agents', 'child-dev.md'), `---
name: child-dev
description: 一级子代理（写文件并递归派发孙代理）
tools: ["write", "bash", "task"]
spawns: "grand-dev"
blocking: true
---

按要求完成一级写入并委派孙代理。
`);
  await writeFile(join(workspace, '.omp', 'agents', 'grand-dev.md'), `---
name: grand-dev
description: 二级孙代理（写文件并运行脚本重定向）
tools: ["write", "bash"]
spawns: ""
blocking: true
---

按要求完成二级写入与脚本输出。
`);
  await git(workspace, 'add', '.');
  await git(workspace, 'commit', '-m', 'chore: init main');

  await git(workspace, 'checkout', '-b', 'feat/subagent-diff');
  await writeFile(join(workspace, 'README.md'), '# omp-bot\n\n基线文档。\n\n已加入分支审阅说明。\n');
  await writeFile(join(workspace, 'src', 'committed-on-branch.ts'), 'export const branchFeature = true;\nexport const base = "main";\n');
  await git(workspace, 'add', '.');
  await git(workspace, 'commit', '-m', 'feat: add branch review module');

  // 制造多状态未提交改动：已暂存修改（core.ts）+ 已删除文件（remove-me.ts）。
  await writeFile(join(workspace, 'src', 'core.ts'), 'export const version = 2;\nexport const stable = true;\nexport const staged = true;\n');
  await git(workspace, 'add', 'src/core.ts');
  await unlink(join(workspace, 'src', 'remove-me.ts'));

  provider = await offlineProvider(agent);
  await writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\ntitle:\n  icons: boring\nasync:\n  widgets: false\ntask:\n  maxRecursionDepth: 2\n  isolation:\n    enabled: false\n');

  await run(async ({ page, shot }) => {
    // 队列顺序：主代理仅派发 task（不直接 write/edit） -> 一级子代理写文件并递归派发孙代理 -> 二级孙代理写文件并 bash 重定向 -> 逐级返回。
    provider.queue.push(
      {
        tool: 'task',
        args: {
          context: '验证全树文件改动追踪。',
          tasks: [{ agent: 'child-dev', name: '开发子代理', task: '写入一级文件并委派孙代理完成二级写入。', solutionSpace: '仅操作 src 目录。' }],
        },
        intent: '委派开发子代理',
      },
      {
        tool: 'write',
        args: { path: 'src/from-child.ts', content: 'export const fromChild = true;\nexport const depth = 1;\n' },
      },
      {
        tool: 'task',
        args: {
          context: '验证递归二级孙代理追踪。',
          tasks: [{ agent: 'grand-dev', name: '递归孙代理', task: '写入二级文件并通过 bash 重定向生成报告。', solutionSpace: '仅操作 src 目录。' }],
        },
        intent: '递归委派孙代理',
      },
      {
        tool: 'write',
        args: { path: 'src/from-grandchild.ts', content: 'export const fromGrandchild = true;\nexport const depth = 2;\n' },
      },
      {
        tool: 'bash',
        args: { command: "printf 'bash-line-1\\nbash-line-2\\n' > src/from-bash.txt" },
        intent: '脚本生成汇总文件',
      },
      { parts: ['孙代理已完成二级代码与脚本文件输出。'] },
      { parts: ['一级子代理与递归孙代理均已完成。'] },
      { parts: ['主代理本身未直接改写文件，所有子代理、递归孙代理与脚本改动均已完成。'] },
    );

    // 模拟同一目录中另一个并发会话在运行期间写入无关文件。
    await writeFile(join(workspace, 'src', 'concurrent-other-session.ts'), 'export const otherSession = 99;\n');

    await send(page, '请委托子代理与递归孙代理完成开发任务');
    await settled(page, '所有子代理、递归孙代理与脚本改动均已完成。', 45000);

    // 1. 验收本轮底部 Diff 卡：必须精准包含子代理、递归孙代理与 bash 重定向共 3 个文件，零串台外部并发文件与历史 Git 改动。
    const firstTurn = page.locator('.stream-turn').first();
    const diffCard = firstTurn.locator('[data-turn-diff]');
    await diffCard.waitFor({ timeout: 15000 });
    assert.match(await diffCard.innerText(), /3 个文件已改动/);
    assert.equal(await diffCard.locator('[data-turn-diff-counts]').getAttribute('data-added'), '6');
    assert.equal(await diffCard.locator('[data-turn-diff-counts]').getAttribute('data-removed'), '0');

    await diffCard.locator('[data-turn-diff-toggle]').click();
    await diffCard.locator('[data-turn-diff-file]').first().waitFor();
    const cardFiles = await diffCard.locator('[data-turn-diff-file]').evaluateAll(els =>
      els.map(el => el.getAttribute('data-turn-diff-file')?.replaceAll('\\', '/')));
    assert.equal(cardFiles.length, 3);
    assert.ok(cardFiles.some(p => p?.endsWith('/src/from-child.ts')), `缺少一级子代理文件：${cardFiles}`);
    assert.ok(cardFiles.some(p => p?.endsWith('/src/from-grandchild.ts')), `缺少二级孙代理文件：${cardFiles}`);
    assert.ok(cardFiles.some(p => p?.endsWith('/src/from-bash.txt')), `缺少 bash 重定向文件：${cardFiles}`);
    assert.ok(!cardFiles.some(p => p?.includes('concurrent-other-session.ts')), `错误混入外部并发文件：${cardFiles}`);
    assert.ok(!cardFiles.some(p => p?.includes('core.ts')), `错误混入既有 Git 暂存文件：${cardFiles}`);
    await page.mouse.move(2, 2);
    await shot('subagent-turn-diff-dark');

    // 2. 点击孙代理文件行 -> 抽屉直接进入「本轮改动」模式并精准定位该文件。
    const grandRow = diffCard.locator('[data-turn-diff-file]').filter({ hasText: 'from-grandchild.ts' });
    await grandRow.click();
    const drawer = page.locator('[data-review-drawer]');
    await drawer.waitFor();
    assert.equal(await drawer.getAttribute('data-review-active-mode'), 'turn');
    const selectedTurnFile = await drawer.locator('[data-review-file][aria-current=true]').getAttribute('data-review-file');
    assert.ok(selectedTurnFile?.replaceAll('\\', '/').endsWith('/src/from-grandchild.ts'));
    await drawer.locator('[data-review-diff=verified]').waitFor();
    await page.mouse.move(2, 2);
    await shot('turn-diff-drawer-grandchild');

    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    assert.ok(await grandRow.evaluate(el => el === document.activeElement), '关闭抽屉后应回焦至被点击的孙代理文件行');

    // 3. 验收右上角 Overview 实时 Git 未提交改动入口与抽屉（「未提交改动」+「对比分支」）。
    await page.locator('[data-overview-toggle][aria-pressed=false]').click();
    const overviewSummary = page.locator('[data-review-summary][data-review-source=git]');
    await overviewSummary.waitFor({ timeout: 15000 });
    assert.match(await overviewSummary.innerText(), /6 个文件/);
    await overviewSummary.click();
    await drawer.waitFor();
    assert.equal(await drawer.getAttribute('data-review-active-mode'), 'uncommitted');
    await drawer.locator('[data-git-file="src/core.ts"]').waitFor();
    const uncommittedText = await drawer.innerText();
    assert.ok(uncommittedText.includes('已暂存'), '未提交视图应显示已暂存中文徽标');
    assert.ok(uncommittedText.includes('已删除'), '未提交视图应显示已删除中文徽标');
    assert.ok(uncommittedText.includes('新增'), '未提交视图应显示新增中文徽标');
    assert.ok(uncommittedText.includes('实时只读'), '应明确标注实时只读');
    await drawer.locator('[data-git-file="src/core.ts"]').click();
    await drawer.locator('[data-review-diff=verified]').waitFor();
    await page.mouse.move(2, 2);
    await shot('git-uncommitted-dark');

    // 4. 切换至「对比分支」视图（相对 main），验证包含分支已提交的 committed-on-branch.ts 与 README.md。
    await drawer.locator('[data-review-mode=branch]').click();
    await drawer.locator('[data-git-base]').waitFor();
    assert.equal(await drawer.locator('[data-git-base]').inputValue(), 'main');
    await drawer.locator('[data-git-file="src/committed-on-branch.ts"]').waitFor({ timeout: 10000 });
    await drawer.locator('[data-git-file="src/committed-on-branch.ts"]').click();
    await drawer.locator('[data-review-diff=verified]').waitFor();
    await page.mouse.move(2, 2);
    await shot('git-branch-compare-dark');

    // 5. 切换浅色主题截实景图。
    await page.locator('#themeToggleBtn').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await page.mouse.move(2, 2);
    await shot('git-branch-compare-light');
  });

  // 6. 重启冷重开验收：零 Worker 启动，仍完整恢复子代理/孙代理/bash 底部 Diff 卡，且右上角仍直接展示实时 Git 差异。
  await run(async ({ page, shot }) => {
    await page.locator('[data-session-row]').first().click();
    const diffCard = page.locator('[data-turn-diff]').first();
    await diffCard.waitFor({ timeout: 15000 });
    assert.match(await diffCard.innerText(), /3 个文件已改动/);
    const show = page.locator('[data-overview-toggle][aria-pressed=false]');
    if (await show.isVisible()) await show.click();
    const overviewSummary = page.locator('[data-review-summary][data-review-source=git]');
    await overviewSummary.waitFor({ timeout: 15000 });
    assert.match(await overviewSummary.innerText(), /6 个文件/);
    assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), [], '冷重开不应启动 Worker');
    await diffCard.locator('[data-turn-diff-toggle]').click();
    await diffCard.locator('[data-turn-diff-file]').first().waitFor();
    await page.mouse.move(2, 2);
    await shot('cold-git-and-subagent-replay');
  });

  await rm(join(output, 'failure.png'), { force: true });
  console.log(`通过：递归子代理本轮 Diff 卡与实时只读 Git 分支审阅全部离屏验收已保存至 ${output}`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
}
