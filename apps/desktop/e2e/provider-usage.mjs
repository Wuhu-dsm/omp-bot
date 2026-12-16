/** 本地 LiteLLM 管理端点 → OMP 原生用量适配器 → 受管 Worker → 离屏工作台。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow } from './desktop.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-usage-'));
const agent = join(root, 'agent');
const workspace = join(root, 'workspace');
const output = resolve('out/m1-s1.1/usage');
for (const key of Object.keys(process.env)) {
  if (/^(?:OMP_|PI_|.*(?:API_KEY|ACCESS_KEY|AUTH_TOKEN|BASE_URL)$)/i.test(key)) delete process.env[key];
}
Object.assign(process.env, { HOME: root, USERPROFILE: root, PI_AUTH_NO_BORROW: '1', PI_CODING_AGENT_DIR: agent });
let spend = 78;
let calls = 0;
const reset = hours => new Date(Date.now() + hours * 3_600_000).toISOString();
const service = createServer((req, res) => {
  const second = req.headers.authorization === 'Bearer sk-second';
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (req.url === '/key/info') {
    calls++;
    res.end(JSON.stringify({ info: { spend: second ? 100 : spend, max_budget: 100,
      budget_duration: '7d', budget_reset_at: reset(140) } }));
  } else if (req.url === '/v2/user/info') {
    calls++;
    res.end(JSON.stringify({ user_id: 'private-user-id', user_email: 'private@example.invalid',
      spend: 1, max_budget: 4, budget_duration: second ? '5h' : '1d', budget_reset_at: reset(2) }));
  } else res.end(JSON.stringify({ data: [] }));
});

async function exercise({ page, app, shot }) {
  const strip = page.locator('.quota-strip');
  const first = page.locator('[data-quota="litellm"]');
  const second = page.locator('[data-quota="edge"]');
  const panel = page.locator('#quota-view');
  const choices = page.locator('#quota-choices');
  const footer = page.locator('#statusBar');
  const open = () => strip.locator('.quota-button').click();
  const escape = () => page.keyboard.press('Escape');
  await first.filter({ hasText: '22%' }).waitFor();
  await second.waitFor();
  assert.equal((await second.innerText()).trim(), '0%');
  assert.equal(await strip.locator('[data-quota]').count(), 2);
  assert.ok(calls >= 4);
  await open();
  await panel.locator('.quota-summary').first().waitFor();
  assert.equal(await panel.locator('.quota-summary').count(), 2);
  await shot('compact');
  await panel.locator('.quota-summary').first().click();
  assert.equal(await panel.locator('.quota-limit').count(), 2);
  await panel.getByText('详细', { exact: true }).click();
  const windows = panel.locator('.quota-limit');
  assert.equal(await windows.count(), 4);
  const text = await panel.innerText();
  assert.match(text, /22%/);
  assert.match(text, /75%/);
  assert.match(text, /5 天/);
  assert.match(text, /2 小时/);
  assert.match(text, /美元/);
  assert.doesNotMatch(text, /sk-first|private-user-id|private@example|不支持/);
  await shot('detail');
  await panel.getByRole('button', { name: '切换为已用' }).click();
  assert.match(await panel.innerText(), /78%/);
  await panel.getByRole('button', { name: '切换为剩余' }).click();
  await panel.getByRole('button', { name: '选择底栏展示项' }).click();
  const items = choices.getByRole('checkbox');
  await items.first().waitFor();
  assert.equal(await items.count(), 2);
  await items.first().click();
  assert.equal(await strip.locator('[data-quota]').count(), 1);
  await shot('select');
  await items.last().click();
  assert.equal(await strip.locator('[data-quota]').count(), 0);
  await escape();
  if (await panel.isVisible()) await escape();
  await page.reload();
  await page.locator('#welcomeInput').waitFor();
  await strip.waitFor();
  assert.equal(await strip.locator('[data-quota]').count(), 0);
  await footer.click({ button: 'right', position: { x: 15, y: 12 } });
  await items.first().waitFor();
  assert.equal(await choices.locator('[aria-checked=false]').count(), 2);
  await items.first().click();
  await items.last().click();
  await escape();
  spend = 91;
  await strip.locator('.quota-refresh').click();
  await first.filter({ hasText: '9%' }).waitFor();
  await page.locator('#themeToggleBtn').click();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw new Error('必须保持离屏');
    win.setContentSize(420, 780);
  });
  await page.waitForFunction(() => innerWidth === 420);
  await open();
  await panel.getByText('详细', { exact: true }).click();
  await windows.first().waitFor();
  for (const el of [footer, panel]) assert(await el.evaluate(node => node.scrollWidth <= node.clientWidth));
  await shot('narrow');
  await escape();
  // 与原生关闭自动查询的行为一致，仍可右键主动请求。
  const before = calls;
  await writeFile(join(agent, 'config.yml'), 'usage:\n  refreshInterval: "off"\n');
  await page.reload();
  await page.locator('#welcomeInput').waitFor();
  await footer.click({ button: 'right', position: { x: 15, y: 12 } });
  await choices.getByText('查询供应商使用量').waitFor();
  assert.equal(calls, before);
  await choices.getByText('查询供应商使用量').click();
  await items.first().waitFor();
  assert.ok(calls > before);
  await escape();
  await writeFile(join(agent, 'config.yml'), 'usage:\n  refreshInterval: 5m\n');
  // 当前配置只有不支持用量的供应商时，不能残留先前的底栏条目。
  await writeFile(join(agent, 'models.yml'), JSON.stringify({ providers: { offline } }));
  await page.reload();
  await page.locator('#welcomeInput').waitFor();
  await footer.click({ button: 'right', position: { x: 15, y: 12 } });
  await choices.getByText('查询供应商使用量').waitFor();
  assert.equal(await items.count(), 0);
  assert.equal(await strip.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
}

const offline = { api: 'openai-completions', auth: 'none', models: [{ id: 'desktop-test' }] };
try {
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  await Promise.all([agent, workspace, output, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
  offline.baseUrl = `http://127.0.0.1:${service.address().port}/v1`;
  const endpoint = { baseUrl: offline.baseUrl, discovery: { type: 'litellm' }, api: 'openai-completions' };
  await writeFile(join(agent, 'models.yml'), JSON.stringify({ providers: {
    litellm: { ...endpoint, apiKey: 'sk-first' }, edge: { ...endpoint, apiKey: 'sk-second' }, offline,
  }, providerIcons: { edge: 'cpu' } }));
  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 980, height: 740 } });
  try { await exercise(win); }
  catch (error) { await win.shot('failure'); console.error('用量请求数', calls, await win.page.locator('#statusBar').innerText()); throw error; }
  finally { await win.close(); }
  console.log('原生用量、零余额、多周期、勾选持久化、手动刷新、双主题窄窗及无支持项通过：', output);
} finally {
  service.closeAllConnections();
  service.close();
  await rm(root, { recursive: true, force: true });
}
