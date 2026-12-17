/** 离线只替换供应商 HTTP 和系统文件选择；--live 使用本机配置的真实对话和图片模型。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { parse } from 'yaml';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const live = process.argv.includes('--live');
const root = await mkdtemp(join(tmpdir(), 'omp-image-'));
const workspace = join(root, '插图设计');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/image-generation', live ? 'live' : 'offline');
const latest = '.stream-turn[data-latest]';
const refName = '月面.webp';
const tool = 'generate_image';
const timeout = live ? 240000 : 16000;
let provider;
let server;
let image;
let requested = 0;
const gates = [];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function setup() {
  await Promise.all([workspace, agent, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  await writeFile(join(workspace, '构图.txt'), '竖版 2:3 水彩插画，一只穿蓝色宇航服的小白兔坐在金色月牙船上，漂流在靛蓝星空中。');
  if (live) {
    const source = process.env.OMP_BOT_AGENT_DIR || join(homedir(), '.omp', 'agent');
    // 连同 WAL 做一致性快照。凭据交给 SDK 自行解析，不输出、不进入工作区。
    for (const name of ['models.db', 'agent.db']) {
      const db = new DatabaseSync(join(source, name), { readOnly: true });
      try { await backup(db, join(agent, name)); } finally { db.close(); }
    }
    await copyFile(join(source, 'models.yml'), join(agent, 'models.yml'));
    const role = process.env.OMP_IMAGE_MODEL || parse(await readFile(join(source, 'config.yml'), 'utf8')).modelRoles?.image;
    await writeFile(join(agent, 'config.yml'), JSON.stringify({ modelRoles: { image: role }, retry: { enabled: false } }));
    return;
  }
  provider = await offlineProvider(agent);
  const bytes = await readFile(resolve(import.meta.dirname, '../../../prototypes/s1-prototype/moon/idle.webp'));
  await writeFile(join(workspace, refName), bytes);
  server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end('{"data":[]}');
    requested++;
    const step = gates.shift();
    if (!step) { res.writeHead(400); res.end('{}'); return; }
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    step.received.resolve({ url: req.url, body: JSON.parse(raw) });
    res.on('close', () => step.closed.resolve());
    await step.release.promise;
    if (res.destroyed) return;
    if (step.fail) { res.writeHead(400); res.end('{"error":{"message":"private-image-error"}}'); }
    else res.end(JSON.stringify({ data: [{ b64_json: bytes.toString('base64') }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const models = join(agent, 'models.yml');
  const catalog = JSON.parse(await readFile(models, 'utf8'));
  catalog.providers.art = { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'offline-test-only',
    models: [{ id: 'moon-image', kind: 'image', api: 'openai-images', name: '月面图片模型' }] };
  await writeFile(models, JSON.stringify(catalog));
  await writeFile(join(agent, 'config.yml'), 'modelRoles:\n  image: art/moon-image\nretry:\n  enabled: false\ntitle:\n  icons: boring\n');
}

function gate(fail = false) {
  const step = { received: Promise.withResolvers(), release: Promise.withResolvers(), closed: Promise.withResolvers(), fail };
  gates.push(step);
  return step;
}

async function run(fn) {
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1310, height: 1000 } });
  try { await fn(win); await win.close(); } catch (error) { await win.failure(error); }
}

async function picture(turn) {
  const img = turn.locator('.image-open img');
  await img.waitFor({ timeout });
  await img.evaluate(el => el.decode());
  assert.ok(await img.evaluate(el => el.naturalWidth && el.naturalHeight && el.width <= 336 &&
    Math.abs(el.height - el.width * el.naturalHeight / el.naturalWidth) < 1));
  assert.equal(await turn.locator('.image-progress').count(), 0);
  return img;
}

/** 只替代离屏环境不能操作的系统选址，实际保存仍须通过窗口授权、哈希校验和磁盘写入。 */
async function saveAndPreview({ app, page, shot }, turn, img) {
  const dest = join(workspace, '成图.' + image.mimeType.slice(6));
  await app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    let first = true;
    dialog.showSaveDialog = async () => {
      if (first) { first = false; return { canceled: true }; }
      dialog.showSaveDialog = original;
      return { canceled: false, filePath };
    };
  }, dest);
  const save = turn.getByRole('button', { name: '保存图片' });
  await img.hover();
  await save.click();
  await page.getByText('图片已保存', { exact: true }).waitFor({ state: 'hidden' });
  await assert.rejects(readFile(dest), { code: 'ENOENT' });
  await img.click();
  const preview = page.getByRole('complementary', { name: '文件预览' });
  const shown = preview.locator('.pv-image img');
  await shown.waitFor();
  await shown.evaluate(el => el.decode());
  assert.equal(await preview.locator('.pv-browser').count(), 0);
  await shot('preview');
  await preview.getByRole('button', { name: '保存图片' }).click();
  await page.getByText('图片已保存', { exact: true }).waitFor();
  assert.equal('blob:sha256:' + sha(await readFile(dest)), image.ref);
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'detached' });
  assert.ok(await turn.locator('.image-open').evaluate(b => document.activeElement === b));
}

