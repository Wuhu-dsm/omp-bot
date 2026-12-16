/** 复用工作台的双层输入器。只挂载一次，更新目标和操作时不替换输入节点。 */
import { icon, esc } from './ui.js';
import { agentStatus, canReceive, canStop, durationLabel, isActive, statusLabels, stoppingByOwner } from './chat-state.js';

/** 主输入器打开模型设置；子代理只查看这次派发实际使用的配置。 */
export function composer(channel) {
  const child = channel === 'agent';
  const model = child ? 'popovertarget="chat-agent-info"' : 'data-chat-action="models"';
  const send = child ? '发送给当前子代理' : '发送主会话消息';
  const stop = child ? '停止此代理' : '停止整轮';
  return `<form class="chat-composer cp-wrap" data-composer="${channel}">
    <div class="cp-edge"><div class="cp-editor">
      <label class="chat-sr-only" for="chat-${channel}-draft">${child ? '子代理补充' : '主会话消息'}</label>
      <textarea id="chat-${channel}-draft" data-focus="${channel}-draft" rows="1" aria-describedby="chat-${channel}-hint"></textarea>
      <div class="cp-bar">
        <button type="button" class="cp-control chat-model-entry" data-focus="${channel}-model" ${model}>
          ${icon('cpu', 16)}<span class="cp-label">样例模型</span><span class="cp-detail"></span>${icon('chevron-down', 12)}
        </button>
        <div class="cp-space"></div>
        <span id="chat-${channel}-hint" class="chat-compose-hint"></span>
        <button type="button" class="cp-send" data-action="stop" data-chat-action="stop" data-focus="${channel}-stop" title="${stop}" aria-label="${stop}">${icon('stop', 18)}</button>
        <button type="submit" class="cp-send" data-action="send" data-focus="${channel}-send" title="${send}" aria-label="${send}">${icon('arrow-up', 18)}</button>
      </div>
    </div></div>
    ${child ? '<div id="chat-agent-info" popover aria-label="本次派发信息"></div>' : ''}
  </form>`;
}

/** 输入时只切换可用操作；空草稿永远不通过提交表单触发停止。 */
export function bindComposer(form) {
  const input = form.querySelector('textarea');
  const stop = form.querySelector('[data-action="stop"]');
  const send = form.querySelector('[type="submit"]');
  const hint = form.querySelector('.chat-compose-hint');
  const model = form.querySelector('.chat-model-entry');
  const label = model.querySelector('.cp-label');
  const effort = model.querySelector('.cp-detail');
  const info = form.querySelector('[popover]');

  function updateActions() {
    const empty = !input.value.trim();
    send.disabled = empty || input.readOnly;
    send.hidden = input.readOnly || empty && !stop.hidden;
  }
  input.addEventListener('input', updateActions);

  function sync(state, agent) {
    input.readOnly = Boolean(agent && !canReceive(state, agent.id));
    stop.hidden = agent ? !canStop(state, agent.id) : !state.running;
    updateActions();
    if (!agent) {
      input.placeholder = state.pending.length ? '补充主会话，确认处理后发送…' : '继续补充主会话…';
      hint.textContent = '回车发送 · Shift + Enter 换行';
      return;
    }
    const stopping = isActive(agent) && stoppingByOwner(state, agent.id);
    const status = stopping ? 'stopping' : agentStatus(state, agent);
    const text = agent.start === null ? '未启动' : statusLabels[status];
    const elapsed = agent.start === null ? '' : durationLabel((agent.end ?? state.clock) - agent.start);
    const parent = state.agents.get(agent.parentId);
    input.placeholder = !input.readOnly ? `补充给${agent.name}…` : stopping ? '正在停止，暂不接收补充' :
      isActive(agent) ? '请先在主会话处理确认' : '任务已结束，只读';
    label.textContent = agent.model;
    effort.textContent = `思考：${agent.effort}`;
    model.title = `查看本次派发信息：${agent.model} · 思考等级${agent.effort}`;
    hint.dataset.status = status;
    hint.innerHTML = `${text}${elapsed ? `<span> · ${elapsed}</span>` : ''}`;
    info.innerHTML = `<dl><dt>模型</dt><dd>${esc(agent.model)}</dd><dt>思考等级</dt><dd>${esc(agent.effort)}</dd>
      <dt>状态</dt><dd>${text}${elapsed ? ` · ${elapsed}` : ''}</dd>
      <dt>派发者</dt><dd>${esc(parent?.name ?? '主代理')}</dd>
      ${parent && !agent.ownerId ? '<dt>作业归属</dt><dd>已移交主会话</dd>' : ''}</dl>`;
  }
  return { input, sync };
}
