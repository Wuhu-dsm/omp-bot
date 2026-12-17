/** 只通过真实控件答复停驻卡、展开执行记录与预览；页面脚本只读取实际状态。 */
import { join } from 'node:path';
import { requireCheck } from './live-tools-cases.mjs';

const turnFor = (page, step) => page.locator('.stream-turn').filter({ has: page.locator('.stream-user').filter({ hasText: step.tag }) });
const sameText = (actual, expected) => typeof actual === 'string' && actual.trim() === expected.trim();

/** 以已选模型和显式请求批准开场；不依赖新会话权限的默认值。 */
export async function chooseSettings(page, provider, model) {
  await page.locator('#modelTrigger').click();
  await page.locator('#currentModel').click();
  await page.locator('#modelSearch').fill(model);
  await page.locator(`#modelList [data-provider="${provider}"][data-model="${model}"]`).click();
  await page.keyboard.press('Escape');
  const trigger = page.locator('#permissionTrigger');
  const choice = page.locator('[data-choice="always-ask-cached"]');
  await trigger.click();
  await choice.click();
  await trigger.filter({ hasText: '请求批准' }).waitFor();
  await trigger.click();
  await choice.and(page.locator('[aria-pressed="true"]')).waitFor();
  await page.keyboard.press('Escape');
}

