/** 两种编辑协议均使用真实模型，磁盘前后版本是不依赖 UI 的差异判据。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { button, cold, observed } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { openRecords, request, rowFor, sdkError, sdkHistory, theme } from './s2-tools-view.mjs';

const files = ['alpha/source.txt', 'beta/source.txt'];
const before = ['same-alpha\nold-alpha\n', 'same-beta\nold-beta\n'];
const after = ['same-alpha\nnew-alpha\n', 'same-beta\nnew-beta\n'];
const patch = `*** Begin Patch\n${files.map((path, i) => `*** Update File: ${path}\n@@\n ${before[i].split('\n')[0]}\n-${before[i].split('\n')[1]}\n+${after[i].split('\n')[1]}\n`).join('')}*** End Patch`;
const sloppy = files.map((path, i) => `@@:open ${path}\n@@:find\n${before[i].split('\n')[1]}\n@@:rep\n${after[i].split('\n')[1]}`).join('\n');
const broken = '*** Begin Patch\n*** Update File: alpha/source.txt\n@@\n-THIS_CONTEXT_DOES_NOT_EXIST\n+must-not-be-written\n*** End Patch';
// 锁定 SDK 的 Chat Completions 用 edit；apply_patch 是原生模式及 Responses 自定义工具别名。
const call = input => ({ name: 'edit', args: { input } });

async function prepare(ctx) {
  for (const [i, file] of files.entries()) {
    const target = join(ctx.workspace, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, before[i]);
  }
}

async function verifyDisk(ctx, expected) {
  for (const [i, file] of files.entries()) check(await readFile(join(ctx.workspace, file), 'utf8') === expected[i], '独立磁盘核验与预期编辑结果不同');
}

function assertSnapshot(record) {
  const payload = record.end?.payload;
  const snapshots = [...(payload?.snapshots ?? []), ...(payload?.snapshot ? [payload.snapshot] : [])];
  for (const [i, name] of files.entries()) {
    const snapshot = snapshots.find(item => item.path.replaceAll('\\', '/').endsWith(`/${name}`));
    check(snapshot?.before === before[i] && snapshot.text === after[i], '宿主留存的逐文件快照不等于独立前后版本');
  }
}

async function review(ctx, root, record, stage) {
  await openRecords(root);
  const row = rowFor(root, record.id);
  const summary = row.locator('[data-specialized=changes]');
  await summary.waitFor();
  check(await row.getAttribute('data-state') === 'done', '补丁投影为非成功状态');
  const text = await summary.innerText();
  check(/2\s*个文件/.test(text) && /\+\s*2/.test(text) && /[−-]\s*2/.test(text), '专项卡的批量增删不是独立计算的 +2/-2');
  const open = summary.locator('[data-specialized-toggle]');
  if (await open.getAttribute('aria-expanded') !== 'true') await open.click();
  await row.locator('[data-specialized-output]').waitFor();
  await summary.scrollIntoViewIfNeeded();
  await ctx.shot(`${stage}-changes`);
  const entries = summary.locator('[data-tool-review]');
  check(await entries.count() === 3, '批量审阅入口未保留同次调用及其两个独立文件');
  await button(summary, '审阅本次改动').click();
  const drawer = ctx.page.getByRole('complementary', { name: '改动审阅' });
  await drawer.waitFor();
  const list = drawer.locator('[data-review-file]');
  const paths = (await list.evaluateAll(items => items.map(item => item.getAttribute('data-review-file')))).map(path => path.replaceAll('\\', '/'));
  check(paths.length === 2 && files.every(name => paths.some(path => path.endsWith(`/${name}`))), '审阅未区分两个同名文件');
  await list.filter({ hasText: 'alpha' }).click();
  for (const [i, name] of files.entries()) {
    const selected = drawer.locator('[data-review-file][aria-current=true]');
    check((await selected.getAttribute('data-review-file')).replaceAll('\\', '/').endsWith(`/${name}`), '跨文件导航跳到了另一文件');
    const diff = drawer.locator('[data-review-diff=verified]');
    const removed = diff.locator('[data-mark=remove] code'), added = diff.locator('[data-mark=add] code');
    check(await removed.count() === 1 && await added.count() === 1 && (await removed.innerText()).trim() === before[i].split('\n')[1] &&
      (await added.innerText()).trim() === after[i].split('\n')[1], '审阅差异与真实编辑的原始字节不符');
    await ctx.shot(`${stage}-diff-${i + 1}`);
    if (i === 0) await button(drawer, '下一个文件').click();
  }
  await button(drawer, '收起审阅').click();
  await observed(ctx, () => button(summary, '审阅本次改动').and(ctx.page.locator(':focus')).count(), '关闭审阅后未回焦到原入口', 3000);
}

const editScenario = (mode, input) => ({ budget: 4, prepare, settings: { edit: { mode } },
  async run(ctx) {
    ctx.phase('真实双文件编辑及改动审阅');
    await verifyDisk(ctx, before);
    const run = await request(ctx, mode, [call(input)], { editMode: mode });
    const pending = await run.pending();
    await verifyDisk(ctx, before);
    await ctx.shot('edit-approval', true);
    await pending.answer('once');
    const [record] = await run.complete();
    const history = await run.file();
    const raw = (await sdkHistory(history, [record])).get(record.id);
    check(!raw.isError && raw.content.some(part => part.type === 'text' && part.text.trim()), '原生编辑结果为空或失败');
    await verifyDisk(ctx, after);
    assertSnapshot(record);
    await theme(ctx, 'dark');
    await review(ctx, run.current, record, 'dark');
    ctx.passed('实际编辑模式、SDK 历史、快照、批量 +2/-2 与同名文件跳转一致', { mode, tool: 'edit', files: 2, added: 2, removed: 2 });
    // 晚于本工具的外部磁盘版本不能被误用作历史差异的任一端。
    await writeFile(join(ctx.workspace, files[1]), '晚到的磁盘版本\n');
    const reopened = await cold(ctx, run.tag, history);
    await theme(ctx, 'light');
    await review(ctx, reopened.turn, record, 'cold-light');
    await reopened.unchanged();
    ctx.passed('关闭窗口后从真正的历史快照审阅，不重新执行修改');
  },
});

export const scenarios = {
  'tools-edit-apply-patch': editScenario('apply_patch', patch),
  'tools-edit-sloppy': editScenario('sloppy', sloppy),
  'tools-edit-failed': { budget: 4, prepare, settings: { edit: { mode: 'apply_patch' } }, async run(ctx) {
    const run = await request(ctx, '补丁上下文缺失', [call(broken)], { editMode: 'apply_patch' });
    const [record] = await run.complete();
    const history = await run.file();
    const raw = (await sdkHistory(history, [record])).get(record.id);
    check(sdkError(raw) && raw.content.some(part => part.type === 'text' && /context|not found|failed|上下文/i.test(part.text)), '原生补丁未说明失败原因');
    await verifyDisk(ctx, before);
    await openRecords(run.current);
    const row = rowFor(run.current, record.id).and(ctx.page.locator('[data-state=error]'));
    await row.waitFor();
    check(!await row.locator('[data-tool-review], .specialized-deltas').count(), '失败补丁提供了虚假的增删或审阅入口');
    await row.scrollIntoViewIfNeeded();
    await ctx.shot('patch-failed');
    ctx.passed('上下文错误在原生、磁盘与工具记录上均未伪装成成功');
  } },
};
