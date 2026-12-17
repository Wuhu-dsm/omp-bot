/** 底栏只读资源占用：原生非模态浮层，共享同一份进程采样。 */
import { Activity, ArrowDown, ChevronRight, MemoryStick, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Desktop, ProcessSample, Resources as ResourceSample } from '../../shared/desktop';
import { LoadingState } from '../components/ui';
import type { Chat } from '../model';
import { useWorkbench } from '../store';

const groupLabels = { worker: '会话内核', workbench: '工作台', helper: '辅助进程' };
const groupKeys = Object.keys(groupLabels) as GroupKey[];
const stateLabels = { ready: '空闲', starting: '启动中', running: '运行中', pending: '待确认' };
const cssGroup = { worker: 'worker', workbench: 'desktop', helper: 'helper' } as const;
const megabyte = 1024 * 1024;

type GroupKey = ProcessSample['group'];
interface ProcessGroup {
  /** 进程归类。 */ key: GroupKey;
  /** 原始进程样本。 */ rows: ProcessSample[];
  /** 分组未舍入内存；任一项缺失则小计缺失。 */ bytes: number | null;
}

function groupSample(sample?: ResourceSample | null) {
  const groups = groupKeys.map<ProcessGroup>(key => ({ key, rows: [], bytes: 0 }));
  const byGroup = new Map(groups.map(group => [group.key, group]));
  const seen = new Set<number>();
  let bytes: number | null = 0;
  for (const row of sample?.processes ?? []) {
    if (seen.has(row.pid)) continue;
    seen.add(row.pid);
    const group = byGroup.get(row.group)!;
    group.rows.push(row);
    group.bytes = group.bytes === null || row.bytes === null ? null : group.bytes + row.bytes;
    bytes = bytes === null || row.bytes === null ? null : bytes + row.bytes;
  }
  return { groups: groups.filter(group => group.rows.length), count: seen.size,
    bytes: seen.size ? bytes : null, physical: sample?.total || null };
}

/** 只在打开、首次挂载及内核进程构成变动时取样，合并在途请求。 */
function useResourceSample(client: Desktop, topology: string) {
  const [sample, setSample] = useState<ResourceSample | null>();
  const refresh = useRef<() => void>(undefined);
  useEffect(() => {
    let active = true;
    let pending = false;
    let busy = false;
    function request() {
      if (busy) { pending = true; return; }
      busy = true;
      void client.workspace.resources().then(data => {
        if (active) setSample(data);
      }, () => {
        if (active) setSample(null);
      }).finally(() => {
        busy = false;
        if (pending && active) { pending = false; request(); }
      });
    }
    refresh.current = request;
    return () => { active = false; refresh.current = undefined; };
  }, [client]);
  useEffect(() => { refresh.current?.(); }, [client, topology]);
  return { sample, refresh };
}

function format(bytes: number | null) {
  if (bytes === null) return '—';
  const mb = bytes / megabyte;
  return mb < 1024 ? `${Math.round(mb)} MB` : `${Number((mb / 1024).toFixed(2))} GB`;
}

function processOrder(descending: boolean, a: { /** 进程或分组字节。 */ bytes: number | null },
  b: { /** 进程或分组字节。 */ bytes: number | null }) {
  if (a.bytes === null || b.bytes === null) return Number(a.bytes === null) - Number(b.bytes === null);
  return descending ? b.bytes - a.bytes : a.bytes - b.bytes;
}

function ProcessRow({ item, chat }: {
  /** 实测进程数据。 */ item: ProcessSample;
  /** 从采样会话标识关联的工作台记录。 */ chat?: Chat;
}) {
  const name = chat?.title || item.name;
  const state = chat?.requests.length ? 'pending' : chat?.tab?.status === 'starting' ? 'starting'
    : chat?.running || chat?.tab?.isStreaming ? 'running' : chat?.tab?.status === 'ready' ? 'ready' : undefined;
  const project = chat?.name;
  return <div className="pool-grid pool-process" title={[name, project, `PID ${item.pid}`].filter(Boolean).join(' · ')}>
    <div className="pool-name"><strong>{name}</strong>{project && <small>{project}</small>}
      {state && <span className="pool-state" data-state={state}>{stateLabels[state]}</span>}
    </div>
    <span className="pool-pid">{item.pid}</span><span className="pool-size">{format(item.bytes)}</span>
  </div>;
}

