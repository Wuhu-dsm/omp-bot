/** M3-S4 自主模式与全局控制交互原型（终版：极简胶囊+点击详情 + 会话顶部暂停 NoticeBar + 概览定时 + 内联 /指令）。 */
const ICONS = {
  goal: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M10 2h4"/></svg>`,
  'guided-goal': `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>`,
  precise: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg>`,
  plan: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>`,
  schedule: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
  pause: `<svg viewBox="0 0 18 18" width="13" height="13" fill="currentColor"><rect x="4" y="3.5" width="3.4" height="11" rx="1"/><rect x="10.6" y="3.5" width="3.4" height="11" rx="1"/></svg>`,
  play: `<svg viewBox="0 0 18 18" width="13" height="13" fill="currentColor"><path d="M5.5 3.6a.9.9 0 0 1 1.35-.78l7.9 4.9a.9.9 0 0 1 0 1.56l-7.9 4.9a.9.9 0 0 1-1.35-.78V3.6Z"/></svg>`,
};

const CMD_META = {
  goal: { label: '目标' },
  'guided-goal': { label: '引导目标' },
  precise: { label: '精准' },
  plan: { label: '计划' },
  schedule: { label: '定时' },
};

const state = {
  scene: 'goal',
  theme: 'dark',
  overviewOpen: false,
  modePopoverOpen: true,
  dropConfirming: false,
  running: true,
  paused: false,
  mode: 'goal', // 'off' | 'goal' | 'goal-paused' | 'guided' | 'precise' | 'plan'
  goalTurns: 3,
  goalTokens: '42.8k',
  goalBudget: '200k',
  draftCmd: null,
  schedules: [
    { id: 1, clock: '14:30', countdown: '28 分钟后', text: '运行全量集成测试并整理失败项回归报告', wake: true },
    { id: 2, clock: '限额重置后', countdown: '预计 16:05 (+30s)', text: '继续重构支付回调重试队列并补充基准测试', wake: true },
  ],
};

const els = {
  html: document.documentElement,
  pauseNoticeBar: document.getElementById('pauseNoticeBar'),
  chatStream: document.getElementById('chatStream'),
  composerSlashChip: document.getElementById('composerSlashChip'),
  composerInput: document.getElementById('composerInput'),
  modePill: document.getElementById('modePill'),
  modePillIcon: document.getElementById('modePillIcon'),
  modePillLabel: document.getElementById('modePillLabel'),
  modePopover: document.getElementById('modePopover'),
  pauseBtn: document.getElementById('pauseBtn'),
  sendBtn: document.getElementById('sendBtn'),
  overviewPane: document.getElementById('overviewPane'),
  overviewToggle: document.getElementById('overviewToggle'),
  ovScheduleSection: document.getElementById('ovScheduleSection'),
  ovScheduleCount: document.getElementById('ovScheduleCount'),
  ovScheduleList: document.getElementById('ovScheduleList'),
  themeToggle: document.getElementById('themeToggle'),
  sbDot: document.getElementById('sbDot'),
  statusModeText: document.getElementById('statusModeText'),
  statusAlarmText: document.getElementById('statusAlarmText'),
};

