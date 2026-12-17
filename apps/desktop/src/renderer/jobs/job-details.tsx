import { useRef } from 'react';
import { AlertTriangle, Square } from 'lucide-react';
import type { ServiceItem, SessionJobInspectionResult } from '@omp-bot/protocol';
import { cn } from '../lib/cn';
import { CopyButton } from '../components/markdown/copy';
import { HighlightedText } from '../components/markdown/syntax';
import { Dialog, LoadingState } from '../components/ui';
import { JobStatus, serviceStatusText } from './job-list';
import { jobState, jobTitle } from './job-model';
import { JobOutput } from './job-output';
import { JobWidget } from './job-widget';
import {
  JOB_CARD, JOB_COMMAND_PRE, JOB_CONFIRM, JOB_CONFIRM_ACTIONS, JOB_CONFIRM_OVERLAY, JOB_DANGER_BUTTON,
  JOB_DANGER_TEXT, JOB_DETAIL_HEADING, JOB_FACTS, JOB_IMPACT, JOB_INSPECTION, JOB_NOTICE, JOB_OUTPUT_HEAD,
  JOB_STATUS, JOB_TEXT_BUTTON, JOB_TIMES,
} from './styles';
import type { JobPanel } from './use-job-panel';

const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hour12: false });
const inspectionText: Partial<Record<SessionJobInspectionResult['status'], string>> = {
  expired: '输出记录已过期。',
  not_found: '该命令已不可查看，可能已移交或移出当前会话。',
  inactive: '会话已离线，无法读取实时输出。',
  uninitialized: '会话未就绪，无法读取实时输出。',
};

/** 只显示协议允许读取的脱敏命令和原始输出尾部。 */
export function JobDetails({ detail }: { /** 当前抽屉的具体作业。 */ detail: NonNullable<JobPanel['job']> }) {
  const { row, inspection } = detail;
  const title = jobTitle(row);
  const state = jobState(row);
  const active = state === 'running' || state === 'queued';
  const notice = detail.notice && (active || !detail.notice.whileActive) ? detail.notice.text : undefined;
  const job = row.job;
  const live = row.kind === 'live' ? row.job : undefined;
  const exit = detail.exitCode ?? (row.kind === 'recorded' ? row.job.exitCode : undefined);
  const command = inspection?.commandSummary;
  const expiredTail = inspection?.status === 'expired' && inspection.outputTail !== undefined;
  const outputNote = row.kind === 'recorded' ? '只保留已记录的终态，历史不会重新连接命令或读取原始输出。'
    : detail.offline ? '会话已离线，无法读取实时输出。'
      : detail.error ? (inspection?.status === 'ok' ? '暂时无法刷新，以下为上次读取的输出。' : '暂时无法读取命令输出。')
        : expiredTail ? '输出记录已过期，以下是上次读取的尾部。' : inspection && inspectionText[inspection.status];
  const owner = live?.ownerPath?.map(node => node.name).join(' / ') || live?.ownerName;
  const transferred = live?.originOwnerId && live.originOwnerId !== live.ref.ownerId;
  return <article className={JOB_INSPECTION} data-job-detail data-job-status={state}>
    <div className={JOB_DETAIL_HEADING}>
      <div><h3 title={title}>{title}</h3><JobStatus state={state} /></div>
      {active && detail.stop && <button type="button" className={JOB_DANGER_BUTTON} data-job-stop disabled={detail.stopping}
        onClick={detail.stop}><Square size={13} />停止命令</button>}
    </div>
    <div className={JOB_FACTS}>
      {owner && <span data-job-owner data-owner-id={live?.ref.ownerId} title={owner}>归属：{owner}</span>}
      {transferred && <span data-job-handoff>已移交{live.originOwnerName ? ` · 原归属：${live.originOwnerName}` : ''}</span>}
      {active && live?.holdsRun && <span>持有本轮</span>}
      {inspection?.status !== 'expired' &&
        (live?.pendingDelivery ? <span>等待交付</span> : live?.resultConsumed && <span>结果已消费</span>)}
      {live?.completionPercent !== undefined && <span data-job-progress>进度 {live.completionPercent}%</span>}
      {exit !== undefined && <span data-job-exit>退出码 {exit}</span>}
    </div>
    <dl className={JOB_TIMES}>
      <div><dt>开始</dt><dd>{time.format(job.startedAt)}</dd></div>
      {job.endedAt !== undefined && <div><dt>结束</dt><dd>{time.format(job.endedAt)}</dd></div>}
      {live?.deadlineAt !== undefined && <div><dt>截止</dt><dd>{time.format(live.deadlineAt)}</dd></div>}
      {inspection?.cwd && <div><dt>执行目录</dt><dd title={inspection.cwd}>{inspection.cwd}</dd></div>}
    </dl>
    {notice && <p className={JOB_NOTICE} role="status" data-job-notice>{notice}</p>}
    {command && <section className={cn('job-command', JOB_CARD)} data-job-command aria-label="脱敏命令">
      <div className={JOB_OUTPUT_HEAD}><h3>脱敏命令</h3>
        <CopyButton className={JOB_TEXT_BUTTON} kind="job-command" text={() => command} label="复制命令" showLabel />
      </div>
      <pre className={JOB_COMMAND_PRE} tabIndex={0}><code><HighlightedText text={command} language={live?.type === 'eval' ? 'javascript' : 'bash'} /></code></pre>
    </section>}
    {live?.widget && <JobWidget view={live.widget} />}
    {outputNote && <p className={JOB_NOTICE} data-job-output-status={inspection?.status}>{outputNote}</p>}
    {detail.loading && <LoadingState variant="inline" className={JOB_NOTICE} label="正在读取命令输出…" />}
    {(inspection?.status === 'ok' || expiredTail) && <JobOutput tail={inspection.outputTail} truncated={inspection.outputTruncated}
      firstLine={inspection.outputFirstLine} running={!expiredTail && active} />}
  </article>;
}

