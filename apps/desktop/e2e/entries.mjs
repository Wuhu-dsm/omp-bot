/** 正式窗口与真实 Worker 验收：从三个入口首发，对照侧栏归属、工作目录和冷读历史。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { addColdProject } from './navigation.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-entries-'));
const workspace = join(root, '启动项目');
const other = join(root, '对照项目');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/entries');
const attachment = join(workspace, '草稿.txt');
const titles = { project: '项目目录整理', temporary: '阅读笔记汇总', recent: '本地分支核对', moved: '启动项目归档' };
const models = { 'offline-chat': '离线模型', 'offline-fast': '快速模型' };
const preferred = { provider: 'localtest', id: 'offline-fast' };
const tabs = page => page.evaluate(() => window.ompDesktop.host.listTabs());
let provider;
let scratch;

async function run(action) {
  const win = await openWindow(root, workspace, output);
  try {
    const { page, app } = win;
    const hidden = () => app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      return window.webContents.isOffscreen() && !window.isVisible() && !window.isFocused() && !window.isFocusable();
    });
    assert.ok(await hidden(), '回归窗口不得显示或取得桌面焦点');
    const project = name => page.locator('.m2-proj-group').filter({ has: page.getByRole('button', { name, exact: true }) });
    const ui = {
      top: page.locator('#newChatBtn'), input: page.locator('#welcomeInput'),
      scratch: page.getByRole('region', { name: '无项目会话' }),
      create: page.getByRole('button', { name: '新建临时会话' }),
      first: project('启动项目'), second: project('对照项目'),
    };
    await action(win, ui);
    assert.ok(await hidden(), '交互过程中窗口必须保持离屏');
    await win.close();
  } catch (error) { await win.failure(error); }
}

async function target(page, name) {
  await page.locator('#welcomeInput:focus').waitFor();
  assert.equal(await page.locator('#projectTrigger').innerText(), name);
  if (name === '对照项目') await page.locator('#branchTrigger').getByText('dev').waitFor();
  else assert.equal(await page.locator('#branchTrigger').count(), 0);
}

async function shownModel(page, id) {
  await page.locator('#modelTrigger').getByText(models[id], { exact: true }).waitFor();
}

async function chooseModel(page, id) {
  await page.locator('#modelTrigger').click();
  await page.locator('#currentModel').click();
  await page.locator(`[data-provider=localtest][data-model="${id}"]`).click();
  await page.keyboard.press('Escape');
  await shownModel(page, id);
}

async function submit(page, group, question, reply, title) {
  provider.titleQueue.push({ parts: [`<title>${title}</title>`] });
  provider.queue.push({ parts: [reply] });
  await send(page, question);
  await settled(page, reply);
  const row = group.locator('[data-session-row][aria-current=true]');
  await row.getByText(title, { exact: true }).waitFor();
  assert.equal(await page.locator('#sidebarTree').getByText(title, { exact: true }).count(), 1);
  const id = await row.getAttribute('data-session-row');
  return (await tabs(page)).find(tab => tab.tabId === id);
}

/** 等侧栏按钮的透明度和背景过渡结束，再检查键盘可见性和截图像素。 */
async function settleButton(button) {
  await button.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)).then(() => undefined));
}

