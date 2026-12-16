/** 两级实窗验收：同一套生产产物、临时项目与隔离的 SDK 会话目录。 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { openWindow, send, settled, assertFlow } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { offline } from './offline.mjs';
import { addColdProject, coldNavigation } from './navigation.mjs';

const live = process.argv.includes('--live');
const root = await mkdtemp(join(tmpdir(), 'omp-desktop-'));
const workspace = join(root, '验收项目');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1', live ? 'live' : 'offline');
const provider = process.env.OMP_M0_PROVIDER || 'workbuddy';
const model = process.env.OMP_M0_MODEL_ID || 'cn:deepseek-v4-flash';
const ids = [randomBytes(8).toString('hex'), randomBytes(8).toString('hex')];
const files = ['probe.txt', 'second.txt'];
let stub;
let streamed;
let metrics;
let rendered;

async function setup() {
  await Promise.all([agent, workspace, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  await Promise.all(files.map((path, index) => writeFile(join(workspace, path), `${live ? '校验值' : '离线随机量'}=${ids[index]}\n`)));
  if (!live) {
    stub = await offlineProvider(agent);
    return;
  }
  const config = process.env.OMP_BOT_AGENT_DIR || join(homedir(), '.omp', 'agent');
  // 配置不进入仓库或证据目录。Worker 仍按生产路径自行发现本机提供商。
  for (const name of ['models.yml', 'models.db']) await copyFile(join(config, name), join(agent, name));
}

async function launch(run, pick = false) {
  const win = await openWindow(root, workspace, output, pick);
  try {
    const report = await run(win);
    const [tab] = await win.page.evaluate(() => window.ompDesktop.host.listTabs());
    assert.ok(tab.sessionPath.startsWith(join(agent, 'sessions') + sep));
    assert.equal(tab.cwd, workspace);
    assert.equal(tab.isStreaming, false);
    await win.close();
    return { path: tab.sessionPath, report };
  } catch (error) { return win.failure(error); }
}

// 静态解析会在块之间插入不可见的换行节点。这里检查实际排版，Markdown 原文另做逐字校验。
async function visibleReply(page) {
  return page.locator('.stream-turn[data-latest]').evaluate(turn => {
    const title = turn.querySelector('.stream-prose h2').getBoundingClientRect();
    const user = turn.querySelector('.stream-user').getBoundingClientRect();
    return {
      text: [...turn.querySelectorAll('.stream-prose')].map(block => block.innerText),
      code: [...turn.querySelectorAll('.stream-prose code')].map(code => code.textContent),
      titleOffset: Math.round(title.top - user.bottom),
    };
  });
}

async function real(win) {
  const { page, events, shot } = win;
  await shot('welcome-dark');
  await page.locator('#modelTrigger').click();
  await page.locator('#currentModel').click();
  await page.locator('#modelSearch').fill(model);
  await page.locator(`#modelList [data-provider="${provider}"][data-model="${model}"]`).click();
  console.log(`实际模型：${provider}/${model}`);
  await shot('model-dark');
  await page.keyboard.press('Escape');
  // 工具折叠和首段淡入合计约 300ms，短回答可能在此之前完整到达。用有正文的任务观测生成中间帧。
  const prompt = '请依次分别调用两次 read 工具，先读取 probe.txt，再读取 second.txt。不要用其他工具。读取后用中文回复：先写 Markdown 标题「## 读取结果」，再按文件顺序逐行列出文件名与各自的完整校验值（用行内代码）。然后用三个自然段分别说明读取顺序、如何逐字核对、校验值不一致时如何排查，每段约 150 个汉字。';
  await send(page, prompt);
  await page.locator('.stream-turn[data-stage=work]').waitFor();
  await shot('working');
  // 取真实增量已经呈现、尚未结算的一帧，不能把一次性渲染当作流式输出。
  const partial = await page.waitForFunction(() => {
    const turn = document.querySelector('.stream-turn[data-latest]');
    if (turn?.dataset.stage === 'done') throw new Error('回复已结束，未观测到淡入完成且尚未结算的正文');
    if (turn?.dataset.stage !== 'answer') return;
    const prose = turn.querySelector('.stream-prose h2')?.closest('.stream-prose');
    if (!prose?.innerText.includes('probe.txt') || getComputedStyle(prose).opacity !== '1') return;
    if (turn.querySelector('.stream-footer, .stream-thinking, .stream-duration, .tool-row:not([inert])')) return;
    if (!turn.querySelector('.mixed-title[aria-expanded=false]')?.innerText.includes('读取了 2 个文件')) return;
    return prose.innerText;
  }, undefined, { timeout: 120000 });
  // 在帧已采集、尚未编码写盘时检查终态。不能把截图传输和写盘耗时算到模型生成时间里。
  const frame = await win.app.evaluateHandle(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }));
  try {
    assert.equal(await page.locator('.stream-turn[data-stage=answer]').count(), 1, '截图时应仍在生成正文');
    await frame.evaluate((image, path) => process.getBuiltinModule('fs/promises').writeFile(path, image.toPNG()), join(output, 'streaming.png'));
  } finally { await frame.dispose(); }
  await settled(page, ids[1], 120000);
  assert.equal(await page.locator('.stream-prose h2').count(), 1);
  assert.equal(await page.locator('.stream-footer .stream-metrics').count(), 1);
  assert.equal(await page.locator('.stream-thinking, .stream-toggle, .stream-error').count(), 0);
  await shot('answer');
  rendered = await visibleReply(page);
  const text = rendered.text.join('');
  assert.ok(text.length > (await partial.jsonValue()).length, '生成截图应早于最终正文');
  assert.ok(text.indexOf(ids[0]) >= 0 && text.indexOf(ids[0]) < text.indexOf(ids[1]));
  assert.ok(ids.every(id => rendered.code.some(code => code.includes(id))));
  const report = assertFlow(win, true);
  assert.equal(report.completed, 1);
  const reads = events.filter(e => e.event?.type === 'tool_end' && e.event.toolName === 'read');
  for (const [i, file] of files.entries()) {
    assert.ok(reads.some(e => e.event.payload?.snapshot?.path.endsWith(file) && e.event.payload.text.includes(ids[i])));
  }
  streamed = events.filter(e => e.event?.deltaKind === 'text').map(e => e.event.delta).join('');
  assert.ok(ids.every(id => streamed.includes(id)));
  metrics = await page.locator('.stream-metrics').innerText();
  assert.equal(reads.length, 2);
  await page.locator('.stream-duration').click();
  await page.locator('.mixed-title[aria-expanded=false]').filter({ hasText: '读取了 2 个文件' }).click();
  const buttons = page.locator('.tool-row[data-tool=read]:visible button.tool-file');
  await buttons.nth(1).waitFor();
  assert.deepEqual(await buttons.locator('.tool-name').allTextContents(), files);
  await shot('tools');
  await buttons.first().click();
  await page.locator('.pv-panel').getByText(ids[0], { exact: false }).first().waitFor();
  await shot('preview');
  await page.locator('.pv-close').click();
  await page.locator('#themeToggleBtn').click();
  await shot('answer-light');
  return { provider, model, ...report, streamedInView: true };
}

async function reopen(win, sessionPath) {
  const { page, shot } = win;
  assert.equal(await page.locator('html').getAttribute('data-theme'), live ? 'light' : 'dark');
  if (!live) assert.match(await page.locator('#sbSendModeText').innerText(), /Ctrl\+Enter.*排队/);
  await page.keyboard.press('Control+k');
  const query = live ? '读取结果' : '中文检索命中';
  await page.locator('.search-input').fill(query);
  await page.locator('.search-row mark').first().waitFor();
  await page.locator('.search-input').press('Enter');
  if (!live) {
    // 冷态默认在末轮，真实滚回首轮才会挂载早期正文。
    await page.locator('.stream-turn[data-latest] .stream-user').filter({ hasText: '断连回归' }).waitFor();
    await page.locator('.stream-turn[data-latest] .stream-error').filter({ hasText: '未收到回复' }).waitFor();
    const scroll = page.locator('.stream-scroll');
    await scroll.press('Control+Home');
    await page.locator('.stream-bottom').waitFor();
    await page.waitForFunction(() => document.querySelector('.stream-scroll').scrollTop === 0);
    await scroll.press('Control+End');
    await page.locator('.stream-bottom').waitFor({ state: 'hidden' });
    await page.locator('.stream-turn[data-latest] .stream-user').filter({ hasText: '断连回归' }).waitFor();
    await scroll.press('Control+Home');
    await page.waitForFunction(() => document.querySelector('.stream-scroll').scrollTop === 0);
  }
  await page.locator('.stream-prose').filter({ hasText: live ? ids[1] : query }).first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await shot('reopened');
  if (!live) {
    await page.locator('.stream-bottom').click();
    await page.locator('.stream-bottom').waitFor({ state: 'hidden' });
  }
  if (live) {
    assert.equal(await page.locator('.stream-prose h2').count(), 1);
    const entries = await page.evaluate(path => window.ompDesktop.cold.readTranscript(path), sessionPath);
    assert.equal(entries.filter(e => e.role === 'assistant').map(e => e.text).join(''), streamed, '冷读原文与增量不符');
    assert.deepEqual(await visibleReply(page), rendered);
    assert.equal(await page.locator('.stream-metrics').innerText(), metrics);
    await send(page, '请仅依据刚才的对话，不使用工具，只输出第一个文件的完整校验值。');
    await settled(page, ids[0], 90000);
    assert.equal(await page.locator('.stream-error').count(), 0);
    assert.ok(!win.events.some(e => e.event?.payload?.error || e.event?.type === 'notice' || e.event?.type === 'tool_start'));
  } else {
    stub.queue.push({ parts: ['冷读续写完成'] });
    await send(page, '继续上一段对话', 'Control+Enter');
    await settled(page, '冷读续写完成');
    assert.ok(JSON.stringify(stub.calls.at(-1).messages).includes(query));
  }
  await shot('continued');
}

try {
  await setup();
  const first = await launch(live ? real : win => offline(win, stub, workspace), process.argv.includes('--pick'));
  const previous = await readFile(first.path, 'utf8');
  const assistant = previous.trim().split(/\r?\n/).map(line => JSON.parse(line).message).filter(m => m?.role === 'assistant');
  if (live) {
    assert.equal(assistant.at(-1).model, model);
    assert.equal(assistant.at(-1).provider, provider);
    const reply = assistant.at(-1).content.filter(block => block.type === 'text').map(block => block.text).join('');
    assert.ok(ids.every(value => reply.includes(value)));
    const persisted = assistant.flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('');
    assert.equal(persisted, streamed, '实收增量必须与 SDK 落盘正文逐字一致');
  } else assert.ok(previous.includes('中文检索命中'));
  const fixture = !live && await addColdProject(root, agent);
  const second = await launch(async win => {
    if (fixture) await coldNavigation(win, fixture);
    await reopen(win, first.path);
  });
  assert.equal(second.path, first.path);
  const current = await readFile(second.path, 'utf8');
  assert.ok(current.startsWith(previous), '原会话应保留完整的历史前缀');
  assert.ok(current.slice(previous.length).includes(live ? ids[0] : '冷读续写完成'));
  const proof = { ...first.report, coldWorkers: 0, sameFile: true, persisted: true, remainingWorkers: 0, pageErrors: 0 };
  await rm(join(output, 'failure.png'), { force: true });
  await writeFile(join(output, 'result.json'), JSON.stringify(proof, null, 2));
  console.log(`通过：${live ? '真实模型' : '离线'}，冷读 0 内核，原路径续写，证据 ${output}`);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