/** 确认中显示实际的项目、代次及受影响租约，不用名称代表实例。 */
export function ServiceImpact({ item }: { /** 用户被要求确认的服务快照。 */ item: ServiceItem }) {
  return <dl className={JOB_IMPACT}>
    <div><dt>项目</dt><dd>{item.project}</dd></div>
    <div><dt>服务</dt><dd>{item.name}</dd></div>
    <div><dt>实例</dt><dd>{item.id}</dd></div>
    <div><dt>代次</dt><dd>{item.generation}</dd></div>
    <div><dt>受影响租约</dt><dd data-service-leases>{item.leases} 份</dd></div>
  </dl>;
}

/** 一项服务的停止是显式确认的项目影响，不与停止后台命令共享控件。 */
export function ServiceDetails({ detail }: { /** 当前抽屉的具体服务。 */ detail: NonNullable<JobPanel['service']> }) {
  const { item, confirmation } = detail;
  const heading = useRef<HTMLHeadingElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const decline = useRef<HTMLButtonElement>(null);
  return <article className={JOB_INSPECTION} data-service-detail data-service-status={item.status}>
    <div className={JOB_DETAIL_HEADING}>
      <div><h3 ref={heading} tabIndex={-1} title={item.name}>{item.name}</h3>
        <span className={JOB_STATUS} data-service-status={item.status}>{serviceStatusText[item.status]}</span></div>
      {detail.review && <button ref={stop} type="button" className={JOB_DANGER_BUTTON} data-service-stop
        disabled={detail.stopping} onClick={detail.review}><Square size={13} />停止服务</button>}
    </div>
    <dl className={JOB_TIMES}>
      <div><dt>项目</dt><dd>{item.project}</dd></div>
      <div><dt>租约</dt><dd data-service-leases>{!detail.observed && '上次查阅：'}{item.leases} 份</dd></div>
      {item.startedAt !== undefined && <div><dt>开始</dt><dd>{time.format(item.startedAt)}</dd></div>}
      {item.exitCode !== undefined && <div><dt>退出码</dt><dd>{item.exitCode}</dd></div>}
    </dl>
    {!detail.observed && <p className={JOB_NOTICE}>当前实例已不在可确认的项目服务列表中。请返回列表查看最新状态。</p>}
    {detail.notice && <p className={JOB_NOTICE} role="status" data-job-notice>{detail.notice}</p>}
    <Dialog.Root open={!!confirmation} onOpenChange={value => { if (!value) detail.decline(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={JOB_CONFIRM_OVERLAY} />
        <Dialog.Content className={JOB_CONFIRM} onOpenAutoFocus={event => { event.preventDefault(); decline.current?.focus(); }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            (stop.current && !stop.current.disabled ? stop.current : heading.current)?.focus({ preventScroll: true });
          }}>
          <Dialog.Title><AlertTriangle size={18} />停止项目服务？</Dialog.Title>
          <Dialog.Description>这会停止该实例并影响项目中共享此服务的会话，不只是释放本会话的租约。</Dialog.Description>
          {confirmation && <ServiceImpact item={confirmation} />}
          {detail.changed && <p role="status" className={JOB_DANGER_TEXT}>服务状态或租约已变化，或无法确认当前状态。请取消后重新核对。</p>}
          <div className={JOB_CONFIRM_ACTIONS}>
            <button ref={decline} type="button" className={JOB_TEXT_BUTTON} data-service-decline onClick={detail.decline}>取消</button>
            <button type="button" className={JOB_DANGER_BUTTON} data-service-confirm
              disabled={detail.changed} onClick={detail.confirm}>确认停止服务</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </article>;
}
