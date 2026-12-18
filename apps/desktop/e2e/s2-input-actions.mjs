/** 正式离屏输入器：真实目录、原生按键、作用域隔离与上游边界。 */
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { slashCatalog } from '../src/renderer/composer/actions/catalog.ts';
import { button, cold, mainInput, networkSnapshot, observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { approveExact } from './s2-overview-fixture.mjs';
import { check } from './s2-profile.mjs';
import { theme } from './s2-tools-view.mjs';

const projectPath = '资料 目录/设计 甲.txt';
const otherPath = '对照 目录/设计 乙.txt';
const options = (page, kind) => page.locator(`[data-input-actions=${kind}]`).getByRole('option');
const focused = field => field.evaluate(el => document.activeElement === el);
const quiet = ctx => {
  const network = networkSnapshot(ctx);
  return async () => {
    ctx.observe();
    network();
    const count = await ctx.page.evaluate(async () => (await window.ompDesktop.host.listTabs()).length);
    check(count === 0 && !ctx.win.pids.size && !ctx.win.startups.length, '冷态输入操作登记或启动了会话');
  };
};

async function command(ctx, text) {
  const field = mainInput(ctx.page);
  await field.fill(text);
  await field.press('End');
  await field.press('Enter');
}

async function slash(ctx) {
  ctx.phase('锁定内置目录和桌面路由');
  const { page } = ctx;
  const field = mainInput(page);
  const none = quiet(ctx);
  await field.fill('/');
  await options(page, 'slash').first().waitFor();
  // input-slash.test.ts 已逐项核对原生注册表；这里核对实际窗口顺序、终端标记及全部别名检索。
  const rows = await options(page, 'slash').evaluateAll(items => items.map(({ dataset }) =>
    ({ name: dataset.slashName, tuiOnly: dataset.slashTui === 'true' })));
  check(rows.length === slashCatalog.length && rows.every(({ name, tuiOnly }, i) =>
    slashCatalog[i].name === name && slashCatalog[i].tuiOnly === tuiOnly), '窗口目录顺序或仅终端标记与锁定版不一致');
  await ctx.shot('input-slash-dark');
  await field.press('ArrowUp');
  check(await page.locator('[data-slash-name=quit]').getAttribute('aria-selected') === 'true' &&
    await field.getAttribute('aria-activedescendant') === await page.locator('[data-slash-name=quit]').getAttribute('id'),
  '上下键环绕或原生输入器的无障碍选项关联错误');
  await field.press('Escape');
  await page.locator('[data-input-actions]').waitFor({ state: 'detached' });
  check(await focused(field) && await field.inputValue() === '/', '关闭命令目录改变了正文或焦点');

  let aliases = 0;
  for (const entry of slashCatalog) for (const alias of entry.aliases) {
    await field.fill(`/${alias}`);
    await page.locator(`[data-slash-name="${entry.name}"]`).waitFor();
    aliases++;
  }
  await field.fill('/hot');
  await field.press('Tab');
  check(await field.inputValue() === '/hotkeys' && await focused(field), 'Tab 未完整补全命令并留在输入框');
  await field.press('Enter');
  await page.locator('[data-page=shortcuts][aria-current=page]').waitFor();
  await button(page, '关闭设置').click();
  await field.fill('/providers');
  await page.locator('[data-slash-name=setup]').waitFor();
  check(await page.locator('[data-slash-name=setup]').getAttribute('aria-selected') === 'true', '原生别名未命中主命令');
  await field.press('Enter');
  await page.locator('[data-page=providers][aria-current=page]').waitFor();
  await button(page, '关闭设置').click();
  await command(ctx, '/models');
  await page.locator('#modelSearch').waitFor();
  await page.locator('#modelSearch').press('Escape');
  await page.locator('#currentModel').press('Escape');
  await page.locator('#modelSearch').waitFor({ state: 'detached' });

  for (const [text, reason] of [
    [`/models ${ctx.marks.blocked}`, '此命令不支持这些参数。'], ['/mcp', '桌面版未启用此命令。'],
    ['/陌生命令', '未知命令，不会发送给模型。'], ['/jobs', '当前没有可打开的目标。'],
  ]) {
    await command(ctx, text);
    await page.getByText(reason, { exact: true }).last().waitFor();
    check(await field.inputValue() === text, '拦截本机命令时丢失原始草稿');
  }
  await none();
  ctx.passed('完整原生目录与别名检索通过，真实设置与模型面板可达；拒绝全部留稿',
    { commands: rows.length, tuiOnly: rows.filter(row => row.tuiOnly).length, aliases, outbound: 0 });
}

async function complete(ctx, field, query, path) {
  const choice = options(ctx.page, 'file').and(ctx.page.locator(`[data-file-match=${JSON.stringify(path)}]`));
  await field.fill(query);
  await choice.waitFor();
  return choice;
}

async function coldFiles(ctx) {
  ctx.phase('冷项目路径、工作区切换与中文输入法');
  const { page, marks } = ctx;
  const none = quiet(ctx);
  const field = mainInput(page);
  await theme(ctx, 'light', 760);
  const menu = page.locator('[data-input-actions=file]');
  await complete(ctx, field, '@设计', projectPath);
  const path = menu.getByRole('option').first();
  const box = await path.boundingBox();
  check(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 760, '浅色窄窗裁切文件候选');
  await ctx.shot('input-at-light-narrow');
  await field.press('Escape');
  check(await focused(field) && await field.inputValue() === '@设计', '取消路径建议未保持光标或原文');
  await page.locator('#sidebarToggleBtn[aria-expanded=false]').click();
  await button(page, '在对照项目中新建会话').click();
  await complete(ctx, field, '@设计', otherPath);
  check(await options(page, 'file').count() === 1, '切换后仍可选中旧项目文件');
  // 在旧查询未稳定前切换，再等新工作区同前缀结果；不注入延迟或替换宿主返回。
  await field.fill('@对照 目录');
  await page.locator('#sidebarToggleBtn[aria-expanded=false]').click();
  await button(page, '在主项目中新建会话').click();
  await complete(ctx, field, '@设计', projectPath);
  check(await options(page, 'file').count() === 1, '旧范围结果覆盖了新工作区结果');
  for (const query of ['@../对照项目/设计', '@/设计', '@链接/隐藏', '@D:\\设计']) {
    await field.fill(query);
    await menu.getByText('没有匹配的项目文件', { exact: true }).waitFor();
    check(await options(page, 'file').count() === 0, '路径补全越出了工作区或跟随了链接');
  }

  await field.fill('@');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: '设计', selectionStart: 2, selectionEnd: 2 });
    await menu.waitFor({ state: 'detached' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.insertText', { text: '设计' });
    await options(page, 'file').first().waitFor();
    check(await field.inputValue() === '@设计', '中文组字确认误选路径或发送了正文');
  } finally { await cdp.detach(); }
  const collapsed = page.locator('#sidebarToggleBtn[aria-expanded=false]');
  if (await collapsed.isVisible()) await collapsed.click();
  await pane(ctx);
  const leading = `${marks.delivery} 只实际调用一次 read，参数 path 必须是引号内原样相对路径 `;
  const suffix = `，不传起止行、不调用其他工具；被拒绝不重试。只回答文件中的唯一一行。${marks.suffix}`;
  const query = '资料 目录/设计';
  await field.fill(leading + '@' + query + suffix);
  // 窄窗中普通 Home 只回到折行起点，而不是整个输入框的起点。
  await field.press('Control+Home');
  const caretAt = offset => field.evaluate((el, value) => el.selectionStart === value && el.selectionEnd === value, offset);
  check(await caretAt(0), '组合键没有回到正文起点');
  const caret = leading.length + 1 + query.length;
  for (let index = 0; index < caret; index++) await field.press('ArrowRight');
  check(await caretAt(caret), '未通过原生键盘将光标移到文件前缀末尾');
  await page.locator(`[data-file-match=${JSON.stringify(projectPath)}]`).waitFor();
  await field.press('Tab');
  const expected = leading + `@"${projectPath}"` + suffix;
  check(await field.inputValue() === expected && await focused(field) &&
    await field.evaluate(el => el.selectionStart === el.selectionEnd && el.value[el.selectionStart] === '，'),
  '中间光标补全没有精确保留后文或未归还焦点');
  await none();
  ctx.passed('冷态文件名、目录、空格、中文、返回焦点、切换与目录边界均经实际页面验证', { outbound: 0, workers: 0 });
  return expected;
}

