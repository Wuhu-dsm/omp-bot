/** 离屏正式桌面：实时消息、冷重开、工具快照、隔离网页和本机浏览器。 */
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertExecutable, tempBase } from '../../../scripts/verification-platform.mjs';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tempBase, 'omp-preview-'));
const workspace = join(root, '观测手记');
const agent = join(root, 'agent');
const folder = join(workspace, '夜航 计划');
const html = join(folder, 'index.html');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/file-preview');
const graphic = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 300">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#182b53"/><stop offset=".7" stop-color="#ab7492"/><stop offset="1" stop-color="#f8ae82"/></linearGradient></defs>
<rect width="600" height="300" fill="url(#sky)"/><circle cx="406" cy="115" r="52" fill="#ffe8c5"/>
<path d="M0 181L63 136 114 156 205 97 324 187 419 146 533 199 600 163V300H0" fill="#454567"/>
<path d="M0 139L130 201 171 172 272 215 365 178 423 199 557 141 600 158V300H0" fill="#232e4f"/>
<path d="M0 193Q231 288 600 179V300H0" fill="#101e37"/><path d="M0 253Q295 307 600 259V300H0" fill="#192d49"/>
<g fill="#fff"><circle cx="86" cy="78" r="2"/><circle cx="277" cy="46" r="2"/><circle cx="172" cy="39" r="1"/><circle cx="530" cy="72" r="2"/><circle cx="320" cy="96" r="1"/></g></svg>`;
const source = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>山谷观星手记</title>
<link rel="stylesheet" href="theme.css"><main><header>夜航计划 <small>十二月 · 观星手记</small></header>
<img src="valley.svg" alt="日落山谷"><h1>暮色落入山谷</h1><p>日落后，沿着山脊寻找第一颗亮星。</p>
<section><div>日落<b>17:46</b></div><div>月升<b>19:12</b></div><div>观测窗口<b>20:30</b></div></section>
<button>标记为已观测</button></main><script src="view.js"></script></html>`;
const css = `body{margin:0;background:#f9f5ee;color:#192d49;font:16px system-ui}main{max-width:660px;margin:auto;padding:5% 7%}header,section{display:flex;align-items:center;justify-content:space-between}header{font-weight:650;letter-spacing:2px}small,p,section{color:#635e66;font-weight:400;letter-spacing:0}img{width:100%;margin:6% 0 1%;border-radius:14px}h1{margin:16px 0 4px;font:700 32px serif}p{margin:10px 0 22px}section{padding:18px 0;border-block:1px solid #d8ccbd;font-size:13px}b{display:block;color:#192d49;font-size:22px;margin-top:4px}button{margin-top:24px;background:#192d49;color:white;padding:12px 22px;border:0;font:inherit;border-radius:24px}`;
const note = join(workspace, 'temp.txt');
const manifest = join(workspace, 'package.json');
const entry = join(workspace, 'src', 'index.ts');
const plans = join(workspace, 'docs', 'plans');
const workspaceLabel = String.raw`D:\AI-STUDY\omp-bot`;
const answer = `已完成，页面位于 \`${html}\`，可以直接预览。\n\n` +
  '无需联网加载 Three.js 或字体，也不依赖 Node.js 和 `Vue.js`。\n\n' +
  '已创建空文件 `local://temp .txt`（0 字节），不存在的 `local://temp.txt` 保持代码样式。\n\n' +
  '参考 `skill://night-sky/guide.md`，未安装 `skill://absent/guide.md`。\n\n' +
  '配套文件：[观测手记](./temp.txt)、`夜航 计划/valley.svg`、`观测.bin`。\n\n' +
  '项目文件：package.json、src/index.ts:42。备用路径：./missing.txt、./folder.js、[未生成的附件](./missing.txt)。按 `B` 切换显示。' +
  `\n\n分支 \`origin/dev\`，工作区 \`${workspaceLabel}\`，观测计划：docs/plans/foo.md#L2-L3，构建说明：\`Makefile\`。\n\n` +
  '[远程参考](https://example.org/remote.md)\n\n```text\nexample/code-only.txt\n```';
let provider;
let win;

