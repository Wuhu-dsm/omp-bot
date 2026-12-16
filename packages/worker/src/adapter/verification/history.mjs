/** 走编译态审批、落盘、冷重开与分支，使用随机夹具验证结果不复用磁盘新版本。 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolated, fixture, cached, readTool, writeTool, bashTool } from './permissions-runtime.mjs';

await isolated(fileURLToPath(import.meta.url), 'history', (root, worker) => fixture(root, worker,
  () => 'launch:\n  enabled: false', async ({ a, host, events, model, start, approval, answer, finish }) => {
    const tab = 'A';
    const init = { provider: 'localtest', modelId: 'offline-chat', ephemeral: false };
    const state = await host.initSession(tab, init);
    const file = state.sessionFile;
    const mark = crypto.randomUUID();
    const secret = crypto.randomUUID();
    const advice = crypto.randomUUID();
    const calls = [];
    const record = async (title, step, choice) => {
      const turn = start(tab, title, step, cached);
      const req = await approval(turn);
      assert.equal(answer(req, choice, choice === 'deny' ? advice : undefined), true);
      const { result, text } = await finish(turn, 1);
      const view = events.slice(turn.initial).filter(e => e.tabId === tab && e.kind === 'session_event').map(e => e.event);
      const actual = view.filter(e => e.type === 'tool_start' || e.type === 'tool_end');
      const end = view.filter(e => e.type === 'agent_end');
      assert.equal(end.length, 1);
      assert.ok(end[0].settlement?.anchorId);
      assert.deepEqual(actual.map(e => e.type), ['tool_start', 'tool_end']);
      assert.ok(actual.every(e => e.toolCallId === req.request.meta.toolCallId));
      assert.ok(!JSON.stringify(actual).includes(secret));
      const entry = (await host.readColdTranscript(file)).find(e => e.entryId === end[0].settlement.anchorId);
      assert.deepEqual(entry.recording.activities.filter(a => a.event).map(a => a.event), actual);
      calls.push(entry.recording);
      return { result, text };
    };
    const write = await record('写入随机夹具', writeTool('sample.txt', `check=${mark}\n`), 'once');
    assert.equal(write.result.payload.snapshot.text, `check=${mark}\n`);
    const read = await record('读取随机夹具', readTool('sample.txt'), 'once');
    assert.equal(read.result.payload.snapshot.text, `check=${mark}\n`);
    const denied = await record('拒绝覆盖', writeTool('sample.txt', '不应写入'), 'deny');
    assert.equal(denied.result.payload.denied, true);
    assert.ok(denied.text.includes(advice));
    assert.equal(await readFile(join(a, 'sample.txt'), 'utf8'), `check=${mark}\n`);
    const failed = await record('命令实际失败', bashTool(`printf 'password=${secret}\\n'; exit 13`), 'once');
    assert.equal(failed.result.isError, true);
    assert.ok(!failed.result.payload.denied);
    assert.ok(failed.result.payload.text.includes('[REDACTED]'));
    assert.equal(failed.result.payload.exitCode, 13);
    assert.ok(!JSON.stringify(calls).includes(advice));
    const before = model.calls.length;
    await Promise.all([host.sleepTab(tab), host.sleepTab('B')]);
    await writeFile(join(a, 'sample.txt'), '磁盘上已不是原始版本');
    const bytes = await readFile(file);
    const recorded = async path => (await host.readColdTranscript(path)).flatMap(e => e.recording ? [e.recording] : []);
    assert.deepEqual(await recorded(file), calls);
    assert.equal(host.getActiveWorkerCount(), 0);
    assert.equal(model.calls.length, before);
    assert.ok(bytes.equals(await readFile(file)));
    const reopened = await host.initSession(tab, { ...init, sessionPath: file });
    assert.notEqual(reopened.sessionInstanceId, state.sessionInstanceId);
    assert.deepEqual(await recorded(file), calls);
    await host.closeTab(tab);
    const beforeFork = await readFile(file);
    // 显式恢复再关闭属于一次真实 SDK 生命周期，允许追加退出标记，不得重写既有字节。
    assert.ok(bytes.equals(beforeFork.subarray(0, bytes.length)));
    const appended = beforeFork.subarray(bytes.length).toString().trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    assert.deepEqual(appended.map(row => [row.type, row.customType]), [['custom', 'session_exit']]);
    host.registerTab({ tabId: 'fork', cwd: a });
    const fork = await host.initSession('fork', { ...init, fork: {
      sourcePath: file, anchorId: calls[2].anchorId, title: '保留拒绝前的执行记录',
    } });
    assert.notEqual(fork.sessionFile, file);
    assert.deepEqual(await recorded(fork.sessionFile), calls.slice(0, 3));
    assert.equal(model.calls.length, before);
    assert.equal(await readFile(join(a, 'sample.txt'), 'utf8'), '磁盘上已不是原始版本');
    const afterFork = await readFile(file);
    assert.ok(beforeFork.equals(afterFork));
    return { turns: calls.length, branchTurns: 3, coldWorkerCount: 0, replayed: 0, originalUnchanged: true, appended: ['session_exit'],
      permission: cached, invocationOrder: true, redacted: true, rejectionNotFailure: true, exitCode: 13 };
  }));
