import { useState, type ReactNode } from 'react';
import { AlertCircle, Check, ChevronRight, CircleDot, Clock3, Server, SquareTerminal, Workflow } from 'lucide-react';
import type { ServiceDirectory, ServiceItem } from '@omp-bot/protocol';
import { LoadingState } from '../components/ui';
import { jobState, jobTitle, serviceKey, type JobRow } from './job-model';
import {
  JOB_CHEVRON, JOB_COUNT, JOB_FAILURES, JOB_GROUP, JOB_GROUP_SUMMARY, JOB_LIST, JOB_LIST_NOTE,
  JOB_OWNER, JOB_OWNER_TREE, JOB_ROW, JOB_ROW_PROGRESS, JOB_ROW_STATE, JOB_ROW_TITLE, JOB_STATUS, JOB_TASK,
} from './styles';

interface ListProps {
  /** 活动的普通作业，不包括子代理本身和服务。 */ active: readonly JobRow[];
  /** 最近结束和原分支可回看的作业。 */ recent: readonly JobRow[];
  /** 项目服务的独立目录。 */ services?: ServiceDirectory;
  /** 监测视图使用占用较小的概览版。 */ compact?: boolean;
  /** 父面板记录概览活动组是否真正可见。 */ activeExpanded?: boolean;
  /** 原生折叠后的可见性变更。 */ onActiveExpanded?(expanded: boolean): void;
  /** 查询状态尚不能确认时不展示零条。 */ uncertain?: boolean;
  /** 当前视图还没有取回快照。 */ loading?: boolean;
  /** 选择作业；父导航需保留触发节点以恢复焦点。 */ openJob(row: JobRow, source: HTMLElement): void;
  /** 选择项目中的具体服务实例。 */ openService(item: ServiceItem, source: HTMLElement): void;
}

export const jobStatusText = {
  running: '运行中', queued: '排队中', completed: '已完成', failed: '失败', cancelled: '已停止', unknown: '状态未知',
} as const;
export const serviceStatusText = {
  starting: '启动中', running: '运行中', stopped: '已停止', failed: '失败', unknown: '状态未知',
} as const;

/** 将原有原生折叠动作保留在同一个列表中，不由后台更新强行打开。 */
function Group({ group, label, count, note, children, expanded, onExpanded }: {
  /** 当前列表分组。 */ group: 'active' | 'recent' | 'services';
  /** 用户可读标题。 */ label: string;
  /** 只计算当前组里的作业或服务。 */ count: number;
  /** 折叠时仍露出的失败统计。 */ note?: string;
  /** 分组实际内容。 */ children: ReactNode;
  /** 概览活动组由面板记录，因为会影响原生生成条件。 */ expanded?: boolean;
  /** 报告原生组开合。 */ onExpanded?(value: boolean): void;
}) {
  const [open, setOpen] = useState(group !== 'recent');
  const revealed = expanded ?? open;
  return <details className={JOB_GROUP} data-job-group={group} open={revealed}>
    <summary className={JOB_GROUP_SUMMARY} onClick={event => { event.preventDefault(); (onExpanded ?? setOpen)(!revealed); }}>
      <ChevronRight className={JOB_CHEVRON} size={13} /><span>{label}</span><small className={JOB_COUNT}>{count}</small>
      {note && <small className={JOB_FAILURES}>{note}</small>}</summary>
    {revealed && children}
  </details>;
}

interface OwnerNode {
  /** Worker 核对的当前层级 ID。 */ id: string;
  /** 脱敏的当前层级名称。 */ name: string;
  /** 直属作业。 */ jobs: JobRow[];
  /** 直属下级所有者，按 ID 而非名称区分。 */ children: Map<string, OwnerNode>;
}

function byOwner(rows: readonly JobRow[]) {
  const root = new Map<string, OwnerNode>();
  const historical: JobRow[] = [];
  for (const row of rows) {
    if (row.kind === 'recorded') { historical.push(row); continue; }
    let layer = root;
    let node: OwnerNode | undefined;
    for (const { id, name } of row.job.ownerPath ?? [{ id: row.job.ref.ownerId, name: row.job.ownerName ?? '归属未知' }]) {
      node = layer.get(id);
      if (!node) {
        node = { id, name, jobs: [], children: new Map() };
        layer.set(id, node);
      }
      layer = node.children;
    }
    node?.jobs.push(row);
  }
  return { owners: root, historical };
}

