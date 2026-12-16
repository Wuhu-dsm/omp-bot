/** 离屏验证原生编辑、输入法、鼠标、主题和冷目录；不触及系统剪贴板。 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, mainInput, networkSnapshot, observed } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { allWords, enabled, limits, paint, rich } from './s2-magic-turns.mjs';

const preview = field => field.locator('..').locator('[data-magic-preview]');
const word = (root, name) => root.locator(`[data-magic-word=${JSON.stringify(name)}]`).first();
const draft = field => field.evaluate(el => ({ value: el.value, selection: [el.selectionStart, el.selectionEnd], scroll: el.scrollTop }));
const fullPaint = ['ultrathink', ...allWords];

/** 从真实控件新建草稿，不激活任何 Worker。 */
async function project(page, name) {
  await button(page, name === '不选项目' ? '新建临时会话' : `在${name}中新建会话`).click();
  await page.locator('#projectTrigger').getByText(name, { exact: true }).waitFor();
  await page.locator('#welcomeInput:focus').waitFor();
}

/** 监听本次浏览器复制事件并取消真实系统写入，仅取原生选区，不写页面状态。 */
export async function safeCopy(page, surface, expected) {
  const pending = await surface.evaluateHandle(el => {
    let value;
    const copy = event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      value = el instanceof HTMLTextAreaElement ? el.value.slice(el.selectionStart, el.selectionEnd) : document.getSelection()?.toString();
    };
    window.addEventListener('copy', copy, { capture: true, once: true });
    return { result: () => value, release: () => window.removeEventListener('copy', copy, true) };
  });
  try {
    await page.keyboard.press('Control+c');
    check(await pending.evaluate(observer => observer.result()) === expected, '复制的原生选择不是唯一原文');
  } finally {
    await pending.evaluate(observer => observer.release());
    await pending.dispose();
  }
}

/** 以鼠标拖选真实历史气泡：只从范围取坐标，不通过脚本设置 Selection。 */
export async function selectCopyBubble(page, bubble, expected) {
  await bubble.scrollIntoViewIfNeeded();
  const endpoints = await bubble.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const first = walker.nextNode();
    let last = first;
    while (walker.nextNode()) last = walker.currentNode;
    const range = el.ownerDocument.createRange();
    range.setStart(first, 0);
    range.setEnd(first, 1);
    const head = range.getBoundingClientRect();
    range.setStart(last, last.length - 1);
    range.setEnd(last, last.length);
    const tail = range.getBoundingClientRect();
    return { head: [head.left + head.width * .18, head.y + head.height / 2],
      tail: [tail.right - tail.width * .18, tail.y + tail.height / 2] };
  });
  await page.mouse.move(...endpoints.head);
  await page.mouse.down();
  await page.mouse.move(...endpoints.tail, { steps: 12 });
  await page.mouse.up();
  check(await bubble.evaluate(el => el.ownerDocument.getSelection()?.toString()) === expected,
    '鼠标无法逐字选中真实气泡的单份完整原文');
  await safeCopy(page, bubble, expected);
}

/** 页面本地粘贴仅携带验收文字，经正规解码和原生编辑，不调用宿主剪贴板。 */
async function safePaste(ctx, field, text) {
  const accepted = await field.evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  check(!accepted, '粘贴绕过了入稿前的秘密检查');
  await observed(ctx, async () => await field.inputValue() === text, '普通粘贴未逐字进入原生输入');
}

