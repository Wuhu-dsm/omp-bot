/** 使用普通工具证据形状验收显式闭合的工作池结果；不启动模型或桌面。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkEvalProof } from './s2-eval-proof.mjs';

const expected = [{ id: 's2-pool#1', marker: 'RAND-A' }, { id: 's2-pool#2', marker: 'RAND-B' }];
const output = 'Pool `s2-pool` completed (2 item(s), 2 batch(es)).\n\n' +
  '## batch-1 · agent `one` · completed\n- [s2-pool#1] completed — 第一项\n\nRAND-A\n' +
  '## batch-2 · agent `two` · completed\n- [s2-pool#2] completed — 第二项\n\nRAND-B\n\nPool queue drained.';
function evidence(text = output, tools = ['eval']) {
  const calls = tools.map((toolName, index) => ({ toolName, toolCallId: `call-${index}` }));
  return { steps: () => [{ kind: 'start', agentId: 'a' }, { kind: 'start', agentId: 'b' },
    { kind: 'finish', agentId: 'a', status: 'done' }, { kind: 'finish', agentId: 'b', status: 'done' }],
  events: kind => kind === 'tool_start' ? calls : [{ ...calls[0], isError: false, payload: { text } }] };
}

test('仅一次原生 Eval，截图之外仍要求作业实际聚合两个闭合结果', () => {
  assert.equal(checkEvalProof(evidence(), expected).length, 2);
  assert.throws(() => checkEvalProof(evidence(output.replace('RAND-B', 'RAND-A')), expected), /条目/);
  assert.throws(() => checkEvalProof(evidence(output.replace('Pool queue drained.', '')), expected), /清空/);
  assert.throws(() => checkEvalProof(evidence(output, ['eval', 'wait']), expected), /唯一/);
});
