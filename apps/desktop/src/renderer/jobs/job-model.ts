import type {
  RecordedJobOutcome, ServiceDirectory, ServiceItem, SessionJobItem, SessionJobInspectionResult,
  SessionJobsListResult, SessionJobsSummary, SessionServicesSummary,
} from '@omp-bot/protocol';
import type { VisibleSnapshot } from './visible-query';

/** 实例标识独立于当前所有者，移交不打断详情阅读。 */
export type JobRow =
  | { /** 作业关联键。 */ key: string; /** 本次内核的查询结果。 */ kind: 'live'; /** 当前作业。 */ job: SessionJobItem }
  | { /** 作业关联键。 */ key: string; /** 由当前分支的日志恢复。 */ kind: 'recorded'; /** 脱敏终态。 */ job: RecordedJobOutcome };

function jobKey(id: string, generation: number, startedAt: number) {
  return JSON.stringify([id, generation, startedAt]);
}

/** 只在同一 ID、代次和真实启动时间都一致时，让内核的列表覆盖日志终态。 */
export function jobRows(list: SessionJobsListResult | undefined, records: readonly RecordedJobOutcome[]) {
  const active: JobRow[] = [];
  const recent: JobRow[] = [];
  const seen = new Set<string>();
  if (list?.status === 'ready') {
    for (const job of [...list.running, ...list.recent]) {
      if (job.type === 'task') continue;
      const key = jobKey(job.ref.jobId, job.ref.generation, job.startedAt);
      if (seen.has(key)) continue;
      seen.add(key);
      (job.status === 'running' ? active : recent).push({ key, kind: 'live', job });
    }
  }
  for (let index = records.length - 1; index >= 0; index--) {
    const job = records[index];
    if (job.type === 'task') continue;
    const key = jobKey(job.jobId, job.generation, job.startedAt);
    if (seen.has(key)) continue;
    seen.add(key);
    recent.push({ key, kind: 'recorded', job });
  }
  recent.sort((a, b) => (b.job.endedAt ?? b.job.startedAt) - (a.job.endedAt ?? a.job.startedAt));
  return { active, recent };
}

/** 未打开的窄窗依靠真实推送提示入口，只有实际列表会将代理从普通作业区剔除。 */
export function jobPanelStatus({ live, visible, rows, jobs, services, list, directory }: {
  /** 当前会话是否有可连接的纪元。 */ live: boolean;
  /** 当前入口或抽屉是否实际可见。 */ visible: boolean;
  /** 已投影的实际行。 */ rows: { /** 活动。 */ active: readonly JobRow[]; /** 结束。 */ recent: readonly JobRow[] };
  /** 当前宿主作业摘要；含子代理，不直接展示此计数。 */ jobs?: SessionJobsSummary;
  /** 当前宿主服务摘要。 */ services?: SessionServicesSummary;
  /** 最后一次列表查询。 */ list?: VisibleSnapshot<SessionJobsListResult>;
  /** 最近的服务目录查询。 */ directory?: VisibleSnapshot<ServiceDirectory>;
}) {
  const listCurrent = list && list.revision === jobs;
  const directoryCurrent = directory && directory.revision === services;
  const hinted = live && (!listCurrent && !!(jobs?.running || jobs?.pendingDelivery) ||
    !directoryCurrent && !!(services?.starting || services?.heldLeases));
  const known = listCurrent && list.data?.status === 'ready' ? list.data.summary.known : jobs?.known;
  const uncertain = live && (!!list?.error || known === false);
  const loading = live && visible && (!listCurrent || !directoryCurrent);
  const available = !!(rows.active.length || rows.recent.length || directory?.data?.items.length ||
    directory?.data?.status === 'unknown' || directory?.error || uncertain || hinted);
  return { available, uncertain, loading };
}

/** 从列表行读取状态；排队不能被渲染成正在执行。 */
export function jobState(row: JobRow) {
  return row.kind === 'live' && row.job.status === 'running' && row.job.queued ? 'queued' : row.job.status;
}

/** 作业行名称优先使用原生简述和实际调用用途。 */
export function jobTitle(row: JobRow) {
  return (row.kind === 'live' && (row.job.caption || row.job.intent)) || row.job.label;
}

/** 查看同一实例时，控制必须使用列表最新已确认的归属与代次。 */
export function sameJobRef(a: SessionJobItem['ref'] | undefined, b: SessionJobItem['ref']) {
  return !!a && a.sessionInstanceId === b.sessionInstanceId && a.jobId === b.jobId && a.ownerId === b.ownerId && a.generation === b.generation;
}

/** 详情回执来自被查询的引用；移交后不复用旧归属的输出。 */
export function inspectedJob(row: JobRow, inspection: SessionJobInspectionResult | undefined): JobRow {
  if (row.kind !== 'live' || !inspection?.item || !sameJobRef(inspection.item.ref, row.job.ref) ||
    row.job.status !== 'running' && inspection.item.status === 'running') return row;
  const { caption, widget, ownerPath } = row.job;
  return { ...row, job: { ...inspection.item, ownerPath: inspection.item.ownerPath ?? ownerPath,
    caption: caption ?? inspection.item.caption, widget: widget ?? inspection.item.widget } };
}

/** 服务代次不是名称或 PID；同一个名字重启后是不同实例。 */
export function serviceKey(item: ServiceItem) {
  return JSON.stringify([item.project, item.id, item.generation]);
}

/** 服务停止确认仅对用户看到的这次运行和租约影响有效。 */
export function sameServiceImpact(shown: ServiceItem, current: ServiceItem | undefined) {
  return !!current?.canStop && serviceKey(shown) === serviceKey(current) &&
    shown.name === current.name && shown.leases === current.leases && shown.status === current.status &&
    (current.status === 'starting' || current.status === 'running');
}
