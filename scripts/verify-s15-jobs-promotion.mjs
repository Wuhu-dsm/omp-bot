/** §5.2 前台、真实默认等待窗口、满额、有限期限与管理上限。 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { bash, isProcessAlive, reply, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

const evaluate = (language, code, timeout) => tool('eval', {
  language, code, title: `验收 ${language} 单元`, ...(timeout === undefined ? {} : { timeout }),
});
const gateCode = {
  js: `await Bun.write('cell.started', '1');\nwhile (!await Bun.file('cell.release').exists()) await new Promise(resolve => setTimeout(resolve, 30));\nprint(19 * 23)`,
  py: `import time, pathlib\npathlib.Path('cell.started').write_text('1')\nwhile not pathlib.Path('cell.release').exists(): time.sleep(0.03)\nprint(19 * 23)`,
};
const getJobs = (runtime, tab) => runtime.facade.listSessionJobs(tab);
const toolEvent = (runtime, tab, name, type, after = 0) => runtime.of(tab).slice(after)
  .find(event => event.type === type && event.toolName === name);
const receipt = (runtime, requestIndex) => String(toolOutput(runtime.provider.calls[requestIndex], requestIndex));

async function foregroundAndTimeout(runtime) {
  const tab = 'foreground';
  await runtime.addTab(tab);
  for (const [step, output] of [
    [bash('printf "S15_FOREGROUND\\n"', { timeout: 5 }), 'S15_FOREGROUND'],
    [evaluate('js', 'print(19 * 23)', 5), '437'], [evaluate('py', 'print(19 * 23)', 5), '437'],
  ]) {
    const base = runtime.provider.calls.length;
    const before = runtime.of(tab).length;
    assert.equal((await runtime.send(tab, `单次前台运行 ${step.tool}`, [step, reply()])).completed, true);
    assert.ok(receipt(runtime, base + 1).includes(output));
    const endings = runtime.of(tab).slice(before).filter(event => event.type === 'tool_end');
    assert.equal(endings.length, 1);
    assert.equal(endings[0].isError, false);
    assert.equal((await getJobs(runtime, tab)).summary.running, 0);
    assert.equal(runtime.provider.calls.length, base + 2);
  }
  const timed = await runtime.make('short-timeout');
  const base = runtime.provider.calls.length;
  const run = runtime.send(tab, '提前转后台而后执行期限到期', [
    bash(timed.command, { timeout: 3 }), reply(['等待期限']), reply(['已收到超时结果']),
  ]);
  const { pid } = await runtime.observe(timed);
  await runtime.requests(base + 2, '短超时未产生转后台回执');
  assert.match(receipt(runtime, base + 1), /background|proc:\/\//i);
  assert.equal((await run).completed, true);
  assert.equal(runtime.provider.calls.length, base + 3);
  assert.match(JSON.stringify(runtime.provider.calls.at(-1).messages.filter(row => row.role === 'user')), /timed out|timeout/i);
  await until('期限到期后子进程仍存活', () => !isProcessAlive(pid));
  assert.deepEqual(await timed.launches(), [pid]);
  runtime.note('short_timeout', { pid, launches: 1, requests: 3 });
}

async function runDefaultWindows(runtime) {
  const bashFixture = await runtime.make('default-bash');
  const rows = [];
  // 三种路径并行跨真实窗口；启动每个前先确认其供应商步骤已消费，避免跨 Tab 争抢步骤。
  for (const [lang, step] of [
    ['bash', bash(bashFixture.command, { timeout: 0 })],
    ['js', evaluate('js', gateCode.js, 0)], ['py', evaluate('py', gateCode.py, 0)],
  ]) {
    const tab = `window-${lang}`;
    await runtime.addTab(tab);
    const started = performance.now();
    const run = runtime.send(tab, `${lang} 默认前台窗口`, [step]);
    const early = until(`${lang} 未实际进入前台`, () => lang === 'bash'
      ? bashFixture.state() : Bun.file(join(runtime.tab(tab).cwd, 'cell.started')).exists());
    await Promise.race([early, run.then(() => assert.fail(`${lang} 作业未进入可阻塞前台`))]);
    assert.equal((await getJobs(runtime, tab)).running.length, 0, '作业在前台窗口内不应对后台列表可见');
    rows.push({ lang, tab, started, run });
  }
  // 等待各自自然转后台并已有一次模型续步，再释放探针；每个续步不等待脚本决定是否转后台。
  runtime.provider.queue.push(reply(), reply(), reply());
  await Promise.all(rows.map(async row => {
    const seen = await until(`${row.lang} 未在真实默认窗口后转后台`, async () => (await getJobs(runtime, row.tab)).running[0],
      Boolean, 65_000);
    const elapsed = Math.round(performance.now() - row.started);
    assert.ok(elapsed >= 59_000 && elapsed < 65_000, `${row.lang} 提升时间非默认窗口：${elapsed}ms`);
    assert.equal(seen.origin, row.lang === 'bash' ? 'command' : 'eval');
    assert.equal(seen.holdsRun, true);
    const end = await until('缺少已转后台的工具回执', () => toolEvent(runtime, row.tab, row.lang === 'bash' ? 'bash' : 'eval', 'tool_end'));
    assert.ok(!end.isError);
    runtime.note('default_promotion', { tab: row.tab, elapsed, ref: runtime.ref(row.tab, seen), origin: seen.origin, holdsRun: seen.holdsRun });
  }));
  await runtime.requests(6, '转后台后模型没有继续工作');
  for (const row of rows) {
    runtime.provider.queue.push(reply());
    if (row.lang === 'bash') await bashFixture.signal('release');
    else await Bun.write(join(runtime.tab(row.tab).cwd, 'cell.release'), '1');
    assert.equal((await row.run).completed, true);
    assert.equal(runtime.of(row.tab).filter(event => event.type === 'agent_end').length, 1);
  }
  assert.equal((await bashFixture.launches()).length, 1);
  assert.equal(runtime.provider.calls.length, 9);
}

async function atCapacity(runtime) {
  const { facade, provider } = runtime;
  const tab = 'capacity';
  await runtime.addTab(tab);
  const cwd = runtime.tab(tab).cwd;
  // maxJobs=1 时原生前台壳已占一槽，不能拿它派生占槽；用插话把它真实转后台。
  const occupied = await runtime.make('slot-holder');
  const run = runtime.send(tab, '长 Bash 预备占据唯一后台槽位', [bash(occupied.command)]);
  const { pid } = await runtime.observe(occupied);
  const bashFixture = await runtime.make('full-bash');
  const restored = await runtime.make('slot-restored');
  const series = [
    { language: 'bash', fixture: bashFixture, step: bash(bashFixture.command, { timeout: 5 }) },
    ...['js', 'py'].map(language => ({ language, step: evaluate(language,
      gateCode[language].replaceAll('cell.', `${language}.`), 5) })),
  ];
  const gates = [...series, restored].map(() => runtime.gate());
  const steer = runtime.send(tab, '依次验证 Bash/Python/JS 满额时保留前台', [
    ...series.map(({ step }, index) => ({ ...step, waitFor: gates[index].promise })),
    { ...bash(restored.command, { timeout: 5 }), waitFor: gates[3].promise }, reply(), reply(),
  ], { streamingBehavior: 'steer' });
  await runtime.requests(2, '唯一槽位未真正转后台');
  const prior = (await getJobs(runtime, tab)).running[0];
  assert.ok(prior?.holdsRun);
  for (const [index, { language, fixture }] of series.entries()) {
    const base = index + 2;
    gates[index].release();
    if (fixture) await runtime.observe(fixture);
    else await until(`${language} 单元未运行`, () => Bun.file(join(cwd, `${language}.started`)).exists());
    await Bun.sleep(4_075);
    assert.equal(provider.calls.length, base, '满额命令不得虚报转后台');
    assert.deepEqual((await getJobs(runtime, tab)).running.map(job => job.ref.jobId), [prior.ref.jobId]);
    if (fixture) await fixture.signal('release');
    else await Bun.write(join(cwd, `${language}.release`), '1');
    await runtime.requests(base + 1, `${language} 满额前台结果未达模型`);
    assert.ok(receipt(runtime, base).includes(fixture?.marker ?? '437'));
  }
  assert.equal((await facade.cancelSessionJob(runtime.ref(tab, prior))).outcome, 'cancel_requested');
  await until('占槽进程仍在运行', () => !isProcessAlive(pid));
  await until('未释放后台槽', () => getJobs(runtime, tab), state => state.summary.running === 0);
  gates[3].release();
  await runtime.observe(restored);
  await until('槽位释放后仍留在前台', () => getJobs(runtime, tab), state => state.running.some(job => job.origin === 'command'));
  await restored.signal('release');
  assert.equal((await run).completed, true);
  await steer;
  assert.equal((await restored.launches()).length, 1);
  runtime.note('capacity_released', { previous: runtime.ref(tab, prior), startCount: 1 });
}

async function cappedDescendants(runtime) {
  const tab = 'capped';
  await runtime.addTab(tab);
  for (const [id, opts, evalSh, hold] of [
    ['explicit', { timeout: 50 }, false, true], ['omitted', {}, false, false], ['zero', { timeout: 0 }, false, false],
    ['eval-explicit', { timeout: 50 }, true, true], ['eval-omitted', {}, true, false], ['eval-zero', { timeout: 0 }, true, false],
  ]) {
    const probe = await runtime.make(id, { silent: true });
    const base = runtime.provider.calls.length;
    const step = evalSh ? evaluate('js', `print(await sh(${JSON.stringify(`${probe.command} &`)}${
      opts.timeout !== undefined ? `, ${JSON.stringify(opts)}` : ''}))`, 4) : bash(`${probe.command} &`, opts);
    const evidence = runtime.gate();
    const run = runtime.send(tab, `验证派生期限 ${id}`, [step, { ...reply(), waitFor: evidence.promise }, ...(hold ? [reply()] : [])]);
    const { pid } = await runtime.observe(probe);
    await runtime.requests(base + 2, `${id} 未收到派生回执`);
    const active = (await getJobs(runtime, tab)).running.find(job => job.origin === 'shellChild');
    assert.ok(active, `${id} 未识别为派生作业`);
    assert.equal(active.holdsRun, hold);
    assert.ok(active.deadlineAt > active.startedAt && active.deadlineAt - active.startedAt <= 4_500,
      `${id} 不遵守管理上限：${active.deadlineAt - active.startedAt}ms`);
    assert.doesNotMatch(receipt(runtime, base + 1), /nohup/i);
    if (hold) assert.doesNotMatch(receipt(runtime, base + 1), /do not keep your final answer open/i);
    else assert.match(receipt(runtime, base + 1), /do not keep your final answer open/i);
    evidence.release();
    await until(`${id} 的后台子进程未受管理期限约束`, () => !isProcessAlive(pid), Boolean, 7_000);
    assert.equal((await run).completed, true);
    assert.deepEqual(await probe.launches(), [pid]);
    runtime.note('bounded_child', { id, ref: runtime.ref(tab, active), holdsRun: hold, budgetMs: active.deadlineAt - active.startedAt, pid });
  }
}

export const promotionCases = [
  ['Bash/Python/JS 前台完成与短期限转后台', foregroundAndTimeout],
  ['Bash/Python/JS 真实跨默认前台窗口', runDefaultWindows, { host: { idleSleepMs: 0 } }],
  ['后台满额保留前台，释放槽位后恢复转后台', atCapacity, { settings: { async: { maxJobs: 1 } } }],
  ['Bash/Eval sh 派生有限期限、无期限、0 与管理上限', cappedDescendants, { settings: { tools: { maxTimeout: 4 } } }],
];