async function motion(ctx, field) {
  const { page } = ctx;
  const ink = preview(field);
  const first = word(ink, 'ultrathink');
  const css = () => first.evaluate(el => {
    const style = getComputedStyle(el);
    return { clip: style.backgroundClip, gradient: style.backgroundImage, position: style.backgroundPositionX,
      play: style.animationPlayState, duration: style.animationDuration, animation: style.animationName };
  });
  const theme = requested => page.locator(`html[data-theme=${requested}]`);
  const gradients = [];
  for (const name of ['light', 'dark']) {
    if (!await theme(name).count()) await page.locator('#themeToggleBtn').click();
    await theme(name).waitFor();
    const initial = await observed(ctx, async () => {
      const style = await css();
      return style.play === 'running' && style;
    }, '可见原词未启动流光', 3000);
    check(initial.clip === 'text' && initial.duration === '1.8s' && initial.gradient.includes('linear-gradient'),
      '流光没有在原词字形内按规定周期绘制');
    gradients.push(initial.gradient);
    await ctx.shot(`magic-${name}-phase-a`, true);
    await observed(ctx, async () => (await css()).position !== initial.position, '同一主题没有流光相位变化', 3000);
    await ctx.shot(`magic-${name}-phase-b`, true);
  }
  check(gradients[0] !== gradients[1], '双主题使用相同字形亮度配色');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await observed(ctx, async () => {
    const style = await css();
    const media = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    ctx.report.reducedMotion = { media, play: style.play, animation: style.animation, staticGradient: style.gradient.startsWith('linear-gradient') };
    return media && style.play === 'paused' && style.animation === 'none' && style.gradient.startsWith('linear-gradient');
  }, '减少动态未保留静态字形渐变', 3000);
  await ctx.shot('magic-reduced-motion');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

async function editor(ctx) {
  const { page, win } = ctx;
  const silent = networkSnapshot(ctx);
  const field = mainInput(page);
  const cdp = await page.context().newCDPSession(page);
  try {
    await project(page, '主项目');
    await field.fill('ultrathin');
    check(!(await preview(field).count()), '不完整输入被着色');
    await field.press('End');
    await field.press('k');
    await paint(ctx, preview(field), ['ultrathink']);
    check(await field.inputValue() === 'ultrathink', '完成原词修改了原生输入值');
    await field.press('Backspace');
    await preview(field).waitFor({ state: 'detached' });
    await field.press('k');
    await field.press('Shift+Enter');
    await cdp.send('Input.imeSetComposition', { text: '请', selectionStart: 1, selectionEnd: 1 });
    await preview(field).waitFor({ state: 'hidden' });
    await ctx.shot('magic-composing');
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.insertText', { text: '请' });
    await preview(field).waitFor();
    check(await field.inputValue() === 'ultrathink\n请' && !win.pids.size, '组字确认误发送、吞换行或改写正文');

    await field.fill(rich);
    const ink = preview(field);
    await paint(ctx, ink, fullPaint);
    check(await ink.getAttribute('aria-hidden') === 'true' && await ink.getAttribute('inert') !== null,
      '覆盖层进入了辅助技术或键盘输入');
    const click = await word(ink, 'ultrathink').boundingBox();
    check(click && click.width > 0, '原词没有可见字形坐标');
    await page.mouse.click(click.x + click.width / 2, click.y + click.height / 2);
    const point = await draft(field);
    check(point.selection[0] > rich.indexOf('ultrathink') && point.selection[0] < rich.indexOf('ultrathink') + 10 &&
      await field.evaluate(el => document.activeElement === el), '点击字形未移动原生光标');
    await field.press('Control+a');
    await ink.waitFor({ state: 'hidden' });
    await ctx.shot('magic-native-selection');
    await safeCopy(page, field, rich);
    await field.press('End');
    await ink.waitFor();
    await motion(ctx, field);

    const ordinary = 'ultrathink\n原生撤销与重做';
    await field.press('Control+a');
    await safePaste(ctx, field, ordinary);
    await field.press('Control+z');
    check(await field.inputValue() === rich, '原生撤销不能复原粘贴前草稿');
    await field.press('Control+y');
    check(await field.inputValue() === ordinary, '原生重做不能恢复普通粘贴');
    const extended = `ultrathink\n${Array.from({ length: 75 }, (_, i) => `混排段 ${i + 1} · ${'中文及文本 '.repeat(12)}`).join('\n')}\nchillax`;
    await field.fill(extended);
    check(await field.inputValue() === extended, '多行编辑未逐字进入原生输入');
    // 长正文单独验证输入镜像，折叠粘贴由输入附件场景覆盖。
    await field.press('Control+Home');
    await observed(ctx, () => field.evaluate(el => el.selectionStart === 0 && el.selectionEnd === 0 &&
      el.scrollTop < el.clientHeight && el.scrollHeight > el.clientHeight),
    '长文本未在原生 textarea 中形成可滚动正文，或未能返回稿首', 3000);
    await field.press('Control+End');
    await observed(ctx, () => field.evaluate(el => el.selectionStart === el.value.length && el.selectionEnd === el.value.length &&
      el.scrollTop > 0), '长文本没有触发 textarea 原生滚动', 3000);
    await paint(ctx, ink, ['ultrathink', 'chillax']);
    await observed(ctx, () => ink.evaluate(el => {
      const first = el.querySelector('[data-magic-word=ultrathink]');
      const last = el.querySelector('[data-magic-word=chillax]');
      const field = el.parentElement.querySelector('textarea');
      const rect = el.getBoundingClientRect(), original = field.getBoundingClientRect();
      const offset = new DOMMatrixReadOnly(getComputedStyle(el.firstElementChild).transform);
      return getComputedStyle(first).animationPlayState === 'paused' && getComputedStyle(last).animationPlayState === 'running' &&
        Math.abs(rect.x - (original.x + field.clientLeft)) < 1 && Math.abs(rect.y - (original.y + field.clientTop)) < 1 &&
        Math.abs(rect.width - field.clientWidth) < 1 && Math.abs(offset.f + field.scrollTop) < 1;
    }), '离屏词未停止或镜像与原生 textarea 视口错行', 4000);
    await ctx.shot('magic-editor-scrolled');
    await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(760, 650));
    await observed(ctx, () => page.evaluate(() => innerWidth <= 780), '未进入真实窄窗', 3000);
    check(await field.inputValue() === extended && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      '窄窗重排丢失原文或出现横向溢出');
    await ctx.shot('magic-editor-narrow');
    check(!win.pids.size && (await page.evaluate(() => window.ompDesktop.host.listTabs())).length === 0,
      '未发送编辑或截图启动了会话或 Worker');
    silent();
    ctx.passed('原生组字、回车、选择、点击、页面本地复制/粘贴数据、撤销、长滚动、实际窄窗与双主题动效');
  } finally { await cdp.detach(); }
}

