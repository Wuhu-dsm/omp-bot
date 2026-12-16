/** B 只发送可精确核对的原词夹具；结算必须来自真实 SDK 和供应商流。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { current, latest, mainInput, networkSnapshot, observed, pane, sessionFile, turn, cold } from './s2-drive.mjs';
import { preference } from './message-edit-ui.mjs';
import { check } from './s2-profile.mjs';
import { fingerprint } from './s2-magic-wire.mjs';

export const allWords = ['ultrathink', 'chillax', 'orchestrate', 'workflowz', 'jevify'];
export const limits = { maxTokens: 1024, maxBytes: 128 * 1024 };
export const enabled = { magicKeywords: { enabled: true }, eval: { py: false, js: true, autoProvision: false } };
export const rich = '😀请 ultrathink！再说 ultrathink。 chillax，orchestrate；workflowz、jevify。';
const invalid = '请ultrathink、ultrathink请、UltraThink、ultrathink.ts、ultrathink()、my-chillax、src/jevify、' +
  'workflowz_id、orchestrat；`ultrathink chillax`\n\n```txt\nworkflowz jevify\n```\n\n<x>orchestrate</x>';
const topProse = page => latest(page).locator('.stream-prose');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noticeIds = new Set(['ultrathink-notice', 'chillax-notice', 'orchestrate-notice', 'workflow-notice', 'jevify-notice']);

async function journal(file) {
  return (await readFile(file, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
}

/** 锁定版 native takesPerMessageEffort 不认 Chat Completions 的请求级 reasoning_effort 为逐消息调档。 */
async function releaseChatEffort(ctx) {
  const config = JSON.parse(await readFile(join(ctx.agent, 'models.yml'), 'utf8')).providers[ctx.provider];
  check(config.api === 'openai-completions' && config.models.every(model => !model.api || model.api === config.api),
    '真实线路不是冻结版 Chat Completions 夹具，不能沿用固定档位断言');
  ctx.report.effortTransport = { api: 'openai-completions', perMessageEffort: false,
    source: '锁定 SDK takesPerMessageEffort：逐消息更新只认 Anthropic output_config 或 OpenAI Responses configuration_update' };
}

/** 随机边界重复两次，允许回环只比对原文摘要而不记原文。 */
export function fixture(ctx, key, text = '', answerSuffix = '') {
  const mark = ctx.marks[key];
  const answer = `ACK_${mark.split('_').at(-1)}_${key.toUpperCase()}${answerSuffix}`;
  const body = `${mark}\n${text ? `${text}\n` : ''}这是文字回显验收，不调用工具、不派发、不判断其他数据。最终只原样答复反引号内的文字：\`${answer}\`\n${mark}`;
  return { key, mark, answer, body };
}

/** 注意力档位从正式模型控件操作，实际发送值另由回环记录。 */
export async function effort(page, level) {
  await page.locator('#modelTrigger').click();
  const fixed = level === 'low' || level === 'high';
  const mode = fixed ? 'manual' : level;
  const choice = page.locator(`.cp-segments [data-mode=${mode}]`);
  await choice.click();
  await choice.and(page.locator('[aria-pressed=true]')).waitFor();
  if (fixed) {
    await page.locator(`.cp-stops [data-level=${level}]`).click();
    await page.locator(`#effortSlider[aria-valuetext=${level === 'high' ? '"高"' : '"低"'}]`).waitFor();
  }
  await page.keyboard.press('Escape');
}

/** 核对真实 DOM 原文与每个着色范围，顺序和重复都要保留。 */
export async function paint(ctx, root, expected) {
  const words = root.locator('[data-magic-word]');
  await observed(ctx, async () => same(await words.allTextContents(), expected), '着色词、顺序或重复次数不匹配');
  check(await words.evaluateAll(nodes => nodes.every(node => node.textContent === node.dataset.magicWord)), '装饰改变了原词');
}

