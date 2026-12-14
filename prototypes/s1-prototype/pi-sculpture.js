/**
 * omp-bot 赛博科技粒子与湿镜反射 π 雕塑引擎（SIGGRAPH 级新建会话主视觉）
 *
 * 图形学构成（60fps 高 DPI 离屏分层合成 + 实时交互物理场）：
 * 1. 忠实 OMP 非对称几何 π 轮廓（平直顶梁 + 半调粒子化消融左腿 + 垂直延展锐利右腿）；
 * 2. 多层光学材质本体：
 *    - 3D 透视斜切光棱渐变与暗部金属质感内芯
 *    - 锐利菲涅尔边缘高光轮廓 + 动态斜向激光扫掠高光带（caustic specular sweep）
 *    - 2,400 颗附着于 π 几何体与消融左腿的量子粒子，支持鼠标靠近排斥磁力场 + 弹簧回弹；
 * 3. 实时镜面地板反射系统（Wet-Glass Floor Reflection）：
 *    - 离屏缓冲将当帧完整的粒子与流光 π 垂直倒置投影至下方反射面
 *    - 叠加水平水波/扫描线微畸变、渐进模糊、菲涅尔衰减遮罩与底部青-紫-品红霓虹焦散光池；
 * 4. 完整深色（曜石霓虹棱镜）与浅色（铂金钴青光学晶体）双主题材质自适应。
 */