async function generate(win) {
  const { page, events, shot } = win;
  let request;
  const thought = Promise.withResolvers();
  if (live) {
    const model = process.env.OMP_M0_MODEL_ID || 'cn:deepseek-v4-flash';
    const vendor = process.env.OMP_M0_PROVIDER || 'workbuddy';
    await page.locator('#modelTrigger').click();
    await page.locator('#currentModel').click();
    await page.locator('#modelSearch').fill(model);
    await page.locator(`#modelList [data-provider="${vendor}"][data-model="${model}"]`).click();
    await page.keyboard.press('Escape');
  } else {
    assert.ok(await page.evaluate(async () => !(await window.ompDesktop.cold.models()).models.some(m => m.id === 'moon-image')));
    request = gate();
    provider.queue.push({ parts: ['我会用冷色调表现月面的弧线。'], tool: 'read', args: { path: '构图.txt' } },
      { thinking: ['确定月面构图。'], waitAfterThinking: thought.promise, tool, args: { subject: '青紫色的月面', aspect_ratio: '16:9' } },
      { tool: 'read', args: { path: refName } }, { parts: ['月面插图已生成。'] });
  }
  await page.locator('#themeToggleBtn').click();
  await send(page, live ? '先用 read 读取项目里的构图.txt，紧接着按文件要求调用一次 generate_image 生成插画。两次调用之间不要输出正文，不要使用其他工具。生成后只回复一句中文，不要附路径或链接。' : '生成一张青紫色的月面插图，再核对一下月面参考图。');
  const turn = page.locator(latest);
  const group = turn.locator('.mixed-group').first();
  const heading = group.locator('button.mixed-title');
  if (!live) {
    await group.locator('.stream-thinking[aria-expanded=false]').waitFor();
    await group.locator('[data-tool=read]').waitFor();
    await shot('before-generation');
    thought.resolve();
  }
  const tile = turn.locator('.image-progress');
  await tile.or(page.locator(`${latest}[data-stage=done]`)).first().waitFor({ timeout });
  assert.ok(await tile.isVisible(), '模型未进入生成图片状态');
  assert.equal(await heading.locator('span').innerText(), '正在生成图片');
  assert.equal(await heading.locator('time').count(), 0);
  assert.equal(await turn.locator('.mixed-thought, .mixed-prompt, .stream-duration').count(), 0);
  assert.deepEqual(await group.locator('.tool-row').evaluateAll(rows => rows.map(row => row.dataset.tool)), ['read', tool]);
  assert.ok(await tile.evaluate(el => el.closest('.generated-image').previousElementSibling.matches('.mixed-group')));
  const size = await tile.boundingBox();
  assert.deepEqual([size.width, size.height], [204, 204]);
  const timed = tile.locator('time').filter({ hasText: /^[1-9]\d* 秒$/ });
  await timed.or(turn.locator('.stream-error')).first().waitFor();
  assert.ok(await timed.isVisible(), '生成未持续至首次计时更新');
  assert.equal(await tile.getByText(/%/).count(), 0);
  await shot('generating-light');
  await page.locator('#themeToggleBtn').click();
  await shot('generating-dark');
  if (request) {
    const call = await request.received.promise;
    assert.equal(call.url, '/v1/images/generations');
    assert.match(call.body.prompt, /青紫色的月面/);
    request.release.resolve();
  }
  await page.locator(`${latest}[data-stage=done]`).waitFor({ timeout });
  const ends = events.filter(e => e.event?.type === 'tool_end' && e.event.toolName === tool).map(e => e.event);
  assert.equal(ends.length, 1);
  assert.equal(ends[0].isError, false, ends[0].payload?.text);
  [image] = ends[0].payload.generatedImages;
  assert.match(image.ref, /^blob:sha256:[a-f0-9]{64}$/);
  assert.ok(JSON.stringify(ends[0]).length < 1500);
  const img = await picture(turn);
  const toggle = turn.locator('.stream-duration');
  await toggle.click();
  await heading.click();
  assert.deepEqual(await group.locator('.tool-row').evaluateAll(rows => rows.map(row => row.dataset.tool)), ['read', tool]);
  if (!live) await turn.locator('.mixed-group').last().locator('[data-tool=read]').waitFor();
  assert.equal(await turn.locator('.image-open').count(), 1);
  await shot('tool-history');
  await toggle.click();
  assert.ok(await img.isVisible());
  await img.hover();
  await shot('finished-dark');
  await page.locator('#themeToggleBtn').click();
  await page.mouse.move(3, 3);
  await shot('finished-light');
  await saveAndPreview(win, turn, img);
  console.log('图片生成并保存，原始字节摘要已核对，尺寸', await img.evaluate(el => [el.naturalWidth, el.naturalHeight]));
}

