/** 设置内嵌「用量统计」主视图：含总览/热力图/趋势/分布（复用底栏配额）与「年度回顾」子视图。 */
(() => {
  const dataApi = window.usageSampleData;
  const { sparklineSvg, renderHeatmap, renderTrendChart } = window.usageCharts;
  const icon = window.protoIcon;

  const RANGES = [
    ['24h', '今日'],
    ['7d', '近 7 天'],
    ['30d', '近 30 天'],
    ['90d', '近 90 天'],
    ['all', '全部'],
  ];

  const METRICS = [
    ['tokens', 'Token'],
    ['cost', '估算费用'],
    ['requests', '请求数'],
  ];

  const TABS = [
    ['models', '按模型'],
    ['projects', '按项目'],
    ['quotas', '账号配额'],
  ];

  function renderBreakdown(tab, agg) {
    if (tab === 'models') {
      return `<table class="us-table">
        <thead><tr><th>模型</th><th class="num">请求数</th><th class="num">总 Token 与占比</th><th class="num">缓存命中</th><th class="num">均速</th><th class="num">API 估值</th></tr></thead>
        <tbody>${agg.byModel.map(m => `<tr>
          <td><span class="us-model-name">${m.id}</span><span class="us-model-sub">${m.provider}</span></td>
          <td class="num">${m.requests.toLocaleString('zh-CN')}</td>
          <td class="num"><span class="us-share-track"><i class="us-share-fill" style="width:${Math.round(m.share * 100)}%"></i></span>${dataApi.formatCompact(m.tokens)}</td>
          <td class="num">${dataApi.formatPct(m.cacheRate)}</td>
          <td class="num">${m.tps.toFixed(1)} t/s</td>
          <td class="num">${dataApi.formatCost(m.cost)}</td>
        </tr>`).join('')}</tbody>
      </table>`;
    }
    if (tab === 'projects') {
      return `<table class="us-table">
        <thead><tr><th>项目工作区</th><th class="num">请求数</th><th class="num">总 Token 与占比</th><th class="num">API 估值</th></tr></thead>
        <tbody>${agg.byProject.map(p => `<tr>
          <td><span class="us-model-name">${p.name}</span><span class="us-model-sub">${p.path}</span></td>
          <td class="num">${p.requests.toLocaleString('zh-CN')}</td>
          <td class="num"><span class="us-share-track"><i class="us-share-fill" style="width:${Math.round(p.share * 100)}%"></i></span>${dataApi.formatCompact(p.tokens)}</td>
          <td class="num">${dataApi.formatCost(p.cost)}</td>
        </tr>`).join('')}</tbody>
      </table>`;
    }
    return `<div class="us-quota-grid">${agg.quotas.map(q => `<div class="us-quota-card">
      <div class="us-quota-head"><span>${q.provider}</span><span class="us-card-meta">${q.accounts}</span></div>
      ${q.windows.map(w => {
        const leftPct = Math.round((1 - w.used) * 100);
        return `<div class="us-quota-row">
          <div class="us-quota-meta"><span>${w.label}</span><span>剩余 <strong>${leftPct}%</strong> · ${w.reset}</span></div>
          <div class="us-meter"><i data-tone="${w.tone}" style="width:${Math.round(w.used * 100)}%"></i></div>
        </div>`;
      }).join('')}
    </div>`).join('')}</div>
    <p class="us-card-meta" style="margin:10px 0 0">直接复用底栏供应商配额实时状态，不重复发起外部查询；可在底栏右键自定义显示项。</p>`;
  }

  function renderWrappedBody() {
    const w = dataApi.wrapped;
    const maxH = Math.max(1, ...w.hoursByMonth);
    const monthsHtml = w.hoursByMonth.map((h, i) => {
      const pct = Math.max(10, Math.round((h / maxH) * 100));
      return `<div class="us-month-col" title="${i + 1} 月 · 协作 ${h} 小时">
        <div class="us-month-bar" style="height:${pct}%"></div><em>${i + 1}月</em>
      </div>`;
    }).join('');

    return `<div class="us-stack">
      <section class="us-wrap-hero">
        <div>
          <span class="us-wrap-tag">${w.year} 年度回顾 · 纯本地统计</span>
          <h3>这一年你与 omp-bot 协作了 ${w.hours} 小时</h3>
          <p>累计活跃 ${w.activeDays} 天 · 发出 ${w.prompts.toLocaleString('zh-CN')} 条指令 · 消耗 ${dataApi.formatCompact(w.totalTokens)} tokens（缓存节省 ${w.cacheSavedPct}%）</p>
        </div>
        <button type="button" class="us-btn" data-action="back-overview">${icon('back', 14)}<span>返回用量总览</span></button>
      </section>

      <div class="us-wrap-grid">
        <div class="us-wrap-card">
          <small>主力模型</small>
          <strong>${w.topModel.id}</strong>
          <span>占比 ${w.topModel.share}% · ${w.topModel.requests.toLocaleString('zh-CN')} 次调用</span>
        </div>
        <div class="us-wrap-card">
          <small>最常驻项目</small>
          <strong>${w.topProject.name}</strong>
          <span>陪伴 ${w.topProject.days} 天 · 占全年用量 ${w.topProject.share}%</span>
        </div>
        <div class="us-wrap-card">
          <small>最长连续活跃</small>
          <strong>${w.longestStreak} 天</strong>
          <span>当前已连续活跃 ${w.currentStreak} 天 · 高峰时段 ${w.peakHour}</span>
        </div>
        <div class="us-wrap-card">
          <small>最晚一次深夜编码</small>
          <strong>${w.latestNight.date}</strong>
          <span>${w.latestNight.span} · 当夜 ${w.latestNight.prompts} 条指令</span>
        </div>
        <div class="us-wrap-card">
          <small>手打输入量</small>
          <strong>${dataApi.formatCompact(w.typedWords)} 词</strong>
          <span>不含超过 1,000 字符的长文粘贴</span>
        </div>
        <div class="us-wrap-card">
          <small>代码与日志粘贴量</small>
          <strong>${dataApi.formatCompact(w.pastedChars)} 字</strong>
          <span>对应 omp /wrapped 本地文本统计</span>
        </div>
      </div>

      <section class="us-card">
        <div class="us-card-head">
          <h3>月度协作时长分布</h3>
          <span class="us-card-meta">按主会话连续活动分段估算（空闲 15 分钟自动切分）</span>
        </div>
        <div class="us-month-bars">${monthsHtml}</div>
      </section>

      <div class="us-note">
        <span>数据来源：~/.omp/stats.db 与本地会话标题记录，全程离线计算不上传任何内容</span>
      </div>
    </div>`;
  }

  window.mountUsageStats = (root, options = {}) => {
    const state = {
      subview: options.initialSubview || 'overview', // overview | wrapped
      range: options.initialRange || '30d',
      heatMetric: 'tokens',
      trendMetric: 'tokens',
      tab: options.initialTab || 'models',
      selectedDay: dataApi.today.day,
      viewState: options.viewState || 'ready', // ready | syncing | empty
      syncedAt: '刚刚',
    };

    const tipEl = document.getElementById('usTooltip');

    function render() {
      const agg = dataApi.aggregate(state.range);
      const { totals } = agg;
      const isWrapped = state.subview === 'wrapped';
      const syncText = state.viewState === 'syncing' ? '正在后台同步会话日志…' : `已同步 · ${state.syncedAt}`;
      const syncAttr = state.viewState === 'syncing' ? 'syncing' : 'ready';

      const rangeBtns = RANGES.map(([id, label]) =>
        `<button type="button" data-range="${id}" aria-pressed="${state.range === id}">${label}</button>`).join('');

      let bodyHtml = '';
      if (state.viewState === 'empty') {
        bodyHtml = `<div class="us-empty">
          ${icon('chart', 34)}
          <h3>暂无用量统计记录</h3>
          <p>开始一次对话后，omp-bot 会自动从本地会话日志（~/.omp/stats.db）增量汇总每日 Token、缓存命中率与估算费用，并与 omp 终端数据互通。</p>
          <button type="button" class="us-btn" data-action="seed">加载示例统计</button>
        </div>`;
      } else if (isWrapped) {
        bodyHtml = renderWrappedBody();
      } else {
        const mixTotal = Math.max(1, totals.totalTokens);
        const mixItems = [
          ['非缓存输入', totals.input, 'var(--chart-input)'],
          ['缓存读取', totals.cacheRead, 'var(--chart-cache-read)'],
          ['缓存写入', totals.cacheWrite, 'var(--chart-cache-write)'],
          ['模型输出', totals.output, 'var(--chart-output)'],
        ];
        const tokenSpark = sparklineSvg(agg.series.map(p => p.totalTokens), 'var(--chart-cache-read)');
        const costSpark = sparklineSvg(agg.series.map(p => p.cost), 'var(--chart-cost)');
        const reqSpark = sparklineSvg(agg.series.map(p => p.requests), 'var(--chart-output)');
        const bucketDesc = state.range === '24h' ? '按小时统计' : state.range === 'all' ? '按周汇总' : '按天统计';

        bodyHtml = `<div class="us-stack">
          <div class="us-kpi-grid">
            <div class="us-kpi">
              <div class="us-kpi-top"><span>总对话 Token</span></div>
              <div class="us-kpi-val-row"><span class="us-kpi-val">${dataApi.formatCompact(totals.totalTokens)}</span>${tokenSpark}</div>
              <div class="us-kpi-sub">输入 ${dataApi.formatCompact(totals.input)} · 输出 ${dataApi.formatCompact(totals.output)}</div>
            </div>
            <div class="us-kpi">
              <div class="us-kpi-top"><span>API 等价估算</span></div>
              <div class="us-kpi-val-row"><span class="us-kpi-val">${dataApi.formatCost(totals.cost)}</span>${costSpark}</div>
              <div class="us-kpi-sub">按公开费率折算，非订阅实付账单</div>
            </div>
            <div class="us-kpi">
              <div class="us-kpi-top"><span>缓存命中率</span></div>
              <div class="us-kpi-val-row"><span class="us-kpi-val">${dataApi.formatPct(totals.cacheRate)}</span></div>
              <div class="us-kpi-sub">预计节省提示词成本 ${dataApi.formatPct(totals.cacheSavings)}</div>
            </div>
            <div class="us-kpi">
              <div class="us-kpi-top"><span>请求与速度</span></div>
              <div class="us-kpi-val-row"><span class="us-kpi-val">${totals.requests.toLocaleString('zh-CN')}</span>${reqSpark}</div>
              <div class="us-kpi-sub">均速 ${totals.avgTps} t/s · 首字 ${totals.avgTtft}s · 失败 ${totals.errors}</div>
            </div>
          </div>

          <section class="us-card">
            <div class="us-card-head">
              <h3>Token 构成</h3>
              <span class="us-card-meta">包含主会话与子代理累计消耗</span>
            </div>
            <div class="us-mix-bar">${mixItems.map(([, val, color]) =>
              `<i style="flex-grow:${Math.max(val, mixTotal * 0.008)};background:${color}"></i>`).join('')}</div>
            <div class="us-legend">${mixItems.map(([label, val, color]) =>
              `<span class="us-legend-item"><i class="us-legend-dot" style="background:${color}"></i>${label} <strong>${dataApi.formatCompact(val)}</strong></span>`).join('')}</div>
          </section>

          <section class="us-card">
            <div class="us-card-head">
              <div>
                <h3>每日活跃热力图</h3>
                <span class="us-card-meta">过去 53 周 · 点击任意日期查看当日明细</span>
              </div>
              <div class="us-seg" role="group" aria-label="热力图指标">
                ${METRICS.map(([id, label]) => `<button type="button" data-heat-metric="${id}" aria-pressed="${state.heatMetric === id}">${label}</button>`).join('')}
              </div>
            </div>
            <div id="usHeatMount"></div>
          </section>

          <section class="us-card">
            <div class="us-card-head">
              <div>
                <h3>用量动态趋势</h3>
                <span class="us-card-meta">${bucketDesc} · 悬停柱条查看输入/输出/缓存拆分</span>
              </div>
              <div class="us-seg" role="group" aria-label="趋势图指标">
                ${METRICS.map(([id, label]) => `<button type="button" data-trend-metric="${id}" aria-pressed="${state.trendMetric === id}">${label}</button>`).join('')}
              </div>
            </div>
            <div id="usTrendMount"></div>
          </section>

          <section class="us-card">
            <div class="us-card-head">
              <h3>分布明细</h3>
              <div class="us-seg" role="tablist" aria-label="分布维度">
                ${TABS.map(([id, label]) => `<button type="button" role="tab" data-tab="${id}" aria-pressed="${state.tab === id}">${label}</button>`).join('')}
              </div>
            </div>
            <div id="usBreakdownMount">${renderBreakdown(state.tab, agg)}</div>
          </section>

          <div class="us-note">
            <span>数据源：~/.omp/stats.db（与 omp 终端共享统计，纯本地计算）</span>
            <span>点击底栏「今日 Token」或按 Ctrl+, 进入设置查看</span>
          </div>
        </div>`;
      }

      root.innerHTML = `<div class="us-root">
        <header class="us-head">
          <div class="us-title-wrap">
            <h2>${isWrapped ? '2026 年度回顾' : '用量统计'}</h2>
            <p class="us-sub">
              <span>${isWrapped ? '对应 omp /wrapped 全年协作统计' : '查看近期 Token 消耗、每日热力图与供应商配额'}</span>
              <span class="us-sync-pill"><i class="us-sync-dot" data-state="${syncAttr}"></i>${syncText}</span>
            </p>
          </div>
          <div class="us-controls">
            ${isWrapped ? '' : `<div class="us-seg" role="group" aria-label="时间范围">${rangeBtns}</div>`}
            <button type="button" class="us-btn" data-action="toggle-wrapped">
              ${icon(isWrapped ? 'back' : 'sparkle', 14)}<span>${isWrapped ? '用量总览' : '年度回顾'}</span>
            </button>
            <button type="button" class="us-btn" data-action="sync">${icon('refresh', 14)}<span>刷新</span></button>
          </div>
        </header>
        <div class="us-scroll">${bodyHtml}</div>
      </div>`;

      if (state.viewState !== 'empty' && !isWrapped) {
        renderHeatmap(root.querySelector('#usHeatMount'), tipEl, {
          days: dataApi.allDays,
          metric: state.heatMetric,
          selectedDay: state.selectedDay,
          onSelect(day) {
            state.selectedDay = day;
            render();
          },
        });
        renderTrendChart(root.querySelector('#usTrendMount'), tipEl, {
          series: agg.series,
          metric: state.trendMetric,
        });
      }
    }

    root.onclick = event => {
      const btn = event.target.closest('button');
      if (!btn || !root.contains(btn)) return;
      if (btn.dataset.range) {
        state.range = btn.dataset.range;
        render();
      } else if (btn.dataset.heatMetric) {
        state.heatMetric = btn.dataset.heatMetric;
        render();
      } else if (btn.dataset.trendMetric) {
        state.trendMetric = btn.dataset.trendMetric;
        render();
      } else if (btn.dataset.tab) {
        state.tab = btn.dataset.tab;
        render();
      } else if (btn.dataset.action === 'toggle-wrapped') {
        state.subview = state.subview === 'wrapped' ? 'overview' : 'wrapped';
        render();
      } else if (btn.dataset.action === 'back-overview') {
        state.subview = 'overview';
        render();
      } else if (btn.dataset.action === 'sync') {
        state.viewState = 'syncing';
        render();
        setTimeout(() => {
          state.viewState = 'ready';
          state.syncedAt = '刚刚更新';
          render();
        }, 600);
      } else if (btn.dataset.action === 'seed') {
        state.viewState = 'ready';
        render();
      }
    };

    render();
    return {
      dispose() {
        tipEl.hidden = true;
        root.onclick = null;
      },
    };
  };
})();
