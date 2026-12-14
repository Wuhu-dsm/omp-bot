/**
 * omp-bot S1 动态流式聊天视图与锁定停驻区（Pinned Dock）渲染模块
 */
window.OmpChatViews = {
  esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  },

  formatRichText(str) {
    const raw = String(str ?? "");
    // 支持简单 ```code``` 块与行内 `code` / **bold** / 换行
    const parts = raw.split(/```(\w*)\n([\s\S]*?)```/g);
    let out = "";
    for (let i = 0; i < parts.length; i += 3) {
      const prose = parts[i] || "";
      if (prose) {
        const htmlProse = this.esc(prose)
          .replace(/`([^`]+)`/g, "<code>$1</code>")
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/\n/g, "<br/>");
        out += htmlProse;
      }
      if (i + 2 < parts.length) {
        const code = parts[i + 2] || "";
        out += `<pre class="plan-code-block mono" style="margin:8px 0">${this.esc(code)}</pre>`;
      }
    }
    return out;
  },

  renderWelcome(state, DATA) {
    const proj = DATA.projects.find((p) => p.id === state.newProjectId) || DATA.projects[0];
    const hasConcurrent = proj.runningCount > 0 && state.newLocationMode === "shared";
    const sendKeyHint = state.settings.sendKey === "ctrl_enter" ? "Ctrl+Enter 发送" : "Enter 发送";

    return `
      <div class="welcome-stage" id="welcomeStage">
        <div class="pi-sculpture-stage">
          <canvas id="piHeroCanvas" class="pi-hero-canvas" aria-label="omp-bot 赛博粒子反射 π 标识"></canvas>
          <div class="pi-sculpture-wordmark mono">omp-bot</div>
        </div>

        <div class="new-session-controls">
          <select class="chip-select" id="newProjSel">
            ${DATA.projects.map((p) => `<option value="${p.id}" ${p.id === state.newProjectId ? "selected" : ""}>📁 ${p.name}</option>`).join("")}
          </select>
          <select class="chip-select mono" id="newBranchSel">
            <option value="dev" ${state.newBranch === "dev" ? "selected" : ""}>🌿 dev</option>
            <option value="main" ${state.newBranch === "main" ? "selected" : ""}>🌿 main</option>
            <option value="release/s1" ${state.newBranch === "release/s1" ? "selected" : ""}>🌿 release/s1</option>
          </select>
          <div class="seg-pill">
            <button class="seg-opt ${state.newLocationMode === "shared" ? "active" : ""}" data-loc="shared">在当前目录启动</button>
            <button class="seg-opt ${state.newLocationMode === "worktree" ? "active" : ""}" data-loc="worktree">新建 Git 工作树</button>
          </div>
          <button class="micro-btn" id="welcomeImportBtn">⤓ 从终端导入历史会话</button>
        </div>

        ${
          hasConcurrent
            ? `<div class="shared-warn-bar">
                <div>
                  <strong>共享目录并行提醒（S1-04）：</strong>
                  目录 <span class="mono">${proj.cwd}</span> 已有运行中会话（分支 <span class="mono">${proj.branch}</span>）。并行写同一检出存在覆盖风险，运行期将禁止直接切分支。
                </div>
                <button class="btn" id="switchToWtBtn">改建独立工作树</button>
              </div>`
            : ""
        }

        <div class="composer-wrap" style="width:100%;max-width:720px">
          <div class="composer-shell shimmer-armed">
            <div class="composer-inner">
              <textarea class="composer-input" id="welcomeInput" placeholder="输入开发任务（${sendKeyHint}），@ 引用文件或上下文，键入 / 唤起命令菜单…"></textarea>
              <div class="composer-bar">
                <div class="composer-left">
                  <button class="icon-btn sm" id="welcomeAttachBtn" title="附加文件或上下文">＋</button>
                  <span class="perm-label">自动放行</span>
                </div>
                <div class="composer-right">
                  <span class="ring-pill mono" title="新会话上下文 0 / 200K · 累计 0 tokens · $0.00">
                    <svg class="ring-svg" viewBox="0 0 16 16">
                      <circle class="ring-track" cx="8" cy="8" r="6" />
                      <circle class="ring-prog" cx="8" cy="8" r="6" stroke="var(--prism-violet)" stroke-dasharray="37.70" stroke-dashoffset="36.90" />
                    </svg>
                    <span>0%</span>
                    <span class="ring-sep">·</span>
                    <span class="ring-cost">$0.00</span>
                  </span>
                  <span class="model-meta"><span class="mono">claude-opus-4-7</span> <em class="think-accent">深度思考</em></span>
                  <button class="send-prism-btn" id="welcomeSendBtn" title="发送并按需拉起受管 Worker (${sendKeyHint})">↑</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  renderRuntimeTranscript(state, rt, DATA) {
    if (!rt.blocks.length) {
      return `
        <div class="turn-empty-hint" data-empty-hint="1">
          <span class="pulse-dot prism"></span>
          <span>正在连接受管 Worker 并初始化事件流…</span>
        </div>`;
    }

    const headHtml = this.renderSessionHead(rt);
    const bodyHtml = rt.blocks.map((blk) => this._renderBlock(blk, state, rt, DATA)).join("");
    return `${headHtml}${bodyHtml}`;
  },

  renderSessionHead(rt) {
    return rt.playback === "playing" || rt.playback === "paused" || rt.playback === "blocked"
      ? `<div class="assistant-head live-session-head" data-live-head="1">
           <span class="pi-avatar">π</span>
           <span>omp-bot · <strong class="mono" data-elapsed-el>${rt.elapsedSec}s</strong></span>
           <span class="wt-chip mono" data-stage-el>${this.esc(rt.stageLabel)}</span>
         </div>`
      : `<div class="assistant-head live-session-head" data-live-head="1">
           <span class="pi-avatar">π</span>
           <span>omp-bot · ${rt.playback === "aborted" ? "已人工中止" : "已完成"}</span>
           <span class="wt-chip mono" data-stage-el>${rt.elapsedSec > 0 ? rt.elapsedSec + "s" : "已归档"}</span>
         </div>`;
  },

  renderSingleBlock(blk, state, rt, DATA) {
    return this._renderBlock(blk, state, rt, DATA);
  },

  getBlockSignature(blk, rt) {
    // 只有发生结构状态跃迁（非高频逐字变化）时才重新渲染对应节点，文字增量由 patchDom 原位更新
    if (blk.kind === "thinking") return `thinking:${blk.collapsed ? 1 : 0}:${blk.streaming ? 1 : 0}`;
    if (blk.kind === "tool") return `tool:${blk.spill ? "spill" : "norm"}:${blk.collapsed ? 1 : 0}:${blk.streaming ? 1 : 0}`;
    if (blk.kind === "text") return `text:${blk.streaming ? 1 : 0}`;
    if (blk.kind === "subagents") return `sub:${rt.subagents.map((s) => `${s.id}:${s.status}:${s.log.length}:${s.elapsed}`).join("|")}`;
    if (blk.kind === "agent_pause") return `pause:${blk.resolved ? 1 : 0}`;
    if (blk.kind === "ttsr") return `ttsr:${blk.phase}`;
    if (blk.kind === "retry") return `retry:${blk.phase}`;
    if (blk.kind === "compaction") return `cmp:${blk.phase}`;
    if (blk.kind === "plan_doc") return `plan:${JSON.stringify(rt.sessionId)}`;
    return blk.kind;
  },

  _renderBlock(blk, state, rt, DATA) {
    switch (blk.kind) {
      case "user":
        return `
          <div class="turn-user turn-enter" data-block-id="${blk.id}">
            <div class="user-bubble">
              ${blk.tag ? `<span class="user-tag mono">${this.esc(blk.tag)}</span>` : ""}
              <span>${this.esc(blk.text)}</span>
            </div>
            <div class="turn-actions">
              <button class="micro-btn" data-rewind="${blk.preImport ? "pre-import" : "normal"}">↺ 撤回到此消息前${blk.preImport ? "（禁还原文件）" : ""}</button>
              <button class="micro-btn" data-fork="${blk.turnNum || 1}">⑂ 从此处分叉</button>
            </div>
          </div>`;

      case "thinking": {
        const isOpen = !blk.collapsed;
        return `
          <div class="thinking-box collapsible-card turn-enter ${blk.streaming ? "is-streaming" : ""}" data-block-id="${blk.id}" data-collapsible="thinking" data-open="${isOpen ? "true" : "false"}">
            <button type="button" class="collapsible-head" aria-expanded="${isOpen ? "true" : "false"}">
              <span class="mono" style="color:var(--prism-violet)">✦ ${blk.streaming ? "深度思考中…" : `思考过程（thinking_end · ${blk.durationSec}s）`}</span>
              <span class="faint collapse-hint">${isOpen ? "点击收起" : "点击展开推演"}</span>
            </button>
            <div class="collapsible-body">
              <div class="collapsible-inner">
                <div class="thinking-body dim" data-block-text="${blk.id}">${this.formatRichText(blk.text)}${blk.streaming ? `<span class="stream-caret"></span>` : ""}</div>
              </div>
            </div>
          </div>`;
      }

      case "tool": {
        if (blk.spill) {
          return `
            <div class="artifact-card spill-collapsed turn-enter" data-block-id="${blk.id}">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <span><strong class="mono">${this.esc(blk.name)}</strong> 压测返回 30 MiB 载荷 · <strong>已前置工件化（P3 防 OOM）</strong></span>
                <span class="wt-chip mono">${this.esc(blk.spill.rawBytes)} → ${this.esc(blk.spill.frameBytes)}</span>
              </div>
              <div class="dim mono" style="font-size:11px">${this.esc(blk.spill.sha)} · ${this.esc(blk.spill.preview)}</div>
              <div style="display:flex;gap:6px">
                <button class="micro-btn" data-inspect-artifact="${blk.id}">分页查看前 4 KB</button>
                <button class="micro-btn" data-verify-sha="${blk.id}">校验 SHA-256</button>
              </div>
            </div>`;
        }
        const isOpen = !blk.collapsed;
        const statusPill = blk.streaming
          ? `<span class="tool-live-pill"><span class="pulse-dot cyan"></span><span class="mono">执行中</span></span>`
          : `<span class="sub-done-check" style="width:14px;height:14px;font-size:9px">✓</span>`;
        const outText = blk.outputPartial !== undefined ? blk.outputPartial : blk.outputLines.join("\n");
        return `
          <div class="tool-stream-card collapsible-card turn-enter ${blk.streaming ? "is-streaming" : "is-settled"}" data-block-id="${blk.id}" data-collapsible="tool" data-open="${isOpen ? "true" : "false"}">
            <button type="button" class="tool-card-summary collapsible-head" aria-expanded="${isOpen ? "true" : "false"}">
              ${statusPill}
              <span class="mono tool-badge">${this.esc(blk.name)}</span>
              <span class="tool-intent-txt">${this.esc(blk.intent)}</span>
              ${blk.byteCounter ? `<span class="wt-chip mono byte-pill" data-byte-counter="${blk.id}">${this.esc(blk.byteCounter)}</span>` : ""}
              <span class="faint mono collapse-hint" style="margin-left:auto;font-size:11px">${isOpen ? "收起" : "展开输出"}</span>
            </button>
            <div class="collapsible-body">
              <div class="collapsible-inner">
                <div class="tool-card-body">
                  <div class="tool-args mono dim" data-tool-args="${blk.id}">${this.esc(blk.argsPreview)}</div>
                  <pre class="tool-output-box mono" data-tool-output="${blk.id}">${this.esc(outText)}${blk.streaming ? `<span class="stream-caret"></span>` : ""}</pre>
                </div>
              </div>
            </div>
          </div>`;
      }

      case "image":
        return `
          <div class="image-artifact-card turn-enter" data-block-id="${blk.id}">
            <div class="image-card-head">
              <span class="mono" style="color:var(--prism-cyan-ink);font-weight:600">▣ ${this.esc(blk.title)}</span>
              <span class="wt-chip mono">image_end</span>
            </div>
            <svg viewBox="0 0 420 112" class="bench-chart-svg" role="img" aria-label="投影延迟对比图表">
              <text x="12" y="26" fill="currentColor" font-size="11" opacity="0.72">合批前 10k 事件投影</text>
              <rect x="150" y="14" width="210" height="16" rx="4" fill="rgba(248,79,204,0.35)" stroke="#f84fcc" stroke-width="1"/>
              <text x="368" y="26" fill="currentColor" font-size="11">184.6ms</text>
              <text x="12" y="62" fill="currentColor" font-size="11" opacity="0.72">16ms 帧窗口合批后</text>
              <rect x="150" y="50" width="54" height="16" rx="4" fill="rgba(0,219,228,0.42)" stroke="#00dbe4" stroke-width="1"/>
              <text x="212" y="62" fill="currentColor" font-size="11">46.2ms (3.99x)</text>
              <text x="12" y="96" fill="currentColor" font-size="11" opacity="0.72">受管 Bun 冷启动耗时</text>
              <rect x="150" y="84" width="112" height="16" rx="4" fill="rgba(147,98,244,0.35)" stroke="#9362f4" stroke-width="1"/>
              <text x="270" y="96" fill="currentColor" font-size="11">412ms (&lt;800ms)</text>
            </svg>
            <div class="dim" style="font-size:11.5px">${this.esc(blk.caption)}</div>
          </div>`;

      case "text":
        return `
          <div class="assistant-prose turn-enter" data-block-id="${blk.id}">
            <div data-block-text="${blk.id}">${this.formatRichText(blk.text)}${blk.streaming ? `<span class="stream-caret"></span>` : ""}</div>
          </div>`;

      case "subagents":
        return `
          <div class="subagent-inline-group turn-enter" data-block-id="${blk.id}">
            <div class="subagent-group-head">已启动 ${rt.subagents.length} 个子代理 ▾ <span class="faint" style="font-weight:400;margin-left:6px">（三端日志实时同频，点击查看详情）</span></div>
            ${rt.subagents
              .map(
                (sub) => `
              <button class="subagent-inline-row" data-open-subagent="${sub.id}">
                ${
                  sub.status === "running"
                    ? `<span class="sub-dots-anim" aria-hidden="true"><span></span><span></span><span></span><span></span></span>`
                    : `<span class="sub-done-check">✓</span>`
                }
                <div style="min-width:0;display:flex;flex-direction:column;gap:2px;flex:1">
                  <div style="display:flex;align-items:center;gap:6px">
                    <span class="sub-name">${this.esc(sub.name)}</span>
                    <span class="wt-chip mono">${this.esc(sub.model)}</span>
                  </div>
                  <span class="dim mono" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${this.esc(sub.log[sub.log.length - 1] || sub.summary)}</span>
                </div>
                <span class="faint mono" style="font-size:11px;margin-left:auto">${sub.status === "running" ? "运行中 · " + sub.elapsed : "已完成 · " + sub.elapsed}</span>
              </button>`,
              )
              .join("")}
          </div>`;

      case "agent_pause":
        if (blk.resolved) {
          return `
            <div class="event-pill-bar turn-enter" data-block-id="${blk.id}">
              <span class="sub-done-check">✓</span>
              <span class="dim"><strong>agent_pause 已唤醒恢复</strong> · 全部子代理与 WakeSources 已就绪</span>
            </div>`;
        }
        return `
          <div class="pause-card-cool turn-enter" data-block-id="${blk.id}">
            <div class="stream-top">
              <div style="display:flex;align-items:center;gap:8px">
                <span class="pulse-dot cyan"></span>
                <span style="font-weight:600;color:var(--prism-cyan-ink)">${this.esc(blk.reason)}</span>
              </div>
              <span class="stream-metrics mono">静候唤醒 · 非人工审批</span>
            </div>
            <div class="tool-chips">
              ${blk.chips.map((c) => `<span class="tool-chip"><span class="pulse-dot cyan"></span><span class="mono">${this.esc(c)}</span></span>`).join("")}
            </div>
          </div>`;

      case "irc":
        return `
          <div class="irc-line mono turn-enter" data-block-id="${blk.id}">
            <span>[irc_message · ${this.esc(blk.from)} → ${this.esc(blk.to)}]</span>
            <span>${this.esc(blk.text)}</span>
          </div>`;

      case "ttsr":
        return `
          <div class="ttsr-wrapper turn-enter" data-block-id="${blk.id}">
            <div class="ttsr-bad-preview ${blk.phase !== "bad" ? "is-struck" : ""}" data-ttsr-bad="${blk.id}">
              <span class="mono" style="font-size:11px;color:var(--diff-del-fg)">${blk.phase === "bad" ? "流式输出检测中：" : "⟲ 已刹停并回溯划除违例代码："}</span>
              <code class="mono">${this.esc(blk.badStreamText)}</code>${blk.phase === "bad" ? `<span class="stream-caret"></span>` : ""}
            </div>
            ${
              blk.phase !== "bad"
                ? `<div class="ttsr-card turn-enter">
                     <span class="mono" style="font-weight:600">⟲ TTSR 规则拦截（ttsr_triggered）</span>
                     <span class="dim">命中规则 <code>${this.esc(blk.rule)}</code>：已自动回溯并切换至受管会话目录方案。</span>
                   </div>`
                : ""
            }
            ${
              blk.goodReplacementText || blk.phase === "rewriting" || blk.phase === "done"
                ? `<div class="assistant-prose" data-ttsr-good="${blk.id}">${this.formatRichText(blk.goodReplacementText)}${blk.phase === "rewriting" ? `<span class="stream-caret"></span>` : ""}</div>`
                : ""
            }
          </div>`;

      case "retry": {
        const pct = blk.totalSec ? Math.max(0, Math.min(100, Math.round((blk.remainingSec / blk.totalSec) * 100))) : 0;
        if (blk.phase === "done") {
          return `
            <div class="event-pill-bar turn-enter" data-block-id="${blk.id}">
              <span class="mono" style="color:var(--amber);font-weight:600">↻ retry_fallback_applied → model_changed</span>
              <span class="dim">主模型 <code>${this.esc(blk.fromModel)}</code> 限流，已平滑降级切换至 <code>${this.esc(blk.toModel)}</code> 并续跑成功。</span>
            </div>`;
        }
        return `
          <div class="retry-live-card turn-enter" data-block-id="${blk.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="mono" style="color:var(--amber);font-weight:600">↻ auto_retry_start · ${this.esc(blk.reason)}</span>
              <span class="mono" style="font-weight:600" data-retry-sec="${blk.id}">${blk.remainingSec.toFixed(1)}s 后自动回退</span>
            </div>
            <div class="retry-track"><div class="retry-fill" data-retry-fill="${blk.id}" style="width:${pct}%"></div></div>
          </div>`;
      }

      case "compaction":
        if (blk.phase === "scanning") {
          return `
            <div class="event-divider turn-enter" data-block-id="${blk.id}">
              <span class="event-divider-pill compaction-scanning mono">⟐ auto_compaction_start · snapcompact 正在扫描折叠冗余工具输出…</span>
            </div>`;
        }
        return `
          <div class="event-divider turn-enter" data-block-id="${blk.id}">
            <span class="event-divider-pill mono">⟐ auto_compaction_end · 上下文压缩：${this.esc(blk.beforeTokens)} → ${this.esc(blk.afterTokens)} tokens（释放 ${this.esc(blk.savedPct)}）${blk.cacheWarming ? " · cache_warming 已就绪" : ""}</span>
          </div>`;

      case "plan_doc":
        return `
          <div class="plan-doc-card turn-enter" data-block-id="${blk.id}">
            <div class="plan-doc-header">
              <div style="display:flex;align-items:center;gap:7px">
                <span style="color:var(--prism-cyan-ink)">💡</span>
                <strong>计划</strong>
                <span class="wt-chip mono">local://PLAN.md · 支持逐段批注</span>
              </div>
              <div style="display:flex;gap:4px">
                <button class="icon-btn sm" id="copyPlanBtn" title="复制计划 Markdown">⧉</button>
                <button class="icon-btn sm" id="expandPlanDockBtn" title="在右侧抽屉展开计划审阅">⤢</button>
              </div>
            </div>
            <h2 class="plan-doc-title">${this.esc(blk.title)}</h2>
            ${blk.blocks
              .map(
                (b) => `
              <div class="plan-doc-section">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <h3>${this.esc(b.title)}</h3>
                  <button class="micro-btn" data-inline-plan-note="${b.id}">＋ 批注</button>
                </div>
                <p class="dim">${this.esc(b.body)}</p>
                ${b.code ? `<pre class="plan-code-block mono">${this.esc(b.code)}</pre>` : ""}
                ${state.planNotes[b.id] ? `<div class="plan-note">${this.esc(state.planNotes[b.id])}</div>` : ""}
              </div>`,
              )
              .join("")}
          </div>`;

      case "goal_todo":
        return `
          <div class="goal-card turn-enter" data-block-id="${blk.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <strong style="font-size:12.5px">◎ ${this.esc(blk.goalTitle)}</strong>
              <span class="wt-chip mono">${blk.autoClear ? "todo_auto_clear · 已归档清空" : `goal_updated · ${blk.progressPct}%`}</span>
            </div>
            <div class="retry-track"><div class="goal-fill" style="width:${blk.progressPct}%"></div></div>
            <div class="goal-todo-list">
              ${blk.todos
                .map(
                  (td) => `
                <div class="goal-todo-row ${td.state}">
                  <span class="mono">${td.state === "done" ? "✓" : td.state === "active" ? "▸" : "○"}</span>
                  <span>${this.esc(td.label)}</span>
                </div>`,
                )
                .join("")}
            </div>
          </div>`;

      case "loop_advisor":
        return `
          <div class="card turn-enter" style="display:flex;flex-direction:column;gap:6px;font-size:12px" data-block-id="${blk.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="mono" style="color:var(--prism-violet);font-weight:600">↻ /loop 迭代 ${blk.iteration}/${blk.maxIter} · --until "${this.esc(blk.untilCond)}"</span>
              <span class="wt-chip mono">advisor_cost_changed · ${this.esc(blk.advisorCost)}</span>
            </div>
            <div class="dim">${this.esc(blk.advisorNote)}</div>
          </div>`;

      case "notice":
        return `
          <div class="event-pill-bar turn-enter" data-block-id="${blk.id}">
            <span class="mono" style="color:var(--amber);font-weight:600">${this.esc(blk.code)}</span>
            <span class="dim">${this.esc(blk.text)}</span>
          </div>`;

      case "receipt":
        return `
          <div class="settled-receipt turn-enter" data-block-id="${blk.id}">
            <span class="sub-done-check" style="width:15px;height:15px;font-size:9px">✓</span>
            <span><strong>已决回执：</strong>${this.esc(blk.summary)}</span>
          </div>`;

      case "aborted":
        return `
          <div class="aborted-card turn-enter" data-block-id="${blk.id}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="color:var(--diff-del-fg);font-weight:600">■ 执行已人工中止（error: aborted）</span>
              <div style="display:flex;gap:6px">
                <button class="micro-btn" data-replay-curr="1">↺ 重新运行本轮</button>
                <button class="micro-btn" data-rewind="normal">↺ 撤回到此轮前</button>
              </div>
            </div>
            <div class="dim" style="font-size:12px">${this.esc(blk.message)}</div>
          </div>`;

      case "turn_diff":
        return `
          <div class="turn-diff-bar turn-enter" data-block-id="${blk.id}">
            <span>第 ${blk.turnNum} 轮改动 <strong>${blk.filesCount}</strong> 个文件 <span class="diff-stat mono"><em class="add">+${blk.add}</em> <em class="del">-${blk.del}</em></span> · 已记录桌面轮次快照</span>
            <button class="review-jump-btn" data-jump-turn-review="${blk.turnNum}">审查本轮改动 →</button>
          </div>`;

      case "divider":
        return `
          <div class="import-divider" data-block-id="${blk.id}">
            <span class="import-pill">${this.esc(blk.text)}</span>
          </div>`;

      default:
        return "";
    }
  },

  renderPinnedDock(state, rt) {
    const parts = [];

    // 1. 队列条（queue_update：区分已吸收插话与可撤回/可提权排队）
    if (rt.queue.liveSteered.length > 0 || rt.queue.followUp.length > 0) {
      parts.push(`
        <div class="queue-strip">
          <span class="mono" style="color:var(--prism-violet);font-weight:600">queue_update</span>
          ${rt.queue.liveSteered.map((s) => `<span class="wt-chip queue-absorbed">⚡ 已吸收插话：「${this.esc(s.text)}」</span>`).join("")}
          ${rt.queue.followUp
            .map(
              (f) => `
            <span class="wt-chip">
              <span>↳ 排队追问：「${this.esc(f.text)}」</span>
              <button class="inline-link" style="font-size:11px;margin-left:4px" data-promote-followup="${f.id}" title="立即转为插话发送">立即插话</button>
              <button class="inline-x" data-drop-followup="${f.id}" title="移出排队">✕</button>
            </span>`,
            )
            .join("")}
        </div>`);
    }

    // 2. 阻塞交互卡（平滑升起停驻在输入区正上方）
    if (rt.pendingUi) {
      const { kind, payload } = rt.pendingUi;
      if (kind === "plan_confirm") {
        parts.push(`
          <div class="pinned-card plan-exec-card dock-rise-in">
            <div class="pinned-card-head">
              <strong>${this.esc(payload.title)}</strong>
              <button class="icon-btn sm" id="skipPlanBtn" title="暂不执行">✕</button>
            </div>
            <button class="plan-yes-row" id="confirmExecPlanBtn">
              <span class="plan-radio-dot"></span>
              <span><strong>${this.esc(payload.yesLabel)}</strong></span>
              <span class="plan-yes-arrow">→</span>
            </button>
            <div class="pinned-freeform-row">
              <span class="faint">✎</span>
              <input class="pinned-text-input" id="planReviseInput" placeholder="${this.esc(payload.placeholder)}" />
              <button class="btn sm-btn" id="sendPlanReviseBtn">发送修订</button>
            </div>
          </div>`);
      } else if (kind === "ask") {
        parts.push(`
          <div class="pinned-card question-dock-card dock-rise-in">
            <div class="pinned-card-head">
              <span class="dim" style="display:inline-flex;align-items:center;gap:6px"><span class="q-badge">?</span> <span>问题（ExtensionUIContext.askDialog）</span></span>
              <button class="icon-btn sm" id="skipQuestionBtn" title="跳过问题">✕</button>
            </div>
            <div class="question-prompt-title">${this.esc(payload.prompt)}</div>
            <div class="question-option-list">
              ${payload.options
                .map(
                  (txt, i) => `
                <button class="question-option-row ${state.selectedQuestionOpt === i + 1 ? "selected" : ""}" data-q-opt="${i + 1}">
                  <span class="q-num mono">${i + 1}</span>
                  <span>${this.esc(txt)}</span>
                </button>`,
                )
                .join("")}
            </div>
            <div class="pinned-freeform-row">
              <span class="faint">✎</span>
              <input class="pinned-text-input" id="customQuestionInput" placeholder="或自行撰写回复…" value="${this.esc(state.customQuestionText || "")}" />
              <button class="btn sm-btn" id="skipQuestionBtn2">跳过</button>
              <button class="btn btn-prism sm-btn" id="sendQuestionBtn">发送</button>
            </div>
          </div>`);
      } else if (kind === "form") {
        parts.push(`
          <div class="pinned-card question-dock-card dock-rise-in">
            <div class="pinned-card-head">
              <span style="font-weight:600">☷ ${this.esc(payload.title)}</span>
              <button class="icon-btn sm" id="declineFormBtn" title="拒填并退回">✕</button>
            </div>
            <div class="form-grid">
              ${payload.fields
                .map((f) => {
                  if (f.type === "select") {
                    return `<label class="form-row"><span>${this.esc(f.label)}</span><select class="chip-select" data-form-field="${f.name}">${f.options.map((o) => `<option ${o === f.value ? "selected" : ""}>${this.esc(o)}</option>`).join("")}</select></label>`;
                  }
                  if (f.type === "toggle") {
                    return `<label class="form-row"><span>${this.esc(f.label)}</span><input type="checkbox" data-form-field="${f.name}" ${f.value ? "checked" : ""} /></label>`;
                  }
                  return `<label class="form-row"><span>${this.esc(f.label)}</span><input class="chip-select mono" style="width:110px" type="${f.type}" data-form-field="${f.name}" value="${this.esc(f.value)}" /></label>`;
                })
                .join("")}
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px">
              <button class="btn sm-btn" id="declineFormBtn2">拒绝填写</button>
              <button class="btn btn-prism sm-btn" id="submitFormBtn">提交参数并继续</button>
            </div>
          </div>`);
      } else if (kind === "approve") {
        parts.push(`
          <div class="pinned-card approve-dock-card dock-rise-in">
            <div class="pinned-card-head">
              <span style="font-weight:600">⚠ 工具执行审批（ExtensionUIContext.approve）</span>
              <span class="risk-tag">${this.esc(payload.risk)}</span>
            </div>
            <div class="approval-cmd">${this.esc(payload.command)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span class="dim mono" style="font-size:11.5px">目录：${this.esc(payload.cwd)}</span>
              <div class="approval-btns">
                <button class="btn btn-prism sm-btn" id="approveYesBtn">允许本次执行</button>
                <button class="btn sm-btn" id="approveSessionBtn">本会话放行</button>
                <button class="btn btn-danger sm-btn" id="approveNoBtn">拒绝</button>
                <button class="btn sm-btn" id="approveNoteBtn">附意见退回</button>
              </div>
            </div>
          </div>`);
      } else if (kind === "outcome_unknown") {
        parts.push(`
          <div class="pinned-card unknown-dock-card dock-rise-in">
            <div class="pinned-card-head">
              <span style="color:var(--diff-del-fg);font-weight:600">⛔ 结果不明人工核对（outcome_unknown · ADR-001 §二.2 红线）</span>
              <span class="risk-tag" style="color:var(--diff-del-fg);border-color:rgba(244,63,94,0.45)">严禁自动重放写操作</span>
            </div>
            <div class="dim" style="font-size:12px">
              <code>${this.esc(payload.command)}</code>（租约 <span class="mono">epoch=${payload.leaseEpoch}</span>）：${this.esc(payload.reason)}
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
              <button class="btn sm-btn" id="inspectUnknownDiffBtn">打开右侧变更审查核对磁盘</button>
              <button class="btn btn-prism sm-btn" id="resolveUnknownOkBtn">我已核对磁盘，标记已确认并继续</button>
            </div>
          </div>`);
      }
    } else if (rt.playback === "playing") {
      // 运行中轻量状态浮标（不抢焦点）
      const dotClass = rt.runState === "pause" ? "cyan" : "prism";
      parts.push(`
        <div class="working-pill-float">
          <span class="pulse-dot ${dotClass}"></span>
          <span class="mono" data-elapsed-el>${rt.elapsedSec}s</span>
          <span class="faint">·</span>
          <span>${this.esc(rt.stageLabel)}</span>
        </div>`);
    }

    if (!parts.length) return "";
    return `<div class="pinned-dock">${parts.join("")}</div>`;
  },
};
