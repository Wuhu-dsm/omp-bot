/** 验证 OMP 的停止、作业归属与投递契约。只注册内存作业，不让正式会话获得派发权限。 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function verify() {
  const { AgentRegistry, MAIN_AGENT_ID } = await import('@oh-my-pi/pi-coding-agent/registry/agent-registry');
  const { AgentLifecycleManager } = await import('@oh-my-pi/pi-coding-agent/registry/agent-lifecycle');
  const { AsyncJobManager } = await import('@oh-my-pi/pi-coding-agent/async/job-manager');
  const { stopAgentRun } = await import('@oh-my-pi/pi-coding-agent/async/job-control');
  const { USER_INTERRUPT_LABEL } = await import('@oh-my-pi/pi-coding-agent/session/transcript/messages');
  const registry = new AgentRegistry();
  const lifecycle = new AgentLifecycleManager(registry);
  const manager = new AsyncJobManager({ backgroundLifecycle: 'externalHost', maxRunningJobs: 8 });
  const scope = { agentRegistry: registry, agentLifecycle: () => lifecycle };
  const register = (id, parentId) => registry.register({ id, parentId, kind: parentId ? 'sub' : 'main',
    displayName: id, session: null, parentSessionKey: parentId && `session-${parentId}` });
  const deliveries = [];
  manager.registerDeliverySink(MAIN_AGENT_ID, (id, text, job) => { deliveries.push([id, text, job.status]); });

  // 屏障在断言之后才允许作业自然结束，不用固定时延构造时序。
  const finish = Promise.withResolvers();
  const run = ({ signal }) => new Promise(resolve => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => resolve('停止后收尾'), { once: true });
    finish.promise.then(() => resolve('正常完成'));
  });
  function task(ref, id = ref.id) {
    return manager.register('task', id, run, { id, ownerId: ref.parentId, agentId: ref.id });
  }
  const status = id => manager.getJob(id)?.status;
  try {
    const main = register(MAIN_AGENT_ID);
    const a = register('Audit', main.id);
    const b = register('Notes', main.id);
    const c = register('Child', a.id);
    const selected = task(a);
    const nextTurn = task(a, `${a.id}-2`);
    const sibling = task(b);
    const child = task(c);
    const handoff = manager.register('bash', '已移交的工作', run, { id: 'published', ownerId: a.id });
    assert.deepEqual(manager.transferJobs(a.id, main.id).map(item => item.id), [handoff]);
    const owned = manager.register('bash', '未移交的工作', run, { id: 'owned', ownerId: a.id });

    const outcome = await stopAgentRun(scope, manager, a.id, USER_INTERRUPT_LABEL);
    assert.equal(outcome.status, 'cancelled');
    assert.equal(registry.get(a.id)?.status, 'aborted');
    assert.equal(registry.setStatus(a.id, 'running', a), false);
    assert.deepEqual([selected, nextTurn].map(status), ['cancelled', 'cancelled']);
    assert.deepEqual([sibling, child, owned, handoff].map(status), Array(4).fill('running'));
    assert.equal(registry.get(main.id)?.status, 'running');
    assert.equal(registry.get(b.id)?.status, 'running');
    assert.equal(registry.get(c.id)?.parentId, a.id);
    assert.equal(manager.getJob(handoff).ownerId, main.id);

    // 执行器收尾是另一道边界，不能根据父节点终态在 UI 批量写死后代状态。
    const cleanup = await manager.cancelAndReapOwnerJobs(a.id, Date.now() + 2000);
    assert.equal(cleanup.settled, true);
    assert.deepEqual([child, owned].map(status), ['cancelled', 'cancelled']);
    assert.deepEqual([sibling, handoff].map(status), ['running', 'running']);
    const replacement = registry.reopen(a.id, a);
    assert.ok(replacement.generation > a.generation);
    assert.equal(registry.setStatus(a.id, 'aborted', a), false);
    assert.equal(registry.get(a.id)?.status, 'parked');

    finish.resolve();
    await manager.waitForAll();
    await manager.drainDeliveries({ timeoutMs: 2000 });
    assert.deepEqual(deliveries.sort(), [[sibling, '正常完成', 'completed'], [handoff, '正常完成', 'completed']].sort());
    assert.equal((await stopAgentRun(scope, manager, 'Missing', USER_INTERRUPT_LABEL)).status, 'not_found');
  } finally {
    finish.resolve();
    await manager.dispose();
    await lifecycle.dispose();
  }
}

// Windows 在加载 SDK 的进程退出前锁定原生模块；由未加载 SDK 的父进程回收配置根。
if (process.argv[2] === '--isolated') {
  await verify();
} else {
  const root = await mkdtemp(join(tmpdir(), 'omp-subagent-stop-'));
  try {
    const run = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, '--isolated'], {
      cwd: root, stdout: 'inherit', stderr: 'inherit', windowsHide: true, timeout: 20_000,
      env: { ...process.env, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
        XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root, XDG_STATE_HOME: root,
        PI_CODING_AGENT_DIR: join(root, 'agent'), PI_NOTIFICATIONS: 'off' },
    });
    assert.equal(await run.exited, 0, '原生作业隔离验证未通过');
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log('子代理单停：选中实例及后续轮次已停；下级按归属回收，同级和移交作业正常交付，旧代次更新被拒绝。');
}
