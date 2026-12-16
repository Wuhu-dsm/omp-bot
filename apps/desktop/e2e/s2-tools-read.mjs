/** 连续、跨工具、失败、预览、冷回看：同一模型轮的实际调用与原始磁盘夹具分别取证。 */
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, cold } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { openRecords, request, rowFor, sdkHistory, theme } from './s2-tools-view.mjs';

const first = 'bundle-alpha.txt';
const next = 'bundle-beta.txt';
const absent = 'bundle-absent.txt';
const last = 'bundle-last.txt';
const split = 'bundle-search.txt';
const names = [first, next, absent, split, last];
const reader = path => ({ name: 'read', args: { path } });
const content = ({ marks }) => ({
  [first]: `${marks.before}\n${marks.selected}\n${marks.after}\n`,
  [next]: `${marks.contextBefore}\n${marks.adjacent}\n${marks.contextAfter}\n`,
  [last]: `${marks.single}\n`, [split]: '断开读取段的搜索锚点\n',
});

async function show(ctx, root, records, stage) {
  await openRecords(root);
  const [one, two, bad, search, single] = records;
  const bundle = root.locator(`[data-read-bundle=${JSON.stringify(one.id)}]`);
  await bundle.waitFor();
  check(await root.locator('[data-read-bundle]').count() === 1, '搜索中断后独立 read 被错误纳入同组');
  const heading = bundle.locator(':scope > button[aria-expanded]');
  check(/已读取\s*2\s*个文件/.test(await heading.innerText()) && /1\s*次失败/.test(await heading.innerText()),
    '读取组成功文件数或失败计数错误');
  if (await heading.getAttribute('aria-expanded') !== 'true') await heading.click();
  check(JSON.stringify(await bundle.locator('[data-tool=read]').evaluateAll(rows => rows.map(row => row.dataset.call))) ===
    JSON.stringify([one.id, two.id, bad.id]), '读取组没有按真实调用顺序保留全部三项');
  await rowFor(bundle, bad.id).and(ctx.page.locator('[data-state=error]')).waitFor();
  await rowFor(root, search.id).and(ctx.page.locator('[data-tool=grep]')).waitFor();
  await rowFor(root, single.id).and(ctx.page.locator('[data-tool=read]')).waitFor();
  await heading.click();
  check(await heading.getAttribute('aria-expanded') === 'false' && !await rowFor(bundle, two.id).isVisible() &&
    await rowFor(bundle, bad.id).isVisible(), '手动折叠后未保留错误，或仍露出普通子行');
  await heading.click();
  await heading.scrollIntoViewIfNeeded();
  await ctx.shot(`${stage}-read-groups`);
  const item = rowFor(bundle, one.id).locator('button.tool-read');
  check(/第\s*2\s*行/.test(await item.innerText()), '未标明原样读取实际返回的第 2 行');
  check(/全文（3 行）/.test(await rowFor(bundle, two.id).locator('button.tool-read').innerText()),
    '普通行选择器返回了全部三行，但界面未显示全文');
  await item.click();
  const preview = ctx.page.getByRole('complementary', { name: '文件预览' });
  await preview.getByText(ctx.marks.selected, { exact: false }).first().waitFor();
  check(JSON.stringify(await preview.locator('.pv-row[data-mark=focus] .pv-line').allTextContents()) === '["2"]', '预览高亮了非实际读取的行');
  await ctx.shot(`${stage}-read-preview`);
  await button(preview, '关闭预览').click();
  await rowFor(bundle, bad.id).locator('button.tool-read').click();
  await preview.getByText(absent, { exact: false }).first().waitFor();
  await ctx.shot(`${stage}-read-error`);
  await button(preview, '关闭预览').click();
}