const SCENES = {
  goal: {
    mode: 'goal',
    running: true,
    paused: false,
    overviewOpen: false,
    modePopoverOpen: true,
    draftCmd: null,
    input: '',
    placeholder: '补充目标约束或阶段意见…',
    messages: [
      { role: 'user', cmd: 'goal', text: '补齐支付回调幂等校验与单元测试，直至全部用例通过' },
      {
        role: 'assistant',
        tool: '已执行 4 项工具 · 用时 12 秒 ›',
        body: '已完成幂等键表结构设计与并发重放单测，当前正在补齐超窗过期清理与边界用例。对话区与输入器上方均不叠加额外卡片，全部目标状态集中在底栏胶囊，点击即可查看目标全文与暂停/放弃操作。',
      },
    ],
  },
  precise: {
    mode: 'precise',
    running: true,
    paused: false,
    overviewOpen: false,
    modePopoverOpen: false,
    draftCmd: null,
    input: '',
    placeholder: '描述你的任务…',
    messages: [
      { role: 'user', cmd: 'precise', text: '检查支付状态机在退款并发时是否存在竞态并补齐测试' },
      {
        role: 'assistant',
        tool: '已执行 3 项工具 · 裁判复核通过 ›',
        body: '已定位并发退款下的二次扣减窗口，并补充了数据库唯一约束与回归单测。精准模式与目标模式互斥，直接在底栏同一胶囊处展示。',
      },
    ],
  },
  slash: {
    mode: 'off',
    running: false,
    paused: false,
    overviewOpen: false,
    modePopoverOpen: false,
    draftCmd: 'plan',
    input: '为多租户配额限流模块设计改造方案并列出风险清单',
    placeholder: '继续描述任务内容…',
    messages: [
      { role: 'user', cmd: 'goal', text: '完成结算中心对账脚本与全量回归验收' },
      {
        role: 'assistant',
        tool: '已执行 6 项工具 · 用时 38 秒 ›',
        body: '对账脚本与 18 项回归用例均已通过，已自动退出目标模式。输入框和用户气泡均统一将 `/plan`、`/goal`、`/precise`、`/schedule` 渲染为图标 + 加粗指令样式。',
      },
    ],
  },
  pause: {
    mode: 'goal',
    running: true,
    paused: true,
    overviewOpen: false,
    modePopoverOpen: false,
    draftCmd: null,
    input: '',
    placeholder: '当前会话已全局暂停，点击右侧「▶」继续运行…',
    messages: [
      { role: 'user', cmd: 'goal', text: '补齐支付回调幂等校验与单元测试，直至全部用例通过' },
      {
        role: 'assistant',
        tool: '已执行 4 项工具 · 等待恢复 ›',
        body: '已完成幂等键表结构设计与并发重放单测，下一步将补齐超窗过期清理测试。',
      },
    ],
  },
  schedule: {
    mode: 'off',
    running: false,
    paused: false,
    overviewOpen: true,
    modePopoverOpen: false,
    draftCmd: 'schedule',
    input: '30m 运行全量集成测试并整理失败项回归报告',
    placeholder: '输入时间与提示词…',
    messages: [
      { role: 'user', cmd: 'schedule', text: '30m 运行全量集成测试并整理失败项回归报告' },
      {
        role: 'assistant',
        body: '已登记定时任务 #1，将于今天 14:30 自动派发（支持跨休眠唤醒）。可在右侧「概览 · 定时任务」中随时查看、立即发送或取消。',
      },
    ],
  },
};

function renderSlashToken(cmd) {
  const meta = CMD_META[cmd];
  if (!meta) return '';
  return `<span class="slash-token" data-cmd="${cmd}">${ICONS[cmd]}<span>${meta.label}</span></span>`;
}

function applyScene(name) {
  const cfg = SCENES[name];
  if (!cfg) return;
  state.scene = name;
  state.mode = cfg.mode;
  state.running = cfg.running;
  state.paused = cfg.paused;
  state.dropConfirming = false;
  state.modePopoverOpen = Boolean(cfg.modePopoverOpen);
  state.overviewOpen = cfg.overviewOpen;
  state.draftCmd = cfg.draftCmd;
  els.composerInput.value = cfg.input;
  els.composerInput.placeholder = cfg.placeholder;
  render();
}

function renderStream() {
  const cfg = SCENES[state.scene];
  els.chatStream.innerHTML = cfg.messages.map(m => {
    if (m.role === 'user') {
      const prefix = m.cmd ? renderSlashToken(m.cmd) : '';
      return `<div class="msg-user">${prefix}<span>${escapeHtml(m.text)}</span></div>`;
    }
    return `<div class="msg-assistant">
      ${m.tool ? `<div class="tool-line"><span class="tool-dot"></span><span>${escapeHtml(m.tool)}</span></div>` : ''}
      <p>${escapeHtml(m.body)}</p>
    </div>`;
  }).join('');
}

