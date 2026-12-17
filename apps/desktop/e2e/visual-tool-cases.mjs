/** 用相同目标、调用顺序和正文比较工具评审稿与桌面真实 SDK 的执行记录。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { send, settled } from './desktop.mjs';
import { firstMessage } from './shortcuts.mjs';

const review = 'm2-s1-review/index.html?surface=moon';
const originalPath = 'src/workspace/path.ts';
const testsPath = 'tests/workspace-path.test.ts';
const testCommand = `bun test ${testsPath}`;
const wrongTest = 'bun test test/path.test.ts';
const evalTitle = '对比两种路径的解析结果';
const evalCode = String.raw`const { normalizePath } = await import("./src/workspace/path.ts");
for (const path of ["D:\\", "D:\\demo\\"]) {
  console.log(path, "→", normalizePath(path));
}`;
const failureCount = /\d+\s*次失败/;
const read = path => ({ tool: 'read', args: { path } });
const bash = (command, intent) => ({ tool: 'bash', args: { command }, intent });
const reply = text => ({ parts: [text] });
const toolRows = '.tool-row:not([hidden], [inert]):visible';
const title = group => group.locator('button.mixed-title:visible');
const readRows = group => group.locator(`${toolRows}[data-tool=read] .tool-read.tool-file:visible`);
const prose = turn => turn.locator('.mixed-flow > .stream-prose:visible');
const groups = turn => turn.locator('.mixed-flow > .mixed-group:visible');
const duration = turn => turn.locator('.stream-duration:visible');

/** 只从原型读取固定样例文本和行内容，不执行里面的代码或命令。 */
async function examples(page, workspace) {
  const sample = await page.evaluate(() => {
    const { original, edit, write, workspace, manifest, desktop, web } = window.reviewSnapshots;
    const lines = (snapshot, op) => snapshot.rows.filter(row => !op || row.op === op).map(row => row.code).join('\n');
    const { question, messages } = window.makeMixedSample(window.reviewSessions.find(session => session.id === 'mixed'));
    const tools = window.makeToolSample();
    return {
      mixed: { question, messages }, tools: { question: tools.question, messages: tools.messages },
      original: lines(original), workspace: lines(workspace), manifest: lines(manifest), desktop: desktop.result, web: web.result,
      written: lines(write) + '\n', before: lines(edit, '-'), after: lines(edit, '+'), added: edit.added, removed: edit.removed,
    };
  });
  // 尾部仅用于触发实际结构折叠和快照上限，保留评审样例的可见代码和行号。
  sample.original += '\n\nexport function fixtureOutline() {\n  return [\n' +
    Array.from({ length: 120 }, (_, i) => `    ${i},\n`).join('') + '  ];\n}\n';
  const files = new Map([[originalPath, sample.original], ['docs/workspace.md', sample.workspace + '\n'],
    ['package.json', sample.manifest + '\n'], ['packages/worker/package.json', sample.manifest + '\n'],
    ['apps/desktop/package.json', sample.desktop + '\n'.repeat(270000)], [testsPath, sample.written]]);
  await Promise.all(['src/workspace', 'docs/specs', 'docs/plans', 'tests', 'packages/worker', 'apps/desktop']
    .map(path => mkdir(join(workspace, path), { recursive: true })));
  await Promise.all(Array.from(files, ([path, text]) => writeFile(join(workspace, path), text)));
  return sample;
}

/** 网页读取经过 SDK 的真实 HTTP 通路；正文落定即关闭，预览不能再取网页。 */
async function localPage(text) {
  const [heading, paragraph] = text.split('\n');
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="zh-CN"><head><title>${heading}</title></head><body><main><h1>${heading}</h1><p>${paragraph}</p></main></body></html>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = `127.0.0.1:${server.address().port}`;
  return { host, url: `http://${host}/`, async close() {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  } };
}

export async function freshChat(page) {
  const button = page.locator('#newChatBtn');
  if (!await button.isVisible()) await page.locator('#sidebarToggleBtn').click();
  await button.click();
  await page.locator('#welcomeInput').waitFor();
}

/** 收起 M2-S2 会话概览，使主对话列保持与 M2-S1 原型一致的整宽。 */
async function collapseOverview(page) {
  const button = page.locator('[data-overview-toggle]:visible');
  if (await button.count()) await toggle(button.first(), false);
}

