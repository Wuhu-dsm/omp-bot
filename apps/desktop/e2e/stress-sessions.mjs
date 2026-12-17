/** 所有提示与切换由实窗触发；逐轮对照模型请求、Worker 事件、界面及独立 JSONL。 */
import assert from 'node:assert/strict';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isUnexpectedNotice, send, settled } from './desktop.mjs';

const contentText = value => typeof value === 'string' ? value
  : (value ?? []).filter(block => block.type === 'text').map(block => block.text).join('');
const latestSelector = '.stream-turn[data-latest][data-stage=done]';
const msSince = started => Math.round(performance.now() - started);

/** 只读取真实进程池快照，不触碰内核的空闲计时。 */
export function readTabs(page) {
  return page.evaluate(() => window.ompDesktop.host.listTabs());
}

/** 停机期间可能短暂保留 ready 状态但 PID 已移交；读取实际停机完成后的快照。 */
export async function stableTabs(page) {
  const deadline = performance.now() + 8000;
  for (;;) {
    const tabs = await readTabs(page);
    if (tabs.every(t => t.status !== 'starting' && !(t.status === 'ready' && !t.pid))) return tabs;
    assert.ok(performance.now() < deadline, '进程转换没有完成');
    await delay(40);
  }
}

/** 不发送信号；只有操作系统确认 PID 不存在才算回收。 */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

