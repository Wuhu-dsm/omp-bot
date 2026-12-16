/** 默认只展示题面；--live 才会打开离屏生产窗口、使用本机模型并生成独立证据。 */
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send } from './desktop.mjs';
import { LiveCheckError, requireCheck as check } from './live-tools-cases.mjs';
import { chooseApproval, chooseSettings, fillAsk, openCold } from './live-tools-view.mjs';
import { beginEdit, editor, latest, tabs } from './message-edit-ui.mjs';
import { scenarios } from './prompt-cases.mjs';

const provider = process.env.OMP_M0_PROVIDER || 'workbuddy';
const model = process.env.OMP_M0_MODEL_ID || 'cn:deepseek-v4-flash';
const timeout = 120000;
const requests = events => events.filter(e => e.kind === 'ui_request' && !e.request.fireAndForget);
const eventsOf = (events, type) => events.filter(e => e.event?.type === type);
const tool = step => step.read ? 'read' : step.write ? 'write' : step.ask ? 'ask' : undefined;

function list(group) {
  console.log(`\n## ${group.id} · ${group.title}`);
  for (const [file, text] of Object.entries(group.files)) console.log(`\n准备 ${file}：\n${text}`);
  for (const [i, step] of group.turns.entries()) {
    if (step.reopen) console.log(`\n退出应用，把 ${step.reopen.file} 替换为「${step.reopen.replacement.trim()}」，重开后搜索「${step.reopen.query}」进入原会话。`);
    console.log(`\n${i + 1}. ${step.edit ? '编辑上一条消息并重发' : '发送'}：\n${step.prompt}`);
    if (step.ask) console.log(`提问卡填写：${step.ask.answer}`);
    if (step.write?.deny) console.log(`拒绝并填写：${step.write.deny}`);
    else if (step.write || step.read) console.log(`核对目标后仅允许这一次：${step.read ?? step.write.file}`);
  }
}

async function checkDisk(workspace, files) {
  const entries = await readdir(workspace);
  check(entries.length === Object.keys(files).length && entries.every(name => Object.hasOwn(files, name)), '工作区增删了非预期文件');
  for (const file of entries) check(await readFile(join(workspace, file), 'utf8') === files[file], '磁盘内容与预期不符');
}

async function currentTab(page, state) {
  const rows = await tabs(page);
  const tab = rows[0];
  check(rows.length === 1 && tab.cwd === state.workspace && tab.sessionPath?.startsWith(join(state.agent, 'sessions') + sep)
    && (!state.path || state.path === tab.sessionPath), '工作区或原会话路径不符');
  state.path = tab.sessionPath;
  return tab;
}

// 控件经渲染器提交，旁路事件经 Playwright 异步传递；只等待本次发送产生的事件。
async function observed(win, offset, predicate) {
  const deadline = Date.now() + 5000;
  do {
    const events = win.events.slice(offset);
    for (const { kind, event } of events) {
      check(kind !== 'tab_crashed', '内核崩溃');
      check(!event?.payload?.error, '内核返回模型错误');
      if (event?.type !== 'notice') continue;
      // 原生档位探测在结算时更新当前模型的选择器；重试和普通告警没有 modelUpdate。
      check(event.modelUpdate?.provider === provider && event.modelUpdate.id === model, '模型重试、其他通知或非当前模型的能力更新');
    }
    if (predicate(events)) return events;
    await delay(25);
  } while (Date.now() < deadline);
  throw new LiveCheckError('页面与内核事件未同步到达预期阶段');
}

