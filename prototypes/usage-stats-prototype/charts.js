/** 图表模块：渲染 53 周活跃热力图、每日/每小时动态趋势图与 KPI 迷你折线。 */
(() => {
  const { formatCompact, formatCost } = window.usageSampleData;
  const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

  function showTip(tipEl, event, title, rows) {
    tipEl.innerHTML = `<div class="us-tooltip-date">${title}</div>${rows
      .map(([k, v]) => `<div class="us-tooltip-row"><span>${k}</span><strong>${v}</strong></div>`).join('')}`;
    tipEl.hidden = false;
    const pad = 14;
    const x = Math.min(window.innerWidth - tipEl.offsetWidth - pad, event.clientX + pad);
    const y = Math.min(window.innerHeight - tipEl.offsetHeight - pad, event.clientY + pad);
    tipEl.style.left = `${Math.max(8, x)}px`;
    tipEl.style.top = `${Math.max(8, y)}px`;
  }

  function sparklineSvg(values, color) {
    if (!values.length) return '';
    const max = Math.max(1, ...values);
    const w = 64;
    const h = 22;
    const pts = values.map((v, i) => {
      const x = values.length === 1 ? w : (i / (values.length - 1)) * w;
      const y = h - 2 - (v / max) * (h - 5);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return `<svg class="us-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <polyline fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
    </svg>`;
  }

  /** 渲染 53 周周一对齐日历热力图，支持按 Token / 费用 / 请求数着色与点选。 */
  function renderHeatmap(container, tipEl, { days, metric, selectedDay, onSelect }) {
    const last = days[days.length - 1];
    const startIdx = Math.max(0, days.length - 365);
    const recent = days.slice(startIdx);
    const firstDate = recent[0].date;
    const leadPad = (firstDate.getDay() + 6) % 7; // 周一 = 0

    const metricOf = d => metric === 'tokens' ? d.totalTokens : metric === 'cost' ? d.cost : d.requests;
    const maxVal = Math.max(1, ...recent.map(metricOf));
    const levelOf = v => v <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(Math.sqrt(v / maxVal) * 4)));

    const cells = [];
    for (let i = 0; i < leadPad; i++) cells.push(null);
    for (const d of recent) cells.push(d);
    const weeks = Math.ceil(cells.length / 7);

    // 计算月份标题列位置
    const monthSpans = [];
    let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const firstCell = cells[w * 7] || cells.slice(w * 7, w * 7 + 7).find(Boolean);
      const m = firstCell ? firstCell.date.getMonth() : lastMonth;
      const label = firstCell && m !== lastMonth && w > 0 ? MONTHS[m] : (w === 0 && firstCell ? MONTHS[m] : '');
      lastMonth = m;
      monthSpans.push(`<span>${label}</span>`);
    }

    let activeDays = 0;
    let streak = 0;
    let maxStreak = 0;
    let busiest = recent[0];
    for (const d of recent) {
      if (d.requests > 0) {
        activeDays++;
        streak++;
        if (streak > maxStreak) maxStreak = streak;
        if (metricOf(d) > metricOf(busiest)) busiest = d;
      } else {
        streak = 0;
      }
    }

    const cellsHtml = cells.map((d, idx) => {
      if (!d) return '<span class="us-cell" data-empty="true"></span>';
      const lv = levelOf(metricOf(d));
      const selected = d.day === selectedDay;
      return `<button type="button" class="us-cell" data-day-idx="${idx}" data-level="${lv}"
        aria-selected="${selected}" aria-label="${d.fullDate}，${formatCompact(d.totalTokens)} tokens"></button>`;
    }).join('');

    const chosen = recent.find(d => d.day === selectedDay) || last;
    const detailHtml = chosen ? `<div class="us-day-detail">
      <div><strong>${chosen.fullDate}</strong></div>
      <div class="us-day-metrics">
        <span>总 Token <strong>${formatCompact(chosen.totalTokens)}</strong></span>
        <span>输入 / 输出 <strong>${formatCompact(chosen.input)} / ${formatCompact(chosen.output)}</strong></span>
        <span>缓存读取 <strong>${formatCompact(chosen.cacheRead)}</strong></span>
        <span>估算费用 <strong>${formatCost(chosen.cost)}</strong></span>
        <span>请求 <strong>${chosen.requests} 次</strong></span>
        <span>主力模型 <strong>${chosen.topModel}</strong></span>
      </div>
    </div>` : '';

    container.innerHTML = `
      <div class="us-heat-wrap">
        <div class="us-heat-inner" style="--weeks:${weeks}">
          <div class="us-heat-months">${monthSpans.join('')}</div>
          <div class="us-heat-body">
            <div class="us-heat-weekdays"><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span></span></div>
            <div class="us-heat-grid">${cellsHtml}</div>
          </div>
        </div>
      </div>
      <div class="us-heat-foot">
        <span>近一年活跃 <strong>${activeDays}</strong> 天 · 最长连续 <strong>${maxStreak}</strong> 天 · 最忙 <strong>${busiest.label}</strong>（${formatCompact(busiest.totalTokens)} tokens）</span>
        <span class="us-heat-scale">少 <i style="background:var(--heat-0)"></i><i style="background:var(--heat-1)"></i><i style="background:var(--heat-2)"></i><i style="background:var(--heat-3)"></i><i style="background:var(--heat-4)"></i> 多</span>
      </div>
      ${detailHtml}
    `;

    // 窄容器下默认滚到最右侧，优先展示最近几周与今日
    const wrap = container.querySelector('.us-heat-wrap');
    if (wrap) wrap.scrollLeft = wrap.scrollWidth;

    const grid = container.querySelector('.us-heat-grid');
    grid.addEventListener('pointermove', event => {
      const btn = event.target.closest('button[data-day-idx]');
      if (!btn) { tipEl.hidden = true; return; }
      const d = cells[Number(btn.dataset.dayIdx)];
      if (!d) return;
      showTip(tipEl, event, d.fullDate, d.requests === 0
        ? [['状态', '当日无对话记录']]
        : [
            ['总对话 Token', formatCompact(d.totalTokens)],
            ['非缓存输入 / 输出', `${formatCompact(d.input)} / ${formatCompact(d.output)}`],
            ['API 等价估算', formatCost(d.cost)],
            ['请求次数', `${d.requests} 次${d.errors ? `（失败 ${d.errors}）` : ''}`],
          ]);
    });
    grid.addEventListener('pointerleave', () => { tipEl.hidden = true; });
    grid.addEventListener('click', event => {
      const btn = event.target.closest('button[data-day-idx]');
      if (!btn) return;
      const d = cells[Number(btn.dataset.dayIdx)];
      if (d) onSelect(d.day);
    });
  }

  /** 渲染每日 / 每小时动态柱状图，支持 Token / 费用 / 请求数切换与悬停明细。 */
  function renderTrendChart(container, tipEl, { series, metric }) {
    const valOf = p => metric === 'tokens' ? p.totalTokens : metric === 'cost' ? p.cost : p.requests;
    const fmt = v => metric === 'tokens' ? formatCompact(v) : metric === 'cost' ? formatCost(v) : `${Math.round(v)}`;
    const color = metric === 'tokens' ? 'var(--chart-cache-read)' : metric === 'cost' ? 'var(--chart-cost)' : 'var(--chart-output)';

    const max = Math.max(1, ...series.map(valOf));
    const W = 760;
    const H = 176;
    const padL = 46;
    const padR = 10;
    const padT = 12;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / Math.max(1, series.length);
    const barW = Math.max(4, Math.min(24, step * 0.66));

    const gridLines = [0, 0.5, 1].map(t => {
      const y = padT + plotH * (1 - t);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" />
        <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--ink-muted)" font-size="10.5">${fmt(max * t)}</text>`;
    }).join('');

    const labelStep = Math.max(1, Math.ceil(series.length / 8));
    const bars = series.map((p, i) => {
      const v = valOf(p);
      const bh = v <= 0 ? 1.5 : Math.max(3, (v / max) * plotH);
      const x = padL + i * step + (step - barW) / 2;
      const y = padT + plotH - bh;
      const showTick = i === series.length - 1 || (i % labelStep === 0 && (series.length - 1 - i) >= Math.ceil(labelStep * 0.6));
      const tick = showTick
        ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="var(--ink-muted)" font-size="10.5">${p.label}</text>` : '';
      return `<rect class="us-chart-bar" data-bar-idx="${i}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${color}" />${tick}`;
    }).join('');

    container.innerHTML = `<div class="us-chart-box"><svg class="us-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${gridLines}${bars}</svg></div>`;
    const svg = container.querySelector('svg');
    svg.addEventListener('pointermove', event => {
      const rect = event.target.closest('[data-bar-idx]');
      if (!rect) { tipEl.hidden = true; return; }
      const p = series[Number(rect.dataset.barIdx)];
      if (!p) return;
      showTip(tipEl, event, p.fullDate, [
        ['总对话 Token', formatCompact(p.totalTokens)],
        ['输入 / 输出', `${formatCompact(p.input)} / ${formatCompact(p.output)}`],
        ['缓存读取', formatCompact(p.cacheRead)],
        ['API 等价估算', formatCost(p.cost)],
        ['请求次数', `${p.requests} 次`],
      ]);
    });
    svg.addEventListener('pointerleave', () => { tipEl.hidden = true; });
  }

  window.usageCharts = { sparklineSvg, renderHeatmap, renderTrendChart };
})();
