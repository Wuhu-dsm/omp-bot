/** 用真实渲染帧验证活动标志，模型只控制每个增量的送达时机。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { send, settled } from './desktop.mjs';
import { lastMessage } from './shortcuts.mjs';

/** 第一行标题统一弱化灰字与常规字重；进行中一律流光扫光，秒数与箭头紧贴标题。 */
export async function checkTitleMotion(title, { active, playing = true, reduced = false }) {
  const info = await title.evaluate(async el => {
    const span = el.querySelector('span');
    // 切换减少动态效果时仍有极短的颜色过渡，读取流光退出后的实际文字颜色。
    for (const animation of span.getAnimations()) {
      if (animation instanceof CSSTransition && animation.transitionProperty === 'color') await animation.finished;
    }
    const time = el.querySelector('time');
    const chevron = el.querySelector('svg');
    const stage = el.closest('.desktop-stream');
    const style = getComputedStyle(span);
    const titleStyle = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.color = 'var(--stream-secondary)';
    stage.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const spanRect = span.getBoundingClientRect();
    const tail = time ?? chevron;
    const gap = tail ? tail.getBoundingClientRect().left - spanRect.right : 0;
    return {
      dataActive: el.dataset.active ?? null,
      headerDots: el.matches('.mixed-title') && !!el.querySelector('.omp-think-dots'),
      fontWeight: style.fontWeight,
      animationName: style.animationName,
      color: style.color,
      titleColor: titleStyle.color,
      muted,
      gap,
    };
  });
  assert.ok(info.fontWeight === '400' || info.fontWeight === '500', `标题字重异常：${info.fontWeight}`);
  assert.equal(info.headerDots, false, '第一行组头不显示三色点');
  assert.equal(info.dataActive, active ? 'true' : null);
  assert.ok(info.gap < 120, `秒数或箭头未紧贴标题，间距=${info.gap}`);
  if (active && playing && !reduced) {
    assert.equal(info.animationName, 'omp-title-shimmer');
  } else {
    assert.equal(info.animationName, 'none');
    assert.equal(info.color, info.muted);
  }
}

/** 三个装饰点不成为标题文本，也不参与读屏。 */
export async function checkDots(label, reduced = false) {
  const dots = label.locator('.omp-think-dots');
  assert.equal(await dots.getAttribute('aria-hidden'), 'true');
  assert.equal(await dots.textContent(), '');
  const styles = await dots.locator('i').evaluateAll(items => items.map(item => {
    const { backgroundColor, animationName, animationDelay, width } = getComputedStyle(item);
    return [backgroundColor, animationName, animationDelay, width];
  }));
  assert.deepEqual(styles, ['rgb(147, 98, 244)', 'rgb(248, 79, 204)', 'rgb(0, 219, 228)'].map((color, i) =>
    [color, reduced ? 'none' : 'omp-dot-bounce', reduced ? '0s' : `${i * .16}s`, '5px']));
}