/** 建立每个临时会话的期望账本，不从被测端反推期望文本。 */
export function sessionRounds(win, stub, agent, workspace, runId, report) {
  const { page, events, pids } = win;
  const sessions = [];
  const released = new Set();
  const prefix = `压测标记${runId}`;
  const routedText = new RegExp(`^${prefix}会(\\d+)轮`);
  const current = page.locator('[data-session-row][aria-current=true]');
  let auditedEvents = 0;
  let sessionsRoot;

  function create() {
    const session = { number: sessions.length + 1, messages: [], id: undefined, path: undefined, pid: null };
    sessions.push(session);
    return session;
  }

  async function open(session) {
    const started = performance.now();
    const selector = `[data-session-row=${JSON.stringify(session.id)}]`;
    await page.locator(selector).click();
    await page.locator(`${selector}[aria-current=true]`).waitFor();
    await page.locator('#chatInput').waitFor();
    return msSince(started);
  }

  async function auditProcesses(tabs) {
    const active = tabs.filter(t => t.pid !== null);
    const expected = new Set(active.map(t => t.pid));
    assert.equal(expected.size, active.length, '两个会话共享 Worker PID');
    assert.ok(tabs.every(t => t.status === 'ready' ? t.pid > 0 : t.status === 'asleep' && t.pid === null),
      '发现非预期 Worker 状态');
    for (const pid of expected) {
      assert.ok(pidAlive(pid), `活动 Worker ${pid} 已退出`);
      assert.ok(pids.has(pid), `缺少 Worker ${pid} 的启动事件`);
      released.delete(pid);
    }
    // 已证实 ESRCH 的实例不再属于退出时待查的 PID，Windows 可把同号分配给无关进程。
    // 若本窗口又启动了同号内核，真实 tab_status 会重新加入 pids。
    for (const pid of pids) {
      if (expected.has(pid)) continue;
      assert.ok(!pidAlive(pid), `残留 Worker ${pid}`);
      released.add(pid);
      pids.delete(pid);
    }
    for (; auditedEvents < events.length; auditedEvents++) {
      const record = events[auditedEvents];
      assert.notEqual(record.kind, 'tab_crashed', '收到 Worker 异常退出事件');
      if (record.kind !== 'session_event') continue;
      const { event } = record;
      const text = event.type === 'message_end' ? event.payload?.text : event.deltaKind === 'text' ? event.delta : '';
      const marker = typeof text === 'string' && routedText.exec(text);
      if (marker) assert.equal(record.tabId, sessions[Number(marker[1]) - 1]?.id, 'Worker 事件标记与会话路由不符');
    }
    return { active: [...expected], released: [...released] };
  }

  async function auditDisk() {
    const paths = new Set();
    for (const session of sessions) {
      if (!session.path) continue;
      const path = await realpath(session.path);
      sessionsRoot ??= await realpath(join(agent, 'sessions'));
      const target = relative(sessionsRoot, path);
      assert.ok(target && target !== '..' && !target.startsWith(`..${sep}`) && !isAbsolute(target), '会话落盘超出测试目录');
      assert.ok(!paths.has(path), '两个会话共享历史文件');
      paths.add(path);
      const entries = (await readFile(path, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
      const headers = entries.filter(entry => entry.type === 'session');
      assert.equal(headers.length, 1);
      assert.equal(resolve(headers[0].cwd), resolve(workspace));
      const messages = entries.filter(entry => entry.type === 'message').map(entry => entry.message)
        .filter(m => m.role === 'user' || m.role === 'assistant');
      assert.ok(!messages.some(m => m.stopReason === 'error' || m.stopReason === 'aborted'), '历史包含异常轮次');
      assert.deepEqual(messages.map(m => ({ role: m.role, text: contentText(m.content) })), session.messages,
        `会话 ${session.number} 的 JSONL 缺失、重复、乱序或串话`);
    }
    return paths.size;
  }

  async function begin(session, gate) {
    const existing = Boolean(session.id);
    let switchMs;
    if (existing) switchMs = await open(session);
    else {
      await page.locator('#newChatBtn').click();
      await page.locator('#welcomeInput').waitFor();
    }
    const index = session.messages.length / 2 + 1;
    const token = `${prefix}会${session.number}轮${index}`;
    const prompt = `${token}提问`;
    const parts = [`${token}答复`, '已完成校验'];
    const reply = parts.join('');
    assert.equal(stub.queue.length, 0, '上一条模型步骤仍未消费');
    const callIndex = stub.calls.length;
    const eventIndex = events.length;
    const started = performance.now();
    stub.queue.push({ parts, waitFor: gate });
    await send(page, prompt);
    await current.waitFor();
    const id = await current.getAttribute('data-session-row');
    assert.ok(id);
    if (existing) assert.equal(id, session.id, '提示词发往了错误的当前会话');
    else {
      assert.ok(!sessions.some(item => item.id === id), '新会话复用了已有会话 ID');
      session.id = id;
    }
    // 先确认 A 已消费自己的响应步骤，再允许 B 发送；流式阻塞不影响请求归属。
    while (stub.calls.length === callIndex && performance.now() - started < 12_000) await delay(20);
    assert.equal(stub.calls.length, callIndex + 1, '一次提交未对应一次模型请求');
    const request = stub.calls[callIndex];
    // SDK 给首条用户消息附加日期和工作目录。仅移除这一个固定元数据块，仍逐字核对所有会话消息。
    const dialogue = request.messages.filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => {
        const text = contentText(m.content);
        return { role: m.role, text: m.role === 'user'
          ? text.replace(/^<system-reminder>\s*Today: \d{4}-\d\d-\d\d; current working directory: [^\n]*\s*<\/system-reminder>\s*/, '') : text };
      });
    assert.deepEqual(dialogue.at(-1), { role: 'user', text: prompt });
    assert.deepEqual(dialogue.filter(m => m.text.includes(prefix)), [...session.messages, { role: 'user', text: prompt }],
      `会话 ${session.number} 的模型上下文缺失、重复、乱序或串话`);
    return { session, index, prompt, reply, eventIndex, started, switchMs, requestMs: msSince(started) };
  }

  async function finish(round) {
    const { session, index, prompt, reply, eventIndex, started, switchMs, requestMs } = round;
    assert.equal(await current.getAttribute('data-session-row'), session.id);
    await settled(page, reply, 12_000);
    const responseMs = msSince(started);
    const latest = page.locator(latestSelector);
    assert.deepEqual(await latest.locator('.stream-user').allTextContents(), [prompt]);
    assert.deepEqual(await latest.locator('.stream-prose').allTextContents(), [reply]);
    assert.equal(await latest.locator('.stream-error').count(), 0);
    assert.equal(await page.locator('.desktop-message[data-type=error]').count(), 0);
    const tabs = await stableTabs(page);
    const tab = tabs.find(t => t.tabId === session.id);
    assert.ok(tab?.status === 'ready' && tab.pid > 0 && tab.sessionPath && !tab.isStreaming, '终态没有独立的活跃落盘会话');
    if (session.path) assert.equal(tab.sessionPath, session.path, '同一会话续写到了另一个文件');
    const lifecycle = events.slice(eventIndex).filter(e => e.tabId === session.id && e.kind === 'session_event');
    assert.ok(lifecycle.every(e => e.runtimeEpoch === tab.runtimeEpoch), '正文来自陈旧纪元');
    const payloads = lifecycle.map(e => e.event);
    assert.equal(payloads.filter(e => e.type === 'agent_start').length, 1);
    assert.equal(payloads.filter(e => e.type === 'agent_end').length, 1);
    assert.ok(!payloads.some(e => e.payload?.error || e.isError || isUnexpectedNotice(e, 'localtest', 'offline-chat') || e.type === 'tool_start'));
    const chunks = payloads.filter(e => e.deltaKind === 'text').map(e => e.delta);
    assert.ok(chunks.length >= 2, '没有收到实际流式增量');
    assert.equal(chunks.join(''), reply, 'Worker 增量串话或丢失');
    assert.deepEqual(payloads.filter(e => e.type === 'message_end' && e.role === 'assistant').map(e => e.payload.text), [reply]);
    session.path = tab.sessionPath;
    session.pid = tab.pid;
    session.messages.push({ role: 'user', text: prompt }, { role: 'assistant', text: reply });
    const isolatedFiles = await auditDisk();
    const processes = await auditProcesses(tabs);
    report.rounds.push({ session: session.number, index, prompt, reply, switchMs, requestMs, responseMs, chunks: chunks.length,
      atMs: Math.round(performance.now() - report.started), pid: tab.pid, epoch: tab.runtimeEpoch, isolatedFiles, ...processes });
    return tab;
  }

  async function one(session) { return finish(await begin(session)); }
  return { create, open, begin, finish, one, auditDisk, auditProcesses };
}
