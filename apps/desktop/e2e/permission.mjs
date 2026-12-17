/** 审批验收仅替换模型端点，每次授权都经正式窗口、Worker 和 SDK 执行。 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const menu = '.cp-menu-permissions';
const approval = '.qa-card[data-prompt=approval]';
const deny = /^拒绝$/;
const sessionGrant = /^本次会话中始终允许/;
const alwaysGrant = /^始终允许/;
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/permission');
const write = (path, content) => ({ tool: 'write', args: { path, content } });
const bash = (value) => ({ tool: 'bash', args: { command: `printf '${value}\\n'` } });

async function chooseMode(page, value) {
  await page.locator('#permissionTrigger').click();
  await page.locator(`${menu} [data-choice="${value}"]`).click();
  await page.locator('#permissionTrigger .cp-label').filter({ hasText: value === 'yolo' ? /^免审批$/ : /^请求批准$/ }).waitFor();
}

async function verifyDefault(page) {
  await page.locator('#welcomeInput').waitFor();
  await page.locator('#permissionTrigger').click();
  const options = page.locator(`${menu} [data-choice]`);
  await options.first().waitFor();
  assert.deepEqual(await options.evaluateAll(rows => rows.map(row => [
    row.dataset.choice, row.getAttribute('aria-pressed'), row.querySelector('.cp-label').firstChild.textContent,
  ])), [['always-ask-cached', 'false', '请求批准'], ['yolo', 'true', '免审批']]);
  await page.keyboard.press('Escape');
  await page.locator(menu).waitFor({ state: 'hidden' });
}

function option(card, text) {
  return card.locator('.qa-label').filter({ hasText: text });
}

/** 对照原型验证四行、目标、默认选中项和原位拒绝输入。 */
async function fourChoices(card, target) {
  assert.deepEqual(await card.locator('.qa-key').allTextContents(), ['1', '2', '3', '4']);
  assert.deepEqual(await card.locator('.qa-label').allTextContents(), [
    '仅允许这一次', `本次会话中始终允许 「${target}」`, `始终允许 「${target}」`, '拒绝',
  ]);
  assert.equal(await card.locator('[data-pick][aria-pressed=true]').getAttribute('data-pick'), '0');
  assert.equal(await card.locator('.qa-write textarea').getAttribute('placeholder'), '（告诉助手可以怎么做）');
  assert.ok(await card.locator('[data-dictate]').isVisible());
}

async function cardShot(card, name) {
  await card.screenshot({ path: join(output, `${name}.png`), scale: 'css', animations: 'disabled' });
}

async function approve(card, text) {
  if (text) await option(card, text).click();
  else await card.locator('[data-pick][aria-pressed=true] .qa-label').filter({ hasText: /^仅允许这一次$/ }).waitFor();
  await card.locator('.qa-commit').click();
}

/** 检查整轮结果、实际工具终态与授权回合，不能只信模型的最终文字。 */
function turnRunner({ page, events }, stub) {
  return async (message, steps, respond) => {
    const eventStart = events.length;
    const callStart = stub.calls.length;
    const end = `${message}已结束`;
    stub.queue.push(...steps, { parts: [end] });
    await send(page, message, 'button');
    if (respond) {
      const card = page.locator(approval);
      await card.waitFor();
      await respond(card);
    }
    await settled(page, end);
    const current = events.slice(eventStart);
    const requests = current.filter(e => e.kind === 'ui_request' && e.request.meta?.approval);
    assert.equal(requests.length, respond ? 1 : 0, `${message}：审批次数`);
    const finished = current.filter(e => e.kind === 'session_event' && e.event.type === 'tool_end');
    const tools = finished.map(e => e.event);
    assert.deepEqual(tools.map(event => event.toolName), steps.map(step => step.tool));
    const calls = stub.calls.slice(callStart);
    assert.equal(calls.length, steps.length + 1);
    assert.equal(stub.queue.length, 0);
    return { tools, tabId: finished[0].tabId, calls };
  };
}

function succeeded(tools) {
  assert.ok(tools.every(tool => tool.isError === false));
}

function refused(tools) {
  assert.equal(tools[0].isError, true);
  assert.deepEqual(tools[0].payload, { denied: true });
}

/** 展开已自动折叠的最新回合执行记录，便于验收审批回执与工具条目。 */
async function expandLatestProcess(page) {
  const toggle = page.locator('.stream-turn[data-latest] button.stream-duration[aria-expanded="false"]');
  if (await toggle.count()) await toggle.first().click();
}

