/** 从创建即隐藏的正式 Electron 产物，使用生产页面真实输入、撤回和搜索。 */
import assert from 'node:assert/strict';
import { cp, link, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { notices } from './magic-catalog.mjs';
import { adjust, input, provider, requestFacts, runIsolated, runtime, setupFiles, startServer, until,
  verifyRequest } from './magic-runtime.mjs';
import { send, settled } from '../../../../../apps/desktop/e2e/desktop.mjs';

await runIsolated(fileURLToPath(import.meta.url), 'magic-electron', async ({ root, agent, check, report }) => {
  const desktop = fileURLToPath(new URL('../../../../../apps/desktop/', import.meta.url));
  const require = createRequire(join(desktop, 'package.json'));
  const { _electron } = require('playwright-core');
  const executablePath = require('electron');
  const stagedApp = join(root, 'apps', 'desktop');
  const stagedWorker = join(root, 'dist', 'worker');
  const workspace = join(root, 'workspace');
  await Promise.all([stagedApp, stagedWorker, workspace].map(dir => mkdir(dir, { recursive: true })));
  await Promise.all([cp(join(desktop, 'dist'), join(stagedApp, 'dist'), { recursive: true }),
    cp(join(desktop, 'package.json'), join(stagedApp, 'package.json')),
    // 同一 D: 卷直接链接候选 exe，不复制大文件，不碰仓库中的正式构建目录。
    link(runtime.worker, join(stagedWorker, 'omp-bot-worker.exe'))]);
  const wire = startServer(notices);
  await setupFiles(agent, wire.baseUrl);
  let app;
  const main = wire.main;
  const gates = [];
  const barrier = () => { const gate = wire.gate(); gates.push(gate); return gate; };
  report.surface = '从创建起离屏的正式 Electron + 编译 Worker';
  try {
    await check('桌面渲染条件', async record => {
      app = await _electron.launch({ executablePath, cwd: workspace, timeout: 20_000,
        args: [`--user-data-dir=${join(root, 'profile')}`, stagedApp], env: {
          ...process.env, OMP_BOT_AGENT_DIR: agent, OMP_BOT_E2E_HIDDEN: '1',
        } });
      const window = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        return !win ? null : { visible: win.isVisible(), focused: win.isFocused(), painting: win.webContents.isPainting() };
      });
      record({ window });
      assert.deepEqual(window, { visible: false, focused: false, painting: true });
    });
    if (!app) return;
    const page = await app.firstWindow();
    page.setDefaultTimeout(9_000);
    const events = [];
    await page.exposeFunction('recordMagicDesktopEvent', event => events.push(event));
    await page.evaluate(() => { window.ompDesktop.host.onEvent(event => { void window.recordMagicDesktopEvent(event); }); });
    const model = async () => {
      await page.locator('#modelTrigger').click();
      await page.locator('#currentModel').click();
      await page.locator('#modelSearch').fill(adjust);
      await page.locator(`[data-model="${adjust}"][data-provider="${provider}"]`).click();
      await page.keyboard.press('Escape');
    };
    const mode = async mode => {
      await page.keyboard.press('Control+,');
      await page.locator(`input[name=mode][value=${mode}]`).press('Space');
      await page.keyboard.press('Escape');
    };
    const step = async (id, text, expected) => {
      const before = main().length;
      const body = input(id, text);
      const answer = `完成 ${id}`;
      wire.queue.push({ content: answer });
      await send(page, body, 'button');
      await settled(page, answer, 12_000);
      verifyRequest(main()[before], main()[before - 1], body, expected, undefined);
      assert.equal(await page.locator('.stream-user').last().innerText(), body);
      return { body, before };
    };
    await check('桌面首发、续发与可见正文、搜索排除', async record => {
      await model();
      const first = await step('electron-first', '😀请 ultrathink！再说 ultrathink。 jevify jevify。', ['ultrathink', 'jevify']);
      await step('electron-follow', '仅供搜索的正文样本。', []);
      const text = await page.locator('body').innerText();
      assert.ok(!notices.some(({ signature }) => text.includes(signature)), '隐藏提示出现在真实 DOM 正文');
      const user = page.locator('.stream-user').filter({ hasText: first.body });
      // 只读 DOM 选中文本；不读取或改写宿主共享系统剪贴板。
      const selected = await user.evaluate(element => {
        const selection = document.getSelection();
        const range = document.createRange();
        range.selectNodeContents(element);
        selection.removeAllRanges();
        selection.addRange(range);
        const value = selection.toString();
        selection.removeAllRanges();
        return value;
      });
      assert.equal(selected, first.body);
      await page.keyboard.press('Control+k');
      const search = page.locator('.search-input');
      await search.fill('仅供搜索的正文样本');
      await page.locator('.search-row mark').first().waitFor();
      await search.fill(notices.find(value => value.id === 'ultrathink').signature);
      await page.locator('.search-empty').getByText('没有匹配的结果').waitFor();
      assert.equal(await page.locator('.search-row mark').count(), 0, '全局搜索错误索引了隐藏提示');
      await page.keyboard.press('Escape');
      record({ originalVisible: true, hiddenNoticeVisible: false, selectedTextEqualsOriginal: true,
        systemClipboardTouched: false, searchOriginalMatch: true, searchHiddenMatches: 0 });
    });
    for (const action of ['withdraw', 'followUp', 'steer']) {
      await check(`桌面真实 ${action}`, async record => {
        await mode(action === 'steer' ? 'steer' : 'followUp');
        const index = main().length;
        const eventIndex = events.length;
        const task = input(`electron-hold-${action.toLowerCase()}`);
        const pending = input(`electron-${action.toLowerCase()}`, 'chillax chillax jevify');
        const gate = barrier();
        const streamGate = action === 'steer' ? barrier() : undefined;
        const reply = `后台占位 ${action}`;
        wire.queue.push({ gate, streamGate, content: reply });
        try {
          await send(page, task, 'button');
          const before = await until(() => main()[index], '桌面首个保持请求未到达');
          await send(page, pending, 'button');
          assert.equal(main().length, index + 1);
          if (action === 'withdraw') {
            await page.locator('#dockQueue').getByText(pending, { exact: true }).waitFor();
            await page.locator('[data-queue=withdraw]').click();
            await page.locator('#dockQueue').getByText(pending, { exact: true }).waitFor({ state: 'hidden' });
            gate.resolve();
            await settled(page, reply, 12_000);
            await step('electron-after-withdraw', '撤回后仍是普通续发。', []);
            const next = main()[index + 1];
            assert.equal(next.effort, before.effort);
            assert.ok(!next.userMarkers.includes('electron-withdraw'));
            record({ queuedVisible: true, withdrawnBeforeSdkDelivery: true, effortBefore: before.effort, effortAfter: next.effort });
          } else {
            if (action === 'followUp') await page.locator('#dockQueue').getByText(pending, { exact: true }).waitFor();
            const end = `投递完成 ${action}`;
            wire.queue.push({ content: end });
            gate.resolve();
            if (streamGate) {
              const insertion = page.locator('.stream-user.stream-steer').getByText(pending, { exact: true });
              await insertion.waitFor();
              assert.equal(events.slice(eventIndex).filter(event => event.event?.type === 'agent_end').length, 0,
                '插话退化为首轮结算后才发送的新轮');
              streamGate.resolve();
            }
            await settled(page, end, 12_000);
            const next = main()[index + 1];
            verifyRequest(next, before, pending, ['chillax', 'jevify'], 'low');
            assert.equal(await page.locator('.stream-user').last().innerText(), pending);
            const settlements = events.slice(eventIndex).filter(event => event.event?.type === 'agent_end').length;
            assert.equal(settlements, action === 'steer' ? 1 : 2);
            record({ originalVisible: true, requests: 2, settlements, insertedBeforeFirstSettlement: action === 'steer' });
          }
        } finally { gate.resolve(); streamGate?.resolve(); }
      });
    }
  } finally {
    for (const gate of gates) gate.resolve();
    try { await app?.close(); }
    finally {
      report.requests = wire.requests.map(requestFacts);
      report.unexpectedRequests = wire.unexpected();
      wire.close();
    }
  }
});
