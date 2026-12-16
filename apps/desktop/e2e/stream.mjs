/** 用分段模型响应卡住参数生成和思考边界，验证已执行的工具、正文和实时提示。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { summaryFrames } from './summary-frames.mjs';
import { checkTimer } from './usage.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-stream-'));
const workspace = join(root, '验收项目');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/stream');
const beforeArgs = Promise.withResolvers();
const afterThinking = Promise.withResolvers();
const nextArgs = Promise.withResolvers();
const reply = Promise.withResolvers();
const intent = 'Check project environment';
const heading = 'Inspecting the desktop build';
const command = 'printf "desktop-result\\n"';
const summary = '已取得环境信息，正在核对输出。';
const latest = '.stream-turn[data-latest]';
const visible = '.tool-row:visible';
let provider;
let win;

async function checkBash(row) {
  const button = row.locator('.tool-summary');
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  assert.equal(await row.locator('.tool-title').innerText(), intent);
  assert.equal(await button.getAttribute('title'), intent);
  assert.doesNotMatch(await row.innerText(), /已运行|printf|desktop-result/);
  assert.match(await row.locator('.tool-exit').getAttribute('aria-label'), /^成功/);
  await button.click();
  await row.locator('.tool-output').filter({ hasText: 'desktop-result' }).waitFor();
  assert.equal(await row.locator('.tool-input code').textContent(), command);
}

/** 同一思考阶段跨主题、尺寸观察，不能重放或插入页面状态。 */
async function thoughtFrames({ page, app, shot }, state) {
  for (const [width, height] of [[680, 600], [1280, 800]]) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    for (const theme of ['light', 'dark']) {
      if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
      await page.locator(`html[data-theme=${theme}]`).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot(`${width}-${theme}-${state}`);
    }
  }
}

