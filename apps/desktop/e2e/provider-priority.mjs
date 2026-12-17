/** 隔离配置档离屏验收：双 Codex OAuth 账号在「设置 → 供应商 → 账号页」与「底栏使用量浮层」的全局优先切换、双向联动、明暗双主题与窄窗截图。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openWindow } from './desktop.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-provider-priority-e2e-'));
const agent = join(root, 'agent');
const workspace = join(root, 'workspace');
const output = resolve('out/m1-s1.1/provider-priority');

for (const key of Object.keys(process.env)) {
  if (/^(?:OMP_|PI_|.*(?:API_KEY|ACCESS_KEY|AUTH_TOKEN|BASE_URL)$)/i.test(key)) delete process.env[key];
}
Object.assign(process.env, { HOME: root, USERPROFILE: root, PI_AUTH_NO_BORROW: '1', PI_CODING_AGENT_DIR: agent });

function bunExecutable() {
  const userBun = join(process.env.USERPROFILE || '', '.bun', 'bin', 'bun.exe');
  try {
    execFileSync(userBun, ['--version'], { stdio: 'ignore' });
    return userBun;
  } catch {
    return 'bun';
  }
}

/** 用锁定版 OMP SDK 写入两枚 Codex OAuth 凭据并通过本地 mock fetch 生成真实格式用量缓存，不访问外网。 */
function seedCodexAccounts() {
  const piAiUrl = pathToFileURL(resolve('packages/worker/node_modules/@oh-my-pi/pi-ai/src/index.ts')).href;
  const script = `
import { AuthStorage } from ${JSON.stringify(piAiUrl)};
const nowSec = Math.floor(Date.now() / 1000);
const usageFetch = async (url, init) => {
  const headers = new Headers(init?.headers ?? {});
  const auth = headers.get('authorization') ?? '';
  const isSecond = auth.includes('token-codex-2');
  const payload = {
    plan_type: isSecond ? 'pro' : 'plus',
    rate_limit: {
      allowed: true,
      limit_reached: false,
      primary_window: {
        used_percent: isSecond ? 4 : 96,
        limit_window_seconds: 18000,
        reset_after_seconds: isSecond ? 17400 : 7200,
        reset_at: nowSec + (isSecond ? 17400 : 7200),
      },
      secondary_window: {
        used_percent: isSecond ? 12 : 82,
        limit_window_seconds: 604800,
        reset_after_seconds: isSecond ? 518400 : 259200,
        reset_at: nowSec + (isSecond ? 518400 : 259200),
      },
    },
  };
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const auth = await AuthStorage.create(${JSON.stringify(join(agent, 'agent.db'))}, { usageFetch });
try {
  await auth.credentials.set('openai-codex', [
    {
      type: 'oauth',
      access: 'token-codex-1',
      refresh: 'refresh-codex-1',
      expires: Date.now() + 2 * 3600_000,
      email: 'alice@example.invalid',
      accountId: 'acc-codex-1',
      orgName: 'plus',
    },
    {
      type: 'oauth',
      access: 'token-codex-2',
      refresh: 'refresh-codex-2',
      expires: Date.now() + 2 * 3600_000,
      email: 'work@company.invalid',
      accountId: 'acc-codex-2',
      orgName: 'pro',
    },
  ]);
  const reports = await auth.usage.reports({ provider: 'openai-codex', baseUrlResolver: () => 'https://chatgpt.com/backend-api' });
  if (!reports || reports.length !== 2) throw new Error('未能写入双账号用量缓存: ' + JSON.stringify(reports));
  console.log(JSON.stringify(auth.credentials.list('openai-codex').map(r => r.id)));
} finally {
  auth.close();
}
`;
  const raw = execFileSync(bunExecutable(), ['--no-env-file', '-e', script], {
    cwd: workspace,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
  });
  return JSON.parse(raw.trim().split(/\r?\n/).pop());
}

