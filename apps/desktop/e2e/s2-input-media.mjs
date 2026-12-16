/** 正式输入器、原生 SDK 历史与真实供应商仅留下相互独立的计数证据。 */
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chooseApproval } from './live-tools-view.mjs';
import { preference } from './message-edit-ui.mjs';
import { cold, current, mainInput, networkSnapshot, observed, pane, sessionFile } from './s2-drive.mjs';
import { check, isProviderSafety } from './s2-profile.mjs';

const files = { image: '画面.png', audio: '录音.wav', video: '短片.mp4' };
const kinds = ['image', 'audio', 'video', 'paste'];
const pasteUrl = /\blocal:\/\/(paste-[a-f0-9-]+\.md)\b/;
const mediaUrl = (kind) => new RegExp(`\\blocal://(attached-${kind}-[a-f0-9-]+\\.[a-z0-9]+)\\b`);
const pasteBody = ({ marks }) => `${'一行普通的验收文本\n'.repeat(102)}${marks.pasted}\n`;
const queueBody = ({ marks }) => `${'一行待发的验收文本\n'.repeat(11)}${marks.queued}\n`;
const userText = message => (typeof message?.content === 'string' ? message.content :
  message?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n') ?? '');

function fixture(ctx, name, args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args,
    join(ctx.workspace, name)], { windowsHide: true, timeout: 10000 });
  check(result.status === 0, '无法用系统 FFmpeg 生成隔离的媒体夹具');
}

