/** 嵌入统一右侧抽屉的子代理列表与单个子代理对话详情视图。 */
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Composer } from '../composer';
import { FileLinkSession } from '../components/markdown/file-links';
import { Tooltip } from '../components/ui';
import type { Chat, Turn } from '../model';
import { effortLabels } from '../model-options';
import { elapsed } from '../stream/tool-data';
import type { TurnViewState } from '../stream/tool-group';
import { AgentAvatar } from './avatar';
import type { AgentCommands } from './commands';
import { agentIntent, controlTarget, descendants, isActiveAgent, requestFor, statusText, type AgentView, type Collaboration } from './model';
import { AgentDetail, AgentTree } from './rail';
import {
  SA_COMPOSER_FACTS,
  SA_COMPOSER_MODEL,
  SA_COMPOSER_PARENT,
  SA_COMPOSER_STATUS,
  SA_ICON,
  SA_PANE_HEADER,
  SA_PANE_HEADING,
  SA_PANE_INTENT,
  SA_PANE_TITLE,
  SA_RAIL_SCROLL,
} from './styles';

/** 子代理会话级阅读与滚动记忆。 */
export interface SubagentRailMemory {
  /** 各实例已阅的最新事件。 */ read: Map<string, string>;
  /** 列表树的手动开合。 */ branches: Map<string, boolean>;
  /** 各详情独立的流式与折叠状态。 */ detail: Map<string, TurnViewState>;
  /** 列表和各详情独立的阅读位置。 */ positions: Map<string, { /** 顶部偏移。 */ top: number; /** 是否正跟随尾部。 */ follow: boolean }>;
  /** 跨视图保留每个实例的草稿和原生命令状态。 */ commands: AgentCommands;
  /** 最近已自动展开的计划抽屉序号。 */ planSeq: number;
  /** 最近已自动展开的终端抽屉序号。 */ termSeq: number;
}

function RailScroll({ children, memory, identity, latest, markRead }: {
  /** 当前列表或详情。 */ children: ReactNode;
  /** 会话内的读位置。 */ memory: SubagentRailMemory;
  /** 列表或单个实例。 */ identity: string;
  /** 最新事实可能增加内容高度。 */ latest?: Turn;
  /** 用户实际看到尾项后才清除未读。 */ markRead?: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const positionRef = useRef<{ top: number; follow: boolean } | undefined>(undefined);
  if (!positionRef.current) {
    const saved = memory.positions.get(identity) ?? { top: 0, follow: false };
    memory.positions.set(identity, saved);
    positionRef.current = saved;
  }
  const position = positionRef.current;

  const report = useCallback(() => {
    const field = area.current;
    if (!field?.clientHeight) return;
    position.top = field.scrollTop;
    position.follow = field.scrollHeight - position.top - field.clientHeight <= 5;
    if (position.follow) markRead?.();
  }, [position, markRead]);

  useLayoutEffect(() => { if (area.current) area.current.scrollTop = position.top; }, [position]);
  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    if (position.follow && identity !== 'list') field.scrollTop = field.scrollHeight;
    report();
  }, [position, identity, report, latest]);
  useEffect(() => {
    const field = area.current;
    if (!field) return;
    const observer = new ResizeObserver(report);
    observer.observe(field);
    return () => observer.disconnect();
  }, [report]);

  return <div className={SA_RAIL_SCROLL} ref={area} tabIndex={0} aria-label={identity === 'list' ? '子代理列表' : '子代理对话记录'}
    onScroll={report}>{children}</div>;
}

interface SubagentTabPaneProps {
  /** 当前会话。 */ chat: Chat;
  /** 当前轮次列表。 */ turns: readonly Turn[];
  /** 当前会话的子代理协作模型。 */ view: Collaboration;
  /** 会话级子代理记忆。 */ memory: SubagentRailMemory;
  /** 若传入具体 key 则展示该子代理详情，否则展示代理树列表。 */ agentKey?: string;
  /** 抽屉是否处于放大态。 */ expanded: boolean;
  /** 当前时间戳（用于活跃计时）。 */ now: number;
  /** 停止状态判断。 */ stopping(agent: AgentView): boolean;
  /** 打开具体子代理详情标签。 */ onOpenAgent(key: string, source: HTMLElement): void;
  /** 切换回子代理列表标签。 */ onShowList(): void;
  /** 定位到主输入器审批卡。 */ onLocateApproval(): void;
  /** 触发子代理补充或停止。 */ onRun(agent: AgentView, action: 'send' | 'stop'): void;
  /** 触发有活跃下级时的停止二次确认。 */ onAskStopConfirm(agentKey: string): void;
  /** 标记指定子代理为已阅。 */ onMarkRead(agent: AgentView): void;
}

