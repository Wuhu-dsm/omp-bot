/** 将有序事实转换成对话、派发批次与树的共享读模型。 */
import type { SubagentEvent, SubagentOrigin } from '@omp-bot/protocol';
import type { Chat, Turn } from '../model';

export type AgentStatus = 'running' | 'retry' | 'stopping' | 'done' | 'failed' | 'stopped' | 'unrecorded';
export const statusText: Record<AgentStatus, string> = {
  running: '工作中', retry: '重试等待', stopping: '停止中', done: '已完成', failed: '未完成', stopped: '已停止', unrecorded: '未记录终态',
};

export interface AgentView {
  /** 跨主轮的唯一视图键。 */ key: string;
  /** Worker 实例身份。 */ id: string;
  /** Worker 轮次身份。 */ turnId: string;
  /** 所属渲染器轮次。 */ viewTurn: string;
  /** 上级视图键。 */ parent?: string;
  /** 原生上级实例 ID。 */ parentId?: string;
  /** 固定的批次身份。 */ batchId: string;
  /** 实例显示名称。 */ name: string;
  /** 被调度的原生角色。 */ role?: string;
  /** Worker 初次分配的像素序号。 */ avatar?: number;
  /** 正在使用的模型。 */ model?: string;
  /** 原生思考档位。 */ effort?: string;
  /** 当前是否拥有定向控制权。 */ canControl: boolean;
  /** 首条父任务。 */ task?: string;
  /** 起始时间；未启动的派发失败省略。 */ started?: number;
  /** SDK 已报告的真正结束时间。 */ ended?: number;
  /** 当前运行阶段，不以主轮结束推断子任务终态。 */ status: AgentStatus;
  /** 冷读事实不产生未读提醒。 */ replayed?: true;
  /** 最后收到的需要阅读的事实。 */ attention?: string;
  /** 依发生顺序保留的本实例事实；不包含字段更新。 */ events: SubagentEvent[];
}
export interface BatchView {
  /** Worker 局部批次身份。 */ id: string;
  /** 同批实例，按出生顺序列出。 */ agents: Map<string, AgentView>;
  /** 用于显示执行进度的时间线，不包括消息与工具。 */ events: SubagentEvent[];
}
interface TurnCollaboration {
  /** 实例按出生顺序排列。 */ agents: Map<string, AgentView>;
  /** 同一主轮的各派发批次。 */ batches: Map<string, BatchView>;
}
export interface Collaboration {
  /** 当前会话所有轮的独立实例。 */ agents: Map<string, AgentView>;
  /** 每个实例的直接下级。 */ children: Map<string, AgentView[]>;
}

/** Worker 的不透明身份可能含分隔符，不拼接原始字符串。 */
export const agentKey = (turnId: string, agentId: string) => JSON.stringify([turnId, agentId]);

const projected = new WeakMap<Turn, TurnCollaboration>();
const emptyTurn: TurnCollaboration = { agents: new Map(), batches: new Map() };

/** 按主轮缓存历史投影；只有被实时事件改变的轮次会重算。 */
export function turnCollaboration(turn: Turn): TurnCollaboration {
  const cached = projected.get(turn);
  if (cached) return cached;
  if (!turn.blocks.some(block => block.kind === 'subagent-event')) {
    projected.set(turn, emptyTurn);
    return emptyTurn;
  }
  const agents = new Map<string, AgentView>();
  const batches = new Map<string, BatchView>();
  for (const block of turn.blocks) {
    if (block.kind !== 'subagent-event') continue;
    const event = block.event;
    const key = agentKey(event.turnId, event.agentId);
    let agent = agents.get(key);
    let batch = batches.get(event.batchId);
    if (!batch) batches.set(event.batchId, batch = { id: event.batchId, agents: new Map(), events: [] });
    if (!agent) {
      agent = { key, id: event.agentId, viewTurn: turn.id, turnId: event.turnId, batchId: event.batchId,
        parent: event.parentId ? agentKey(event.turnId, event.parentId) : undefined, parentId: event.parentId,
        name: event.name ?? event.role ?? '子代理', role: event.role, avatar: event.avatar,
        task: event.kind === 'start' ? event.text : undefined, started: event.kind === 'start' ? event.at : undefined,
        status: 'running', canControl: false, replayed: turn.replayed, events: [] };
      agents.set(key, agent);
      batch.agents.set(event.agentId, agent);
    }
    if (event.name !== undefined) agent.name = event.name;
    agent.avatar ??= event.avatar;
    if (event.role !== undefined) agent.role = event.role;
    if (event.model !== undefined) agent.model = event.model;
    if (event.effort !== undefined) agent.effort = event.effort;
    if (event.canControl !== undefined) agent.canControl = event.canControl;
    if (event.kind !== 'update') agent.events.push(event);
    if (event.kind === 'finish' || event.kind === 'message') agent.attention = event.id;
    switch (event.kind) {
      case 'retry': if (agent.status !== 'stopping') agent.status = 'retry'; break;
      case 'retry-recovered': case 'retry-failed': if (agent.status === 'retry') agent.status = 'running'; break;
      case 'stopping': agent.status = 'stopping'; break;
      case 'finish': agent.status = event.status ?? 'failed'; agent.ended = event.at; break;
    }
    if (event.kind === 'start' || event.kind === 'finish' || event.kind === 'stopping' || event.kind.startsWith('retry')) batch.events.push(event);
  }
  for (const batch of batches.values()) batch.events.sort((a, b) => a.at - b.at);
  for (const agent of agents.values()) {
    if (turn.replayed || agent.ended !== undefined) agent.canControl = false;
    if (turn.replayed && agent.ended === undefined) agent.status = 'unrecorded';
    agent.events.sort((a, b) => a.at - b.at);
  }
  const view = { agents, batches };
  projected.set(turn, view);
  return view;
}

