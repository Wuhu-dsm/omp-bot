import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  HostJobRef, RecordedJobOutcome, ServiceDirectory, ServiceItem, SessionJobInspectionResult, SessionJobsListResult,
} from '@omp-bot/protocol';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { inspectedJob, jobPanelStatus, jobRows, sameJobRef, sameServiceImpact, serviceKey, type JobRow } from './job-model';
import { useJobActions, type ActionNotice } from './job-actions';
import { jobInspection } from './job-inspection';
import { useVisibleQuery } from './visible-query';

/** 父工作区拥有右抽屉互斥、覆盖及收起后的焦点；可见性独立于抽屉挂载。 */
export interface JobNavigation {
  /** 保持已打开抽屉挂载，例如窗口被覆盖而暂停可见查询时。 */ open?: boolean;
  /** 展开抽屉并记录触发按钮的焦点。 */ onOpen(source?: HTMLElement): void;
  /** 返回概览或入口。 */ onClose(): void;
  /** 放大时通知工作区停用主列。 */ onExpand?(expanded: boolean): void;
}

type JobDisplay = 'overview' | 'full';
type Selection =
  | { /** 选中来源的会话。 */ chatId: string; /** 选中时的内核纪元。 */ scope?: string; /** 某项作业。 */ row: JobRow; /** 路由类型。 */ kind: 'job' }
  | { /** 选中来源的会话。 */ chatId: string; /** 选中时的内核纪元。 */ scope?: string; /** 某个服务实例的原始快照。 */ item: ServiceItem; /** 路由类型。 */ kind: 'service' };

interface JobDetail {
  /** 当前投影，离线时不把早先的运行快照冒充为活态。 */ row: JobRow;
  /** 当前纪元和归属下已查询的脱敏详情。 */ inspection?: SessionJobInspectionResult;
  /** 当前请求失败，早先输出只可作为快照阅读。 */ error?: true;
  /** 最新输出或原分支终态证实的退出码。 */ exitCode?: number;
  /** 当前不可连接的实时详情。 */ offline: boolean;
  /** 仍等待详情回执。 */ loading: boolean;
  /** 当前项的最新单停回执。 */ notice?: ActionNotice;
  /** 仅当前列表允许控制的一项提供此操作。 */ stop?: () => void;
  /** 当前项是否已有停止请求。 */ stopping?: true;
}
interface ServiceDetail {
  /** 当前选择的项目服务。 */ item: ServiceItem;
  /** 当前状态来自同实例的事实而非旧目录。 */ observed: boolean;
  /** 当前项的最新停止回执。 */ notice?: string;
  /** 正在发送停止或已确认停止。 */ stopping?: true;
  /** 只有可控的当前实例允许打开影响确认。 */ review?: () => void;
  /** 用户将要确认的精确服务及其影响。 */ confirmation?: ServiceItem;
  /** 确认期间实例、状态或租约发生变化。 */ changed: boolean;
  /** 重新核验后确认停止。 */ confirm(): void;
  /** 不停止，返回详情。 */ decline(): void;
}

/** 综合入口和详情共用同一份可见数据与选择，而非各自请求。 */
export interface JobPanel {
  /** 当前是否展开抽屉。 */ open: boolean;
  /** 是否有摘要可以展示。 */ available: boolean;
  /** 活动作业。 */ active: readonly JobRow[];
  /** 已结束及只读冷记录。 */ recent: readonly JobRow[];
  /** 项目服务；只呈现当前纪元的目录。 */ services?: ServiceDirectory;
  /** 作业读取失败或不能确定状态。 */ uncertain: boolean;
  /** 首次获取可见视图尚未返回。 */ loading: boolean;
  /** 概览活动组是否展开；折叠时只发起不生成组件的查询。 */ overviewActiveOpen: boolean;
  /** 更新概览活动组。 */ setOverviewActive(open: boolean): void;
  /** 当前会话，用于抽屉内部的焦点和阅读状态归属。 */ chatId: string;
  /** 所选作业详情。 */ job?: JobDetail;
  /** 所选服务详情。 */ service?: ServiceDetail;
  /** 显示作业。 */ openJob(row: JobRow, source: HTMLElement): void;
  /** 显示服务。 */ openService(item: ServiceItem, source: HTMLElement): void;
  /** 返回抽屉里的完整列表。 */ back(): void;
  /** 收起抽屉并还给工作区。 */ close(): void;
  /** 通知父级抽屉的放大状态变化。 */ expand(expanded: boolean): void;
  /** 主动刷新后台服务目录（停止服务后同步状态）。 */ refreshServices(): void;
}

