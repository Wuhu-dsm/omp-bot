/** Eval 门禁消费真实 Worker 工具和实例事实，不用模型正文代替工具结果。 */
import { check } from './s2-profile.mjs';

/** 等待必须在唯一 Eval 内真正结算，返回中需有完整的条目和独立校验值。 */
export function checkEvalProof(run, expected) {
  const calls = run.events('tool_start');
  const results = run.events('tool_end');
  const result = results[0];
  check(calls.length === 1 && calls[0].toolName === 'eval' && results.length === 1 &&
    result.toolName === 'eval' && result.toolCallId === calls[0].toolCallId && !result.isError,
  '根会话未以唯一真实 Eval 调用返回聚合结果');
  const starts = run.steps().filter(step => step.kind === 'start');
  const ends = run.steps().filter(step => step.kind === 'finish');
  check(starts.length === expected.length && new Set(starts.map(step => step.agentId)).size === expected.length &&
    ends.length === starts.length && starts.every(start => ends.some(end => end.agentId === start.agentId && end.status === 'done')),
  '实际 Eval 实例数量或原生终态与派发条目不符');
  const text = result.payload?.text ?? '';
  if (!expected[0].id) {
    check(text.includes(expected[0].marker), '真实代理的校验值没有经 Eval wait 返回');
  } else {
    check(/^Pool queue drained\.\s*$/m.test(text), '工作池聚合作业没有确认队列清空');
    const batches = text.split(/^## .+$/m).slice(1);
    for (const { id, marker } of expected) {
      const completed = batches.filter(batch => batch.split(/\r?\n/).some(line => line.startsWith(`- [${id}] completed — `)));
      check(completed.length === 1 && completed[0].includes(marker), '实际工作池条目缺少正确的独立校验值或完成状态');
    }
  }
  return starts;
}
