/**
 * omp-bot 浅色主页 5 套光学动效与配色实验室
 * 彻底告别「白底铺黑噪点/甜粉糊墙」，提供 5 种截然不同的物理渲染模型供实时对比与抉择：
 *   A · 极光丝绸光棱（Aurora Prism Mist）：柔和三棱镜丝绸光谱带 + 细腻光尘微粒，承接 OMP 粉紫青基因
 *   B · 冰川钛银流场（Glacial Titanium Flow）：流畅 3D 正弦丝带流体圆点波（冰川蓝 + 钛银），零锯齿噪点
 *   C · 墨韵素描星轨（Monochrome Ink Stipple）：瑞士建筑级黑白灰极细点阵星轨，唯一彩色留给居中棱镜 π 雕塑
 *   D · 晨曦琥珀琉璃（Warm Dawn Amber × Iris）：暖金香槟 × 珊瑚玫瑰 × 淡紫青晨光粒子地平线
 *   E · 纯静光晕无颗粒（Pure Minimal Halo）：背景零颗粒干扰，仅保留极克制柔和光棱呼吸晕 + 居中粒子反射 π 雕塑
 */
(function initLightLab() {
  const bgCanvas = document.getElementById("labBgCanvas");
  const bgCtx = bgCanvas.getContext("2d");
  const piCanvas = document.getElementById("piLabCanvas");
  const piCtx = piCanvas.getContext("2d");

  const SCHEMES = {
    A: {
      title: "方案 A · 极光丝绸光棱（Aurora Prism Mist）",
      desc: "去掉粗糙像素噪点墙，改用丝绸般柔和的三棱镜折射极光弧（微樱粉 × 薰衣草紫 × 冰青）+ 轻盈漂浮光尘；既保留 OMP 三色基因，又与白底极度融合。",
      bgBase: "#FFFFFF",
      borderGrad: "linear-gradient(135deg, rgba(236,72,153,0.55), rgba(139,92,246,0.62), rgba(6,182,212,0.58))",
      glowShadow: "0 10px 32px rgba(139, 92, 246, 0.14)",
      ctaGrad: "linear-gradient(135deg, #db2777 0%, #7c3aed 55%, #0891b2 100%)",
      accentInk: "#7c3aed",
      costInk: "#0891b2",
      piStops: [[236, 72, 153], [139, 92, 246], [6, 182, 212]],
      poolColors: ["rgba(236,72,153,0.18)", "rgba(139,92,246,0.14)", "rgba(6,182,212,0.12)"],
    },
    B: {
      title: "方案 B · 冰川钛银流场（Glacial Titanium Flow）",
      desc: "Apple / Linear 精工感：用流畅的 3D 丝带流体曲线圆点（冰川蓝 #0EA5E9 + 钛银灰 #94A3B8 + 极微靛蓝）替代杂乱颗粒，理性克制，长时间写代码最护眼。",
      bgBase: "#FAFBFD",
      borderGrad: "linear-gradient(135deg, rgba(14,165,233,0.55), rgba(99,102,241,0.48), rgba(148,163,184,0.45))",
      glowShadow: "0 10px 30px rgba(14, 165, 233, 0.12)",
      ctaGrad: "linear-gradient(135deg, #0284c7 0%, #2563eb 58%, #4f46e5 100%)",
      accentInk: "#0284c7",
      costInk: "#0369a1",
      piStops: [[2, 132, 199], [59, 130, 246], [99, 102, 241]],
      poolColors: ["rgba(14,165,233,0.20)", "rgba(59,130,246,0.12)", "rgba(148,163,184,0.08)"],
    },
    C: {
      title: "方案 C · 墨韵素描星轨（Monochrome Ink Stipple）",
      desc: "瑞士建筑排版美学：背景只用极其细腻的石墨灰/银灰星轨微点阵（零彩色干扰），把全屏唯一的色彩张力全部聚焦在居中的炫彩棱镜 π 雕塑与流光输入边上。",
      bgBase: "#FFFFFF",
      borderGrad: "linear-gradient(135deg, rgba(15,23,42,0.28), rgba(147,98,244,0.55), rgba(0,188,212,0.48))",
      glowShadow: "0 10px 28px rgba(15, 23, 42, 0.08)",
      ctaGrad: "linear-gradient(135deg, #18181b 0%, #3f3f46 100%)",
      accentInk: "#334155",
      costInk: "#0f172a",
      piStops: [[248, 79, 204], [147, 98, 244], [0, 200, 216]],
      poolColors: ["rgba(147,98,244,0.18)", "rgba(0,196,216,0.14)", "rgba(15,23,42,0.06)"],
    },
    D: {
      title: "方案 D · 晨曦琥珀琉璃（Warm Dawn Amber × Iris）",
      desc: "温暖通透的晨光地平线：香槟暖金 + 柔和珊瑚粉 + 浅靛蓝紫的微粒流光弧，破除纯冷白的冰冷感，像日间柔和阳光穿透光学玻璃。",
      bgBase: "#FFFDFA",
      borderGrad: "linear-gradient(135deg, rgba(245,158,11,0.58), rgba(244,114,182,0.52), rgba(129,140,248,0.52))",
      glowShadow: "0 10px 30px rgba(245, 158, 11, 0.13)",
      ctaGrad: "linear-gradient(135deg, #ea580c 0%, #db2777 56%, #7c3aed 100%)",
      accentInk: "#c2410c",
      costInk: "#b45309",
      piStops: [[245, 158, 11], [236, 72, 153], [129, 140, 248]],
      poolColors: ["rgba(245,158,11,0.20)", "rgba(244,114,182,0.15)", "rgba(129,140,248,0.12)"],
    },
    E: {
      title: "方案 E · 纯静光晕无颗粒（Pure Minimal Halo）",
      desc: "极致减法对照项：浅色背景完全不铺背景粒子墙，只保留右下与顶部极柔的透明呼吸棱镜光雾，把全部粒子科技感收敛到居中悬浮的湿镜反射 π 雕塑本身。",
      bgBase: "#FFFFFF",
      borderGrad: "linear-gradient(135deg, rgba(248,79,204,0.45), rgba(147,98,244,0.52), rgba(0,219,228,0.48))",
      glowShadow: "0 10px 30px rgba(147, 98, 244, 0.11)",
      ctaGrad: "linear-gradient(135deg, #d62aa4 0%, #7b42f6 56%, #0b8ea8 100%)",
      accentInk: "#7c3aed",
      costInk: "#0891b2",
      piStops: [[248, 79, 204], [147, 98, 244], [0, 204, 218]],
      poolColors: ["rgba(248,79,204,0.18)", "rgba(147,98,244,0.16)", "rgba(0,219,228,0.14)"],
    },
  };

  let activeScheme = "A";
  let W = window.innerWidth;
  let H = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // 确定性粒子池（用于 A/B/C/D 各自不同的优雅几何流场）
  let seed = 20260417;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // 丝绸光尘粒子（方案 A / D）
  const silkDust = Array.from({ length: 420 }, () => ({
    u: rnd(),
    v: (rnd() - 0.5) * 0.52,
    r: 0.9 + rnd() * 2.1,
    speed: 0.3 + rnd() * 0.7,
    phase: rnd() * Math.PI * 2,
    hue: rnd(),
  }));

  // 3D 流体波点网格（方案 B：64 × 24 = 1,536 颗丝滑圆点组成流畅曲面波带）
  const flowGrid = [];
  for (let row = 0; row < 24; row++) {
    for (let col = 0; col < 64; col++) {
      flowGrid.push({ u: col / 63, v: row / 23, phase: (col * 0.14) + (row * 0.28) });
    }
  }

  // 墨韵星轨微点（方案 C：1,600 颗精致石墨/银灰微粒沿多条极细同心弧线排布）
  const inkOrbit = Array.from({ length: 1600 }, () => ({
    orbit: Math.floor(rnd() * 14),
    angle: -2.65 + rnd() * 1.18,
    jitter: (rnd() - 0.5) * 18,
    r: 0.7 + rnd() * 1.15,
    phase: rnd() * Math.PI * 2,
    shade: rnd(),
  }));

  function resizeBg() {
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    bgCanvas.width = Math.floor(W * dpr);
    bgCanvas.height = Math.floor(H * dpr);
    bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function renderBackground(t) {
    const cfg = SCHEMES[activeScheme];
    bgCtx.fillStyle = cfg.bgBase;
    bgCtx.fillRect(0, 0, W, H);

    if (activeScheme === "A") {
      // 方案 A：极光丝绸光棱 —— 3 条层叠半透明柔和丝绸光谱弧 + 细腻折射光尘
      const bands = [
        { yOff: 0.08, amp: 46, c1: "rgba(236,72,153,0.16)", c2: "rgba(139,92,246,0.15)", c3: "rgba(6,182,212,0.16)", w: 210 },
        { yOff: 0.14, amp: 32, c1: "rgba(139,92,246,0.12)", c2: "rgba(6,182,212,0.14)", c3: "rgba(236,72,153,0.10)", w: 150 },
        { yOff: 0.03, amp: 24, c1: "rgba(6,182,212,0.14)", c2: "rgba(167,139,250,0.12)", c3: "rgba(244,114,182,0.10)", w: 96 },
      ];
      bgCtx.save();
      bgCtx.filter = "blur(36px)";
      bands.forEach((b, bi) => {
        bgCtx.beginPath();
        const grad = bgCtx.createLinearGradient(W * 0.25, H, W, H * 0.1);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(0.28, b.c1);
        grad.addColorStop(0.62, b.c2);
        grad.addColorStop(0.9, b.c3);
        grad.addColorStop(1, "rgba(255,255,255,0)");
        bgCtx.strokeStyle = grad;
        bgCtx.lineWidth = b.w;
        bgCtx.lineCap = "round";
        for (let i = 0; i <= 24; i++) {
          const u = i / 24;
          const x = W * (0.28 + u * 0.80);
          const y = H * (1.06 - u * 0.90 + b.yOff) + Math.sin(u * 4.5 - t * 0.55 + bi * 1.4) * b.amp;
          if (i === 0) bgCtx.moveTo(x, y); else bgCtx.lineTo(x, y);
        }
        bgCtx.stroke();
      });
      bgCtx.restore();

      // 细腻棱镜星尘粒子（柔和圆点，零粗糙锯齿）
      for (const p of silkDust) {
        const u = (p.u + t * 0.012 * p.speed) % 1;
        const x = W * (0.28 + u * 0.78 + p.v * 0.35);
        const y = H * (1.04 - u * 0.88 + p.v * 0.42) + Math.sin(u * 5.2 - t * 0.7 + p.phase) * 26;
        const alpha = (0.28 + 0.44 * (0.5 + 0.5 * Math.sin(t * 1.8 + p.phase))) * (1 - Math.abs(p.v) * 2.8);
        if (alpha <= 0.02) continue;
        const col = p.hue < 0.33 ? "236,72,153" : p.hue < 0.68 ? "124,58,237" : "6,182,212";
        bgCtx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
        bgCtx.beginPath();
        bgCtx.arc(x, y, p.r, 0, Math.PI * 2);
        bgCtx.fill();
      }
    } else if (activeScheme === "B") {
      // 方案 B：冰川钛银流场 —— 极低饱和柔和冰蓝光底 + 1,536 颗丝滑 3D 波浪流体圆点
      const g = bgCtx.createRadialGradient(W * 0.86, H * 0.78, 20, W * 0.82, H * 0.74, W * 0.58);
      g.addColorStop(0, "rgba(14,165,233,0.11)");
      g.addColorStop(0.5, "rgba(99,102,241,0.06)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      bgCtx.fillStyle = g;
      bgCtx.fillRect(0, 0, W, H);

      for (const pt of flowGrid) {
        const wave = Math.sin(pt.u * 7.5 - t * 0.9 + pt.v * 3.4) * 32 + Math.cos(pt.u * 13.0 + pt.v * 5.0 - t * 0.5) * 11;
        const x = W * (0.24 + pt.u * 0.84 + pt.v * 0.24);
        const y = H * (1.06 - pt.u * 0.86 + pt.v * 0.34) + wave * (0.55 + (1 - pt.v) * 0.55);
        const crest = Math.exp(-Math.pow((pt.v - 0.14) * 3.6, 2));
        const r = 1.0 + crest * 1.45;
        const alpha = (0.14 + crest * 0.54) * (1 - pt.v * 0.55);
        const col = crest > 0.45 ? "14,165,233" : pt.u > 0.55 ? "79,70,229" : "100,116,139";
        bgCtx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
        bgCtx.beginPath();
        bgCtx.arc(x, y, r, 0, Math.PI * 2);
        bgCtx.fill();
      }
    } else if (activeScheme === "C") {
      // 方案 C：墨韵素描星轨 —— 极细同心圆弧线 + 石墨银灰微点阵（色彩全留给居中 π 雕塑）
      const cx = W * 1.24;
      const cy = H * 1.44;
      const baseR = Math.hypot(cx - W * 0.62, cy - H * 0.70);
      bgCtx.strokeStyle = "rgba(15, 23, 42, 0.045)";
      bgCtx.lineWidth = 1;
      for (let k = 0; k < 10; k++) {
        bgCtx.beginPath();
        bgCtx.arc(cx, cy, baseR - k * 36 + Math.sin(t * 0.4 + k) * 4, -2.7, -1.5);
        bgCtx.stroke();
      }
      for (const p of inkOrbit) {
        const ang = p.angle + Math.sin(t * 0.25 + p.phase) * 0.014;
        const rad = baseR - p.orbit * 26 + p.jitter;
        const x = cx + Math.cos(ang) * rad;
        const y = cy + Math.sin(ang) * rad;
        if (x < 0 || x > W || y < 0 || y > H) continue;
        const rimBoost = Math.exp(-p.orbit * 0.22);
        const alpha = (0.12 + rimBoost * 0.46) * (0.65 + 0.35 * Math.sin(t * 1.6 + p.phase));
        const tone = p.shade < 0.35 ? "15,23,42" : p.shade < 0.7 ? "71,85,105" : "148,163,184";
        bgCtx.fillStyle = `rgba(${tone},${alpha.toFixed(3)})`;
        bgCtx.beginPath();
        bgCtx.arc(x, y, p.r, 0, Math.PI * 2);
        bgCtx.fill();
      }
    } else if (activeScheme === "D") {
      // 方案 D：晨曦琥珀琉璃 —— 温暖晨光弧带 + 琥珀金/珊瑚/紫晶微粒
      bgCtx.save();
      bgCtx.filter = "blur(44px)";
      const g1 = bgCtx.createRadialGradient(W * 0.85, H * 0.78, 12, W * 0.82, H * 0.74, W * 0.56);
      g1.addColorStop(0, "rgba(245,158,11,0.20)");
      g1.addColorStop(0.42, "rgba(251,113,133,0.14)");
      g1.addColorStop(0.78, "rgba(129,140,248,0.10)");
      g1.addColorStop(1, "rgba(255,253,250,0)");
      bgCtx.fillStyle = g1;
      bgCtx.fillRect(0, 0, W, H);
      bgCtx.restore();

      for (const p of silkDust) {
        const u = (p.u + t * 0.011 * p.speed) % 1;
        const x = W * (0.28 + u * 0.78 + p.v * 0.36);
        const y = H * (1.04 - u * 0.86 + p.v * 0.42) + Math.sin(u * 4.8 - t * 0.65 + p.phase) * 22;
        const alpha = (0.30 + 0.46 * (0.5 + 0.5 * Math.sin(t * 1.7 + p.phase))) * (1 - Math.abs(p.v) * 2.6);
        if (alpha <= 0.02) continue;
        const col = p.hue < 0.4 ? "245,158,11" : p.hue < 0.74 ? "244,63,94" : "99,102,241";
        bgCtx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
        bgCtx.beginPath();
        bgCtx.arc(x, y, p.r, 0, Math.PI * 2);
        bgCtx.fill();
      }
    } else {
      // 方案 E：纯静光晕无颗粒 —— 极克制呼吸棱镜底晕，把全部细节留给居中粒子 π 雕塑
      const pulse = 0.92 + 0.08 * Math.sin(t * 0.9);
      const g1 = bgCtx.createRadialGradient(W * 0.86, H * 0.86, 10, W * 0.86, H * 0.86, W * 0.48 * pulse);
      g1.addColorStop(0, "rgba(147,98,244,0.10)");
      g1.addColorStop(0.45, "rgba(0,219,228,0.06)");
      g1.addColorStop(1, "rgba(255,255,255,0)");
      bgCtx.fillStyle = g1;
      bgCtx.fillRect(0, 0, W, H);

      const g2 = bgCtx.createRadialGradient(W * 0.55, H * 0.24, 10, W * 0.55, H * 0.24, W * 0.32);
      g2.addColorStop(0, "rgba(248,79,204,0.065)");
      g2.addColorStop(1, "rgba(255,255,255,0)");
      bgCtx.fillStyle = g2;
      bgCtx.fillRect(0, 0, W, H);
    }
  }

  // ---- 联动居中赛博粒子 + 湿镜反射 π 雕塑（随 5 套配色自动同步光学材质） ----
  const PW = 540, PH = 264, LSIZE = 166, OX = (PW - LSIZE) * 0.5, OY = 16, HY = OY + LSIZE * 0.905;
  piCanvas.width = Math.floor(PW * dpr);
  piCanvas.height = Math.floor(PH * dpr);
  const off = document.createElement("canvas");
  off.width = piCanvas.width;
  off.height = piCanvas.height;
  const offCtx = off.getContext("2d");

  function insidePi(nx, ny) {
    const x = nx - (0.5 - ny) * 0.08;
    if (ny >= 0.10 && ny <= 0.255 && x >= 0.10 && x <= 0.90) return { hit: true, zone: "top" };
    if (ny > 0.255 && ny <= 0.88 && x >= 0.58 && x <= 0.745) return { hit: true, zone: "right" };
    if (ny > 0.255 && ny <= 0.56 && x >= 0.255 && x <= 0.42) return { hit: true, zone: "left" };
    if (ny > 0.56 && ny <= 0.80 && x >= 0.255 && x <= 0.42) return { hit: true, zone: "halftone", fade: 1 - (ny - 0.56) / 0.24 };
    return { hit: false };
  }
  function tracePi(ctx) {
    const p = (x, y) => [OX + (x + (0.5 - y) * 0.08) * LSIZE, OY + y * LSIZE];
    const pts = [p(0.10,0.10),p(0.90,0.10),p(0.90,0.255),p(0.745,0.255),p(0.745,0.88),p(0.58,0.88),p(0.58,0.255),p(0.42,0.255),p(0.42,0.58),p(0.255,0.58),p(0.255,0.255),p(0.10,0.255)];
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }
  const piPts = [];
  let g2 = 0;
  while (piPts.length < 1300 && g2 < 26000) {
    g2++;
    const nx = 0.08 + rnd() * 0.84, ny = 0.08 + rnd() * 0.82;
    const h = insidePi(nx, ny);
    if (!h.hit) continue;
    if (h.zone === "halftone" && rnd() > h.fade * 0.95) continue;
    if (h.zone !== "halftone" && rnd() > 0.35) continue;
    piPts.push({ bx: OX + nx * LSIZE, by: OY + ny * LSIZE, diag: (nx + ny) * 0.5, halftone: h.zone === "halftone", fade: h.fade ?? 1, s: 1.0 + rnd() * 1.2, ph: rnd() * 6.28 });
  }

  function sampleStops(stops, ratio, shine) {
    const c = Math.max(0, Math.min(1, ratio));
    const idx = c * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(idx));
    const f = idx - i;
    const a = stops[i], b = stops[i + 1];
    const r = a[0] + (b[0] - a[0]) * f;
    const g = a[1] + (b[1] - a[1]) * f;
    const bl = a[2] + (b[2] - a[2]) * f;
    return [Math.round(r + (255 - r) * shine), Math.round(g + (255 - g) * shine), Math.round(bl + (255 - bl) * shine)];
  }

  function renderPi(t) {
    const cfg = SCHEMES[activeScheme];
    const shinePos = ((t * 0.34) % 1.8) - 0.35;
    const floatY = Math.sin(t * 1.45) * 2.2;

    offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    offCtx.clearRect(0, 0, PW, PH);
    offCtx.save();
    offCtx.translate(0, floatY);

    tracePi(offCtx);
    const g = offCtx.createLinearGradient(OX, OY, OX + LSIZE, OY + LSIZE);
    g.addColorStop(0, `rgba(${cfg.piStops[0].join(",")}, 0.94)`);
    g.addColorStop(0.5, `rgba(${cfg.piStops[1].join(",")}, 0.92)`);
    g.addColorStop(1, `rgba(${cfg.piStops[2].join(",")}, 0.95)`);
    offCtx.fillStyle = g;
    offCtx.fill();

    offCtx.save();
    tracePi(offCtx);
    offCtx.clip();
    offCtx.fillStyle = "rgba(255,255,255,0.16)";
    for (let sy = OY; sy < OY + LSIZE; sy += 3.5) offCtx.fillRect(OX, sy, LSIZE, 1);
    const bx = OX + (shinePos - 0.1) * LSIZE * 1.45;
    const sg = offCtx.createLinearGradient(bx - 40, OY, bx + 40, OY + LSIZE);
    sg.addColorStop(0, "rgba(255,255,255,0)");
    sg.addColorStop(0.5, "rgba(255,255,255,0.85)");
    sg.addColorStop(1, "rgba(255,255,255,0)");
    offCtx.fillStyle = sg;
    offCtx.fillRect(OX - 20, OY - 10, LSIZE + 40, LSIZE + 20);
    offCtx.restore();

    tracePi(offCtx);
    offCtx.lineWidth = 1.25;
    offCtx.strokeStyle = "rgba(255,255,255,0.85)";
    offCtx.stroke();

    for (const pt of piPts) {
      const sh = Math.max(0, 1 - Math.abs(pt.diag - shinePos) / 0.18);
      const [r, gr, bl] = sampleStops(cfg.piStops, pt.diag, sh * 0.7);
      const a = (pt.halftone ? (0.4 + pt.fade * 0.6) : 0.72) * (0.65 + 0.35 * Math.sin(t * 2.2 + pt.ph));
      offCtx.fillStyle = `rgba(${r},${gr},${bl},${a.toFixed(3)})`;
      offCtx.fillRect(pt.bx + Math.sin(t + pt.ph) * (pt.halftone ? 1.8 : 0.4), pt.by + Math.cos(t + pt.ph) * (pt.halftone ? 1.4 : 0.2), pt.s, pt.s);
    }
    offCtx.restore();

    piCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    piCtx.clearRect(0, 0, PW, PH);

    // 底部柔和光学焦散池
    piCtx.save();
    piCtx.translate(PW * 0.5, HY + 4);
    piCtx.scale(1, 0.22);
    const pg = piCtx.createRadialGradient(0, 0, 6, 0, 0, 150);
    pg.addColorStop(0, cfg.poolColors[0]);
    pg.addColorStop(0.5, cfg.poolColors[1]);
    pg.addColorStop(1, "rgba(255,255,255,0)");
    piCtx.fillStyle = pg;
    piCtx.beginPath();
    piCtx.arc(0, 0, 150, 0, Math.PI * 2);
    piCtx.fill();
    piCtx.restore();

    // 湿镜波纹倒影
    const reflH = PH - HY - 6;
    piCtx.save();
    piCtx.beginPath();
    piCtx.rect(0, HY, PW, reflH);
    piCtx.clip();
    for (let dy = 0; dy < reflH; dy += 2.5) {
      const pr = dy / reflH;
      const rip = Math.sin(dy * 0.22 - t * 2.2) * (0.5 + pr * 3.8);
      const sy = HY - dy * 1.12;
      if (sy < 0) break;
      piCtx.globalAlpha = Math.pow(1 - pr, 1.85) * 0.32;
      piCtx.drawImage(off, 0, sy * dpr, PW * dpr, 2.5 * dpr, rip, HY + dy, PW, 3);
    }
    piCtx.restore();
    piCtx.globalAlpha = 1;

    // 1px 地平光丝
    const lg = piCtx.createLinearGradient(PW * 0.16, HY, PW * 0.84, HY);
    lg.addColorStop(0, "rgba(0,0,0,0)");
    lg.addColorStop(0.3, cfg.poolColors[0]);
    lg.addColorStop(0.5, cfg.poolColors[1]);
    lg.addColorStop(0.7, cfg.poolColors[2]);
    lg.addColorStop(1, "rgba(0,0,0,0)");
    piCtx.fillStyle = lg;
    piCtx.fillRect(PW * 0.16, HY - 0.5, PW * 0.68, 1);

    piCtx.drawImage(off, 0, 0, PW * dpr, PH * dpr, 0, 0, PW, PH);
  }

  function applyScheme(id) {
    activeScheme = SCHEMES[id] ? id : "A";
    const cfg = SCHEMES[activeScheme];
    document.querySelectorAll(".lab-tab").forEach((b) => b.classList.toggle("active", b.dataset.scheme === activeScheme));
    document.getElementById("labCaption").innerHTML = `<strong>${cfg.title}</strong><span>${cfg.desc}</span>`;
    const shell = document.getElementById("labComposerShell");
    shell.style.background = cfg.borderGrad;
    shell.style.boxShadow = cfg.glowShadow;
    document.getElementById("labSendBtn").style.background = cfg.ctaGrad;
    document.getElementById("labThinkAccent").style.color = cfg.accentInk;
    document.getElementById("labCostVal").style.color = cfg.costInk;
    document.getElementById("labTopBeam").style.background = cfg.borderGrad;
  }

  document.querySelectorAll(".lab-tab").forEach((b) => {
    b.onclick = () => applyScheme(b.dataset.scheme);
  });

  const t0 = performance.now();
  function tick(now) {
    const t = (now - t0) * 0.001;
    renderBackground(t);
    renderPi(t);
    requestAnimationFrame(tick);
  }

  window.addEventListener("resize", resizeBg);
  resizeBg();
  applyScheme(new URLSearchParams(location.search).get("scheme") || "A");
  requestAnimationFrame(tick);

  window.OmpLightLab = { applyScheme };
})();