/** 仅从当前会话建立树；相同名字和跨轮重用的 SDK 标识不合并。 */
export function collaboration(turns: readonly Turn[]): Collaboration {
  const agents = new Map<string, AgentView>();
  const children = new Map<string, AgentView[]>();
  for (const turn of turns) for (const [key, agent] of turnCollaboration(turn).agents) agents.set(key, agent);
  for (const agent of agents.values()) {
    if (!agent.parent) continue;
    const siblings = children.get(agent.parent);
    if (siblings) siblings.push(agent);
    else children.set(agent.parent, [agent]);
  }
  return { agents, children };
}

/** 只有 SDK 还可能继续运行的实例属于活跃分组。 */
export function isActiveAgent(agent: AgentView): boolean {
  return agent.ended === undefined && agent.status !== 'unrecorded';
}

function clipIntent(text: string): string | undefined {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  const chars = Array.from(clean);
  return chars.length > 160 ? `${chars.slice(0, 160).join('')}…` : clean;
}

function taskSummary(task?: string): string | undefined {
  if (!task) return undefined;
  const lines = task.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return undefined;
  const stepHeading = /^#{1,6}\s*(?:第\s*\d+\s*步|Step\s+\d+)\s*$/i;
  const chosen = lines.find(line => !stepHeading.test(line)) ?? lines[0];
  return clipIntent(chosen.replace(/^(?:#{1,6}|>|[-*+])\s+/, ''));
}

function streamToolIntent(event: SubagentEvent): string | undefined {
  if (event.kind === 'tool') return event.text?.trim() || undefined;
  if (event.kind !== 'stream' || event.stream?.type !== 'tool_start') return undefined;
  if (event.stream.intent?.trim()) return event.stream.intent.trim();
  const args = event.stream.payload as Record<string, unknown> | undefined;
  switch (event.stream.toolName?.toLowerCase()) {
    case 'read': case 'write': case 'edit': case 'find': case 'ls':
      return typeof args?.path === 'string' && args.path.trim() ? args.path.trim() : undefined;
    case 'grep':
      return typeof args?.pattern === 'string' && args.pattern.trim() ? args.pattern.trim() : undefined;
    default:
      return undefined;
  }
}

/** 活跃时优先采用最近一次工具活动的脱敏意图，缺失或已结束时回退首次委派任务的首行标题。 */
export function agentIntent(agent: AgentView): string | undefined {
  if (isActiveAgent(agent)) {
    const latestTool = agent.events.findLast(event =>
      event.kind === 'tool' || (event.kind === 'stream' && event.stream?.type === 'tool_start'));
    if (latestTool) {
      const live = streamToolIntent(latestTool);
      if (live) return clipIntent(live);
    }
  }
  return taskSummary(agent.task);
}

/** 确认框只统计可能受影响的活跃下级，不因此停止或结算它们。 */
export function descendants(view: Collaboration, agent: AgentView): AgentView[] {
  const pending = [...(view.children.get(agent.key) ?? [])];
  const result: AgentView[] = [];
  for (let i = 0; i < pending.length; i++) {
    const child = pending[i];
    if (isActiveAgent(child)) result.push(child);
    const children = view.children.get(child.key);
    if (children) pending.push(...children);
  }
  return result;
}

type ControlState = Pick<Chat, 'running' | 'turns' | 'blocked'> & {
  /** 当前宿主槽的控制纪元。 */ tab?: Pick<NonNullable<Chat['tab']>, 'status' | 'runtimeEpoch'>;
};

/** 冷读、换轮、断连、停止和已移交均不可借旧快照发送控制命令。 */
export function controlTarget(chat: ControlState, agent: AgentView): number | undefined {
  const turn = chat.turns?.at(-1);
  if (!chat.running || chat.blocked || chat.tab?.status !== 'ready' || !turn || turn.ended !== undefined || turn.replayed) return;
  const current = turnCollaboration(turn).agents.get(agent.key);
  if (current?.canControl && current.status !== 'stopping' && isActiveAgent(current)) return chat.tab.runtimeEpoch;
}

/** 查看该实例的待确认请求，不出队，也不把不同轮次的同名实例混在一起。 */
export function requestFor<T extends { /** 已由宿主校验的来源标记。 */ request: { /** 子代理来源。 */ meta?: { /** 委派身份。 */ subagent?: SubagentOrigin } } }>(
  queue: readonly T[], agent: AgentView,
): T | undefined {
  return queue.find(({ request }) => request.meta?.subagent?.agentId === agent.id && request.meta.subagent.turnId === agent.turnId);
}
