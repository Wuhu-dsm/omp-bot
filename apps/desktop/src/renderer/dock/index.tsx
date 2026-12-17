/** 停驻区先显示会话保护或队首请求，再显示未投递消息。 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import './dock.css';

const pendingReplies = new WeakSet<Request>();

function CurrentRequest({ request }: { /** 当前队首请求。 */ request: Request }) {
  const [busy, setBusy] = useState(() => pendingReplies.has(request));
  const prompt = useMemo(() => parsePrompt(request.request), [request]);
  const body = useRef<HTMLDivElement>(null);
  const navigation = useSubagents();
  const origin = request.request.meta?.subagent;
  const agent = origin && navigation?.view.agents.get(agentKey(origin.turnId, origin.agentId));
  const stopping = Boolean(agent && navigation?.stopping(agent));
  const reply: Reply = (response, rows) => {
    if (pendingReplies.has(request) || (agent && navigation?.stopping(agent))) return;
    const state = useWorkbench.getState();
    const chat = state.chats.find((item) => item.id === request.tabId);
    const head = chat?.requests[0];
    if (state.active !== request.tabId || chat?.blocked || head?.requestId !== request.requestId || head.runtimeEpoch !== request.runtimeEpoch) {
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
  return <div className="dk-current" ref={body}>
    {origin && <div className="dk-subagent-source" data-subagent-origin={origin.agentId} data-subagent-turn={origin.turnId}>
      <AgentAvatar avatar={agent?.avatar} size={18} />
      {agent ? <button type="button" aria-label={`查看请求来源${agent.name}`} data-subagent-open={`approval:${request.requestId}`}
        onClick={event => navigation?.open(agent.key, event.currentTarget)}>{agent.name}</button> : <span>{origin.name}</span>}
      <small>{stopping ? '正在停止，此请求暂不能授权' : '子代理请求'}</small>
    </div>}
    {prompt ? <PromptCard request={request} prompt={prompt} busy={busy || stopping} reply={reply} /> :
      <FieldsCard request={request} busy={busy || stopping} reply={reply} />}
  </div>;
}

/** 渲染当前会话的停驻面板，不改变聊天输入器的焦点。 */
export function Dock({ chat }: { /** 当前处于前台的会话。 */ chat: Chat }) {
  const request = chat.requests.find(isBlockingRequest);
  const key = chat.blocked ? `${chat.id}:${chat.blocked}` : request ? `${request.tabId}:${request.runtimeEpoch}:${request.requestId}` : undefined;
  const panels = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panels.current;
    if (element && key) element.scrollTop = 0;
  }, [key]);
  return <div className="dk-panels" ref={panels}>
    <section id="dockRequest" aria-label="当前请求" tabIndex={-1} hidden={!key}>
      {chat.blocked ? <Protection key={key} blocked={chat.blocked} /> : request && <CurrentRequest key={key} request={request} />}
    </section>
    {!!chat.pendingSteers && !chat.blocked && <section className="dk-steer-status" role="status">
      {chat.pendingSteers > 1 ? `${chat.pendingSteers} 条插话` : '插话'}已提交，等待本轮接收
    </section>}
    <Queue key={chat.id} chat={chat} />
  </div>;
}