/** 用真实滚轮将正式端对齐到原型的纵向参照，抵消 M2-S2 概览条与读取组标题高度。 */
async function alignScroll(product, prototype, selector) {
  const [refY, prodY] = await Promise.all([
    prototype.locator(selector).filter({ visible: true }).first().evaluate(node => node.getBoundingClientRect().y),
    product.locator(selector).filter({ visible: true }).first().evaluate(node => node.getBoundingClientRect().y),
  ]);
  const delta = Math.round(prodY - refY);
  if (delta <= 0) return;
  const area = product.locator('.stream-scroll');
  const box = await area.boundingBox();
  const before = await area.evaluate(node => node.scrollTop);
  await product.mouse.move(box.x + 80, box.y + 40);
  await product.mouse.wheel(0, delta);
  await product.waitForFunction(target => {
    const el = document.querySelector('.stream-scroll');
    return el && el.scrollTop >= Math.min(target, el.scrollHeight - el.clientHeight);
  }, before + delta - 1);
}

async function toggle(button, expanded) {
  await button.waitFor();
  if (await button.getAttribute('aria-expanded') !== String(expanded)) await button.click();
  assert.equal(await button.getAttribute('aria-expanded'), String(expanded));
}

async function top(page) {
  await page.locator('.stream-scroll').press(firstMessage);
  await page.waitForFunction(() => document.querySelector('.stream-scroll').scrollTop === 0);
}

async function visibleSteps(group, expected) {
  const rows = group.locator(toolRows);
  if (expected.length) await rows.last().waitFor();
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => `${node.dataset.tool}:${node.dataset.state}`)), expected);
}

async function labels(group, expected) {
  const buttons = readRows(group);
  await buttons.last().waitFor();
  assert.deepEqual(await buttons.locator('.tool-name').allTextContents(), expected.map(([name]) => name));
  assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(node => node.querySelector('.tool-range')?.textContent ?? '')),
    expected.map(([, range]) => range));
  assert.doesNotMatch(await group.innerText(), /仅摘要|超出快照上限|行号未核实/);
}

async function showPreview(page, trigger, narrow) {
  await trigger.click();
  const panel = page.locator('.pv-panel:visible');
  await panel.waitFor();
  if (!narrow) await page.locator('.pv-resize:visible').waitFor();
  assert.equal(await panel.evaluate(node => node.classList.contains('is-overlay')), narrow);
  assert.equal(await page.locator('.pv-resize').isVisible(), !narrow);
  return panel;
}

async function closePreview(page, trigger, keyboard = false) {
  if (keyboard) {
    await page.mouse.move(0, 0);
    await page.keyboard.press('Escape');
  } else await page.locator('.pv-close:visible').click();
  await page.locator('.pv-panel').waitFor({ state: 'hidden' });
  if (keyboard) assert.ok(await trigger.evaluate(node => node === document.activeElement), '关闭预览必须归焦当次读取入口');
}

async function output(row, text, input) {
  await toggle(row.locator('.tool-summary'), true);
  await row.locator('.tool-output:visible').filter({ hasText: text }).waitFor();
  assert.equal(await row.locator('.tool-input code').innerText(), input);
  // 展开后确保表头完整落入组内视口，避免窄窗在部分可见时仍被列表下沿裁切。
  const toolbar = row.locator('.tool-toolbar');
  await toolbar.scrollIntoViewIfNeeded();
  const visibleInList = await toolbar.evaluate(el => {
    const list = el.closest('.mixed-list');
    if (!list) return true;
    const fit = () => {
      const box = el.getBoundingClientRect();
      const view = list.getBoundingClientRect();
      if (box.top < view.top) list.scrollTop -= Math.ceil(view.top - box.top);
      else if (box.bottom > view.bottom - 4) list.scrollTop += Math.ceil(box.bottom - (view.bottom - 4));
      const after = el.getBoundingClientRect();
      return after.top >= view.top - 1 && after.bottom <= view.bottom + 1;
    };
    return fit();
  });
  assert.equal(visibleInList, true, '工具详情表头未完整落入组内可见区');
}

function editStep({ before, after }) {
  return { tool: 'edit', args: { input: `@@:open ${originalPath}\n@@:find\n${before}\n@@:rep\n${after}` } };
}

