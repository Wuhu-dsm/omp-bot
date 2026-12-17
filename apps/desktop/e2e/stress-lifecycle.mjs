/** 按生产默认池上限和真实时间验证并行请求、LRU 淘汰与巡检唤醒。 */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { pidAlive, readTabs, stableTabs } from './stress-sessions.mjs';

const capacity = 6;
const idleMs = 10 * 60_000;
const sweepMs = 60_000;
const pulseMs = 20_000;
const active = tabs => tabs.filter(t => t.status === 'ready');
const find = (tabs, session) => tabs.find(t => t.tabId === session.id);
const concise = t => ({ pid: t.pid, epoch: t.runtimeEpoch, status: t.status, idleSince: t.lastActiveAt });

function sleeping(win, before, after) {
  assert.equal(after.status, 'asleep');
  assert.equal(after.pid, null);
  assert.equal(after.runtimeEpoch, before.runtimeEpoch);
  assert.equal(after.sessionPath, before.sessionPath);
  assert.equal(after.lastActiveAt, before.lastActiveAt, '休眠前目标被意外激活');
  assert.ok(!pidAlive(before.pid), `已休眠内核 ${before.pid} 仍在运行`);
  assert.ok(win.events.some(e => e.kind === 'tab_status' && e.tabId === before.tabId
    && e.tab.runtimeEpoch === before.runtimeEpoch && e.tab.status === 'asleep'), '缺少真实休眠事件');
}

function awakened(win, before, after) {
  assert.ok(after.pid > 0 && after.pid !== before.pid && pidAlive(after.pid));
  assert.equal(after.runtimeEpoch, before.runtimeEpoch + 1);
  assert.equal(after.sessionPath, before.sessionPath);
  assert.ok(win.events.some(e => e.kind === 'tab_status' && e.tabId === before.tabId
    && e.tab.runtimeEpoch === after.runtimeEpoch && e.tab.status === 'starting'), '缺少真实唤醒事件');
}

/** 两个真实请求重叠；后台先完成，不夺取当前会话、输入焦点、草稿或选区。 */
async function overlap(win, driver, report) {
  const { page, shot } = win;
  const first = driver.create();
  const second = driver.create();
  const gateA = Promise.withResolvers();
  const gateB = Promise.withResolvers();
  try {
    const roundA = await driver.begin(first, gateA.promise);
    const input = page.locator('#chatInput');
    const draft = '前台保留专用草稿';
    await input.fill(draft);
    const roundB = await driver.begin(second, gateB.promise);
    const simultaneous = await stableTabs(page);
    const a = find(simultaneous, first);
    const b = find(simultaneous, second);
    assert.ok(a?.isStreaming && b?.isStreaming && a.pid !== b.pid, '两条请求没有在独立 Worker 内同时流式运行');
    const switchMs = await driver.open(first);
    assert.equal(await input.inputValue(), draft);
    await input.press('ControlOrMeta+a');
    await page.locator('#chatInput:focus').waitFor();
    await shot('concurrent', true);

    const releasedAt = performance.now();
    gateB.resolve();
    const arrived = await page.waitForFunction(async ({ first, second }) => {
      const tabs = await window.ompDesktop.host.listTabs();
      return tabs.find(t => t.tabId === first)?.isStreaming
        && tabs.find(t => t.tabId === second)?.isStreaming === false;
    }, { first: first.id, second: second.id }, { timeout: 12_000, polling: 100 });
    await arrived.dispose();
    const backgroundMs = Math.round(performance.now() - releasedAt);
    assert.deepEqual(await input.evaluate(el => ({ focused: document.activeElement === el, value: el.value,
      from: el.selectionStart, to: el.selectionEnd })), { focused: true, value: draft, from: 0, to: draft.length });
    assert.equal(await page.locator('.stream-turn[data-latest] .stream-user').textContent(), roundA.prompt);
    assert.equal(await page.locator('.stream-scroll').getByText(roundB.reply, { exact: true }).count(), 0);
    assert.equal(await page.locator('.stream-turn[data-latest][data-stage=work]').count(), 1);
    await driver.open(second);
    assert.equal(await input.inputValue(), '', '后台会话继承了前台草稿');
    await driver.finish(roundB);
    await driver.open(first);
    assert.equal(await input.inputValue(), draft);
    await input.fill('');
    gateA.resolve();
    await driver.finish(roundA);
    report.concurrent = { firstPid: a.pid, secondPid: b.pid, switchMs, backgroundMs,
      distinctWorkerStreams: true, foregroundDraftFocusAndSelectionPreserved: true };
    return { first, second };
  } finally {
    gateA.resolve();
    gateB.resolve();
  }
}

