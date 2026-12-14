/**
 * omp-bot S1 V3 悬浮概览卡（含运行中子代理 / 旁路快问 / 产物）、右侧抽屉（含 /btw 抽屉与子代理详情）与辅助页面渲染模块
 */
window.OmpPanelViews = {
  escapeHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  },

  formatInlineMd(str) {
    return this.escapeHtml(str)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  },

  /* 对齐 IMG4 / IMG5：右上悬浮「概览」浮卡——集中展示 概览 + 运行中子代理 + 旁路快问 + 会话产物 */
  renderFloatingOverview(state, DATA, runtime) {
    const subs = runtime && runtime.subagents && runtime.subagents.length ? runtime.subagents : DATA.subagents;
    return `
      <div class="overview-section">
        <div class="overview-title">
          <span>概览</span>
          <button class="icon-btn sm" id="closeOverviewBtn" title="收起浮卡">✕</button>
        </div>
        <button class="overview-item" data-ov-tab="review">
          <span class="ov-ico">±</span>
          <span>变更审查</span>
          <span class="diff-stat mono"><em class="add">+42</em> <em class="del">-12</em></span>
        </button>
        <button class="overview-item" data-ov-tab="editor">
          <span class="ov-ico">✎</span>
          <span>文件微调</span>
          <span class="faint mono">3 文件</span>
        </button>
        <button class="overview-item" data-ov-tab="terminal">
          <span class="ov-ico">&gt;_</span>
          <span>开发终端</span>
          <span class="faint mono">pwsh</span>
        </button>
        <button class="overview-item" id="ovGoCapBtn">
          <span class="ov-ico">❖</span>
          <span>扩展与能力</span>
          <span class="faint" style="margin-left:auto">›</span>
        </button>
      </div>

      <div class="overview-section">
        <div class="overview-subhead">
          <span>子代理</span>
          <span class="mono">${subs.length}</span>
        </div>
        ${subs
          .map(
            (sub) => `
          <button class="overview-item" data-ov-subagent="${sub.id}">
            ${
              sub.status === "running"
                ? `<span class="sub-dots-anim" aria-hidden="true"><span></span><span></span><span></span><span></span></span>`
                : `<span class="sub-done-check">✓</span>`
            }
            <span class="ov-ellipsis">${this.escapeHtml(sub.name)}</span>
          </button>`,
          )
          .join("")}
      </div>

      <div class="overview-section">
        <div class="overview-subhead">
          <span>旁路快问（/btw）</span>
          <span class="mono">${state.sideQuestions.length}</span>
        </div>
        ${state.sideQuestions
          .map(
            (sq) => `
          <button class="overview-item" data-ov-btw="${sq.id}">
            <span class="ov-ico">💬</span>
            <span class="ov-ellipsis">${sq.title}</span>
          </button>`,
          )
          .join("")}
      </div>

      <div class="overview-section">
        <div class="overview-subhead">
          <span>会话产物</span>
          <span class="mono">${DATA.artifacts.length}</span>
        </div>
        ${DATA.artifacts
          .map(
            (art) => `
          <button class="overview-item" data-ov-artifact="${art.id}">
            <span class="ov-ico">📄</span>
            <span class="ov-ellipsis">${art.title}</span>
          </button>`,
          )
          .join("")}
      </div>`;
  },

  /* 对齐 IMG3 右侧抽屉：/btw 旁路快问专属标签页（含原对话锚点 + 独立追问输入区） */
  renderDockBtw(state) {
    const sq = state.sideQuestions.find((q) => q.id === state.activeBtwId) || state.sideQuestions[0];
    if (!sq) {
      return `<div class="dock-scroll"><div class="dim">在左侧输入区键入 <code>/btw 问题</code> 回车，即可在此抽屉展开不打断主线的旁路快问。</div></div>`;
    }
    return `
      <div class="dock-toolbar">
        <span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">旁路快问：${this.escapeHtml(sq.title)}</span>
        <div style="display:flex;gap:4px">
          <button class="icon-btn sm" id="newBtwHintBtn" title="如何在主输入区发起新旁路快问">＋</button>
          <button class="icon-btn sm" id="deleteBtwBtn" title="移除此旁路快问">🗑</button>
        </div>
      </div>
      <div class="dock-scroll btw-drawer-body">
        <div class="btw-origin-bubble">
          <div class="btw-origin-meta">
            <span>↳ 发起于「${this.escapeHtml(sq.sourceTurn)}」</span>
            <button class="inline-link" id="jumpBtwOriginBtn">查看原位置</button>
          </div>
          <div class="btw-q-text">${this.escapeHtml(sq.question)}</div>
        </div>
        <div class="btw-answer-prose assistant-prose">
          <div class="assistant-head" style="margin-bottom:6px"><span class="pi-avatar">π</span><span>omp-bot · 旁路独立回答（不写入主对话上下文）</span></div>
          <p id="btwAnswerBody">${this.formatInlineMd(sq.answer)}${sq.streaming ? `<span class="stream-caret"></span>` : ""}</p>
        </div>
        ${(sq.followUps || [])
          .map(
            (f, idx) => `
          <div class="btw-origin-bubble" style="align-self:flex-end">
            <div class="btw-q-text">${this.escapeHtml(f.q)}</div>
          </div>
          <div class="btw-answer-prose"><p data-btw-follow="${idx}">${this.formatInlineMd(f.a)}${f.streaming ? `<span class="stream-caret"></span>` : ""}</p></div>`,
          )
          .join("")}
      </div>
      <div class="btw-drawer-composer">
        <div class="composer-shell">
          <div class="composer-inner" style="padding:8px 10px">
            <textarea class="composer-input" id="btwFollowUpInput" style="min-height:30px" placeholder="继续追问此旁路问题（不影响主会话上下文）…"></textarea>
            <div class="composer-bar">
              <span class="faint mono" style="font-size:11px">独立旁路上下文</span>
              <button class="send-prism-btn" style="width:26px;height:26px;font-size:12px" id="sendBtwFollowUpBtn">↑</button>
            </div>
          </div>
        </div>
      </div>`;
  },

  /* 子代理实时详情抽屉（点击悬浮概览卡或聊天内联子代理打开） */
  renderDockSubagent(state, DATA, runtime) {
    const subs = runtime && runtime.subagents && runtime.subagents.length ? runtime.subagents : DATA.subagents;
    const sub = subs.find((s) => s.id === state.activeSubagentId) || subs[0];
    return `
      <div class="dock-toolbar">
        <div style="display:flex;align-items:center;gap:7px;min-width:0">
          ${
            sub.status === "running"
              ? `<span class="sub-dots-anim"><span></span><span></span><span></span><span></span></span>`
              : `<span class="sub-done-check">✓</span>`
          }
          <strong style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${this.escapeHtml(sub.name)}</strong>
        </div>
        <span class="wt-chip mono">${this.escapeHtml(sub.model)}</span>
      </div>
      <div class="dock-scroll">
        <div class="card" style="padding:10px 12px;font-size:12px">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px">
            <span class="dim">${this.escapeHtml(sub.role)}</span>
            <span class="mono faint">${this.escapeHtml(sub.tokens)} · ${this.escapeHtml(sub.elapsed)}</span>
          </div>
          <div>${this.escapeHtml(sub.summary)}</div>
        </div>
        <div class="terminal-box" style="border-radius:10px;border:1px solid var(--rule);flex:0 0 auto">
          <div class="term-dim" style="margin-bottom:6px">实时子代理执行流与 IRC 回执：</div>
          ${sub.log.map((line) => `<div>${this.escapeHtml(line)}</div>`).join("")}
          ${sub.status === "running" ? `<div><span class="stream-caret"></span></div>` : ""}
        </div>
        <div class="dim" style="font-size:11.5px">其他子代理：</div>
        ${subs
          .map(
            (item) => `
          <button class="card-row" style="width:100%;text-align:left;padding:8px 10px;border:1px solid var(--rule);border-radius:8px;background:var(--bg-elev)" data-switch-subagent="${item.id}">
            <span>${this.escapeHtml(item.name)}</span>
            <span class="wt-chip mono">${item.status === "running" ? "运行中" : "已完成"}</span>
          </button>`,
          )
          .join("")}
      </div>`;
  },

  renderEventsCatalog(DATA) {
    return `
      <div class="page-scroll">
        <div class="page-wrap" style="max-width:860px">
          <div class="page-head">
            <div>
              <h2 class="page-title">v19.6.0 全量事件与能力对齐图鉴</h2>
              <div class="dim">逐项核对 <code>AgentSessionEvent</code>、<code>AgentEvent</code>、<code>AssistantMessageEvent</code> 与 <code>ExtensionUIContext</code> 源码定义；点击任意条目直达实景 Case。</div>
            </div>
            <button class="btn btn-prism" id="jumpLiveStreamBtn">▶ 回到主会话演播</button>
          </div>
          ${DATA.eventCatalog
            .map(
              (sec) => `
            <div class="card">
              <div style="font-weight:600;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center">
                <span>${sec.group}</span>
                <span class="wt-chip mono">${sec.items.length} 项</span>
              </div>
              ${sec.items
                .map(
                  (it) => `
                <div class="card-row">
                  <div style="min-width:0">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <code class="mono" style="color:var(--prism-cyan-ink);font-size:12px">${it.name}</code>
                      <span class="wt-chip ${it.scope.includes("首批") ? "scope-b1" : it.scope.includes("收口") ? "scope-b2" : ""}">${it.scope}</span>
                    </div>
                    <div class="dim" style="font-size:12px;margin-top:3px">${it.ui}</div>
                  </div>
                  <button class="micro-btn" data-jump-demo-sess="${it.demoSess}">查看实景 →</button>
                </div>`,
                )
                .join("")}
            </div>`,
            )
            .join("")}
        </div>
      </div>`;
  },

  renderSchedulePage(DATA) {
    return `
      <div class="page-scroll">
        <div class="page-wrap">
          <div class="page-head">
            <div>
              <h2 class="page-title">定时任务（/schedule）</h2>
              <div class="dim">复用 OMP 原生 <code>PromptScheduler</code> JSONL 快照；<strong>等待期由 Node 控制面托管（占 0 个计算内核）</strong>，仅在 <code>dueAt</code> 到点瞬间拉起对应会话投递。</div>
            </div>
            <button class="btn btn-prism" id="newScheduleBtn">＋ 新建定时提示</button>
          </div>
          <div class="card">
            ${DATA.schedules
              .map(
                (s) => `
              <div class="card-row">
                <div>
                  <div style="font-weight:500">${s.title}</div>
                  <div class="dim" style="font-size:12px">${s.session} · <span class="mono">${s.trigger}</span></div>
                </div>
                <span class="wt-chip mono">${s.state}</span>
              </div>`,
              )
              .join("")}
          </div>
        </div>
      </div>`;
  },

  renderCapabilitiesPage(DATA) {
    return `
      <div class="page-scroll">
        <div class="page-wrap">
          <div class="page-head">
            <div>
              <h2 class="page-title">扩展与能力</h2>
              <div class="dim">与外部终端共用 <span class="mono">~/.omp/agent/</span> 下的 MCP、技能与扩展；无状态 MCP 自动启用原生 <code>mcp.shared=true</code>（空闲 5 分钟自动停止）。</div>
            </div>
            <button class="btn btn-prism" id="addMcpBtn">＋ 挂载 MCP 服务器</button>
          </div>
          <div class="card">
            ${DATA.mcpServers
              .map(
                (m) => `
              <div class="card-row">
                <div>
                  <div style="font-weight:500">${m.name} <span class="wt-chip mono">${m.transport}</span> ${m.shared ? `<span class="wt-chip mono">mcp.shared</span>` : ""}</div>
                  <div class="dim" style="font-size:12px">${m.auth} · ${m.tools} 个工具</div>
                </div>
                <button class="btn">${m.enabled ? "已启用" : "去 OAuth 授权"}</button>
              </div>`,
              )
              .join("")}
          </div>
          <div class="card dim" style="font-size:12px">
            <strong>能力划界（S1-05）：</strong>第三方扩展纯终端 <code>ctx.ui.custom()</code> 与 <code>/record</code> 划出桌面验收；其余 95 条内置命令核心功能按 S1 首批与收口全图形化靠齐。
          </div>
        </div>
      </div>`;
  },

  renderDockReview(state, DATA) {
    const view = DATA.reviewViews[state.reviewView];
    return `
      <div class="dock-toolbar">
        <div style="display:flex;align-items:center;gap:6px">
          <select class="chip-select" id="reviewViewSel">
            <option value="uncommitted" ${state.reviewView === "uncommitted" ? "selected" : ""}>未提交（Git 工作区）</option>
            <option value="branch" ${state.reviewView === "branch" ? "selected" : ""}>分支（相对 main）</option>
            <option value="session" ${state.reviewView === "session" ? "selected" : ""}>会话改动（按轮次）</option>
          </select>
          <span class="diff-stat mono"><em class="add">+42</em> <em class="del">-12</em></span>
        </div>
        ${view.allowGitWrite ? `<button class="btn btn-prism" id="gitCommitBtn">一键提交</button>` : `<span class="wt-chip">只读审查视图</span>`}
      </div>
      <div class="dock-scroll">
        <div class="dim" style="font-size:11.5px">${view.desc}</div>
        ${
          state.reviewView === "session" && state.turnFilterActive
            ? `<div class="card" style="padding:9px 11px;display:flex;justify-content:space-between;align-items:center;gap:8px;border-color:rgba(147,98,244,0.5)">
                <div style="font-size:12px"><strong>仅看第 1 轮改动：</strong><span class="dim">${view.turnFilter.promptExcerpt}</span></div>
                <button class="micro-btn" id="clearTurnFilterBtn">清除过滤</button>
              </div>`
            : ""
        }
        ${view.files
          .map(
            (f) => `
          <div class="diff-card">
            <div class="diff-card-head">
              <span class="mono" style="font-weight:500">${f.path}</span>
              <div style="display:flex;align-items:center;gap:5px">
                <span class="diff-stat mono"><em class="add">+${f.add}</em> <em class="del">-${f.del}</em></span>
                <button class="micro-btn" data-edit-file="${f.path}">微调</button>
                ${view.allowGitWrite ? `<button class="micro-btn" data-stage-file="${f.path}">${f.staged ? "取消暂存" : "暂存"}</button><button class="micro-btn" data-discard-file="${f.path}">丢弃</button>` : ""}
              </div>
            </div>
            <div class="diff-lines">
              ${f.lines
                .map(
                  (l) =>
                    `<div class="diff-line ${l.t}"><span class="ln">${l.ln}</span><span>${l.t === "add" ? "+" : l.t === "del" ? "-" : " "}</span><span>${this.escapeHtml(l.c)}</span></div>`,
                )
                .join("")}
            </div>
          </div>`,
          )
          .join("")}
      </div>`;
  },

  renderDockEditor(state) {
    return `
      <div class="dock-toolbar">
        <span class="mono" style="font-size:12px">${state.editorFile}</span>
        <div style="display:flex;gap:6px">
          <button class="micro-btn" id="backToDiffBtn">切回差异</button>
          <button class="btn btn-prism" id="saveFileBtn">保存 (Ctrl+S)</button>
        </div>
      </div>
      <textarea class="editor-area" id="codeEditorArea">${this.escapeHtml(state.editorContent)}</textarea>`;
  },

  renderDockTerminal() {
    return `
      <div class="dock-toolbar">
        <span class="mono" style="font-size:12px">PowerShell · D:\\workspace\\omp-bot</span>
        <span class="wt-chip">普通开发终端</span>
      </div>
      <div class="terminal-box">
        <div class="term-dim">Windows PowerShell — omp-bot 内置开发终端（用于测试 / 构建 / Git，独立于会话执行）</div>
        <br/>
        <div><span class="term-prompt">PS D:\\workspace\\omp-bot&gt;</span> pnpm --filter @omp-bot/daemon test session-lock</div>
        <div class="term-ok"> ✓ src/daemon/__tests__/session-lock.test.ts (6 tests) 184ms</div>
        <div class="term-ok">   ✓ Windows FileLock 独占写锁严格互斥</div>
        <div class="term-ok">   ✓ 异常锁状态 fail-closed 降级只读</div>
        <div class="term-ok">   ✓ TerminateProcess 强杀后 0ms 自动释放并续写合法 JSONL</div>
        <br/>
        <div><span class="term-prompt">PS D:\\workspace\\omp-bot&gt;</span> git status -sb</div>
        <div>## dev...origin/dev</div>
        <div>M  src/daemon/session-lock.ts</div>
        <div> M src/worker/artifact-spiller.ts</div>
        <br/>
        <div><span class="term-prompt">PS D:\\workspace\\omp-bot&gt;</span> <span style="color:#f84fcc">█</span></div>
      </div>`;
  },

  renderDockPlan(state, DATA) {
    return `
      <div class="dock-toolbar">
        <span style="font-weight:500">计划审阅（local://PLAN.md）</span>
        <button class="btn btn-prism" id="approvePlanFromDockBtn">实施此计划</button>
      </div>
      <div class="dock-scroll">
        ${DATA.planBlocks
          .map(
            (b) => `
          <div class="plan-block">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <strong style="font-size:12.5px">${b.title}</strong>
              <button class="micro-btn" data-add-note="${b.id}">＋ 批注</button>
            </div>
            <div class="dim" style="font-size:12px">${b.body}</div>
            ${state.planNotes[b.id] ? `<div class="plan-note">${state.planNotes[b.id]}</div>` : ""}
          </div>`,
          )
          .join("")}
      </div>`;
  },
};