/** 核对系统浏览器和完整目标，再在启动边界改为隔离的无头 Chromium，始终保留原文件 URL。 */
async function external({ app, page }) {
  const screenshot = join(output, 'browser.png');
  const expected = pathToFileURL(html).href;
  let openArgs;
  let chrome;
  await rm(screenshot, { force: true });
  if (process.platform === 'darwin') {
    const browser = await app.evaluate(async ({ app }) => (await app.getApplicationInfoForProtocol('https://example.org')).path);
    assert.ok(browser && isAbsolute(browser), '未找到默认 HTTPS 处理器');
    await access(browser);
    openArgs = ['/usr/bin/open', '-a', browser, expected];
    chrome = assertExecutable(process.env.OMP_TEST_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  }

  await app.evaluate((_, { profile, screenshot, expected, openArgs, chrome }) => {
    const api = process.getBuiltinModule('node:child_process').ChildProcess.prototype;
    const original = api.spawn;
    const result = Promise.withResolvers();
    // 点击返回前可能已收到启动失败，留给验收调用统一读取结果。
    void result.promise.catch(() => {});
    let child;
    let exited = null;
    let stderr = '';
    const timeout = setTimeout(() => result.reject(new Error(`未收到浏览器退出事件（exited=${exited}）${stderr.trim().slice(-240)}`)), 25000);
    globalThis.externalCheck = {
      done: result.promise,
      restore() {
        api.spawn = original;
        clearTimeout(timeout);
        if (child?.exitCode === null && child.signalCode === null) child.kill();
      },
    };
    api.spawn = function (options) {
      const { args, file } = options;
      const matches = openArgs
        ? file === openArgs[0] && args.length === openArgs.length && openArgs.every((arg, index) => args[index] === arg)
        : /\b(?:chrome|msedge|brave)\.exe$/i.test(file) && args.length === 2 && args[0] === file && args[1] === expected;
      if (!matches || child || !process.defaultApp || process.env.OMP_BOT_E2E_HIDDEN !== '1') {
        result.reject(new Error(`浏览器目标不符合离屏验收要求：${file} ${args.at(-1)}`));
        throw new Error('禁止前台打开');
      }
      if (openArgs) {
        options.file = chrome;
        args.splice(0, openArgs.length - 1, chrome);
      }
      args.splice(1, 0, '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
        '--use-mock-keychain', '--disable-crash-reporter', '--disable-gpu', '--dump-dom',
        `--user-data-dir=${profile}`, `--screenshot=${screenshot}`, '--window-size=800,800');
      options.detached = false;
      options.stdio = ['ignore', 'pipe', 'pipe'];
      child = this;
      let dom = '';
      let exitTimer;
      const settle = code => {
        clearTimeout(exitTimer);
        result.resolve({ code, dom });
      };
      this.once('close', code => settle(code));
      this.once('exit', code => {
        exited = code;
        // 若 macOS 崩溃上报或辅助子进程仍持有管道写端，主进程退出后短等输出刷盘即结算。
        exitTimer = setTimeout(() => settle(code), 1500);
      });
      this.once('error', result.reject);
      const status = original.call(this, options);
      this.stdout?.setEncoding('utf8').on('data', text => { dom += text; });
      this.stderr?.setEncoding('utf8').on('data', text => { stderr = (stderr + text).slice(-1000); });
      return status;
    };
  }, { profile: join(root, 'browser'), screenshot, expected, openArgs, chrome });
  let capture;
  try {
    await page.getByRole('button', { name: '在浏览器中打开', exact: true }).click();
    capture = await app.evaluate(() => globalThis.externalCheck.done);
  } finally {
    await app.evaluate(() => {
      globalThis.externalCheck.restore();
      delete globalThis.externalCheck;
    });
  }
  assert.equal(capture.code, 0);
  assert.match(capture.dom, /<title>山谷观星手记<\/title>/);
  assert.match(capture.dom, /<h1>暮色落入山谷<\/h1>/);
  const png = await readFile(screenshot);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
}

async function checkReferences(page) {
  const prose = page.locator('.desktop-markdown');
  await prose.getByText('origin/dev', { exact: true }).waitFor();
  await prose.getByText(workspaceLabel, { exact: true }).waitFor();
  await prose.getByRole('link', { name: '远程参考', exact: true }).waitFor();
  await prose.getByLabel('代码', { exact: true }).getByText('example/code-only.txt', { exact: true }).waitFor();
  const pane = page.getByLabel('文件预览', { exact: true });
  await page.getByRole('button', { name: '预览 Makefile', exact: true }).click();
  await pane.locator('.pv-row').filter({ hasText: 'observe:' }).waitFor();
  await page.getByRole('button', { name: '预览 foo.md:2–3', exact: true }).click();
  await pane.getByRole('button', { name: '定位到第 2–3 行', exact: true }).waitFor();
  await pane.locator('.pv-row').filter({ hasText: '核对山谷高度' }).waitFor();
  assert.equal(await pane.locator('.pv-path').getAttribute('title'), join(plans, 'foo.md'));
  await page.getByRole('button', { name: '预览 temp .txt', exact: true }).click();
  await pane.getByText('空文件', { exact: true }).waitFor();
  assert.equal(await pane.locator('.pv-path strong').innerText(), 'temp .txt');
  await page.getByRole('button', { name: '预览 guide.md', exact: true }).click();
  await pane.locator('.pv-row').filter({ hasText: '观星指南正文' }).waitFor();
}

async function checkFiles(page, streaming = false) {
  const prose = page.locator('.desktop-markdown');
  const expected = ['index.html', 'temp .txt', '观测手记', 'valley.svg', '观测.bin', 'package.json', 'index.ts:42', 'foo.md:2–3', 'Makefile'];
  if (!streaming) expected.splice(2, 0, 'guide.md');
  const links = prose.locator('.md-file-link');
  await links.nth(expected.length - 1).waitFor();
  assert.deepEqual(await links.allTextContents(), expected);
  const text = await prose.innerText();
  assert.ok(text.includes('无需联网加载 Three.js 或字体') && text.includes('Node.js'));
  assert.ok(text.includes('./missing.txt') && text.includes('未生成的附件') && text.includes('./folder.js'));
  await prose.locator('code').filter({ hasText: /^Vue\.js$/ }).waitFor();
  await prose.locator('code').filter({ hasText: /^local:\/\/temp\.txt$/ }).waitFor();
}

async function checkLive({ page, shot, app }) {
  provider.titleQueue.push({ parts: ['<title>整理山谷观星手记</title>'] });
  const finish = Promise.withResolvers();
  provider.queue.push(
    { tool: 'read', args: { path: 'temp.txt' } },
    { tool: 'write', args: { path: 'local://temp .txt', content: '' } },
    { parts: [answer.slice(0, 17), answer.slice(17), finish.promise] },
  );
  try {
    await send(page, '整理观星手记，给我网页和配套文件。');
    await page.locator('.desktop-markdown[data-streaming] .md-file-link').filter({ hasText: 'index.ts:42' }).waitFor();
    await checkFiles(page, true);
  } finally { finish.resolve(''); }
  await settled(page, '可以直接预览');
  const file = name => page.locator('.md-file-link').getByText(name, { exact: true });
  const pane = page.getByLabel('文件预览', { exact: true });
  await checkFiles(page);
  await shot('checked-links');
  await file('index.ts:42').click();
  await pane.getByRole('button', { name: '定位到第 42 行', exact: true }).waitFor();
  assert.equal(await pane.locator('.pv-path').getAttribute('title'), entry);
  await checkReferences(page);
  await shot('mixed-references');
  await file('index.html').click();
  const frame = page.frameLocator('iframe[title=网页预览]');
  const button = frame.getByRole('button');
  await button.waitFor();
  assert.equal(await button.evaluate(el => typeof el.ownerDocument.defaultView.ompDesktop), 'undefined');
  assert.equal(await frame.locator('img').evaluate(img => img.naturalWidth > 0), true);
  assert.equal(await frame.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), 'rgb(249, 245, 238)');
  assert.equal(await page.locator('.pv-path').getAttribute('title'), html);
  await shot('web');
  const frameRect = await page.locator('.pv-web').boundingBox();
  const point = await button.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  const x = frameRect.x + point.x, y = frameRect.y + point.y;
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [x, y]), 'IFRAME');
  // 离屏窗口的跨进程网页有独立的输入坐标系，从子帧会话发送真实的鼠标按下与释放。
  const child = page.frames().find(f => f.url().startsWith('omp-page:'));
  const session = await page.context().newCDPSession(child);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await session.send('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 });
  }
  await session.detach();
  await frame.getByText('已记录').waitFor({ timeout: 2000 });
  await pane.getByText('源码', { exact: true }).click();
  await pane.locator('.pv-code').filter({ hasText: '山谷观星手记' }).waitFor();
  await shot('source');
  await pane.getByText('网页', { exact: true }).click();
  await frame.getByText('已记录').waitFor();
  await external(win);
  await button.press('Enter');
  await page.keyboard.press('Escape');
  await pane.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.md-file-link:focus').textContent(), 'index.html');
  await writeFile(note, '山谷观星记录\n\n日期：12 月 16 日\n位置：西侧山脊\n天气：晴，微风\n\n17:46  日落，山谷进入暮色。\n19:12  月亮从山脊升起。\n20:30  北侧天空清晰，适合观星。');
  await page.locator('#themeToggleBtn').click();
  await page.getByRole('button', { name: '预览 观测手记', exact: true }).press('Enter');
  await pane.locator('.pv-row').filter({ hasText: '山谷观星记录' }).waitFor();
  await shot('text');
  await page.locator('.stream-duration').click();
  await page.locator('.mixed-title').click();
  await page.locator('.tool-file.tool-read').click();
  await pane.getByText('原始观测记录', { exact: true }).waitFor();
  await file('valley.svg').click();
  await pane.locator('img').evaluate(img => img.decode());
  await shot('image');
  await file('观测.bin').click();
  await pane.getByText('暂不支持预览此格式').waitFor();
  await rm(manifest);
  await file('package.json').click();
  await pane.getByText('无法读取文件', { exact: false }).waitFor();
  await writeFile(manifest, '{}');
  assert.equal(await pane.locator('.pv-browser').count(), 0);
  await file('index.html').click();
  await frame.getByText('标记为已观测').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(430, 710));
  await page.locator('.pv-panel.is-overlay').waitFor();
  assert.ok(await pane.locator('.pv-path strong').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('narrow');
  await page.keyboard.press('Escape');
  await pane.waitFor({ state: 'hidden' });
}