/** 挂载到底栏左侧，只提供内存信息，没有任何会话写操作。 */
export function Resources() {
  const client = useWorkbench(state => state.client);
  const chats = useWorkbench(state => state.chats);
  const topology = useMemo(() => {
    return chats.flatMap(chat => chat.tab?.pid ? [`${chat.tab.tabId}:${chat.tab.pid}`] : []).sort().join('|');
  }, [chats]);
  const byTab = useMemo(() => {
    const indexed = new Map<string, Chat>();
    for (const chat of chats) {
      if (chat.tab) indexed.set(chat.tab.tabId, chat);
      indexed.set(chat.id, chat);
    }
    return indexed;
  }, [chats]);
  const { sample, refresh } = useResourceSample(client, topology);
  const snapshot = useMemo(() => groupSample(sample), [sample]);
  const [open, setOpen] = useState(false);
  const [descending, setDescending] = useState(true);
  const [expanded, setExpanded] = useState({ worker: true, workbench: true, helper: false });
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => snapshot.groups.map(group => ({ ...group,
    rows: [...group.rows].sort((a, b) => processOrder(descending, a, b) || a.pid - b.pid),
  })).sort((a, b) => processOrder(descending, a, b)), [descending, snapshot]);
  const highlight = hover ?? focus;
  const focusedGroup = groups.find(group => cssGroup[group.key] === highlight);
  const { count, bytes, physical } = snapshot;
  const groupShare = focusedGroup && focusedGroup.bytes !== null && bytes
    ? `${groupLabels[focusedGroup.key]}占 ${(100 * focusedGroup.bytes / bytes).toFixed(1)}%` : undefined;
  const percent = bytes !== null && physical ? `${(100 * bytes / physical).toFixed(1)}%` : '—';
  const detail = `omp-bot 内存占用 ${format(bytes)} / ${format(physical)}`;
  const direction = `当前按内存${descending ? '从高到低' : '从低到高'}排列，点击反向排序`;

  function groupOf(target: EventTarget | null) {
    return target instanceof Element ? target.closest<HTMLElement>('[data-group]')?.dataset.group : undefined;
  }

  return <>
    <button type="button" id="workerPoolBtn" className="m2-sb-item pool-trigger" ref={trigger}
      popoverTarget="resource-view" aria-controls="resource-view" aria-expanded={open}
      aria-label={`资源占用，内存 ${percent}，${detail}`} title={detail}>
      <MemoryStick size={15} />内存 <b>{percent}</b>
    </button>
    <section id="resource-view" className="pool-panel" popover="auto" aria-labelledby="resource-title" ref={panel}
      onBeforeToggle={event => {
        if (event.target === event.currentTarget && event.newState === 'open') refresh.current?.();
      }}
      onToggle={event => {
        if (event.target !== event.currentTarget) return;
        const visible = event.newState === 'open';
        setOpen(visible);
        if (!visible) { setHover(undefined); setFocus(undefined); }
      }} onPointerOver={event => setHover(groupOf(event.target))} onPointerLeave={() => setHover(undefined)}
      onFocus={event => setFocus(groupOf(event.target))} onBlur={event => setFocus(groupOf(event.relatedTarget))}>
      <header className="pool-head">
        <Activity size={17} /><h2 id="resource-title">资源占用</h2>
        <span className="pool-count">{sample ? `${count} 个进程` : '— 个进程'}</span>
        <button type="button" className="pool-close" aria-label="关闭资源占用" title="关闭 (Esc)" onClick={() => {
          panel.current?.hidePopover();
          trigger.current?.focus({ preventScroll: true });
        }}><X size={16} /></button>
      </header>
      <div className="pool-overview">
        <div className="pool-usage"><strong>{format(bytes)}</strong><span>应用内存</span>
          <small>{groupShare ?? `系统内存 ${format(physical)}`}</small>
        </div>
        {Boolean(bytes) && <div className="pool-meter" role="img"
          aria-label={`应用内存分布，${groups.map(group => `${groupLabels[group.key]} ${format(group.bytes)}`).join('，')}`}>
          {groups.map(group => <i key={group.key} style={{ flexGrow: group.bytes ?? 0 }} data-group={cssGroup[group.key]}
            data-highlight={highlight === cssGroup[group.key] ? '' : undefined} />)}
        </div>}
      </div>
      <div className="pool-columns pool-grid">
        <span>进程名称{groups.some(group => group.key === 'worker') && <span className="pool-status-label">状态</span>}</span>
        <span className="pool-pid" title="进程号">PID</span>
        <button type="button" className="pool-sort" data-direction={descending ? 'desc' : 'asc'}
          title={direction} aria-label={direction} onClick={() => {
            setDescending(value => !value);
            if (list.current) list.current.scrollTop = 0;
          }}><ArrowDown size={13} />内存</button>
      </div>
      <div className="pool-list" ref={list}>
        {groups.length ? groups.map(({ key, rows, bytes: subtotal }) => <details key={key} data-group={cssGroup[key]}
          data-highlight={highlight === cssGroup[key] ? '' : undefined} open={expanded[key]} onToggle={event => {
            const value = event.currentTarget.open;
            setExpanded(current => current[key] === value ? current : { ...current, [key]: value });
          }}>
          <summary className="pool-grid">
            <span><ChevronRight size={14} /><i />{groupLabels[key]}<small>{rows.length}</small></span>
            <span className="pool-size">{format(subtotal)}</span>
          </summary>
          {rows.map(item => <ProcessRow key={item.pid} item={item} chat={item.tabId ? byTab.get(item.tabId) : undefined} />)}
        </details>) : sample === undefined
          ? <LoadingState variant="panel" className="pool-empty" label="正在读取进程数据…" />
          : <div className="pool-empty" role="status">{sample === null ? '暂时无法读取进程数据' : '暂无进程数据'}</div>}
      </div>
    </section>
  </>;
}