/** 逐轮核对回环入站摘要、真实上游状态和 SDK 原生注入差分。 */
export async function inspectWire(ctx, index, item, wanted, expectedEffort, { model = ctx.model, previous = ctx.requests[index - 1] } = {}) {
  const row = await observed(ctx, () => {
    const next = ctx.requests[index];
    if (next?.terminal) return next;
    check(!next?.end && next?.status !== 'aborted', '真实上游关闭时没有完整的模型输出和 SSE 终止证据');
    return false;
  }, '未观察到真实上游 SSE 终态');
  check(row.http === 200 && row.magic?.hash === row.forwardedHash && row.dispatchedAt >= row.at && row.model === model,
    '真实上游未收到原样请求或请求模型不符');
  check(same(row.magic.originals[item.key], [fingerprint(item.body)]), '实际 SDK 请求没有逐字保留唯一用户原文');
  for (const [id, value] of Object.entries(row.magic.notices)) {
    check(value.count - (previous?.magic.notices[id].count ?? 0) === Number(wanted.includes(id)) &&
      value.roles.every(role => role === 'user'), '原生隐藏提示个数或协议角色错误');
  }
  check(row.effort === expectedEffort, '实际继承的模型思考字段与档位不符');
  check(row.magic.maxTokens <= limits.maxTokens && row.magic.bytes <= limits.maxBytes, '转发超过已声明的费用边界');
  const usage = row.usage ?? row.terminal.usage;
  check(!usage || usage.output <= row.magic.maxTokens, '供应商返回输出超过已声明的词元上限');
  return row;
}

/** 原词发送后核对真实落盘、显示和终态，禁止只看请求或复用其他轮答复。 */
async function step(ctx, item, words, notices, wireEffort, model) {
  const index = ctx.requests.length;
  const run = await turn(ctx, item.body, item.answer);
  await run.done();
  const user = latest(ctx.page).locator('.stream-user');
  check(await user.innerText() === item.body, '正式用户气泡改写或重复原文');
  await paint(ctx, user, words);
  const row = await inspectWire(ctx, index, item, notices, wireEffort, { model });
  check(ctx.requests.length === index + 1, '单轮出现工具、标题或其他非预期模型请求');
  const hidden = JSON.parse(await readFile(join(ctx.agent, '.s2-signatures.json'), 'utf8'));
  const visible = await ctx.page.locator('body').innerText();
  check(hidden.every(({ signature }) => !visible.includes(signature)), '实际隐藏提示泄漏到页面');
  return { run, row, user, hidden };
}

/** 首发、续发、重复、思考优先级、正文负边界与冷端只读。 */
export async function words(ctx) {
  await releaseChatEffort(ctx);
  await pane(ctx);
  await effort(ctx.page, 'auto');
  const firstInput = fixture(ctx, 'first', '😀请 ultrathink！再说 ultrathink。', ' ultrathink chillax');
  const first = await step(ctx, firstInput, ['ultrathink', 'ultrathink'], ['ultrathink'], 'high');
  check(await topProse(ctx.page).getByText(firstInput.answer).count() > 0 &&
    !await topProse(ctx.page).locator('[data-magic-word]').count(), '模型自己的关键词被错误着色或未由模型返回');
  await ctx.shot('magic-hot');
  // 双词仍各出一次隐藏提示，但 Chat 不能逐消息降档，原生自动档仍采用 ultrathink 的最高级。
  await step(ctx, fixture(ctx, 'both', 'ultrathink chillax'), ['ultrathink', 'chillax'], ['ultrathink', 'chillax'], 'high');
  check(await ctx.page.locator('#modelTrigger .cp-detail').innerText() === '自动', '本轮原词改写了用户的自动档偏好');
  await effort(ctx.page, 'high');
  await step(ctx, fixture(ctx, 'chill', 'chillax'), ['chillax'], ['chillax'], 'high');
  await effort(ctx.page, 'high');
  const ignored = fixture(ctx, 'ignored', invalid);
  const last = await step(ctx, ignored, [], [], 'high');
  check(last.run.id === first.run.id, '续发没有投递给原会话');

  const file = await sessionFile(ctx, last.run);
  const stored = (await journal(file)).filter(row => row.type === 'custom_message' && noticeIds.has(row.customType));
  check(same(stored.map(row => row.customType).sort(), ['chillax-notice', 'chillax-notice', 'ultrathink-notice', 'ultrathink-notice']) &&
    stored.every(row => row.attribution === 'user' && row.display === false), 'SDK 落盘未保留预期的隐藏、自身归属和去重提示');
  const onlineSilent = networkSnapshot(ctx);
  const draft = '尚未发送的工作会话草稿 ultrathink';
  await mainInput(ctx.page).fill(draft);
  await mainInput(ctx.page).press('Shift+ArrowLeft');
  const selected = await mainInput(ctx.page).evaluate(el => [el.selectionStart, el.selectionEnd]);
  await ctx.page.getByRole('button', { name: '新建临时会话', exact: true }).click();
  await ctx.page.locator('#welcomeInput:focus').waitFor();
  check(!await mainInput(ctx.page).inputValue(), '临时草稿继承工作会话未发送正文');
  await mainInput(ctx.page).fill('临时欢迎页草稿 jevify');
  await ctx.page.locator(`[data-session-row=${JSON.stringify(last.run.id)}]`).click();
  await ctx.page.locator('#chatInput').waitFor();
  check(await mainInput(ctx.page).inputValue() === draft &&
    same(await mainInput(ctx.page).evaluate(el => [el.selectionStart, el.selectionEnd]), selected), '切回热会话丢失独立草稿及选区');
  onlineSilent();
  const replay = await cold(ctx, firstInput.mark, file);
  const bubble = replay.turn.locator('.stream-user').filter({ hasText: firstInput.mark });
  check(await bubble.innerText() === firstInput.body, '冷重开正文不等于原词首发');
  await paint(ctx, bubble, ['ultrathink', 'ultrathink']);
  await ctx.shot('magic-cold');
  const { selectCopyBubble } = await import('./s2-magic-editor.mjs');
  await selectCopyBubble(ctx.page, bubble, firstInput.body);
  const silent = networkSnapshot(ctx);
  await ctx.page.keyboard.press('Control+k');
  const search = ctx.page.locator('.search-input');
  for (const { signature } of first.hidden) {
    await search.fill(signature);
    await ctx.page.locator('.search-empty').getByText('没有匹配的结果').waitFor();
    check(await ctx.page.locator('.search-row mark').count() === 0, '全局搜索命中了隐藏提示');
  }
  await search.fill(firstInput.mark);
  await ctx.page.locator('.search-row mark').filter({ hasText: firstInput.mark }).first().waitFor();
  await ctx.page.keyboard.press('Escape');
  silent();
  await replay.unchanged();
  const config = join(ctx.workspace, '.omp');
  await mkdir(config, { recursive: true });
  await writeFile(join(config, 'config.yml'), '{"magicKeywords":{"enabled":false}}');
  const disabled = await cold(ctx, firstInput.mark, file);
  const unchangedBubble = disabled.turn.locator('.stream-user').filter({ hasText: firstInput.mark });
  check(await unchangedBubble.innerText() === firstInput.body && !await unchangedBubble.locator('[data-magic-word]').count(),
    '冷历史没有遵守当前项目开关，或为消除着色改写了原文');
  await ctx.shot('magic-cold-disabled');
  await disabled.unchanged();
  ctx.passed('自动最高、双词提示各一次、Chat 上单独 chillax 不降档、正文和无效边界、模型回答不着色、搜索和冷读零请求');
}