async function paste(input, formats) {
  await input.evaluate((node, values) => {
    const clipboard = new DataTransfer();
    for (const [format, value] of Object.entries(values)) clipboard.setData(format, value);
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, formats);
}

async function dropMedia(ctx) {
  const paths = [files.audio, files.video].map(name => join(ctx.workspace, name));
  const cdp = await ctx.page.context().newCDPSession(ctx.page);
  try {
    const box = await mainInput(ctx.page).boundingBox();
    check(box?.width > 0 && box.height > 0, '拖入目标未出现在正式输入器');
    const data = { items: [], files: paths, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, data, x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
  } finally { await cdp.detach(); }
}

function turnFor(page, tag) {
  return page.locator('.stream-turn').filter({ has: page.locator('.stream-user').filter({ hasText: tag }) });
}

async function journal(ctx, session) {
  const path = await sessionFile(ctx, session);
  const rows = (await readFile(path, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const messages = rows.flatMap(row => row.type === 'message' ? [row.message] : []);
  return { path, messages };
}

async function confirmRead(ctx, session, target, row) {
  const request = row.request;
  const toolId = request.meta?.toolCallId;
  const pending = () => session.rows().filter(value => value.kind === 'ui_request' && !value.request.fireAndForget);
  const correlate = () => {
    ctx.observe();
    const started = session.events('tool_start');
    check(!isProviderSafety(request) && request.method === 'select' && request.meta?.approval === true &&
      request.meta.toolName === 'read' && !request.meta.subagent && request.meta.target === target &&
      resolve(request.meta.cwd ?? '').toLowerCase() === resolve(ctx.workspace).toLowerCase() &&
      started.length === 1 && started[0].toolName === 'read' && started[0].toolCallId === toolId &&
      started[0].payload?.read?.source === 'local' && !session.events('tool_end').length && pending().length === 1 && pending()[0] === row,
    '未精确匹配隔离会话文件的 Read 审批；未答复');
  };
  correlate();
  const card = ctx.page.locator('.qa-card[data-prompt=approval]');
  await card.waitFor();
  await chooseApproval(card, request, 'once');
  const selected = await ctx.page.evaluate(id => window.ompDesktop.host.listTabs().then(tabs => tabs.find(tab => tab.tabId === id)), session.id);
  check(selected?.runtimeEpoch === row.runtimeEpoch && await current(ctx.page).getAttribute('data-session-row') === session.id,
    '审批的标签页或运行纪元已变化；未答复');
  correlate();
  await card.locator('.qa-commit').click();
  return toolId;
}

async function showReceipts(ctx, turn, stage, vision) {
  const row = turn.getByLabel('已发送的附件');
  await row.waitFor();
  check(await row.locator('[data-input-asset]').count() === kinds.length, '实际已发送附件数量不符');
  const titles = [];
  for (const kind of kinds) {
    const part = row.locator(`[data-input-asset=${kind}]`);
    const mode = vision && kind === 'image' ? '原生媒体' : vision && kind === 'video' ? '媒体预览' : '仅发送引用';
    check((await part.innerText()).includes(mode), '已发送回执误报了原件、预览或引用');
    const title = await part.getAttribute('title');
    check(Boolean((kind === 'paste' ? pasteUrl : mediaUrl(kind)).test(title ?? '')), '回执没有同一会话的有效原件引用');
    titles.push(title);
  }
  await row.scrollIntoViewIfNeeded();
  await ctx.shot(stage);
  return titles;
}

async function run(ctx) {
  ctx.phase('正式输入器接收 HTML 位图、真实拖放与长文本');
  const { page, marks } = ctx;
  // 只核对隔离回环已公布的模型能力，不以出站结果反推模型是否本该接收图片。
  const relayCatalog = JSON.parse(await readFile(join(ctx.agent, 'models.yml'), 'utf8'));
  const declared = relayCatalog.providers[ctx.provider]?.models.find(model => model.id === ctx.model);
  check(Array.isArray(declared?.input), '隔离模型目录未声明输入能力');
  const vision = declared.input.includes('image');
  check(vision === (ctx.report.name === 'input-vision'), '场景没有声明要核验的模型输入能力');
  await pane(ctx);
  await preference(page, 'mode', 'followUp');
  const quiet = networkSnapshot(ctx);
  const input = mainInput(page);
  const tag = `S2媒体-${marks.turn}`;
  const next = `S2待发-${marks.follow}`;
  await input.fill(`${tag}\n这是隔离验收。只实际调用一次 read，path 为本条消息指定的完整 local://paste- 开头的 .md 文件，不能添加选择器或读取其他文件。不要尝试以工具打开其他附件。读回末行的随机标记。如果第一张真正收到的图片存在，如实给出主色的标准中文颜色名；只有路径而没收到图片时写「未见图片」。最后答两行：第一行随机标记，第二行以「图色：」开头。\n`);
  await input.press('End');
  const pixel = await readFile(join(ctx.workspace, files.image));
  await paste(input, { 'text/html': `<p>HTML图片夹具</p><img alt="画面" src="data:image/png;base64,${pixel.toString('base64')}">` });
  const row = page.locator('[data-input-attachments]');
  await row.locator('[data-input-asset=image]').waitFor();
  await observed(ctx, async () => (await input.inputValue()).includes('HTML图片夹具'), 'HTML 非图片文字没有随富文本进入正式输入器');
  await dropMedia(ctx);
  await row.locator('[data-input-asset=audio]').waitFor();
  await row.locator('[data-input-asset=video]').waitFor();
  await paste(input, { 'text/plain': pasteBody(ctx) });
  // 达到默认行数阈值时菜单由粘贴动作自动打开，不再点击模态背景中的触发器。
  const menu = page.locator('[data-input-paste-menu]');
  await menu.getByRole('menuitem', { name: '保存为会话文件', exact: true }).click();
  await row.locator('[data-input-asset=paste][data-input-mode=file]').waitFor();
  await menu.waitFor({ state: 'hidden' });
  quiet();
  await ctx.shot('input-media-draft');

  ctx.phase('实际模型轮、精确读取审批与独立排队');
  const offset = ctx.win.events.length;
  await page.locator('#welcomeSendBtn, #sendChatBtn').click();
  const id = await observed(ctx, () => current(page).getAttribute('data-session-row'), '发送没有登记真实会话');
  const rows = () => ctx.win.events.slice(offset).filter(value => value.tabId === id);
  const events = type => rows().filter(value => value.kind === 'session_event' && value.event.type === type).map(value => value.event);
  const session = { id, rows, events };
  const request = await observed(ctx, () => ctx.requests[0], '没有观察到出站媒体计数');
  const wire = request.inputMedia;
  check(wire && wire.images === (vision ? 2 : 0) && wire.audios === 0 && wire.videos === 0 &&
    wire.local?.image === 1 && wire.local.audio === 1 && wire.local.video === 1 && wire.local.paste === 1 &&
    request.user.includes('turn') && !request.all.includes('pasted'), '首轮媒体线上形态不符，或会话文件原文提前出站');
  const waiting = await observed(ctx, () => rows().find(value => value.kind === 'ui_request' && !value.request.fireAndForget) ??
    (events('agent_end').length && 'ended'), '模型未停驻在读取审批');
  check(waiting !== 'ended', '模型没有请求真实会话文件的 Read 审批');
  const live = await journal(ctx, session);
  const authored = live.messages.find(message => message.role === 'user' && userText(message).includes(tag));
  const saved = userText(authored).match(pasteUrl)?.[1];
  check(saved && await readFile(join(live.path.slice(0, -6), 'local', saved), 'utf8') === pasteBody(ctx),
    '实际会话 local:// 文件未保留完整粘贴原文');

  await input.fill(`${next}\n不调用工具，只回「队列已接收」。\n`);
  await paste(input, { 'text/plain': queueBody(ctx) });
  await row.locator('[data-input-asset=paste]').waitFor();
  await page.locator('#sendChatBtn[data-action=followUp]').click();
  await page.locator('#dockQueue .dk-preview').filter({ hasText: next }).waitFor();
  check(!ctx.requests.some(trace => trace.user.includes('follow')), '排队附件在首轮结束前已出站');
  const toolId = await confirmRead(ctx, session, `local://${saved}`, waiting);
  await observed(ctx, () => events('agent_end').length >= 2, '真实读取和排队轮未结算');
  const firstTurn = turnFor(page, tag);
  const queueTurn = turnFor(page, next);
  const answer = firstTurn.locator('.stream-prose');
  await answer.getByText(marks.pasted, { exact: false }).last().waitFor();
  const expected = vision ? /图色[：:]\s*绿色/ : /图色[：:]\s*未见图片/;
  check(expected.test(await answer.allTextContents().then(values => values.join('\n'))), '真实模型结果与线上收到的图片或引用不一致');
  await queueTurn.locator('.stream-prose').getByText('队列已接收', { exact: false }).last().waitFor();
  await queueTurn.getByLabel('已发送的附件').locator('[data-input-asset=paste]').waitFor();
  const firstWires = ctx.requests.filter(trace => !trace.user.includes('follow'));
  const queueWires = ctx.requests.filter(trace => trace.user.includes('follow'));
  check(firstWires.length === 2 && queueWires.length === 1 && ctx.requests.every(trace => trace.http === 200 && trace.dispatchedAt) &&
    firstWires[1].all.includes('pasted') && !firstWires.some(trace => trace.all.includes('queued')) &&
    queueWires[0].user.includes('queued') && queueWires[0].dispatchedAt >= firstWires[1].headersAt,
    '真实出站没有区分已读取的会话文件、首轮与排队快照');

  const titles = await showReceipts(ctx, firstTurn, 'input-media-hot', vision);
  const complete = await journal(ctx, session);
  const result = complete.messages.find(message => message.role === 'toolResult' && message.toolCallId === toolId);
  check(!result?.isError && userText(result).includes(marks.pasted), 'SDK 历史的实际 Read 返回没有独立验证模型答案');
  for (const [kind, title] of kinds.slice(0, 3).map((kind, i) => [kind, titles[i]])) {
    const blob = title.match(mediaUrl(kind))?.[1];
    check(blob && (await readFile(join(complete.path.slice(0, -6), 'local', blob))).equals(await readFile(join(ctx.workspace, files[kind]))),
      '会话媒体原件未按字节完整保留');
  }
  ctx.passed('HTML 图片、原件持久化、实际出站、长文本 Read 与独立排队已经交叉核实', {
    images: wire.images, audioReferences: wire.local.audio, videoReferences: wire.local.video, pasteReferences: wire.local.paste,
  });

  ctx.phase('冷重开与无出站回看');
  const reopened = await cold(ctx, tag, complete.path);
  const coldTitles = await showReceipts(ctx, reopened.turn, 'input-media-cold', vision);
  check(titles.every((value, i) => value === coldTitles[i]), '冷回看更改了原轮的附件回执或原件引用');
  await reopened.unchanged();
  ctx.passed('离屏冷回看保持附件引用，未启动 Worker、未请求模型也未改写历史');
}

const media = { marks: ['turn', 'pasted', 'follow', 'queued'], budget: 4, inputMedia: 'text',
  prepare(ctx) {
    fixture(ctx, files.image, ['-f', 'lavfi', '-i', 'color=c=lime:s=240x160', '-frames:v', '1', '-update', '1']);
    fixture(ctx, files.audio, ['-f', 'lavfi', '-i', 'sine=frequency=540:duration=1', '-c:a', 'pcm_s16le']);
    fixture(ctx, files.video, ['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=12:d=2', '-c:v', 'mpeg4']);
  }, run,
};

export const scenarios = {
  'input-media': media,
  'input-vision': { ...media, inputMedia: 'vision', model: process.env.OMP_S2_VISION_MODEL ?? 'cn:kimi-k3.1-pro' },
};
