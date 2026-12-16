import { esc, flower, icon } from './ui.js';
import { agentStatus, clockLabel, decisionLabels, durationLabel, isActive, statusLabels } from './chat-state.js';

/** 只渲染样例需要的 Markdown 段落、行内代码和加粗；用户输入始终是纯文本。 */
function markdown(text) {
  return text.split('\n\n').map(paragraph => `<p>${paragraph.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map(piece => {
    if (piece.startsWith('`') && piece.endsWith('`') && piece.length > 2) return `<code>${esc(piece.slice(1, -1))}</code>`;
    if (piece.startsWith('**') && piece.endsWith('**') && piece.length > 4) return `<strong>${esc(piece.slice(2, -2))}</strong>`;
    return esc(piece);
  }).join('')}</p>`).join('');
}

/** 图标控件共享可读名称及焦点锚点。 */
export function iconButton(action, glyph, label, extra = '') {
  return `<button type="button" class="chat-icon-button" data-chat-action="${action}" data-focus="${action}" title="${label}" aria-label="${label}" ${extra}>${icon(glyph, 16)}</button>`;
}

function agentButton(agent, label, body, kind = '', id = agent.id) {
  return `<button type="button" class="chat-agent-button ${kind}" data-chat-action="agent" data-id="${agent.id}" data-focus="agent-${id}" aria-label="${label}">${body}</button>`;
}

function disclosure(key, label, lead, open, body, attrs = '', trail = '') {
  return `<div class="chat-disclosure" ${attrs}><button type="button" class="chat-disclosure-toggle" data-chat-action="disclose" data-id="${key}" data-focus="${key}" aria-expanded="${open}" aria-controls="chat-body-${key}">${lead}<span class="chat-disclosure-label">${label}</span>${trail}${icon('chevron-right', 13)}</button><div class="chat-disclosure-body" id="chat-body-${key}"${open ? `>${body()}` : ' hidden>'}</div></div>`;
}

function taskGroup(state, round, groupEvents, toggles) {
  const agents = groupEvents.filter(event => event.kind === 'start').map(event => state.agents.get(event.agentId));
  const active = agents.filter(isActive).length;
  const summary = active === agents.length ? '开始工作' : active ? `${active} 位工作中` :
    agents.every(agent => agent.status === 'done') ? '已完成' : '已结束';
  const names = agents.length > 3 ? `${agents.slice(0, 2).map(a => a.short).join('、')}等 ${agents.length} 位` :
    agents.length <= 1 ? agents[0]?.short : `${agents.slice(0, -1).map(a => a.short).join('、')}和${agents.at(-1).short}`;
  const roster = () => `<ol class="chat-event-list">${groupEvents.map(event => {
    const agent = state.agents.get(event.agentId);
    const label = event.kind === 'start' ? '开始工作' : statusLabels[event.status];
    return `<li>${agentButton(agent, `${agent.name} · ${label}，打开动态`, `${flower(agent.seed, 16)}<span>${agent.name}</span><span class="chat-row-status" data-status="${event.status || 'running'}">${label}</span><time>${clockLabel(event.time)}</time>`, '', event.id)}</li>`;
  }).join('')}</ol>`;
  return disclosure(`group-${round}`, `<span class="chat-batch-names">${names}</span><span class="chat-batch-status">${summary}</span>`,
    `<span class="chat-batch-flowers">${agents.slice(0, 3).map(a => flower(a.seed, 15)).join('')}</span>`,
    toggles.get(`group-${round}`) ?? false, roster, 'data-chat-group');
}

function message(event, agent, pane, toggles) {
  const detail = pane === 'detail';
  const inbound = detail ? event.from === 'parent' : event.from === 'child';
  const name = `${agent.name}（${agent.key}）`;
  const label = detail ? (event.userNote ? '来自你的定向补充 · 经主代理' : inbound ? '来自主代理的消息' : '发给主代理的消息') :
    (inbound ? `来自 ${name} 的消息` : `发给 ${name} 的${event.userNote ? '补充' : '消息'}`);
  const key = `${pane}-${event.id}`;
  const open = toggles.get(key) ?? (detail || Boolean(event.open));
  const body = () => `<div class="chat-markdown chat-message-scroll" data-message-scroll="${key}" data-focus="${key}-body" tabindex="0" role="region" aria-label="消息正文">${event.userNote ? `<p class="chat-plain">${esc(event.text)}</p>` : markdown(event.text)}</div>` +
    (detail ? '' : agentButton(agent, `打开${agent.name}的动态`, `${icon('locate', 13)}<span>查看子代理</span>`, 'chat-text-action', `${pane}-${event.id}`));
  return disclosure(key, label, icon(inbound ? 'message' : 'arrow-up', 16), open, body,
    `data-chat-message="${event.id}" data-direction="${inbound ? 'in' : 'out'}"`, detail ? `<time>${clockLabel(event.time)}</time>` : '');
}

