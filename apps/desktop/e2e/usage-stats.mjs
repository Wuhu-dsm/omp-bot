/** 离屏桌面端「用量统计、53 周热力图、底栏今日 Token 与年度回顾」实景端到端验收。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWindow } from './desktop.mjs';

function makeSessionJsonl(sessionId, cwd, title, dayOffset, model, provider, input, output, cacheRead, costTotal) {
  const ts = Date.now() - dayOffset * 86_400_000 - 120_000;
  const rows = [
    { type: 'session', version: 3, id: sessionId, timestamp: new Date(ts - 4000).toISOString(), cwd, title },
    {
      type: 'message',
      id: `${sessionId}-u1`,
      parentId: null,
      timestamp: new Date(ts - 3000).toISOString(),
      message: { role: 'user', content: `帮我分析 ${title} 的性能与词元消耗`, timestamp: ts - 3000 },
    },
    {
      type: 'message',
      id: `${sessionId}-a1`,
      parentId: `${sessionId}-u1`,
      timestamp: new Date(ts).toISOString(),
      message: {
        role: 'assistant',
        api: 'openai-codex-responses',
        provider,
        model,
        content: [{ type: 'text', text: '分析完成，缓存命中率良好。' }],
        stopReason: 'stop',
        timestamp: ts,
        duration: 2400,
        ttft: 420,
        usage: {
          input,
          output,
          cacheRead,
          cacheWrite: Math.round(input * 0.05),
          totalTokens: input + output + cacheRead + Math.round(input * 0.05),
          cost: {
            input: costTotal * 0.45,
            output: costTotal * 0.35,
            cacheRead: costTotal * 0.2,
            cacheWrite: 0,
            total: costTotal,
          },
        },
      },
    },
  ];
  return `${rows.map(r => JSON.stringify(r)).join('\n')}\n`;
}

async function seedIsolatedSessions(agentDir) {
  const projA = join(agentDir, 'sessions', '--D-AI-STUDY-omp-bot--');
  const projB = join(agentDir, 'sessions', '--D-Workspace-gateway-service--');
  await mkdir(projA, { recursive: true });
  await mkdir(projB, { recursive: true });

  const specs = [
    [projA, 's-today-1.jsonl', 's-today-1', 'D:/AI-STUDY/omp-bot', '用量统计桌面端实现', 0, 'gpt-6.2-sol', 'openai-codex', 120_000, 18_000, 2_760_000, 1.32],
    [projA, 's-d1.jsonl', 's-d1', 'D:/AI-STUDY/omp-bot', '热力图双主题验收', 1, 'gpt-6.3-astra', 'openai-codex', 240_000, 32_000, 5_400_000, 4.85],
    [projA, 's-d3.jsonl', 's-d3', 'D:/AI-STUDY/omp-bot', 'Worker 协议压测', 3, 'gemini-4-neon', 'google', 180_000, 24_000, 3_600_000, 2.1],
    [projB, 's-d5.jsonl', 's-d5', 'D:/Workspace/gateway-service', '限流策略优化', 5, 'gpt-6.2-sol', 'openai-codex', 95_000, 14_000, 1_900_000, 0.94],
    [projA, 's-d9.jsonl', 's-d9', 'D:/AI-STUDY/omp-bot', '设置页检索重构', 9, 'gpt-6.3-astra', 'openai-codex', 310_000, 41_000, 6_800_000, 6.2],
    [projB, 's-d14.jsonl', 's-d14', 'D:/Workspace/gateway-service', '缓存命中调优', 14, 'deepseek-v4.1-flash', 'deepseek', 150_000, 22_000, 2_900_000, 0.42],
  ];

  for (const [dir, file, ...rest] of specs) {
    await writeFile(join(dir, file), makeSessionJsonl(...rest), 'utf8');
  }
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-usage-e2e-'));
  const workspace = join(root, 'workspace');
  const output = join(root, 'shots');
  const exportDir = process.env.OMP_USAGE_E2E_SHOTS_DIR;
  await mkdir(workspace, { recursive: true });
  await mkdir(output, { recursive: true });
  await seedIsolatedSessions(join(root, 'agent'));

  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1392, height: 900 } });
  const { page, shot } = win;
  try {
    // 1. 验证底栏左侧「今日 Token」轻入口加载出真实统计数字
    const todayBtn = page.locator('#todayTokenBtn');
    await todayBtn.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(
      () => {
        const text = document.querySelector('#todayTokenBtn b')?.textContent?.trim();
        return Boolean(text && text !== '—' && text !== '0');
      },
      null,
      { timeout: 20000 },
    );
    const todayText = await todayBtn.locator('b').innerText();
    assert.ok(todayText.includes('M') || todayText.includes('K'), `今日 Token 数值异常：${todayText}`);
    await shot('e2e-01-statusbar-dark');

    // 2. 点击底栏「今日 Token」直达「设置 → 用量统计」
    await todayBtn.click();
    const panel = page.locator('[data-usage-stats-panel]');
    await panel.waitFor({ state: 'visible', timeout: 15000 });
    await panel.locator('.us-kpi-grid').waitFor({ state: 'visible', timeout: 15000 });
    await panel.locator('.us-heat-grid').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await panel.locator('.us-kpi').count(), 4);
    await shot('e2e-02-usage-overview-dark');

    // 3. 滚动查看动态趋势图与分布明细（按模型 / 按项目 / 账号配额）
    await panel.locator('.us-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await panel.locator('.us-table').waitFor({ state: 'visible', timeout: 5000 });
    assert.ok((await panel.locator('.us-table tbody tr').count()) >= 3, '模型分布表应至少有 3 行');
    await shot('e2e-03-usage-bottom-dark');

    await panel.getByRole('tab', { name: '按项目' }).click();
    assert.ok((await panel.locator('.us-table tbody tr').count()) >= 2, '项目分布表应至少有 2 行');

    await panel.getByRole('tab', { name: '账号配额' }).click();
    await panel.locator('.us-quota-empty, .us-quota-grid').first().waitFor({ state: 'visible', timeout: 5000 });

    // 4. 切换到「年度回顾」子视图并验收
    await panel.getByRole('button', { name: '年度回顾' }).click();
    await panel.locator('.us-wrap-hero').waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await panel.locator('.us-month-col').count(), 12);
    await shot('e2e-04-wrapped-dark');

    // 5. 返回总览并切换浅色主题验证双主题同步
    await panel.getByRole('button', { name: '用量总览', exact: true }).click();
    await panel.locator('.us-kpi-grid').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('[data-page="general"]').click();
    await page.locator('input[name="theme"][value="light"]').check();
    await page.locator('[data-page="usageStats"]').click();
    await panel.locator('.us-kpi-grid').waitFor({ state: 'visible', timeout: 10000 });
    await shot('e2e-05-usage-overview-light');

    // 6. 关闭设置，验证底栏右键菜单可隐藏/恢复「今日 Token」
    await page.locator('.settings-close').click();
    await page.locator('#statusBar').click({ button: 'right', position: { x: 260, y: 12 } });
    const toggleItem = page.locator('#quota-choices').getByRole('checkbox', { name: '今日 Token 用量' });
    await toggleItem.waitFor({ state: 'visible', timeout: 5000 });
    await toggleItem.click();
    await todayBtn.waitFor({ state: 'hidden', timeout: 5000 });
    await toggleItem.click();
    await todayBtn.waitFor({ state: 'visible', timeout: 5000 });

    if (exportDir) {
      await mkdir(exportDir, { recursive: true });
      for (const name of [
        'e2e-01-statusbar-dark.png',
        'e2e-02-usage-overview-dark.png',
        'e2e-03-usage-bottom-dark.png',
        'e2e-04-wrapped-dark.png',
        'e2e-05-usage-overview-light.png',
      ]) {
        await copyFile(join(output, name), join(exportDir, name));
      }
    }

    await win.close();
    console.log(`用量统计离屏桌面验收全部通过（今日 ${todayText}，5 张实景截图已验证）`);
  } catch (error) {
    await win.failure(error);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

await run();
