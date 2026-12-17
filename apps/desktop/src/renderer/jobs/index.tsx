import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Maximize2, Minimize2, SquareTerminal, X } from 'lucide-react';
import { JobDetails, ServiceDetails } from './job-details';
import { JobList } from './job-list';
import { JOB_DRAWER, JOB_DRAWER_BODY, JOB_DRAWER_HEAD, JOB_ICON_BUTTON, JOB_LIST_NOTE, JOB_SUMMARY } from './styles';
import type { JobPanel } from './use-job-panel';

export { useJobPanel, type JobNavigation, type JobPanel } from './use-job-panel';

/** 综合概览只挂载实际有内容的区域，点击作业或服务直达对应详情。 */
export function JobSummary({ panel, hideServices }: {
  /** 同一工作区的作业面板。 */ panel: JobPanel;
  /** 概览已有独立后台服务只读区时隐藏重复列表。 */ hideServices?: boolean;
}) {
  if (!panel.available) return null;
  if (hideServices && !panel.active.length && !panel.recent.length && !panel.uncertain && !panel.loading) return null;
  return <section className={JOB_SUMMARY} aria-label="后台活动" data-job-summary>
    <JobList active={panel.active} recent={panel.recent} services={hideServices ? undefined : panel.services} loading={panel.loading} uncertain={panel.uncertain}
      compact activeExpanded={panel.overviewActiveOpen} onActiveExpanded={panel.setOverviewActive}
      openJob={panel.openJob} openService={panel.openService} />
  </section>;
}

/** 工作区提供统一宽度、互斥和覆盖；抽屉内保留列表折叠状态及阅读位置。 */
export function JobDrawer({ panel }: { /** 同一工作区的作业面板。 */ panel: JobPanel }) {
  if (!panel.open) return null;
  return <DrawerContents key={panel.chatId} panel={panel} />;
}

function DrawerContents({ panel }: { /** 当前会话已打开的抽屉。 */ panel: JobPanel }) {
  const [expanded, setExpanded] = useState(false);
  const backButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const listOrigin = useRef<HTMLElement | null>(null);
  const detail = !!(panel.job || panel.service);
  useLayoutEffect(() => {
    if (detail) backButton.current?.focus({ preventScroll: true });
    else if (listOrigin.current?.getClientRects().length) listOrigin.current.focus({ preventScroll: true });
    else closeButton.current?.focus({ preventScroll: true });
  }, [detail]);

  return <aside className={JOB_DRAWER} aria-label="后台活动" data-job-drawer data-expanded={expanded ? 'true' : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
        !event.currentTarget.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      if (detail) panel.back();
      else panel.close();
    }}>
    <header className={JOB_DRAWER_HEAD}>
      {detail ? <button type="button" ref={backButton} className={JOB_ICON_BUTTON} data-job-back title="返回后台列表"
        aria-label="返回后台列表" onClick={panel.back}><ArrowLeft size={16} /></button> : <SquareTerminal size={16} aria-hidden="true" />}
      <h2>{panel.job ? '后台命令' : panel.service ? '项目服务' : '后台活动'}</h2>
      <button type="button" className={JOB_ICON_BUTTON} data-job-expand title={expanded ? '还原后台抽屉' : '放大后台抽屉'}
        aria-label={expanded ? '还原后台抽屉' : '放大后台抽屉'} aria-pressed={expanded} onClick={() => {
          setExpanded(!expanded);
          panel.expand(!expanded);
        }}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
      <button type="button" ref={closeButton} className={JOB_ICON_BUTTON} data-job-close aria-label="关闭后台抽屉"
        title="关闭后台抽屉" onClick={panel.close}><X size={17} /></button>
    </header>
    <div className={JOB_DRAWER_BODY} hidden={detail}>
      <JobList active={panel.active} recent={panel.recent} services={panel.services} loading={panel.loading} uncertain={panel.uncertain}
        openJob={(row, source) => { listOrigin.current = source; panel.openJob(row, source); }}
        openService={(item, source) => { listOrigin.current = source; panel.openService(item, source); }} />
      {!panel.available && !panel.loading && <p className={JOB_LIST_NOTE}>没有可查看的后台命令或项目服务。</p>}
    </div>
    {panel.job && <div className={JOB_DRAWER_BODY}><JobDetails key={panel.job.row.key} detail={panel.job} /></div>}
    {panel.service && <div className={JOB_DRAWER_BODY}><ServiceDetails key={panel.service.item.id} detail={panel.service} /></div>}
  </aside>;
}