/** 审批前校验实际请求、工具参数和磁盘。普通表单只接受该题的单个文本框。 */
async function handleCard(win, offset, state, step, shot) {
  const events = await observed(win, offset, rows => requests(rows).length && eventsOf(rows, 'tool_start').length);
  const [envelope] = requests(events);
  const [start] = eventsOf(events, 'tool_start');
  const { request } = envelope;
  const { meta } = request;
  const tab = await currentTab(win.page, state);
  const card = win.page.locator('.qa-card');
  const expected = tool(step);
  check(expected && start.event.toolName === expected && [envelope, start].every(e => e.tabId === tab.tabId && e.runtimeEpoch === tab.runtimeEpoch)
    && !meta?.safetyChecks && !/provider safety checks|供应商安全检查/i.test(`${request.title}\n${request.message}`), '不是预期会话的普通交互，未提交');
  const commit = await card.locator('.qa-commit').elementHandle();
  try {
    if (step.ask) {
      const question = meta?.questions?.[0];
      check(request.method === 'form' && meta.questions.length === 1 && question.custom && !question.multi && !question.options.length
        && step.ask.question.test(question.title) && await card.getAttribute('data-prompt') === 'ask', '不是预期的单题自由文本卡');
      await fillAsk(card, { ...step.ask, question: question.title });
    } else {
      const file = step.read ?? step.write.file;
      const args = start.event.payload;
      check(request.method === 'select' && meta?.approval && !meta.command && meta.cwd === state.workspace && meta.toolName === expected
        && meta.toolCallId === start.event.toolCallId, '审批工作区或调用不符');
      // Read 可在同一目标后加 :raw 读取原文；不接受目录、批量选择器或其他文件。
      const targets = [file, `.${sep}${file}`, join(state.workspace, file)];
      const matches = path => typeof path === 'string' && targets.includes(
        (step.read ? path.replace(/:raw$/, '') : path).replaceAll('/', sep));
      check(matches(args.path), '工具参数超出指定文件');
      check(matches(meta.target), '审批目标不符');
      check(await card.getAttribute('data-prompt') === 'approval' && (await card.innerText()).includes(file), '审批卡未显示指定文件');
      if (step.read) {
        check(args.read?.source === 'file' && matches(args.read.target) && Object.keys(args).every(k => ['path', 'read'].includes(k)), '非普通文件读取');
      } else {
        check(Object.keys(args).every(k => ['path', 'content'].includes(k)) && typeof args.content === 'string'
          && args.content.replaceAll('\r\n', '\n').replace(/\n$/, '') === step.write.content, '准备写入的正文不符，未提交');
      }
      await chooseApproval(card, request, step.write?.deny ? 'deny' : 'once');
      if (step.write?.deny) await card.locator('.qa-write textarea').fill(step.write.deny);
    }
    await checkDisk(state.workspace, state.files);
    await shot('request');
    const current = win.events.slice(offset);
    check(requests(current).length === 1 && requests(current)[0] === envelope && eventsOf(current, 'tool_start').length === 1
      && !eventsOf(current, 'tool_end').length, '交互提交前队首已改变或已执行');
    await commit.click();
  } finally { await commit.dispose(); }
  await card.waitFor({ state: 'hidden' });
}

async function verifyTool(events, step, turn, state) {
  const expected = tool(step);
  const starts = eventsOf(events, 'tool_start');
  const ends = eventsOf(events, 'tool_end');
  check([starts, ends, requests(events)].every(rows => rows.length === (expected ? 1 : 0)), '工具或交互次数与任务边界不符');
  if (!expected) return;
  const start = starts[0].event;
  const end = ends[0].event;
  check(end.toolCallId === start.toolCallId && end.toolName === expected && start.toolName === expected, '工具终态不属于当前调用');
  const { payload } = end;
  if (step.write?.deny) {
    check(end.isError && payload?.denied && !payload.snapshot && !await turn.locator('.tool-row').count(), '拒绝后仍显示执行结果');
    await turn.locator('.dk-result summary').filter({ hasText: step.write.deny }).waitFor();
    return;
  }
  check(!end.isError && !payload?.denied, '工具没有成功执行');
  if (step.ask) {
    check(payload.text?.includes(step.ask.answer) && (await turn.locator('.stream-answers dd').innerText()).trim() === step.ask.answer, '问答回传或回显不符');
  } else {
    const file = step.read ?? step.write.file;
    if (step.write) state.files[file] = start.payload.content;
    check(payload.snapshot?.path === join(state.workspace, file) && payload.snapshot.text === state.files[file], '工具快照与临时文件不符');
    await turn.locator('.dk-result summary').filter({ hasText: /已允许本次操作|仅允许这一次/ }).waitFor();
  }
}

