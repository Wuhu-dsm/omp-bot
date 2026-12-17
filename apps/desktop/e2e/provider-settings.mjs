/** 离屏验收供应商配置、模型拉取与思考等级滑轨：node apps/desktop/e2e/provider-settings.mjs */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openWindow } from './desktop.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const outDir = join(repo, 'out', 'provider-settings');
const root = await mkdtemp(join(tmpdir(), 'omp-e2e-providers-'));
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
await Promise.all([workspace, agent, join(root, 'natives'), outDir].map(d => mkdir(d, { recursive: true })));
execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });

await writeFile(
  join(agent, 'models.yml'),
  [
    'providers:',
    '  workbuddy:',
    '    api: openai-completions',
    '    baseUrl: http://127.0.0.1:7863/v1',
    '    apiKey: wb-e2e-secret-9999',
    '    discovery:',
    '      type: openai-models-list',
  ].join('\n'),
  'utf8',
);
const db = new DatabaseSync(join(agent, 'models.db'));
db.exec('CREATE TABLE model_cache (provider_id TEXT, models TEXT, updated_at INTEGER)');
db.prepare('INSERT INTO model_cache (provider_id, models, updated_at) VALUES (?, ?, ?)').run(
  'workbuddy',
  JSON.stringify([{ id: 'cn:DeepSeek-v4.1-flash', name: 'cn:DeepSeek-v4.1-flash', reasoning: false, contextWindow: 64000 }]),
  Date.now(),
);
db.close();

const server = createServer((req, res) => {
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'o3-mini', name: 'o3-mini', context_window: 200000 }] }));
    return;
  }
  res.writeHead(404).end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const mockBase = `http://127.0.0.1:${server.address().port}/v1`;

let session;
try {
  session = await openWindow(root, workspace, outDir);
  const { page } = session;

  await page.click('#openSettingsBtn');
  assert.equal(await page.locator('[data-page="customProviders"]').count(), 0);
  await page.click('[data-page="providers"]');
  await page.waitForSelector('[data-provider-settings][data-provider-page="list"][aria-busy="false"]');
  await page.waitForSelector('[data-provider-custom]');
  await page.screenshot({ path: join(outDir, 'settings-providers-entry.png'), animations: 'disabled' });

  // 点击顶部「自定义供应商」入口进入第一版面板，验证返回后再进入
  await page.click('[data-provider-custom]');
  await page.waitForSelector('[data-provider-page="custom"] [data-custom-provider-panel]');
  await page.click('[data-provider-back]');
  await page.waitForSelector('[data-provider-page="list"]');
  assert.ok(await page.locator('[data-provider-custom]').evaluate(el => el === document.activeElement));

  await page.click('[data-provider-custom]');
  await page.waitForSelector('[data-provider-page="custom"] [data-custom-provider-panel]');

  // 确认 workbuddy 已列出且不泄露明文密钥
  const bodyText = await page.locator('[data-custom-provider-panel]').innerText();
  assert.ok(bodyText.includes('workbuddy'));
  assert.ok(!bodyText.includes('wb-e2e-secret-9999'));
  assert.ok(bodyText.includes('cn:DeepSeek-v4.1-flash'));
  await page.screenshot({ path: join(outDir, 'settings-custom-providers.png'), animations: 'disabled' });

  // 新增自定义供应商（openai-responses）并拉取导入模型
  await page.click('.custom-provider-tab.is-new');
  await page.fill('input[placeholder="例如 custom-openai"]', 'custom-oa');
  await page.fill('input[placeholder="https://api.openai.com/v1"]', mockBase);
  await page.click('.custom-provider-formats label:has-text("OpenAI Responses")');
  await page.fill('input[type="password"]', 'sk-custom-e2e-1234');
  await page.click('button:has-text("拉取模型列表")');
  await page.waitForSelector('.custom-provider-fetched');
  await page.click('button:has-text("导入所选")');
  await page.click('button:has-text("保存配置")');

  // 配置完成后自动回到刚刚的「供应商」列表页并展示保存提示
  await page.waitForSelector('[data-provider-page="list"]');
  await page.waitForSelector('.provider-notices');
  await page.waitForSelector('[data-provider-settings][data-provider-page="list"][aria-busy="false"]');
  const noticeText = await page.locator('.provider-notices').innerText();
  assert.ok(noticeText.includes('已保存供应商配置'));
  await page.screenshot({ path: join(outDir, 'settings-providers-after-save.png'), animations: 'disabled' });

  // 验证 models.yml 已写入
  const savedYml = await readFile(join(agent, 'models.yml'), 'utf8');
  assert.ok(savedYml.includes('custom-oa'));
  assert.ok(savedYml.includes('openai-responses'));
  assert.ok(savedYml.includes('o3-mini'));

  // 关闭设置并在模型选择器选中 o3-mini，验证思考等级滑轨可用
  await page.click('.settings-close');
  await page.click('#modelTrigger');
  await page.click('#currentModel');
  await page.click('button[data-provider="custom-oa"][data-model="o3-mini"]');
  await page.waitForSelector('#effortSlider');
  await page.screenshot({ path: join(outDir, 'model-picker-thinking.png'), animations: 'disabled' });

  console.log('E2E provider-settings passed:', outDir);
} finally {
  await session?.close();
  server.close();
  server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
}
