/**
 * 编辑框内置上下文与本会话累计 Token/费用 5 套精简原型交互脚本
 * 支持深色 / 浅色（方案 E 纯静光晕）一键切换 + 实时上下文滑块（健康 → 75% 琥珀警告 → 90% 警示红）
 */
(function initComposerLab() {
  let pct = 31;
  let theme = "dark";
  let expandedFluid = false;
  let pinnedRingPop = false;

  const slider = document.getElementById("ctxSlider");
  const sliderVal = document.getElementById("ctxSliderVal");
  const container = document.getElementById("composerShowcase");

  function getTelemetry() {
    const usedK = ((pct / 100) * 200).toFixed(1);
    const totalTokensK = (Number(usedK) * 2.4 + 2).toFixed(1);
    const cost = (Number(totalTokensK) * 0.0095).toFixed(2);
    const level = pct >= 90 ? "danger" : pct >= 75 ? "warn" : "normal";
    const accent =
      level === "danger"
        ? "#f43f5e"
        : level === "warn"
          ? "#f59e0b"
          : theme === "light"
            ? "#7c3aed"
            : "#00dbe4";
    const grad =
      level === "danger"
        ? "linear-gradient(90deg, #f59e0b, #f43f5e)"
        : level === "warn"
          ? "linear-gradient(90deg, #fbbf24, #f59e0b)"
          : "linear-gradient(90deg, #f84fcc 0%, #9362f4 52%, #00dbe4 100%)";
    return { usedK, totalTokensK, cost, level, accent, grad };
  }

  function renderAll() {
    document.documentElement.setAttribute("data-theme", theme);
    document.querySelectorAll("[data-clab-theme]").forEach((b) => b.classList.toggle("active", b.dataset.clabTheme === theme));
    sliderVal.textContent = `${pct}%`;

    const t = getTelemetry();
    const circ = 2 * Math.PI * 6; // r = 6 -> ~37.7
    const dashOffset = circ * (1 - pct / 100);
    const filledCells = Math.max(1, Math.round(pct / 10));

    const cellsHtml = Array.from({ length: 10 }, (_, idx) => {
      const active = idx < filledCells;
      const isFront = idx === filledCells - 1;
      let bg = "var(--rule-strong)";
      let shadow = "none";
      if (active) {
        if (t.level === "danger") {
          bg = idx >= 8 ? "#f43f5e" : "#f59e0b";
          shadow = isFront ? "0 0 8px rgba(244,63,94,0.75)" : "none";
        } else if (t.level === "warn") {
          bg = idx >= 6 ? "#f59e0b" : "#9362f4";
          shadow = isFront ? "0 0 8px rgba(245,158,11,0.75)" : "none";
        } else {
          const palette = ["#f84fcc", "#df58d9", "#c260e6", "#a462f0", "#9362f4", "#727cf2", "#4e97ef", "#2cb4ea", "#10cbe7", "#00dbe4"];
          bg = palette[idx];
          shadow = isFront ? "0 0 8px rgba(0,219,228,0.65)" : "none";
        }
      }
      return `<span class="q-cell ${isFront ? "frontier" : ""}" style="background:${bg};box-shadow:${shadow}"></span>`;
    }).join("");

    container.innerHTML = `
      <!-- 款式 1：环形微仪 · 极简圆环胶囊 -->
      <section class="clab-card">
        <div class="clab-card-head">
          <div class="clab-card-title"><span>款式 1 · 环形微仪（Orbital Ring）</span><span class="clab-badge">最省空间 · 悬停展开光学明细</span></div>
          <div class="clab-desc">直接融入编辑框底栏右侧：16px 棱镜进度环 + <code>${pct}% · $${t.cost}</code>，鼠标悬停或点击浮现完整本会话累计明细。</div>
        </div>
        <div class="demo-composer">
          <div class="demo-composer-inner">
            <textarea class="demo-textarea" placeholder="输入指令，@ 引用文件或上下文，键入 / 唤起命令（/plan、/btw、/goal）…"></textarea>
            <div class="demo-row">
              <div class="demo-left">
                <span class="icon-btn sm">＋</span>
                <span class="perm-label">自动放行</span>
                <span class="composer-mode-sep">|</span>
                <span class="mode-active-pill"><span>💡</span><span>计划</span><span class="mode-x">×</span></span>
              </div>
              <div class="demo-right">
                <button class="ring-pill mono ${pinnedRingPop ? "pin-pop" : ""}" id="ringPillBtn" type="button">
                  <svg class="ring-svg" viewBox="0 0 16 16">
                    <defs>
                      <linearGradient id="ringPrism" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stop-color="#f84fcc" />
                        <stop offset="55%" stop-color="#9362f4" />
                        <stop offset="100%" stop-color="#00dbe4" />
                      </linearGradient>
                    </defs>
                    <circle class="ring-track" cx="8" cy="8" r="6" />
                    <circle class="ring-prog" cx="8" cy="8" r="6" stroke="${t.level === "normal" ? "url(#ringPrism)" : t.accent}" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}" />
                  </svg>
                  <span>${pct}%</span>
                  <span style="opacity:0.4">·</span>
                  <span style="color:${t.accent};font-weight:600">$${t.cost}</span>
                  <div class="ring-popover">
                    <div class="pop-row"><span>当前上下文窗口</span><strong>${t.usedK}K / 200K (${pct}%)</strong></div>
                    <div class="pop-row"><span>Prompt Cache 命中</span><strong>86%</strong></div>
                    <div class="pop-row"><span>本会话累计 Token</span><strong>${t.totalTokensK}K</strong></div>
                    <div class="pop-row"><span>本会话累计花费</span><strong style="color:${t.accent}">$${t.cost}</strong></div>
                  </div>
                </button>
                <span class="model-meta"><span class="mono">claude-opus-4-7</span> <em class="think-accent">深度思考</em></span>
                <button class="send-prism-btn">↑</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 款式 2：底边激光能量槽 · 零占位流光进度边 -->
      <section class="clab-card">
        <div class="clab-card-head">
          <div class="clab-card-title"><span>款式 2 · 底边激光能量槽（Laser Edge Gauge）</span><span class="clab-badge">最强科技感 · 零额外行高</span></div>
          <div class="clab-desc">编辑框自身最底部的 <code>2.5px</code> 发光激光边就是实时上下文进度条（前沿带星白光点），配合极简行内数字 <code>${t.usedK}K/200K · ${t.totalTokensK}K · $${t.cost}</code>。</div>
        </div>
        <div class="demo-composer">
          <div class="demo-composer-inner laser-composer-inner">
            <textarea class="demo-textarea" placeholder="输入指令，@ 引用文件或上下文，键入 / 唤起命令（/plan、/btw、/goal）…"></textarea>
            <div class="demo-row">
              <div class="demo-left">
                <span class="icon-btn sm">＋</span>
                <span class="perm-label">自动放行</span>
                <span class="composer-mode-sep">|</span>
                <span class="laser-meta-inline mono">
                  <span>上下文 <strong>${t.usedK}K</strong>/200K</span>
                  <span>·</span>
                  <span>累计 <strong>${t.totalTokensK}K</strong></span>
                  <span>·</span>
                  <strong style="color:${t.accent}">$${t.cost}</strong>
                </span>
              </div>
              <div class="demo-right">
                <span class="model-meta"><span class="mono">claude-opus-4-7</span> <em class="think-accent">深度思考</em></span>
                <button class="send-prism-btn">↑</button>
              </div>
            </div>
            <div class="laser-edge-track" aria-label="上下文激光进度">
              <div class="laser-edge-beam" style="width:${pct}%;background:${t.grad}">
                <span class="laser-edge-spark" style="--spark-glow:${t.accent}"></span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 款式 3：光学微格 · 10 格量子刻度底槽 -->
      <section class="clab-card">
        <div class="clab-card-head">
          <div class="clab-card-title"><span>款式 3 · 10 格量子刻度底槽（Quantum Micro-Cells）</span><span class="clab-badge">精密仪器感 · 一眼读懂余量</span></div>
          <div class="clab-desc">编辑框内嵌 26px 凹槽底带：10 颗棱镜发光微格直觉映射 0–100% 上下文（前沿微格轻呼吸），左右分列上下文与累计消费，无需悬停全量可见。</div>
        </div>
        <div class="demo-composer">
          <div class="demo-composer-inner">
            <textarea class="demo-textarea" placeholder="输入指令，@ 引用文件或上下文，键入 / 唤起命令（/plan、/btw、/goal）…"></textarea>
            <div class="demo-row">
              <div class="demo-left">
                <span class="icon-btn sm">＋</span>
                <span class="perm-label">自动放行</span>
              </div>
              <div class="demo-right">
                <span class="model-meta"><span class="mono">claude-opus-4-7</span> <em class="think-accent">深度思考</em></span>
                <button class="send-prism-btn">↑</button>
              </div>
            </div>
            <div class="inner-footer-strip mono">
              <div class="demo-left">
                <span class="quantum-cells">${cellsHtml}</span>
                <span><strong>${t.usedK}K</strong> / 200K (${pct}%)</span>
              </div>
              <div class="demo-right">
                <span>累计 <strong>${t.totalTokensK}K</strong> tokens</span>
                <span style="opacity:0.4">·</span>
                <strong style="color:${t.accent}">$${t.cost}</strong>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 款式 4：极简数字微底槽（Antigravity / Codex 原生风） -->
      <section class="clab-card">
        <div class="clab-card-head">
          <div class="clab-card-title"><span>款式 4 · 一体化极简数字底带（Unified Micro-Strip）</span><span class="clab-badge">最克制耐看 · 零干扰</span></div>
          <div class="clab-desc">在编辑框底部以 1px 极细分割线隔出 24px 静谧底带，34px 极细进度丝 + 纯净等宽数字，长时间编码完全不抢视觉焦点。</div>
        </div>
        <div class="demo-composer">
          <div class="demo-composer-inner">
            <textarea class="demo-textarea" placeholder="输入指令，@ 引用文件或上下文，键入 / 唤起命令（/plan、/btw、/goal）…"></textarea>
            <div class="demo-row">
              <div class="demo-left">
                <span class="icon-btn sm">＋</span>
                <span class="perm-label">自动放行</span>
              </div>
              <div class="demo-right">
                <span class="model-meta"><span class="mono">claude-opus-4-7</span> <em class="think-accent">深度思考</em></span>
                <button class="send-prism-btn">↑</button>
              </div>
            </div>
            <div class="minimal-strip mono">
              <div class="demo-left">
                <span class="minimal-hair-bar"><span class="minimal-hair-fill" style="width:${pct}%;background:${t.level === "normal" ? t.grad : t.accent}"></span></span>
                <span>上下文 ${pct}% (${t.usedK}K/200K)</span>
                <span style="opacity:0.4">·</span>
                <span>缓存 86%</span>
              </div>
              <div class="demo-right">
                <span>累计 ${t.totalTokensK}K</span>
                <span style="opacity:0.4">·</span>
                <span style="color:${t.accent};font-weight:600">$${t.cost}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 款式 5：液态光棱流体胶囊（静息极简，悬停/点击原位流体展开） -->
      <section class="clab-card">
        <div class="clab-card-head">
          <div class="clab-card-title"><span>款式 5 · 液态光棱胶囊（Fluid Morph Pill）</span><span class="clab-badge">动效最惊艳 · 悬停/点击原位展开</span></div>
          <div class="clab-desc">编辑框底栏嵌入一颗带内部「液态光棱水位」的微胶囊：静息仅显示 <code>${pct}% · $${t.cost}</code>，鼠标划过或点击时原地丝滑延展展示完整 Token 与缓存数据。</div>
        </div>
        <div class="demo-composer">
          <div class="demo-composer-inner">
            <textarea class="demo-textarea" placeholder="输入指令，@ 引用文件或上下文，键入 / 唤起命令（/plan、/btw、/goal）…"></textarea>
            <div class="demo-row">
              <div class="demo-left">
                <span class="icon-btn sm">＋</span>
                <span class="perm-label">自动放行</span>
                <button class="fluid-pill mono ${expandedFluid ? "expanded" : ""}" id="fluidPillBtn" type="button">
                  <span class="fluid-fill-bg" style="width:${pct}%;background:${t.level === "normal" ? t.grad : t.accent}"></span>
                  <span><strong>${pct}%</strong> · <span style="color:${t.accent};font-weight:600">$${t.cost}</span></span>
                  <span class="fluid-extra">· ${t.usedK}K/200K · 累计 ${t.totalTokensK}K · 缓存86%</span>
                </button>
              </div>
              <div class="demo-right">
                <span class="model-meta"><span class="mono">claude-opus-4-7</span> <em class="think-accent">深度思考</em></span>
                <button class="send-prism-btn">↑</button>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;

    document.getElementById("ringPillBtn").onclick = () => { pinnedRingPop = !pinnedRingPop; renderAll(); };
    document.getElementById("fluidPillBtn").onclick = () => { expandedFluid = !expandedFluid; renderAll(); };
  }

  slider.oninput = (e) => { pct = Number(e.target.value); renderAll(); };
  document.querySelectorAll("[data-clab-theme]").forEach((b) => {
    b.onclick = () => { theme = b.dataset.clabTheme; renderAll(); };
  });

  window.OmpComposerLab = {
    setState(patch) {
      if (patch.theme) theme = patch.theme;
      if (patch.pct !== undefined) { pct = patch.pct; slider.value = String(pct); }
      if (patch.expandedFluid !== undefined) expandedFluid = patch.expandedFluid;
      if (patch.pinnedRingPop !== undefined) pinnedRingPop = patch.pinnedRingPop;
      renderAll();
    },
  };

  renderAll();
})();