async function mixedCases({ p, r, matrix, capture, provider, sample }) {
  const { mixed } = sample;
  const inspectDependencies = `node -p '"typescript@" + require("./package.json").devDependencies.typescript.slice(1)'`;
  provider.queue.push(read('docs'), read('package.json:5-8:raw'), read(originalPath),
    bash(inspectDependencies, '检查项目依赖'), read(`${originalPath}:3-6,9-12`), replyAndEdit(mixed.messages[0], sample),
    bash(wrongTest, '检查工作区路径'), bash(testCommand, '重新检查工作区路径'), reply(mixed.messages[1]));
  await send(p, mixed.question, 'button');
  await settled(p, '4 项测试全部通过');
  await matrix(`${review}#mixed`, async ({ narrow }) => {
    const turns = [r.locator('.stream-turn[data-stage=done]'), p.locator('.stream-turn[data-latest][data-stage=done]')];
    // 原型播放计时照常推进；宽窄和明暗都使用同一次已结算回放。
    await turns[0].waitFor({ timeout: 35000 });
    for (const turn of turns) {
      await duration(turn).waitFor();
      assert.equal(await groups(turn).count(), 0, '用时收起时只保留正文和回复操作');
      assert.equal(await prose(turn).count(), mixed.messages.length);
      await turn.locator('.stream-footer:visible').waitFor();
      await toggle(duration(turn), true);
      assert.equal(await groups(turn).count(), 2);
      const [first, second] = [groups(turn).first(), groups(turn).last()];
      assert.equal(await title(first).getAttribute('aria-expanded'), 'false');
      assert.equal(await title(first).locator('span').innerText(), '浏览了 1 个目录，读取了 2 个文件，执行了 1 条命令');
      await visibleSteps(first, []);
      assert.equal(await title(second).getAttribute('aria-expanded'), 'true');
      assert.equal(await title(second).locator('span').innerText(), '修改了 1 个文件，执行了 1 条命令');
      assert.doesNotMatch(await title(second).innerText(), failureCount);
      await visibleSteps(second, ['edit:done', 'bash:error', 'bash:done']);
    }
    await collapseOverview(p);
    await Promise.all([r, p].map(top));
    await alignScroll(p, r, '.mixed-flow > .stream-prose');
    await capture('04-mixed-flow');
    for (const turn of turns) {
      const [first, second] = [groups(turn).first(), groups(turn).last()];
      await toggle(title(second), false);
      assert.doesNotMatch(await title(second).innerText(), failureCount);
      await visibleSteps(second, []);
      await toggle(title(first), true);
      if (turn === turns[1]) await toggle(first.locator('[data-read-bundle] > button'), true);
      await visibleSteps(first, ['read:done', 'read:done', 'read:done', 'bash:done', 'read:done']);
      await labels(first, [['docs/', ''], ['package.json', '的第 5–8 行'], ['path.ts', '的代码结构'], ['path.ts', '的第 3–6、9–12 行']]);
    }
    await Promise.all([r, p].map(top));
    if (narrow) {
      // 两端同时滚动外层，保持标题与正文对齐，避开正式端输入器上方的回底按钮。
      await Promise.all([r, p].map(async page => {
        await page.mouse.move(80, 105);
        await page.mouse.wheel(0, 60);
        await page.waitForFunction(() => {
          const area = document.querySelector('.stream-scroll');
          return area.scrollTop >= Math.min(60, area.scrollHeight - area.clientHeight);
        });
      }));
    }
    await alignScroll(p, r, '.mixed-flow > .stream-prose');
    await capture('04-mixed-expanded');
    for (const turn of turns) {
      await toggle(title(groups(turn).first()), false);
      await toggle(title(groups(turn).last()), true);
      await toggle(duration(turn), false);
    }
  }, { keepPrototype: true });
}

function replyAndEdit(text, sample) {
  return { ...editStep(sample), ...reply(text) };
}