async function prepareProjects(ctx) {
  for (const [directory, magicKeywords] of [[ctx.workspace, { workflow: false }], [ctx.other, { enabled: false }]]) {
    const config = join(directory, '.omp');
    await mkdir(config);
    await writeFile(join(config, 'config.yml'), JSON.stringify({ magicKeywords }));
  }
}

async function projects(ctx) {
  const { page } = ctx;
  const field = mainInput(page);
  const silent = networkSnapshot(ctx);
  await project(page, '主项目');
  await field.fill(rich);
  await paint(ctx, preview(field), fullPaint.filter(name => name !== 'workflowz'));
  await field.press('Shift+ArrowLeft');
  const keep = await draft(field);
  check(keep.selection[1] > keep.selection[0], '未建立首项目草稿选区');
  await project(page, '对照项目');
  check(await field.inputValue() === '', '切到对照项目复用了上一项目的原文');
  await field.fill(`对照 ${rich}`);
  check(!await preview(field).count(), '关闭开关的项目仍渲染任何原词');
  await project(page, '不选项目');
  check(await field.inputValue() === '', '临时会话串用项目草稿');
  await field.fill(`独立 ${rich}`);
  await paint(ctx, preview(field), fullPaint);
  await ctx.shot('magic-scratch');
  await project(page, '主项目');
  check(JSON.stringify(await draft(field)) === JSON.stringify(keep), '项目切回未还原独立原文、选区或滚动');
  await preview(field).waitFor({ state: 'hidden' });
  await field.press('End');
  await paint(ctx, preview(field), fullPaint.filter(name => name !== 'workflowz'));
  await project(page, '对照项目');
  check(await field.inputValue() === `对照 ${rich}` && !await preview(field).count(), '切回总开关项目后草稿或原词目录串用');
  check(!ctx.win.pids.size && (await page.evaluate(() => window.ompDesktop.host.listTabs())).length === 0,
    '切换冷目录创建了标签或内核');
  silent();
  ctx.passed('项目逐词关闭、对照项目总开关、临时目录默认值、项目草稿和选区隔离，无供应商调用');
}

/** 离线场景使用同一正式窗口；回环禁止所有出站。 */
export const editors = {
  'magic-editor': { offline: true, budget: 0, magic: limits, settings: enabled,
    window: { initialSize: { width: 1320, height: 850 }, media: { reducedMotion: 'no-preference' } }, run: editor },
  'magic-projects': { offline: true, budget: 0, magic: limits, settings: enabled, prepare: prepareProjects, run: projects },
};
