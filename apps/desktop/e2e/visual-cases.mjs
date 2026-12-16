/** 由桌面真实键鼠与隔离 SDK 触发场景；HTTP 测试模型只固定文本及工具调用。 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { send, settled } from './desktop.mjs';

const workbench = 'm2-s1-prototype/index.html';
const review = 'm2-s1-review/index.html';
const menu = page => page.locator('.cp-menu-permissions');
const choose = (page, key) => menu(page).locator(`[data-choice="${key}"]`);
const latest = page => page.locator('.stream-turn[data-latest]');
const queueDraft = '补充一个空数组的测试用例';
const question = '你希望使用哪种编程语言在本地实现快速排序？';
const ask = { tool: 'ask', args: { html: `<form><fieldset><legend>${question}</legend>
  <label><input type="radio" name="language" value="python">Python（保存为 quick_sort.py）</label>
  <label><input type="radio" name="language" value="ts">TypeScript（保存为 quickSort.ts）</label>
  <label><input type="radio" name="language" value="go">Go（保存为 quick_sort.go）</label></fieldset>
  <fieldset><legend>你偏好哪种快速排序实现方式？</legend>
  <label><input type="radio" name="algorithm" value="inplace">原地分区，减少额外内存</label>
  <label><input type="radio" name="algorithm" value="recursive">递归拆分，便于阅读</label></fieldset></form>` } };

async function picker(page, trigger, selector) {
  await page.locator(`#${trigger}`).click();
  await page.locator(selector).waitFor();
}

async function dismiss(page, selector) {
  await page.keyboard.press('Escape');
  await page.locator(selector).waitFor({ state: 'hidden' });
}

async function expand(page, selector) {
  const button = page.locator(selector).first();
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
  assert.equal(await button.getAttribute('aria-expanded'), 'true');
}

async function viewTool(page, name, selector) {
  const button = page.locator(`.tool-row[data-tool=${name}]:not([inert]) ${selector}`).first();
  await button.click();
  await page.locator('.pv-panel').waitFor();
}

async function assertRail(page, side) {
  const track = page.locator('.cp-track');
  await track.waitFor();
  await page.waitForFunction(side => {
    const t = document.querySelector('.cp-track')?.getBoundingClientRect();
    const k = document.querySelector('.cp-knob')?.getBoundingClientRect();
    return t && k && Math.abs(Math.abs(k.left + k.width / 2 - t[side]) - t.height / 2) <= 1;
  }, side);
  assert.equal(await page.locator('#effortSlider').inputValue(), side === 'left' ? '0' : '3');
}

async function previewMode(page, narrow) {
  await page.locator(narrow ? '.pv-panel.is-overlay' : '.pv-resize').waitFor();
  assert.equal(await page.locator('.pv-panel').evaluate(node => node.classList.contains('is-overlay')), narrow);
}

async function execution(page, name, evidence) {
  const selector = `.tool-row[data-tool=${name}]:not([inert])`;
  const row = page.locator(selector).first();
  await expand(page, `${selector} .tool-summary`);
  await row.locator('.tool-output').filter({ hasText: evidence }).waitFor();
  // 真实滚动展开后的工具详情，使窄窗也能看到整个表头。
  await row.locator('.tool-toolbar').scrollIntoViewIfNeeded();
}

/** 复用原型文本和文件内容作为输入，路径和命令由夹具固定，原型中的脚本、命令一律不执行。 */
async function examples(page, workspace) {
  const data = await page.evaluate(() => {
    const { original, edit, write, workspace, source, tests } = window.reviewSnapshots;
    const lines = f => f.rows.map(row => row.code).join('\n');
    const mixed = window.makeMixedSample(window.reviewSessions.find(s => s.id === 'mixed'));
    const tools = window.makeToolSample();
    return {
      mixed: { question: mixed.question, messages: mixed.messages },
      tools: { question: tools.question, messages: tools.messages },
      original: lines(original), workspace: lines(workspace), source: lines(source), tests: lines(tests),
      written: lines(write), before: lines({ rows: edit.rows.filter(row => row.op === '-') }),
      after: lines({ rows: edit.rows.filter(row => row.op === '+') }),
    };
  });
  await Promise.all(['src/workspace', 'docs', 'tests'].map(path => mkdir(join(workspace, path), { recursive: true })));
  await Promise.all([
    writeFile(join(workspace, 'src/workspace/path.ts'), data.original + '\n'),
    writeFile(join(workspace, 'docs/workspace.md'), data.workspace + '\n'),
    writeFile(join(workspace, 'cold-read.ts'), '\n'.repeat(356) + data.source + '\n'),
    writeFile(join(workspace, 'cold-read.test.ts'), '\n'.repeat(78) + data.tests + '\n'),
  ]);
  return data;
}

