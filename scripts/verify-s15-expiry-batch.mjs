import assert from 'node:assert/strict';
import { bash, reply, tool, toolOutput, until } from './verify-s15-jobs-runtime.mjs';

/** 同一 Bash 派生两项；实际 wait 批量恢复两个晚到结果，并保留原工具归属。 */
export async function batch(runtime) {
  const { facade, provider } = runtime;
  const tab = 'batch';
  const session = await runtime.addTab(tab);
  const fixtures = await Promise.all([runtime.make('batch-first'), runtime.make('batch-second', { exitCode: 27 })]);
  const refs = [];
  assert.equal((await runtime.send(tab, '同一条 Bash 派生两个仅观察作业，立刻结算。', [
    bash(fixtures.map(probe => `${probe.command} &`).join('\n')), reply(),
  ])).completed, true);
  for (const probe of fixtures) {
    const { pid } = await runtime.observe(probe);
    const jobs = (await facade.listSessionJobs(tab)).running;
    const candidates = await Promise.all(jobs.map(job => facade.inspectSessionJob(runtime.ref(tab, job))));
    const result = candidates.find(detail => detail.pids?.includes(pid));
    assert.ok(result?.item.toolCallId && !result.item.holdsRun);
    refs.push(runtime.ref(tab, result.item));
  }
  assert.equal(new Set(refs.map(ref => ref.jobId)).size, 2);
  await Promise.all(fixtures.map(probe => probe.signal('release')));
  const settled = await Promise.all(refs.map(ref => until('晚到作业终态未到达', () => facade.inspectSessionJob(ref), row => row.item?.endedAt)));
  assert.deepEqual(settled.map(row => row.item.status), ['completed', 'failed']);
  assert.deepEqual(settled.map(row => row.item.resultConsumed), [false, false]);
  assert.equal(provider.calls.length, 2);
  assert.equal((await runtime.send(tab, '一次 wait 批量取回已完成的两项结果。', [tool('wait'), reply()])).completed, true);
  assert.equal(provider.calls.length, 4);
  const request = provider.calls.at(-1);
  const output = String(toolOutput(request, 3));
  assert.match(output, /Completed \(2\)/);
  for (const probe of fixtures) {
    assert.ok(output.includes(probe.marker));
    assert.equal(request.messages.filter(message => ['tool', 'user'].includes(message.role) &&
      JSON.stringify(message.content).includes(probe.marker)).length, 1);
  }
  const consumed = await Promise.all(refs.map(ref => facade.inspectSessionJob(ref)));
  assert.deepEqual(consumed.map(row => row.item.resultConsumed), [true, true]);
  assert.deepEqual(consumed.map(row => row.exitCode), [0, 27]);
  const transcript = (await facade.readColdTranscript(session.sessionFile)).flatMap(entry => entry.recording ? [entry.recording] : []);
  assert.equal(transcript.length, 2);
  assert.equal(transcript[0].jobs.length, 2);
  const joined = refs.map(ref => transcript[0].jobs.find(job => job.jobId === ref.jobId && job.generation === ref.generation));
  assert.deepEqual(joined.map(job => job.exitCode), [0, 27]);
  assert.equal(new Set(joined.map(job => job.toolCallId)).size, 1);
  assert.ok(joined[0].toolCallId);
  assert.ok(!transcript[1].jobs?.some(job => refs.some(ref => ref.jobId === job.jobId && ref.generation === job.generation)));
  runtime.note('batched_wait', { refs, originalAnchor: transcript[0].anchorId, originalCall: joined[0].toolCallId,
    waitAnchor: transcript[1].anchorId, exitCodes: [0, 27], consumed: [true, true], carriersPerResult: 1, duplicateTerminal: false });
}