function renderComposer() {
  // 会话顶部暂停 NoticeBar（唯一暂停横幅，不占对话流与输入器上方）
  els.pauseNoticeBar.hidden = !state.paused;

  // 输入框内联 /指令徽标
  if (state.draftCmd && CMD_META[state.draftCmd]) {
    els.composerSlashChip.hidden = false;
    els.composerSlashChip.dataset.cmd = state.draftCmd;
    els.composerSlashChip.innerHTML = `${ICONS[state.draftCmd]}<span>${CMD_META[state.draftCmd].label}</span><button type="button" class="slash-chip-x" data-action="clear-cmd" title="移除指令">×</button>`;
  } else {
    els.composerSlashChip.hidden = true;
    els.composerSlashChip.innerHTML = '';
  }

  // 单一互斥模式胶囊：目标展示 运行状态 + 跑了几轮 + 用了多少词元
  els.modePill.dataset.modeKind = state.mode;
  if (state.mode === 'goal') {
    els.modePillIcon.innerHTML = ICONS.goal;
    els.modePillLabel.textContent = `目标中 · ${state.goalTurns}轮 · ${state.goalTokens}`;
  } else if (state.mode === 'goal-paused') {
    els.modePillIcon.innerHTML = ICONS.goal;
    els.modePillLabel.textContent = `目标暂停 · ${state.goalTurns}轮 · ${state.goalTokens}`;
  } else if (state.mode === 'guided') {
    els.modePillIcon.innerHTML = ICONS['guided-goal'];
    els.modePillLabel.textContent = '引导目标 · 访谈中';
  } else if (state.mode === 'precise') {
    els.modePillIcon.innerHTML = ICONS.precise;
    els.modePillLabel.textContent = '精准';
  } else if (state.mode === 'plan') {
    els.modePillIcon.innerHTML = ICONS.plan;
    els.modePillLabel.textContent = '计划';
  } else {
    els.modePillIcon.innerHTML = ICONS.goal;
    els.modePillLabel.textContent = '目标';
  }

  // 点击胶囊弹出的具体详情与操作浮层
  if (state.modePopoverOpen) {
    els.modePopover.hidden = false;
    if (state.mode === 'goal' || state.mode === 'goal-paused') {
      const paused = state.mode === 'goal-paused';
      els.modePopover.innerHTML = `
        <div class="mp-head">
          <strong>目标自治详情</strong>
          <span class="mp-state-pill ${paused ? 'paused' : ''}">${paused ? '已暂停' : '运行中'}</span>
        </div>
        <div class="mp-objective">补齐支付回调幂等校验与单元测试，直至全部用例通过</div>
        <div class="mp-metrics">
          <div class="mp-metric"><span>已执行轮次</span><strong>第 ${state.goalTurns} 轮</strong></div>
          <div class="mp-metric"><span>词元消耗 / 预算</span><strong>${state.goalTokens} / ${state.goalBudget}</strong></div>
        </div>
        <div class="mp-bar"><div class="mp-bar-fill" style="width:21%"></div></div>
        <div class="mp-actions">
          <button type="button" class="mp-btn" data-action="toggle-goal-pause">${paused ? '继续目标' : '暂停目标'}</button>
          ${state.dropConfirming
            ? `<button type="button" class="mp-btn danger" data-action="confirm-drop">确认放弃</button>`
            : `<button type="button" class="mp-btn danger" data-action="ask-drop">放弃目标</button>`}
        </div>`;
    } else if (state.mode === 'precise') {
      els.modePopover.innerHTML = `
        <div class="mp-head">
          <strong>精准模式</strong>
          <span class="mp-state-pill precise">已激活</span>
        </div>
        <div class="mp-objective">由裁判模型在每轮结束前自动复核是否完全达成要求，单轮最多自动纠偏 3 次。</div>
        <div class="mp-actions">
          <button type="button" class="mp-btn" data-action="start-goal">切至目标模式</button>
          <button type="button" class="mp-btn danger" data-action="exit-mode">退出精准</button>
        </div>`;
    } else {
      els.modePopover.innerHTML = `
        <div class="gp-head">
          <strong>自主运行模式（互斥）</strong>
          <small>目标 / 精准 / 计划 三者互斥，切换自动退出旧模式</small>
        </div>
        <button type="button" class="gp-item" data-action="start-goal">
          <span>开启目标模式</span><small>持续推进并自动续跑（/goal）</small>
        </button>
        <button type="button" class="gp-item" data-action="start-guided">
          <span>开启引导目标（先访谈）</span><small>先澄清验收标准，再创建正式目标（/guided-goal）</small>
        </button>
        <button type="button" class="gp-item" data-action="start-precise">
          <span>开启精准模式</span><small>裁判模型自动复核纠偏，最多 3 次（/precise）</small>
        </button>`;
    }
  } else {
    els.modePopover.hidden = true;
  }

  // 独立全局暂停/继续按钮（位于停止按钮旁）
  const showPause = state.running || state.paused;
  els.pauseBtn.hidden = !showPause;
  els.pauseBtn.dataset.paused = String(state.paused);
  els.pauseBtn.title = state.paused ? '继续运行（释放全局暂停）' : '全局暂停（完成当前步骤后冻结）';
  els.pauseBtn.setAttribute('aria-label', state.paused ? '继续运行' : '全局暂停');
  els.pauseBtn.innerHTML = state.paused ? ICONS.play : ICONS.pause;

  const stopping = state.running && !els.composerInput.value.trim();
  els.sendBtn.dataset.action = stopping ? 'stop' : 'send';
  els.sendBtn.textContent = stopping ? '■' : '↑';
  els.sendBtn.title = stopping ? '立即停止当前轮次' : '发送';
}

