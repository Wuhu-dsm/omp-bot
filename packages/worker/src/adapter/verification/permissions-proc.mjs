/** 用真实编译 Worker、后台作业、守护进程和隔离的回环模型检查进程地址权限。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bashTool, cached, evalTool, fixture, isolated, readTool, writeTool } from './permissions-runtime.mjs';

const derived = value => `(printf '%s\\n' 'first-${value}' 'second-${value}' 'third-${value}'; sleep 35) | cat > redirected.txt &`;
const terminal = unit => unit.state === 'exited' || unit.state === 'failed';
const liveJob = (host, id) => host.listSessionJobs('A').then(list => list.running.find(job => job.ref.jobId === id));
const proc = id => `proc://${id}`;
const kill = id => writeTool(`${proc(id)}/kill`, '');

/** SDK 可能在下一次事件循环才发布子进程和服务终态，等待权威状态而非固定时延。 */
async function observe(probe, accept, label) {
  const until = Date.now() + 4_000;
  do {
    const state = await probe();
    if (accept(state)) return state;
    await Bun.sleep(20);
  } while (Date.now() < until);
  assert.fail(label);
}

await isolated(fileURLToPath(import.meta.url), 'permissions-proc', (root, worker) => fixture(root, worker,
  () => 'launch:\n  enabled: true\n  persist: false\n  ownerNotifications: false\nread:\n  defaultLimit: 2',
  async ({ a, b, host, model, start, approval, answer, finish }) => {
    const mark = crypto.randomUUID();
    const run = (tab, name, tool, count = 0) => finish(start(tab, name, tool), count);
    const approvals = ['once', 'deny'];
    const started = await run('A', '派生作业供读取', bashTool(derived(mark)));
    assert.equal(started.result.isError, false, started.text);
    const { running: [job] } = await observe(() => host.listSessionJobs('A'), list => list.running.length === 1,
      '未发现派生作业');
    const id = job.ref.jobId;
    const rootRead = await run('A', '列出本会话作业', readTool('proc://'));
    assert(rootRead.text.includes(id), rootRead.text);
    assert((await run('A', '读取本会话作业状态', readTool(proc(id)))).text.includes(id));
    const sourceList = await run('A', '列出作业输出管道', readTool(`${proc(id)}/streams`));
    const streams = [...sourceList.text.matchAll(/\/streams\/(\d+)/g)].map(match => match[1]);
    assert(streams.length > 0, sourceList.text);
    let dataStream;
    for (const stream of new Set(streams)) {
      const address = `${proc(id)}/streams/${stream}`;
      const result = await run('A', `按行读取管道${stream}`, readTool(`${address}:2`));
      if (!result.text.includes(`second-${mark}`)) continue;
      assert(!result.text.includes(`first-${mark}`), result.text);
      assert(!result.text.includes(`third-${mark}`), result.text);
      dataStream = address;
      break;
    }
    assert(dataStream, '未读出管道或重定向文件的实际第二行');
    const clipped = await run('A', '读取受默认行数限制的输出', readTool(dataStream));
    assert(clipped.text.includes(`second-${mark}`), clipped.text);
    assert(!clipped.text.includes(`third-${mark}`), clipped.text);
    assert(clipped.text.includes(`${dataStream}:3-`), clipped.text);
    assert.equal((await liveJob(host, id)).resultConsumed, false);
    assert(sourceList.text.includes('redirected.txt'), sourceList.text);
    assert((await run('A', 'Bash 从内部地址读取', bashTool(`cat '${proc(id)}'`))).text.includes(id));
    assert((await run('A', 'Eval 工具桥读内部地址', evalTool(`print(await tool.read({path:${JSON.stringify(proc(id))}}))`))).text.includes(id));

    const foreign = await run('B', '拒绝其他会话作业地址', kill(id));
    assert.equal(foreign.result.isError, true, foreign.text);
    const foreignRead = await run('B', '其他会话不能查看作业', readTool(proc(id)));
    assert.equal(foreignRead.result.isError, true, foreignRead.text);
    assert(!foreignRead.text.includes(mark));
    const readKill = await run('A', '只读停止地址不执行', readTool(`${proc(id)}/kill`));
    assert.equal(readKill.result.isError, true, readKill.text);
    const nonempty = await run('A', '拒绝非空停止载荷', writeTool(`${proc(id)}/kill`, 'not empty'));
    assert.equal(nonempty.result.isError, true, nonempty.text);
    const redirect = await run('A', 'Shell 重定向不能继承执行许可', bashTool(`: > '${proc(id)}/kill'`));
    assert.match(redirect.text, /只允许|EROFS|未获|denied|read.only/i);
    const sh = await run('A', 'Eval sh 重定向不能借外层授权', evalTool(`print(await sh(${JSON.stringify(`: > '${proc(id)}/kill'`)}))`));
    assert.match(sh.text, /只允许|EROFS|未获|denied|read.only/i);
    assert(await liveJob(host, id));

    // 先拿长期普通文件授权，再核对 /kill 仍只有两个选择；伪造长期授权不取消作业。
    const file = start('A', '申请普通文件长期许可', writeTool('kill.txt', mark), cached);
    assert.equal(answer(await approval(file), 'always'), true);
    await finish(file, 1);
    const fake = start('A', '普通文件授权不放行停止', kill(id), cached);
    assert.deepEqual((await approval(fake)).request.meta.scopes, approvals);
    assert.equal(answer(await approval(fake), 'always'), true);
    assert.equal((await finish(fake, 1)).result.payload.denied, true);
    assert(await liveJob(host, id));

    const nested = start('A', 'Eval Write 获得独立审批', evalTool(`print(await tool.write({path:${JSON.stringify(`${proc(id)}/kill`)},content:""}))`));
    const nestedUi = await approval(nested);
    assert.equal(nestedUi.request.meta.toolName, 'write');
    assert.match(nestedUi.request.meta.toolCallId, /^js-write-/);
    assert.deepEqual(nestedUi.request.meta.scopes, approvals);
    assert.equal(answer(nestedUi, 'deny', '隔离测试：保留作业'), true);
    const rejected = await finish(nested, 1);
    assert.notEqual(rejected.result.toolCallId, nestedUi.request.meta.toolCallId);
    assert(rejected.text.includes('保留作业'), rejected.text);
    assert(await liveJob(host, id));

    // 用同名项目服务制造一次真实歧义；原地址的作业和服务都必须保持不动。
    const serviceCommand = `printf 'READY\\n'; if read -r line; then printf '%s' "$line" > process-stdin.txt; fi; sleep 35`;
    const launch = (tab, name) => run(tab, `启动服务 ${tab} ${name}`, bashTool(serviceCommand, { name, ready: { log: '^READY$', timeout: 5 } }));
    assert.match(id, /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/);
    const clash = await launch('A', id);
    assert.equal(clash.result.isError, false, clash.text);
    const ambiguous = await run('A', '同名作业与服务不可猜选', kill(id));
    assert.equal(ambiguous.result.isError, true, ambiguous.text);
    assert.match(ambiguous.text, /歧义/);
    assert(await liveJob(host, id));

    const { probeDaemon, canonicalProjectDir } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
    const { projectScope } = await import('@oh-my-pi/pi-coding-agent/daemon/protocol');
    const daemon = await probeDaemon();
    assert(daemon, '真实项目服务的守护进程不可观察');
    try {
      const scopeA = projectScope(await canonicalProjectDir(a));
      const scopeB = projectScope(await canonicalProjectDir(b));
      const describe = async (scope, key) => (await daemon.request({ op: 'describe', unit: { kind: 'proc', scope, key } })).unit;
      const collision = await describe(scopeA, id);
      assert(!terminal(collision));
      // 测试侧移除冲突不能调用模型侧停止：终态服务仍在目录时须换一个普通作业作正例。
      await daemon.request({ op: 'stop', unit: collision.id, generation: collision.generation, timeoutMs: 5_000 });
      const ordinary = await run('A', '派生可单独取消的作业', bashTool('(sleep 35) &'));
      assert.equal(ordinary.result.isError, false, ordinary.text);
      const second = await observe(() => host.listSessionJobs('A'), list => list.running.find(row => row.ref.jobId !== id), '缺少第二个作业');
      const secondId = second.running.find(row => row.ref.jobId !== id).ref.jobId;
      const write = start('A', '明确允许一次停止普通作业', kill(secondId));
      assert.deepEqual((await approval(write)).request.meta.scopes, approvals);
      assert.equal(answer(await approval(write), 'once'), true);
      assert.match((await finish(write, 1)).text, /已请求取消作业/);
      await observe(() => liveJob(host, secondId), row => row === undefined, '批准后作业未停止');
      assert(await liveJob(host, id));
      // 简写 write 也经过同一个 Write 实例；使用另一个普通作业走正向审批。
      await run('A', '准备测试 Eval 简写的作业', bashTool('(sleep 35) &'));
      const fresh = (await host.listSessionJobs('A')).running.find(row => row.ref.jobId !== id);
      assert(fresh);
      const short = start('A', 'Eval 简写仍要求明确审批', evalTool(`print(await write(${JSON.stringify(`${proc(fresh.ref.jobId)}/kill`)}, ""))`));
      assert.deepEqual((await approval(short)).request.meta.scopes, approvals);
      assert.equal(answer(await approval(short), 'once'), true);
      assert.equal((await finish(short, 1)).result.isError, false);
      await observe(() => liveJob(host, fresh.ref.jobId), row => row === undefined, 'Eval 简写获批后作业未停止');

      const name = 'scope-service';
      assert.equal((await launch('A', name)).result.isError, false);
      assert.equal((await launch('B', name)).result.isError, false);
      const sameNameOtherProject = await describe(scopeB, name);
      const deniedMode = await run('A', '拒绝服务模式', writeTool(`${proc(name)}/mode`, 'persist'));
      const deniedInput = await run('A', '拒绝服务输入', writeTool(proc(name), `${mark}\n`));
      const deniedRedirect = await run('A', '拒绝 Bash 服务模式重定向', bashTool(`printf persist > '${proc(name)}/mode'`));
      assert.equal(deniedMode.result.isError, true, deniedMode.text);
      assert.equal(deniedInput.result.isError, true, deniedInput.text);
      assert.match(deniedRedirect.text, /只允许|EROFS|未获|denied|read.only/i);
      await assert.rejects(readFile(join(a, 'process-stdin.txt')), { code: 'ENOENT' });
      const before = await describe(scopeA, name);
      assert.equal(before.policy.hold, 'leases');
      assert.notEqual(before.id, sameNameOtherProject.id);
      const stale = start('A', '批准期间守护进程重启实例', kill(name));
      const staleUi = await approval(stale);
      assert.match(staleUi.request.message, /影响所有使用者/);
      assert.deepEqual(staleUi.request.meta.scopes, approvals);
      await daemon.request({ op: 'restart', unit: before.id });
      const after = await describe(scopeA, name);
      assert.notEqual(after.generation, before.generation);
      assert.equal(answer(staleUi, 'once'), true);
      assert.match((await finish(stale, 1)).text, /实例已变更/);
      assert(!terminal(await describe(scopeA, name)), '换代实例不得被旧批准停止');
      assert(!terminal(await describe(scopeB, name)), '其他项目同名服务不得受影响');

      const approved = start('A', '重新批准当前服务实例', kill(name));
      assert.equal(answer(await approval(approved), 'once'), true);
      assert.match((await finish(approved, 1)).text, /已停止项目服务/);
      assert(terminal(await describe(scopeA, name)));
      assert(!terminal(await describe(scopeB, name)));
      assert.equal(model.queue.length, 0);
      return { ownerBound: true, streamsAndPaging: true, truncationContinuation: true, readsDidNotConsume: true, redirectsDenied: true,
        fileGrantDoesNotStop: true, evalBridge: true, evalWrite: true, ambiguousTargetDenied: true,
        replacementDenied: true, crossProjectSameNameUntouched: true, serviceInputAndModeDenied: true };
    } finally {
      daemon.close();
    }
  }));
