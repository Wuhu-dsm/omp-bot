/** M3-S3 离屏 Electron 全链路验收：概览新图标、冷态 0 Worker 多标签本机终端、Agent 交互 PTY（自动展开/键入/单停）、后台服务只读输出与停止、双主题/窄窗与零 CLS。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { clipboard } from './message-edit-ui.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s3');
const serviceLog = '[data-service-output-pane] .term-service-log';
const serviceRows = `${serviceLog} .term-log-text`;

async function waitForLog(page, expected) {
  await page.waitForFunction(({ selector, expected }) => {
    const rows = [...document.querySelectorAll(selector)];
    return rows.length === expected.length && rows.every((row, i) => row.textContent === expected[i]);
  }, { selector: serviceRows, expected }, { timeout: 15000 });
}

async function copyLog(win, lines) {
  const { page, app } = win;
  const expected = lines.join('\n');
  await clipboard(win, [expected], async () => {
    const log = page.locator(serviceLog);
    await log.focus();
    await log.evaluate(el => {
      const text = el.querySelectorAll('.term-log-text');
      const range = document.createRange();
      range.setStart(text[0], 0);
      range.setEnd(text[text.length - 1], text[text.length - 1].childNodes.length);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    try {
      await page.keyboard.press('ControlOrMeta+c');
      assert.equal(await app.evaluate(async ({ clipboard }) => (await clipboard.readText()).replaceAll('\r\n', '\n')),
        expected, '复制选区应仅含当前日志正文，不含命令、行号或 ANSI 序列');
    } finally {
      await log.evaluate(() => window.getSelection().removeAllRanges());
    }
  });
}

async function switchTheme(page, theme) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current === theme) return;
  await page.locator('#themeToggleBtn').click();
  await page.waitForFunction(expected => document.documentElement.dataset.theme === expected, theme);
}

async function installClsObserver(page) {
  await page.evaluate(() => {
    window.__m3s3Cls = 0;
    const obs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.__m3s3Cls += entry.value;
      }
    });
    obs.observe({ type: 'layout-shift', buffered: true });
  });
}

async function readCls(page) {
  return page.evaluate(() => window.__m3s3Cls);
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-m3-s3-e2e-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(agent, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);

  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'README.md'), '# M3-S3 E2E Workspace\n', 'utf8');
  execFileSync('git', ['config', 'user.email', 'test@omp-bot.local'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'omp-bot'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['add', 'README.md'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init', '--quiet'], { cwd: workspace, windowsHide: true });

  const stub = await offlineProvider(agent);
  await writeFile(
    join(agent, 'config.yml'),
    'retry:\n  enabled: false\ntitle:\n  icons: boring\nlaunch:\n  enabled: true\nmodelRoles:\n  default: localtest/offline-chat\n',
    'utf8',
  );

  // 预设三轮确定性模型步骤：1) 交互 PTY 读写；2) 交互 PTY 单停不中断整轮；3) 后台命名服务只读输出与停止
  stub.queue.push(
    {
      parts: ['正在为你启动交互式终端，请输入口令：'],
      tool: 'bash',
      args: {
        command: "printf 'PROMPT_INPUT_NOW\\n'; IFS= read -r ans; printf 'GOT_PTY:%s\\n' \"$ans\"",
        pty: true,
      },
      intent: '运行交互式口令读取命令',
    },
    { parts: ['已收到交互终端回传结果：GOT_PTY:YES_42。'] },
    {
      parts: ['正在运行长驻交互命令，你可以测试单停按钮：'],
      tool: 'bash',
      args: {
        command: "printf 'WAIT_FOR_KILL\\n'; exec sleep 30",
        pty: true,
      },
      intent: '运行长驻交互终端命令',
    },
    { parts: ['检测到单条交互命令已被用户终止，整轮对话保持正常结算。'] },
    {
      parts: ['正在后台启动命名服务 demo-svc：'],
      tool: 'bash',
      args: {
        name: 'demo-svc',
        pty: true,
        command: [
          "printf '\\033[32mSVC_READY_LINE\\033[0m\\nSVC_SECOND_LINE\\n'",
          'while [ ! -f .m3-s3-append ]; do sleep 0.05; done',
          "printf 'SVC_REPEAT_LINE\\nSVC_REPEAT_LINE\\nSVC_ADDED_LINE\\n'",
          'while [ ! -f .m3-s3-sensitive ]; do sleep 0.05; done',
          "printf 'pass\\033[31mword\\033[0m=synthetic-probe-only\\n'",
          'while [ ! -f .m3-s3-clear ]; do sleep 0.05; done',
          "printf '\\033[2J\\033[H'",
          'while [ ! -f .m3-s3-slide ]; do sleep 0.05; done',
          "for ((i = 1; i <= 401; i++)); do printf 'SVC_ROW_%03d\\n' \"$i\"; done",
          'exec sleep 30',
        ].join('; '),
        ready: { log: 'SVC_READY_LINE', timeout: 8 },
      },
      intent: '启动后台开发服务 demo-svc',
    },
    { parts: ['后台项目服务 demo-svc 已启动就绪，可在概览查看只读输出。'] },
  );

  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { app, page, shot } = win;

  try {
    await switchTheme(page, 'dark');
    await installClsObserver(page);
    await page.getByText('离线模型', { exact: false }).first().waitFor({ timeout: 20000 });

    // 0. 核验顶栏采用新概览图标（圆角方框 + 3 条横线）且不增加独立终端按钮
    const overviewToggle = page.locator('[data-overview-toggle]');
    await overviewToggle.waitFor();
    const overviewSvgLines = await overviewToggle.locator('svg line').count();
    assert.equal(overviewSvgLines, 3, '顶栏概览图标应为包含 3 条横线的圆角方框 SVG');
    assert.equal(await page.locator('#titlebar [data-terminal-open]').count(), 0, '顶栏不得额外添加终端按钮');
    assert.equal(win.pids.size, 0, '发送首轮前不得启动会话 Worker');

    const drawer = page.locator('#rightDrawer[data-right-drawer]');
    const drawerClose = drawer.locator('[data-right-drawer-close]');
    const overviewPanel = page.locator('[data-session-overview]');
    const openOverview = async () => {
      if (!(await overviewPanel.isVisible())) await overviewToggle.click();
      await overviewPanel.waitFor({ timeout: 10000 });
    };

    // 先进入一个真实会话以测试会话概览与多标签本机终端
    await send(page, '第一轮：启动交互式终端测试');

    // 1. Agent 发起 bash(pty: true) 时，右侧终端抽屉自动展开并聚焦该代理 PTY 标签
    const ptyDrawer = page.locator('[data-terminal-drawer]');
    await ptyDrawer.waitFor({ timeout: 25000 });
    await drawer.locator('[data-right-tab-kind="terminal"][aria-selected="true"]').waitFor();
    await drawer.locator('[data-terminal-view="pty"]').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => {
      const host = document.querySelector('[data-xterm-host]');
      return host?.textContent?.includes('PROMPT_INPUT_NOW') ?? false;
    }, undefined, { timeout: 20000 });
    // 验证对话流工具行显示交互终端状态胶囊与聚焦按钮
    await page.locator('[data-tool-pty-focus]').first().waitFor({ timeout: 10000 });
    await shot('03-agent-pty-dark');
    const firstPtyCls = await readCls(page);

    // 通过真键盘输入完成交互式 PTY，并核验发给模型的工具结果确含回传值
    await page.locator('[data-xterm-host]').click();
    await page.keyboard.type('YES_42', { delay: 15 });
    await page.keyboard.press('Enter');
    await settled(page, 'GOT_PTY:YES_42', 20000);
    assert.ok(JSON.stringify(stub.calls[1]?.messages ?? []).includes('GOT_PTY:YES_42'), '模型应收到交互终端回传的 GOT_PTY:YES_42');

    // 2. 验证第二轮单停交互命令不中断整轮
    await send(page, '第二轮：测试单停交互命令');
    await page.waitForFunction(() => {
      const host = document.querySelector('[data-xterm-host]');
      return host?.textContent?.includes('WAIT_FOR_KILL') ?? false;
    }, undefined, { timeout: 20000 });
    await page.locator('[data-terminal-pty-kill]').click();
    await settled(page, '整轮对话保持正常结算', 20000);
    assert.ok(JSON.stringify(stub.calls[3]?.messages ?? []).includes('[aborted]'), '单停命令应向模型回传 [aborted] 工具错误');

    // 3. 验证本机多标签终端（通过概览「终端」入口和顶栏 ＋ 连续新建 3 个独立标签）
    await drawerClose.click();
    await drawer.waitFor({ state: 'hidden' });
    await openOverview();
    await page.locator('[data-overview-terminal-btn]').waitFor({ timeout: 5000 });
    await shot('01-overview-dark');

    // 统一抽屉的 ＋ 菜单与概览入口共用同一套终端标签。
    await page.locator('[data-overview-terminal-btn]').click();
    await drawer.locator('[data-terminal-view="local"]').waitFor({ timeout: 15000 });
    const localTabs = '[data-right-tab^="terminal:local-"]';
    for (const count of [2, 3]) {
      await drawer.locator('[data-right-tab-add]').click();
      await page.locator('[data-right-add="terminal"]').click();
      await page.waitForFunction(({ selector, count }) => document.querySelectorAll(selector).length === count,
        { selector: localTabs, count }, { timeout: 15000 });
    }

    // 在第 3 个本机终端输入真实 Shell 命令并校验回显
    await page.locator('[data-xterm-host]').click();
    await page.waitForTimeout(400);
    await page.keyboard.type('echo M3S3_LOCAL_SHELL_OK', { delay: 15 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => {
      const host = document.querySelector('[data-xterm-host]');
      return host?.textContent?.includes('M3S3_LOCAL_SHELL_OK') ?? false;
    }, undefined, { timeout: 15000 });
    await shot('02-local-multitab-dark');

    // 切浅色主题截图
    await switchTheme(page, 'light');
    await page.waitForTimeout(180);
    await shot('05-local-multitab-light');
    await switchTheme(page, 'dark');

    // 关闭第 2 个本机终端标签 -> 确认标签数量由 3 变为 2
    const secondLocalClose = drawer.locator(localTabs).nth(1).locator('[data-right-tab-close]');
    await secondLocalClose.click();
    await page.waitForFunction(selector => document.querySelectorAll(selector).length === 2, localTabs, { timeout: 10000 });

    // 4. 启动命名后台服务 -> 在概览打开只读服务输出标签 -> 关标签不停服 -> 二次确认停止服务
    await drawerClose.click();
    await drawer.waitFor({ state: 'hidden' });
    await send(page, '第三轮：启动后台项目服务 demo-svc');
    await settled(page, '已启动就绪', 25000);

    await openOverview();
    const svcOpenBtn = overviewPanel.locator('[data-overview-service-open]').filter({ hasText: 'demo-svc' });
    await svcOpenBtn.waitFor({ timeout: 15000 });
    const serviceId = await svcOpenBtn.getAttribute('data-overview-service-open');
    const beforeLog = await readCls(page);
    await svcOpenBtn.click();
    const svcTab = drawer.locator('[data-right-tab^="terminal:svc:"]').filter({ hasText: 'demo-svc' });
    assert.equal(await svcTab.getAttribute('aria-selected'), 'true');
    const rows = page.locator(serviceRows);
    const first = ['SVC_READY_LINE', 'SVC_SECOND_LINE'];
    await waitForLog(page, first);
    // 连续静默轮询不能重放尾窗；命令条也含测试标记，故只核对日志正文。
    await page.waitForTimeout(1400);
    assert.deepEqual(await rows.allTextContents(), first);
    await writeFile(join(workspace, '.m3-s3-append'), '');
    const appended = [...first, 'SVC_REPEAT_LINE', 'SVC_REPEAT_LINE', 'SVC_ADDED_LINE'];
    await waitForLog(page, appended);
    await page.waitForTimeout(700);
    assert.deepEqual(await rows.allTextContents(), appended);

    const colored = rows.first().locator('span');
    assert.equal(await colored.evaluate(el => el.style.color), 'var(--ansi-2)');
    const darkColor = await colored.evaluate(el => getComputedStyle(el).color);
    await shot('04-service-readonly-dark');
    await switchTheme(page, 'light');
    assert.notEqual(await colored.evaluate(el => getComputedStyle(el).color), darkColor);
    await shot('07-service-readonly-light');
    await switchTheme(page, 'dark');
    await copyLog(win, appended);

    await writeFile(join(workspace, '.m3-s3-sensitive'), '');
    const redacted = [...appended, 'password=[REDACTED]'];
    await waitForLog(page, redacted);
    assert.equal(await rows.first().locator('span[style]').count(), 0, '脱敏尾窗应只投影可见文本');
    await copyLog(win, redacted);

    await writeFile(join(workspace, '.m3-s3-clear'), '');
    await page.locator(serviceLog).getByText('暂无输出内容', { exact: false }).waitFor();
    assert.deepEqual(await rows.allTextContents(), []);
    await writeFile(join(workspace, '.m3-s3-slide'), '');
    const tail = Array.from({ length: 400 }, (_, i) => `SVC_ROW_${String(i + 2).padStart(3, '0')}`);
    await waitForLog(page, tail);

    // 窄窗覆盖态截图（680x820）
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(680, 820);
    });
    await page.waitForFunction(() => document.querySelector('.sa-workspace')?.dataset.workspaceLayout === 'narrow', undefined, { timeout: 5000 });
    await page.waitForTimeout(180);
    await shot('06-narrow-overlay-dark');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 820);
    });
    await page.waitForFunction(() => document.querySelector('.sa-workspace')?.dataset.workspaceLayout === 'wide', undefined, { timeout: 5000 });

    // 关闭只读服务标签不应停止后台服务
    await svcTab.locator('[data-right-tab-close]').click();
    await svcTab.waitFor({ state: 'detached' });
    await drawerClose.click();
    await drawer.waitFor({ state: 'hidden' });
    await openOverview();
    await svcOpenBtn.waitFor({ timeout: 10000 });
    await svcOpenBtn.click();
    await waitForLog(page, tail);
    await drawerClose.click();
    await drawer.waitFor({ state: 'hidden' });
    await openOverview();

    // 通过概览一键停止按钮二次确认停止服务
    await overviewPanel.locator(`[data-overview-service-stop="${serviceId}"]`).click();
    await page.locator('[data-overview-service-confirm]').click();
    await svcOpenBtn.waitFor({ state: 'detached', timeout: 15000 });

    // 分段定位异步抽屉展开与日志刷新的影响，门禁仍采用全程累计值。
    const cls = await readCls(page);
    console.log(`[m3-s3] 日志正文、双主题、复制、清屏、滑窗、重开与停止通过；`
      + `CLS 首次 PTY 展开前后累计 ${firstPtyCls.toFixed(4)}，打开日志至停止增量 ${(cls - beforeLog).toFixed(4)}，全程 ${cls.toFixed(4)}`);
    assert.ok(cls < 0.01, `界面存在非预期布局偏移：CLS = ${cls}`);

    console.log('[m3-s3] 全链路离屏 Electron 验收通过！');
  } finally {
    await win.close();
    await stub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

await run();