function renderOverview() {
  els.overviewPane.hidden = !state.overviewOpen;
  els.overviewToggle.classList.toggle('is-active', state.overviewOpen);
  els.ovScheduleSection.hidden = state.schedules.length === 0;
  els.ovScheduleCount.textContent = String(state.schedules.length);
  els.ovScheduleList.innerHTML = state.schedules.map(item => `
    <li class="ov-schedule-item">
      <div class="ov-schedule-top">
        <span class="ov-schedule-time">⏱ ${escapeHtml(item.clock)} ${item.wake ? '<span class="ov-wake-tag">跨休眠</span>' : ''}</span>
        <div class="ov-schedule-actions">
          <button type="button" class="ov-mini-btn" data-run-schedule="${item.id}" title="立即发送">立即</button>
          <button type="button" class="ov-mini-btn danger" data-cancel-schedule="${item.id}" title="取消此定时任务">取消</button>
        </div>
      </div>
      <div class="ov-schedule-text" title="${escapeHtml(item.text)}">${escapeHtml(item.text)}</div>
      <div style="font-size:10.5px;color:var(--ink-muted)">${escapeHtml(item.countdown)}</div>
    </li>`).join('');
}

function renderStatus() {
  document.querySelectorAll('.demo-btn').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.scene === state.scene);
  });
  els.sbDot.className = 'sb-dot ' + (
    state.paused ? 'is-pause'
    : state.mode === 'goal' ? 'is-goal'
    : state.mode === 'precise' ? 'is-precise'
    : state.mode === 'plan' || state.mode === 'guided' ? 'is-plan'
    : ''
  );
  const modeLabel = state.paused ? '已全局暂停'
    : state.mode === 'goal' ? `目标自治（${state.goalTurns}轮 · ${state.goalTokens}）`
    : state.mode === 'goal-paused' ? '目标自治（已暂停）'
    : state.mode === 'guided' ? '引导目标（访谈中）'
    : state.mode === 'precise' ? '精准模式'
    : state.mode === 'plan' ? '计划模式'
    : '常规';
  els.statusModeText.textContent = `模式：${modeLabel}`;
  els.statusAlarmText.textContent = state.schedules.length
    ? `跨休眠定时：${state.schedules.length} 项待触发（最近 ${state.schedules[0].clock}）`
    : '无待触发定时任务';
}

function render() {
  els.html.dataset.theme = state.theme;
  els.themeToggle.textContent = state.theme === 'dark' ? '亮色主题' : '暗色主题';
  renderStream();
  renderComposer();
  renderOverview();
  renderStatus();
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

document.querySelectorAll('.demo-btn').forEach(btn => {
  btn.addEventListener('click', () => applyScene(btn.dataset.scene));
});
els.themeToggle.addEventListener('click', () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  render();
});
els.overviewToggle.addEventListener('click', () => {
  state.overviewOpen = !state.overviewOpen;
  render();
});
els.modePill.addEventListener('click', () => {
  state.modePopoverOpen = !state.modePopoverOpen;
  state.dropConfirming = false;
  render();
});
els.pauseBtn.addEventListener('click', () => {
  state.paused = !state.paused;
  render();
});

els.composerInput.addEventListener('input', () => {
  if (!state.draftCmd) {
    const match = els.composerInput.value.match(/^\/(goal|guided-goal|precise|plan|schedule)\s+(.*)$/s);
    if (match) {
      state.draftCmd = match[1];
      els.composerInput.value = match[2];
    }
  }
  renderComposer();
});
els.composerInput.addEventListener('keydown', event => {
  if (event.key === 'Backspace' && state.draftCmd && els.composerInput.selectionStart === 0 && els.composerInput.selectionEnd === 0) {
    event.preventDefault();
    state.draftCmd = null;
    renderComposer();
  }
});

document.addEventListener('click', event => {
  const btn = event.target.closest('button');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'toggle-goal-pause') {
    state.mode = state.mode === 'goal' ? 'goal-paused' : 'goal';
    render();
  } else if (action === 'ask-drop') {
    state.dropConfirming = true;
    render();
  } else if (action === 'confirm-drop' || action === 'exit-mode') {
    state.mode = 'off';
    state.dropConfirming = false;
    state.modePopoverOpen = false;
    render();
  } else if (action === 'clear-cmd') {
    state.draftCmd = null;
    renderComposer();
  } else if (action === 'start-goal') {
    state.modePopoverOpen = false;
    applyScene('goal');
  } else if (action === 'start-guided') {
    state.modePopoverOpen = false;
    state.mode = 'guided';
    render();
  } else if (action === 'start-precise') {
    state.modePopoverOpen = false;
    applyScene('precise');
  } else if (btn.dataset.cancelSchedule || btn.dataset.runSchedule) {
    const id = Number(btn.dataset.cancelSchedule || btn.dataset.runSchedule);
    state.schedules = state.schedules.filter(item => item.id !== id);
    render();
  }
});

const params = new URLSearchParams(location.search);
if (params.get('theme') === 'light') state.theme = 'light';
applyScene(params.get('scene') || 'goal');
if (params.get('popover') === '0') {
  state.modePopoverOpen = false;
  render();
}