try {
  await Promise.all([folder, plans, agent, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  await Promise.all([mkdir(join(workspace, 'src')), mkdir(join(workspace, 'folder.js')), writeFile(manifest, '{}')]);
  await writeFile(entry, '\n'.repeat(41) + 'export const height = 42;');
  await Promise.all([writeFile(html, source), writeFile(join(folder, 'theme.css'), css), writeFile(join(folder, 'valley.svg'), graphic),
    writeFile(join(folder, 'view.js'), `document.querySelector('button').onclick = function () { this.textContent = '已记录' }`),
    writeFile(note, '原始观测记录'), writeFile(join(workspace, '观测.bin'), Buffer.from([0, 255, 128])),
    writeFile(join(plans, 'foo.md'), '# 观测计划\n核对山谷高度\n记录日落时间\n'), writeFile(join(workspace, 'Makefile'), 'observe:\n\t@echo 山谷')]);
  const skill = join(workspace, '.omp', 'skills', 'night-sky');
  await mkdir(skill, { recursive: true });
  await writeFile(join(skill, 'SKILL.md'), '---\nname: night-sky\ndescription: 查阅本地观星指南\n---\n参见 guide.md。');
  await writeFile(join(skill, 'guide.md'), '观星指南正文');
  provider = await offlineProvider(agent);
  win = await openWindow(root, workspace, output);
  await checkLive(win);
  await win.close();
  win = await openWindow(root, workspace, output);
  const { page } = win;
  await page.locator('[data-session-row]').click();
  await checkFiles(page);
  await win.shot('cold-checked-links');
  await checkReferences(page);
  await win.shot('cold-mixed-references');
  await page.getByRole('button', { name: '预览 index.html' }).press('Space');
  await page.frameLocator('.pv-web').getByText('暮色落入山谷').waitFor();
  await page.locator('#newChatBtn').click();
  await page.locator('.pv-panel').waitFor({ state: 'detached' });
  assert.equal(win.pids.size, 0);
  await win.close();
  win = undefined;
  console.log('实时路径与冷重开、网页交互和源码、默认浏览器、快照隔离、文本、图片、二进制、缺失文件、窄窗与返回焦点通过');
} catch (error) {
  if (win) await win.failure(error);
  throw error;
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