async function toolsCases({ p, r, matrix, capture, provider, sample, workspace }) {
  const { tools, before, after, written, web: html } = sample;
  const web = await localPage(html);
  try {
    provider.queue.push({ ...read('docs'), ...reply(tools.messages[0]) }, read('packages/worker/package.json'),
      read('apps/desktop/package.json:1-4:raw'), read(originalPath), read(`${originalPath}:3-6,9-12`), read(web.url),
      { tool: 'eval', args: { language: 'js', code: evalCode, title: evalTitle }, intent: evalTitle },
      { tool: 'write', args: { path: testsPath, content: written } }, bash(testCommand, '工作区路径测试'),
      replyAndEdit(tools.messages[1], sample), bash(testCommand, '修复后的路径回归测试'), reply(tools.messages[2]));
    await send(p, tools.question, 'button');
    await settled(p, '4 项回归测试全部通过');
  } finally {
    await web.close();
  }
  assert.equal(await readFile(join(workspace, originalPath), 'utf8'), sample.original.replace(before, after));
  assert.equal(await readFile(join(workspace, testsPath), 'utf8'), written);

  await matrix(`${review}#tools`, async ({ narrow }) => {
    const scenes = [r, p].map(page => {
      const desktop = page === p;
      const turn = page.locator(desktop ? '.stream-turn[data-latest]' : '.stream-turn');
      const first = groups(turn).first();
      const buttons = readRows(first);
      return { page, desktop, turn, first, second: groups(turn).last(), buttons, panel: page.locator('.pv-panel:visible') };
    });
    for (const { turn, first, second, desktop } of scenes) {
      assert.equal(await groups(turn).count(), 0);
      assert.equal(await prose(turn).count(), tools.messages.length);
      await toggle(duration(turn), true);
      assert.equal(await groups(turn).count(), 2);
      assert.doesNotMatch(await title(first).innerText(), failureCount);
      assert.equal(await title(first).getAttribute('aria-expanded'), 'true');
      assert.equal(await title(second).getAttribute('aria-expanded'), 'false');
      if (desktop) {
        for (const bundle of await first.locator('[data-read-bundle] > button').all()) await toggle(bundle, true);
      }
      await visibleSteps(first, [...Array(6).fill('read:done'), 'eval:done', 'write:done', 'bash:error']);
      await visibleSteps(second, []);
      await labels(first, [['docs/', ''], ['worker/package.json', '全文（13 行）'], ['desktop/package.json', '的内容'],
        ['path.ts', '的代码结构'], ['path.ts', '的第 3–6、9–12 行'], [desktop ? web.host : 'example.org', '的网页']]);
      await readRows(first).first().scrollIntoViewIfNeeded();
    }
    await collapseOverview(p);
    await Promise.all([r, p].map(top));
    if (narrow) {
      // 窄窗工具列表限高 4 行，将读取组标题滚出一行以完整露出四条读取记录。
      const list = scenes[1].first.locator('.mixed-list');
      const shift = Math.round(await scenes[1].first.locator('[data-read-bundle] > button').first().evaluate(el => el.getBoundingClientRect().height));
      const box = await list.boundingBox();
      await p.mouse.move(box.x + 40, box.y + 40);
      await p.mouse.wheel(0, shift);
      await list.evaluate((el, target) => new Promise(resolve => {
        const check = () => (el.scrollTop >= Math.min(target, el.scrollHeight - el.clientHeight) ? resolve() : requestAnimationFrame(check));
        check();
      }), shift - 1);
    }
    await alignScroll(p, r, '.tool-row[data-tool=read] .tool-file-row');
    await capture('05-tools-read-rows');

    for (const { page, buttons } of scenes) {
      const panel = await showPreview(page, buttons.nth(0), narrow);
      const result = panel.locator(':is(.pv-code, .pv-result):visible');
      await result.filter({ hasText: 'workspace.md' }).waitFor();
      assert.match(await result.innerText(), /plans[\s\S]*specs|specs[\s\S]*plans/);
      assert.equal(await panel.locator('.pv-row:visible, .pv-jump:visible').count(), 0);
    }
    await capture('05-tools-directory');
    for (const { page, buttons } of scenes) await closePreview(page, buttons.nth(0), true);

    for (const { page, buttons } of scenes) {
      const panel = await showPreview(page, buttons.nth(3), narrow);
      await panel.locator('.pv-modes:visible').filter({ hasText: /结构概览.*省略/ }).waitFor();
      await panel.locator(':is(.pv-code, .pv-result):visible').filter({ hasText: 'normalizePath' }).waitFor();
      assert.equal(await panel.locator('.pv-row:visible, .pv-jump:visible').count(), 0);
    }
    await capture('05-tools-structure');
    for (const { page, buttons } of scenes) await closePreview(page, buttons.nth(3));

    for (const { page, buttons } of scenes) {
      const panel = await showPreview(page, buttons.nth(5), narrow);
      await panel.locator(':is(.pv-code, .pv-result):visible').filter({ hasText: '此域名供文档举例使用。' }).waitFor();
      assert.equal(await panel.locator('.pv-row:visible, .pv-jump:visible, .pv-browser:visible').count(), 0);
      await closePreview(page, buttons.nth(5));
      await showPreview(page, buttons.nth(4), narrow);
      await panel.locator('.pv-path strong:visible').filter({ hasText: 'path.ts' }).waitFor();
      assert.match(await panel.locator('.pv-path').getAttribute('title'), /src[/\\]workspace[/\\]path\.ts$/);
      const marked = panel.locator('.pv-row[data-mark=focus]:visible');
      await marked.first().waitFor();
      const expectedLines = [3, 4, 5, 6, 9, 10, 11, 12];
      assert.deepEqual(await marked.evaluateAll(nodes => nodes.map(node => Number(node.dataset.line))), expectedLines);
      const source = sample.original.split('\n');
      assert.deepEqual(await marked.locator('code').allTextContents(), expectedLines.map(line => source[line - 1]));
      await marked.filter({ hasText: 'return path.replace' }).waitFor();
      const jumps = panel.locator('.pv-jump:visible');
      assert.deepEqual(await jumps.allTextContents(), ['第 3–6 行', '第 9–12 行']);
      await jumps.last().click();
      const line = panel.locator('.pv-row[data-line="9"]');
      assert.ok(await line.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const view = node.closest('.pv-code').getBoundingClientRect();
        return bounds.top >= view.top && bounds.bottom <= view.bottom;
      }), '第二段定位未进入预览的可见区');
      await jumps.first().click();
    }
    await capture('05-tools-file');
    for (const { page, buttons } of scenes) await closePreview(page, buttons.nth(4), true);

    for (const { page, first } of scenes) {
      const panel = await showPreview(page, first.locator(`${toolRows}[data-tool=write] .tool-changes`), narrow);
      await panel.locator('.pv-path strong:visible').filter({ hasText: 'workspace-path.test.ts' }).waitFor();
      const added = panel.locator('.pv-row[data-mark=add]:visible');
      await added.filter({ hasText: '保留盘符根目录' }).waitFor();
      assert.equal(await added.count(), written.trimEnd().split('\n').length);
      assert.equal(await panel.locator('.pv-row[data-mark=remove]:visible').count(), 0);
    }
    await capture('05-tools-diff');
    for (const { page, first, second } of scenes) {
      await closePreview(page, first.locator(`${toolRows}[data-tool=write] .tool-changes`));
      await toggle(title(second), true);
      await visibleSteps(second, ['edit:done', 'bash:done']);
      const panel = await showPreview(page, second.locator(`${toolRows}[data-tool=edit] .tool-changes`), narrow);
      const removed = panel.locator('.pv-row[data-mark=remove]:visible');
      await removed.filter({ hasText: before.trim() }).waitFor();
      assert.ok(await removed.first().evaluate(row => {
        const bounds = row.getBoundingClientRect();
        const pane = row.closest('.pv-code').getBoundingClientRect();
        return bounds.top >= pane.top && bounds.bottom <= pane.bottom;
      }), '打开差异应立即可见第一条删除行');
      const added = panel.locator('.pv-row[data-mark=add]:visible');
      await added.filter({ hasText: 'return root + trimmed;' }).waitFor();
      assert.equal(await removed.count(), sample.removed);
      assert.equal(await added.count(), sample.added);
    }
    await capture('05-tools-edit');
    for (const { page, first, second, desktop } of scenes) {
      await closePreview(page, second.locator(`${toolRows}[data-tool=edit] .tool-changes`));
      const failed = first.locator(`${toolRows}[data-tool=bash][data-state=error]`);
      await output(failed, desktop ? /2 fail\b/ : '2 项失败', testCommand);
    }
    await Promise.all([r, p].map(top));
    await capture('05-tools-terminal');
    for (const { first, second, desktop } of scenes) {
      await toggle(first.locator(`${toolRows}[data-tool=bash][data-state=error] .tool-summary`), false);
      const retry = second.locator(`${toolRows}[data-tool=bash][data-state=done]`);
      await output(retry, desktop ? /4 pass\b/ : '4 项通过', testCommand);
      await toggle(retry.locator('.tool-summary'), false);
      await output(first.locator(`${toolRows}[data-tool=eval]`), /D:\\\s*→\s*D:\s*D:\\demo\\\s*→\s*D:\\demo/, evalCode);
    }
    await Promise.all([r, p].map(top));
    await capture('05-tools-eval');
    for (const { turn, first, second } of scenes) {
      await toggle(first.locator(`${toolRows}[data-tool=eval] .tool-summary`), false);
      await toggle(title(second), false);
      await toggle(duration(turn), false);
    }
  });
}

/** 依次运行两轮，确保工具夹具的写入与修复来自对应的实际调用。 */
export async function visualToolCases({ product: p, prototype: r, matrix, capture, provider, workspace }) {
  const sample = await examples(r, workspace);
  const context = { p, r, matrix, capture, provider, sample, workspace };
  await freshChat(p);
  await mixedCases(context);
  assert.equal(await readFile(join(workspace, originalPath), 'utf8'), sample.original.replace(sample.before, sample.after));
  await writeFile(join(workspace, originalPath), sample.original);
  await rm(join(workspace, testsPath));
  await freshChat(p);
  await toolsCases(context);
}
