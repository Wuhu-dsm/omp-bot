/** 真模型生成只经设置按钮；草稿与主轮相互隔离，文件操作不触发生成。 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, definition, mainInput, networkSnapshot } from './s2-drive.mjs';
import { check, until } from './s2-profile.mjs';
import { pickAgent, settings } from './s2-settings.mjs';

const files = async directory => readdir(directory).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
});
const description = panel => panel.getByRole('textbox', { name: '职责描述' });
const identifier = panel => panel.getByRole('textbox', { name: '代理标识' });
const use = panel => panel.getByRole('textbox', { name: '适用场景' });
const prompt = panel => panel.getByRole('textbox', { name: '系统提示词' });

async function prepare(ctx) {
  await definition(join(ctx.agent, 'agents', 'irrelevant-agent.md'), { name: 'irrelevant-agent', prompt: ctx.marks.unrelated });
}

async function newDraft(ctx, text) {
  const panel = await settings(ctx, '子代理');
  await button(panel, '新建子代理').click();
  const editor = panel.locator('.agent-settings-editor[open]');
  await description(editor).fill(text);
  return { panel, editor };
}

function verifyRequests(ctx, mark, size) {
  const rows = ctx.requests.filter(row => row.user.includes(mark));
  check(rows.length === size && ctx.requests.length === size && rows.every(row => row.model === ctx.model &&
    row.tools.length === 0 && row.priorTools === 0 && !row.all.includes('main') && !row.all.includes('unrelated')),
  '生成非单次原生默认模型请求，或发送了工具、主草稿/其他代理定义');
  return rows;
}

async function offline(ctx) {
  const silent = networkSnapshot(ctx);
  const before = await files(join(ctx.agent, 'agents'));
  const { panel, editor } = await newDraft(ctx, ctx.marks.draft);
  await button(editor, '取消').click();
  await button(panel, '新建子代理').click();
  await button(editor, '手动填写').click();
  await identifier(editor).fill('offline-agent');
  await use(editor).fill('仅核对隔离目录的文件名');
  await prompt(editor).fill('不调用工具，仅说明已知信息。');
  await button(editor, '创建子代理').click();
  await pickAgent(panel, 'offline-agent', 'project');
  check((await readFile(join(ctx.workspace, '.omp', 'agents', 'offline-agent.md'), 'utf8')).includes('不调用工具'),
    '离线手动创建未写入原生项目定义');
  check(JSON.stringify(await files(join(ctx.agent, 'agents'))) === JSON.stringify(before), '离线取消写入了全局定义');
  silent();
  check(!ctx.win.pids.size, '设置草稿或手填创建复用了主会话');
  ctx.passed('离线浏览、未授权输入、取消与手填保存都无网络调用');
}

async function generate(ctx) {
  const { page, marks } = ctx;
  await mainInput(page).fill(marks.main);
  const globals = await files(join(ctx.agent, 'agents'));
  const project = join(ctx.workspace, '.omp', 'agents');
  const silent = networkSnapshot(ctx);
  const { panel, editor } = await newDraft(ctx, `${marks.draft} 设计一个只核对 Markdown 标题是否缺空格的代理。简体中文，标识 markdown-title-review，系统提示词不超过 180 字，最多一个示例。`);
  silent();
  ctx.phase('显式生成、隔离与有效草稿');
  await button(editor, '生成草稿').click();
  await identifier(editor).waitFor({ timeout: 100000 });
  check(/^[a-z0-9]+(?:-[a-z0-9]+){1,5}$/.test(await identifier(editor).inputValue()) &&
    (await use(editor).inputValue()).trim() && (await prompt(editor).inputValue()).trim(), '真正生成的草稿不符合原生字段规则');
  verifyRequests(ctx, 'draft', 1);
  check((await files(project)).length === 0 && JSON.stringify(await files(join(ctx.agent, 'agents'))) === JSON.stringify(globals),
    '生成未确认即写入定义');
  await ctx.shot('generation-draft');
  ctx.passed('首次生成仅调用一次、无工具/主提示/其他定义、未写盘');
  ctx.phase('重生成和范围切换');
  await button(editor, '重新生成').click();
  await until(() => ctx.requests.length >= 2, '重新生成没有发出第二次独立请求');
  await editor.getByRole('status').filter({ hasText: '已更新草稿' }).waitFor({ timeout: 100000 });
  verifyRequests(ctx, 'draft', 2);
  check((await files(project)).length === 0, '重新生成提前保存');
  const noSaveCalls = networkSnapshot(ctx);
  await editor.getByRole('radio', { name: '全局' }).click();
  const savedId = await identifier(editor).inputValue();
  await button(editor, '创建子代理').click();
  await pickAgent(panel, savedId, 'user');
  check((await files(join(ctx.agent, 'agents'))).includes(`${savedId}.md`) && (await files(project)).length === 0,
    '确认保存没有遵循最后选择的全局范围');
  await newDraft(ctx, '用户未明确点击生成，应当能随时取消');
  await button(editor, '取消').click();
  await button(page, '关闭设置').click();
  check(await mainInput(page).inputValue() === marks.main && ctx.win.pids.size === 0, '草稿设置覆盖主输入或打开主会话');
  noSaveCalls();
  ctx.passed('重新生成一次、作用范围可切换、确认/取消不调用模型、主草稿独立');
}

async function cancelGenerated(ctx) {
  const globals = await files(join(ctx.agent, 'agents'));
  const { editor } = await newDraft(ctx, `${ctx.marks.draft} 起草只读检查 Markdown 标题的隔离子代理。`);
  await button(editor, '生成草稿').click();
  await identifier(editor).waitFor({ timeout: 100000 });
  verifyRequests(ctx, 'draft', 1);
  const silent = networkSnapshot(ctx);
  await button(editor, '取消').click();
  await editor.waitFor({ state: 'hidden' });
  check((await files(join(ctx.workspace, '.omp', 'agents'))).length === 0 &&
    JSON.stringify(await files(join(ctx.agent, 'agents'))) === JSON.stringify(globals),
  '取消实际已生成的草稿仍写入实体定义');
  silent();
  ctx.passed('取消已生成草稿无文件和附加网络副作用');
}

async function failed(ctx) {
  const message = `${ctx.marks.draft} 只起草用于检查 Markdown 标题的代理定义。`;
  const { editor } = await newDraft(ctx, message);
  ctx.phase('草稿调用真实转发限流，保留职责原文');
  await button(editor, '生成草稿').click();
  await editor.getByRole('alert').waitFor({ timeout: 100000 });
  ctx.observe();
  const rows = verifyRequests(ctx, 'draft', 1);
  check(rows[0].http === 429 && rows[0].fault === '预定限流' && await description(editor).inputValue() === message &&
    !await identifier(editor).isVisible(), '生成失败被误认为草稿，或隐式重试、覆盖职责输入');
  const silent = networkSnapshot(ctx);
  await button(editor, '取消').click();
  check((await files(join(ctx.workspace, '.omp', 'agents'))).length === 0, '失败草稿留下定义');
  silent();
  ctx.passed('限流生成无隐式重试、不回退、继续可取消');
}

async function invalid(ctx) {
  // 从真实模型取得一次受限输出，不伪造答复，也不要求模型违反自己的生成模板。
  const message = `${ctx.marks.draft} 生成一个检查 Markdown 标题层级的只读代理，给出可操作的核对步骤。`;
  const { editor } = await newDraft(ctx, message);
  ctx.phase('真实模型产生的无效草稿');
  await button(editor, '生成草稿').click();
  await until(async () => await editor.getByRole('alert').isVisible() || await identifier(editor).isVisible(), '生成没有到达终态');
  const [row] = verifyRequests(ctx, 'draft', 1);
  check(row.http === 200 && row.forwardedMaxTokens === 1 && await editor.getByRole('alert').isVisible() &&
    await description(editor).inputValue() === message,
    '本次真实模型未产生可验证的无效草稿，不能计为通过');
  check((await files(join(ctx.workspace, '.omp', 'agents'))).length === 0, '无效生成留下配置文件');
  ctx.passed('原生生成校验拒绝真正的无效结果，并保留原文');
}

const marks = ['draft', 'main', 'unrelated'];
export const scenarios = {
  'generation-offline': { offline: true, marks, prepare, run: offline },
  generation: { marks, prepare, run: generate, budget: 4 },
  'generation-cancel': { marks, prepare, run: cancelGenerated, budget: 2 },
  'generation-failure': { marks, prepare, run: failed, budget: 3, faults: [{ mark: 'draft', count: 2 }] },
  'generation-invalid': { marks, prepare, run: invalid, budget: 1, outputLimit: 1 },
};
