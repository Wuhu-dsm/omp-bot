/** 正式设置只使用屏幕控件；写盘、冲突与重启证据在独立配置根核对。 */
import { appendFile, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { button, definition, networkSnapshot } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';

/** 打开现工作区设置，不打开 Worker 会话。 */
export async function settings(ctx, section) {
  const { page } = ctx;
  const overlay = page.locator('#overlay');
  if (!await overlay.isVisible()) await page.keyboard.press('Control+,');
  const panel = overlay.locator('[data-agent-settings]');
  const nav = overlay.locator('.settings-categories, nav[aria-label="协作设置"]');
  await button(nav, section).click();
  await panel.waitFor();
  return panel;
}

/** 通过真实项目/全局角色编辑窗换绑，空模型表示清除此层。 */
export async function bindRole(ctx, id, scope, value) {
  const panel = await settings(ctx, '模型角色');
  await panel.locator(`[data-settings-entry=${JSON.stringify(`@${id}`)}]`).click();
  await button(panel, scope === 'project' ? '绑定当前项目模型' : '绑定全局模型').click();
  const dialog = ctx.page.getByRole('dialog', { name: '绑定模型角色' });
  await dialog.locator(`[data-model-option=${JSON.stringify(value)}]`).click();
  await button(dialog, '保存更改').click();
  await dialog.waitFor({ state: 'hidden' });
  return panel;
}

/** 选中唯一生效的定义；同名被遮蔽的定义不得出现在列表中。 */
export async function pickAgent(panel, name, source) {
  const search = panel.getByRole('searchbox', { name: '搜索子代理' });
  await search.fill(name);
  const rows = panel.locator(`[data-settings-entry=${JSON.stringify(name)}]`);
  const row = source ? rows.and(panel.locator(`[data-source=${source}]`)) : rows;
  await row.click();
  check(await rows.count() === 1, '同名定义重复出现或来源没有刷新');
  return row;
}

/** 打开编辑或删除说明，保持设置页其他控件不可作为提交入口。 */
function dialog(page) { return page.locator('.agent-settings-editor[open]'); }

async function create(panel, name, use, prompt) {
  await button(panel, '新建子代理').click();
  const editor = panel.locator('.agent-settings-editor[open]');
  await button(editor, '手动填写').click();
  await editor.getByRole('textbox', { name: '代理标识' }).fill(name);
  await editor.getByRole('textbox', { name: '适用场景' }).fill(use);
  await editor.getByRole('textbox', { name: '系统提示词' }).fill(prompt);
  return editor;
}

const shared = 'shared-agent';
const custom = 'fresh-agent';
const fileAt = (root, name) => join(root, '.omp', 'agents', `${name}.md`);
const globalAt = (ctx, name) => join(ctx.agent, 'agents', `${name}.md`);

async function prepareDefinitions(ctx) {
  await Promise.all([
    definition(globalAt(ctx, shared), { name: shared, prompt: '全局定义保留' }),
    definition(fileAt(ctx.workspace, 'parent-shared'), { name: shared, prompt: '上一级目录定义' }),
    definition(fileAt(ctx.nested, 'near-definition'), { name: shared, prompt: '最近的项目定义', tools: ['read'],
      spawns: 'child-reader', extra: 'fixture-key: retained # 保留未知声明\n' }),
  ]);
}

async function definitions(ctx) {
  const { page } = ctx;
  const silent = networkSnapshot(ctx);
  const panel = await settings(ctx, '子代理');
  await pickAgent(panel, shared, 'project');
  await panel.getByText('最近的项目定义', { exact: true }).waitFor();
  const selected = fileAt(ctx.nested, 'near-definition');
  const original = await readFile(selected, 'utf8');
  ctx.phase('最近原生定义、编辑取消、外部并发修改');
  await button(panel, '编辑定义').click();
  let editor = dialog(page);
  check(!(await editor.getByRole('textbox', { name: '代理标识' }).count()), '编辑允许无意改名');
  await editor.getByRole('textbox', { name: '系统提示词' }).fill('尚未保存的提示词');
  await button(editor, '取消').click();
  check(await readFile(selected, 'utf8') === original, '取消编辑写入文件');
  await button(panel, '编辑定义').click();
  editor = dialog(page);
  await editor.getByRole('textbox', { name: '系统提示词' }).fill('并发冲突应保留此草稿');
  await appendFile(selected, '\n外部编辑保留\n');
  await button(editor, '保存更改').click();
  const conflict = editor.getByRole('alert').filter({ hasText: /变化|冲突|重新读取/ });
  await conflict.waitFor();
  check(!(await conflict.innerText()).includes('DESKTOP_ERROR'), '并发错误将内部传输码暴露在页面');
  check((await readFile(selected, 'utf8')).includes('外部编辑保留') &&
    await editor.getByRole('textbox', { name: '系统提示词' }).inputValue() === '并发冲突应保留此草稿',
  '并发写入覆盖他人修改或清除未保存草稿');
  await ctx.shot('definitions-edit-conflict');
  await button(editor, '取消').click();
  await button(panel, '重新读取配置').click();
  await panel.getByText('外部编辑保留', { exact: false }).waitFor();
  await pickAgent(panel, shared, 'project');
  await button(panel, '编辑定义').click();
  editor = dialog(page);
  await editor.getByRole('textbox', { name: '适用场景' }).fill('明确的新用途');
  await editor.getByRole('textbox', { name: '系统提示词' }).fill('保存后回读的原始提示');
  await button(editor, '保存更改').click();
  await editor.waitFor({ state: 'hidden' });
  const changed = await readFile(selected, 'utf8');
  check(changed.includes('保存后回读的原始提示') && changed.includes('fixture-key: retained # 保留未知声明') &&
    changed.includes('tools: ["read"]') && changed.includes('spawns: "child-reader"'), '编辑重写了工具、层级或未知声明');
  ctx.passed('最近发现、同名优先、编辑取消、并发冲突、保留原始声明');

  ctx.phase('删除确认、同名回退、内置不可改删');
  const toggle = panel.getByRole('switch', { name: '启用子代理' });
  await toggle.click();
  await toggle.and(panel.locator('[aria-checked=false]')).waitFor();
  await button(panel, '删除定义').click();
  let confirmation = dialog(page);
  await confirmation.getByText(shared, { exact: false }).first().waitFor();
  await confirmation.getByText(/全局|回退/).first().waitFor();
  check(await button(confirmation, '取消').evaluate(el => el === document.activeElement), '删除危险操作未将默认焦点放在取消');
  await page.keyboard.press('Escape');
  check(await readFile(selected, 'utf8') === changed, '取消删除改变原文件');
  await button(panel, '删除定义').click();
  confirmation = dialog(page);
  await ctx.shot('definitions-delete-confirm');
  await button(confirmation, '确认删除').click();
  await confirmation.waitFor({ state: 'hidden' });
  await pickAgent(panel, shared, 'user');
  await panel.getByText('全局定义保留', { exact: true }).waitFor();
  check(await toggle.getAttribute('aria-checked') === 'false' &&
    (await readFile(globalAt(ctx, shared), 'utf8')).includes('全局定义保留'), '删除同时清除了全局同名定义或现有启停覆盖');
  check(!await stat(selected).then(() => true, error => error.code !== 'ENOENT'), '删除未落到选中的原生文件');
  check((await readFile(fileAt(ctx.workspace, 'parent-shared'), 'utf8')).includes('上一级目录定义'), '删除污染父目录或同名层');
  await pickAgent(panel, 'task', 'bundled');
  check(!(await button(panel, '编辑定义').count()) && !(await button(panel, '删除定义').count()), '内置定义暴露改删入口');
  ctx.passed('危险确认默认取消、删除回退、内置不可改删');

  ctx.phase('手填验证、同层冲突、删除后消失、重开回读');
  editor = await create(panel, '../escape', '隔离任务', '不可越界写入');
  check(await editor.getByRole('textbox', { name: '代理标识' }).getAttribute('aria-invalid') === 'true' &&
    !await button(editor, '创建子代理').isEnabled(), '非法路径可以提交');
  check(!await stat(join(ctx.nested, 'escape.md')).then(() => true, () => false), '标识校验允许越界写入');
  await button(editor, '取消').click();
  editor = await create(panel, custom, '验收用途', '只能写入隔离根');
  await button(editor, '创建子代理').click();
  await pickAgent(panel, custom, 'project');
  const newFile = fileAt(ctx.nested, custom);
  const saved = await readFile(newFile, 'utf8');
  editor = await create(panel, custom, '不应覆盖', '不应写入');
  await editor.getByText(/同名|已存在/).waitFor();
  check(!await button(editor, '创建子代理').isEnabled() && await readFile(newFile, 'utf8') === saved,
    '同层冲突仍可提交或覆盖了已有定义');
  await button(editor, '取消').click();
  await ctx.close();
  await ctx.launch();
  const reopened = await settings(ctx, '子代理');
  await pickAgent(reopened, custom, 'project');
  await reopened.getByText('只能写入隔离根', { exact: true }).waitFor();
  await button(reopened, '删除定义').click();
  await button(dialog(ctx.page), '确认删除').click();
  await reopened.locator(`[data-settings-entry=${JSON.stringify(custom)}]`).waitFor({ state: 'detached' });
  await pickAgent(reopened, shared, 'user');
  ctx.phase('独立项目切换、继承只读并就地同名新建');
  const changeProject = async cwd => {
    await button(ctx.page.locator('#overlay'), '关闭设置').click();
    await button(ctx.page, `在${basename(cwd)}中新建会话`).click();
    return settings(ctx, '子代理');
  };
  const other = await changeProject(ctx.other);
  await pickAgent(other, shared, 'user');
  await other.getByText('全局定义保留', { exact: true }).waitFor();
  const inherited = await changeProject(ctx.inherited);
  await pickAgent(inherited, shared, 'project');
  await inherited.getByText('上一级目录定义', { exact: true }).waitFor();
  await inherited.getByText('继承自上级目录；原定义在当前项目中只读。', { exact: true }).waitFor();
  check(!(await button(inherited, '编辑定义').count()) && !(await button(inherited, '删除定义').count()),
    '当前项目允许编辑或删除祖先定义');
  await ctx.shot('definitions-inherited');
  const ancestor = fileAt(ctx.workspace, 'parent-shared');
  const ancestorBefore = await readFile(ancestor, 'utf8');
  editor = await create(inherited, shared, '本层生效的同名用途', '新定义只写入当前目录');
  await editor.getByText('建立当前项目的定义目录后，将不再发现上级目录的定义。', { exact: true }).waitFor();
  await button(editor, '创建子代理').click();
  await pickAgent(inherited, shared, 'project');
  await inherited.getByText('新定义只写入当前目录', { exact: true }).waitFor();
  check(await readFile(ancestor, 'utf8') === ancestorBefore &&
    (await readFile(fileAt(ctx.inherited, shared), 'utf8')).includes('新定义只写入当前目录'),
  '本层创建错误覆盖继承定义或记录到其他目录');
  await ctx.shot('definitions-inherited-shadowed');
  silent();
  check(ctx.win.pids.size === 0, '设置浏览、重启或写入启动了会话内核');
  ctx.passed('手填、同层冲突、设置重开、项目切换和祖先只读，不产生模型或会话副作用');
}

async function linkedDefinition(ctx) {
  const { page } = ctx;
  const silent = networkSnapshot(ctx);
  const panel = await settings(ctx, '子代理');
  // 隔离启动将受限链接项目置于默认工作区；只能通过原生设置入口观察拒绝。
  await panel.getByRole('alert').filter({ hasText: /链接|范围|目录/ }).waitFor();
  check(!(await button(panel, '编辑定义').count()) && !(await button(panel, '删除定义').count()), '越界定义出现写入入口');
  check(await readFile(join(ctx.outside, 'config.yml'), 'utf8') === '# 外部文件不可写\n', '越界文件被修改');
  check(!(await page.locator('body').innerText()).includes('越界提示原文'), '越界定义通过页面泄漏');
  silent();
  await ctx.shot('linked-definition-denied');
  ctx.passed('隔离根链接越界拒绝且无写盘或网络副作用');
}

async function models(ctx) {
  const silent = networkSnapshot(ctx);
  const panel = await settings(ctx, '模型角色');
  const search = panel.getByRole('searchbox', { name: '搜索模型或供应商' });
  await search.fill(ctx.alternate);
  await panel.locator(`[data-settings-entry=${JSON.stringify(`${ctx.provider}/${ctx.alternate}`)}]`).click();
  await panel.getByText(/上下文/).first().waitFor();
  await panel.getByText(/思考/).first().waitFor();
  await search.fill('no-such-model-928e');
  check(!(await panel.locator(`[data-settings-entry=${JSON.stringify(`${ctx.provider}/${ctx.alternate}`)}]`).count()), '搜索不会按实际目录过滤');
  await search.fill('');
  for (const role of ['@default', '@smol', '@slow', '@task', '@advisor', '@plan', '@image', '@judge']) {
    await panel.locator(`[data-settings-entry=${JSON.stringify(role)}]`).waitFor();
  }
  ctx.phase('模型角色两层换绑、引用与清除');
  const current = panel.locator('.agent-setting-property').filter({ hasText: '当前解析' });
  const primary = `${ctx.provider}/${ctx.model}`, alternate = `${ctx.provider}/${ctx.alternate}`;
  await bindRole(ctx, 'smol', 'global', primary);
  await bindRole(ctx, 'smol', 'project', alternate);
  await current.getByText('当前项目', { exact: true }).waitFor();
  await current.getByText(alternate, { exact: true }).waitFor();
  await button(panel, /^shared-agent 项目$/).waitFor();
  await bindRole(ctx, 'smol', 'project', '');
  await current.getByText('全局', { exact: true }).waitFor();
  await current.getByText(primary, { exact: true }).waitFor();
  await bindRole(ctx, 'smol', 'global', '');
  await current.getByText('默认', { exact: true }).waitFor();
  await ctx.shot('model-role-reset');
  ctx.phase('子代理启停、选档、表达式、覆盖与恢复');
  const agents = await settings(ctx, '子代理');
  await pickAgent(agents, shared, 'project');
  const enabled = agents.getByRole('switch', { name: '启用子代理' });
  await enabled.click();
  await enabled.and(agents.locator('[aria-checked=false]')).waitFor();
  const modelSetting = agents.locator('.agent-setting-property').filter({ has: button(ctx.page, '选择代理模型') });
  await button(agents, '选择代理模型').click();
  let selector = dialog(ctx.page);
  await selector.locator('[data-model-option="@smol"]').click();
  await button(selector, '保存更改').click();
  await selector.waitFor({ state: 'hidden' });
  const effort = agents.getByRole('group', { name: '思考等级' });
  const high = button(effort, '高');
  await high.click();
  await high.and(effort.locator('[aria-pressed=true]')).waitFor();
  await modelSetting.getByText(/当前解析：.+:high/).waitFor();
  await ctx.shot('agent-model-override');
  await button(agents, '选择代理模型').click();
  selector = dialog(ctx.page);
  const expression = selector.getByRole('textbox', { name: '选择表达式' });
  await expression.fill('missing-s2-model, @smol:low');
  await button(selector, '保存更改').click();
  await selector.waitFor({ state: 'hidden' });
  await modelSetting.getByText(/当前解析：.+:low/).waitFor();
  await button(agents, '选择代理模型').click();
  selector = dialog(ctx.page);
  await expression.fill('missing-s2-model-only');
  await button(selector, '保存更改').click();
  await selector.getByRole('alert').waitFor();
  check(await expression.inputValue() === 'missing-s2-model-only', '无效配置丢失未保存的选择表达式');
  await button(selector, '取消').click();
  await button(agents, '恢复模型默认值').click();
  await button(agents, '恢复模型默认值').waitFor({ state: 'detached' });
  for (const [choose, reset] of [['选择代理模型', '恢复模型默认值'], ['选择预研模型', '恢复预研模型默认值'], ['选择顾问模型', '恢复顾问模型默认值']]) {
    await button(agents, choose).click();
    const picker = dialog(ctx.page);
    await picker.locator(`[data-model-option=${JSON.stringify(`${ctx.provider}/${ctx.alternate}`)}]`).click();
    await button(picker, '保存更改').click();
    await picker.waitFor({ state: 'hidden' });
    await button(agents, reset).click();
    await button(agents, reset).waitFor({ state: 'detached' });
  }
  await enabled.click();
  await enabled.and(agents.locator('[aria-checked=true]')).waitFor();
  silent();
  ctx.passed('实际目录搜索、两层换绑清除、启停和逐项恢复均未触发模型');
}

export const scenarios = {
  definitions: { definitionScopes: true, offline: true, prepare: prepareDefinitions, run: definitions },
  'linked-definition': { definitionScopes: true, defaultProject: 'linked', offline: true, async prepare(ctx) {
    const path = join(ctx.outside, 'agents', 'outside-agent.md');
    await definition(path, { name: 'outside-agent', prompt: '越界提示原文' });
    await mkdir(dirname(path), { recursive: true });
    await writeFile(join(ctx.outside, 'config.yml'), '# 外部文件不可写\n');
    await symlink(ctx.outside, join(ctx.linked, '.omp'), 'junction');
  }, run: linkedDefinition },
  models: { alternate: true, offline: true, async prepare(ctx) {
    await definition(fileAt(ctx.workspace, shared), { name: shared, model: '@smol', prompt: '覆盖验收定义' });
  }, run: models },
};