/** 渲染于统一右侧抽屉内的子代理列表或单个子代理详情。 */
export function SubagentTabPane({
  chat,
  turns,
  view,
  memory,
  agentKey,
  expanded,
  now,
  stopping,
  onOpenAgent,
  onShowList,
  onLocateApproval,
  onRun,
  onAskStopConfirm,
  onMarkRead,
}: SubagentTabPaneProps) {
  const selected = agentKey ? view.agents.get(agentKey) : undefined;
  const pane = selected ? 'detail' : 'list';
  const selectedTurn = selected ? turns.find(turn => turn.id === selected.viewTurn) : undefined;
  const controls = selected ? controlTarget(chat, selected) !== undefined : false;
  const selectedPending = selected ? requestFor(chat.requests, selected) : undefined;
  const showingStop = selected ? stopping(selected) : false;
  const detailMemory = selected
    ? (memory.detail.get(selected.key) ?? {
      live: !selected.replayed, groups: new Map(), readBundles: new Map(), disclosures: new Map(), offsets: new Map(),
    })
    : undefined;
  if (selected && detailMemory && !memory.detail.has(selected.key)) memory.detail.set(selected.key, detailMemory);
  const detailIntent = selected ? agentIntent(selected) : undefined;

  return <div id="subagentRail" className="sa-pane flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden"
    data-subagent-pane={pane}
    data-subagent-selected={selected?.id}
    data-subagent-status={selected ? showingStop ? 'stopping' : selected.status : undefined}>
    {pane === 'detail' && selected && <header className={SA_PANE_HEADER}>
      <Tooltip text="查看全部子代理">
        <button type="button" className={SA_ICON} aria-label="返回子代理列表" onClick={onShowList}>
          <ArrowLeft size={16} />
        </button>
      </Tooltip>
      <AgentAvatar avatar={selected.avatar} size={26} active={isActiveAgent(selected)} />
      <div className={SA_PANE_TITLE}>
        <h2 className={SA_PANE_HEADING} title={selected.name}>{selected.name}</h2>
        {detailIntent && <p className={SA_PANE_INTENT} title={detailIntent}>{detailIntent}</p>}
      </div>
    </header>}

    {pane === 'list' ? (
      <RailScroll key="list" memory={memory} identity="list">
        <AgentTree chat={chat} view={view} branches={memory.branches} read={memory.read}
          open={onOpenAgent} stopping={stopping} now={now} />
      </RailScroll>
    ) : selected && selectedTurn && detailMemory ? (
      <>
        <RailScroll key={selected.key} memory={memory} identity={selected.key} latest={selectedTurn}
          markRead={() => onMarkRead(selected)}>
          <FileLinkSession chat={chat}>
            <AgentDetail agent={selected} turn={selectedTurn} memory={detailMemory}
              expanded={expanded} chat={chat} locate={onLocateApproval} />
          </FileLinkSession>
        </RailScroll>
        <Composer target={{
          key: selected.key,
          draft: memory.commands.draft(selected.key),
          readOnly: !controls || Boolean(showingStop),
          busy: Boolean(memory.commands.action(selected.key)),
          stopping: Boolean(showingStop),
          edit: patch => memory.commands.edit(selected.key, patch),
          send: () => onRun(selected, 'send'),
          stop: () => {
            if (descendants(view, selected).length) onAskStopConfirm(selected.key);
            else onRun(selected, 'stop');
          },
          status: <div className={SA_COMPOSER_FACTS}>
            <span className={SA_COMPOSER_MODEL} title={selected.model} data-subagent-model={selected.model}>
              {selected.model ?? '未记录模型'}
            </span>
            {selected.effort && <span className="whitespace-nowrap" data-subagent-effort={selected.effort}>
              思考：{effortLabels.get(selected.effort) ?? '自定义'}
            </span>}
            {selected.started !== undefined && selected.status !== 'unrecorded' &&
              <time className="whitespace-nowrap tabular-nums">{elapsed(selected.started, selected.ended ?? Math.max(selected.started, now))}</time>}
            <span className={SA_COMPOSER_STATUS} data-event-status={showingStop ? 'stopping' : selectedPending ? 'approval' : selected.status}>
              {showingStop ? '停止中' : selectedPending ? '等待确认' : statusText[selected.status]}
            </span>
            {!controls && !showingStop && <span>只读</span>}
            {selected.parent && <span className={SA_COMPOSER_PARENT}>上级：{view.agents.get(selected.parent)?.name ?? '代理'}</span>}
          </div>,
        }} />
      </>
    ) : null}
  </div>;
}
