/** 生成过去 365 天与近 24 小时的确定性样本，对齐 ~/.omp/stats.db 的聚合结构。 */
(() => {
  const TODAY = new Date(2026, 11, 17); // 2026-12-17
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const MODELS = [
    { id: 'gpt-6.2-sol', provider: 'openai-codex', weight: 0.44, cacheRate: 0.974, tps: 38.4, costPerM: 0.24 },
    { id: 'gpt-6.3-astra', provider: 'openai-codex', weight: 0.34, cacheRate: 0.958, tps: 27.6, costPerM: 0.92 },
    { id: 'gemini-4-neon', provider: 'google', weight: 0.12, cacheRate: 0.946, tps: 44.1, costPerM: 0.48 },
    { id: 'deepseek-v4.1-flash', provider: 'deepseek', weight: 0.06, cacheRate: 0.931, tps: 62.5, costPerM: 0.08 },
    { id: 'gpt-6-luna', provider: 'openai-codex', weight: 0.04, cacheRate: 0.785, tps: 71.2, costPerM: 0.06 },
  ];

  const PROJECTS = [
    { name: 'omp-bot', path: 'D:/AI-STUDY/omp-bot', weight: 0.56 },
    { name: 'omp-bot-worktree', path: '~/.omp/wt/desktop-ui', weight: 0.21 },
    { name: 'gateway-service', path: 'D:/Workspace/gateway-service', weight: 0.14 },
    { name: 'design-tokens', path: 'D:/Workspace/design-tokens', weight: 0.09 },
  ];

  const QUOTAS = [
    {
      provider: 'OpenAI Codex',
      accounts: '2 个账号 · 与底栏共享',
      windows: [
        { label: '5 小时窗口', used: 0.32, reset: '2 小时 18 分后重置', tone: 'ok' },
        { label: '7 天周期', used: 0.68, reset: '3 天 11 小时后重置', tone: 'ok' },
      ],
    },
    {
      provider: 'Google Gemini',
      accounts: '1 个账号 · 与底栏共享',
      windows: [
        { label: '每日请求配额', used: 0.41, reset: '6 小时 40 分后重置', tone: 'ok' },
        { label: 'Pro 推理额度', used: 0.84, reset: '18 小时后重置', tone: 'warning' },
      ],
    },
  ];

  /** 模拟 omp /wrapped 年度回顾本地聚合数据（对齐 WrappedReport 结构）。 */
  const WRAPPED_2026 = {
    year: 2026,
    hours: 418,
    activeDays: 271,
    longestStreak: 15,
    currentStreak: 9,
    prompts: 8642,
    typedWords: 194300,
    pastedChars: 4820000,
    totalTokens: 1266501732,
    cacheSavedPct: 91.3,
    latestNight: { date: '11 月 14 日', span: '22:15 → 次日 03:42', prompts: 64 },
    topModel: { id: 'gpt-6.2-sol', share: 44, requests: 5793 },
    topProject: { name: 'omp-bot', days: 146, share: 56 },
    hoursByMonth: [18, 22, 26, 29, 31, 35, 38, 41, 39, 44, 52, 43],
    peakHour: '21:00 – 22:00',
  };

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function isoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function cnDate(d) {
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${WEEKDAYS[d.getDay()]}`;
  }

  function shortDate(d) {
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function buildDays() {
    const rand = mulberry32(20261217);
    const days = [];
    for (let i = 370; i >= 0; i--) {
      const date = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - i);
      const dow = date.getDay();
      const recencyBoost = i < 30 ? 1.55 : i < 90 ? 1.15 : i < 180 ? 0.82 : 0.48;
      const weekendDip = dow === 0 || dow === 6 ? 0.42 : 1.0;
      const idleChance = i < 21 ? 0.05 : dow === 0 || dow === 6 ? 0.46 : 0.16;
      const active = rand() > idleChance || i === 0 || i === 1;

      if (!active) {
        days.push({
          day: isoDate(date), label: shortDate(date), fullDate: cnDate(date), date,
          requests: 0, errors: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
          totalTokens: 0, cost: 0, topModel: '—',
        });
        continue;
      }

      const burst = rand() > 0.86 ? 2.1 : 1;
      const requests = Math.max(4, Math.round((14 + rand() * 86) * recencyBoost * weekendDip * burst));
      const errors = rand() > 0.72 ? Math.max(1, Math.round(requests * (0.004 + rand() * 0.015))) : 0;
      const input = Math.round(requests * (2600 + rand() * 2400));
      const output = Math.round(requests * (420 + rand() * 480));
      const cacheRead = Math.round(input * (16 + rand() * 14));
      const cacheWrite = Math.round(input * (0.06 + rand() * 0.09));
      const totalTokens = input + output + cacheRead + cacheWrite;
      const cost = Number(((input * 0.000003 + output * 0.000014 + cacheRead * 0.00000028) * (0.9 + rand() * 0.25)).toFixed(2));
      const topModel = MODELS[Math.floor(rand() * 3)].id;

      days.push({
        day: isoDate(date), label: shortDate(date), fullDate: cnDate(date), date,
        requests, errors, input, output, cacheRead, cacheWrite, totalTokens, cost, topModel,
      });
    }
    return days;
  }

  function buildHours(todayRow) {
    const rand = mulberry32(12172026);
    const weights = Array.from({ length: 24 }, (_, h) => {
      if (h >= 9 && h <= 12) return 1.4 + rand() * 0.8;
      if (h >= 14 && h <= 18) return 1.6 + rand() * 0.9;
      if (h >= 20 && h <= 23) return 1.2 + rand() * 0.7;
      return h >= 1 && h <= 6 ? 0.05 * rand() : 0.4 * rand();
    });
    const sumW = weights.reduce((a, b) => a + b, 0);
    return weights.map((w, h) => {
      const ratio = w / sumW;
      const requests = Math.round(todayRow.requests * ratio);
      const input = Math.round(todayRow.input * ratio);
      const output = Math.round(todayRow.output * ratio);
      const cacheRead = Math.round(todayRow.cacheRead * ratio);
      const cacheWrite = Math.round(todayRow.cacheWrite * ratio);
      return {
        label: `${String(h).padStart(2, '0')}:00`,
        fullDate: `今日 ${String(h).padStart(2, '0')}:00 – ${String(h).padStart(2, '0')}:59`,
        requests,
        errors: requests > 12 && rand() > 0.85 ? 1 : 0,
        input, output, cacheRead, cacheWrite,
        totalTokens: input + output + cacheRead + cacheWrite,
        cost: Number((todayRow.cost * ratio).toFixed(2)),
      };
    });
  }

  const allDays = buildDays();
  const todayHours = buildHours(allDays[allDays.length - 1]);

  function aggregate(range) {
    const slice = range === '24h' ? allDays.slice(-1)
      : range === '7d' ? allDays.slice(-7)
      : range === '30d' ? allDays.slice(-30)
      : range === '90d' ? allDays.slice(-90)
      : allDays;

    const totals = slice.reduce((acc, d) => {
      acc.requests += d.requests;
      acc.errors += d.errors;
      acc.input += d.input;
      acc.output += d.output;
      acc.cacheRead += d.cacheRead;
      acc.cacheWrite += d.cacheWrite;
      acc.totalTokens += d.totalTokens;
      acc.cost += d.cost;
      return acc;
    }, { requests: 0, errors: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 });

    const cacheRate = totals.input + totals.cacheRead > 0
      ? totals.cacheRead / (totals.input + totals.cacheRead) : 0;
    const cacheSavings = cacheRate * 0.945;

    const byModel = MODELS.map(m => {
      const tokens = Math.round(totals.totalTokens * m.weight);
      const requests = Math.max(1, Math.round(totals.requests * m.weight));
      const cost = Number(((tokens / 1_000_000) * m.costPerM * 0.62).toFixed(2));
      return { ...m, tokens, requests, cost, share: m.weight };
    });

    const byProject = PROJECTS.map(p => ({
      ...p,
      tokens: Math.round(totals.totalTokens * p.weight),
      requests: Math.max(1, Math.round(totals.requests * p.weight)),
      cost: Number((totals.cost * p.weight).toFixed(2)),
      share: p.weight,
    }));

    const series = range === '24h' ? todayHours
      : range === 'all' ? groupByWeek(slice) : slice;

    return {
      range,
      totals: {
        ...totals,
        cost: Number(totals.cost.toFixed(2)),
        cacheRate,
        cacheSavings,
        avgTps: 34.8,
        avgTtft: 2.9,
      },
      series,
      byModel,
      byProject,
      quotas: QUOTAS,
    };
  }

  function groupByWeek(days) {
    const weeks = [];
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      const first = chunk[0];
      const last = chunk[chunk.length - 1];
      weeks.push(chunk.reduce((acc, d) => {
        acc.requests += d.requests;
        acc.errors += d.errors;
        acc.input += d.input;
        acc.output += d.output;
        acc.cacheRead += d.cacheRead;
        acc.cacheWrite += d.cacheWrite;
        acc.totalTokens += d.totalTokens;
        acc.cost += d.cost;
        return acc;
      }, {
        label: first.label,
        fullDate: `${first.day} 至 ${last.day}`,
        requests: 0, errors: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0,
      }));
    }
    return weeks;
  }

  function formatCompact(n) {
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
  }

  function formatCost(n) {
    return n >= 100 ? `$${n.toFixed(1)}` : `$${n.toFixed(2)}`;
  }

  function formatPct(n) {
    return `${(n * 100).toFixed(1)}%`;
  }

  window.usageSampleData = {
    today: allDays[allDays.length - 1],
    allDays,
    wrapped: WRAPPED_2026,
    aggregate,
    formatCompact,
    formatCost,
    formatPct,
  };
})();
