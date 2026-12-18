/** M3-S2 离屏 Electron 全链路验收：/plan 极简输入器、@plan 临时模型、精修审阅抽屉、源码同步、另存、批注打回与清空上下文执行。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { panoramaFixture, panoramaOutput } from './panorama-harness.mjs';
import { migrateKingdom } from './panorama-scenes.mjs';
import { offlineProvider } from './provider.mjs';

const output = resolve(import.meta.dirname, '../../../out/m3-s2');

const PLAN_V1 = [
  '# 重构冷读索引与会话缓存',
  '',
  '## 1. 目标与边界',
  '将 `packages/host-core/src/cold-read.ts` 的全量扫描重构为增量元数据缓存，保持冷态 0 Worker 进程与只读不变量，不修改现有 JSONL 日志格式。',
  '',
  '## 2. 核心改动清单',
  '- `packages/host-core/src/cold-index.ts`：新增按 `(mtimeMs, size)` 判定的轻量索引缓存，命中时直接复用标题与最后活跃时间。',
  '- `packages/host-core/src/cold-read.ts`：冷搜正文前先过元数据缓存，仅对变更文件重读尾部活动叶。',
  '- `apps/desktop/src/renderer/chat-cache.ts`：同步调整冷会话淘汰窗口，确保切换后秒开。',
  '',
  '## 3. 验证与回滚方案',
  '1. 新增并发写入、损坏 JSONL 与跨目录同名会话 3 组单元测试。',
  '2. 执行 `bun run arch:guard`、`bun run typecheck` 与离屏 `history.mjs` 验收。',
  '3. 若缓存校验异常，自动回退至原全量冷读路径，不影响历史可读性。',
].join('\n');

const PLAN_V2 = [
  '# 重构冷读索引与会话缓存（含压测门禁）',
  '',
  '## 1. 目标与边界',
  '保留冷态 0 Worker 约束，不修改 JSONL 格式，引入可回退的增量索引层。',
  '',
  '## 2. 核心改动清单',
  '- `packages/host-core/src/cold-index.ts`：增量元数据索引与损坏自愈。',
  '- `packages/host-core/src/cold-read.ts`：命中缓存跳过全量扫描。',
  '',
  '## 3. 压测指标与回滚门禁',
  '- 1,000 份历史会话冷列表耗时 `< 40ms`，内存增量 `< 8 MiB`。',
  '- 保留回退开关，索引异常时零报错降级到全量读取。',
].join('\n');

async function switchTheme(page, theme) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current === theme) return;
  await page.locator('#themeToggleBtn').click();
  await page.waitForFunction(expected => document.documentElement.dataset.theme === expected, theme);
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'omp-m3-s2-e2e-'));
  const workspace = join(root, 'workspace');
  const agent = join(root, 'agent');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(agent, { recursive: true }),
    mkdir(join(root, 'natives'), { recursive: true }),
    mkdir(output, { recursive: true }),
  ]);
  execFileSync('git', ['init', '--initial-branch=dev', '--template=', '--quiet'], { cwd: workspace, windowsHide: true });
  await writeFile(join(workspace, 'notes.txt'), '现有冷读实现说明\n', 'utf8');
  execFileSync('git', ['config', 'user.email', 'test@omp-bot.local'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'omp-bot'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['add', 'notes.txt'], { cwd: workspace, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init', '--quiet'], { cwd: workspace, windowsHide: true });

  const stub = await offlineProvider(agent);
  // 配置 @plan 专用临时模型与多档位角色模型，覆盖临时切模与执行模型下拉真实链路。
  await writeFile(
    join(agent, 'config.yml'),
    [
      'retry:',
      '  enabled: false',
      'title:',
      '  icons: boring',
      'modelRoles:',
      '  default: localtest/offline-chat',
      '  plan: localtest/gpt-5.4',
      '  smol: localtest/offline-fast',
      '  slow: localtest/gpt-5.4',
      '',
    ].join('\n'),
    'utf8',
  );

  const win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { app, page, shot } = win;

  try {
    await switchTheme(page, 'dark');
    await page.getByText('离线模型', { exact: false }).first().waitFor({ timeout: 20000 });

    // 1. 计划模式关闭态：底栏清爽，不得有多余常驻计划按钮或顶部叠层横幅
    assert.equal(await page.locator('#planTrigger').count(), 0, '未开启计划模式时不应出现 #planTrigger');
    assert.equal(await page.locator('.cp-plan-bar').count(), 0, '不得叠加额外顶部计划横幅');

    // 输入 /p 展示极简斜杠指令列表（无顶栏、无底栏、无 / 前缀，仅展示图标 + 指令名称 + 简述）
    const welcomeInput = page.locator('#welcomeInput');
    await welcomeInput.click();
    await welcomeInput.fill('/p');
    const slashPopup = page.locator('.input-actions[data-input-actions="slash"]');
    await slashPopup.waitFor({ timeout: 5000 });
    assert.equal(await slashPopup.locator('header, footer').count(), 0, '指令列表不得包含冗余顶栏或底栏');
    const planOption = slashPopup.locator('[data-slash-name="plan"]');
    await planOption.waitFor();
    assert.equal(await planOption.getAttribute('aria-selected'), 'true', '/p 应默认高亮 plan 命令');
    const planText = (await planOption.textContent()) ?? '';
    assert.ok(planText.includes('plan'), '指令行应展示不含斜杠的指令名称 plan');
    assert.ok(!planText.includes('/'), `指令行不得展示斜杠字符，实际：${planText}`);
    assert.ok(planText.includes('开启计划模式'), '指令行应展示简洁中文简述');
    await shot('01-slash-menu-dark');

    // 同步抓取浅色模式完整指令列表截图，对照参考图核验双主题视觉一致性
    await switchTheme(page, 'light');
    await welcomeInput.click();
    await slashPopup.waitFor({ timeout: 5000 });
    await welcomeInput.press('ArrowDown');
    await page.waitForTimeout(100);
    await shot('01b-slash-menu-light');
    await switchTheme(page, 'dark');
    await welcomeInput.click();
    await slashPopup.waitFor({ timeout: 5000 });
    await welcomeInput.press('ArrowUp');
    await page.waitForTimeout(100);

    // 2. Enter 激活计划模式：验证单层输入器、占位符切换、| 💡 计划 与 @plan 临时模型徽标
    await welcomeInput.press('Enter');
    const chatInput = page.locator('#chatInput');
    await chatInput.waitFor({ timeout: 20000 });
    const planTrigger = page.locator('#planTrigger[data-plan-status="planning"]');
    await planTrigger.waitFor({ timeout: 20000 });
    assert.equal(await chatInput.getAttribute('placeholder'), '描述你的任务以生成计划…');
    assert.equal(await page.locator('.cp-plan-bar').count(), 0, '激活态同样不得叠加顶条');
    await page.locator('#modelTrigger .cp-model-plan-tag').waitFor({ timeout: 10000 });
    await shot('02-plan-active-dark');

    // 2b. 真实选择风车邮路并点亮风车，返回后验证 @plan 模型浮层不受探索影响。
    await migrateKingdom(win);
    await page.locator('#modelTrigger').click();
    const currentModelBtn = page.locator('#currentModel');
    await currentModelBtn.waitFor({ timeout: 5000 });
    assert.ok((await currentModelBtn.textContent())?.includes('兼容中转模型'), '计划模式点开模型面板应展示当前 @plan 模型');
    await page.locator('[data-mode="manual"]').click();
    await page.locator('[data-level="low"]').click();
    assert.ok((await page.locator('#modelTrigger').textContent())?.includes('低'), '计划模式调节思考等级应实时回显到触发器');
    await shot('02b-plan-kingdom-model-popover-light');

    // 在计划模式内手动切换至其他模型及切回进入前原模型，最后切回 @plan 模型继续规划
    await currentModelBtn.click();
    await page.locator('#modelList [data-model="gpt-5.4"][aria-pressed="true"]').waitFor({ timeout: 5000 });
    await page.locator('#modelList [data-model="offline-fast"]').click();
    await page.waitForFunction(() => document.querySelector('#modelTrigger')?.textContent?.includes('快速模型'));
    assert.equal(await page.locator('#modelTrigger .cp-model-plan-tag').count(), 0, '手动切离 @plan 模型后应移除计划角色标签');
    assert.ok((await currentModelBtn.textContent())?.includes('快速模型'), '切模后模型面板应立即更新为新模型');

    // 切回进入前的原模型（offline-chat）并验证确实可切，随后再切回 @plan 模型（gpt-5.4）
    await currentModelBtn.click();
    await page.locator('#modelList [data-model="offline-chat"]').click();
    await page.waitForFunction(() => document.querySelector('#modelTrigger')?.textContent?.includes('离线模型'));
    await currentModelBtn.click();
    await page.locator('#modelList [data-model="gpt-5.4"]').click();
    await page.locator('#modelTrigger .cp-model-plan-tag').waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await switchTheme(page, 'dark');

    // 点击 #planTrigger 验证轻量浮层文案后关闭
    await planTrigger.click();
    await page.locator('.cp-plan-pop-head').waitFor({ timeout: 5000 });
    assert.ok((await page.locator('.cp-plan-pop-head').textContent())?.includes('计划模式 · 只读规划'));
    await page.keyboard.press('Escape');

    // 3. 发送规划任务：模型写入 local://PLAN.md 并调用 propose，自动展开右侧精修抽屉且不触发多余续写报错
    stub.queue.push(
      { tool: 'write', args: { path: 'local://PLAN.md', content: PLAN_V1 }, intent: '起草冷读索引重构计划' },
      {
        parts: ['已完成只读调研并起草冷读索引重构方案，现提交右侧计划审阅面板供确认。'],
        tool: 'propose',
        args: { title: '重构冷读索引与会话缓存' },
        intent: '提交计划审阅',
      },
    );

    await send(page, '请规划冷读索引与会话缓存重构方案', 'button');
    const planDrawer = page.locator('#planDrawer');
    await planDrawer.waitFor({ timeout: 30000 });
    await page.locator('#sendChatBtn:not([data-action="stop"])').waitFor({ timeout: 15000 });
    assert.equal(await page.locator('.stream-error').count(), 0, '提交计划审阅后不得出现任何红字报错或多余续写');
    assert.equal(await planDrawer.getAttribute('data-plan-drawer'), 'reviewing');
    await planDrawer.getByRole('heading', { name: '重构冷读索引与会话缓存', exact: true }).waitFor();
    await page.locator('[data-plan-propose-card]').first().waitFor({ timeout: 5000 });
    await page.locator('#planTrigger .cp-plan-dot').waitFor({ timeout: 5000 });
    await shot('03-plan-review-dark-wide');

    // 切浅色主题截宽窗实景图
    await switchTheme(page, 'light');
    await page.waitForTimeout(150);
    await shot('04-plan-review-light-wide');
    await switchTheme(page, 'dark');
    await page.waitForTimeout(150);

    // 4. 验证按需目录浮层、执行模型内联下拉与策略菜单浮层
    const tocTrigger = page.locator('#planTocTrigger');
    await tocTrigger.waitFor({ timeout: 5000 });
    assert.ok((await tocTrigger.textContent())?.includes('目录 · 4 节'));
    await tocTrigger.click();
    await page.locator('.pl-toc-menu .pl-toc-item').first().waitFor({ timeout: 5000 });
    await page.locator('.pl-toc-menu .pl-toc-item').nth(2).click();

    await page.locator('#planTierTrigger').waitFor({ timeout: 5000 });
    await page.locator('#planStrategyTrigger').click();
    await page.locator('.pl-strategy-menu [data-plan-choice="compact"]').waitFor({ timeout: 5000 });
    await page.locator('.pl-strategy-menu [data-plan-choice="execute"]').waitFor();
    await page.locator('.pl-strategy-menu [data-plan-choice="keep"]').waitFor();
    await shot('05-plan-popovers-dark');
    await page.keyboard.press('Escape');

    // 5. 切换源码模式编辑并等待防抖回写 local://、显式路径另存（不关抽屉）、展开批注打回
    await page.locator('#planTabSource').click();
    const editor = page.locator('#planSourceEditor');
    await editor.waitFor({ timeout: 5000 });
    const editedPlan = `${PLAN_V1}\n\n## 4. 灰度与开关\n- 默认开启自动兜底回退\n`;
    await editor.fill(editedPlan);
    await page.locator('.pl-sync.is-ok').waitFor({ timeout: 10000 });

    // 验证另存到工作区显式路径（离屏跳过原生系统框），且保存后保持审阅打开
    const saveTarget = join(workspace, 'exported-plan.md');
    const activeTabId = await page.evaluate(async () => (await window.ompDesktop.host.listTabs())[0]?.tabId);
    assert.ok(activeTabId, '应存在活跃的宿主 Tab');
    const saveResult = await page.evaluate(
      ({ tabId, targetPath }) => window.ompDesktop.host.planSave(tabId, { targetPath, pickPath: false }),
      { tabId: activeTabId, targetPath: saveTarget },
    );
    assert.ok(saveResult?.savedPath, '另存应返回实际落盘路径');
    const savedDiskText = await readFile(saveTarget, 'utf8');
    assert.ok(savedDiskText.includes('默认开启自动兜底回退'), '另存文件内容应包含源码区最新编辑稿');
    assert.ok(await planDrawer.isVisible(), '另存后计划审阅抽屉必须保持打开');

    // 打开批注打回输入区并截图
    await page.locator('#planRefineBtn').click();
    const refineInput = page.locator('#planRefineInput');
    await refineInput.waitFor({ timeout: 5000 });
    await refineInput.fill('请补充压测指标与回滚门禁');
    await shot('06-plan-edit-refine-dark');

    // 提交批注打回：留在计划模式，助手提交修订版后自动重开抽屉
    stub.queue.push(
      { tool: 'write', args: { path: 'local://PLAN.md', content: PLAN_V2 }, intent: '更新修订后计划' },
      {
        parts: ['已按批注补充压测指标与回滚门禁，提交新版计划审阅。'],
        tool: 'propose',
        args: { title: '重构冷读索引与会话缓存（含压测门禁）' },
        intent: '提交修订计划审阅',
      },
    );
    await page.locator('#planSubmitRefine').click();
    await planDrawer.waitFor({ state: 'hidden', timeout: 10000 });
    await planDrawer.waitFor({ timeout: 30000 });
    await page.locator('#sendChatBtn:not([data-action="stop"])').waitFor({ timeout: 15000 });
    assert.equal(await page.locator('.stream-error').count(), 0, '修订提交后不得出现报错');
    await planDrawer.getByRole('heading', { name: '重构冷读索引与会话缓存（含压测门禁）', exact: true }).waitFor();

    // 6. 窄窗覆盖层实景验证（< 830px）
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(680, 820));
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.sa-workspace').getAttribute('data-workspace-layout'), 'narrow');
    assert.equal(await page.locator('.sa-workspace').getAttribute('data-workspace-covered'), 'true');
    await shot('07-plan-narrow-overlay');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820));
    await page.waitForTimeout(200);

    // 7. 选用「清空上下文并执行」(execute)：重置上下文、退出计划模式、解除写保护并成功写入工作区文件
    stub.queue.push(
      { tool: 'write', args: { path: 'refactor-done.txt', content: 'plan-executed-ok' }, intent: '落盘重构结果' },
      { parts: ['已按批准计划完成重构并写入工作区验证文件。'] },
    );
    await page.locator('#planStrategyTrigger').click();
    await page.locator('.pl-strategy-menu [data-plan-choice="execute"]').click();
    await page.locator('#planExecuteBtn').click();

    await planDrawer.waitFor({ state: 'hidden', timeout: 15000 });
    await settled(page, '已按批准计划完成重构并写入工作区验证文件', 30000);

    assert.equal(await page.locator('#planTrigger').count(), 0, '批准执行后应退出计划模式并移除内联状态');
    assert.equal(await chatInput.getAttribute('placeholder'), '描述你的任务…');
    assert.equal(await readFile(join(workspace, 'refactor-done.txt'), 'utf8'), 'plan-executed-ok');

    // 验证规划期使用 @plan 模型 (gpt-5.4)，批准执行后自动切回默认模型 (offline-chat)
    const modelsUsed = stub.calls.map(c => c.model);
    assert.ok(modelsUsed.includes('gpt-5.4'), `规划期应切换至 @plan 临时模型，实际调用序列：${modelsUsed.join(', ')}`);
    assert.equal(modelsUsed.at(-1), 'offline-chat', `批准执行期应还原为默认执行模型，实际调用序列：${modelsUsed.join(', ')}`);

    await win.close();
    console.log('M3-S2 离屏 Electron 全链路验收通过（含 7 张实景截图，输出于 out/m3-s2/）');
  } finally {
    await win.close().catch(() => {});
    stub.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

if (process.argv.includes('--panorama-only')) {
  await panoramaFixture(panoramaOutput('m3-s2/panorama-only'), migrateKingdom);
} else {
  await run();
}
