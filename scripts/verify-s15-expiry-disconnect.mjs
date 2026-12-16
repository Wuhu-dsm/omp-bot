import assert from 'node:assert/strict';
import { WorkerPipeClient } from '../packages/host-core/src/pipe-client.ts';
import { bash, isProcessAlive, reply, until } from './verify-s15-jobs-runtime.mjs';

/** 原样交给生产客户端处理真实 accepted 帧，随后切断该真实管道，丢弃已随同读取的剩余帧。 */
function cutAfterAccepted(tab, epoch) {
  const proto = WorkerPipeClient.prototype;
  const dispatch = proto.dispatchFrame;
  const call = proto.call;
  const witness = { sends: 0, accepts: 0, cut: false };
  assert.equal(typeof dispatch, 'function');
  proto.call = function (command, ...args) {
    if (this.callbacks.tabId === tab && command === 'session.cancel_job') witness.sends++;
    return call.call(this, command, ...args);
  };
  proto.dispatchFrame = function (frame) {
    if (this.callbacks.tabId !== tab || this.callbacks.runtimeEpoch !== epoch) return dispatch.call(this, frame);
    if (witness.cut) return;
    dispatch.call(this, frame);
    if (frame.header.kind !== 'accepted' || frame.body.command !== 'session.cancel_job') return;
    witness.accepts++;
    witness.cut = true;
    this.socket.destroy();
  };
  return { witness, restore() { proto.dispatchFrame = dispatch; proto.call = call; } };
}

/** 仅干预故障发生位置；Worker、取消请求、受理帧、断连错误与重开走原生产链路。 */
export async function disconnect(runtime) {
  const { facade, provider } = runtime;
  const tab = 'accepted-disconnect';
  const session = await runtime.addTab(tab);
  const fixture = await runtime.make('accepted-cancel-target');
  assert.equal((await runtime.send(tab, '启动真实派生作业，结算后测试取消断连。', [bash(`${fixture.command} &`), reply()])).completed, true);
  const { pid } = await runtime.observe(fixture);
  const { running: [job] } = await facade.listSessionJobs(tab);
  const ref = runtime.ref(tab, job);
  assert.ok((await facade.inspectSessionJob(ref)).pids?.includes(pid));
  const worker = runtime.tab(tab).pid;
  const calls = provider.calls.length;
  const fault = cutAfterAccepted(tab, ref.runtimeEpoch);
  try {
    await assert.rejects(facade.cancelSessionJob(ref), { code: 'WORKER_CRASHED_UNKNOWN_OUTCOME' });
    await until('断连未回收当前 Worker', () => runtime.tab(tab).status === 'crashed' && runtime.tab(tab).pid === null);
    assert.equal(isProcessAlive(worker), false);
    await until('断连后派生 PID 残留', () => !isProcessAlive(pid));
    assert.equal(facade.getActiveWorkerCount(), 0);
    assert.deepEqual(fault.witness, { sends: 1, accepts: 1, cut: true });
    assert.equal((await facade.inspectSessionJob(ref)).status, 'inactive');
    assert.equal(provider.calls.length, calls);
    const next = await facade.activateTab(tab);
    assert.ok(next.runtimeEpoch > ref.runtimeEpoch);
    assert.equal((await facade.getSessionState(tab)).sessionFile, session.sessionFile);
    assert.equal((await facade.inspectSessionJob(ref)).status, 'not_found');
    assert.deepEqual((await facade.listSessionJobs(tab)).running, []);
    assert.deepEqual(await fixture.launches(), [pid]);
    assert.equal(provider.calls.length, calls);
    assert.deepEqual(fault.witness, { sends: 1, accepts: 1, cut: true });
    runtime.note('accepted_cancel_disconnect', { ref, worker, pid, ...fault.witness, outcome: 'WORKER_CRASHED_UNKNOWN_OUTCOME',
      reopenedEpoch: next.runtimeEpoch, launches: 1, additionalModelRequests: 0 });
  } finally {
    fault.restore();
  }
}
