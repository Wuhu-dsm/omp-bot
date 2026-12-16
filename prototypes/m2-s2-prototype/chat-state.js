import { cast, demoQuestion, sampleBeats, sceneNames } from './chat-scenes.js';

/** 状态与投影分离：一条父子消息只入日志一次，两个阅读面共用它的 ID。 */
export function createChatDemo(scene, replay = false) {
  const state = {
    scene: sceneNames.includes(scene) ? scene : 'live',
    events: [], agents: new Map(), clock: 0, round: 0, pending: [], queued: [],
    replies: [], cursor: 0, beats: [], running: false,
  };

  function append(entry) {
    const agentId = entry.key ? `${state.round}-${entry.key}` : entry.agentId;
    const event = { ...entry, id: `e${state.events.length + 1}`, round: state.round, agentId, time: state.clock };
    state.events.push(event);
    if (event.kind === 'start') {
      state.agents.set(agentId, { ...cast[entry.key], id: agentId, key: entry.key, round: state.round,
        status: 'running', start: state.clock });
    }
    const agent = state.agents.get(agentId);
    if (event.kind === 'request') state.pending.push(event);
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
    state.clock += 2;
    append({ kind: 'user', text });
    if (state.round > 1) append({ kind: 'prose', text: '已收到你的消息。这是本地评审，我会重新播放同一组研发样例，不会执行你的要求或调用模型。' });
  }

  /** 只有队首处理结束，演示才可继续推进下一节拍。 */
  function step() {
    if (!state.running || state.pending.length) return false;
    state.clock += 4;
    for (const entry of state.replies.splice(0)) {
      if (isActive(state.agents.get(entry.agentId))) append(entry);
    }
    for (const entry of state.beats[state.cursor++]) append(entry);
    return true;
  }

  /** 同一审批只可结算一次；授权回执和样例工具输出是不同事件。 */
  function decide(id, choice, alternative = '') {
    const request = state.pending[0];
    if (request?.id !== id) return false;
    state.clock += 2;
    state.pending.shift();
    const { agentId, command, output } = request;
    state.agents.get(agentId).decision = choice;
    append({ kind: 'decision', agentId, command, choice, alternative: choice === 'deny' ? alternative : '' });
    if (choice === 'allow') append({ kind: 'tool', agentId, title: '命令输出（样例）', text: output });
    if (!state.pending.length) {
      for (const text of state.queued.splice(0)) deliverMain(text);
    }
    return true;
  }

  function deliverMain(text) {
    append({ kind: 'user', text });
    append({ kind: 'prose', text: '已把补充记在主会话中；子代理继续原有任务。如需指定一位子代理接收，请在其动态页发送。' });
  }

  /** 主会话输入不答复审批、不冒充对子代理的定向消息。 */
  function sendMain(text) {
    if (!text) return;
    if (!state.running) {
      begin(text);
      step();
    } else if (state.pending.length) state.queued.push(text);
    else deliverMain(text);
  }

  /** 用户的补充经主代理入日志，选中的子代理在下一节拍确认收到。 */
  function sendAgent(agentId, text) {
    if (!text || !canReceive(state, agentId)) return false;
    const event = append({ kind: 'message', agentId, from: 'parent', userNote: true, text });
    state.replies.push({ kind: 'message', agentId, from: 'child', replyTo: event.id,
      text: '补充已记入这项任务。后续步骤按本地样例继续。' });
    return true;
  }

  /** 停止整个轮次，失效的审批和未送达消息都不会重放。 */
  function stop() {
    if (!state.running) return;
    state.clock += 1;
    for (const request of state.pending.splice(0)) {
      append({ kind: 'decision', agentId: request.agentId, command: request.command, choice: 'stop', alternative: '' });
    }
    for (const text of state.queued.splice(0)) append({ kind: 'unsent', text });
    state.replies.length = 0;
    for (const agent of state.agents.values()) {
      if (isActive(agent)) append({ kind: 'finish', agentId: agent.id, status: 'stopped', text: '本轮已停止，未完成的工作不再继续。' });
    }
    append({ kind: 'prose', text: '已停止本轮。尚未处理的确认已失效，没有新增授权。' });
    append({ kind: 'settled' });
  }

  begin(demoQuestion);
  if (replay) step();
  else if (state.scene === 'live') for (let i = 0; i < 4; i++) step();
  else while (step()) { /* 定位审批停驻或终态，等用户主动操作。 */ }
  return Object.assign(state, { step, decide, sendMain, sendAgent, stop });
}

/** 等待人工确认的实例仍属于活跃组，但不接受定向输入。 */
export const isActive = agent => agent.status === 'running';
export const canReceive = (state, id) => isActive(state.agents.get(id)) && !state.pending.some(req => req.agentId === id);
export const statusLabels = { running: '工作中', waiting: '等待确认', done: '已完成', failed: '未完成', stopped: '已停止' };
export const decisionLabels = { allow: '已同意本次', deny: '已拒绝', skip: '已跳过', stop: '已停止 · 请求失效' };
export const agentStatus = (state, agent) => isActive(agent) && state.pending.some(req => req.agentId === agent.id) ? 'waiting' : agent.status;
export const clockLabel = sec => `${10 + Math.floor((42 + Math.floor(sec / 60)) / 60)}:${String((42 + Math.floor(sec / 60)) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
export const durationLabel = sec => sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
