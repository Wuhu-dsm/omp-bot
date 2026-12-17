import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordedJobOutcome, SessionJobItem } from '@omp-bot/protocol';
import { JobDetails } from '../job-details';
import { jobRows } from '../job-model';
import { JobList } from '../job-list';

const running: SessionJobItem = {
  ref: { jobId: 'first', generation: 4, ownerId: 'agent-b', sessionInstanceId: 'live' },
  ownerName: '检查代理', ownerPath: [{ id: 'root', name: '主会话' }, { id: 'agent-a', name: '构建代理' }, { id: 'agent-b', name: '检查代理' }],
  type: 'bash', origin: 'shellChild', status: 'running', queued: false, label: '扫描回归输出',
  startedAt: 10, holdsRun: false, pendingDelivery: false, resultConsumed: false, completionPercent: 23,
};
const failed: SessionJobItem = {
  ...running, ref: { ...running.ref, jobId: 'failed', ownerId: 'agent-a' }, ownerName: '构建代理',
  status: 'failed', startedAt: 20, endedAt: 30, label: '构建失败', completionPercent: undefined,
};
const recorded: RecordedJobOutcome = {
  jobId: 'failed', generation: 4, anchorId: 'turn-a', type: 'bash', origin: 'shellChild', status: 'failed',
  startedAt: 20, endedAt: 30, label: '构建失败', exitCode: 7,
};

test('活动归属、明确进度与最近失败可见，结束项默认折叠且热冷不重复计数', () => {
  const rows = jobRows({ status: 'ready', sessionInstanceId: 'live', running: [running], recent: [failed],
    summary: { known: true, running: 1, pendingDelivery: 0 } }, [recorded]);
  const body = renderToStaticMarkup(<JobList {...rows} services={{ status: 'ready', items: [{
    id: 'svc', generation: '1', project: 'C:/项目', name: '预览', leases: 2, status: 'running',
  }] }} openJob={() => {}} openService={() => {}} />);
  const state = new Map<string, boolean>();
  new HTMLRewriter().on('details[data-job-group]', { element(el) {
    state.set(el.getAttribute('data-job-group')!, el.hasAttribute('open'));
  } }).transform(body);
  expect([...state]).toEqual([['active', true], ['recent', false], ['services', true]]);
  expect(body).toContain('data-owner-id="agent-b"');
  expect(body.indexOf('data-owner-id="agent-a"')).toBeGreaterThan(body.indexOf('data-owner-id="root"'));
  expect(body).not.toContain('data-job-row="failed"');
  expect(rows.recent.map(row => row.job.label)).toEqual(['构建失败']);
  expect(body).toContain('1 项失败');
  expect(body).toContain('23%');
  expect(body).not.toContain('0%');
  expect(body).toContain('2 份租约');
});

test('已结算的停止命令不再显示等待退出、持有本轮或停止控件', () => {
  const waiting = '已请求停止，正在等待命令退出。';
  const stop = () => undefined;
  const live = { ...running, holdsRun: true };
  const active = renderToStaticMarkup(<JobDetails detail={{ row: { kind: 'live', key: 'job', job: live },
    notice: { text: waiting, whileActive: true }, offline: false, loading: false, stopping: true, stop }} />);
  expect(active).toContain(waiting);
  expect(active).toContain('持有本轮');

  const stopped = renderToStaticMarkup(<JobDetails detail={{ row: { kind: 'live', key: 'job',
    job: { ...live, status: 'cancelled', endedAt: 30 } }, notice: { text: waiting, whileActive: true },
    offline: false, loading: false, stopping: true, stop }} />);
  expect(stopped).toContain('已停止');
  expect(stopped).not.toContain('正在等待命令退出');
  expect(stopped).not.toContain('持有本轮');
  expect(stopped).not.toContain('data-job-stop');
});

test('继承来的冷记录保留退出码，却没有可用的实时输出或停止入口', () => {
  const { active, recent } = jobRows(undefined, [recorded]);
  const body = renderToStaticMarkup(<JobDetails detail={{ row: recent[0], offline: false, loading: false }} />);
  expect(active).toHaveLength(0);
  expect(body).toContain('构建失败');
  expect(body).toContain('退出码 7');
  expect(body).not.toContain('data-job-stop');
  expect(body).not.toContain('data-job-output=');
});

test('概览紧凑列表不渲染额外监测说明卡片并保留最近结束分组，抽屉详情中仍安全渲染组件', () => {
  const job: SessionJobItem = { ...running, widget: { title: '真实测试阶段', state: 'live', updatedAt: 30,
    blocks: [{ kind: 'text', text: '<img src=\"https://sample.invalid/pixel.png\">' }] } };
  const rows = jobRows({ status: 'ready', sessionInstanceId: 'live', running: [job], recent: [failed],
    summary: { known: true, running: 1, pendingDelivery: 0 } }, []);
  const view = (activeExpanded: boolean) => renderToStaticMarkup(<JobList {...rows} compact activeExpanded={activeExpanded}
    openJob={() => {}} openService={() => {}} />);
  expect(view(false)).not.toContain('data-job-widget');
  const shown = view(true);
  expect(shown).not.toContain('data-job-widget');
  expect(shown).toContain('data-job-row="first"');
  expect(shown).toContain('data-job-group="recent"');
  expect(shown).toContain('最近结束');

  const detail = renderToStaticMarkup(<JobDetails detail={{ row: { kind: 'live', key: 'job', job },
    offline: false, loading: false }} />);
  expect(detail).toContain('data-job-widget="live"');
  expect(detail).toContain('&lt;img');
  expect(detail).not.toContain('<img');
});
