/** 实际回环请求和工具执行：只保留声明指纹和与作业消费有关的布尔事实。 */
import assert from 'node:assert/strict';
import { basename, dirname, join } from 'node:path';
import { createProtocolUiContext } from '../packages/worker/src/adapter/ui-bridge.ts';
import { SessionRuntime } from '../packages/worker/src/adapter/session-runtime.ts';
import { sha256 } from './verify-s15-upgrade-static.mjs';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const wireText = messages => JSON.stringify(messages ?? []);
const toolText = body => wireText(body.messages.filter(message => message.role === 'tool'));

/** 原生 Bash 挂载存在时，实际完成 --help 且同名顶层声明不再发送。 */
export async function observeMountedWire(session, provider) {
  const start = provider.calls.length;
  assert.ok(session.getMountedToolCommandNames().includes('ast_grep'), '原生可发现工具未挂载');
  let dispatch;
  const unsubscribe = session.subscribe(event => {
    if (event.type === 'tool_execution_end' && event.toolName === 'bash') dispatch = event.result?.details?.toolCommands;
  });
  try {
    provider.queue.push({ tool: 'bash', args: { command: 'ast_grep --help' } }, { parts: ['挂载探针完成'] });
    await session.prompt('核对原生命令帮助', { runCommands: false, throwOnDrop: true });
    await session.waitForIdle();
  } finally { unsubscribe(); }
  const calls = provider.calls.slice(start);
  assert.ok(calls.length === 2 && provider.queue.length === 0, '原生挂载未完成结果回执');
  const names = calls[0].tools.map(tool => tool.function.name);
  assert.ok(names.includes('bash') && !names.includes('ast_grep'), 'Bash 挂载和顶层声明不能同时出现');
  assert.deepEqual(dispatch, [{ tool: 'ast_grep', mode: 'help', exitCode: 0 }], 'SDK 未执行原生挂载帮助');
  assert.ok(toolText(calls[1]).includes('Usage:\\n  ast_grep'), '供应商未收到真实挂载帮助');
  return { tools: names, helpDelivered: true, requests: calls.length };
}

function declarationFacts(tools, root) {
  const text = value => value.replaceAll(root, '<scratch>').replaceAll(root.replaceAll('\\', '/'), '<scratch>')
    .replaceAll(basename(root), '<scratch-name>').replaceAll('\r\n', '\n');
  return Object.fromEntries(tools.map(({ function: { name, parameters, description, ...flags }, type }) => [name, {
    type, flags, schemaSha256: sha256(text(JSON.stringify(canonical(parameters)))), descriptionSha256: sha256(text(description)),
  }]));
}