/** 用实际视图判题；活动历史另行核对改发、前文、模型身份和落盘。 */
async function exercise(win, state, step, record, shot) {
  const { page } = win;
  const offset = win.events.length;
  record.phase = '提交';
  if (step.edit) {
    await beginEdit(page.locator(`${latest} .user-message`));
    const field = editor(page);
    check(await field.inputValue() === state.prompts.pop(), '编辑的不是上一个请求');
    await field.fill(step.prompt);
    await field.press('Enter');
  } else await send(page, step.prompt);
  state.prompts.push(step.prompt);
  const turn = page.locator(`${latest}[data-stage=done]`).filter({ has: page.locator('.stream-user').filter({ hasText: step.prompt }) });
  const card = page.locator('.qa-card');
  record.phase = '等待回复或交互';
  await card.or(turn).first().waitFor({ timeout });
  if (await card.isVisible()) {
    record.phase = '交互';
    try { await handleCard(win, offset, state, step, shot); }
    catch (error) {
      if (error instanceof LiveCheckError && await card.isVisible()) await shot('blocked');
      throw error;
    }
    record.phase = '交互后结算';
    await card.or(turn).first().waitFor({ timeout });
    check(!await card.isVisible(), '出现额外请求，未提交');
  }
  record.phase = '桌面结算';
  await page.locator('#sendChatBtn[data-action=send]').waitFor();
  const events = await observed(win, offset, rows => eventsOf(rows, 'agent_end').length);
  record.modelUpdates = eventsOf(events, 'notice').length;
  check(eventsOf(events, 'agent_start').length === 1 && eventsOf(events, 'agent_end').length === 1
    && !await turn.locator('.stream-error').count(), '没有唯一正常整轮结算');
  const tab = await currentTab(page, state);
  check(!tab.isStreaming && win.pids.has(tab.pid), '未观测到本轮实际内核或仍在生成');
  await shot('done');
  record.phase = '工具与磁盘';
  await verifyTool(events, step, turn, state);
  await checkDisk(state.workspace, state.files);
  record.phase = '活动历史';
  const history = await page.evaluate(path => window.ompDesktop.cold.readTranscript(path), state.path);
  const users = history.filter(row => row.role === 'user');
  check(users.length === state.prompts.length && users.every((row, i) => row.text === state.prompts[i]), '活动路径丢失前文、重复追加或保留了旧请求');
  const last = history.at(-1);
  check(last?.role === 'assistant' && last.modelId === model && last.provider === provider && !last.outcome, '实际模型、身份或落盘终态不符');
  record.phase = '助手答案';
  const prose = turn.locator('.stream-prose').last();
  await prose.waitFor();
  const code = prose.locator('pre code');
  step.check(await prose.innerText(), await code.count() === 1 ? await code.innerText() : undefined);
  record.phase = '通过';
}

