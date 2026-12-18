/** 全景工作台验收入口：node apps/desktop/e2e/panorama-workbench.mjs。 */
import assert from 'node:assert/strict';
import { send, settled } from './desktop.mjs';
import { chooseApproval } from './live-tools-view.mjs';
import {
  BASE, CANVAS, EXPLORE, READER, TERMINAL, closeSettings, enterExplore, landAction, leaveExplore, measureScene, openSettings,
  openTerminal, panoramaFixture, panoramaOutput, pickScene, prepareChat, resizeWindow, sceneShot, thumbnails,
  waitPhase, waitScene,
} from './panorama-harness.mjs';
import { inspectNativeBrowser } from './panorama-native-view.mjs';
import { exerciseScene } from './panorama-scenes.mjs';

const output = panoramaOutput('panorama/workbench');
const chatInput = '#chatInput';
const currentRow = '[data-session-row][aria-current="true"]';
const drawer = '#rightDrawer';
const workspace = '.sa-workspace';
const overview = '[data-session-overview]';
const scene = 'kingdom';
const light = 'dark';

async function dragResize(page, splitter, dx, whileDragging) {
  const box = await splitter.boundingBox();
  assert.ok(box, '分隔条必须可见');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await splitter.and(page.locator('[data-measure]')).waitFor({ state: 'attached' });
    await page.mouse.move(x + dx, y, { steps: 16 });
    await whileDragging();
  } finally {
    await page.mouse.up();
  }
  await splitter.and(page.locator(':not([data-measure])')).waitFor({ state: 'attached' });
}

async function checkWidths(win) {
  const { page } = win;
  const left = page.getByRole('separator', { name: '调整会话栏宽度' });
  const right = page.locator('[data-right-drawer-resize]');
  const widthOf = (splitter, width) => splitter.and(page.locator(`[aria-valuenow="${width}"]`)).waitFor();
  await widthOf(left, 268);
  await dragResize(page, left, -52, async () => {
    await widthOf(left, 216);
    await sceneShot(win, 'desktop-left-216-dragging', { inMotion: true });
  });
  await dragResize(page, left, 224, async () => {
    await widthOf(left, 440);
    await sceneShot(win, 'desktop-left-440-dragging', { inMotion: true });
  });
  await dragResize(page, left, -172, () => widthOf(left, 268));
  const initial = Number(await right.getAttribute('aria-valuenow'));
  const expanded = Math.min(initial + 64, Number(await right.getAttribute('aria-valuemax')));
  assert.ok(expanded > initial, '宽桌面应有可调的抽屉空间');
  await dragResize(page, right, initial - expanded, async () => {
    await widthOf(right, expanded);
    await sceneShot(win, 'desktop-right-resizing', { inMotion: true });
  });
  await page.locator('[data-right-drawer-expand]').click();
  await page.locator(`${workspace}[data-workspace-covered="true"] ${drawer}[data-expanded="true"]`).waitFor();
  await sceneShot(win, 'desktop-right-expanded');
  await page.locator('[data-right-drawer-expand]').click();
  await page.locator(`${workspace}:not([data-workspace-covered]) ${drawer}:not([data-expanded])`).waitFor();
  await page.locator('[data-overview-toggle]').click();
  await page.locator(`${overview}[data-floating="true"]`).waitFor();
  await sceneShot(win, 'desktop-overview-floating');
  await page.locator('[data-overview-toggle]').click();
  await page.locator(overview).waitFor({ state: 'hidden' });
}

async function checkNarrow(win) {
  const { page } = win;
  await resizeWindow(win, 851, 820);
  const toggle = page.locator('#sidebarToggleBtn');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('sidebar')).position !== 'absolute');
  await sceneShot(win, 'desktop-851-docked');
  await resizeWindow(win, 850, 820);
  await sceneShot(win, 'boundary-850');
  await resizeWindow(win, 849, 820);
  await page.locator('#sidebarToggleBtn[aria-expanded="false"]').waitFor();
  await toggle.click();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('sidebar')).position === 'absolute');
  await sceneShot(win, 'boundary-849-sidebar-overlay');
  await toggle.click();
  await resizeWindow(win, 680, 820);
  await page.locator(`${workspace}[data-workspace-layout="narrow"][data-workspace-covered="true"] ${drawer}`).waitFor();
  await sceneShot(win, 'narrow-680-terminal-overlay');
  await enterExplore(page, scene, light);
  await sceneShot(win, 'narrow-680-explore');
  await leaveExplore(page, scene, light);
  await page.locator(TERMINAL).waitFor();
  await resizeWindow(win, 320, 420);
  await enterExplore(page, scene, light);
  await sceneShot(win, 'minimum-320-explore');
  await leaveExplore(page, scene, light, true);
  await openSettings(page);
  const cards = await thumbnails(page);
  assert.ok(cards.every((card, index) => card.x === cards[0].x && (!index || card.y > cards[index - 1].y)),
    '最窄设置背景卡片应改为单列');
  await sceneShot(win, 'minimum-320-settings', { sample: false });
  await closeSettings(page, scene, light);
  await resizeWindow(win, BASE.width, BASE.height);
  await page.locator(`${workspace}[data-workspace-layout="wide"]:not([data-workspace-covered])`).waitFor();
}