/** 必须传入从欢迎页打开的独立窗口；磁盘与模型收到的工具结果都是真实证据。 */
export async function permissions(win, stub, workspace) {
  const { page, shot } = win;
  const run = turnRunner(win, stub);
  const token = randomBytes(8).toString('hex');
  const dir = await mkdtemp(join(workspace, '权限-'));
  const fixture = basename(dir);
  const file = `${fixture}/same.txt`;
  const outside = `${fixture}/outside.txt`;
  const read = path => readFile(join(workspace, path), 'utf8');
  try {
    await mkdir(join(dir, 'folder'));
    await verifyDefault(page);
    const initial = await run('验证默认免审批', [write(file, token), bash(token)]);
    succeeded(initial.tools);
    assert.equal(await read(file), token);
    assert.match(initial.tools[1].payload.text, new RegExp(token));
    const commandResult = initial.calls.at(-1).messages.findLast(message => message.role === 'tool');
    assert.match(JSON.stringify(commandResult.content), new RegExp(token));

    await chooseMode(page, 'always-ask-cached');
    const once = `单次-${token}`;
    succeeded((await run('首次询问仅允许这一次', [write(file, once)], async card => {
      await card.locator('.qa-message').filter({ hasText: `${fixture}/same.txt` }).waitFor();
      assert.equal(await read(file), token, '批准前不得写入');
      await approve(card);
    })).tools);
    assert.equal(await read(file), once);
    await expandLatestProcess(page);
    await page.locator('.stream-turn[data-latest] .dk-result summary').filter({ hasText: '已允许本次操作' }).waitFor();

    const granted = `目标授权-${token}`;
    succeeded((await run('单次授权后再询问并授权本会话目标', [write(file, granted)], async card => {
      assert.equal(await read(file), once);
      await fourChoices(card, file);
      assert.doesNotMatch(await card.innerText(), /目录的直接条目|Folder:|目录：/);
      await shot('scoped-approval');
      await card.locator('.qa-write textarea').fill('不应送出这段草稿');
      await approve(card, sessionGrant);
    })).tools);
    assert.equal(await read(file), granted);
    await expandLatestProcess(page);
    await page.locator('.stream-turn[data-latest] .dk-result summary').filter({ hasText: '已授权：本次会话中始终允许' }).waitFor();
    assert.doesNotMatch(JSON.stringify(stub.calls.at(-1).messages), /不应送出这段草稿/);

    const reused = `复用-${token}`;
    succeeded((await run('相同文件复用本会话授权', [write(file, reused)])).tools);
    assert.equal(await read(file), reused);
    refused((await run('同目录不同文件再询问并拒绝', [write(outside, token)], card => approve(card, deny))).tools);
    await assert.rejects(read(outside), { code: 'ENOENT' });
    await expandLatestProcess(page);
    await page.locator('.stream-turn[data-latest] .dk-result summary').filter({ hasText: '已拒绝' }).waitFor();
    assert.equal(await page.locator('.stream-turn[data-latest] .tool-row').count(), 0);
    await shot('denied');

    const first = `${fixture}/folder/first.txt`;
    const neighbor = `${fixture}/folder/neighbor.txt`;
    succeeded((await run('始终允许当前文件', [write(first, token)], card => approve(card, alwaysGrant))).tools);
    assert.equal(await read(first), token);
    refused((await run('相邻文件重新询问并跳过', [write(neighbor, token)], async card => {
      await card.locator('.qa-write textarea').fill('跳过时不能送出');
      await card.locator('[data-skip]').click();
    })).tools);
    assert.doesNotMatch(JSON.stringify(stub.calls.at(-1).messages), /跳过时不能送出/);
    await assert.rejects(read(neighbor), { code: 'ENOENT' });
    await expandLatestProcess(page);
    await page.locator('.stream-turn[data-latest] .dk-result summary').filter({ hasText: '已跳过' }).waitFor();

    const command = 'Get-ChildItem -Force';
    const hint = '请只读取项目说明文件，不要列出整个目录。';
    const denied = await run('列出工作区根目录', [{ tool: 'bash', intent: '列出工作区根目录', args: { command } }], async card => {
      await fourChoices(card, command);
      assert.equal(await card.locator('#dockTitle').innerText(), '允许列出工作区根目录？');
      assert.equal(await card.locator('.qa-code').innerText(), command);
      await page.mouse.move(10, 15);
      await cardShot(card, 'command-dark');
      await page.locator('#themeToggleBtn').click();
      await page.mouse.move(10, 15);
      await shot('command-light-full');
      await cardShot(card, 'command-light');
      const input = card.locator('.qa-write textarea');
      await input.click();
      assert.equal(await card.locator('[aria-pressed=true]').getAttribute('data-pick'), '3');
      await input.fill(hint);
      await cardShot(card, 'command-deny');
      await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(520, 620));
      await page.waitForFunction(() => innerWidth <= 520);
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth));
      await cardShot(card, 'command-narrow');
      await input.press('Enter');
    });
    refused(denied.tools);
    const denial = denied.calls.at(-1).messages.findLast(message => message.role === 'tool');
    assert.ok(JSON.stringify(denial.content).includes(hint), '拒绝说明没有随对应工具结果交给助手');
    await expandLatestProcess(page);
    await page.locator('.stream-turn[data-latest] .dk-result summary').filter({ hasText: hint }).waitFor();
    await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1392, 900));

    const temporary = `session-${token}`;
    const persistent = `persistent-${token}`;
    succeeded((await run('申请当前命令的会话授权', [bash(temporary)], card => approve(card, sessionGrant))).tools);
    const shellReuse = await run('本会话复用相同命令', [bash(temporary)]);
    succeeded(shellReuse.tools);
    assert.match(shellReuse.tools[0].payload.text, new RegExp(temporary));
    succeeded((await run('更换命令参数需重新询问并始终允许', [bash(persistent)], card => approve(card, alwaysGrant))).tools);
    refused((await run('长期授权后仍不能换参数', [bash(`other-${token}`)], card => approve(card, deny))).tools);

    await chooseMode(page, 'yolo');
    const restored = await run('切回免审批后执行原先拒绝的目标', [write(outside, token), bash(token)]);
    succeeded(restored.tools);
    assert.equal(await read(outside), token);
    assert.match(restored.tools[1].payload.text, new RegExp(token));

    await page.locator('#newChatBtn').click();
    await verifyDefault(page);
    await chooseMode(page, 'always-ask-cached');
    const isolated = await run('新会话不能复用上个会话授权', [write(file, token)], card => approve(card, deny));
    refused(isolated.tools);
    assert.notEqual(isolated.tabId, initial.tabId);
    assert.equal(await read(file), reused);
    refused((await run('新会话不能复用临时命令授权', [bash(temporary)], card => approve(card, deny))).tools);
    const replay = await run('新会话复用长期授权', [write(first, reused), bash(persistent)]);
    succeeded(replay.tools);
    assert.equal(await read(first), reused);
    assert.match(replay.tools[1].payload.text, new RegExp(persistent));
    return { defaultWithoutPrompt: true, onceNotCached: true, exactTarget: true, neighborIsolated: true,
      outOfScopeDenied: true, skipDenied: true, commandScope: true, switchApplied: true, sessionIsolated: true,
      persistentFile: true, persistentCommand: true, denialDelivered: true, changedChoiceDropsDraft: true };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 独立入口额外以真实 SDK 配置验证显式拒绝、显式询问与受限目录在免审批时仍生效。 */
