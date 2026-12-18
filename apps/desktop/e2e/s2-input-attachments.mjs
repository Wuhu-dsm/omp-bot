/** 隔离文件与页面本地 ClipboardEvent 走正式输入器；从不读写用户系统剪贴板。 */
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { check } from './s2-profile.mjs';
import { button, cold, mainInput, networkSnapshot, observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { narrow, resize, wide } from './s2-overview-fixture.mjs';
import { safeCopy } from './s2-magic-editor.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
const readyFiles = ['对照表.csv', '输入规则.md', '数据样本.json', '界面片段.ts', '校验片段.txt', '备注片段.txt'];
const picture = '隔离示例.png';
const about = '目录简介.txt';
const branch = '更深一层';
const selected = '选中记录.md';
const omitted = '不选记录.md';
const row = page => page.locator('[data-input-attachments]');
const cards = page => row(page).locator('[data-input-asset]');
const card = (page, name) => row(page).locator(`[data-asset-name=${JSON.stringify(name)}]`);
const pastedText = page => row(page).locator('[data-input-asset=paste]');
const menu = page => page.locator('[data-input-paste-menu]');
const assets = page => row(page).locator('[data-input-attachment-scroll]');

async function prepare(ctx) {
  const nested = join(ctx.nested, branch);
  await mkdir(nested, { recursive: true });
  await Promise.all([...readyFiles.map(name => writeFile(join(ctx.workspace, name), '隔离验收文件\n')),
    writeFile(join(ctx.workspace, picture), Buffer.from(png, 'base64')),
    writeFile(join(ctx.nested, about), '目录首层\n'), writeFile(join(nested, selected), '选择此条\n'),
    writeFile(join(nested, omitted), '不要选择\n')]);
}

/** 操作正式文件选择入口；仅将隔离夹具文件交给 Chromium 文件选择器。 */
async function chooseFiles(ctx, paths) {
  const { page } = ctx;
  await button(page, '添加附件').click();
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: '选择文件', exact: true }).click();
  await (await choosing).setFiles(paths);
}

/** CDP 提供真实隔离目录，不借页面脚本伪造 File 对象或绕过 preload 授权。 */
async function dragPath(ctx, path) {
  const field = mainInput(ctx.page);
  const box = await field.boundingBox();
  check(box, '目录拖放没有可见输入目标');
  const cdp = await ctx.page.context().newCDPSession(ctx.page);
  const payload = { x: box.x + box.width / 2, y: box.y + box.height / 2,
    data: { items: [], files: [path], dragOperationsMask: 1 } };
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...payload });
  } finally { await cdp.detach(); }
}