/** 检查真实工具行几何和动画，减少动态时保留执行点而不播放扫光。 */
export async function checkRunning({ page, shot }, row, name = 'running', reducedShot) {
  const summary = row.locator('.tool-summary, .tool-file-row');
  async function inspect(reduced) {
    const { frame, labels } = await summary.evaluate(async el => {
      // 减少动态仍有极短的颜色过渡，等文字恢复后再判断是否可见。
      await Promise.allSettled(el.getAnimations({ subtree: true })
        .filter(a => a instanceof CSSTransition && a.transitionProperty === 'color').map(a => a.finished));
      const row = getComputedStyle(el);
      const lamp = getComputedStyle(el.querySelector('.tool-activity'));
      const labels = [...el.querySelectorAll('.tool-verb, .tool-target, .tool-title')].map(node => {
        const style = getComputedStyle(node);
        return [style.animationName, style.backgroundClip, style.backgroundImage, style.color];
      });
      return { frame: [el.offsetHeight, row.borderTopWidth, row.backgroundColor, row.backgroundImage,
        getComputedStyle(el, '::after').content, lamp.display !== 'none', lamp.animationName], labels };
    });
    assert.deepEqual(frame, [34, '0px', 'rgba(0, 0, 0, 0)', 'none', 'none', true, reduced ? 'none' : 'omp-tool-pulse']);
    assert.ok(labels.length);
    for (const [animation, clip, image, color] of labels) {
      if (reduced) {
        assert.equal(animation, 'none');
        assert.equal(image, 'none');
        assert.notEqual(color, 'rgba(0, 0, 0, 0)');
      } else {
        assert.equal(animation, 'omp-tool-sweep');
        assert.equal(clip, 'text');
        assert.equal(color, 'rgba(0, 0, 0, 0)');
        assert.match(image, /linear-gradient/);
      }
    }
  }
  await inspect(false);
  // 取光带穿过目标或意图文字中部的一帧，不改写动画时钟。
  await page.waitForFunction(el => {
    const label = el.querySelector('.tool-target, .tool-title') ?? el.querySelector('.tool-verb');
    const x = parseFloat(getComputedStyle(label).backgroundPositionX);
    const bounds = el.getBoundingClientRect();
    const area = el.closest('.stream-scroll').getBoundingClientRect();
    return bounds.top >= area.top && bounds.bottom <= area.bottom && x > 35 && x < 65;
  }, await summary.elementHandle(), { timeout: 2000 });
  await shot(name, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await inspect(true);
  if (reducedShot) await shot(reducedShot);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

/** 结算、失败或停止后，原有行可以回看，但不能继续播放。 */
export async function checkSettled(turn) {
  assert.equal(await turn.locator('.omp-think-dots, .tool-row[data-state=running], .desktop-markdown[data-streaming]').count(), 0);
  assert.deepEqual(await turn.evaluate(el => el.getAnimations({ subtree: true })
    .filter(a => a.effect.getTiming().iterations === Infinity).map(a => a.animationName)), []);
}

/** 用回环网页控制读取时长，覆盖与命令行具有不同结构的 Read 按钮。 */
export async function readFrames(win, provider) {
  const { page, app, shot } = win;
  const turn = page.locator('.stream-turn[data-latest]');
  const ready = Promise.withResolvers();
  const server = createServer(async (_req, res) => {
    await ready.promise;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('发布记录：支持多轮对话，文件变更可以按行查看。');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) =>
    BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
  try {
    provider.queue.push({ parts: ['我会先读取发布记录，再核对其中的功能变更。'],
      tool: 'read', intent: '查看发布记录', args: { path: `http://127.0.0.1:${server.address().port}/release.txt:raw` } },
    { parts: ['发布记录提到了多轮对话和文件变更预览。'],
      tool: 'bash', intent: '核对文档目录', args: { command: 'pwd; sleep 5' } });
    // 上一场景滚到了历史首轮。先恢复跟随，避免只测到视口外的工具行。
    await page.locator('.stream-scroll').press(lastMessage);
    await page.locator('.stream-bottom').waitFor({ state: 'hidden' });
    await send(page, '请帮我核对最新的发布记录，整理主要变更。');
    const read = turn.locator('.tool-row[data-state=running][data-tool=read]:visible');
    await read.waitFor();
    await checkRunning(win, read, 'read-dark');
    await page.locator('#themeToggleBtn').click();
    await page.locator('html[data-theme=light]').waitFor();
    await resize(680, 600);
    await page.waitForFunction(() => innerWidth === 680);
    await checkRunning(win, read, 'read-light-narrow', 'read-reduced');
    ready.resolve();
    const command = turn.locator('.tool-row[data-state=running][data-tool=bash]:visible');
    await command.waitFor();
    await checkRunning(win, command, 'running-light-narrow');
    assert.ok(await turn.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.locator('#sendChatBtn[data-action=stop]').click();
    await settled(page, '已停止');
    await checkSettled(turn);
    await shot('tool-stopped-light');
    await page.locator('#themeToggleBtn').click();
    await resize(1280, 800);
  } finally {
    ready.resolve();
    server.closeAllConnections();
    server.close();
  }
}

/** 仅在主进程内保存可还原的剪贴板快照；文件和未知格式不写入、不计为通过。 */
export async function withClipboardRestore(app, samples, run) {
  const handle = await app.evaluateHandle(async ({ clipboard, ClipboardItem }, list) => {
    // 空剪贴板在 Electron 中可能返回不含任何类型的占位项，先过滤后再检查可还原性。
    const items = (await clipboard.read()).filter(item => item.types.length > 0);
    // 只处理空剪贴板或纯文本，保留 Chromium 选区复制附带的来源标记。
    const restorableTypes = new Set(['text/plain',
      'electron application/osclipboard;format="Chromium internal source URL"',
      'electron application/osclipboard;format="Chromium internal source RFH token"']);
    if (items.length > 1 || items.some(item => !item.types.includes('text/plain') ||
      item.types.some(type => !restorableTypes.has(type)))) return null;
    // read 返回只读项，必须在操作前取出各格式并构造可写项。
    const backup = [];
    for (const item of items) {
      const values = {};
      for (const type of item.types) values[type] = await item.getType(type);
      backup.push(new ClipboardItem(values));
    }
    return async () => {
      if (!list.includes((await clipboard.readText()).replaceAll('\r\n', '\n'))) return;
      if (!backup.length) clipboard.clear();
      else await clipboard.write(backup);
    };
  }, samples);
  try {
    if (!(await handle.evaluate(fn => Boolean(fn)))) {
      throw new Error('系统剪贴板包含无法安全还原的格式，未执行复制验收');
    }
    return await run();
  } finally {
    await handle.evaluate(fn => fn?.());
    await handle.dispose();
  }
}

/** 检查真实复制按钮直接经主进程写入系统剪贴板，不弹出手动复制弹窗。 */
export async function checkCopy({ page, app }, kind, expected) {
  const button = page.locator(`.stream-turn[data-latest] [data-copy=${kind}]`).first();
  await button.click();
  await button.and(page.locator('[data-feedback=ok]')).waitFor();
  assert.equal(await page.getByLabel('待复制的原文').count(), 0, `${kind} 不应降级弹出手动复制`);
  assert.ok(await app.evaluate(async ({ clipboard }, text) => (await clipboard.readText()).replaceAll('\r\n', '\n') === text, expected),
    `${kind} 剪贴板与原文不符`);
  console.log(`已核对系统剪贴板：${kind}`);
}


/** 同一轮正文跨过真实读取调用，整轮复制保留原始 Markdown，代码复制不含围栏。 */
export async function checkReply(win, parts) {
  const turn = win.page.locator('.stream-turn[data-latest]');
  await checkSettled(turn);
  assert.equal(await turn.locator('.stream-prose img, .stream-prose b').count(), 0);
  assert.equal(await turn.locator('.stream-footer').count(), 1);
  await turn.locator('.stream-snippet .desktop-syntax-token').first().waitFor();
  assert.equal(await turn.locator('.stream-snippet code').textContent(), 'const answer = 42;');
  const reply = '开始核对。\n\n' + parts.join('');
  const code = 'const answer = 42;';
  await withClipboardRestore(win.app, [reply, code], async () => {
    await checkCopy(win, 'reply', reply);
    await checkCopy(win, 'code', code);
  });
}


/** 逐块递送 Markdown，覆盖光标移位、重复绘制、围栏禁复制和停止。 */
export async function markdownFrames(win, provider) {
  const { page, shot } = win;
  const turn = page.locator('.stream-turn[data-latest]');
  const prose = turn.locator('.desktop-markdown[data-streaming]');
  const wait = Promise.withResolvers();
  const steps = [
    ['## 目录检查结果', 'h2', 'H2'],
    ['\n\n已核对本地环境和项目目录，两个检查项均已通过。', 'p', 'P'],
    ['\n\n- 运行环境正常\n- 工作目录可访问', 'ul li:last-child', 'LI'],
    ['\n\n> 复核时请使用同一工作目录。', 'blockquote p', 'P'],
    ['\n\n```ts\nconst ready = true;', '.stream-snippet', null],
    ['\n```\n\n| 检查项 | 状态 |\n| --- | --- |\n| 目录 | 正常 |', '.stream-table', null],
    ['\n\n下一步可以运行项目测试。', 'p:last-child', 'P'],
  ];
  const gates = steps.map(() => Promise.withResolvers());
  provider.queue.push({ waitFor: wait.promise, parts: gates.map(g => g.promise), hold: true });
  await send(page, '把目录检查结果整理成一份简短说明，列出复核步骤。');
  const waiting = turn.locator('.stream-waiting');
  await checkTitleMotion(waiting, { active: true });
  await shot('waiting');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkTitleMotion(waiting, { active: true, reduced: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  wait.resolve();
  // 只观测计算后的空内容伪元素，不能让两个重叠光标或围栏外的光标漏检。
  const carets = () => prose.evaluate(el => [...el.querySelectorAll('*')].flatMap(node => {
    const style = getComputedStyle(node, '::after');
    return style.content === '""' && style.backgroundImage.includes('linear-gradient')
      ? [[node.tagName, style.animationName, style.width, style.height]] : [];
  }));
  for (const [i, [text, selector, target]] of steps.entries()) {
    gates[i].resolve(text);
    await prose.locator(`:scope > div > ${selector}`).waitFor();
    assert.deepEqual(await carets(), target ? [[target, 'omp-caret-blink', '7px', '15px']] : []);
    assert.equal(await turn.locator('.omp-think-dots, .stream-footer, .stream-duration').count(), 0);
    if (selector === '.stream-snippet') assert.equal(await prose.locator('[data-copy=code]').count(), 0);
    if (target === 'LI') {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.deepEqual(await carets(), [['LI', 'none', '7px', '15px']]);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  }
  for (const theme of ['dark', 'light']) {
    if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
    await page.locator(`html[data-theme=${theme}]`).waitFor();
    assert.ok(await prose.evaluate(el => el.scrollWidth <= el.clientWidth));
    // 从暗到亮的边界取帧，避免切主题时刚好拍到光标熄灭的半周期。
    const tail = await prose.locator(':scope > div > p:last-child').elementHandle();
    await page.waitForFunction(el => Number(getComputedStyle(el, '::after').opacity) < .5, tail);
    await page.waitForFunction(el => Number(getComputedStyle(el, '::after').opacity) > .9, tail);
    await shot(`streaming-${theme}`, true);
  }
  await page.locator('#sendChatBtn[data-action=stop]').click();
  await settled(page, '已停止');
  await checkSettled(turn);
  await shot('streaming-stopped');
}