function record(event, pane, toggles, title, glyph, status = '') {
  const key = `${pane}-${event.id}`;
  return disclosure(key, title, icon(glyph, 16), toggles.get(key) ?? false,
    () => `<div class="chat-markdown">${markdown(event.text)}</div>`, `data-chat-record="${event.kind}" data-status="${status}"`,
    pane === 'detail' ? `<time>${clockLabel(event.time)}</time>` : '');
}

function receipt(event, agent, pane) {
  const alternative = event.alternative ? `<p class="chat-plain">${esc(event.alternative)}</p>` : '';
  return `<div class="chat-receipt" data-decision="${event.choice}">${icon('shield', 15)}<div><strong>${decisionLabels[event.choice]}</strong>${pane === 'main' ? `<span> · ${agent.name}</span>` : ''}<code>${esc(event.command)}</code>${alternative}</div></div>`;
}

/** 子代理成批呈现；展开的开始与结束记录保持事件顺序。 */
export function renderTranscript(state, toggles) {
  const groups = new Map();
  for (const event of state.events) {
    if (event.kind === 'group') groups.set(event.round, []);
    if (event.kind === 'start' || event.kind === 'finish') groups.get(event.round).push(event);
  }
  return state.events.map(event => {
    const agent = state.agents.get(event.agentId);
    switch (event.kind) {
      case 'user': return `<div class="chat-user-line" data-event="${event.id}"><p class="chat-user-bubble chat-plain">${esc(event.text)}</p></div>`;
      case 'prose': return `<div class="chat-markdown chat-narration" data-event="${event.id}">${markdown(event.text)}</div>`;
      case 'group': return taskGroup(state, event.round, groups.get(event.round), toggles);
      case 'message': return message(event, agent, 'main', toggles);
      case 'decision': return receipt(event, agent, 'main');
      case 'tool': return record(event, 'main', toggles, `${event.title} · ${agent.name}`, 'terminal');
      case 'unsent': return `<div class="chat-receipt">${icon('pause', 15)}<div><strong>停止后未发送</strong><p class="chat-plain">${esc(event.text)}</p></div></div>`;
      default: return '';
    }
  }).join('');
}

/** 面板按任务实例分组，结束不等于成功。 */
export function renderRoster(state) {
  const agents = [...state.agents.values()];
  return [['活跃', agents.filter(isActive), '没有开启的子代理'], ['已结束', agents.filter(a => !isActive(a)).sort((a, b) => b.end - a.end), '还没有已结束的子代理']].map(([title, group, empty]) =>
    `<section class="chat-roster-group"><h3>${title}<span> · ${group.length}</span></h3>${group.length ? `<ul>${group.map(agent => {
      const status = agentStatus(state, agent);
      const age = state.clock - (agent.end ?? agent.start);
      const trailing = isActive(agent) ? `${statusLabels[status]} · ${durationLabel(age)}` :
        `${status === 'done' ? '' : `${statusLabels[status]} · `}${age < 60 ? '刚刚' : `${Math.floor(age / 60)} 分钟前`}`;
      return `<li>${agentButton(agent, `${agent.name}，${statusLabels[status]}，打开动态`, `${flower(agent.seed, 20)}<span class="chat-roster-name"><strong>${agent.name}</strong><small>${agent.task}</small></span><span class="chat-row-status" data-status="${status}" title="${clockLabel(agent.end ?? agent.start)}">${trailing}</span>${icon('chevron-right', 13)}`)}</li>`;
    }).join('')}</ul>` : `<p class="chat-empty">${empty}</p>`}</section>`).join('');
}