/** 截图遮住绝对目录；已验证的相对路径、输入与差异保持真实渲染。 */
export async function capture(page, directory, screenshots, name) {
  const file = `${name}.png`;
  await page.screenshot({ path: join(directory, file), scale: 'css', animations: 'disabled', mask: [
    page.locator('.pv-path > div'),
    page.locator('.qa-message, .qa-label, .dk-result-code').filter({ hasText: /[a-z]:[\\/]|\/(?:home|Users)\//i }),
  ] });
  screenshots.push(file);
}

/** 等待确实停驻；若直接完成而没有批准或问答请求则立即判失败。 */
export async function waitCard(page, step, timeout) {
  const card = page.locator('.qa-card');
  const done = turnFor(page, step).and(page.locator('[data-stage="done"]'));
  await card.or(done).first().waitFor({ timeout });
  requireCheck(await card.isVisible(), '工具未在其应有的交互请求处停驻');
  const kind = step.approval === 'ask' ? 'ask' : 'approval';
  requireCheck(await card.getAttribute('data-prompt') === kind, '停驻卡类型与工具调用不一致');
  return card;
}

/** 仅选本次允许或明确拒绝，不选择会话或持久授权。 */
export async function chooseApproval(card, request, decision) {
  const scope = request.method === 'confirm' ? ['once', 'deny'] : request.meta?.scopes;
  const index = Array.isArray(scope) ? scope.indexOf(decision) : -1;
  requireCheck(index >= 0 && scope.lastIndexOf(decision) === index, '审批卡没有唯一明确的单次批准或拒绝选项');
  const option = card.locator(`[data-pick="${index}"]`);
  const expected = request.method === 'confirm' ? (decision === 'once' ? '仅允许这一次' : '拒绝') : request.options?.[index];
  requireCheck(typeof expected === 'string' && expected.length > 0, '审批选项缺少其原始选项值');
  const shown = (await option.innerText()).trim();
  requireCheck(shown.includes(expected), '所选控件不对应事件中声明的审批选项');
  await option.click();
  requireCheck(await option.getAttribute('aria-pressed') === 'true', '审批选项未选中');
}

/** Ask 的随机答案只从真实表单输入；回传另由工具事件与 SDK 轨迹验证。 */
export async function fillAsk(card, step) {
  requireCheck(sameText(await card.locator('#dockTitle').innerText(), step.question), 'Ask 的实际题干不匹配');
  requireCheck(await card.getAttribute('data-pages') === '1', 'Ask 表单不是单题');
  await card.getByRole('textbox', { name: '填写其他答案' }).fill(step.answer);
}

async function revealFile(page, step, tool) {
  const { file, text, before } = step.snapshot;
  const pane = page.locator('.pv-panel');
  if (before !== undefined) {
    await tool.locator('.tool-changes').click();
    await pane.locator('.pv-code[data-mode="diff"]').waitFor();
    const removed = pane.locator('.pv-row[data-mark="remove"] code');
    const added = pane.locator('.pv-row[data-mark="add"] code');
    requireCheck(sameText(await removed.innerText(), before) && sameText(await added.innerText(), text), '差异中的增删原文与本次变更不符');
  } else await tool.locator('button.tool-file').filter({ hasText: file }).click();
  requireCheck(sameText(await pane.locator('.pv-path strong').innerText(), file), '预览文件名不符');
  return pane;
}

/** 核对实时和冷读均可展开同一工具、审批、问答与文件/差异快照。 */
export async function inspectTurn(page, step, turn, record, shot) {
  const receipt = turn.locator('.dk-result');
  if (step.approval === 'pending') {
    requireCheck(await receipt.count() === 0, '未决审批被错当成已答复');
    requireCheck(await turn.locator('.tool-row[data-state="running"], .tool-row:not([inert])').count() === 0,
      '未决执行作为活动工具恢复');
    await shot(`${step.id}-discarded`);
    return;
  }
  if (step.approval === 'once' || step.approval === 'deny') {
    await receipt.locator('summary').filter({ hasText: step.approval === 'deny' ? /拒绝/ : /仅允许这一次|已允许本次操作/ }).click();
    const operation = await receipt.locator('code').innerText();
    requireCheck(operation.includes(record.args.command ?? step.snapshot?.file ?? step.unchanged?.file ?? record.args.code.trim()),
      '审批回显未关联到此次工具操作');
  } else requireCheck(await receipt.count() === 0, '只读或问答操作出现意外的审批回执');
  if (step.approval === 'deny') {
    requireCheck(await turn.locator('.tool-row').count() === 0, '被拒工具不应有执行记录');
    await shot(`${step.id}-receipt`);
    return;
  }
  const disclosure = turn.locator('.stream-duration');
  if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.click();
  const tool = turn.locator(`.tool-row[data-tool="${step.name}"][data-state="done"]:not([inert])`);
  await tool.waitFor();
  requireCheck(await tool.getAttribute('data-call') === record.callId, '窗口展开的不是原工具调用');
  if (step.snapshot) {
    const pane = await revealFile(page, step, tool);
    if (step.snapshot.before !== undefined) {
      await shot(`${step.id}-diff`);
      await pane.locator('[data-mode="file"]').click();
    }
    const text = pane.locator('.pv-code[data-mode="file"] .pv-row code').first();
    requireCheck(sameText(await text.innerText(), step.snapshot.text), '文件快照不是此调用时的原文');
    if (step.name === 'read') requireCheck(await tool.locator('.tool-range').innerText() === '全文（1 行）', '未标明单行文件的全文覆盖');
    await shot(`${step.id}-snapshot`);
    await pane.getByRole('button', { name: '关闭预览' }).click();
  } else if (step.displayedOutput) {
    const summary = tool.locator('.tool-summary');
    if (await summary.getAttribute('aria-expanded') !== 'true') await summary.click();
    requireCheck(sameText(await tool.locator('.tool-input code').innerText(), record.args.command ?? record.args.code), '执行记录中的输入不符');
    const output = tool.locator('.tool-output').filter({ hasText: step.displayedOutput });
    await output.waitFor();
    await output.scrollIntoViewIfNeeded();
    await shot(`${step.id}-output`);
  } else if (step.approval === 'ask') {
    const answers = turn.locator('.stream-answers');
    await answers.getByText('1 个问题').waitFor();
    requireCheck(sameText(await answers.locator('dt').innerText(), step.question) && sameText(await answers.locator('dd').innerText(), step.answer),
      '问答回显与实际表单输入不符');
    await answers.scrollIntoViewIfNeeded();
    await shot(`${step.id}-answer`);
  }
  if (step.approval === 'once') await receipt.locator('summary').click();
}

/** 从冷搜索打开已写盘的对话，再按用户可用的滚动控件寻找虚拟行。 */
export async function openCold(page, step) {
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.locator('.search-input');
  await input.fill(step.tag);
  await page.locator('.search-row mark').filter({ hasText: step.tag }).first().waitFor();
  await input.press('Enter');
  await turnFor(page, step).waitFor();
  await page.locator('#permissionTrigger').filter({ hasText: '请求批准' }).waitFor();
}

/** 冷读优先展示末轮，逐轮向上滚动，不写页面状态。 */
export async function coldTurn(page, step) {
  const scroll = page.locator('.stream-scroll');
  const turn = turnFor(page, step);
  for (let moves = 0; !await turn.count() && moves < 24; moves++) {
    // 让对话滚动区自己处理按键，避免滚动焦点落在工具输出内。
    const position = await scroll.evaluate(element => element.scrollTop);
    if (position < 1) break;
    await scroll.press('PageUp');
    await page.waitForFunction(before => (document.querySelector('.stream-scroll')?.scrollTop ?? before) < before, position);
  }
  await turn.scrollIntoViewIfNeeded();
  return turn;
}

/** 当前轮次由手动发送的唯一标记关联，不能以其他对话的正文代替。 */
export function liveTurn(page, step) {
  return turnFor(page, step).and(page.locator('[data-latest]'));
}