/** 切换登记的真实模型和档位；固定 Chat 上关键词没有替代用户档位选择。 */
export async function switchModel(ctx) {
  await releaseChatEffort(ctx);
  await pane(ctx);
  await effort(ctx.page, 'high');
  await step(ctx, fixture(ctx, 'before', 'chillax'), ['chillax'], ['chillax'], 'high');
  await ctx.page.locator('#modelTrigger').click();
  await ctx.page.locator('#currentModel').click();
  await ctx.page.locator('#modelSearch').fill(ctx.alternate);
  await ctx.page.locator(`#modelList [data-provider=${JSON.stringify(ctx.provider)}][data-model=${JSON.stringify(ctx.alternate)}]`).click();
  await ctx.page.keyboard.press('Escape');
  await effort(ctx.page, 'low');
  await step(ctx, fixture(ctx, 'after'), [], [], 'low', ctx.alternate);
  ctx.passed('切换真实模型后显式低档实际到达上游；上一轮 Chat 高档和隐藏提示没有串用');
}

/** 分开执行四种真实工具准入矩阵，防止用着色证明注入或扩大权限。 */
export function dependencies(task, evaluation) {
  const expected = [task && 'orchestrate', task && evaluation && 'workflow', evaluation && 'jevify'].filter(Boolean);
  return { marks: ['main'], budget: 1, magic: limits,
    settings: { ...enabled, task: { maxRecursionDepth: task ? 2 : 0 }, eval: { py: false, js: evaluation, autoProvision: false } },
    async run(ctx) {
      await pane(ctx);
      await effort(ctx.page, 'high');
      const text = 'orchestrate，workflowz；jevify，jevify。';
      const { row } = await step(ctx, fixture(ctx, 'main', text), ['orchestrate', 'workflowz', 'jevify', 'jevify'], expected, 'high');
      const exposed = row.tools.map(name => name.toLowerCase());
      check(exposed.includes('task') === task && exposed.includes('eval') === evaluation && row.priorTools === 0,
        '实际顶层工具目录和隔离开关不一致');
      ctx.passed('实际请求分别对照 task、eval 与原生隐藏提示；关键词未触发工具调用');
    } };
}