/** 对照截图中的空白像素，避免只检查按钮可见却漏掉行尾断色或两层叠色。 */
async function projectHover(app, shot, group, name) {
  const head = group.locator('.m2-proj-head');
  const plus = group.locator('.sidebar-create');
  const sample = async (control, file) => {
    if (control) await control.hover();
    else await head.page().mouse.move(2, 2);
    await settleButton(plus);
    await shot(file);
    const button = await plus.boundingBox();
    return app.evaluate(({ nativeImage }, { path, button }) => {
      const image = nativeImage.createFromPath(path);
      const { width } = image.getSize();
      const pixels = image.toBitmap();
      const color = (x, y) => pixels.readUInt32LE((Math.floor(y) * width + Math.floor(x)) * 4);
      const middle = button.y + button.height / 2;
      return {
        body: color(button.x - 36, middle), inside: color(button.x + 3, middle),
        corner: color(button.x + 1, button.y + 1),
      };
    }, { path: join(output, `${file}.png`), button });
  };
  // 透明侧栏下的壁纸不是纯色。逐坐标对比悬停前后，并避开更多菜单的图标。
  // 同一透明背景在合成层切换时会有单色阶舍入。反向也要求高亮超过这一误差。
  const same = (a, b) => [0, 8, 16, 24].every(shift => Math.abs((a >>> shift & 255) - (b >>> shift & 255)) <= 1);
  const idle = await sample(null, `${name}-idle`);
  const whole = await sample(head, name);
  assert.ok(!same(whole.body, idle.body), '项目行应有悬停底色');
  assert.ok(!same(whole.inside, idle.inside), '整行底色应连续覆盖加号');
  assert.ok(!same(whole.corner, idle.corner), '整行底色应覆盖加号圆角外侧');
  assert.equal(await plus.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', '加号不得叠加第二层底色');
  const icon = await sample(plus, `${name}-plus`);
  assert.equal(await group.locator('.sidebar-group-head').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', '悬停加号时整行应完全透明');
  assert.ok(same(icon.body, idle.body), '悬停加号时应撤下整行底色');
  assert.ok(!same(icon.inside, idle.inside), '加号应独立高亮');
  assert.ok(same(icon.corner, idle.corner), '圆形高亮不应覆盖按钮四角');
}

async function firstLaunch({ page, shot, app }, { top, input, scratch: group, create, first, second }) {
  await top.click();
  await target(page, '启动项目');
  await shownModel(page, 'offline-chat');
  assert.equal(await group.locator('[data-session-row]').count(), 0);
  await input.fill('启动项目的草稿');
  await page.locator('#attachmentInput').setInputFiles(attachment);
  await input.press('Shift+ArrowLeft');
  const selection = () => input.evaluate(el => [el.selectionStart, el.selectionEnd]);
  const range = await selection();
  assert.notEqual(range[0], range[1]);

  const head = second.locator('.m2-proj-head');
  await head.click();
  const more = second.locator('[data-project-more]');
  const plus = second.getByRole('button', { name: '在对照项目中新建会话' });
  await head.press('Tab');
  await settleButton(more);
  assert.ok(await more.evaluate(el => el.matches(':focus') && getComputedStyle(el).opacity === '1'));
  await more.press('Tab');
  await settleButton(plus);
  assert.ok(await plus.evaluate(el => el.matches(':focus') && getComputedStyle(el).opacity === '1'));
  await page.keyboard.press('Enter');
  await target(page, '对照项目');
  assert.equal(await head.getAttribute('aria-expanded'), 'false', '新建不是折叠开关');
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.locator('[data-remove]').count(), 0);
  await input.fill('整理项目目录');
  await chooseModel(page, 'offline-fast');
  await projectHover(app, shot, second, 'project-dark');
  await create.click();
  await target(page, '不选项目');
  await shownModel(page, 'offline-fast');
  assert.equal(await input.inputValue(), '');
  await first.locator('.m2-proj-head').hover();
  await first.locator('.sidebar-create').click();
  await target(page, '启动项目');
  await shownModel(page, 'offline-fast');
  assert.equal(await input.inputValue(), '启动项目的草稿');
  assert.deepEqual(await selection(), range);
  const card = page.locator('[data-asset-name]');
  await card.getByText('草稿.txt', { exact: true }).waitFor();
  await card.getByText('文档', { exact: true }).waitFor();
  await card.hover();
  await card.getByRole('button', { name: '移除 草稿.txt' }).click();
  await input.fill('');
  await head.hover();
  await plus.click();
  await target(page, '对照项目');
  assert.equal(await input.inputValue(), '整理项目目录');
  assert.deepEqual(await tabs(page), []);
  await head.click();
  assert.deepEqual(await page.locator('#sidebarTree .m2-session-title').allInnerTexts(), ['离线对照'], '首发前只有原有冷历史');
  await head.click();
  const projectTab = await submit(page, second, '整理项目目录', '目录整理完成', titles.project);
  assert.equal(projectTab.cwd, other);
  assert.equal(await head.getAttribute('aria-expanded'), 'true');

  await page.locator('#chatInput').fill('项目中的后续问题');
  await chooseModel(page, 'offline-chat');
  await group.getByRole('button', { name: '会话', exact: true }).click();
  await create.click();
  await target(page, '不选项目');
  await shownModel(page, 'offline-chat');
  await page.locator('#themeToggleBtn').click();
  await shot('temporary-light');
  const temporary = await submit(page, group, '今天的阅读笔记', '已整理阅读笔记', titles.temporary);
  assert.ok(temporary.cwd.startsWith(join(root, 'profile', 'workspaces') + sep));
  scratch = temporary;
  const row = group.locator('[data-session-row]');
  await row.press('Alt+Shift+KeyP');
  const pinned = page.locator('.m2-session-row.is-pinned');
  await pinned.getByText(titles.temporary).waitFor();
  assert.equal(await row.count(), 0);
  await pinned.press('Alt+Shift+KeyP');
  await row.getByText(titles.temporary).waitFor();
  await second.getByText(titles.project, { exact: true }).click();
  await shownModel(page, 'offline-chat');
  await chooseModel(page, 'offline-fast');
  await row.click();
  await shownModel(page, 'offline-chat');
  await top.click();
  await target(page, '对照项目');
  await shownModel(page, 'offline-fast');
  await projectHover(app, shot, second, 'recent-light');
  const recent = await submit(page, second, '检查本地分支', '当前分支已核对', titles.recent);
  assert.equal(recent.cwd, other);
  assert.notEqual(recent.sessionPath, projectTab.sessionPath);

  await create.click();
  await input.fill('发送前改选项目');
  await page.locator('#projectTrigger').click();
  await page.locator('.cp-list').getByText('启动项目', { exact: true }).click();
  assert.equal(await input.inputValue(), '发送前改选项目');
  const moved = await submit(page, first, '发送前改选项目', '目标已切换', titles.moved);
  assert.equal(moved.cwd, workspace);
  await second.getByText(titles.project, { exact: true }).click();
  assert.equal(await page.locator('#chatInput').inputValue(), '项目中的后续问题');
  await row.click();
  await page.locator('.stream-prose').getByText('已整理阅读笔记').waitFor();
  await head.hover();
  await shot('groups-light');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(780, 620));
  await page.locator('#m2Shell.sidebar-collapsed').waitFor();
  await page.locator('#sidebarToggleBtn').click();
  await create.click();
  await page.locator('#m2Shell.sidebar-collapsed').waitFor();
  await target(page, '不选项目');
  await shot('narrow');
  console.log('三入口、独立草稿和附件、键盘与窄窗、改选、置顶与实际工作目录通过');
}