function listInterval(next?: SessionJobsListResult) {
  return !next || next.running.length || next.summary.pendingDelivery || !next.summary.known && next.status === 'ready' ? 1500 : 0;
}
function serviceInterval(next?: ServiceDirectory) {
  return next?.status === 'disabled' || next?.status === 'inactive' ? 0 : 2400;
}
function keepViews(previous: SessionJobsListResult | undefined, next: SessionJobsListResult) {
  if (previous?.status !== 'ready' || next.status !== 'ready' || previous.sessionInstanceId !== next.sessionInstanceId) return next;
  const views = new Map([...previous.running, ...previous.recent].filter(item => item.widget || item.caption)
    .map(item => [item.ref.jobId, item]));
  if (!views.size) return next;
  const merge = (item: SessionJobsListResult['running'][number]) => {
    const earlier = views.get(item.ref.jobId);
    if (!earlier || !sameJobRef(earlier.ref, item.ref)) return item;
    return { ...item, caption: item.caption ?? earlier.caption, widget: item.widget ?? earlier.widget };
  };
  return { ...next, running: next.running.map(merge), recent: next.recent.map(merge) };
}

const unknownServices: ServiceDirectory = { status: 'unknown', items: [] };
const noRecords: readonly RecordedJobOutcome[] = [];