async function paste(field, data) {
  await field.focus();
  const prevented = await field.evaluate((el, entries) => {
    const clipboardData = new DataTransfer();
    for (const [type, text] of entries) clipboardData.setData(type, text);
    return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, Object.entries(data));
  check(prevented, '验收剪贴事件未经过真实输入器安全门');
}

async function layout(ctx) {
  const { page } = ctx;
  await chooseFiles(ctx, [picture, ...readyFiles].map(name => join(ctx.workspace, name)));
  await observed(ctx, async () => await cards(page).count() === readyFiles.length + 1, '正式文件选择未把所有夹具放入附件条');
  const thumb = card(page, picture);
  await observed(ctx, () => thumb.locator('img').evaluate(img => img.complete && img.naturalWidth > 0), '可信图片缩略图不可见');
  const opener = thumb.getByRole('button', { name: `预览图片 ${picture}`, exact: true });
  await opener.click();
  const photo = page.getByRole('dialog', { name: picture, exact: true });
  const originalFocused = () => opener.evaluate(node => document.activeElement === node);
  await observed(ctx, () => photo.locator('img').evaluate(img => img.complete && img.naturalWidth > 0), '完整图片不可见');
  await page.keyboard.press('Escape');
  await photo.waitFor({ state: 'hidden' });
  await observed(ctx, originalFocused, '按 Escape 关闭图片没有恢复原卡片焦点', 1500);
  // 用当前焦点直接再打开；不得借定位器的 press() 重新聚焦卡片。
  await page.keyboard.press('Enter');
  await photo.waitFor();
  await photo.getByRole('button', { name: '关闭', exact: true }).click();
  await photo.waitFor({ state: 'hidden' });
  await observed(ctx, originalFocused, '点击关闭图片没有恢复原卡片焦点', 1500);

  await resize(ctx, narrow);
  await observed(ctx, () => page.evaluate(() => innerWidth <= 630), '未进入实际窄窗');
  const rail = assets(page);
  const previous = button(row(page), '上一页附件');
  const next = button(row(page), '下一页附件');
  await next.waitFor();
  check(!await previous.isVisible(), '第一页显示了无效的向前箭头');
  const geometry = await rail.evaluate(node => ({
    bar: getComputedStyle(node).scrollbarWidth, overflowing: node.scrollWidth > node.clientWidth,
    cards: Array.from(node.querySelectorAll('[data-input-asset]'), card => {
      const rect = card.getBoundingClientRect();
      return [rect.top, rect.height, rect.width, card.querySelector('.cp-attach-glyph')?.getBoundingClientRect().width];
    }),
    border: getComputedStyle(node.parentElement).borderBottomWidth,
    windowFits: document.documentElement.scrollWidth <= innerWidth,
  }));
  check(geometry.bar === 'none' && geometry.overflowing && geometry.windowFits && geometry.border === '1px' &&
    geometry.cards.every(([top, height]) => top === geometry.cards[0][0] && height === 40) &&
    geometry.cards[0][2] === 40 && geometry.cards.slice(1).every(item => item[3] === 28), '窄窗附件不是单行 40 像素轨道、有分隔或文件图标尺寸错误');
  await ctx.shot('input-attachments-narrow-first');
  await next.click();
  await observed(ctx, () => rail.evaluate(node => node.scrollLeft >= node.clientWidth - 1), '附件箭头未按一页推进');
  await previous.waitFor();
  await rail.press('End');
  await next.waitFor({ state: 'hidden' });
  await rail.press('ArrowLeft');
  await next.waitFor();
  await rail.press('Home');
  await previous.waitFor({ state: 'hidden' });
  check(await button(page, '发送').isVisible(), '附件翻页挤走了原位发送键');

  const theme = page.locator('#themeToggleBtn');
  const initial = await page.locator('html').getAttribute('data-theme');
  for (const name of [initial, initial === 'dark' ? 'light' : 'dark']) {
    if (name !== initial) await theme.click();
    await page.locator(`html[data-theme=${name}]`).waitFor();
    check(await card(page, readyFiles[0]).isVisible() && await next.isVisible(), '切换主题丢失窄窗附件和翻页');
    await ctx.shot(`input-attachments-narrow-${name}`);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check(await rail.evaluate(node => getComputedStyle(node).scrollBehavior === 'auto'), '减少动态后仍平滑滚动附件');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await resize(ctx, wide);
  await observed(ctx, () => page.evaluate(() => innerWidth >= 1000), '未恢复正式宽窗');

  await thumb.hover();
  const remove = button(thumb, `移除 ${picture}`);
  await observed(ctx, () => remove.evaluate(node => getComputedStyle(node).opacity === '1'), '鼠标悬浮没有显示移除控件');
  await remove.press('Enter');
  await thumb.waitFor({ state: 'detached' });
}

async function directory(ctx) {
  const { page, nested } = ctx;
  const name = basename(nested);
  await dragPath(ctx, nested);
  const folderCard = card(page, name);
  await folderCard.getByText('文件夹 · 路径引用', { exact: true }).waitFor();
  const open = button(folderCard, `展开文件夹 ${name}`);
  const dialog = page.getByRole('dialog', { name, exact: true });
  await open.click();
  await dialog.getByRole('checkbox', { name: about, exact: true }).waitFor();
  check(await dialog.getByRole('checkbox', { name: selected, exact: true }).count() === 0, '目录没有逐层浏览而是递归列出');
  await button(dialog, '保留目录路径').click();
  await folderCard.waitFor();
  await open.click();
  await dialog.getByRole('checkbox', { name: about, exact: true }).check();
  await button(dialog, branch).click();
  await dialog.getByRole('checkbox', { name: selected, exact: true }).check();
  check(!await dialog.getByRole('checkbox', { name: omitted, exact: true }).isChecked(), '未选目录文件被隐式勾选');
  await ctx.shot('input-attachments-folder-selection');
  await button(dialog, '添加选中的 2 个文件').click();
  await card(page, selected).waitFor();
  await card(page, about).waitFor();
  check(await folderCard.count() === 0 && await card(page, omitted).count() === 0, '目录路径没有被明确勾选的文件替换');
}

/** 只给隔离主项目写入原生设置；对照项目从同一隔离用户配置继承默认值。 */
async function preparePasteThreshold({ workspace }) {
  const config = join(workspace, '.omp');
  await mkdir(config);
  await writeFile(join(config, 'config.yml'), JSON.stringify({ paste: { largeMenuThreshold: 0 } }));
}

async function pasteThreshold(ctx) {
  const { page } = ctx;
  ctx.phase('离屏粘贴菜单门槛');
  const silent = networkSnapshot(ctx);
  const field = mainInput(page);
  const folded = pastedText(page);
  const trigger = button(folded, '粘贴文本，选择处理方式');
  const options = menu(page);
  const item = name => options.getByRole('menuitem', { name, exact: true });
  const value = expected => observed(ctx, async () => await field.inputValue() === expected, '粘贴正文和预期原文不同');
  const hundred = ' 首行\n' + '段\t内容\n'.repeat(98) + '末行 ';
  const themes = ['dark', 'light'];
  const theme = page.locator('html');
  async function useTheme(name) {
    if (await theme.getAttribute('data-theme') !== name) await button(page, '切换主题').click();
    await page.locator(`html[data-theme=${name}]`).waitFor();
  }
  async function pasteText(text) {
    await field.fill('');
    await paste(field, { 'text/plain': text });
  }
  async function checkFoldedOnly(message) {
    await trigger.waitFor();
    check(await folded.getAttribute('data-input-mode') === 'inline' && await field.inputValue() === '' &&
      await trigger.getAttribute('aria-expanded') === 'false' && !await options.isVisible(), message);
  }
  async function wrapAndRestore(expected) {
    await trigger.click();
    await item('包裹为 XML').click();
    check(await folded.getAttribute('data-input-mode') === 'xml', '无法手动选择 XML 包裹');
    await trigger.click();
    await item('还原为可编辑文本').click();
    await value(expected);
    await folded.waitFor({ state: 'detached' });
  }

  await page.locator('#projectTrigger').getByText(basename(ctx.workspace), { exact: true }).waitFor();
  await pasteText(hundred);
  for (const name of themes) {
    await useTheme(name);
    await checkFoldedOnly('阈值为零时应保留折叠卡、且不自动打开菜单');
    await ctx.shot(`input-attachments-paste-off-${name}`);
  }
  await wrapAndRestore(hundred);

  await button(page, `在${basename(ctx.other)}中新建会话`).click();
  await page.locator('#projectTrigger').getByText(basename(ctx.other), { exact: true }).waitFor();
  check(await field.inputValue() === '' && !await folded.count(), '切换到默认项目后仍显示零阈值项目的草稿');
  const ten = '界\r\n'.repeat(9) + '末';
  for (const text of [ten, '字'.repeat(1000)]) {
    await pasteText(text);
    await value(text.replaceAll('\r\n', '\n'));
    check(!await folded.count() && !await options.isVisible(), '未超过折叠门槛的正文被折叠或弹出菜单');
  }
  for (const [label, text] of [['十一行', '界\r\n'.repeat(10) + '末'],
    ['一千零一个字符的单行', '字'.repeat(1001)], ['九十九行', '段\n'.repeat(98) + '末']]) {
    await pasteText(text);
    await checkFoldedOnly(`${label}应只折叠，不自动打开菜单`);
    await button(folded, '移除折叠文本').press('Enter');
    await folded.waitFor({ state: 'detached' });
  }
  for (const name of themes) {
    await useTheme(name);
    await pasteText(hundred);
    await options.waitFor();
    await ctx.shot(`input-attachments-paste-default-${name}`);
    await item('取消').click();
    await options.waitFor({ state: 'hidden' });
    await checkFoldedOnly('取消菜单不能丢弃折叠内容或展开正文');
    await wrapAndRestore(hundred);
  }
  silent();
  check(!ctx.win.pids.size, '验收粘贴门槛不应启动会话 Worker');
  ctx.passed('真实隔离项目设置从零切到默认：折叠边界、手动选择、取消原文无损、双主题、零模型出站');
}

async function clipboard(ctx) {
  const { page } = ctx;
  const field = mainInput(page);
  const folded = pastedText(page);
  const plain = text => paste(field, { 'text/plain': text });
  const value = expected => observed(ctx, async () => await field.inputValue() === expected, '粘贴后的可编辑选区或正文不正确');
  await field.fill('始替尾');
  await field.press('Home');
  await field.press('ArrowRight');
  await field.press('Shift+ArrowRight');
  await plain('加入');
  await value('始加入尾');
  await field.press('Control+a');
  await safeCopy(page, field, '始加入尾');
  await field.press('Control+z');
  await value('始替尾');

  await field.fill('');
  await paste(field, { 'text/html': `<p>页面本地图片</p><img src="data:image/png;base64,${png}" alt="隔离图">` });
  const image = row(page).locator('[data-input-asset=image] img');
  await observed(ctx, () => image.evaluate(node => node.complete && node.naturalWidth > 0), 'HTML 内联图片未恢复为真实附件');
  check((await field.inputValue()).includes('页面本地图片'), 'HTML 可读内容未保留');

  await field.fill('');
  await paste(field, {
    'text/plain': '此内容仅为纯文本后备',
    'application/x-omp-richtext': JSON.stringify({ v: 1, parts: ['原生富文本', { type: 'image', n: 1 }] }),
    'text/html': `<div style="white-space: pre-wrap">原生富文本<img src="data:image/png;base64,${png}" data-omp-atom="{&quot;type&quot;:&quot;image&quot;,&quot;n&quot;:1}" alt=""></div>`,
  });
  await value('原生富文本▧\u00a0#1');
  await observed(ctx, async () => await image.count() === 1, 'OMP 附件未恢复或前一次已移除的图片仍在');

  const fake = 'abcdefghijklmnopqrstuvwxyz1234567890';
  const sensitive = `Authorization: Bearer ${fake}`;
  const notice = page.getByRole('dialog', { name: '粘贴内容可能含有秘密', exact: true });
  await field.fill('保留原本正文');
  await plain(sensitive);
  await notice.waitFor();
  check(!((await notice.innerText()).includes(fake)) && await field.inputValue() === '保留原本正文', '确认之前疑似秘密进入提示或正文');
  await ctx.shot('input-attachments-privacy');
  await button(notice, '取消').click();
  await notice.waitFor({ state: 'detached' });
  check(await field.inputValue() === '保留原本正文' && !await folded.count(), '取消后疑似秘密进入草稿');
  await field.press('Control+a');
  await plain(sensitive);
  await button(notice, '粘贴脱敏文本').click();
  await observed(ctx, async () => (await field.inputValue()).includes('[REDACTED]'), '明确确认后没有插入脱敏标记');
  check(!(await field.inputValue()).includes(fake), '确认后正文仍含疑似秘密');
}

async function interact(ctx) {
  const { page } = ctx;
  ctx.phase('离屏附件与粘贴');
  await mainInput(page).waitFor();
  const silent = networkSnapshot(ctx);
  await layout(ctx);
  await directory(ctx);
  await clipboard(ctx);
  await button(page, `在${basename(ctx.other)}中新建会话`).click();
  await page.locator('#projectTrigger').getByText(basename(ctx.other), { exact: true }).waitFor();
  check(await cards(page).count() === 0 && await mainInput(page).inputValue() === '' && !ctx.win.pids.size,
    '切换工作区后附件、粘贴正文或 Worker 状态串入对照项目');
  silent();
  ctx.passed('离屏双主题窄窗、原生选取与拖放、目录分层选择、图片预览、附件翻页、原生选区和脱敏取消');
}

const sendName = marks => `文本引用-${marks.file}.txt`;
async function sendCase(ctx) {
  const { page, workspace, marks } = ctx;
  ctx.phase('发送前后附件保存与冷读');
  await pane(ctx);
  const silent = networkSnapshot(ctx);
  const name = sendName(marks);
  await chooseFiles(ctx, [join(workspace, name)]);
  await card(page, name).waitFor();
  const draft = `这是临时附件验收，请直接回复“已收到”，不要调用工具或读取文件内容。标记：${marks.draft}`;
  await mainInput(page).fill(draft);
  silent();
  await ctx.shot('input-attachments-before-send');
  const run = await turn(ctx, draft);
  const hot = page.locator('.stream-turn').filter({ has: page.locator('.stream-user').filter({ hasText: marks.draft }) });
  await hot.locator('[data-input-asset=file]').getByText(name, { exact: true }).waitFor();
  await run.done();
  check(await cards(page).count() === 0 && await mainInput(page).inputValue() === '' &&
    ctx.requests.length === 1 && ctx.requests[0].user.includes('draft') && ctx.requests[0].user.includes('file'),
  '发送没有清空本次草稿，或真实模型未收到正文和路径引用');
  await ctx.shot('input-attachments-after-send');
  const replay = await cold(ctx, marks.draft, await sessionFile(ctx, run));
  await replay.turn.locator('[data-input-asset=file]').getByText(name, { exact: true }).waitFor();
  await replay.unchanged();
  await ctx.shot('input-attachments-cold');
  ctx.passed('真实单轮出站含选中文件引用，发送前后和冷读显示同一附件，草稿已清空');
}

export const scenarios = {
  'input-attachments': { budget: 0, offline: true, window: wide, prepare, run: interact },
  'input-attachments-paste-threshold': { budget: 0, offline: true, window: wide, prepare: preparePasteThreshold, run: pasteThreshold },
  'input-attachments-send': { marks: ['draft', 'file'], budget: 1, window: wide,
    prepare: ctx => writeFile(join(ctx.workspace, sendName(ctx.marks)), '仅使用路径的隔离夹具\n'), run: sendCase },
};
