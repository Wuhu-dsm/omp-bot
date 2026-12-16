/** 在实际 SDK 响应的思考、正文与终态边界验收同一轮的显示和回看。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineResponsesProvider } from './summary-provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/stream');
const latest = '.stream-turn[data-latest]';
const groupSelector = '.mixed-flow > .mixed-group[data-group]';
const titleSelector = 'button.mixed-title.stream-toggle';
const rowSelector = '.mixed-list .tool-row';
const files = {
  '交付清单.txt': '交付范围：桌面工作台。\n保留记录与回看入口。\n',
  '复核说明.txt': '复核方式：先查资料，再验证本地命令。\n验证失败后保留原记录。\n',
  '运行约定.txt': '检查目录：当前工作区。\n记录每次检查的结果。\n',
};
const [checklist, notes, runbook] = Object.keys(files);
const summaryTitle = '交付范围已确认。';
const summaryLead = '已读取交付清单和复核说明。接下来核对本地运行环境，并保留两次检查的结果。';
const summaryTail = Array.from({ length: 10 }, (_, i) => `\n第 ${i + 1} 项：核对交付记录与运行约定。`).join('');
const summaryBody = summaryLead + summaryTail;
const firstProse = '交付范围与说明一致。接下来检查本地运行状态。';
const finalProse = '本地检查重试通过，原失败记录仍可回看。';
const failIntent = '检查本地运行状态';
const retryIntent = '重试本地运行检查';
const failureCount = /\d+\s*次失败/;
const read = (file, intent) => ({ tool: 'read', args: { path: `${file}:1:raw` }, intent });
const bash = (command, intent) => ({ tool: 'bash', args: { command }, intent });

/** 可见的失败必须落在对话和组内滚动区内，不能只是挂载在 DOM。 */
async function inViewport(row) {
  assert.ok(await row.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const panes = [el.closest('.stream-scroll'), el.closest('.mixed-list')];
    return el.getClientRects().length > 0 && bounds.top >= 0 && bounds.bottom <= innerHeight && panes.every(pane => {
      const { top, bottom } = pane.getBoundingClientRect();
      return bounds.top >= top - 1 && bounds.bottom <= bottom + 1;
    });
  }), '首次失败应直接落在可见范围内');
}

async function assertFocused(locator) {
  assert.ok(await locator.evaluate(el => el === document.activeElement), '键盘焦点没有回到应有的控件');
}

/** 宽窗可在预览仍打开时收起来源组；窄窗覆盖时先归还到来源行。 */
async function checkKeyboard(page, group, wide) {
  const title = group.locator(titleSelector);
  const source = group.locator(`${rowSelector}[data-tool=read] button.tool-read.tool-file`);
  const panel = page.getByRole('complementary', { name: '文件预览' });
  await source.press('Enter');
  await panel.getByText('检查目录：当前工作区。', { exact: true }).waitFor();
  if (wide) {
    await title.press('Space');
    await source.waitFor({ state: 'detached' });
    // 离开刚收起的组头，确保 Escape 必须实际执行归焦，而不是碰巧仍聚焦在组头。
    await panel.focus();
    await assertFocused(panel);
  }
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  if (!wide) {
    await assertFocused(source);
    await title.press('Space');
    await source.waitFor({ state: 'detached' });
  }
  await assertFocused(title);
  assert.equal(await title.getAttribute('aria-expanded'), 'false');
  assert.doesNotMatch(await title.innerText(), failureCount);
  await page.keyboard.press('Enter');
  await group.locator(`${rowSelector}[data-state=error]`).waitFor();
  assert.equal(await title.getAttribute('aria-expanded'), 'true');
  await assertFocused(title);
}