/** 子代理详情只读取该实例的事件；确认入口负责返回主输入器。 */
export function renderDetail(state, agent, toggles) {
  const status = agentStatus(state, agent);
  const timeline = state.events.filter(e => e.agentId === agent.id).map(event => {
    switch (event.kind) {
      case 'start': return `<div class="chat-detail-start">${flower(agent.seed, 16)}<span>开始工作</span><time>${clockLabel(event.time)}</time></div>`;
      case 'message': return message(event, agent, 'detail', toggles);
      case 'action': return record(event, 'detail', toggles, event.title, 'search');
      case 'request': return `<div class="chat-detail-request">${icon('shield', 16)}<span>请求命令确认</span><time>${clockLabel(event.time)}</time></div>`;
      case 'decision': return receipt(event, agent, 'detail');
      case 'tool': return record(event, 'detail', toggles, event.title, 'terminal');
      case 'finish': return record(event, 'detail', toggles, `${statusLabels[event.status]} · 任务结果`, event.status === 'done' ? 'check' : 'alert', event.status);
      default: return '';
    }
  }).join('');
  const pending = status === 'waiting' ? `<button type="button" class="chat-locate-approval" data-chat-action="locate-approval" data-focus="locate-approval">${icon('locate', 15)}到主输入器查看待确认请求${icon('chevron-right', 13)}</button>` : '';
  return `<div class="chat-detail-meta"><div class="chat-detail-task"><span>当前任务</span><p>${agent.task}</p></div><dl><div><dt>样例模型</dt><dd>${agent.model}</dd></div><div><dt>思考等级</dt><dd>${agent.effort}</dd></div><div><dt>状态</dt><dd data-status="${status}">${statusLabels[status]}</dd></div></dl></div>
    <div class="chat-detail-section"><h3>动态记录</h3><div class="chat-detail-timeline">${timeline}</div>${pending}</div>`;
}

/** 审批卡只见队首；其单选与拒绝说明绑定到请求 ID。 */
export function renderApproval(state, selection, alternative) {
  const request = state.pending[0];
  if (!request) return '';
  const agent = state.agents.get(request.agentId);
  return `<section class="chat-approval-card" aria-label="命令审批" data-request="${request.id}">
    <div class="chat-approval-heading">${icon('terminal', 17)}<strong>命令审批</strong><span class="chat-approval-count">${state.pending.length} 项待处理</span></div>
    <div class="chat-approval-origin">${flower(agent.seed, 14)}${agentButton(agent, `查看请求来源${agent.name}`, agent.name, 'chat-text-action', request.id)}<span> · ${request.purpose}</span></div>
    <code class="chat-command">${esc(request.command)}</code>
    <div class="chat-approval-bottom"><fieldset><legend class="chat-sr-only">授权选择</legend>
      <label><input type="radio" name="chat-approval-choice" value="allow" data-focus="approval-allow" ${selection === 'allow' ? 'checked' : ''}>同意本次</label>
      <label><input type="radio" name="chat-approval-choice" value="deny" data-focus="approval-deny" ${selection === 'deny' ? 'checked' : ''}>拒绝</label>
    </fieldset><div class="chat-approval-actions"><button type="button" data-chat-action="skip" data-focus="approval-skip" data-id="${request.id}">跳过</button><button type="button" class="chat-approve" data-chat-action="decide" data-focus="approval-decide" data-id="${request.id}">提交确认</button></div></div>
    <input class="chat-alternative" type="text" data-focus="approval-alternative" aria-label="拒绝说明（可选）" placeholder="拒绝说明（可选）" value="${esc(alternative)}" ${selection === 'deny' ? '' : 'hidden'}>
  </section>`;
}

/** 进度和回放操作放在输入器上方，不占正文阅读宽度。 */
export function renderPlayback(state, playing) {
  const active = [...state.agents.values()].filter(isActive).length;
  const status = state.pending.length ? '等待人工确认' : state.running ? (active ? `自动等待 · ${active} 位子代理工作中` : '正在整理结果') : '本轮已结束';
  const actions = !state.running ? '' : `<div class="chat-play-actions">
    <button type="button" data-chat-action="play" data-focus="play" ${state.pending.length ? 'disabled' : ''}>${icon(playing ? 'pause' : 'play', 13)}${playing ? '暂停' : '播放'}</button>
    <button type="button" data-chat-action="step" data-focus="step" ${state.pending.length ? 'disabled' : ''}>下一步${icon('chevron-right', 12)}</button></div>`;
  return `<div class="chat-progress" role="status"><span class="chat-progress-mark" data-active="${state.running && !state.pending.length}" data-pending="${Boolean(state.pending.length)}"></span>${status}</div>${actions}`;
}