/** 通过真实运行中发送设置，区分插话、下轮排队和撤回。 */
export function delivery(action) {
  return { marks: ['initial', 'pending', 'next', 'withdrawn'], budget: 2, magic: { ...limits, hold: true }, settings: enabled,
    async run(ctx) {
      const { page } = ctx;
      await releaseChatEffort(ctx);
      await pane(ctx);
      await effort(page, 'high');
      await preference(page, 'mode', action === 'steer' ? 'steer' : 'followUp');
      const initial = fixture(ctx, 'initial');
      const pending = fixture(ctx, 'pending', 'chillax chillax jevify');
      const run = await turn(ctx, initial.body, initial.answer);
      await observed(ctx, () => ctx.requests[0], '首轮未到达回环');
      check(!ctx.requests[0].dispatchedAt, '首轮还未完成排队操作就进入上游');
      const queue = page.locator('#dockQueue');
      if (action === 'withdraw') {
        const draft = fixture(ctx, 'withdrawn', 'chillax jevify');
        await mainInput(page).fill(draft.body);
        await page.locator('#sendChatBtn[data-action=followUp]').click();
        const preview = queue.locator('.dk-preview');
        await preview.waitFor();
        check(await preview.textContent() === draft.body, '待发项原文被改写');
        await paint(ctx, preview, ['chillax', 'jevify']);
        await queue.locator('[data-queue=withdraw]').click();
        await queue.waitFor({ state: 'hidden' });
      } else {
        await mainInput(page).fill(pending.body);
        await page.locator(`#sendChatBtn[data-action=${action === 'steer' ? 'steer' : 'followUp'}]`).click();
        if (action === 'queue') {
          const preview = queue.locator('.dk-preview');
          await preview.waitFor();
          check(await preview.textContent() === pending.body, '排队原文被改写');
          await paint(ctx, preview, ['chillax', 'chillax', 'jevify']);
          await ctx.shot('magic-pending');
          await queue.locator('[data-queue=edit]').click();
          const edit = queue.getByRole('textbox', { name: '编辑待发消息' });
          await edit.fill(pending.body.replace('chillax chillax', 'chillax2 chillax'));
          await edit.press('End');
          await paint(ctx, queue.locator('[data-magic-preview]'), ['chillax', 'jevify']);
          await edit.fill(pending.body);
          await queue.locator('[data-queue=save]').click();
          await preview.waitFor();
          await paint(ctx, preview, ['chillax', 'chillax', 'jevify']);
        }
      }
      check(ctx.requests.length === 1 && !run.events('agent_end').length, '未释放首轮前已经开始新模型调用或结算');
      await writeFile(join(ctx.agent, '.s2-release'), 'ready');
      const head = await inspectWire(ctx, 0, initial, [], 'high');
      if (action === 'withdraw') {
        await run.done();
        await effort(page, 'high');
        const next = await step(ctx, fixture(ctx, 'next'), [], [], 'high');
        check(!ctx.requests.some(row => row.all.includes('withdrawn')) && next.run.id === run.id,
          '撤回的未投递原文仍进入历史或模型');
      } else {
        await observed(ctx, () => run.events('agent_end').length >= (action === 'steer' ? 1 : 2), '插话或排队没有实际完成');
        await latest(page).and(page.locator('[data-stage=done]')).waitFor();
        await topProse(page).getByText(pending.answer, { exact: false }).last().waitFor();
        const selector = action === 'steer' ? '.stream-user.stream-steer' : '.stream-user:not(.stream-steer)';
        const original = latest(page).locator(selector).filter({ hasText: pending.mark });
        check(await original.innerText() === pending.body, '实际投递原文或在流中的位置错误');
        await paint(ctx, original, ['chillax', 'chillax', 'jevify']);
        const next = await inspectWire(ctx, 1, pending, ['chillax', 'jevify'], 'high');
        check(next.dispatchedAt >= head.terminal.at && (action === 'steer' ?
          run.events('agent_end').length === 1 && run.events('turn_start').length >= 2 : run.events('agent_end').length === 2),
        '插话退化为新轮或排队没有在前一轮结束后才投递');
      }
      check(ctx.requests.length === 2 && await current(page).getAttribute('data-session-row') === run.id,
        '运行中发送触发额外请求或改变了目标会话');
      ctx.passed('真实用户投递时序、字形、原文、隐藏提示和档位已核对');
    } };
}