/** 按节点状态推进各帧，不靠固定延时或注入会话数据。 */
async function capture(win, name, size, gates) {
  const { page, shot, events } = win;
  const { publish, more, prose, mixed, answer } = gates;
  const turn = page.locator(latest);
  const groups = turn.locator(groupSelector);
  const first = groups.first();
  const firstTitle = first.locator(titleSelector);
  const next = groups.nth(1);
  const nextTitle = next.locator(titleSelector);
  const failure = next.locator(`${rowSelector}[data-tool=bash][data-state=error]`);
  const retry = next.locator(`${rowSelector}[data-tool=bash][data-state=done]`);
  const summary = turn.locator('.mixed-summary');
  const frame = state => shot(`${name}-${state}`);

  await send(page, '核对交付清单，并重试未通过的本地检查。');
  await page.locator(`${latest}[data-stage=work]`).waitFor();
  await firstTitle.locator('span').filter({ hasText: /^思考中$/ }).waitFor();
  const groupId = await first.getAttribute('data-group');
  assert.ok(groupId);
  assert.equal(await groups.count(), 1);
  const readBundle = first.locator('[data-read-bundle] > button');
  assert.equal(await readBundle.getAttribute('aria-expanded'), 'false');
  assert.match(await readBundle.innerText(), /已读取 2 个文件/);
  await readBundle.press('Enter');
  assert.deepEqual(await first.locator(`${rowSelector}[data-tool=read][data-state=done] .tool-name`).allTextContents(),
    [checklist, notes]);
  assert.deepEqual(await first.locator(`${rowSelector} .tool-range`).allInnerTexts(), ['的第 1 行', '的第 1 行']);
  await readBundle.press('Space');
  await first.locator(rowSelector).first().waitFor({ state: 'detached' });
  assert.equal(await turn.locator('.mixed-summary, .mixed-thought, .stream-thinking, .stream-prose').count(), 0);
  await page.waitForFunction(selector => {
    const time = document.querySelector(`${selector} .mixed-title time`);
    return Number.parseFloat(time?.textContent) >= 1;
  }, latest);
  await frame('waiting');
  const waitingTime = Number.parseFloat(await firstTitle.locator('time').innerText());

  publish.resolve();
  await firstTitle.getByText(summaryTitle, { exact: true }).waitFor();
  const body = summary.getByRole('region', { name: '思考摘要' });
  const toggle = summary.locator('.stream-thinking');
  await toggle.waitFor();
  assert.equal(await toggle.locator('span').innerText(), summaryTitle);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(await body.isHidden());
  await frame('summary-collapsed');
  if (more) {
    const dots = toggle.locator('.omp-think-dots');
    await dots.waitFor();
    more.resolve(summaryTail);
    await dots.waitFor({ state: 'detached' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(await body.isHidden());
  }
  await toggle.press('Enter');
  await body.filter({ hasText: summaryBody }).waitFor();
  assert.equal(await first.getAttribute('data-group'), groupId);
  assert.equal(await body.textContent(), summaryBody);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(await body.evaluate(el => el.clientHeight < el.scrollHeight && el.scrollHeight - el.clientHeight - el.scrollTop <= 1));
  await body.press('Home');
  await page.waitForFunction(el => el.scrollTop === 0, await body.elementHandle());
  assert.equal(await firstTitle.locator('time').count(), 1);
  assert.equal(await toggle.locator('time').count(), 1);
  assert.ok(Number.parseFloat(await firstTitle.locator('time').innerText()) >= waitingTime, '摘要到达不重置累计用时');
  assert.equal(await turn.locator('.stream-prose').count(), 0);
  await frame('summary');
  await toggle.click();
  await body.waitFor({ state: 'hidden' });
  assert.equal(await toggle.locator('span').innerText(), summaryTitle);
  assert.equal(await firstTitle.locator('span').innerText(), summaryTitle);

  prose.resolve();
  const visibleProse = turn.locator('.stream-prose').filter({ hasText: firstProse });
  await visibleProse.waitFor();
  await page.locator(`${latest}[data-stage=answer]`).waitFor();
  await summary.waitFor({ state: 'detached' });
  await first.locator(rowSelector).first().waitFor({ state: 'detached' });
  assert.equal(await first.getAttribute('data-group'), groupId);
  assert.equal(await firstTitle.getAttribute('aria-expanded'), 'false');
  assert.match(await firstTitle.innerText(), /读取了 2 个文件/);
  assert.equal(await groups.count(), 1, '正文出现时应结算上一组，不预建下一组');
  assert.equal(await visibleProse.evaluate(el => getComputedStyle(el.closest('.desktop-markdown') ?? el).animationName), 'none');
  await frame('split');

  mixed.resolve();
  await retry.waitFor();
  await failure.waitFor();
  assert.equal(await groups.count(), 2);
  assert.doesNotMatch(await nextTitle.innerText(), failureCount);
  assert.equal(await failure.locator('.tool-title').innerText(), failIntent);
  assert.equal(await retry.locator('.tool-title').innerText(), retryIntent);
  assert.equal(await next.locator(`${rowSelector}[data-state=error]`).count(), 1);
  assert.ok(await visibleProse.evaluate(el => {
    const groups = el.closest('.mixed-flow').querySelectorAll('.mixed-group');
    return Boolean(groups[0].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      Boolean(el.compareDocumentPosition(groups[1]) & Node.DOCUMENT_POSITION_FOLLOWING);
  }), '正文应保留在两个执行组之间');
  await inViewport(failure);
  await frame('failure');

  answer.resolve();
  await settled(page, finalProse);
  const duration = turn.locator('.stream-duration');
  assert.equal(await duration.getAttribute('aria-expanded'), 'false');
  assert.equal(await turn.locator('.tool-row, .mixed-summary, .stream-thinking').count(), 0);
  await duration.click();
  await failure.waitFor();
  assert.equal(await firstTitle.getAttribute('aria-expanded'), 'false');
  assert.doesNotMatch(await firstTitle.innerText(), failureCount);
  assert.equal(await nextTitle.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await next.locator(rowSelector).evaluateAll(rows => rows.map(row => [row.dataset.tool, row.dataset.state])),
    [['read', 'done'], ['bash', 'error'], ['bash', 'done']]);
  await inViewport(failure);
  await frame('history');

  await firstTitle.press('Enter');
  await readBundle.press('Enter');
  await first.locator(`${rowSelector}[data-tool=read]`).last().waitFor();
  assert.equal(await firstTitle.getAttribute('aria-expanded'), 'true');
  await firstTitle.press('Space');
  await first.locator(rowSelector).first().waitFor({ state: 'detached' });
  await checkKeyboard(page, next, size.width === 1280);
  await retry.locator('.tool-summary').press('Enter');
  await retry.locator('.tool-output').filter({ hasText: '本地检查通过' }).waitFor();

  // 桥事件只读，用来证明空等待与摘要确实取自 SDK，而非界面文字恰好相同。
  const session = events.flatMap(entry => entry.kind === 'session_event' ? [entry.event] : []);
  const start = session.findIndex(event => event.deltaKind === 'thinking' && !event.delta);
  const readEnd = session.findLastIndex((event, i) => i < start && event.type === 'tool_end' && event.toolName === 'read');
  assert.ok(start > readEnd && readEnd >= 0);
  const end = session.findIndex(event => event.deltaKind === 'thinking_end' && event.thinkingSummary === true);
  assert.ok(end > start);
  // SDK 为流式 summary_part.done 追加段尾分隔符；不应改变标题、正文或把内容呈现两次。
  const finalSummary = session[end].delta.trimEnd();
  assert.equal(finalSummary, `${summaryTitle}\n\n${summaryBody}`);
  // SDK 脱敏层可能在结束帧前补发同文增量。服务商是否流式以线路为准，桥上核对可见内容一致。
  const deltas = session.slice(start + 1, end).filter(event => event.deltaKind === 'thinking' && event.delta);
  const content = deltas.map(event => event.delta).join('').trimEnd();
  if (content) assert.equal(content, finalSummary);
  const bashResults = session.filter(event => event.type === 'tool_end' && event.toolName === 'bash');
  assert.deepEqual(bashResults.map(event => event.payload?.exitCode ?? 0), [7, 0]);
}

/** 首句尚未断句时，后续增量仍属于标题，不能反复执行展开时的置顶。 */
async function growingHeading(page, provider) {
  const [next, last, finish] = Array.from({ length: 3 }, () => Promise.withResolvers());
  const start = '正在按交付清单核对各目录下的运行记录，'.repeat(36);
  const middle = '接下来检查复核说明，'.repeat(16);
  const tail = '最后汇总检查结果，'.repeat(16);
  provider.queue.push([{ text: '继续核对。' }, { summary: start + middle + tail, after: finish.promise,
    summaryDeltas: [start, next.promise, last.promise] }, { text: '复核完成。' }]);
  try {
    await send(page, '继续核对运行记录');
    const turn = page.locator(latest);
    await turn.getByRole('button', { name: '展开完整标题' }).click();
    const body = turn.getByRole('region', { name: '思考摘要' });
    const area = await body.elementHandle();
    assert.equal(await body.evaluate(el => el.scrollTop), 0);
    await body.press('PageDown');
    await page.waitForFunction(el => el.scrollTop > 0 && el.scrollTop + el.clientHeight < el.scrollHeight, area);
    next.resolve(middle);
    await body.filter({ hasText: '接下来检查复核说明' }).waitFor();
    assert.ok(await body.evaluate(el => el.scrollTop > 0 && el.scrollTop + el.clientHeight < el.scrollHeight));
    await body.press('End');
    const atEnd = el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
    await page.waitForFunction(atEnd, area);
    last.resolve(tail);
    await body.filter({ hasText: '最后汇总检查结果' }).waitFor();
    await page.waitForFunction(atEnd, area);
    finish.resolve();
    await settled(page, '复核完成。');
  } finally {
    next.resolve(middle);
    last.resolve(tail);
    finish.resolve();
  }
}

/** 逐一运行四种真实窗口组合，使用各自的配置、会话和临时工作区。 */
export async function summaryFrames() {
  const root = await mkdtemp(join(tmpdir(), 'omp-summary-frames-'));
  let provider;
  try {
    await mkdir(output, { recursive: true });
    provider = await offlineResponsesProvider();
    for (const size of [{ width: 1280, height: 800 }, { width: 680, height: 600 }]) {
      for (const theme of ['light', 'dark']) {
        const name = `${size.width}-${theme}`;
        const home = join(root, name);
        const workspace = join(home, '验收项目');
        const agent = join(home, 'agent');
        await Promise.all([workspace, agent, join(home, 'natives')].map(path => mkdir(path, { recursive: true })));
        await Promise.all([provider.configure(agent), ...Object.entries(files).map(([file, content]) =>
          writeFile(join(workspace, file), content))]);
        const gates = Object.fromEntries(['publish', 'prose', 'mixed', 'answer'].map(key => [key, Promise.withResolvers()]));
        const streamed = theme === 'dark';
        if (streamed) gates.more = Promise.withResolvers();
        const firstDelta = `${summaryTitle}\n\n${summaryLead}`;
        provider.queue.push(
          [read(checklist, '读取交付清单')],
          [read(notes, '查看复核说明')],
          // SDK 可在重试前缓冲开始帧。首个 reasoning 项没有可显示文字，后续项才发布摘要。
          [{ text: ' ' }, { summary: '' }, { summary: `${summaryTitle}\n\n${summaryBody}`, open: gates.publish.promise, after: gates.prose.promise,
            summaryDeltas: streamed ? [firstDelta, gates.more.promise] : undefined },
          { text: firstProse, after: gates.mixed.promise }, read(runbook, '查看运行约定')],
          [bash("printf '本地检查失败\\n'; exit 7", failIntent)],
          [bash("printf '本地检查通过\\n'", retryIntent)],
          [{ text: finalProse, before: gates.answer.promise }],
        );
        let win;
        try {
          win = await openWindow(home, workspace, output, false, { initialSize: size, switches: ['--force-device-scale-factor=1'],
            media: { colorScheme: theme, reducedMotion: 'reduce' } });
          const { page } = win;
          await page.waitForFunction(({ width, height }) => innerWidth === width && innerHeight === height, size);
          if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
          await page.locator(`html[data-theme=${theme}]`).waitFor({ state: 'attached' });
          assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
          await capture(win, name, size, gates);
          assert.deepEqual(provider.sentDeltas.splice(0), streamed ? [firstDelta, summaryTail] : []);
          if (streamed && size.width === 680) await growingHeading(page, provider);
          assert.equal(provider.queue.length, 0);
          await win.close();
        } catch (error) {
          if (win) await win.failure(error);
          throw error;
        } finally {
          for (const gate of Object.values(gates)) gate.resolve();
        }
      }
    }
    console.log('Responses 摘要、正文断组、失败重试、键盘归焦及双尺寸双主题截图通过');
  } finally {
    try { await provider?.close(); }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
  }
}