(function initCyberPiSculpture() {
  let rafId = 0;
  let activeCanvas = null;
  let cleanupListeners = null;

  // 精确 OMP 几何 π 在归一化 [0..1]×[0..1] 坐标系内的多边形与半调区域判定
  function insidePiBody(nx, ny) {
    // 顶部横梁: x in [0.10, 0.90], y in [0.10, 0.255] (微带赛博斜切角)
    const slant = (0.5 - ny) * 0.08;
    const x = nx - slant;
    if (ny >= 0.10 && ny <= 0.255 && x >= 0.10 && x <= 0.90) return { hit: true, zone: "top" };
    // 右腿（完整垂直延伸）: x in [0.58, 0.745], y in [0.255, 0.88]
    if (ny > 0.255 && ny <= 0.88 && x >= 0.58 && x <= 0.745) return { hit: true, zone: "right" };
    // 左腿上部（实体段）: x in [0.255, 0.42], y in [0.255, 0.56]
    if (ny > 0.255 && ny <= 0.56 && x >= 0.255 && x <= 0.42) return { hit: true, zone: "left" };
    // 左腿下部（半调粒子化消融段）: x in [0.255, 0.42], y in (0.56, 0.80]
    if (ny > 0.56 && ny <= 0.80 && x >= 0.255 && x <= 0.42) {
      return { hit: true, zone: "halftone", fade: 1 - (ny - 0.56) / 0.24 };
    }
    return { hit: false };
  }

  function isEdgePoint(nx, ny) {
    const eps = 0.015;
    if (!insidePiBody(nx, ny).hit) return false;
    return (
      !insidePiBody(nx + eps, ny).hit ||
      !insidePiBody(nx - eps, ny).hit ||
      !insidePiBody(nx, ny + eps).hit ||
      !insidePiBody(nx, ny - eps).hit
    );
  }

  function tracePiPath(ctx, ox, oy, size) {
    // 精准几何斜切赛博 π 矢量路径（左腿实体到 y=0.58，下部由量子粒子矩阵接力消融！）
    const p = (x, y) => [ox + (x + (0.5 - y) * 0.08) * size, oy + y * size];
    ctx.beginPath();
    const pts = [
      p(0.10, 0.10),
      p(0.90, 0.10),
      p(0.90, 0.255),
      p(0.745, 0.255),
      p(0.745, 0.88),
      p(0.58, 0.88),
      p(0.58, 0.255),
      p(0.42, 0.255),
      p(0.42, 0.58),
      p(0.255, 0.58),
      p(0.255, 0.255),
      p(0.10, 0.255),
    ];
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  function mount(canvas) {
    unmount();
    if (!canvas) return;
    activeCanvas = canvas;
    const ctx = canvas.getContext("2d");

    // 离屏缓冲：专门渲染主体 π（实体 + 扫光 + 粒子），再一次性高效生成带波纹衰减的镜面反射
    const off = document.createElement("canvas");
    const offCtx = off.getContext("2d");

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 540;
    const H = 264;
    const LOGO_SIZE = 166;
    const OX = (W - LOGO_SIZE) * 0.5;
    const OY = 16;
    const HORIZON_Y = OY + LOGO_SIZE * 0.905; // 反射水平面精准贴在右腿底端微下方

    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    off.width = Math.floor(W * dpr);
    off.height = Math.floor(H * dpr);

    // 生成 2,350 颗附着于 π 本体、边缘、半调消融左腿及外逸星尘的粒子
    let seed = 19608881;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const particles = [];
    // 1) 1,450 颗表面/边缘高密赛博粒子 + 左腿半调量子矩阵粒子
    let guard = 0;
    while (particles.length < 1450 && guard < 32000) {
      guard++;
      const nx = 0.08 + rnd() * 0.84;
      const ny = 0.08 + rnd() * 0.82;
      const hit = insidePiBody(nx, ny);
      if (!hit.hit) continue;
      const edge = isEdgePoint(nx, ny);
      if (hit.zone === "halftone") {
        // 半调消融段越往下越疏，形成极具科技感的像素化解体尾迹
        if (rnd() > hit.fade * 0.95) continue;
      } else if (!edge && rnd() > 0.34) {
        continue;
      }
      const bx = OX + nx * LOGO_SIZE;
      const by = OY + ny * LOGO_SIZE;
      particles.push({
        bx,
        by,
        x: bx,
        y: by,
        vx: 0,
        vy: 0,
        edge,
        halftone: hit.zone === "halftone",
        fade: hit.fade ?? 1,
        diag: (nx + ny) * 0.5,
        size: edge ? 1.15 + rnd() * 1.1 : hit.zone === "halftone" ? 1.45 + rnd() * 1.15 : 0.85 + rnd() * 0.95,
        phase: rnd() * Math.PI * 2,
        driftSpeed: 0.5 + rnd() * 1.1,
      });
    }

    // 2) 320 颗从半调左腿与边缘逸散漂浮的微光量子碎粒
    for (let i = 0; i < 320; i++) {
      const fromHalftone = i < 190;
      const nx = fromHalftone ? 0.22 + rnd() * 0.24 : 0.06 + rnd() * 0.88;
      const ny = fromHalftone ? 0.55 + rnd() * 0.36 : 0.08 + rnd() * 0.84;
      const bx = OX + nx * LOGO_SIZE + (rnd() - 0.5) * 14;
      const by = OY + ny * LOGO_SIZE + (rnd() - 0.5) * 14;
      particles.push({
        bx,
        by,
        x: bx,
        y: by,
        vx: 0,
        vy: 0,
        ambient: true,
        fromHalftone,
        diag: (nx + ny) * 0.5,
        size: 0.75 + rnd() * 1.25,
        phase: rnd() * Math.PI * 2,
        driftSpeed: 0.6 + rnd() * 1.3,
      });
    }

    let mouseX = -999;
    let mouseY = -999;
    const onMove = (ev) => {
      const rect = canvas.getBoundingClientRect();
      mouseX = ((ev.clientX - rect.left) / rect.width) * W;
      mouseY = ((ev.clientY - rect.top) / rect.height) * H;
    };
    const onLeave = () => { mouseX = -999; mouseY = -999; };
    window.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseleave", onLeave);
    cleanupListeners = () => {
      window.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseleave", onLeave);
    };

    const startTs = performance.now();

    function samplePrism(diag, isLight, shineBoost) {
      const stops = isLight
        ? [
            [248, 79, 204],  // 方案 E 宝石品红 #F84FCC
            [147, 98, 244],  // 棱镜紫 #9362F4
            [0, 204, 218],   // 琉璃青 #00CCDA
          ]
        : [
            [248, 79, 204],  // 电光品红 #F84FCC
            [147, 98, 244],  // 棱镜紫 #9362F4
            [0, 219, 228],   // 赛博青 #00DBE4
          ];
      const c = Math.max(0, Math.min(1, diag));
      const idx = c * (stops.length - 1);
      const i = Math.min(stops.length - 2, Math.floor(idx));
      const f = idx - i;
      const a = stops[i];
      const b = stops[i + 1];
      const r = a[0] + (b[0] - a[0]) * f;
      const g = a[1] + (b[1] - a[1]) * f;
      const bl = a[2] + (b[2] - a[2]) * f;
      const hi = isLight ? 255 : 255;
      return [
        Math.round(r + (hi - r) * shineBoost),
        Math.round(g + (hi - g) * shineBoost),
        Math.round(bl + (hi - bl) * shineBoost),
      ];
    }

    function render(now) {
      if (!activeCanvas || !activeCanvas.isConnected) {
        unmount();
        return;
      }
      const t = (now - startTs) * 0.001;
      const isLight = (document.documentElement.getAttribute("data-theme") || "dark") === "light";
      const shimmerOn = document.documentElement.getAttribute("data-shimmer") !== "off";
      const shinePos = shimmerOn ? ((t * 0.34) % 1.8) - 0.35 : 0.45;
      const hoverFloat = Math.sin(t * 1.45) * 2.4;

      // ---- 1. 在离屏画布绘制主体赛博棱镜 π ----
      offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      offCtx.clearRect(0, 0, W, H);
      offCtx.save();
      offCtx.translate(0, hoverFloat);

      // 1a. 背部体积能量光晕（仅在 π 本体周围呈现深邃霓虹光场）
      const backGlowL = offCtx.createRadialGradient(OX + LOGO_SIZE * 0.34, OY + LOGO_SIZE * 0.38, 6, OX + LOGO_SIZE * 0.34, OY + LOGO_SIZE * 0.38, 86);
      if (isLight) {
        backGlowL.addColorStop(0, "rgba(124, 58, 237, 0.22)");
        backGlowL.addColorStop(0.55, "rgba(79, 70, 229, 0.08)");
        backGlowL.addColorStop(1, "rgba(255, 255, 255, 0)");
      } else {
        backGlowL.addColorStop(0, "rgba(248, 79, 204, 0.34)");
        backGlowL.addColorStop(0.5, "rgba(147, 98, 244, 0.14)");
        backGlowL.addColorStop(1, "rgba(0, 0, 0, 0)");
      }
      offCtx.fillStyle = backGlowL;
      offCtx.fillRect(OX - 60, OY - 30, LOGO_SIZE + 120, LOGO_SIZE + 60);

      const backGlowR = offCtx.createRadialGradient(OX + LOGO_SIZE * 0.72, OY + LOGO_SIZE * 0.62, 6, OX + LOGO_SIZE * 0.72, OY + LOGO_SIZE * 0.62, 82);
      if (isLight) {
        backGlowR.addColorStop(0, "rgba(2, 132, 199, 0.20)");
        backGlowR.addColorStop(1, "rgba(255, 255, 255, 0)");
      } else {
        backGlowR.addColorStop(0, "rgba(0, 219, 228, 0.32)");
        backGlowR.addColorStop(1, "rgba(0, 0, 0, 0)");
      }
      offCtx.fillStyle = backGlowR;
      offCtx.fillRect(OX - 40, OY - 20, LOGO_SIZE + 100, LOGO_SIZE + 60);

      // 1b. 主体玻璃棱镜切面填充（含内部晶体微暗层与斜向渐变）
      tracePiPath(offCtx, OX, OY, LOGO_SIZE);
      const bodyGrad = offCtx.createLinearGradient(OX, OY, OX + LOGO_SIZE, OY + LOGO_SIZE);
      if (isLight) {
        bodyGrad.addColorStop(0, "rgba(248, 79, 204, 0.92)");
        bodyGrad.addColorStop(0.48, "rgba(147, 98, 244, 0.90)");
        bodyGrad.addColorStop(1, "rgba(0, 204, 218, 0.94)");
      } else {
        bodyGrad.addColorStop(0, "rgba(248, 79, 204, 0.92)");
        bodyGrad.addColorStop(0.48, "rgba(147, 98, 244, 0.90)");
        bodyGrad.addColorStop(1, "rgba(0, 219, 228, 0.95)");
      }
      offCtx.fillStyle = bodyGrad;
      offCtx.fill();

      // 1c. 裁切至本体内部绘制：赛博精密扫描微纹 + 实时斜向激光高光带（caustic shine blade）
      offCtx.save();
      tracePiPath(offCtx, OX, OY, LOGO_SIZE);
      offCtx.clip();

      // 细微水平科技栅格线，增加金属/芯片雕刻质感
      offCtx.fillStyle = isLight ? "rgba(255,255,255,0.14)" : "rgba(5,5,10,0.16)";
      for (let sy = OY; sy < OY + LOGO_SIZE; sy += 3.5) {
        offCtx.fillRect(OX, sy, LOGO_SIZE, 1);
      }

      // 动态斜向高光刃扫掠
      const bladeX = OX + (shinePos - 0.1) * LOGO_SIZE * 1.45;
      const shineGrad = offCtx.createLinearGradient(bladeX - 42, OY, bladeX + 42, OY + LOGO_SIZE);
      shineGrad.addColorStop(0, "rgba(255,255,255,0)");
      shineGrad.addColorStop(0.45, "rgba(255,255,255,0.18)");
      shineGrad.addColorStop(0.50, isLight ? "rgba(255,255,255,0.88)" : "rgba(255,255,255,0.78)");
      shineGrad.addColorStop(0.56, "rgba(255,255,255,0.16)");
      shineGrad.addColorStop(1, "rgba(255,255,255,0)");
      offCtx.fillStyle = shineGrad;
      offCtx.fillRect(OX - 20, OY - 10, LOGO_SIZE + 40, LOGO_SIZE + 20);
      offCtx.restore();

      // 1d. 锐利菲涅尔玻璃边缘描边高光
      tracePiPath(offCtx, OX, OY, LOGO_SIZE);
      const rimGrad = offCtx.createLinearGradient(OX, OY, OX + LOGO_SIZE, OY + LOGO_SIZE);
      rimGrad.addColorStop(0, isLight ? "rgba(255,255,255,0.85)" : "rgba(255, 196, 244, 0.92)");
      rimGrad.addColorStop(0.5, isLight ? "rgba(199, 210, 254, 0.72)" : "rgba(255, 255, 255, 0.65)");
      rimGrad.addColorStop(1, isLight ? "rgba(186, 230, 253, 0.95)" : "rgba(170, 252, 255, 0.96)");
      offCtx.lineWidth = 1.35;
      offCtx.strokeStyle = rimGrad;
      offCtx.stroke();

      // 1e. 2,350 颗赛博量子粒子（含半调消融左腿与鼠标磁力排斥弹簧）
      if (!isLight) offCtx.globalCompositeOperation = "lighter";
      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        const driftX = pt.ambient
          ? Math.sin(t * pt.driftSpeed + pt.phase) * (pt.fromHalftone ? 6.5 : 10.5)
          : pt.halftone
            ? Math.sin(t * 1.4 + pt.phase) * 1.8
            : Math.sin(t * 1.1 + pt.phase) * 0.55;
        const driftY = pt.ambient
          ? (pt.fromHalftone ? ((t * 14 * pt.driftSpeed + pt.phase * 9) % 28) - 6 : Math.cos(t * pt.driftSpeed + pt.phase) * 8)
          : pt.halftone
            ? Math.cos(t * 1.6 + pt.phase) * 1.4
            : 0;

        const tx = pt.bx + driftX;
        const ty = pt.by + driftY;

        // 鼠标交互排斥磁力场
        const dx = pt.x - mouseX;
        const dy = pt.y - (mouseY - hoverFloat);
        const d2 = dx * dx + dy * dy;
        if (d2 < 3600 && d2 > 0.1) {
          const dist = Math.sqrt(d2);
          const force = (1 - dist / 60) * 2.4;
          pt.vx += (dx / dist) * force;
          pt.vy += (dy / dist) * force;
        }
        // 阻尼弹簧回弹至精准 π 几何位置
        pt.vx = (pt.vx + (tx - pt.x) * 0.14) * 0.78;
        pt.vy = (pt.vy + (ty - pt.y) * 0.14) * 0.78;
        pt.x += pt.vx;
        pt.y += pt.vy;

        const shineHit = Math.max(0, 1 - Math.abs(pt.diag - shinePos) / 0.18);
        const twinkle = 0.62 + 0.38 * Math.sin(t * 2.6 * pt.driftSpeed + pt.phase);
        const alpha = pt.ambient
          ? (pt.fromHalftone ? 0.68 : 0.44) * twinkle
          : pt.halftone
            ? (0.45 + pt.fade * 0.55) * twinkle
            : (pt.edge ? 0.92 : 0.52) * twinkle;

        const [r, g, b] = samplePrism(pt.diag, isLight, shineHit * 0.75);
        offCtx.fillStyle = `rgba(${r},${g},${b},${Math.min(1, alpha).toFixed(3)})`;
        const s = pt.size * (1 + shineHit * 0.45);
        offCtx.fillRect(pt.x - s * 0.5, pt.y - s * 0.5, s, s);
      }
      offCtx.globalCompositeOperation = "source-over";
      offCtx.restore();

      // ---- 2. 主画布合成：底部霓虹焦散光池 + 湿镜波纹倒影 + 水平地平光丝 + 清晰主体 ----
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // 2a. 反射地面霓虹焦散光池（左品红/靛紫 + 右电青的扁平椭圆折射）
      ctx.save();
      ctx.translate(W * 0.5, HORIZON_Y + 4);
      ctx.scale(1, 0.22);
      const poolGrad = ctx.createRadialGradient(0, 0, 6, 0, 0, 155);
      if (isLight) {
        poolGrad.addColorStop(0, "rgba(147, 98, 244, 0.22)");
        poolGrad.addColorStop(0.45, "rgba(248, 79, 204, 0.13)");
        poolGrad.addColorStop(0.75, "rgba(0, 204, 218, 0.10)");
        poolGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
      } else {
        poolGrad.addColorStop(0, "rgba(147, 98, 244, 0.44)");
        poolGrad.addColorStop(0.45, "rgba(0, 219, 228, 0.22)");
        poolGrad.addColorStop(0.75, "rgba(248, 79, 204, 0.12)");
        poolGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      }
      ctx.fillStyle = poolGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 155, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2b. 实时垂直倒置湿镜反射（逐行带轻微水波横向偏移与菲涅尔距离衰减！）
      const reflHeight = H - HORIZON_Y - 6;
      const sliceH = 2.5;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, HORIZON_Y, W, reflHeight);
      ctx.clip();
      for (let dy = 0; dy < reflHeight; dy += sliceH) {
        const progress = dy / reflHeight; // 0 (近地平线清晰) -> 1 (远端消融)
        const ripple = Math.sin(dy * 0.22 - t * 2.4) * (0.6 + progress * 4.2);
        const srcY = HORIZON_Y - dy * 1.12;
        if (srcY < 0) break;
        const alpha = Math.pow(1 - progress, 1.85) * (isLight ? 0.34 : 0.46);
        if (alpha <= 0.01) continue;
        ctx.globalAlpha = alpha;
        ctx.drawImage(
          off,
          0,
          srcY * dpr,
          W * dpr,
          sliceH * dpr,
          ripple,
          HORIZON_Y + dy,
          W,
          sliceH + 0.5,
        );
      }
      ctx.restore();
      ctx.globalAlpha = 1;

      // 2c. 极细 1px 棱镜地平反射分割光丝（锚定漂浮感与反射空间）
      const lineGrad = ctx.createLinearGradient(W * 0.16, HORIZON_Y, W * 0.84, HORIZON_Y);
      if (isLight) {
        lineGrad.addColorStop(0, "rgba(79, 70, 229, 0)");
        lineGrad.addColorStop(0.28, "rgba(79, 70, 229, 0.24)");
        lineGrad.addColorStop(0.5, "rgba(2, 132, 199, 0.48)");
        lineGrad.addColorStop(0.72, "rgba(124, 58, 237, 0.24)");
        lineGrad.addColorStop(1, "rgba(2, 132, 199, 0)");
      } else {
        lineGrad.addColorStop(0, "rgba(248, 79, 204, 0)");
        lineGrad.addColorStop(0.28, "rgba(248, 79, 204, 0.38)");
        lineGrad.addColorStop(0.5, "rgba(0, 219, 228, 0.72)");
        lineGrad.addColorStop(0.72, "rgba(147, 98, 244, 0.38)");
        lineGrad.addColorStop(1, "rgba(0, 219, 228, 0)");
      }
      ctx.fillStyle = lineGrad;
      ctx.fillRect(W * 0.16, HORIZON_Y - 0.5, W * 0.68, 1);

      // 2d. 叠加清晰主体 π 雕塑到地平线之上
      ctx.drawImage(off, 0, 0, W * dpr, H * dpr, 0, 0, W, H);

      rafId = requestAnimationFrame(render);
    }

    rafId = requestAnimationFrame(render);
  }

  function unmount() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (cleanupListeners) cleanupListeners();
    cleanupListeners = null;
    activeCanvas = null;
  }

  window.OmpPiSculpture = { mount, unmount };
})();