/** 填满生产默认池，触碰旧会话改变次序，验证精确淘汰以及原文件唤醒。 */
export async function shortLifecycle(win, driver, stub, report, sample) {
  const { page, shot } = win;
  const { first, second } = await overlap(win, driver, report);
  const others = [];
  for (let i = 2; i < capacity; i++) {
    const session = driver.create();
    await driver.one(session);
    others.push(session);
  }
  await driver.one(first);
  const full = await stableTabs(page);
  assert.equal(active(full).length, capacity);
  const oldest = active(full).sort((a, b) => a.lastActiveAt - b.lastActiveAt)[0];
  assert.equal(oldest.tabId, second.id, '热点刷新后应淘汰另一条早期会话');
  assert.ok(find(full, first).lastActiveAt > oldest.lastActiveAt);
  await sample('lru-full');

  const newest = driver.create();
  await driver.one(newest);
  const overflow = await stableTabs(page);
  assert.equal(overflow.length, capacity + 1);
  assert.equal(active(overflow).length, capacity);
  sleeping(win, oldest, find(overflow, second));
  for (const prior of full.filter(tab => tab.tabId !== oldest.tabId)) {
    assert.equal(overflow.find(tab => tab.tabId === prior.tabId).pid, prior.pid, 'LRU 淘汰了非目标会话');
  }
  await sample('lru-evicted');
  const calls = stub.calls.length;
  const coldSwitchMs = await driver.open(second);
  assert.equal(await page.locator('.stream-turn[data-latest] .stream-prose').textContent(), second.messages.at(-1).text);
  assert.equal(stub.calls.length, calls, '打开休眠会话时自动重发');
  sleeping(win, oldest, find(await stableTabs(page), second));
  await shot('lru-cold');

  const observer = await driver.one(second);
  const woken = await stableTabs(page);
  assert.equal(active(woken).length, capacity);
  awakened(win, oldest, observer);
  sleeping(win, find(overflow, others[0]), find(woken, others[0]));
  await sample('lru-woken');
  report.lru = { capacity, registered: overflow.length, coldSwitchMs,
    evicted: { session: second.number, ...concise(oldest) },
    awakened: { session: second.number, ...concise(observer) },
    nextEvicted: { session: others[0].number, ...concise(find(overflow, others[0])) } };
  return { idle: second, hot: [first, newest], observer };
}

/** 不改时钟或调用手动休眠，直到真实巡检释放 PID，再经实际提交唤醒续写。 */
export async function idleLifecycle(win, driver, { idle, hot, observer }, report, sample, checkpoint, signal) {
  const { page, shot } = win;
  const started = performance.now();
  const eligible = Math.max(0, observer.lastActiveAt + idleMs - Date.now());
  const deadline = started + eligible + sweepMs + 12_000;
  const hotPids = hot.map(s => s.pid);
  const pulses = [];
  let next = started;
  let observed = false;
  report.idle = { requiredIdleMs: idleMs, sweepIntervalMs: sweepMs, pulseIntervalMs: pulseMs,
    session: idle.number, before: concise(observer), pulses };
  while (!observed) {
    signal.throwIfAborted();
    const tabs = await readTabs(page);
    const now = performance.now();
    assert.ok(now <= deadline, '默认空闲阈值和一次巡检后仍未休眠');
    const target = find(tabs, idle);
    assert.ok(target, '空闲目标从进程池消失');
    assert.equal(target.lastActiveAt, observer.lastActiveAt, '巡检观察意外刷新了空闲时间');
    for (const [index, s] of hot.entries()) {
      assert.equal(find(tabs, s)?.pid, hotPids[index], `热点会话 ${s.number} 未保持原 Worker`);
    }
    if (target.status === 'asleep') {
      sleeping(win, observer, target);
      const idleForMs = Date.now() - observer.lastActiveAt;
      assert.ok(idleForMs >= idleMs && idleForMs <= idleMs + sweepMs + 12_000, `实际空闲 ${idleForMs} ms 不符合默认巡检周期`);
      assert.ok(now >= started + eligible, '没有经历真实的默认空闲时长');
      report.idle.observed = { ...concise(target), idleForMs, wallRunMs: Math.round(now - started) };
      observed = true;
      break;
    }
    assert.equal(target.status, 'ready');
    assert.ok(target.pid === observer.pid || (target.pid === null && now >= started + eligible), '空闲 Worker 提前开始停止');
    if (now >= next) {
      assert.ok(now - next < pulseMs, '持续活动出现超过一个周期的空档');
      for (const session of hot) await driver.one(session);
      await sample('idle-pulse');
      pulses.push({ atMs: Math.round(now - started), sessions: hot.map(s => s.number) });
      await checkpoint();
      next += pulseMs;
    } else await delay(Math.min(1_000, next - now), undefined, { signal });
  }
  assert.ok(pulses.length >= Math.floor(eligible / pulseMs) - 1, '空闲期间没有持续驱动其他会话');
  await sample('idle-slept');
  await driver.open(idle);
  assert.equal(await page.locator('.stream-turn[data-latest] .stream-prose').textContent(), idle.messages.at(-1).text);
  sleeping(win, observer, find(await stableTabs(page), idle));
  await shot('idle-slept');

  const resumed = await driver.one(idle);
  awakened(win, observer, resumed);
  await sample('idle-woken');
  await shot('idle-woken');
  report.idle.awakened = { ...concise(resumed), afterMs: Math.round(performance.now() - started) };
}
