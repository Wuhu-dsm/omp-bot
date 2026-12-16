import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionJobInspectionResult, SessionJobItem } from '@omp-bot/protocol';
import { JobDetails } from '../job-details';
import { jobInspection } from '../job-inspection';
import { inspectedJob } from '../job-model';

const initial: SessionJobItem = {
  ref: { jobId: 'test', ownerId: 'root', sessionInstanceId: 'instance', generation: 2 },
  status: 'running', type: 'bash', origin: 'command', label: '定向检查', startedAt: 10,
  holdsRun: true, queued: false, pendingDelivery: false, resultConsumed: false,
};
const ended: SessionJobInspectionResult = { status: 'ok', item: { ...initial,
  status: 'failed', endedAt: 30, holdsRun: false, pendingDelivery: true },
  exitCode: 7, outputTail: '最后证据', outputFirstLine: 40, outputTruncated: true };

test('同一已打开详情在没有摘要更新时也能低频核实过期，保留上次已证实的结算和输出', () => {
  const activeDelay = jobInspection.interval({ status: 'ok', item: initial });
  const terminalDelay = jobInspection.interval(ended);
  expect(terminalDelay).toBeGreaterThanOrEqual(activeDelay * 3);
  expect(jobInspection.interval(undefined, ended)).toBe(terminalDelay);

  const expired = jobInspection.merge(ended, { status: 'expired' });
  expect(jobInspection.interval(expired)).toBe(0);
  expect(jobInspection.stopAfter(expired)).toBe(true);
  const row = inspectedJob({ kind: 'live', key: 'test', job: initial }, expired);
  const body = renderToStaticMarkup(<JobDetails detail={{ row, inspection: expired, exitCode: expired.exitCode,
    offline: false, loading: false }} />);
  expect(body).toContain('输出记录已过期');
  expect(body).toContain('data-job-status="failed"');
  expect(body).toContain('退出码 7');
  expect(body).toContain('data-job-line="40"');
  expect(body).toContain('最后证据');
  expect(body).not.toContain('data-job-stop');
  expect(body).not.toContain('等待交付');
});

test('不可用的原归属不会以过期为由复用已缓存输出', () => {
  expect(jobInspection.merge(ended, { status: 'not_found' })).toEqual({ status: 'not_found' });
});