async function checkReading(win) {
  const { page } = win;
  const reader = page.locator(READER);
  const row = await page.locator(currentRow).getAttribute('data-session-row');
  const canvas = page.locator(CANVAS);
  const terminalTab = await page.locator('#rightDrawer [role="tab"][aria-selected="true"]').innerText();
  const before = await canvas.getAttribute('data-phase');
  const initial = await reader.evaluate(el => el.scrollTop);
  const box = await reader.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, initial > 0 ? -400 : 400);
  await page.waitForFunction(initial => document.querySelector('.stream-scroll').scrollTop !== initial, initial);

  // 只读取实际可见文字的字形边界；通过原生鼠标拖选，而不是脚本设选区。
  const segment = await reader.locator('p').evaluateAll(paragraphs => {
    const viewport = document.querySelector('.stream-scroll').getBoundingClientRect();
    for (const paragraph of paragraphs) {
      const text = paragraph.firstChild;
      if (text?.nodeType !== Node.TEXT_NODE || text.length < 12) continue;
      const range = new Range();
      range.setStart(text, 0);
      range.setEnd(text, 11);
      const rect = range.getBoundingClientRect();
      if (rect.top > viewport.top + 15 && rect.bottom < viewport.bottom - 15 && range.getClientRects().length === 1)
        return { x: rect.left + 1, y: rect.top + rect.height / 2, end: rect.right - 1 };
    }
    return null;
  });
  assert.ok(segment, '滚动后应有一行可以原生选字的正文');
  await page.mouse.move(segment.x, segment.y);
  await page.mouse.down();
  await page.mouse.move(segment.end, segment.y, { steps: 10 });
  await page.mouse.up();
  const selection = await page.evaluate(() => getSelection()?.toString());
  assert.ok(selection?.includes('地景阅读样本'), `应能在正文中原生选字，实际：${selection}`);
  assert.equal(await canvas.getAttribute('data-phase'), before, '滚动与选字不应触发邮路机关');
  const anchor = await reader.evaluate(el => el.scrollTop);
  await enterExplore(page, scene, light);
  assert.equal(await reader.evaluate(el => getComputedStyle(el.closest('[data-exploring]')).opacity), '0', '探索时隐藏正文但不销毁阅读容器');
  await page.keyboard.press('ControlOrMeta+,');
  assert.equal(await page.locator('[data-bg-option]').count(), 0, '探索模态捕获工作台设置快捷键');
  for (const key of ['Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    assert.ok(await page.locator(EXPLORE).evaluate(dialog => dialog.contains(document.activeElement)), '探索焦点不得泄露到工作台');
  }
  await leaveExplore(page, scene, light, true);
  await page.waitForFunction(selection => getSelection()?.toString() === selection, selection);
  assert.ok(Math.abs(await reader.evaluate(el => el.scrollTop) - anchor) <= 1, '退出保持原阅读锚点');

  const input = page.locator(chatInput);
  const draft = '继续比对工作台草稿，不要发送';
  await input.fill(draft);
  await input.press('End');
  await input.press('Shift+ArrowLeft');
  const caret = await input.evaluate(el => [el.selectionStart, el.selectionEnd]);
  assert.ok(caret[0] < caret[1], '先通过键盘选中一个真实草稿字符');
  await enterExplore(page, scene, light);
  await leaveExplore(page, scene, light, true);
  await page.waitForFunction(() => document.activeElement?.id === 'chatInput');
  assert.equal(await input.inputValue(), draft);
  assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), caret, '退出还原草稿选区与焦点');
  assert.equal(await page.locator(currentRow).getAttribute('data-session-row'), row, '探索不能切走当前会话');
  assert.equal(await page.locator('#rightDrawer [role="tab"][aria-selected="true"]').innerText(), terminalTab, '探索后还原抽屉活动标签');
  await sceneShot(win, 'desktop-restored-draft');
  await input.clear();
}

