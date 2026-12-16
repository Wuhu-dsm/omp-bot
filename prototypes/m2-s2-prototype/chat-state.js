import { cast, demoQuestion, sampleBeats, sceneNames } from './chat-scenes.js';
import { avatarDeck } from './avatars.js';

/** 样例日志只记录接受的事件；两个阅读面共用父子消息 ID。 */
export function createChatDemo(scene, replay = false) {
  const state = {
    scene: sceneNames.includes(scene) ? scene : 'live',
    events: [], agents: new Map(), batches: new Map(), clock: 0, round: 0, pending: [], queued: [],
    replies: [], stops: [], cursor: 0, beats: [], running: false,
  };
  const instance = key => `${state.round}-${key}`;
  const drawAvatar = avatarDeck();
  let seen;

  function append(entry) {
    const agentId = entry.key ? instance(entry.key) : entry.agentId;
    let agent = state.agents.get(agentId);
    if (entry.kind === 'start' || entry.beforeStart) {
      if (agent) return;
      const parentId = entry.parent ? instance(entry.parent) : null;
      if (parentId && state.agents.get(parentId)?.status !== 'running') return;
      const role = entry.role ?? entry.key;
      agent = { ...cast[role], id: agentId, key: entry.key, role, round: state.round, avatar: drawAvatar(),
        batchId: instance(entry.batch), parentId, ownerId: parentId, status: 'running',
        task: entry.task ?? cast[role].task, start: entry.beforeStart ? null : state.clock };
      state.agents.set(agentId, agent);
    }
    // 派发者结束后不再接受该实例的进度，但已存在的下级仍由各自的归属决定。
    if (agentId && (!isActive(agent) || agent.status === 'stopping' && entry.kind !== 'finish' && entry.kind !== 'decision')) return;
    if (entry.kind === 'finish') invalidateApprovals(agentId);
    const batchId = entry.batch ? instance(entry.batch) : agent?.batchId;
    const event = { ...entry, id: `e${state.events.length + 1}`, round: state.round, agentId, batchId, time: state.clock };
    state.events.push(event);
    if (event.kind === 'group') state.batches.set(batchId, []);
    else if (event.kind === 'start' || event.kind === 'finish' || event.kind.startsWith('retry') || event.kind === 'stop-request') {
      state.batches.get(batchId).push(event);
    }
    if (event.kind === 'request') state.pending.push(event);
    if (event.kind === 'handoff') agent.ownerId = null;
    if (event.kind === 'committed') agent.committed = event.text;
    if (event.kind === 'finish') {
      agent.status = event.status;
      agent.end = event.time;
      if (agent.decision === 'deny' || agent.decision === 'skip') {
        event.text += ' 本次命令未运行，相关变更记录仍未核验。';
      }
    }
    if (event.kind === 'settled') state.running = false;
    return event;
  }

  function begin(text) {
    ++state.round;
    state.running = true;
    state.cursor = 0;
    state.beats = sampleBeats(state.scene);
    seen = new WeakSet();
    state.clock += 2;
    append({ kind: 'user', text });
    if (state.round > 1) append({ kind: 'prose', text: '已收到你的消息。这是本地评审，我会重新播放同一组研发样例，不会执行你的要求或调用模型。' });
  }

  /** 确认未决时仍能接收停止结果，但不推进下一节样例。 */
  function step() {
    if (state.stops.length) return flushStops();
    if (!state.running || state.pending.length) return false;
    state.clock += 4;
    for (const entry of state.replies.splice(0)) {
      if (canReceive(state, entry.agentId)) append(entry);
    }
    for (const entry of state.beats[state.cursor++]) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      append(entry);
    }
    return true;
  }

  function invalidateApprovals(agentId) {
    const pending = [];
    for (const request of state.pending) {
      if (request.agentId !== agentId) pending.push(request);
      else append({ kind: 'decision', agentId, command: request.command, choice: 'stop' });
    }
    state.pending = pending;
  }

  /** 只允许结算当前可授权请求，审批回执与工具输出分开。 */
  function decide(id, choice, alternative = '') {
    const request = state.pending[0];
    if (!request || request.id !== id || stoppingByOwner(state, request.agentId)) return false;
    state.clock += 2;
    state.pending.shift();
    const { agentId, command, output } = request;
    state.agents.get(agentId).decision = choice;
    append({ kind: 'decision', agentId, command, choice, alternative: choice === 'deny' ? alternative : '' });
    if (choice === 'allow') append({ kind: 'approval-output', agentId, title: '命令输出（样例）', text: output });
    releaseQueued();
    return true;
  }

  function deliverMain(text) {
    append({ kind: 'user', text });
    append({ kind: 'prose', text: '已把补充记在主会话中；子代理继续原有任务。如需指定一位子代理接收，请在其动态页发送。' });
  }

  function releaseQueued() {
    if (!state.pending.length) for (const text of state.queued.splice(0)) deliverMain(text);
  }

  /** 主输入不会代答审批；新一轮重新分配所有实例 ID。 */
  function sendMain(text) {
    if (!text) return;
    if (!state.running) {
      begin(text);
      step();
    } else if (state.pending.length) state.queued.push(text);
    else deliverMain(text);
  }

  /** 补充仅进入所选实例，仍可接收时才回执。 */
  function sendAgent(agentId, text) {
    if (!text || !canReceive(state, agentId)) return false;
    const event = append({ kind: 'message', agentId, from: 'parent', userNote: true, text });
    state.replies.push({ kind: 'message', agentId, from: 'child', replyTo: event.id,
      text: '补充已记入这项任务。后续步骤按本地样例继续。' });
    return true;
  }

  /** 只请求停止选中实例；下级不随停止请求同步迁移。 */
  function requestStop(agentId) {
    if (!canStop(state, agentId)) return false;
    state.clock += 1;
    append({ kind: 'stop-request', agentId });
    state.agents.get(agentId).status = 'stopping';
    state.stops.push({ id: agentId });
    invalidateApprovals(agentId);
    releaseQueued();
    return true;
  }

  /** 独立模拟样例结果投递；先已提交的结果可赢过停止，清理仅沿作业归属。 */
  function flushStops() {
    if (!state.stops.length) return false;
    state.clock += 1;
    for (const { id, owner } of state.stops.splice(0)) {
      const agent = state.agents.get(id);
      if (!isActive(agent) || owner && agent.ownerId !== owner) continue;
      if (agent.committed) {
        append({ kind: 'finish', agentId: id, status: 'done', text: agent.committed });
        continue;
      }
      append({ kind: 'finish', agentId: id, status: 'stopped',
        text: owner ? '该作业仍由已停止的派发者所有，现已独立收到停止结果。' : '已停止此代理，保留已有记录。' });
      for (const child of state.agents.values()) {
        if (child.ownerId === id && isActive(child) && child.status !== 'stopping') state.stops.push({ id: child.id, owner: id });
      }
    }
    releaseQueued();
    return true;
  }

  /** 停止整个轮次，保留未发送内容，但不重放。 */
  function stop() {
    if (!state.running) return;
    state.clock += 1;
    state.stops.length = state.replies.length = 0;
    for (const text of state.queued.splice(0)) append({ kind: 'unsent', text });
    for (const agent of state.agents.values()) {
      if (isActive(agent)) append({ kind: 'finish', agentId: agent.id, status: 'stopped', text: '本轮已停止，未完成的工作不再继续。' });
    }
    append({ kind: 'prose', text: '已停止本轮。尚未处理的确认已失效，没有新增授权。' });
    append({ kind: 'settled' });
  }

  begin(demoQuestion);
  if (replay) step();
  else if (state.scene === 'live' || state.scene === 'tree') {
    const beats = state.scene === 'tree' ? 3 : 4;
    for (let i = 0; i < beats; i++) step();
  } else while (step()) { /* 定位审批停驻或终态，等用户主动操作。 */ }
  return Object.assign(state, { step, decide, sendMain, sendAgent, requestStop, flushStops, stop });
}

