import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ServiceItem } from '@omp-bot/protocol';
import { ServiceDetails, ServiceImpact } from '../job-details';
import { jobPanelStatus, sameServiceImpact } from '../job-model';

const service: ServiceItem = { project: 'D:/项目', name: '预览服务', id: 'instance-a', generation: 'g1', status: 'running', leases: 3, canStop: true };

test('窄窗未打开时有真实活动即可进入概览；列表排除 task 后不留下虚假的空分组', () => {
  const jobs = { known: true, running: 1, pendingDelivery: 0 };
  const rows = { active: [], recent: [] };
  expect(jobPanelStatus({ live: true, visible: false, rows, jobs }).available).toBe(true);
  expect(jobPanelStatus({ live: false, visible: false, rows, jobs }).available).toBe(false);
  expect(jobPanelStatus({ live: true, visible: true, rows, jobs, list: { key: 'epoch', revision: jobs, data: {
    status: 'ready', sessionInstanceId: 'test', running: [], recent: [], summary: { known: true, running: 0, pendingDelivery: 0 },
  } } }).available).toBe(false);
});

test('受影响的租约或同名服务的实例变更时，旧确认不能用于停止', () => {
  expect(sameServiceImpact(service, service)).toBe(true);
  expect(sameServiceImpact(service, { ...service, id: 'instance-b', generation: 'g2' })).toBe(false);
  expect(sameServiceImpact(service, { ...service, leases: 4 })).toBe(false);
  expect(sameServiceImpact(service, { ...service, canStop: undefined })).toBe(false);
  const confirmation = renderToStaticMarkup(<ServiceImpact item={service} />);
  expect(confirmation).toContain('D:/项目');
  expect(confirmation).toContain('instance-a');
  expect(confirmation).toContain('g1');
  expect(confirmation).toContain('3 份');
});

test('服务目录丢失时只显示上次租约，不伪造可用状态和停止权限', () => {
  const body = renderToStaticMarkup(<ServiceDetails detail={{ item: { ...service, status: 'unknown', canStop: undefined },
    observed: false, changed: false, confirm() {}, decline() {}, }} />);
  expect(body).toContain('状态未知');
  expect(body).toContain('上次查阅：');
  expect(body).not.toContain('data-service-stop');
});
