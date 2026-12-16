import { esc, flower, icon } from './ui.js';
import { agentStatus, canStop, clockLabel, decisionLabels, durationLabel, isActive, statusLabels, stoppingByOwner } from './chat-state.js';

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

function retryLabel(event) {
  const attempt = `第 ${event.attempt}/${event.limit} 次重试`;
  if (event.kind === 'retry') return `${attempt} · 等待 ${durationLabel(event.wait)}`;
  return `${attempt} · ${event.kind === 'retry-failed' ? '已耗尽' : '已恢复'}`;
}

function groupEventLabel(event) {
  if (event.kind === 'start') return '开始工作';
  if (event.kind === 'stop-request') return '已请求停止';
  if (event.kind === 'finish') return event.beforeStart ? '未启动 · 派发失败' : statusLabels[event.status];
  return retryLabel(event);
}

/** 按派发位置显示摘要，迟到的重试和终态回填该批次。 */
function taskGroup(state, batch, toggles) {
  const events = state.batches.get(batch.batchId);
  const agents = [];
  const retries = new Map();
  for (const event of events) {
    if (event.kind === 'start' || event.beforeStart) agents.push(state.agents.get(event.agentId));
    if (event.kind === 'retry') retries.set(event.agentId, event);
    if (event.kind === 'retry-recovered' || event.kind === 'retry-failed' || event.kind === 'finish' || event.kind === 'stop-request') retries.delete(event.agentId);
  }
  const active = agents.filter(isActive).length;
  const failed = agents.filter(agent => agent.status === 'failed').length;
  const stopped = agents.filter(agent => agent.status === 'stopped').length;
  const summary = [active ? (active === agents.length && active === events.length ? '开始工作' : `${active} 位活跃`) : '',
    retries.size ? `${retries.size} 位重试等待` : '', failed ? `${failed} 位未完成` : '', stopped ? `${stopped} 位已停止` : ''].filter(Boolean).join(' · ') || '已完成';
  const names = agents.length > 3 ? `${agents.slice(0, 2).map(a => a.short).join('、')}等 ${agents.length} 位` :
    agents.map(a => a.short).join('、');
  const roster = () => `<ol class="chat-event-list">${events.map(event => {
    const agent = state.agents.get(event.agentId);
    const label = groupEventLabel(event);
    const status = event.status ?? (event.kind === 'retry-failed' ? 'failed' : event.kind === 'retry' ? 'retry' : 'running');
    const reason = event.reason ?? (event.beforeStart ? event.text : '');
    return `<li>${agentButton(agent, `${agent.name} · ${label}，打开动态`, `${flower(agent.seed, 16)}<span>${agent.name}${reason ? `<small class="chat-batch-reason">${reason}</small>` : ''}</span><span class="chat-row-status" data-status="${status}">${label}</span><time>${clockLabel(event.time)}</time>`, '', event.id)}</li>`;
  }).join('')}</ol>`;
  const key = `group-${batch.batchId}`;
  return disclosure(key, `<span class="chat-batch-names">${names}</span><span class="chat-batch-status">${summary}</span>`,
    `<span class="chat-batch-flowers">${agents.slice(0, 3).map(a => flower(a.seed, 15)).join('')}</span>`,
    toggles.get(key) ?? false, roster, `data-chat-group="${batch.batchId}"`);
}