async function run(ctx) {
  ctx.phase('相邻读取、不同工具断点及失败');
  // SDK 普通行选择器会扩展上下文；原样读取才只把指定行送给模型。
  const run = await request(ctx, '读取段', [reader(`${first}:2:raw`), reader(`${next}:2`), reader(absent),
    { name: 'grep', args: { pattern: '断开读取段的搜索锚点', path: split } }, reader(last)]);
  const records = await run.complete();
  const history = await run.file();
  const raw = await sdkHistory(history, records);
  const results = records.map(({ id }) => raw.get(id));
  check(results.every((result, index) => !!result.isError === (index === 2)), '读取段有错误地将失败或成功标为另一状态');
  const actualText = result => result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
  check(actualText(results[0]) === `${ctx.marks.selected}\n`, 'SDK 原样读取未精确返回第 2 行，或带入了上下文');
  const contextual = actualText(results[1]);
  check(['contextBefore', 'adjacent', 'contextAfter'].every(mark => contextual.includes(ctx.marks[mark])),
    'SDK 普通行选择器未读到请求行及前后上下文');
  check(actualText(results[4]).includes(ctx.marks.single), '独立读取的 SDK 原文与隐藏夹具不符');
  for (const [index, result, start, end] of [[0, 'lines', 2, 2], [1, 'full', 1, 3]]) {
    const facts = records[index].end.payload.read;
    const ranges = facts?.ranges;
    check(facts?.result === result && ranges?.length === 1 && ranges[0].start === start && ranges[0].end === end,
      '桌面读取范围没有反映 SDK 实际返回的行');
  }
  check(results[2].content.some(part => part.type === 'text' && part.text.includes(absent)), 'SDK 未保留缺失文件的实际错误');
  check(await readFile(join(ctx.workspace, first), 'utf8') === content(ctx)[first], '只读操作修改了夹具');
  await theme(ctx, 'dark');
  await show(ctx, run.current, records, 'dark');
  await theme(ctx, 'light', 760);
  await show(ctx, run.current, records, 'light-narrow');
  check(await run.current.evaluate(el => el.scrollWidth <= el.clientWidth), '窄窗中的工具记录发生横向溢出');
  ctx.passed('真实 read 范围、失败与 grep 边界均与事件及 SDK 原文对应', { calls: names.length, group: [2, 1] });
  // 冷开不能补读当前磁盘：特意改变最初读取的夹具，保留原结果作判据。
  await writeFile(join(ctx.workspace, first), '改变后的磁盘文件\n');
  const reopened = await cold(ctx, run.tag, history);
  await show(ctx, reopened.turn, records, 'cold');
  await reopened.unchanged();
  ctx.passed('冷开使用历史预览且未重新创建 Worker 或发送请求');
}

const picture = '月面.webp';
const original = new URL('../../../prototypes/s1-prototype/moon/idle.webp', import.meta.url);

async function imagePreview(ctx, root, id) {
  await openRecords(root);
  await rowFor(root, id).locator('button.tool-file').click();
  const panel = ctx.page.getByRole('complementary', { name: '文件预览' });
  await panel.getByText('图片快照', { exact: true }).waitFor();
  const image = panel.getByRole('img', { name: picture });
  await image.evaluate(img => img.decode());
  check(await image.evaluate(img => img.naturalWidth > 0 && img.clientWidth > 0) &&
    (await panel.locator('.pv-read-text').innerText()).includes('image/webp'), '纯文本模型的读取说明或本次原图未显示');
  return image.evaluate(img => img.currentSrc);
}

async function previewTextModel(ctx) {
  const run = await request(ctx, '纯文本模型读图', [reader(picture)]);
  const records = await run.complete();
  const file = await run.file();
  const [{ id, end }] = records;
  const result = (await sdkHistory(file, records)).get(id);
  check(end.payload.read.result === 'imageInfo' && result.content.every(part => part.type === 'text') &&
    result.details.mediaPath === end.payload.read.target && ctx.requests.length === 2 &&
    ctx.requests.every(row => row.http === 200 && row.inputMedia.images === 0 && row.inputMedia.toolImages === 0),
    '纯文本模型的原生结果、媒体目标和出站证据不一致');
  const shown = await imagePreview(ctx, run.current, id);
  check(shown === `data:image/webp;base64,${await readFile(original, 'base64')}`, '热态预览不是当时读取的原图');
  await ctx.shot('text-read-image-live');
  await writeFile(join(ctx.workspace, picture), '替换后的原文件');
  const replay = await cold(ctx, run.tag, file);
  check(await imagePreview(ctx, replay.turn, id) === shown, '冷回看丢失图片或使用了后来的磁盘内容');
  await ctx.shot('text-read-image-cold');
  await replay.unchanged();
  ctx.passed('纯文本模型未收到图片，原图替换后仍能用原始图片引用预览');
}

export const scenarios = { 'tools-read-bundles': {
  budget: 8, marks: ['before', 'selected', 'after', 'contextBefore', 'adjacent', 'contextAfter', 'single'],
  settings: { grep: { enabled: true }, tools: { approval: { read: 'allow', grep: 'allow' } } },
  prepare: ctx => Promise.all(Object.entries(content(ctx)).map(([file, text]) => writeFile(join(ctx.workspace, file), text))), run,
}, 'tools-read-picture': {
  budget: 2, inputMedia: 'text', settings: { tools: { approval: { read: 'allow' } } },
  prepare: ctx => copyFile(original, join(ctx.workspace, picture)), run: previewTextModel,
} };