/** 被动分支结算后保持任务暂停，直到验证拒绝不会触发 /kill。 */
export async function observeWire(session, policy, provider, cwd) {
  const approvals = [];
  const ui = createProtocolUiContext(async request => {
    if (request.meta?.approval) approvals.push({ tool: request.meta.toolName, scopes: request.meta.scopes });
    return { cancelled: true };
  }, text => text);
  await policy.apply('yolo', true);
  await policy.bind(session, ui);
  const phases = [];
  const runtime = new SessionRuntime(session, () => {});
  const observed = [];
  const heldName = 'held-release';
  const passiveName = 'passive-release';
  const heldOutput = `held-${crypto.randomUUID()}`;
  const passiveOutput = `passive-${crypto.randomUUID()}`;
  const sentinel = `read-${crypto.randomUUID()}`;
  const unlisten = session.subscribe(event => {
    phases.push(event.type);
    runtime.observe(event);
    if (event.type === 'tool_execution_start' && event.toolName === 'wait') {
      void Bun.write(join(cwd, heldName), '');
    }
    if (event.type === 'tool_execution_end') observed.push({ name: event.toolName, error: event.isError });
  });
  const manager = session.asyncJobManager;
  const shellJob = () => manager.getAllJobs().findLast(job => job.origin === 'shellChild');
  const complete = { parts: ['升级门禁回环验证'] };
  const run = async (...steps) => {
    const start = provider.calls.length;
    const end = phases.filter(p => p === 'agent_end').length;
    provider.queue.push(...steps, complete);
    runtime.begin(false);
    assert.equal(await session.prompt('执行受控升级门禁探针', { runCommands: false, throwOnDrop: true }), true);
    await session.waitForIdle();
    assert.equal(phases.filter(p => p === 'agent_end').length - end, 1, '每轮必须仅结算一次');
    const calls = provider.calls.slice(start);
    assert.equal(calls.length, steps.length + 1, '无额外主请求或重复消费');
    assert.equal(provider.queue.length, 0);
    return calls;
  };
  const bash = (release, output, timeout) => ({ tool: 'bash', args: {
    command: `(while [ ! -e ${release} ]; do sleep 0.05; done; printf '%s' '${output}') &`, timeout,
  } });
  try {
    await Bun.write(join(cwd, 'guard.txt'), sentinel);
    const held = await run({ tool: 'read', args: { path: 'guard.txt' } }, bash(heldName, heldOutput, 8), { tool: 'wait', args: {} });
    const heldJob = shellJob();
    assert.ok(heldJob?.holdsRun, '有限 timeout 派生必须保持本轮');
    assert.ok(toolText(held[2]).includes('results auto-deliver') && !toolText(held[2]).includes('nohup'), '有限期限的外部宿主回执错误');
    assert.ok(toolText(held[1]).includes(sentinel), '供应商下一次请求须含真实读取结果');
    const beforeWait = held[2].messages;
    const deliveries = held.at(-1).messages.slice(beforeWait.length).filter(message => wireText(message).includes(heldOutput));
    assert.ok(deliveries.some(message => message.role === 'tool'), '真实 wait 结果必须进入供应商请求');
    assert.ok(deliveries.length === 1, '只向模型交付一次作业结果消息');
    assert.ok(manager.isJobResultConsumed(heldJob.id), 'wait 必须令 SDK 标记结果已消费');
    assert.ok(held[0].tools.find(t => t.function.name === 'wait')?.function.description.includes('observe-only'), 'wait 未表明仅观察策略');

    const passive = await run(bash(passiveName, passiveOutput));
    const job = shellJob();
    assert.notEqual(job?.id, heldJob.id);
    assert.equal(job?.holdsRun, false, '省略 timeout 派生只能观察');
    assert.ok(toolText(passive.at(-1)).includes('do not keep your final answer open') && !toolText(passive.at(-1)).includes('nohup'), '仅观察的外部宿主回执错误');
    assert.equal(job.status, 'running');
    const killed = await run({ tool: 'write', args: { path: `proc://${job.id}/kill`, content: '' } });
    assert.equal(observed.at(-1)?.name, 'write');
    assert.equal(observed.at(-1)?.error, true, '拒绝必须回到模型工具错误');
    assert.equal(approvals.length, 1, 'proc:// 停止必须逐次审批，不能继承文件授权');
    assert.equal(manager.getJob(job.id)?.status, 'running', '拒绝不能杀掉派生进程');
    const atSettle = provider.calls.length;
    const finished = Promise.withResolvers();
    const stop = manager.onJobsChanged(() => {
      if (manager.getJob(job.id)?.status === 'completed') finished.resolve();
    });
    try {
      await Bun.write(join(cwd, passiveName), '');
      const signal = AbortSignal.timeout(4000);
      await Promise.race([finished.promise, new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('仅观察的派生未结束')), { once: true });
      })]);
      await session.waitForIdle();
    } finally { stop(); }
    assert.equal(provider.calls.length, atSettle, '结算后的派生完成不得唤醒模型');
    assert.equal(manager.isJobResultConsumed(job.id), false, '仅观察的晚到结果尚未消费');
    const read = await run({ tool: 'read', args: { path: `proc://${job.id}/streams/0` } });
    assert.ok(toolText(read.at(-1)).includes(passiveOutput), '保留期内仍需能从 proc:// 取回输出');
    assert.equal(manager.isJobResultConsumed(job.id), false, 'proc:// 只读不能消费结果');
    assert.equal(provider.titleCalls.length, 0);
    const declarations = declarationFacts(held[0].tools, dirname(cwd));
    assert.ok(Object.keys(declarations).every(name => session.getActiveToolNames().includes(name))
      && Object.keys(declarations).length === session.getActiveToolNames().length, '供应商声明与实际顶层集合不一致');
    return { declarations,
      turns: { held: held.length, passive: passive.length, deniedStop: killed.length, readOutput: read.length },
      held: { holdsRun: heldJob.holdsRun, waitResultDelivered: true, duplicateResult: false },
      passive: { holdsRun: job.holdsRun, deniedStopKeptRunning: true, idleWakeRequests: 0, laterRead: true },
      approvals, titleRequests: provider.titleCalls.length };
  } finally {
    unlisten();
    await runtime.close();
    policy.dispose();
  }
}