/** 只读查询限于当前可见布局；任何控制同时绑定 Tab、纪元与具体实例。 */
export function useJobPanel(chat: Chat, display: JobDisplay | undefined, navigation?: JobNavigation): JobPanel {
  const host = useWorkbench(state => state.client.host);
  const overviewOpen = useWorkbench(state => state.overviewOpen);
  const tabId = chat.tab?.tabId;
  const runtimeEpoch = chat.tab?.runtimeEpoch;
  const scope = tabId && runtimeEpoch !== undefined && chat.tab?.status === 'ready' ? JSON.stringify([tabId, runtimeEpoch]) : undefined;
  const open = navigation?.open ?? (display === 'full');
  const [selection, setSelection] = useState<Selection>();
  const [fold, setFold] = useState<{ chatId: string; open: boolean }>();
  useLayoutEffect(() => {
    if (!overviewOpen) setFold(undefined);
  }, [overviewOpen]);
  const overviewActiveOpen = fold?.chatId !== chat.id || fold.open;
  const selected = open && selection?.chatId === chat.id ? selection : undefined;
  const mode = display === 'overview' && !overviewActiveOpen || display === 'full' && selected ? undefined : display;
  const list = useVisibleQuery(scope, display !== undefined,
    useCallback(() => host.listSessionJobs(tabId!, mode), [host, tabId, mode]), listInterval, chat.jobs,
    mode === 'overview' ? undefined : keepViews);
  const directory = useVisibleQuery(scope, display !== undefined,
    useCallback(() => host.listProjectServices(tabId!, runtimeEpoch!), [host, tabId, runtimeEpoch]), serviceInterval, chat.services);
  const records = useMemo(() => {
    let recorded: RecordedJobOutcome[] | undefined;
    for (const turn of chat.turns ?? []) if (turn.jobs?.length) (recorded ??= []).push(...turn.jobs);
    return recorded ?? noRecords;
  }, [chat.turns]);
  const rows = useMemo(() => jobRows(list.current?.data, records), [list.current?.data, records]);
  const selectedJob = selected?.kind === 'job' ? selected : undefined;
  const sameScope = !!scope && selectedJob?.scope === scope;
  const listed = sameScope && selectedJob
    ? rows.active.find(row => row.key === selectedJob.row.key) ?? rows.recent.find(row => row.key === selectedJob.row.key) : undefined;
  const archived = selectedJob && rows.recent.find(row => row.kind === 'recorded' && row.key === selectedJob.row.key);
  const lastListed = useRef<{ selection: Selection; row: JobRow }>(undefined);
  useLayoutEffect(() => {
    if (selectedJob && listed?.kind === 'live') lastListed.current = { selection: selectedJob, row: listed };
    else if (lastListed.current?.selection !== selectedJob || !sameScope) lastListed.current = undefined;
  }, [selectedJob, listed, sameScope]);
  // 最近列表滚动时，同一纪元保留对最后核验归属的读取；但不能用它恢复停止按钮。
  const remembered = lastListed.current?.selection === selectedJob ? lastListed.current?.row : selectedJob?.row;
  const liveRow = listed?.kind === 'live' ? listed : sameScope && remembered?.kind === 'live' ? remembered : undefined;
  const row = liveRow && archived?.kind === 'recorded'
    ? { ...liveRow, job: { ...liveRow.job, status: archived.job.status, endedAt: archived.job.endedAt } }
    : liveRow ?? archived ?? remembered;
  const ref = liveRow?.job.ref;
  const { jobId, generation, ownerId, sessionInstanceId } = ref ?? {};
  const inspectionKey = ref ? JSON.stringify([scope, sessionInstanceId, jobId, generation, ownerId]) : undefined;
  const hostRef = useMemo((): HostJobRef | undefined => tabId && runtimeEpoch !== undefined && sessionInstanceId && jobId &&
    ownerId && generation !== undefined ? { tabId, runtimeEpoch, sessionInstanceId, jobId, generation, ownerId } : undefined,
  [tabId, runtimeEpoch, sessionInstanceId, jobId, generation, ownerId]);
  const inspection = useVisibleQuery(inspectionKey, display === 'full',
    useCallback(() => host.inspectSessionJob(hostRef!), [host, hostRef]), jobInspection.interval, row?.job.status,
    jobInspection.merge, jobInspection.stopAfter);
  const details = inspection.current?.data;
  const refreshJob = useCallback(() => { list.refresh(); inspection.refresh(); }, [list.refresh, inspection.refresh]);
  const actions = useJobActions(chat.id, refreshJob, directory.refresh);

  let job: JobDetail | undefined;
  if (selectedJob && row) {
    const observed = inspectedJob(row, details);
    const offline = selectedJob.row.kind === 'live' &&
      (selectedJob.scope !== scope || list.current?.data?.status === 'inactive');
    const stale = observed.kind === 'live' && observed.job.status === 'running' &&
      (offline || list.current?.error || details && details.status !== 'ok');
    const action = inspectionKey ? actions.notes[inspectionKey] : undefined;
    const canStop = display === 'full' && hostRef && listed?.kind === 'live' && listed.job.canCancel && !list.current?.error &&
      (!details || details.status === 'ok') && observed.job.status === 'running';
    job = { row: stale ? { ...observed, job: { ...observed.job, status: 'unknown', canCancel: undefined } } : observed,
      inspection: details, error: inspection.current?.error,
      exitCode: details?.exitCode ?? (archived?.kind === 'recorded' ? archived.job.exitCode : undefined),
      offline, loading: !!hostRef && !inspection.current,
      notice: action, stopping: action?.locked,
      stop: canStop && inspectionKey ? () => { void actions.cancelJob(inspectionKey, hostRef); } : undefined };
  }

  const services = directory.current?.error ? unknownServices : directory.current?.data;
  let service: ServiceDetail | undefined;
  if (selected?.kind === 'service') {
    const key = serviceKey(selected.item);
    const actionKey = JSON.stringify([selected.scope, key]);
    const current = selected.scope === scope && services?.status === 'ready'
      ? services.items.find(item => serviceKey(item) === key) : undefined;
    const action = actions.notes[actionKey];
    const confirmation = scope && actions.sameReview(selected.item, scope) ? actions.review?.item : undefined;
    const item = action?.stopped ? { ...(current ?? selected.item), status: 'stopped' as const, canStop: undefined }
      : current ?? { ...selected.item, status: 'unknown' as const, canStop: undefined };
    service = { item, observed: !!current || !!action?.stopped, notice: action?.text, stopping: action?.locked,
      confirmation, changed: !!confirmation && (!sameServiceImpact(confirmation, current) || display !== 'full'),
      review: display === 'full' && scope && current?.canStop && (current.status === 'running' || current.status === 'starting')
        ? () => actions.reviewService(current, scope) : undefined,
      confirm: () => {
        if (scope && tabId && runtimeEpoch !== undefined && display === 'full') {
          void actions.confirmService(actionKey, scope, { tabId, runtimeEpoch }, current);
        } else actions.closeReview();
      },
      decline: actions.closeReview };
  }

  const status = jobPanelStatus({ live: !!scope, visible: display !== undefined, rows, jobs: chat.jobs, services: chat.services,
    list: list.current, directory: directory.current });
  const back = () => { actions.closeReview(); setSelection(undefined); };
  return { ...rows, ...status, chatId: chat.id, open, services, job, service, overviewActiveOpen,
    setOverviewActive: value => setFold({ chatId: chat.id, open: value }),
    openJob: (row, source) => {
      actions.closeReview(); setSelection({ kind: 'job', row, scope, chatId: chat.id });
      if (!open) navigation?.onOpen(source);
    },
    openService: (item, source) => {
      actions.closeReview(); setSelection({ kind: 'service', item, scope, chatId: chat.id });
      if (!open) navigation?.onOpen(source);
    },
    back,
    close: () => { back(); navigation?.onClose(); },
    expand: value => navigation?.onExpand?.(value),
    refreshServices: directory.refresh,
  };
}