function message(event, agent, pane, toggles, parent, childOfView = false) {
  const detail = pane === 'detail';
  const inbound = detail && !childOfView ? event.from === 'parent' : event.from === 'child';
  const name = `${agent.name}（${agent.role}）`;
  const sender = event.replyTo ? '主代理' : parent?.name ?? '主代理';
  const label = detail && !childOfView ? (event.userNote ? '来自你的定向补充 · 经主代理' : inbound ? `来自${sender}的消息` : `发给${sender}的消息`) :
    (inbound ? `来自 ${name} 的消息` : `发给 ${name} 的${event.userNote ? '补充' : '消息'}`);
  const key = `${pane}-${event.id}`;
  const open = toggles.get(key) ?? (detail || Boolean(event.open));
  const body = () => `<div class="chat-markdown chat-message-scroll" data-message-scroll="${key}" data-focus="${key}-body" tabindex="0" role="region" aria-label="消息正文">${event.userNote ? `<p class="chat-plain">${esc(event.text)}</p>` : markdown(event.text)}</div>` +
    (!detail || childOfView ? agentButton(agent, `打开${agent.name}的动态`, `${icon('locate', 13)}<span>查看子代理</span>`, 'chat-text-action', `${pane}-${event.id}`) : '');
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

/** 普通工具只合并相邻主会话工具；任何派发都是独立边界。 */
export function renderTranscript(state, toggles) {
  let html = '';
  for (let i = 0; i < state.events.length; i++) {
    const event = state.events[i];
    const agent = state.agents.get(event.agentId);
    switch (event.kind) {
      case 'user': html += `<div class="chat-user-line" data-event="${event.id}"><p class="chat-user-bubble chat-plain">${esc(event.text)}</p></div>`; break;
      case 'prose': html += `<div class="chat-markdown chat-narration" data-event="${event.id}">${markdown(event.text)}</div>`; break;
      case 'main-tool': {
        const tools = [event];
        while (state.events[i + 1]?.kind === 'main-tool') tools.push(state.events[++i]);
        const key = `tools-${event.id}`;
        html += disclosure(key, tools.map(tool => tool.title).join(' + '), icon('terminal', 16), toggles.get(key) ?? false,
          () => tools.map(tool => record(tool, 'main', toggles, tool.title, 'terminal')).join(''), 'data-chat-tool-group');
        break;
      }
      case 'group': if (!agent) html += taskGroup(state, event, toggles); break;
      case 'message': if (!agent.parentId || event.userNote || event.replyTo) html += message(event, agent, 'main', toggles); break;
      case 'decision': html += receipt(event, agent, 'main'); break;
      case 'approval-output': if (!agent.parentId) html += record(event, 'main', toggles, `${event.title} · ${agent.name}`, 'terminal'); break;
      case 'unsent': html += `<div class="chat-receipt">${icon('pause', 15)}<div><strong>停止后未发送</strong><p class="chat-plain">${esc(event.text)}</p></div></div>`; break;
    }
  }
  return html;
}

function treeRows(state, group, toggles) {
  const present = new Set(group.map(agent => agent.id));
  const branches = new Map();
  for (const agent of group) {
    const root = present.has(agent.parentId) ? agent.parentId : null;
    if (!branches.has(root)) branches.set(root, []);
    branches.get(root).push(agent);
  }
  function rows(siblings) {
    return siblings.map(agent => {
      const status = agentStatus(state, agent);
      const age = state.clock - (agent.end ?? agent.start);
      const label = agent.start === null ? '未启动' : statusLabels[status];
      const trailing = isActive(agent) ? `${label} · ${durationLabel(age)}` :
        `${status === 'done' ? '' : `${label} · `}${age < 60 ? '刚刚' : `${Math.floor(age / 60)} 分钟前`}`;
      const parent = agent.parentId && !present.has(agent.parentId) ? state.agents.get(agent.parentId) : null;
      const clue = parent ? `<small class="chat-parent-clue">上级：${parent.name}</small>` : '';
      const row = agentButton(agent, `${agent.name}，${label}，打开动态：${agent.task}`, `${flower(agent.seed, 20)}<span class="chat-roster-name"><strong>${agent.name}</strong><small title="${agent.task}">${agent.task}</small>${clue}</span><span class="chat-row-status" data-status="${status}" title="${clockLabel(agent.end ?? agent.start)}">${trailing}</span>${icon('chevron-right', 13)}`);
      const children = branches.get(agent.id);
      if (!children) return `<li>${row}</li>`;
      const key = `branch-${agent.id}`;
      const open = toggles.get(key) ?? true;
      return `<li><div class="chat-tree-row"><button type="button" class="chat-icon-button chat-branch-toggle" data-chat-action="disclose" data-id="${key}" data-focus="${key}" aria-expanded="${open}" aria-controls="${key}" title="${agent.name}的下级" aria-label="${agent.name}的下级（${children.length} 位）">${icon('chevron-right', 13)}</button>${row}</div><ul id="${key}" class="chat-tree-branch"${open ? '' : ' hidden'}>${open ? rows(children) : ''}</ul></li>`;
    }).join('');
  }
  return rows(branches.get(null));
}

/** 活跃和已结束各绘一棵树，跨组只留上级线索，不复制实例。 */
export function renderRoster(state, toggles) {
  const agents = [...state.agents.values()];
  return [['活跃', agents.filter(isActive), '没有活跃的子代理'], ['已结束', agents.filter(a => !isActive(a)).sort((a, b) => b.end - a.end), '还没有已结束的子代理']].map(([title, group, empty]) =>
    `<section class="chat-roster-group"><h3>${title}<span> · ${group.length}</span></h3>${group.length ? `<ul>${treeRows(state, group, toggles)}</ul>` : `<p class="chat-empty">${empty}</p>`}</section>`).join('');
}

/** 详情保留该实例的执行历史与它派发的子任务，不提供第二个授权入口。 */
export function renderDetail(state, agent, toggles) {
  const status = agentStatus(state, agent);
  const parent = state.agents.get(agent.parentId);
  const timeline = [];
  for (const event of state.events) {
    if (event.agentId !== agent.id) {
      const child = event.kind === 'message' && state.agents.get(event.agentId);
      if (child?.parentId === agent.id && !event.userNote && !event.replyTo) timeline.push(message(event, child, 'detail', toggles, agent, true));
      continue;
    }
    const line = (glyph, text, kind = '') => `<div class="chat-detail-start" data-status="${kind}">${icon(glyph, 16)}<span>${text}</span><time>${clockLabel(event.time)}</time></div>`;
    switch (event.kind) {
      case 'group': timeline.push(taskGroup(state, event, toggles)); break;
      case 'start': timeline.push(`<div class="chat-detail-start">${flower(agent.seed, 16)}<span>开始工作</span><time>${clockLabel(event.time)}</time></div>`); break;
      case 'message': timeline.push(message(event, agent, 'detail', toggles, parent)); break;
      case 'action': timeline.push(record(event, 'detail', toggles, event.title, 'search')); break;
      case 'request': timeline.push(`<div class="chat-detail-request">${icon('shield', 16)}<span>请求命令确认</span><time>${clockLabel(event.time)}</time></div>`); break;
      case 'decision': timeline.push(receipt(event, agent, 'detail')); break;
      case 'tool': case 'approval-output': timeline.push(record(event, 'detail', toggles, event.title, 'terminal')); break;
      case 'handoff': timeline.push(line('arrow-up', event.text)); break;
      case 'committed': timeline.push(line('check', '样例结果已提交，等待结算')); break;
      case 'stop-request': timeline.push(line('stop', '已请求停止此代理，等待结果')); break;
      case 'retry': case 'retry-recovered': case 'retry-failed':
        timeline.push(line('refresh', `${retryLabel(event)}<small>${event.reason}</small>`, event.kind === 'retry-failed' ? 'failed' : event.kind === 'retry' ? 'retry' : '')); break;
      case 'finish': timeline.push(event.beforeStart ? line('alert', `未启动 · ${event.text}`, 'failed') :
        record(event, 'detail', toggles, `${statusLabels[event.status]} · 任务结果`, event.status === 'done' ? 'check' : 'alert', event.status)); break;
    }
  }
  const pending = state.pending.some(req => req.agentId === agent.id) ? `<button type="button" class="chat-locate-approval" data-chat-action="locate-approval" data-focus="locate-approval">${icon('locate', 15)}到主输入器查看待确认请求${icon('chevron-right', 13)}</button>` : '';
  const stop = isActive(agent) || state.batches.get(agent.batchId).some(event => event.agentId === agent.id && event.kind === 'stop-request') ?
    `<button type="button" class="chat-stop-action" data-chat-action="stop-agent" data-id="${agent.id}" data-focus="stop-agent" aria-disabled="${!canStop(state, agent.id)}">${icon('stop', 14)}${isActive(agent) ? (canStop(state, agent.id) ? '停止此代理' : '停止处理中') : statusLabels[status]}</button>` : '';
  const owner = parent ? `<div><dt>派发者</dt><dd>${parent.name}</dd></div>${agent.ownerId !== parent.id ? '<div><dt>作业归属</dt><dd>已移交主会话</dd></div>' : ''}` : '';
  return `<div class="chat-detail-meta"><div class="chat-detail-task"><span>当前任务</span><p>${agent.task}</p></div><dl><div><dt>样例模型</dt><dd>${agent.model}</dd></div><div><dt>思考等级</dt><dd>${agent.effort}</dd></div><div><dt>状态</dt><dd data-status="${status}">${agent.start === null ? '未启动' : statusLabels[status]}</dd></div>${owner}</dl>${stop}</div>
    <div class="chat-detail-section"><h3>动态记录</h3><div class="chat-detail-timeline">${timeline.join('')}</div>${pending}</div>`;
}

/** 审批卡只见队首；停止影响内的已存在请求等实际结果再失效。 */
export function renderApproval(state, selection, alternative) {
  const request = state.pending[0];
  if (!request) return '';
  const agent = state.agents.get(request.agentId);
  const blocked = stoppingByOwner(state, request.agentId);
  return `<section class="chat-approval-card" aria-label="命令审批" data-request="${request.id}" data-focus="approval-panel" tabindex="-1">
    <div class="chat-approval-heading">${icon('terminal', 17)}<strong>命令审批</strong><span class="chat-approval-count">${state.pending.length} 项待处理</span></div>
    <div class="chat-approval-origin">${flower(agent.seed, 14)}${agentButton(agent, `查看请求来源${agent.name}`, agent.name, 'chat-text-action', request.id)}<span> · ${request.purpose}</span></div>
    <code class="chat-command">${esc(request.command)}</code>
    ${blocked ? '<p class="chat-approval-held">正在处理停止。此请求暂不能授权。</p>' : `<div class="chat-approval-bottom"><fieldset><legend class="chat-sr-only">授权选择</legend>
      <label><input type="radio" name="chat-approval-choice" value="allow" data-focus="approval-allow" ${selection === 'allow' ? 'checked' : ''}>同意本次</label>
      <label><input type="radio" name="chat-approval-choice" value="deny" data-focus="approval-deny" ${selection === 'deny' ? 'checked' : ''}>拒绝</label>
    </fieldset><div class="chat-approval-actions"><button type="button" data-chat-action="skip" data-focus="approval-skip" data-id="${request.id}">跳过</button><button type="button" class="chat-approve" data-chat-action="decide" data-focus="approval-decide" data-id="${request.id}">提交确认</button></div></div>
    <input class="chat-alternative" type="text" data-focus="approval-alternative" aria-label="拒绝说明（可选）" placeholder="拒绝说明（可选）" value="${esc(alternative)}" ${selection === 'deny' ? '' : 'hidden'}>`}
  </section>`;
}

/** 完成只更新原位进度，不播报或改变当前视图。 */
export function renderPlayback(state, playing, keepControls) {
  const active = [...state.agents.values()].filter(isActive).length;
  const status = state.pending.length ? '等待人工确认' : state.running ? (state.stops.length ? '正在处理停止' : active ? `自动等待 · ${active} 位子代理活跃` : '正在整理结果') : '本轮已结束';
  const disabled = !state.running || Boolean(state.pending.length);
  const actions = !state.running && !keepControls ? '' : `<div class="chat-play-actions">
    <button type="button" data-chat-action="play" data-focus="play" aria-disabled="${disabled}">${icon(playing ? 'pause' : 'play', 13)}${playing ? '暂停' : '播放'}</button>
    <button type="button" data-chat-action="step" data-focus="step" aria-disabled="${disabled}">下一步${icon('chevron-right', 12)}</button></div>`;
  return `<div class="chat-progress"><span class="chat-progress-mark" data-active="${state.running && !state.pending.length}" data-pending="${Boolean(state.pending.length)}"></span>${status}</div>${actions}`;
}