async function explicitRules(win, stub, workspace) {
  const { page } = win;
  await chooseMode(page, 'yolo');
  const run = turnRunner(win, stub);
  const banned = await run('免审批不能覆盖显式拒绝', [{ tool: 'eval', args: { language: 'js', code: 'print(19 * 23)', title: '检查拒绝' } }]);
  assert.equal(banned.tools[0].isError, true);
  assert.match(banned.tools[0].payload.text, /blocked by user policy/);
  const perCall = async card => {
    assert.deepEqual(await card.locator('.qa-label').allTextContents(), ['仅允许这一次', '拒绝']);
    await approve(card);
  };
  const probe = { tool: 'read', args: { path: 'rule-probe.txt' } };
  const prompted = await run('免审批也遵守显式询问', [probe], perCall);
  succeeded(prompted.tools);
  assert.match(prompted.tools[0].payload.snapshot.text, /显式规则证据/);

  const file = '受限/guarded.txt';
  const restricted = await run('免审批也遵守受限目录', [write(file, '本次已允许')], perCall);
  succeeded(restricted.tools);
  refused((await run('受限目录下相同文件仍须再次确认', [write(file, '禁止覆盖')], card => approve(card, deny))).tools);
  assert.equal(await readFile(join(workspace, file), 'utf8'), '本次已允许');
  return { explicitDeny: true, explicitPrompt: true, restrictedFolder: true };
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'omp-permission-'));
  let stub;
  try {
    const agent = join(root, 'agent');
    const workspace = join(root, '验收项目');
    await Promise.all([agent, join(root, 'natives'), join(workspace, '受限'), output].map(dir => mkdir(dir, { recursive: true })));
    stub = await offlineProvider(agent);
    await writeFile(join(workspace, 'rule-probe.txt'), '显式规则证据');
    await appendFile(join(agent, 'config.yml'), `tools:\n  approval:\n    eval: deny\n    read: prompt\n  restrictedFolders:\n    - ${JSON.stringify(join(workspace, '受限'))}\n`);
    const win = await openWindow(root, workspace, output);
    try {
      const proof = { ...await permissions(win, stub, workspace), ...await explicitRules(win, stub, workspace) };
      const cache = await readFile(join(agent, 'approval-cache.db'));
      assert.ok(!cache.includes('persistent-'), '授权缓存不应保存原始命令');
      await win.close();
      await rm(join(output, 'failure.png'), { force: true });
      await writeFile(join(output, 'result.json'), JSON.stringify(proof, null, 2));
    } catch (error) {
      await win.failure(error);
    }
  } finally {
    stub?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