async function run(ctx) {
  await theme(ctx, 'dark', 1100);
  await pane(ctx);
  await slash(ctx);
  const text = await coldFiles(ctx);
  ctx.phase('真实模型收到原位补全文字并读取唯一文件');
  const live = await turn(ctx, text, ctx.marks.fixture);
  await approveExact(ctx, live, 'read', { path: projectPath });
  await live.done();
  await observed(ctx, () => ctx.requests.some(row => row.http === 200 && row.priorTools === 1 && row.all.includes('fixture')),
    '真实模型续请求未收到已批准文件的隐藏标记');
  check(live.events('tool_start').length === 1 && live.events('tool_end').length === 1 &&
    ctx.requests.length === 2 && ctx.requests.every(row => row.model === ctx.model && ['delivery', 'suffix'].every(mark => row.user.includes(mark)) &&
      !row.all.includes('blocked')), '真实上游收到非选中文件、改变了补全前后正文或混入本机命令');
  const after = networkSnapshot(ctx);
  await command(ctx, '/settings');
  await ctx.page.locator('[data-page=general][aria-current=page]').waitFor();
  await button(ctx.page, '关闭设置').click();
  const file = await sessionFile(ctx, live);
  const reopened = await cold(ctx, ctx.marks.delivery, file);
  await complete(ctx, mainInput(ctx.page), '@设计', projectPath);
  await reopened.unchanged();
  after();
  ctx.passed('真实主轮只发送选中文件受批后的结果；热态与重开后的本机操作零出站', { modelRequests: 2, toolCalls: 1 });
}

export const scenarios = { 'input-actions': {
  marks: ['blocked', 'delivery', 'suffix', 'fixture'], budget: 2, window: { initialSize: { width: 1100, height: 800 } },
  settings: { tools: { approval: { read: 'prompt' } } },
  async prepare(ctx) {
    await mkdir(join(ctx.workspace, '资料 目录'), { recursive: true });
    await mkdir(join(ctx.other, '对照 目录'), { recursive: true });
    await writeFile(join(ctx.workspace, projectPath), `${ctx.marks.fixture}\n`);
    await writeFile(join(ctx.other, otherPath), '另一工作区的不同文件\n');
    await writeFile(join(ctx.outside, '隐藏.txt'), '目录外部的隔离夹具\n');
    await symlink(ctx.outside, join(ctx.workspace, '链接'), 'junction');
  },
  run,
} };