async function reopen({ page, shot }, { top, scratch: group, first, second }) {
  await top.click();
  await target(page, '对照项目');
  await shownModel(page, 'offline-fast');
  assert.deepEqual(await page.locator('.m2-proj-head').allInnerTexts(), ['启动项目', '对照项目']);
  assert.deepEqual(await first.locator('.m2-session-title').allInnerTexts(), [titles.moved]);
  assert.deepEqual((await second.locator('.m2-session-title').allInnerTexts()).sort(), [titles.project, titles.recent, '离线对照'].sort());
  assert.deepEqual(await group.locator('.m2-session-title').allInnerTexts(), [titles.temporary]);
  await group.getByText(titles.temporary).click();
  await page.locator('.stream-prose').getByText('已整理阅读笔记').waitFor();
  await shownModel(page, 'offline-chat');
  await page.locator('#modelTrigger').click();
  await page.locator('#effortSlider').press('Home');
  assert.equal(await page.locator('#effortSlider').getAttribute('aria-valuetext'), '低');
  await page.keyboard.press('Escape');
  assert.deepEqual(await tabs(page), []);
  await page.locator('#themeToggleBtn').click();
  await shot('reopened-dark');
  provider.queue.push({ parts: ['在原会话继续'] });
  await send(page, '继续阅读笔记');
  await settled(page, '在原会话继续');
  const [resumed] = await tabs(page);
  assert.equal(resumed.cwd, scratch.cwd);
  assert.equal(resumed.sessionPath, scratch.sessionPath);
  await top.click();
  await target(page, '对照项目');
  await shownModel(page, 'offline-fast');
  await submit(page, second, '重开后新建', '使用上次手动选择', '重开后新建');
  console.log('重开、冷读、原目录续写及新会话默认模型通过');
}

try {
  await Promise.all([workspace, join(agent, 'sessions'), join(root, 'natives'), output].map(path => mkdir(path, { recursive: true })));
  await addColdProject(root, agent);
  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: other, windowsHide: true });
  await writeFile(attachment, '仅启动项目使用');
  provider = await offlineProvider(agent);
  await run(firstLaunch);
  const prefs = join(root, 'profile', 'preferences.json');
  assert.deepEqual(JSON.parse(await readFile(prefs, 'utf8')).defaultModel, preferred);
  await run(reopen);
  assert.deepEqual(JSON.parse(await readFile(prefs, 'utf8')).defaultModel, preferred);
  assert.deepEqual(provider.calls.map(call => call.model),
    ['offline-fast', 'offline-chat', 'offline-fast', 'offline-fast', 'offline-chat', 'offline-fast']);
  await rm(join(output, 'failure.png'), { force: true });
  console.log(`三入口离屏验收通过：${output}`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
