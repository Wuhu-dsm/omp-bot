/** 隔离配置档，真实使用锁定版 OMP 命令行、离屏桌面、编译内核和本地模型端点。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { desktopEnvironment, openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { lockedOmpVersion } from '../../../scripts/verification-platform.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-providers-'));
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const output = resolve('out/m1-s1.1/providers');
const cli = resolve('packages/worker/node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js');
const secret = `only-for-loopback-${randomUUID()}`;
let terminalEnv;

// 等终端发问后才从标准输入作答，禁止在命令行、截图、错误报告中包含答复。
async function terminal(args, prompt, answer) {
  const child = spawn('bun', ['--no-env-file', cli, ...args], { cwd: workspace, env: terminalEnv, windowsHide: true, timeout: 18000 });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => {
    output += chunk;
    if (prompt && prompt.test(output)) {
      prompt = undefined;
      child.stdin.end(`${answer}\n`);
    }
  });
  child.stderr.resume();
  const [code] = await once(child, 'close');
  assert.equal(code, 0, `OMP ${args.join(' ')} 未正常结束`);
  assert(!output.includes(secret));
  return output;
}

async function checkFiles(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) await checkFiles(path);
    else if (/\.(?:jsonl?|log|yml|txt)$|^Preferences$/i.test(item.name)) {
      assert(!(await readFile(path)).includes(secret), `非凭据文件含答复：${item.name}`);
    }
  }
}

async function exercise(win, server, config, original, configure) {
  const { page, app, shot } = win;
  page.setDefaultTimeout(25000);
  const find = selector => page.locator(selector);
  const click = selector => find(selector).click();
  const auth = find('[data-provider-settings]');
  const authReady = find('[data-provider-settings][aria-busy=false]');
  const list = find('[data-provider-page=list]');
  const brands = list.locator('[data-provider-brand]');
  const search = auth.getByRole('searchbox', { name: '搜索供应商' });
  const account = auth.locator('[data-provider-logout]');
  const supplier = '[data-provider-target=tavily]';
  const model = find('[data-model-catalog]');
  const section = model.locator('[data-provider-models=tavily]');
  const modelSearch = model.getByRole('searchbox', { name: '搜索模型' });
  const supplierFilter = model.getByRole('combobox', { name: '按供应商筛选' });
  const typeFilter = model.getByRole('combobox', { name: '按类型筛选' });
  const state = section.locator('[data-provider-state]');
  const refresh = model.getByRole('button', { name: '刷新目录' });
  const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isVisible()) throw new Error('验收窗口必须保持隐藏');
    window.setContentSize(...size);
  }, [width, height]);
  async function settings() {
    await click('#modelTrigger');
    await click('#manageProviders');
    await brands.first().waitFor();
    await authReady.waitFor();
  }
  async function filterTavily() {
    await supplierFilter.selectOption('tavily');
    await section.locator('[data-provider-state]:not([data-provider-state=loading])').waitFor();
  }
  async function checkAvatars(name) {
    await search.fill('');
    assert.equal(await find('[data-provider-brand=OpenAI] img').getAttribute('src'), './provider-logos/openai.svg');
    await brands.locator('img').evaluateAll(images => Promise.all(images.map(async image => {
      await image.decode();
      if (!/^(file:|data:image\/png;)/.test(image.src)) throw new Error('头像未使用本地资源');
    })));
    await shot(name);
  }
  async function verifyAuthOnly() {
    assert.equal(await auth.getByRole('heading', { name: '供应商', exact: true }).count(), 1);
    assert.equal(await auth.getByRole('list', { name: '登录供应商' }).count(), 1);
    assert.equal(await auth.getByRole('button', { name: /刷新|扩展插件/ }).count(), 0);
    assert.doesNotMatch(await auth.innerText(), /配置位置|当前来源|模型目录|isolated-provider\.ts/);
    assert.equal(await auth.locator('[data-provider-brand="local"], [data-provider-brand="web"]').count(), 0);
  }
  await settings();
  await verifyAuthOnly();
  await click('.settings-close');
  await configure();
  await settings();
  await verifyAuthOnly();
  const requests = server.requests;
  await click('[data-provider-custom]');
  const custom = find('[data-provider-page=custom] [data-custom-provider-panel]');
  await custom.getByRole('tab', { name: /tavily/i }).click();
  await custom.locator('[data-custom-model-card="offline-chat"]').waitFor();
  assert.equal(server.requests, requests, '只读配置不探测模型端点');
  assert.deepEqual(win.startups, [], '只读配置不创建会话 Worker');
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await auth.getByRole('button', { name: '返回', exact: true }).click();
  await brands.first().waitFor();
  await checkAvatars('add');
  const openAi = list.locator('[data-provider-brand=OpenAI]');
  const body = list.locator('.provider-body');
  await openAi.scrollIntoViewIfNeeded();
  const scroll = await body.evaluate(element => element.scrollTop);
  await openAi.click();
  await auth.getByRole('list', { name: '登录方式' }).waitFor();
  assert.equal(await auth.locator('[data-provider-login=openai-codex]').count(), 1);
  assert.equal(await auth.locator('[data-provider-login=openai-codex-device]').count(), 1);
  await shot('methods');
  await page.keyboard.press('Escape');
  assert(await openAi.evaluate(row => row === document.activeElement));
  assert.equal(await body.evaluate(element => element.scrollTop), scroll);
  await search.fill('kimi-code');
  await search.press('ArrowDown');
  const kimi = brands.first();
  assert(await kimi.evaluate(row => row === document.activeElement));
  await kimi.press('Enter');
  const kimiMethod = auth.locator('[data-provider-login="kimi-code"]');
  const kimiRoute = await auth.getAttribute('data-provider-page');
  if (kimiRoute === 'methods') await kimiMethod.click();
  await auth.locator('[data-provider-step=waiting] [data-provider-link=open]').waitFor();
  await auth.locator('.provider-code').getByText('DEMO-ONLY').waitFor();
  await shot('waiting');
  await page.keyboard.press('Escape');
  if (kimiRoute === 'methods') {
    assert(await kimiMethod.evaluate(row => row === document.activeElement));
    await page.keyboard.press('Escape');
  }
  assert.equal(await search.inputValue(), 'kimi-code');
  assert(await kimi.evaluate(row => row === document.activeElement));
  await authReady.waitFor();
  await search.fill('tavily');
  await search.press('Enter');
  const field = auth.locator('[data-provider-answer]');
  await field.waitFor();
  assert.equal(await auth.locator('[data-provider-login]').count(), 0);
  assert.equal(await field.getAttribute('type'), 'password');
  await field.fill(secret);
  await click('[data-provider-submit]');
  await account.waitFor();
  assert.equal(await field.count(), 0);
  assert(!(await find('body').innerText()).includes(secret));
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await shot('detail');
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), 'tavily');
  await list.locator(supplier).getByText('已登录').waitFor();
  // 设置内搜索与全局搜索分别是真实的模型页入口。
  await page.getByRole('textbox', { name: '搜索设置' }).fill('模型目录');
  await page.getByRole('button', { name: '浏览模型目录' }).click();
  await model.waitFor();
  assert.equal(await auth.count(), 0);
  await model.locator('[data-provider-models=atlas] .provider-avatar').getByText('A', { exact: true }).waitFor();
  assert.equal(await model.locator('[data-provider-models=orion] .provider-avatar svg').count(), 1);
  assert.match(await model.locator('[data-provider-models=nova] img').getAttribute('src'), /^data:image\/png;base64,/);
  assert.equal(await model.locator('[data-provider-models=vega] img').getAttribute('src'), './provider-logos/gemini.svg');
  assert.equal(await model.locator('[data-provider-models=local], [data-provider-models=web]').count(), 0);
  const extension = model.getByRole('button', { name: '扩展插件', exact: true });
  await filterTavily();
  await typeFilter.selectOption({ label: '图片生成' });
  const image = section.locator('[data-provider-model=offline-image]');
  await image.waitFor();
  assert.equal(await section.locator('[data-provider-model=offline-chat]').count(), 0);
  assert.equal(await model.locator('[data-provider-models]:not([data-provider-models=tavily])').count(), 0);
  await modelSearch.fill('离线绘图');
  await image.waitFor();
  await modelSearch.fill('不匹配的模型');
  await model.getByText('没有匹配的模型。').waitFor();
  await modelSearch.fill('offline-image');
  await image.waitFor();
  await shot('models');
  await extension.click();
  await model.getByRole('list', { name: '候选插件' }).getByText(/isolated-provider\.ts/).waitFor();
  assert.equal(await model.getByText('未授权', { exact: true }).count(), 1);
  await shot('plugins');
  await page.keyboard.press('Escape');
  await image.waitFor();
  assert.equal(await modelSearch.inputValue(), 'offline-image');
  await modelSearch.fill('');
  await typeFilter.selectOption('');
  // 原生命令不带供应商时只枚举已存账号；auth-broker list 仅列登录方法。
  const removed = await terminal(['auth-broker', 'logout'], /tavily/i, '1');
  assert.match(removed, /Logged out of tavily/i);
  await refresh.click();
  await section.locator('[data-provider-state=unauthorized]').waitFor();
  await click('[data-page=providers]');
  await list.locator(supplier).waitFor();
  assert.equal(await list.locator(supplier).getByText('已登录').count(), 0);
  console.log('桌面登录 → OMP 重开识别并退出 → 桌面刷新确认');
  const saved = await terminal(['auth-broker', 'login', 'tavily'], /key.*:\s*$/i, secret);
  assert.match(saved, /Credentials saved/);
  await click('[data-page=modelCatalog]');
  await filterTavily();
  await refresh.click();
  await section.locator('[data-provider-model=offline-chat]').getByText('可用', { exact: true }).waitFor();
  assert.equal(await readFile(config, 'utf8'), original);
  await writeFile(config, `${original}auth:\n  broker:\n    url: http://127.0.0.1:1\n    token: isolated-test\n`);
  await refresh.click();
  await section.locator('[data-provider-state=failed]').waitFor();
  await section.locator('[data-provider-model=offline-chat]').getByText('上次可用', { exact: true }).waitFor();
  await shot('retry');
  await writeFile(config, original);
  await refresh.click();
  await section.locator('[data-provider-state]:not([data-provider-state=failed]):not([data-provider-state=loading])').waitFor();
  assert.doesNotMatch(await state.innerText(), /失败/);
  await click('.settings-close');
  await click('#themeToggleBtn');
  await click('#searchBtn');
  await page.getByRole('combobox', { name: '搜索内容' }).fill('模型目录');
  await page.getByRole('option', { name: /模型/ }).click();
  await filterTavily();
  await shot('models-other-theme');
  await click('[data-page=providers]');
  await checkAvatars('add-other-theme');
  await list.locator(supplier).click();
  await account.waitFor();
  await shot('other-theme');
  await resize(470, 704);
  await account.waitFor();
  await shot('narrow');
  await page.keyboard.press('Escape');
  await find('[data-provider-brand=OpenAI] img').waitFor();
  const [first, second] = await Promise.all([brands.nth(0).boundingBox(), brands.nth(1).boundingBox()]);
  assert(first.y < second.y && first.x === second.x, '供应商保留单列');
  await shot('add-narrow');
  assert(await body.evaluate(element => element.scrollWidth <= element.clientWidth));
  await click('[data-page=modelCatalog]');
  await filterTavily();
  await shot('models-narrow');
  assert(await model.locator('.provider-body').evaluate(element => element.scrollWidth <= element.clientWidth));
  await resize(1392, 900);
  await click('.settings-close');
  await click('#modelTrigger');
  await click('#currentModel');
  await click('[data-provider=tavily][data-model=offline-chat]');
  await page.keyboard.press('Escape');
  server.queue.push({ parts: ['供应商请求完成'] });
  await send(page, '验收供应商模型');
  await settled(page, '供应商请求完成');
  assert.equal(server.calls[0].model, 'offline-chat');
  await settings();
  await list.locator(supplier).click();
  await account.click();
  await find('[data-provider-logout-confirm]').getByText('确认退出').click();
  await account.waitFor({ state: 'detached' });
  assert.match(await terminal(['auth-broker', 'logout']), /No credentials stored/);
  await click('.settings-close');
  await find('#modelTrigger').getByText(/请重新选择模型|无可用模型/).waitFor();
  assert(!JSON.stringify(win.events).includes(secret));
  console.log('OMP 登录 → 桌面刷新、选模、真实请求 → 桌面退出 → OMP 确认无凭据');
}

await Promise.all([agent, workspace, output, join(root, 'natives'), join(agent, 'extensions')].map(path => mkdir(path, { recursive: true })));
const server = await offlineProvider(agent);
const authorization = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(req.url.endsWith('/device_authorization') ? {
    user_code: 'DEMO-ONLY', verification_uri: 'https://example.invalid/verify', device_code: 'unused', expires_in: 600,
  } : { error: 'authorization_pending' }));
});
try {
  authorization.listen(0, '127.0.0.1');
  await once(authorization, 'listening');
  const kimiOAuthHost = `http://127.0.0.1:${authorization.address().port}`;
  terminalEnv = await desktopEnvironment(root, kimiOAuthHost);
  assert.equal((await terminal(['--version'])).trim(), `omp/${lockedOmpVersion}`, '命令行必须来自项目锁定版 SDK');
  const config = join(agent, 'config.yml');
  const path = join(agent, 'models.yml');
  const { providers: { localtest } } = JSON.parse(await readFile(path, 'utf8'));
  delete localtest.apiKey;
  await rm(path);
  await writeFile(join(agent, 'nova.png'), await readFile('apps/desktop/public/provider-logos/gigachat.png'));
  const gateway = { baseUrl: localtest.baseUrl };
  localtest.models.push({ id: 'offline-image', kind: 'image', api: 'openai-images', name: '离线绘图模型' });
  const extension = join(agent, 'extensions', 'isolated-provider.ts');
  const marker = join(root, 'extension-executed');
  await writeFile(extension, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'executed');\nexport default function () {}`);
  const configure = () => writeFile(path, JSON.stringify({
    providers: { tavily: { ...localtest, auth: 'oauth' }, atlas: gateway, orion: gateway, nova: gateway, vega: gateway },
    providerIcons: { atlas: 'missing.png', orion: 'cpu', nova: 'nova.png', vega: 'provider:gemini' },
  }));
  const win = await openWindow(root, workspace, output, false, { kimiOAuthHost });
  try { await exercise(win, server, config, await readFile(config, 'utf8'), configure); }
  finally { await win.close(); }
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  await checkFiles(root);
  console.log('供应商、模型目录、脱敏和双主题窄窗通过，截图：', output);
} finally {
  authorization.closeAllConnections();
  authorization.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