async function freshChat(page) {
  const button = page.locator('#newChatBtn');
  if (!await button.isVisible()) await page.locator('#sidebarToggleBtn').click();
  await button.click();
  await page.locator('#welcomeInput').waitFor();
}

/** 截取九项评审和模型、权限、预览等子状态；每项均分别执行明暗和窄窗。 */
export async function visualCases({ product: p, prototype: r, visit, matrix, capture, provider, workspace }) {
  await matrix(workbench, async () => {
    await r.locator('#welcomeInput').waitFor();
    await p.locator('#welcomeInput').waitFor();
    for (const page of [r, p]) {
      await page.waitForFunction(() => window.OmpParticles && document.querySelector('#piHeroCanvas')?.width > 0);
      assert.ok(await page.locator('#welcomeInput').isEditable());
    }
    await capture('01-titlebar');
    await capture('03-welcome');

    for (const page of [r, p]) {
      await picker(page, 'projectTrigger', '.cp-menu-projects');
      await page.locator('#projectSearch').fill('omp-bot');
      await page.locator('.cp-menu-projects .cp-list button').first().waitFor();
    }
    await capture('03-project-picker');
    for (const page of [r, p]) await page.locator('.cp-menu-projects .cp-list button').first().click();

    for (const page of [r, p]) await picker(page, 'branchTrigger', '.cp-menu-branches');
    await capture('03-branch-picker');
    for (const page of [r, p]) {
      await dismiss(page, '.cp-menu-branches');
      await picker(page, 'modelTrigger', '.cp-menu-models');
      const slider = page.locator('#effortSlider');
      await slider.press('Home');
      await assertRail(page, 'left');
      await slider.press('End');
      await page.locator('.cp-track.has-flow').waitFor();
      await assertRail(page, 'right');
    }
    await capture('03-model-picker');
    for (const page of [r, p]) {
      await page.locator('#currentModel').click();
      await page.locator('#modelSearch').waitFor();
    }
    await capture('03-model-list');
    for (const page of [r, p]) {
      await page.locator('#backToEffort').click();
      await page.locator('#resetEffort').click();
      await dismiss(page, '.cp-menu-models');
      await picker(page, 'permissionTrigger', '.cp-menu-permissions');
    }
    assert.deepEqual(await menu(p).locator('button').evaluateAll(rows => rows.map(row =>
      [row.querySelector('.cp-label')?.firstChild.textContent.trim(), row.getAttribute('aria-pressed'), !!row.querySelector('.cp-tick')])),
    [['请求批准', 'false', false], ['免审批', 'true', true]]);
    const hints = menu(p).locator('.cp-label small');
    assert.equal(await hints.count(), 2);
    assert.ok(await hints.evaluateAll(items => items.every(item =>
      item.scrollWidth <= item.clientWidth && item.scrollWidth <= item.parentElement.clientWidth)), '权限说明被裁切');
    await capture('03-permission-picker');
    for (const page of [r, p]) await dismiss(page, '.cp-menu-permissions');
  });
  assert.equal(provider.calls.length, 0, '选择器和欢迎页不得调起模型');

  await visit(`${review}#stream`);
  // 读取原型发布的第一轮样例，由真实 HTTP 模型端点返还同样正文，不在页面注入 DOM 或状态。
  const { question: prompt, answer } = await r.evaluate(() => {
    const { question, answer } = window.streamTurns.samples(window.reviewSessions[0])[0];
    return { question, answer };
  });
  const sample = await examples(r, workspace);
  provider.queue.push({ parts: answer.split(/(?<=\n\n)/) });
  await send(p, prompt);
  await settled(p, 'read_text');
  assert.match(await latest(p).locator('.stream-prose').innerText(), /复用缓存/);
  await matrix(`${review}#stream`, async () => {
    for (const page of [r, p]) {
      await page.locator('.stream-scroll').press('Control+Home');
      await page.locator('.stream-turn').first().getByText(prompt, { exact: true }).waitFor();
      await page.locator('.stream-snippet').first().waitFor();
      await page.waitForFunction(() => document.querySelector('.stream-scroll').scrollTop === 0);
    }
    await capture('04-conversation');
  });

  await matrix(workbench, async ({ narrow }) => {
    if (narrow) for (const page of [r, p]) await page.locator('#sidebarToggleBtn').click();
    for (const page of [r, p]) {
      const row = page === r ? page.locator('[data-session-row]').first() : page.locator('[data-session-row][aria-current=true]');
      await row.hover();
      await page.locator('.m2-hover-bubble').waitFor();
      await row.locator('[data-session-more]').click();
      await page.locator('.m2-action-menu .m2-menu-item').first().waitFor();
    }
    await capture('02-sidebar-status');
    for (const page of [r, p]) {
      await dismiss(page, '.m2-action-menu');
      if (narrow) await page.locator('#sidebarToggleBtn').click();
    }
  });

  await matrix(`${review}#search`, async () => {
    await p.keyboard.press('Control+k');
    for (const page of [r, p]) {
      await page.locator('.search-input').fill('缓存');
      await page.locator('.search-row mark').filter({ hasText: '缓存' }).first().waitFor();
    }
    await capture('06-search');
    await dismiss(p, '#overlay');
  });

  await matrix(`${review}#settings`, async () => {
    await p.keyboard.press('Control+,');
    for (const page of [r, p]) {
      await page.locator('.settings-categories').getByRole('button', { name: '外观' }).click();
      await page.locator('.settings-panel input[name=theme]:checked').waitFor({ state: 'attached' });
    }
    await capture('08-settings');
    await dismiss(p, '#overlay');
  });

  await matrix(`${review}#pool`, async () => {
    await p.locator('#workerPoolBtn').click();
    for (const page of [r, p]) await page.locator('.pool-usage strong').filter({ hasText: /\d+(?:\.\d+)? (MB|GB)/ }).waitFor();
    assert.ok((await p.locator('.pool-process .pool-pid').allTextContents()).length > 0, '生产浮层必须有实际进程');
    await capture('07-resources');
    await dismiss(p, '.pool-panel');
  });

  await freshChat(p);
  const { mixed, tools, before, after, written } = sample;
  provider.queue.push(
    { parts: [mixed.messages[0]], tool: 'read', args: { path: 'cold-read.ts:358-372:raw' } },
    { tool: 'read', args: { path: 'cold-read.test.ts:79-90:raw' } },
    { parts: [mixed.messages[1]], tool: 'bash', args: { command: 'printf "visual-probe-ok\\n"' } },
    { parts: [mixed.messages[2]] });
  await send(p, mixed.question, 'button');
  await settled(p, '仍可能读到旧正文');
  await expand(p, '.stream-turn[data-latest] .stream-duration');
  await matrix(`${review}#mixed`, async () => {
    // 混合评审自带真实回放时钟。只运行一次公开回放，四组截图均在到达相同终态后采集。
    await r.locator('.stream-turn[data-stage=done]').waitFor({ timeout: 30000 });
    await expand(r, '.stream-duration');
    await r.locator('.stream-scroll').press('Control+Home');
    await p.locator('.stream-scroll').press('Control+Home');
    await Promise.all([p, r].map(page => page.waitForFunction(() => document.querySelector('.stream-scroll').scrollTop === 0)));
    for (const page of [r, p]) {
      const turn = page === p ? latest(p) : r.locator('.stream-turn');
      assert.ok(await turn.locator('.mixed-flow > .stream-prose').count() >= 2);
      assert.equal(await turn.locator('.stream-footer').count(), 1);
    }
    await capture('04-mixed-flow');
  }, { keepPrototype: true });

  await freshChat(p);
  provider.queue.push(
    { parts: [tools.messages[0]], tool: 'read', args: { path: 'docs/workspace.md:7-11:raw' } },
    { tool: 'read', args: { path: 'src/workspace/path.ts:3-6:raw' } },
    { tool: 'eval', args: { language: 'js', code: 'print(21 * 2)', title: '计算乘积' } },
    { tool: 'write', args: { path: 'tests/workspace-path.test.ts', content: written + '\n' } },
    { parts: [tools.messages[1]], tool: 'edit', args: {
      input: `@@:open src/workspace/path.ts\n@@:find\n${before}\n@@:rep\n${after}` } },
    { tool: 'bash', args: { command: 'printf "visual-terminal-ok\\n"' } },
    { parts: [tools.messages[2]] });
  await send(p, tools.question, 'button');
  await settled(p, '已修复根目录');
  assert.equal(await readFile(join(workspace, 'src/workspace/path.ts'), 'utf8'), sample.original.replace(before, after) + '\n');
  assert.equal(await readFile(join(workspace, 'tests/workspace-path.test.ts'), 'utf8'), written + '\n');
  await expand(p, '.stream-turn[data-latest] .stream-duration');
  await matrix(`${review}#tools`, async ({ narrow }) => {
    await expand(r, '.stream-duration');
    for (const page of [r, p]) {
      await viewTool(page, 'read', '.tool-file');
      await previewMode(page, narrow);
      await page.locator('.pv-row[data-mark=focus]').first().waitFor();
      assert.equal(await page.locator('.pv-row[data-mark=focus]').count(), 5);
      assert.equal((await page.locator('.pv-path > div').innerText()).trim(), 'docs');
    }
    await p.locator('.pv-panel').getByText('Windows 根目录', { exact: false }).first().waitFor();
    await capture('05-tools-file');
    for (const page of [r, p]) {
      await page.locator('.pv-close').click();
      await viewTool(page, 'write', '.tool-changes');
      await previewMode(page, narrow);
      await page.locator('.pv-row[data-mark=add]').first().waitFor();
    }
    await p.locator('.pv-row[data-mark=add]').filter({ hasText: '保留盘符根目录' }).waitFor();
    await capture('05-tools-diff');
    for (const page of [r, p]) {
      await page.locator('.pv-close').click();
      await viewTool(page, 'edit', '.tool-changes');
      await previewMode(page, narrow);
      await page.locator('.pv-row[data-mark=remove]').first().waitFor();
    }
    await p.locator('.pv-row[data-mark=remove]').filter({ hasText: before.trim() }).waitFor();
    await p.locator('.pv-row[data-mark=add]').filter({ hasText: 'return root + trimmed;' }).waitFor();
    await capture('05-tools-edit');
    for (const page of [r, p]) {
      await page.locator('.pv-close').click();
      await execution(page, 'bash', page === p ? 'visual-terminal-ok' : '项');
    }
    await capture('05-tools-terminal');
    for (const page of [r, p]) await execution(page, 'eval', page === p ? '42' : '→');
    await capture('05-tools-eval');
  });

  await picker(p, 'permissionTrigger', '.cp-menu-permissions');
  await choose(p, 'always-ask-cached').click();
  provider.queue.push({ tool: 'write', intent: '写入验收文件', args: { path: 'visual-approval.txt', content: '审批后写入\n' } },
    { parts: ['审批完成。'] });
  await send(p, '在本地实现快速排序', 'button');
  await p.locator('.qa-card[data-prompt=approval]').filter({ hasText: 'visual-approval.txt' }).waitFor();
  await assert.rejects(readFile(join(workspace, 'visual-approval.txt')), { code: 'ENOENT' });
  await send(p, queueDraft, 'button');
  await p.locator('[data-queue=mode]').click();
  await p.locator('#dockQueue').getByText(queueDraft, { exact: true }).waitFor();
  await matrix(`${workbench}?scene=chat&review=dock&case=approval`, async () => {
    for (const page of [r, p]) {
      await page.locator('.qa-card[data-prompt=approval]').waitFor();
      await page.locator('#dockQueue').getByText(queueDraft, { exact: true }).waitFor();
    }
    await capture('09-dock');
  });
  await p.locator('[data-queue=withdraw]').click();
  await p.locator('.qa-commit').click();
  await settled(p, '审批完成');
  assert.equal(await readFile(join(workspace, 'visual-approval.txt'), 'utf8'), '审批后写入\n');

  provider.queue.push(ask, { parts: ['问答完成。'] });
  await send(p, '请先问我几个问题', 'button');
  await matrix(`${workbench}?scene=chat&review=dock&case=multiple`, async () => {
    for (const page of [r, p]) {
      await page.locator('.qa-card[data-prompt=ask]').getByText(question, { exact: true }).waitFor();
    }
    await capture('09-question');
  });
  await p.locator('.qa-card [data-pick]').first().click();
  await p.locator('.qa-commit').click();
  await p.locator('.qa-card').getByText('你偏好哪种快速排序实现方式？', { exact: true }).waitFor();
  await p.locator('.qa-card [data-pick]').first().click();
  await p.locator('.qa-commit').click();
  await settled(p, '问答完成');
  assert.match(JSON.stringify(provider.calls.at(-1).messages.findLast(message => message.role === 'tool')?.content), /language.*python.*algorithm.*inplace/s);
}
