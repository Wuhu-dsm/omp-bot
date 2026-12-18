/** 停驻区支持并发多请求切换与任意顺序答复，单请求时保持既有卡片布局。 */
import { LocateFixed } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { message } from '../components/ui';
import type { Chat, Request } from '../model';
import { useWorkbench } from '../store';
import { isBlockingRequest } from '../runtime/attention';
import { AgentAvatar } from '../subagents/avatar';
import { useSubagents } from '../subagents/context';
import { agentKey } from '../subagents/model';
import { parsePrompt } from './answers';
import type { Reply } from './controls';
import { FieldsCard, Protection } from './fields';
import { PromptCard } from './prompt';
import { Queue } from './queue';
import { formatSourceLabel, RequestSwitcher } from './switcher';
import {
  DK_CURRENT, DK_LOCATE_BTN, DK_PANELS, DK_REQUEST, DK_SOURCE_BAR,
  DK_SOURCE_TEXT, DK_STEER_STATUS, DK_SUBAGENT_BTN, DK_SUBAGENT_SMALL, DK_SUBAGENT_SOURCE,
} from './styles';

const pendingReplies = new WeakSet<Request>();
const dirtyRequests = new WeakSet<Request>();

interface CurrentRequestProps {
  /** 当前选中的阻塞请求。 */ request: Request;
  /** 同会话全部待处理阻塞请求。 */ requests: Request[];
  /** 已修改过本地草稿的请求标识集合。 */ dirtyIds: ReadonlySet<string>;
  /** 切换同会话中的当前活跃请求。 */ onSelect(requestId: string): void;
  /** 标记当前请求的草稿脏态变更。 */ onDirty(request: Request, dirty: boolean): void;
}

function CurrentRequest({ request, requests, dirtyIds, onSelect, onDirty }: CurrentRequestProps) {
  const [busy, setBusy] = useState(() => pendingReplies.has(request));
  const prompt = useMemo(() => parsePrompt(request.request), [request]);
  const body = useRef<HTMLDivElement>(null);
  const navigation = useSubagents();
  const meta = request.request.meta;
  const advisor = meta?.advisor;
  const origin = advisor ? undefined : meta?.subagent;
  const agent = origin && navigation?.view.agents.get(agentKey(origin.turnId, origin.agentId));
  const stopping = Boolean(agent && navigation?.stopping(agent));
  const locateCallId = advisor ? undefined : meta?.toolCallId;
  const locateParentId = meta?.parentToolCallId;

  const reply: Reply = (response, rows) => {
    if (pendingReplies.has(request) || (agent && navigation?.stopping(agent))) return;
    const state = useWorkbench.getState();
    const chat = state.chats.find((item) => item.id === request.tabId);
    const exists = chat?.requests.some(item => item.requestId === request.requestId && item.runtimeEpoch === request.runtimeEpoch);
    if (state.active !== request.tabId || chat?.blocked || !exists) {
      message.warning('请求已失效，答复未送达');
      return;
    }
    pendingReplies.add(request);
    setBusy(true);
    const wasFocused = body.current?.contains(document.activeElement);
    const settle = () => {
      pendingReplies.delete(request);
      setBusy(false);
      if (!wasFocused) return;
      requestAnimationFrame(() => {
        if (useWorkbench.getState().active !== request.tabId || document.activeElement !== document.body) return;
        (document.querySelector<HTMLElement>('#dockRequest form') ?? document.querySelector<HTMLElement>('#chatInput'))
          ?.focus({ preventScroll: true });
      });
    };
    void state.respond(request, response, rows).then(settle, () => {
      message.warning('答复未送达，请检查会话连接');
      settle();
    });
  };

  const locateButton = locateCallId ? (
    <button type="button" className={DK_LOCATE_BTN} data-locate-call={locateCallId}
      onClick={() => useWorkbench.getState().locateToolCall(request.tabId, locateCallId, locateParentId)}>
      <LocateFixed size={12} aria-hidden="true" /><span>定位调用</span>
    </button>
  ) : null;

  const sourceLabel = advisor ? `来自审阅顾问 · ${advisor}` : meta?.sourceLabel ? formatSourceLabel(meta.sourceLabel) : undefined;
  const showSourceBar = !origin && Boolean(sourceLabel || locateCallId);
  const headerSlot = (requests.length >= 2 || showSourceBar) ? <>
    {requests.length >= 2 && <RequestSwitcher requests={requests} activeId={request.requestId}
      dirtyIds={dirtyIds} onSelect={onSelect} />}
    {showSourceBar && <div className={DK_SOURCE_BAR} data-request-source="">
      <span className={DK_SOURCE_TEXT}>{sourceLabel ?? (locateParentId ? '来自嵌套子调用' : '来自工具调用')}</span>
      {locateButton}
    </div>}
  </> : undefined;

  return <div className={DK_CURRENT} ref={body}>
    {origin && <div className={DK_SUBAGENT_SOURCE} data-subagent-origin={origin.agentId} data-subagent-turn={origin.turnId}>
      <AgentAvatar avatar={agent?.avatar} size={18} />
      {agent ? <button type="button" className={DK_SUBAGENT_BTN} aria-label={`查看请求来源${agent.name}`} data-subagent-open={`approval:${request.requestId}`}
        onClick={event => navigation?.open(agent.key, event.currentTarget)}>{agent.name}</button> : <span>{origin.name}</span>}
      <small className={DK_SUBAGENT_SMALL}>{stopping ? '正在停止，此请求暂不能授权' : '子代理请求'}</small>
      {locateButton}
    </div>}
    {prompt ? <PromptCard request={request} prompt={prompt} busy={busy || stopping} reply={reply}
      headerSlot={headerSlot} onDirtyChange={dirty => onDirty(request, dirty)} /> :
      <FieldsCard request={request} busy={busy || stopping} reply={reply}
        headerSlot={headerSlot} onDirtyChange={dirty => onDirty(request, dirty)} />}
  </div>;
}