async function active(win) {
  const { page, shot, events } = win;
  const turn = page.locator(latest);
  const rows = turn.locator(visible);
  const thinking = turn.locator('.stream-thinking');
  const beforeText = Promise.withResolvers();
  provider.queue.push(
    { parts: ['先检查本地环境。'], tool: 'bash', args: { command }, intent, waitFor: beforeText.promise, waitForArgs: beforeArgs.promise },
    { thinking: ['**Inspecting ', 'the desktop build**\n\n已取得环境信息，', '正在核对输出。'], waitAfterThinking: afterThinking.promise,
      parts: ['\n\n'], tool: 'bash', intent: '确认运行目录', args: { command: 'printf "directory-ok\\n"' }, waitForArgs: nextArgs.promise },
    { thinking: ['正在整理两次检查的结果。'], hold: true },
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await send(page, '检查本地环境并说明结果');
  const waiting = turn.locator('.stream-waiting');
  const label = waiting.getByText('工作中', { exact: true });
  await label.waitFor();
  assert.equal(await waiting.locator('time').count(), 1);
  await checkTimer(label);
  assert.ok(await label.evaluate(el => el.getAnimations().some(a => a.playState === 'running')));
  await shot('working', true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await label.evaluate(el => el.getAnimations().length), 0);
  assert.ok(await label.isVisible());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  beforeText.resolve();
  await turn.locator('.stream-prose').filter({ hasText: '先检查本地环境。' }).waitFor();
  assert.equal(await waiting.count(), 0);
  await turn.locator('.stream-preparing').waitFor({ timeout: 3000 });
  assert.equal(events.filter(e => e.event?.type === 'tool_start').length, 0);
  await shot('preparing');
  beforeArgs.resolve();
  await thinking.waitFor();
  await rows.first().waitFor();
  const title = turn.locator('.mixed-title');
  await title.getByText(heading, { exact: true }).waitFor();
  assert.equal(await thinking.locator('span').innerText(), heading);
  await checkTimer(title.locator('span'));
  assert.equal(await title.locator('time').count(), 1);
  assert.equal(await thinking.locator('time').count(), 1);
  assert.equal(await thinking.getAttribute('aria-expanded'), 'false');
  assert.ok(!(await turn.innerText()).includes(summary));
  await thoughtFrames(win, 'thought');
  await thinking.press('Enter');
  const detail = turn.getByRole('region', { name: '思考内容' });
  await detail.filter({ hasText: summary }).waitFor();
  assert.equal(await detail.textContent(), summary);
  assert.equal(await title.getAttribute('aria-expanded'), 'false');
  await thoughtFrames(win, 'expanded');
  assert.ok(await thinking.evaluate(el => el.getBoundingClientRect().top >=
    el.closest('.stream-turn').querySelector('.tool-row').getBoundingClientRect().bottom));
  assert.equal(await turn.locator('.stream-plan').count(), 0);
  await shot('thinking');
  await checkBash(rows.first());
  await shot('command');
  await page.locator('#newChatBtn').click();
  await page.locator('#welcomeInput').waitFor();
  await page.locator('[data-session-row]').first().click();
  await turn.locator('.stream-thought').filter({ hasText: summary }).waitFor();
  await rows.first().locator('.tool-output').filter({ hasText: 'desktop-result' }).waitFor();
  afterThinking.resolve();
  await thinking.waitFor({ state: 'hidden' });
  await title.getByText(intent, { exact: true }).waitFor();
  assert.equal(await turn.locator('.stream-preparing, .stream-waiting').count(), 0);
  assert.equal(await rows.count(), 1, '空白不是新正文，不得折叠执行行');
  assert.equal(await rows.first().locator('.tool-summary').getAttribute('aria-expanded'), 'true');
  await rows.first().locator('.tool-summary').click();
  // 离开刚刚切回的会话和命令行，避免悬浮提示挡住成功组头。
  await page.mouse.move(10, 15);
  await shot('bash-success');
  nextArgs.resolve();
  await thinking.waitFor();
  assert.equal(await title.locator('span').innerText(), '思考中');
  assert.equal(await thinking.locator('span').innerText(), '思考中');
  assert.equal(await thinking.getAttribute('aria-expanded'), 'false');
  await thinking.click();
  await turn.locator('.stream-thought').filter({ hasText: '正在整理两次检查的结果。' }).waitFor();
  assert.deepEqual(await rows.locator('.tool-title').allInnerTexts(), [intent, '确认运行目录']);
  assert.equal(events.filter(e => e.event?.type === 'tool_end' && !e.event.isError).length, 2);
  await shot('continued');
  await page.locator('#sendChatBtn[data-action=stop]').click();
  await settled(page, '已停止');
  assert.equal(await thinking.count(), 0);
  assert.ok(events.find(e => e.event?.type === 'agent_end')?.event.settlement?.anchorId, '停止后缺少可回看的持久化锚点');
  await turn.locator('.stream-duration').click();
  await turn.locator('.mixed-title[aria-expanded=false]').filter({ hasText: '执行了 2 条命令' }).press('Enter');
  await rows.last().waitFor();
  assert.equal(await rows.count(), 2);
  assert.doesNotMatch(await turn.innerText(), /正在整理|正在核对|printf/);
  await shot('stopped');

  provider.queue.push({ tool: 'bash', intent: '核对工具输出', args: { command: 'printf "ok\\n"; sleep 2' } },
    { thinking: ['核对成功。'], waitAfterThinking: reply.promise, parts: ['检查通过。'] });
  await send(page, '再次检查');
  const running = turn.locator('[data-tool=bash][data-state=running]:not([inert])');
  await running.waitFor();
  assert.equal(await running.locator('.tool-summary').getAttribute('aria-expanded'), 'false');
  assert.equal(await title.locator('span').innerText(), '核对工具输出');
  assert.equal(await rows.count(), 1);
  await shot('running');
  await thinking.click();
  await turn.locator('.stream-thought').filter({ hasText: '核对成功。' }).waitFor();
  reply.resolve();
  await settled(page, '检查通过。');
  assert.equal(await page.locator('.stream-thinking, .stream-preparing').count(), 0);
}

/** 不能只检查 DOM 存在；停驻区变高时，最新执行行仍须在视口内。 */
async function longAnswer({ page, shot, app }) {
  const start = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const scroll = page.locator('.stream-scroll');
  const turn = page.locator(latest);
  async function inView(row) {
    await row.waitFor();
    await page.waitForFunction(el => {
      const area = el.closest('.stream-scroll').getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      return bounds.top >= area.top && bounds.bottom <= area.bottom && bounds.height > 0;
    }, await row.elementHandle(), { timeout: 3000 });
  }
  provider.queue.push(
    { parts: [Array.from({ length: 26 }, (_, n) => `已核对第 ${n + 1} 个目录。`).join('\n\n')],
      tool: 'bash', args: { command }, intent, waitForArgs: start.promise },
    { thinking: [summary], waitAfterThinking: finish.promise, parts: ['目录检查通过。'] },
  );
  await scroll.press('Control+End');
  await page.locator('.stream-bottom').waitFor({ state: 'hidden' });
  await page.locator('#permissionTrigger').click();
  await page.locator('[data-choice=always-ask-cached]').click();
  await send(page, '检查目录并确认执行结果');
  await inView(turn.locator('.stream-preparing'));
  start.resolve();
  await page.locator('.qa-card[data-prompt=approval]').waitFor();
  assert.equal(await page.locator('#dockTitle').innerText(), `允许${intent}？`);
  await inView(turn.locator(visible));
  await shot('approval');
  await page.locator('.qa-commit').click();
  await inView(turn.locator('.stream-thinking'));
  await turn.locator('.stream-thinking').click();
  await inView(turn.locator('.stream-thought').filter({ hasText: summary }));
  await shot('following');
  await scroll.press('Control+Home');
  await page.locator('.stream-bottom').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 760));
  await page.waitForFunction(() => innerHeight < 800);
  await inView(page.locator('.stream-user').first());
  await scroll.press('Control+End');
  await inView(turn.locator('.stream-thinking'));
  finish.resolve();
  await settled(page, '目录检查通过。');
  await inView(turn.locator('.stream-footer'));
}

try {
  await Promise.all([workspace, agent, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  provider = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false, { switches: ['--force-device-scale-factor=1'] });
  await active(win);
  await win.close();
  win = await openWindow(root, workspace, output, false, { switches: ['--force-device-scale-factor=1'] });
  const { page } = win;
  await page.locator('[data-session-row]').click();
  await page.locator(`${latest} .stream-prose`).filter({ hasText: '检查通过。' }).waitFor();
  await page.locator('.stream-scroll').press('Control+Home');
  const first = page.locator('.stream-turn').filter({ hasText: '检查本地环境并说明结果' });
  await first.locator('.stream-duration').click();
  await first.locator('.mixed-title[aria-expanded=false]').filter({ hasText: '执行了 2 条命令' }).click();
  await checkBash(first.locator(visible).first());
  assert.equal(await page.locator('.stream-thinking, .stream-preparing').count(), 0);
  assert.equal(win.pids.size, 0);
  await win.shot('reopened');
  await longAnswer(win);
  provider.queue.push({ error: 'Request exceeds context window' });
  await send(page, '检查模型错误提示');
  await settled(page, 'Request exceeds context window');
  await win.shot('english-error');
  await win.close();
  win = undefined;
  console.log('正文后工具参数、连续调用、思考切换、停止回看、Bash 意图与冷重开通过');
  await summaryFrames();
} catch (error) {
  if (win) await win.failure(error);
  throw error;
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