async function checkAttention(win) {
  const { page, provider, events } = win;
  const toggle = page.locator('#rightDrawerToggleBtn');
  await toggle.click();
  await page.locator(drawer).waitFor({ state: 'hidden' });
  const completion = Promise.withResolvers();
  const done = '探索期间的后台生成已正常结束。';
  provider.queue.push({ thinking: ['准备后台完成回执。'], waitAfterThinking: completion.promise, parts: [done] });
  await send(page, '在探索时继续生成并保留未读提醒', 'button');
  const stop = page.locator('#sendChatBtn[data-action="stop"]');
  await stop.waitFor();
  const abortCount = () => events.filter(e => e.kind === 'session_event' && e.event.type === 'agent_end' && e.event.aborted).length;
  const initialAborts = abortCount();
  try {
    await enterExplore(page, scene, light);
    await leaveExplore(page, scene, light, true);
    await stop.waitFor();
    assert.equal(abortCount(), initialAborts, '探索 Esc 不得中止正在生成的工作');
    await enterExplore(page, scene, light);
    completion.resolve();
    await page.locator(`${currentRow}[data-unread]`).waitFor({ state: 'attached' });
    await sceneShot(win, 'background-complete-while-exploring');
    await leaveExplore(page, scene, light);
    await settled(page, done);
  } finally {
    completion.resolve();
  }

  const approval = Promise.withResolvers();
  const declined = '已拒绝写入，未执行作业。';
  const card = page.locator('#dockRequest [data-prompt="approval"]');
  const since = events.length;
  provider.queue.push({ waitFor: approval.promise, tool: 'write', args: { path: '未批准.txt', content: '不得写入' }, intent: '回归验证待确认请求' },
    { parts: [declined] });
  await page.locator('#permissionTrigger').click();
  await page.locator('[data-choice="always-ask-cached"]').click();
  await send(page, '请求一次文件写入审批，探索中不得自动答复', 'button');
  try {
    await enterExplore(page, scene, light);
    approval.resolve();
    await card.waitFor({ state: 'attached', timeout: 30000 });
    await page.locator(EXPLORE).waitFor();
    assert.ok(await card.evaluate(el => {
      const root = el.closest('[data-exploring]');
      return root && getComputedStyle(root).opacity === '0' &&
        document.querySelector('dialog[data-landscape-explore]:modal')?.contains(document.activeElement);
    }), '待确认卡在探索中隐藏，焦点仍由探索对话框独占');
    await leaveExplore(page, scene, light, true);
    await card.waitFor();
    await sceneShot(win, 'background-approval-after-return');
    const prompt = events.slice(since).find(event => event.kind === 'ui_request' && event.request.meta?.approval)?.request;
    assert.ok(prompt, '停驻卡必须对应真实的宿主审批请求');
    await chooseApproval(card, prompt, 'deny');
    await card.getByRole('button', { name: '提交', exact: true }).click();
    await settled(page, declined);
  } finally {
    approval.resolve();
  }
}

async function checkCancelledGesture(win) {
  const { page } = win;
  await enterExplore(page, scene, light);
  await waitPhase(page, 'idle');
  const input = await page.context().newCDPSession(page);
  try {
    // 使用真实协议触摸取消，不发合成 DOM 事件；手指取消后鼠标仍应可用。
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 498, y: 675 }] });
    await input.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  } finally {
    await input.detach();
  }
  await page.mouse.move(498, 675);
  await page.mouse.down();
  await page.mouse.move(522, 675, { steps: 6 });
  await page.mouse.move(498, 675, { steps: 6 });
  await page.mouse.up();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator(CANVAS).getAttribute('data-phase'), 'idle', '取消和超位移返回原处都不能误触齿轮');
  await exerciseScene(page, scene);
  await leaveExplore(page, scene, light);
}