async function boundaries({ page, shot, events }) {
  const turn = page.locator(latest);
  const card = page.locator('.qa-card[data-prompt=approval]');
  await page.locator('#permissionTrigger').click();
  await page.locator('[data-choice=always-ask-cached]').click();
  provider.queue.push({ tool, args: { subject: '画一颗星星' } }, { parts: ['已跳过生成。'] });
  await send(page, '不批准这一次生图');
  await card.waitFor();
  await turn.getByText('等待批准生成图片').waitFor();
  assert.equal(await turn.locator('.image-progress').count(), 0);
  await card.locator('.qa-label').filter({ hasText: /^拒绝$/ }).click();
  await card.locator('.qa-commit').click();
  await settled(page, '已跳过生成。');
  assert.equal(await turn.locator('.generated-image,.stream-error').count(), 0);
  assert.equal(requested, 1);
  const edit = gate(true);
  provider.queue.push({ tool, args: { subject: '调整明暗', input: [{ path: refName }] } }, { parts: ['这次没有出图。'] });
  await send(page, '根据月面参考图调整明暗');
  await card.waitFor();
  const prompt = events.findLast(e => e.kind === 'ui_request').request;
  assert.ok(prompt.meta.approval && prompt.meta.toolName === tool && !prompt.meta.safetyChecks);
  await card.locator('[data-pick][aria-pressed=true] .qa-label').filter({ hasText: /^仅允许这一次$/ }).waitFor();
  await card.locator('.qa-commit').click();
  await turn.locator('.image-progress').waitFor();
  assert.equal(await turn.locator('.mixed-group .mixed-title time').count(), 0);
  assert.equal(await turn.locator('.mixed-group .mixed-title span').innerText(), '正在生成图片');
  assert.equal(await turn.locator('.mixed-prompt').count(), 0);
  const request = await edit.received.promise;
  assert.equal(request.url, '/v1/images/edits');
  assert.ok(request.body.images[0].image_url.startsWith('data:image/webp;base64,'));
  edit.release.resolve();
  await settled(page, '这次没有出图。');
  await turn.locator('.stream-error').waitFor();
  assert.doesNotMatch(await turn.innerText(), /private-image-error/);
  assert.equal(await turn.locator('.image-open, .image-progress').count(), 0);
  await shot('failed');
  await page.locator('#permissionTrigger').click();
  await page.locator('[data-choice=yolo]').click();
  const pause = gate();
  provider.queue.push({ tool, args: { subject: '山间小溪' } });
  await send(page, '生成中停止');
  await turn.locator('.image-progress').waitFor();
  await pause.received.promise;
  await page.locator('#sendChatBtn[data-action=stop]').click();
  await settled(page, '已停止');
  await pause.closed.promise;
  pause.release.resolve();
  assert.equal(await turn.locator('.image-open, .image-progress').count(), 0);
}

try {
  await setup();
  await run(generate);
  await run(async win => {
    const { app, page, shot } = win;
    await page.locator('[data-session-row]').first().click();
    // 离开侧栏再操作正文，否则长标题的会话悬浮卡会遮住「用时」。
    await page.mouse.move(3, 3);
    const img = await picture(page.locator(latest));
    await page.locator(`${latest} .stream-duration`).click();
    await page.locator(`${latest} .mixed-title`).first().click();
    assert.equal(await page.locator(`${latest} .tool-row[data-tool=generate_image][data-state=done]`).count(), 1);
    assert.equal(await page.locator(`${latest} .image-progress, ${latest} .mixed-thought`).count(), 0);
    await page.locator(`${latest} .stream-duration`).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(680, 680));
    await img.click();
    await page.locator('.pv-panel.is-overlay .pv-image img').waitFor();
    await shot('reopened-narrow');
    await page.keyboard.press('Escape');
    assert.equal(win.pids.size, 0);
  });
  if (!live) {
    await rm(join(agent, 'blobs', image.ref.split(':').at(-1)));
    await run(async win => {
      await win.page.locator('[data-session-row]').first().click();
      await win.page.locator('.image-unavailable').filter({ hasText: '图片快照不可用' }).waitFor();
      await boundaries(win);
    });
  }
  await rm(join(output, 'failure.png'), { force: true });
  await writeFile(join(output, 'result.json'), JSON.stringify({
    live, tools: ['read', tool], savedImage: image.ref, preview: true, coldToolHistory: true,
  }, null, 2));
  console.log('通过：生成、预览、保存与冷读。证据', output);
} finally {
  server?.closeAllConnections();
  server?.close();
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