async function exercise({ page, app, shot }, ids) {
  const [firstId, secondId] = ids;
  const auth = page.locator('[data-provider-settings]');
  const authReady = page.locator('[data-provider-settings][aria-busy=false]');
  const strip = page.locator('.quota-strip');
  const quotaPanel = page.locator('#quota-view');

  // 1. 等待底栏用量就绪（来自本地缓存，不访问外网）
  await strip.locator('[data-quota="openai-codex"]').waitFor({ timeout: 25000 });

  // 2. 打开设置 → 供应商 → OpenAI → ChatGPT Plus/Pro（OpenAI Codex）进入账号页
  await page.locator('#modelTrigger').click();
  await page.locator('#manageProviders').click();
  await authReady.waitFor();
  const openAi = auth.locator('[data-provider-brand="OpenAI"]');
  await openAi.scrollIntoViewIfNeeded();
  await openAi.click();
  const codexMethod = auth.locator('[data-provider-login="openai-codex"]');
  if (await codexMethod.isVisible().catch(() => false)) {
    await codexMethod.click();
  }
  await auth.locator(`[data-provider-account="${firstId}"]`).waitFor();
  await auth.locator(`[data-provider-account="${secondId}"]`).waitFor();

  // 校验脱敏与套餐徽标，且绝不泄露原始邮箱或 accountId
  const accountsText = await auth.innerText();
  assert.match(accountsText, /a•••@e•••/);
  assert.match(accountsText, /w•••@c•••/);
  assert.match(accountsText, /Plus/);
  assert.match(accountsText, /Pro/);
  assert.doesNotMatch(accountsText, /alice@example\.invalid|work@company\.invalid|acc-codex-/);
  assert.equal(await auth.locator('[data-provider-preferred]').count(), 0);

  const themeName = () => page.evaluate(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

  // 3. 在设置页将账号 #2 设为默认优先
  await auth.locator(`[data-provider-prefer="${secondId}"]`).click();
  await auth.locator(`[data-provider-account="${secondId}"] [data-provider-preferred]`).waitFor();
  assert.match(await auth.innerText(), /已将 .* 设为默认优先账号/);
  await shot(`settings-${await themeName()}`);

  // 核对已真实落盘到 <agentDir>/config.yml
  const configText = await readFile(join(agent, 'config.yml'), 'utf8');
  assert.match(configText, /accountPolicies/);
  assert.match(configText, /acc-codex-2/);

  // 4. 切深色主题并截取设置页深色实景
  await page.locator('.settings-close').click();
  await page.locator('#themeToggleBtn').click();
  await page.locator('#modelTrigger').click();
  await page.locator('#manageProviders').click();
  await authReady.waitFor();
  await auth.locator('[data-provider-brand="OpenAI"]').scrollIntoViewIfNeeded();
  await auth.locator('[data-provider-brand="OpenAI"]').click();
  if (await codexMethod.isVisible().catch(() => false)) await codexMethod.click();
  await auth.locator(`[data-provider-account="${secondId}"] [data-provider-preferred]`).waitFor();
  await shot(`settings-${await themeName()}`);
  await page.locator('.settings-close').click();

  // 5. 打开底栏使用量浮层，验证账号 #2 带有「当前优先」且账号标题脱敏一致
  await strip.locator('.quota-button').click();
  await quotaPanel.getByText('详细', { exact: true }).click();
  await quotaPanel.locator('[data-quota-preferred]').waitFor();
  const usageText = await quotaPanel.innerText();
  assert.match(usageText, /a•••@e••• .* · Plus/);
  assert.match(usageText, /w•••@c••• .* · Pro/);
  assert.match(usageText, /当前优先/);
  assert.doesNotMatch(usageText, /alice@example\.invalid|work@company\.invalid|acc-codex-/);
  await shot(`usage-${await themeName()}`);

  // 6. 在底栏使用量浮层直接一键切换到账号 #1，并切另一主题截图
  await quotaPanel.locator(`[data-quota-prefer="${firstId}"]`).click();
  await quotaPanel.locator(`.quota-account[data-preferred="true"]`).filter({ hasText: 'a•••@e•••' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#themeToggleBtn').click();
  await strip.locator('.quota-button').click();
  await quotaPanel.getByText('详细', { exact: true }).click();
  await quotaPanel.locator(`.quota-account[data-preferred="true"]`).filter({ hasText: 'a•••@e•••' }).waitFor();
  await shot(`usage-${await themeName()}`);

  // 7. 恢复自动并核对设置页同步联动
  await quotaPanel.locator('[data-quota-prefer="auto"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-quota-preferred]').length === 0);
  await page.keyboard.press('Escape');

  await page.locator('#modelTrigger').click();
  await page.locator('#manageProviders').click();
  await authReady.waitFor();
  await auth.locator('[data-provider-brand="OpenAI"]').scrollIntoViewIfNeeded();
  await auth.locator('[data-provider-brand="OpenAI"]').click();
  if (await codexMethod.isVisible().catch(() => false)) await codexMethod.click();
  await auth.locator(`[data-provider-account="${firstId}"]`).waitFor();
  assert.equal(await auth.locator('[data-provider-preferred]').count(), 0);

  // 8. 窄窗无横向溢出检查
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw new Error('验收窗口必须保持隐藏');
    win.setContentSize(460, 760);
  });
  await page.waitForFunction(() => innerWidth === 460);
  await shot('settings-narrow');
}

await mkdir(agent, { recursive: true });
await mkdir(workspace, { recursive: true });
await mkdir(output, { recursive: true });
await writeFile(join(agent, 'config.yml'), 'usage:\n  refreshInterval: 5m\n');
const ids = seedCodexAccounts();

const win = await openWindow(root, workspace, output);
try {
  await exercise(win, ids);
  console.log('[e2e:provider-priority] PASS', { ids, output });
} finally {
  await win.close();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