async function checkSwitchAndVisibility(win) {
  const { page, app } = win;
  await openSettings(page);
  const changes = await page.locator(CANVAS).evaluateHandle(canvas => {
    const frames = [];
    const collect = records => {
      // 下次同属性的 oldValue 即本次的实际结果，排除逐帧重写同值的观测噪声。
      const values = new Map();
      for (let i = records.length - 1; i >= 0; i--) {
        const { attributeName, oldValue } = records[i];
        const value = values.has(attributeName) ? values.get(attributeName) : canvas.getAttribute(attributeName);
        values.set(attributeName, oldValue);
        if (value !== oldValue) frames.push([attributeName, value]);
      }
    };
    const observer = new MutationObserver(collect);
    observer.observe(canvas, { attributes: true, attributeFilter: ['data-live', 'data-scene'], attributeOldValue: true });
    return {
      read() { collect(observer.takeRecords()); return frames.slice(); },
      stop() { observer.disconnect(); },
    };
  });
  try {
    // 原生单选组键盘连续切换，不等待任何中间贴图加载。
    await page.locator('[data-bg-option="vice"]').click();
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) await page.keyboard.press(key);
    assert.equal(await page.locator('[data-bg-option="hyrule"] input').isChecked(), true);
    await closeSettings(page, 'hyrule', light);
    const committed = (await changes.evaluate(tracker => tracker.read())).length;
    await measureScene(page, '快速切换最终为云脊旷野');
    const states = await changes.evaluate(tracker => tracker.read());
    assert.ok(!states.some(([attribute, value]) => attribute === 'data-live' && value !== '1'), '快速切换不得抽掉上一完整帧');
    assert.ok(!states.slice(committed).some(([attribute, value]) => attribute === 'data-scene' && value !== 'hyrule'), '晚到的资源不能覆盖最终选择');
    await waitScene(page, 'hyrule', light);
    await sceneShot(win, 'rapid-switch-final');
  } finally {
    await changes.evaluate(tracker => tracker.stop());
    await changes.dispose();
  }

  // 正式桌面关闭路径在离屏窗口只停止绘制；原生菜单使用同一条恢复路径。
  await page.getByRole('button', { name: /^(隐藏主窗口|关闭到系统托盘)$/ }).click();
  try {
    await page.waitForFunction(async () => !(await window.ompDesktop.window.isForeground()), undefined, { polling: 50 });
    // 横跨会话态的多个正常帧间隔，只允许停止边界上已经调度的最后一帧。
    const hidden = await page.evaluate(async () => {
      const start = window.OmpParticles.metrics().frames;
      await new Promise(resolve => setTimeout(resolve, 180));
      return window.OmpParticles.metrics().frames - start;
    });
    assert.ok(hidden <= 1, '隐藏后不得持续绘制');
  } finally {
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('show').click());
  }
  await page.waitForFunction(() => window.ompDesktop.window.isForeground());
  await waitScene(page, 'hyrule', light);
  await measureScene(page, '窗口重新绘制');
  await sceneShot(win, 'restored-after-hide');
}

await panoramaFixture(output, async win => {
  await pickScene(win.page, scene, light);
  await prepareChat(win);
  await openTerminal(win.page);
  await checkWidths(win);
  await checkNarrow(win);
  await checkReading(win);
  await checkCancelledGesture(win);
  await checkAttention(win);
  await inspectNativeBrowser(win, scene, light);
  await checkSwitchAndVisibility(win);
});

for (const dpr of [1.25, 2]) {
  await panoramaFixture(output, async win => {
    for (const scene of ['kingdom', 'gameboy']) {
      await pickScene(win.page, scene, 'light');
      await enterExplore(win.page, scene, 'light');
      const shot = await sceneShot(win, `dpr-${dpr}-${scene}-physical`, { device: true, palette: scene === 'gameboy' });
      assert.equal((await measureScene(win.page, `物理像素 DPR ${dpr}/${scene}`)).dpr, dpr);
      console.log(`DPR ${dpr} ${scene} 实像素采样：${JSON.stringify(shot)}`);
      if (scene === 'gameboy') assert.ok(shot.unique <= 4, '全景景物不应在高 DPR 扫描时混出额外的 LCD 色阶');
      await leaveExplore(win.page, scene, 'light', true);
    }
  }, { dpr });
}

await panoramaFixture(output, async win => {
  const { page } = win;
  assert.ok(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
  await enterExplore(page, 'vice', 'dark');
  await waitPhase(page, 'idle');
  await page.mouse.click(1103, 705);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(!['follow', 'fork', 'travel'].includes(await page.locator(CANVAS).getAttribute('data-phase')), '减少动态禁止自动跟拍');
  await landAction(page, 'bridge', true);
  await waitPhase(page, 'open');
  await landAction(page, 'bridge', true);
  await waitPhase(page, 'cleared');
  await leaveExplore(page, 'vice', 'dark', true);
  for (const [scene, phase] of [['kingdom', 'lit'], ['gameboy', 'sent']]) {
    await pickScene(page, scene, 'dark');
    await enterExplore(page, scene, 'dark');
    await exerciseScene(page, scene, { reduced: true });
    const result = await sceneShot(win, `reduced-${scene}-${phase}`);
    const frames = await page.evaluate(() => window.OmpParticles.metrics().frames);
    await sceneShot(win, `reduced-${scene}-static`);
    assert.equal(await page.evaluate(() => window.OmpParticles.metrics().frames), frames, '减少动态的最终帧不应持续刷新');
    assert.ok(result.unique > 1, '减少动态仍应绘出完整结果');
    await leaveExplore(page, scene, 'dark', true);
  }
}, { reduced: true });
