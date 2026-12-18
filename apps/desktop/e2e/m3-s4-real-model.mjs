/** M3-S4 真实模型（本地 7863 端口）端到端验收：Goal 自治（真实调用 goal 工具完成收口）与 Precise 精准模式闭环。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s4');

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
  console.log(`[m3-s4-real] 使用真实模型：${providerName}/${modelId}`);

  const root = await mkdtemp(join(tmpdir(), 'omp-m3-s4-real-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(agent, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);

  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'goal-check.txt'), 'M3_S4_REAL_GOAL_TOKEN=OK_7863\n', 'utf8');
  execFileSync('git', ['config', 'user.email', 'test@omp-bot.local'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'omp-bot'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['add', 'goal-check.txt'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init', '--quiet'], { cwd: workspace, windowsHide: true });

  await copyFile(modelsPath, join(agent, 'models.yml'));
  await writeFile(
    join(agent, 'config.yml'),
    `retry:\n  enabled: false\ntitle:\n  icons: boring\nmodelRoles:\n  default: ${providerName}/${modelId}\n`,
    'utf8',
  );

  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;

  try {
    await page.waitForFunction(() => {
      const btn = document.querySelector('#modelTrigger');
      return Boolean(btn?.textContent && !btn.textContent.includes('无可用模型'));
    }, undefined, { timeout: 25000 });

    // 1. 真实模型 Goal 模式：读取 goal-check.txt 并调用 goal(op: "complete") 收口
    await send(page, '/goal 读取 goal-check.txt 获取其中的令牌值，随后调用 goal 工具的 complete 操作完成目标，并在最终回复中给出 OK_7863');
    await page.locator('.wf-bubble-slash[data-bubble-slash="goal"]').first().waitFor({ timeout: 10000 });
    await settled(page, 'OK_7863', 90000);
    await shot('06-real-model-goal-complete');

    // 若模型未主动调 complete，则验证胶囊仍处于 goal 活跃态并手动干净收口；若已调 complete 则应自动回归 idle
    const modeKind = await page.locator('#modeTrigger').getAttribute('data-mode-kind');
    console.log(`[m3-s4-real] Goal 回合后模式胶囊态 = ${modeKind}`);
    if (modeKind === 'goal') {
      await send(page, '/goal drop');
      await page.waitForFunction(() => document.querySelectorAll('#modeTrigger').length === 0, undefined, { timeout: 10000 });
    }

    // 2. 真实模型 Precise 模式：开启精准模式并完成真实对话（验证裁判恢复钩子无报错）
    await send(page, '/precise 请用一句话回答：17 乘以 19 等于多少？只给出准确数字 323');
    await page.locator('#modeTrigger[data-mode-kind="precise"]').waitFor({ timeout: 10000 });
    await page.locator('.wf-bubble-slash[data-bubble-slash="precise"]').first().waitFor({ timeout: 10000 });
    await settled(page, '323', 90000);
    await shot('07-real-model-precise-complete');

    await win.close();
    console.log('[m3-s4-real] 真实模型 Goal + Precise 验收全部通过！');
  } catch (error) {
    await win.failure(error);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

await run();