/** 停止中仍属于活跃组，但不接收新补充。 */
export const isActive = agent => agent?.status === 'running' || agent?.status === 'stopping';

/** 确认范围使用派发关系；不把同名实例、历史轮次或归属当作层级。 */
export function activeDescendants(state, id) {
  let count = 0;
  for (const agent of state.agents.values()) {
    if (!isActive(agent)) continue;
    for (let parent = agent.parentId; parent; parent = state.agents.get(parent).parentId) {
      if (parent === id) { ++count; break; }
    }
  }
  return count;
}

/** 清理实际作业时阻止新的授权，不因树中是下级就锁住已移交作业。 */
export function stoppingByOwner(state, id) {
  for (let agent = state.agents.get(id); agent; agent = state.agents.get(agent.ownerId)) {
    if (agent.status === 'stopping' || state.stops.some(stop => stop.id === agent.id)) return true;
  }
  return false;
}

export const canStop = (state, id) => state.agents.get(id)?.status === 'running' && !stoppingByOwner(state, id);
export const canReceive = (state, id) => canStop(state, id) && !state.pending.some(req => req.agentId === id);
export const statusLabels = { running: '工作中', waiting: '等待确认', stopping: '停止中', done: '已完成', failed: '未完成', stopped: '已停止' };
export const decisionLabels = { allow: '已同意本次', deny: '已拒绝', skip: '已跳过', stop: '请求失效 · 未授权' };
export const agentStatus = (state, agent) => agent.status === 'running' && state.pending.some(req => req.agentId === agent.id) ? 'waiting' : agent.status;
export const clockLabel = sec => `${10 + Math.floor((42 + Math.floor(sec / 60)) / 60)}:${String((42 + Math.floor(sec / 60)) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
export const durationLabel = sec => sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
