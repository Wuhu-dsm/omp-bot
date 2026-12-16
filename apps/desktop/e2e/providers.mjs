/** 隔离配置档，真实使用锁定版 OMP 命令行、离屏桌面、编译内核和本地模型端点。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-providers-'));
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const output = resolve('out/m1-s1.1/providers');
const cli = resolve('packages/worker/node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js');
const secret = `only-for-loopback-${randomUUID()}`;
for (const key of Object.keys(process.env)) {
  if (/^(?:OMP_|PI_|.*(?:API_KEY|ACCESS_KEY|AUTH_TOKEN|BASE_URL)$)/i.test(key)) delete process.env[key];
}
Object.assign(process.env, { HOME: root, USERPROFILE: root, PI_CODING_AGENT_DIR: agent, PI_AUTH_NO_BORROW: '1' });

// 等终端发问后才从标准输入作答，禁止在命令行、截图、错误报告中包含答复。
async function terminal(args, prompt, answer) {
  const child = spawn('bun', ['--no-env-file', cli, ...args], { cwd: workspace, windowsHide: true, timeout: 18000 });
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
  const search = page.getByRole('searchbox', { name: '搜索供应商' });
  const account = find('[data-provider-logout]');
  const provider = '[data-provider-configured=tavily]';
  const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isVisible()) throw new Error('验收窗口必须保持隐藏');
    window.setContentSize(...size);
  }, [width, height]);
  async function settings() {
    await click('#modelTrigger');
    await click('#manageProviders');
    await find('[data-provider-add]:enabled').waitFor();
  }
  async function start(id) {
    await search.fill(id);
    await find('[data-provider-brand]').first().click();
    await click(`[data-provider-login="${id}"]`);
  }
  await click('#modelTrigger');
  await click('#manageProviders');
  await find('[data-provider-page=add] [data-provider-brand]').first().waitFor();
  await click('.settings-close');
  await configure();
  await settings();
  async function checkAvatars(name) {
    await click('[data-provider-add]');
    const cards = find('[data-provider-brand]');
    await cards.first().waitFor();
    const icons = cards.locator('.provider-avatar img');
    assert.equal(await icons.count(), await cards.count());
    assert.equal(await find('[data-provider-brand=OpenAI] img').getAttribute('src'), './provider-logos/openai.svg');
    assert.equal(await find('[data-provider-configured=atlas] .provider-avatar').innerText(), 'A');
    assert.equal(await find('[data-provider-configured=orion] .provider-avatar svg').count(), 1);
    assert.equal(await find('[data-provider-configured=local] .provider-avatar svg, [data-provider-configured=web] .provider-avatar svg').count(), 2);
    assert.match(await find('[data-provider-configured=nova] img').getAttribute('src'), /^data:image\/png;base64,/);
    assert.equal(await find('[data-provider-configured=vega] img').getAttribute('src'), './provider-logos/gemini.svg');
    await find('.provider-avatar img').evaluateAll(images => Promise.all(images.map(async image => {
      await image.decode();
      if (!/^(file:|data:image\/png;)/.test(image.src)) throw new Error('头像未使用本地资源');
    })));
    assert.equal(await icons.count(), await cards.count());
    assert.equal((await cards.first().locator('.provider-avatar').boundingBox()).width, 30);
    assert.equal((await find(`${provider} .provider-avatar`).boundingBox()).width, 18);
    await shot(name);
  }
  await checkAvatars('add');
  await start('kimi-code');
  await find('[data-provider-step=waiting] [data-provider-link=open]').waitFor();
  await find('.provider-code').getByText('DEMO-ONLY').waitFor();
  await shot('waiting');
  await page.keyboard.press('Escape');
  await find('[data-provider-login="kimi-code"]:enabled').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), 'kimi-code');
  await start('tavily');
  const field = find('[data-provider-answer]');
  await field.waitFor();
  assert.equal(await field.getAttribute('type'), 'password');
  await field.fill(secret);
  await click('[data-provider-submit]');
  await account.waitFor();
  assert.equal(await field.count(), 0);
  assert(!(await find('body').innerText()).includes(secret));
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await shot('detail');
  // 原生命令不带供应商时只枚举已存账号；auth-broker list 仅列登录方法。
  const removed = await terminal(['auth-broker', 'logout'], /tavily/i, '1');
  assert.match(removed, /Logged out of tavily/i);
  await click('[data-provider-refresh-target=tavily]');
  await account.waitFor({ state: 'detached' });
  console.log('桌面登录 → OMP 重开识别并退出 → 桌面刷新确认');
  const saved = await terminal(['auth-broker', 'login', 'tavily'], /key.*:\s*$/i, secret);
  assert.match(saved, /Credentials saved/);
  await click('[data-provider-refresh-target=tavily]');
  await account.waitFor();
  await find('[data-provider-model=offline-chat]').waitFor();
  assert.equal(await readFile(config, 'utf8'), original);
  await writeFile(config, `${original}auth:\n  broker:\n    url: http://127.0.0.1:1\n    token: isolated-test\n`);
  await click('[data-provider-refresh-target=tavily]');
  await find('[data-provider-state=failed]').waitFor();
  await shot('retry');
  await writeFile(config, original);
  await click('[data-provider-refresh-target=tavily]');
  await find('[data-provider-state]:not([data-provider-state=failed]):not([data-provider-state=loading])').waitFor();
  await click('.settings-close');
  await click('#themeToggleBtn');
  await settings();
  await checkAvatars('add-other-theme');
  await page.keyboard.press('Escape');
  await click(provider);
  await account.waitFor();
  await shot('other-theme');
  await resize(470, 704);
  await account.waitFor();
  await shot('narrow');
  await click('[data-provider-add]');
  await find('[data-provider-brand=OpenAI] img').waitFor();
  assert(await find('.provider-brands').evaluate(list => list.scrollWidth <= list.clientWidth));
  await shot('add-narrow');
  assert(await find('[data-provider-settings]').evaluate(element => element.scrollWidth <= element.clientWidth));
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
  await click(provider);
  await account.click();
  await find('[data-provider-logout-confirm]').getByText('确认退出').click();
  await account.waitFor({ state: 'detached' });
  assert.match(await terminal(['auth-broker', 'logout']), /No credentials stored/);
  await click('.settings-close');
  await find('#modelTrigger').getByText(/请重新选择模型|无可用模型/).waitFor();
  assert(!JSON.stringify(win.events).includes(secret));
  console.log('OMP 登录 → 桌面刷新、选模、真实请求 → 桌面退出 → OMP 确认无凭据');
}

await Promise.all([agent, workspace, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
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
  process.env.KIMI_CODE_OAUTH_HOST = `http://127.0.0.1:${authorization.address().port}`;
  assert.match(await terminal(['--version']), /19\.6\.1/);
  const config = join(agent, 'config.yml');
  const path = join(agent, 'models.yml');
  const { providers: { localtest } } = JSON.parse(await readFile(path, 'utf8'));
  delete localtest.apiKey;
  await rm(path);
  await writeFile(join(agent, 'nova.png'), await readFile('apps/desktop/public/provider-logos/gigachat.png'));
  const gateway = { baseUrl: localtest.baseUrl };
  const configure = () => writeFile(path, JSON.stringify({
    providers: { tavily: { ...localtest, auth: 'oauth' }, atlas: gateway, orion: gateway, nova: gateway, vega: gateway },
    providerIcons: { atlas: 'missing.png', orion: 'cpu', nova: 'nova.png', vega: 'provider:gemini' },
  }));
  const win = await openWindow(root, workspace, output);
  try { await exercise(win, server, config, await readFile(config, 'utf8'), configure); }
  finally { await win.close(); }
  await checkFiles(root);
  console.log('角色配置、脱敏和双主题窄窗通过，截图：', output);
} finally {
  authorization.closeAllConnections();
  authorization.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