function JobButton({ row, openJob, uncertain }: Pick<ListProps, 'openJob' | 'uncertain'> & {
  /** 具体作业。 */ row: JobRow;
}) {
  const state = uncertain && row.job.status === 'running' ? 'unknown' : jobState(row);
  const title = jobTitle(row);
  const id = row.kind === 'live' ? row.job.ref.jobId : row.job.jobId;
  const percent = row.kind === 'live' && typeof row.job.completionPercent === 'number' ? row.job.completionPercent : undefined;
  return <li className={JOB_TASK}>
    <button type="button" className={JOB_ROW} onClick={event => openJob(row, event.currentTarget)} data-job-row={id} data-job-status={state}
      title={`${title} · ${jobStatusText[state]}`}>
      {row.job.type === 'eval' ? <Workflow size={15} /> : <SquareTerminal size={15} />}
      <span className={JOB_ROW_TITLE} data-job-caption={row.kind === 'live' && row.job.caption ? true : undefined}>{title}</span>
      <span className={JOB_ROW_STATE}><JobStatus state={state} />
        {percent !== undefined && <span className={JOB_ROW_PROGRESS} data-job-progress>{percent}%</span>}</span>
    </button>
  </li>;
}

/** 显示原生状态，弱动效只用于真正运行的实例。 */
export function JobStatus({ state }: { /** 经过排队投影的作业状态。 */ state: keyof typeof jobStatusText }) {
  const Icon = state === 'failed' ? AlertCircle : state === 'completed' ? Check : state === 'queued' ? Clock3 : CircleDot;
  return <span className={JOB_STATUS} data-job-status={state}><Icon size={12} aria-hidden="true" />{jobStatusText[state]}</span>;
}

function Owners({ nodes, openJob, uncertain }: Pick<ListProps, 'openJob' | 'uncertain'> & {
  /** 当前一层的真实作业所有者。 */ nodes: ReadonlyMap<string, OwnerNode>;
}) {
  return <ul className={JOB_OWNER_TREE}>
    {Array.from(nodes.values(), node => <li key={node.id}>
      <div className={JOB_OWNER} data-job-owner data-owner-id={node.id} title={node.name}>{node.name}</div>
      {!!node.jobs.length && <ul>{node.jobs.map(row => <JobButton row={row} key={row.key} openJob={openJob} uncertain={uncertain} />)}</ul>}
      {!!node.children.size && <Owners nodes={node.children} openJob={openJob} uncertain={uncertain} />}
    </li>)}
  </ul>;
}

function Jobs({ rows, openJob, uncertain }: Pick<ListProps, 'openJob' | 'uncertain'> & {
  /** 同生命周期分组的条目。 */ rows: readonly JobRow[];
}) {
  const { owners, historical } = byOwner(rows);
  return <>
    {!!owners.size && <Owners nodes={owners} openJob={openJob} uncertain={uncertain} />}
    {!!historical.length && <ul>{historical.map(row => <JobButton row={row} key={row.key} openJob={openJob} />)}</ul>}
  </>;
}

/** 将状态分组分别呈现于综合概览和抽屉，活动迁入最近结束时不影响抽屉选中项。 */
export function JobList({ active, recent, services, openJob, openService, uncertain, loading,
  activeExpanded, onActiveExpanded }: ListProps) {
  const failed = recent.reduce((count, row) => count + Number(row.job.status === 'failed'), 0);
  const liveServices = services?.status === 'ready' ? services.items : undefined;
  return <div className={JOB_LIST}>
    {!!active.length && <Group group="active" label="后台命令" count={active.length} expanded={activeExpanded} onExpanded={onActiveExpanded}>
      <Jobs rows={active} openJob={openJob} uncertain={uncertain} />
    </Group>}
    {!!recent.length && <Group group="recent" label="最近结束" count={recent.length} note={failed ? `${failed} 项失败` : undefined}>
      <Jobs rows={recent} openJob={openJob} />
    </Group>}
    {!!liveServices?.length && <Group group="services" label="项目服务" count={liveServices.length}>
      <ul>{liveServices.map(service => <li key={serviceKey(service)}>
        <button type="button" className={JOB_ROW} data-service-row={service.id} data-service-status={service.status}
          onClick={event => openService(service, event.currentTarget)} title={`${service.name} · ${service.project}`}>
          <Server size={15} /><span className={JOB_ROW_TITLE}>{service.name}<small>{service.project}</small></span>
          <span className={JOB_ROW_STATE}><span>{serviceStatusText[service.status]}</span><small data-service-leases>{service.leases} 份租约</small></span>
        </button>
      </li>)}</ul>
    </Group>}
    {services?.status === 'unknown' && <p className={JOB_LIST_NOTE}>暂时无法确认项目服务状态。</p>}
    {uncertain && <p className={JOB_LIST_NOTE}>暂时无法确认后台命令状态。</p>}
    {loading && !active.length && !recent.length && !liveServices?.length && <LoadingState variant="inline" className={JOB_LIST_NOTE} label="正在查看后台活动…" />}
  </div>;
}