async function run(group, output, result) {
  const root = await mkdtemp(join(tmpdir(), 'omp-prompt-'));
  const agent = join(root, 'agent');
  const workspace = join(root, '验收项目');
  const state = { agent, workspace, files: { ...group.files }, prompts: [] };
  let win;
  const launch = async () => {
    win = await openWindow(root, workspace, output);
    check(await win.app.evaluate(({ BrowserWindow }) => {
      const [w] = BrowserWindow.getAllWindows();
      return w.webContents.isPainting() && !w.isVisible() && !w.isFocused();
    }), '窗口未处于离屏状态');
  };
  try {
    const config = process.env.OMP_BOT_AGENT_DIR || join(homedir(), '.omp', 'agent');
    await Promise.all([workspace, agent, join(root, 'natives')].map(dir => mkdir(dir)));
    for (const file of ['models.yml', 'models.db']) await copyFile(join(config, file), join(agent, file));
    for (const [file, text] of Object.entries(state.files)) await writeFile(join(workspace, file), text);
    await launch();
    await chooseSettings(win.page, provider, model);
    for (const [index, step] of group.turns.entries()) {
      const record = result.turns[index];
      const start = performance.now();
      const shot = async name => {
        const text = await win.page.locator('body').innerText();
        check(!/[a-z]:[\\/]Users[\\/]|Bearer\s+\S+|api[_-]?key\s*[:=]/i.test(text), '画面包含本机用户路径或凭据，未截图');
        const stem = `${group.id}-${index + 1}-${name}`;
        await win.shot(stem);
        result.screenshots.push(`${stem}.png`);
      };
      if (step.reopen) {
        record.phase = '冷重开';
        await win.close();
        win = undefined;
        const original = await readFile(state.path, 'utf8');
        const { file, replacement, query } = step.reopen;
        state.files[file] = replacement;
        await writeFile(join(workspace, file), replacement);
        await launch();
        await openCold(win.page, { tag: query });
        const cold = win.page.locator(`${latest} .stream-prose`).last();
        await cold.waitFor();
        group.turns[index - 1].check(await cold.innerText());
        check(!(await tabs(win.page)).length && !win.pids.size && !eventsOf(win.events, 'tool_start').length && !requests(win.events).length
          && await readFile(state.path, 'utf8') === original, '冷读创建内核、重放或改写会话');
        await shot('cold');
      }
      await exercise(win, state, step, record, shot);
      record.elapsedMs = Math.round(performance.now() - start);
      console.log(`${group.id}-${index + 1} 通过`);
    }
    await win.close();
    win = undefined;
    await checkDisk(workspace, state.files);
    result.passed = true;
  } finally {
    try { if (win && !win.page.isClosed()) await win.app.close(); }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
  }
}

async function live(groups) {
  const output = resolve(import.meta.dirname, '../../../out/desktop-prompts', randomBytes(6).toString('hex'));
  await mkdir(output, { recursive: true });
  console.log(`真实模型：${provider}/${model}，证据：${output}`);
  const proof = { provider, model, groups: [], passed: false };
  for (const group of groups) {
    // 留存本次随机题面，失败时也能原样手工复现；不写入模型请求或会话日志。
    const turns = group.turns.map(({ prompt, edit, reopen, ask, write }) => ({
      phase: '未执行', prompt, edit, reopen, answer: ask?.answer, deny: write?.deny,
    }));
    const result = { id: group.id, files: group.files, passed: false, turns, screenshots: [] };
    proof.groups.push(result);
    try { await run(group, output, result); }
    catch (error) {
      const location = error.stack?.match(/prompt-scenarios\.mjs:\d+/)?.[0];
      const reason = error instanceof LiveCheckError ? error.message : error.name === 'TimeoutError' ? '等待窗口超时' : error.code ?? error.name;
      result.failure = { reason, location };
      console.error(`${group.id} 未通过：${reason}（${location}）`);
      process.exitCode = 1;
    }
  }
  proof.passed = proof.groups.every(group => group.passed);
  await writeFile(join(output, 'result.json'), JSON.stringify(proof, null, 2));
}

const args = process.argv.slice(2);
const names = args.filter(arg => arg !== '--live');
const selected = scenarios.map(make => make()).filter(group => !names.length || names.includes(group.id));
check(names.every(name => selected.some(group => group.id === name)), '未知场景；不带参数查看题面');
if (args.includes('--live')) await live(selected);
else selected.forEach(list);