/** 渲染当前会话的停驻面板，支持 Alt+←/→ 切换并发请求，不抢占聊天输入焦点。 */
export function Dock({ chat }: { /** 当前处于前台的会话。 */ chat: Chat }) {
  const selectRequest = useWorkbench(s => s.selectRequest);
  const blocking = useMemo(() => chat.requests.filter(isBlockingRequest), [chat.requests]);
  const request = useMemo(() => (
    (chat.activeRequestId ? blocking.find(item => item.requestId === chat.activeRequestId) : undefined) ?? blocking[0]
  ), [blocking, chat.activeRequestId]);
  const [dirtyTick, setDirtyTick] = useState(0);
  const dirtyIds = useMemo(() => {
    void dirtyTick;
    return new Set(blocking.filter(item => dirtyRequests.has(item)).map(item => item.requestId));
  }, [blocking, dirtyTick]);

  const key = chat.blocked ? `${chat.id}:${chat.blocked}` : request ? `${request.tabId}:${request.runtimeEpoch}:${request.requestId}` : undefined;
  const panels = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = panels.current;
    if (element && key) element.scrollTop = 0;
  }, [key]);

  useEffect(() => {
    if (chat.blocked || blocking.length < 2 || !request) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (useWorkbench.getState().modal) return;
      event.preventDefault();
      const index = blocking.findIndex(item => item.requestId === request.requestId);
      if (index < 0) return;
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const target = blocking[(index + delta + blocking.length) % blocking.length];
      if (target) selectRequest(chat.id, target.requestId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [blocking, chat.blocked, chat.id, request, selectRequest]);

  return <div className={DK_PANELS} ref={panels}>
    <section id="dockRequest" className={DK_REQUEST} aria-label="当前请求" tabIndex={-1} hidden={!key}>
      {chat.blocked ? <Protection key={key} blocked={chat.blocked} /> : request && (
        <CurrentRequest key={key} request={request} requests={blocking} dirtyIds={dirtyIds}
          onSelect={requestId => selectRequest(chat.id, requestId)}
          onDirty={(req, dirty) => {
            const prev = dirtyRequests.has(req);
            if (prev === dirty) return;
            if (dirty) dirtyRequests.add(req);
            else dirtyRequests.delete(req);
            setDirtyTick(value => value + 1);
          }} />
      )}
    </section>
    {!!chat.pendingSteers && !chat.blocked && <section className={DK_STEER_STATUS} role="status">
      {chat.pendingSteers > 1 ? `${chat.pendingSteers} 条插话` : '插话'}已提交，等待本轮接收
    </section>}
    <Queue key={chat.id} chat={chat} />
  </div>;
}
