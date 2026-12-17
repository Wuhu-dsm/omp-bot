/** M3-S3 真实模型（本地 7863 端口）端到端验收：真实模型调起 bash(pty:true) -> 自动展开终端 -> 键盘交互 -> 模型读取输出并作答。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s3');

async function run() {
  const sourceAgentDir = process.env.OMP_BOT_AGENT_DIR ?? join(homedir(), '.omp', 'agent');
  const modelsPath = join(sourceAgentDir, 'models.yml');
  const parsed = Bun.YAML.parse(await Bun.file(modelsPath).text());
  const providerName = process.env.OMP_M0_PROVIDER || 'workbuddy';
  const providerCfg = parsed?.providers?.[providerName];
  assert.ok(providerCfg && typeof providerCfg.baseUrl === 'string' && providerCfg.baseUrl.includes('7863'),
    `本机 ${modelsPath} 未配置 7863 端口真实供应商 ${providerName}`);

  const base = providerCfg.baseUrl.replace(/\/$/, '');
  const probe = await fetch(`${base}/models`, {
    headers: { authorization: `Bearer ${providerCfg.apiKey}` },
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(probe.status, 200, '本地 7863 端口真实模型服务不可用');
  const catalog = (await probe.json()).data ?? [];
  const preferred = [process.env.OMP_M0_MODEL_ID, 'cn:deepseek-v4.1-flash', 'cn:glm-5.4', 'cn:kimi-k3-1'].filter(Boolean);
  const modelId = preferred.find(id => catalog.some(m => m.id === id)) ?? catalog[0]?.id;
  assert.ok(modelId, '本地 7863 端口未返回可用模型');
  console.log(`[m3-s3-real] 使用真实模型：${providerName}/${modelId}`);

  const root = await mkdtemp(join(tmpdir(), 'omp-m3-s3-real-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(agent, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);

  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'hello.txt'), 'real model pty test\n', 'utf8');
  execFileSync('git', ['config', 'user.email', 'test@omp-bot.local'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'omp-bot'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['add', 'hello.txt'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init', '--quiet'], { cwd: workspace, windowsHide: true });

  // 复制真实 models.yml 至隔离临时目录（不写入仓库与日志）
  await copyFile(modelsPath, join(agent, 'models.yml'));
  await writeFile(
    join(agent, 'config.yml'),
    `retry:\n  enabled: false\ntitle:\n  icons: boring\nlaunch:\n  enabled: true\nmodelRoles:\n  default: ${providerName}/${modelId}\n`,
    'utf8',
  );

  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;

  try {
    await page.waitForFunction(() => {
      const btn = document.querySelector('#modelTrigger');
      return Boolean(btn?.textContent && !btn.textContent.includes('无可用模型'));
    }, undefined, { timeout: 25000 });

    const prompt = [
      '请立刻调用 bash 工具并务必传入 pty: true，精确执行下面这条单行命令（不要修改命令内容）：',
      "printf 'ENTER_CODE_NOW\\n'; IFS= read -r code; printf 'REAL_PTY_VALUE:%s\\n' \"$code\"",
      '等用户在终端输入并结束后，只回复终端输出的 REAL_PTY_VALUE 后面的完整字符串。',
    ].join('\n');

    await send(page, prompt);

    // 等待真实模型发起 bash(pty: true) 并自动弹出右侧终端抽屉
    await page.locator('[data-terminal-view="pty"]').waitFor({ timeout: 60000 });
    await page.waitForFunction(() => {
      const host = document.querySelector('[data-xterm-host]');
      return host?.textContent?.includes('ENTER_CODE_NOW') ?? false;
    }, undefined, { timeout: 30000 });

    // 真实敲入验证码并回车
    const secretCode = 'TOKEN_7863_OK';
    await page.locator('[data-xterm-host]').click();
    await page.keyboard.type(secretCode, { delay: 15 });
    await page.keyboard.press('Enter');

    await settled(page, secretCode, 60000);
    await shot('07-real-model-pty-complete');
    console.log(`[m3-s3-real] 真实模型交互 PTY 全闭环通过！模型准确回传：${secretCode}`);
  } finally {
    await win.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

await run();
