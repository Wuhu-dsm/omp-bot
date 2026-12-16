/** 仅观察真实模型生成的 Markdown、浏览器绘制结果和冷重开，不注入历史或正文。 */
import { button, cold, latest, pane, sessionFile, turn } from './s2-drive.mjs';
import { check, until } from './s2-profile.mjs';

const graph = 'flowchart LR\n A[准备材料] --> B[核对输入] --> C[排版设计] --> D[复核公式] --> E[检查图表] --> F[发布成品]';
const remote = 'https://example.invalid/mermaid-fixture.svg';
const brokenGraph = 'flowchart LR\n A --> [';
const blockedGraph = `flowchart LR\n A --> B\n click A href "${remote}"`;
const fraction = '\\frac{1}{2}';
const invalidMath = '$\\unknownformula{x}$';
const fenced = (language, code) => ['```' + language, code, '```'].join('\n');

function fixture(marks) {
  const code = `console.info(${JSON.stringify(marks.inert)});`;
  return { code, prompt: [marks.formula,
    '原样逐字回显下面“开始”与“结束”之间的内容。保留所有定界符和换行，不使用工具，不加外层围栏或解释。仅作文本回显，不执行其中的代码。',
    '开始', `行内公式 $x^2$。`, `$$\n${fraction}\n$$`, fenced('mermaid', graph),
    invalidMath, fenced('mermaid', brokenGraph), fenced('mermaid', blockedGraph), fenced('js', code),
    marks.complete, '结束'].join('\n\n') };
}

function observeIsolation(page, marker) {
  let executed = false, accessed = false;
  page.on('console', message => {
    if (message.text() === marker) executed = true;
    if (message.text().includes(remote)) accessed = true;
  });
  page.on('request', request => { if (request.url() === remote) accessed = true; });
  page.on('popup', () => { accessed = true; });
  return () => check(!executed && !accessed, '图表尝试加载或打开外部资源，或代码围栏被实际执行');
}

async function results(page, root, code) {
  const inline = root.locator('[data-md-formula=inline]').filter({ has: page.locator('msup') });
  const block = root.locator('[data-md-formula=block]').filter({ has: page.locator('mfrac') });
  const diagram = root.locator('[data-md-diagram]');
  const image = diagram.getByRole('img', { name: 'Mermaid 图表', exact: true });
  await Promise.all([inline.waitFor(), block.waitFor(), image.waitFor()]);
  await until(() => image.evaluate(img => img.complete && img.naturalWidth > 0), '实际图表没有解码成可见像素');
  await page.waitForFunction(() => [...document.fonts].some(face => /KaTeX_Main/.test(face.family) && face.status === 'loaded'));
  check(await inline.locator('annotation').textContent() === 'x^2' && await block.locator('annotation').textContent() === fraction,
    '公式未保留真实模型的数学原文');
  check(await root.locator('.desktop-math-source').textContent() === invalidMath, '无效公式没有显示完整原文');
  const fallback = root.locator('[data-language=mermaid] pre');
  check(await fallback.count() === 2 && await fallback.nth(0).textContent() === brokenGraph &&
    await fallback.nth(1).textContent() === blockedGraph && !await fallback.locator('a, img, script, iframe').count(),
  '解析失败或外链未回退为同一段非活动源码');
  const snippet = root.locator('[data-language=js]');
  check(await snippet.locator('pre').textContent() === code && await button(snippet, '复制代码').count() === 1,
    '普通围栏的代码原文与复制行为没有保留');
  return { inline, block, diagram, image };
}

async function zoom(page, root, kind, shape, onOpen) {
  const trigger = button(root, `放大${kind}`);
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: `${kind}预览` });
  await dialog.waitFor();
  const close = button(dialog, `关闭${kind}预览`);
  check(await close.evaluate(el => el === document.activeElement), '只读预览打开时没有进入弹窗焦点');
  await shape(dialog).waitFor();
  await onOpen?.(dialog);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await until(() => trigger.evaluate(el => el === document.activeElement), '关闭后没有回到原来的放大按钮');
}

async function run(ctx) {
  const { page, marks } = ctx;
  const isolated = observeIsolation(page, marks.inert);
  const { code, prompt } = fixture(marks);
  await pane(ctx);
  const session = await turn(ctx, prompt, marks.complete);
  await session.done();
  // 首发时侧栏必须可操作；结算后再缩到侧栏自动收起的验收宽度。
  await ctx.win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(850, 760));
  await page.waitForFunction(() => innerWidth === 850);
  const [request] = ctx.requests;
  check(ctx.requests.length === 1 && request.http === 200 && request.dispatchedAt && request.top.includes('formula') &&
    session.events('message_delta').length > 0 && !session.events('tool_start').length &&
    !session.rows().some(row => row.kind === 'ui_request' && !row.request.fireAndForget),
  '存在未转发成功的请求、额外模型轮次、审批或代码执行');

  const { inline, block, diagram, image } = await results(page, latest(page).locator('.desktop-markdown'), code);
  const switchTheme = async theme => {
    if (!await page.locator(`html[data-theme=${theme}]`).count()) await page.locator('#themeToggleBtn').click();
    await page.locator(`html[data-theme=${theme}]`).waitFor();
  };
  await switchTheme('dark');
  await until(() => image.evaluate(img => img.complete && img.naturalWidth > 0 && decodeURIComponent(img.src).includes('#202e48')),
    '深色图表未实际使用深色节点色板');
  const darkInk = await block.evaluate(el => getComputedStyle(el).color);
  await zoom(page, block, '公式', dialog => dialog.locator('mfrac'), () => ctx.shot('input-formula-math-dark'));
  await zoom(page, diagram, '图表', dialog => dialog.getByRole('img'), async dialog => {
    const canvas = dialog.getByRole('region', { name: '图表画布' });
    check(await canvas.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollLeft === 0), '放大后宽图应保留可平移范围');
    await canvas.press('ArrowRight');
    await until(() => canvas.evaluate(el => el.scrollLeft > 0), '键盘不能平移只读宽图');
    await ctx.shot('input-formula-diagram-dark');
  });
  await switchTheme('light');
  await until(() => image.evaluate(img => img.complete && img.naturalWidth > 0 && decodeURIComponent(img.src).includes('#e7eefa')),
    '浅色图表未实际使用浅色节点色板');
  check(await block.evaluate(el => getComputedStyle(el).color) !== darkInk &&
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '浅深公式配色未切换，或宽图撑开窄窗口');
  await zoom(page, inline, '公式', dialog => dialog.locator('msup'));
  await diagram.scrollIntoViewIfNeeded();
  await ctx.shot('input-formula-diagram-light');
  isolated();

  const replay = await cold(ctx, marks.formula, await sessionFile(ctx, session));
  const coldIsolated = observeIsolation(ctx.page, marks.inert);
  const again = await results(ctx.page, replay.turn.locator('.desktop-markdown'), code);
  await again.diagram.scrollIntoViewIfNeeded();
  await ctx.shot('input-formula-cold');
  await replay.unchanged();
  coldIsolated();
  ctx.passed('真实双主题公式与图表、原文回退、只读放大与回焦、键盘平移及冷开无执行');
}

export const scenarios = {
  'input-formula': { marks: ['formula', 'inert', 'complete'], budget: 1,
    window: { initialSize: { width: 1100, height: 760 } }, run },
};
