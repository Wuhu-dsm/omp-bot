/**
 * 赛博像素背景三方案原生裁决台主入口控制器
 *
 * 职责：
 * - 初始化 PixelStageHost 并注册三套截然不同的赛博霓虹像素引擎
 * - 绑定鼠标移动、点击爆发、按住拖拽、键盘快捷键（1/2/3、W、Space、H）
 * - 实时刷新性能对比指标并暴露 window.OmpCyberLab 供自动化截图验证调用
 */

import { PixelStageHost } from './core.js';
import { createKowloonScene } from './scene-kowloon.js';
import { createSynthwaveScene } from './scene-synthwave.js';
import { createMatrixScene } from './scene-matrix.js';
import { createKingdomScene } from './scene-kingdom.js';
import { createHyruleScene } from './scene-hyrule.js';
import { createGameboyScene } from './scene-gameboy.js';
import { createViceScene } from './scene-vice.js';
import { mountWorkbenchPreview } from './workbench-preview.js';

/** 六套候选原型的展示元信息与互动指引 */
export const SCENE_META = {
  kowloon: {
    kicker: '方案一 · 赛博霓虹 × 32-bit 都市雨夜',
    title: '九龙雨夜 · 霓虹天际线',
    desc: '三层视差摩天楼 × 汉字点阵悬挑招牌 × 空中悬浮车流 × 逐行像素波纹湿地倒影',
    hint: '移动鼠标操控巡逻扫描无人机 · 点击夜空触发分叉雷暴与招牌超载 · 点击水面激起霓虹涟漪',
  },
  synthwave: {
    kicker: '方案二 · 赛博霓虹 × 16-bit Outrun 透视',
    title: '合成波 · 无限光网格',
    desc: '条纹切割像素太阳 × 双层低多边形山脉 × 3D 波浪透视发光网格 × 自转全息八面体',
    hint: '左右移动鼠标驾驶弯道偏航 · 点击地面顶起 3D 像素波浪并触发太阳色散故障 · 按住左键超光速跃迁',
  },
  matrix: {
    kicker: '方案三 · 赛博霓虹 × 精密微电子生态',
    title: '电路霓虹 · 量子生态矩阵',
    desc: '暗黑 PCB 走线拓扑 × 实时局部光污染数据光包 × 7 只灵动像素纳米虫 × π 量子处理器',
    hint: '划过主板电磁感应点亮 · 点击节点触发链式高压爆发 · 按住拖拽拉出高压电弧 · 逗弄像素纳米虫',
  },
  kingdom: {
    kicker: '方案四 · 任天堂风 × 星夜横版关卡',
    title: '星耀蘑菇王国 · 深夜关卡',
    desc: '经典星夜圆点山丘 × 发光问号砖块与翡翠水管 × 自主巡逻跳跃小冒险家 × 星之子精灵',
    hint: '移动鼠标操控星之子吸食金币 · 点击「?」问号砖顶出蘑菇与无敌星 · 点击天空发射弹跳火球',
  },
  hyrule: {
    kicker: '方案五 · 任天堂风 × 午夜海拉鲁治愈营地',
    title: '海拉鲁静夜 · 篝火与神庙',
    desc: '双子峰与发光希卡神庙 × 精灵古树落叶 × 暖橙呼吸篝火与大师剑 × 漫舞萤火虫',
    hint: '移动鼠标操控蓝翼小妖精惊落树叶与萤火虫 · 点击篝火添柴爆火星 · 点击神庙/圣剑激发希卡符文波',
  },
  gameboy: {
    kicker: '方案六 · 任天堂风 × Game Boy 液晶点阵',
    title: '掌机星海 · 翠绿点阵宇宙',
    desc: '深色暗夜背光绿 / 浅色初代 DMG 原味液晶 × Bayer 土星环巨行星 × 骑星萌团 × 声纳雷达',
    hint: '移动鼠标驾驶 8-bit 星际战机 · 点击发射双联激光粉碎陨石 · 按住左键释放贯穿 Mega 光束',
  },
  vice: {
    kicker: '方案七 · GTA 6 罪恶都市 × 迈阿密 2D 像素',
    title: '罪恶海滨 · 迈阿密霓虹',
    desc: '深色紫粉晚霞夜 / 浅色烈日碧海 × Art Deco 酒店「VI」灯牌 × 摇曳棕榈 × 复古超跑与直升机',
    hint: '移动鼠标巡航海岸直升机 · 点击公路触发超跑氮气冲刺与 GTA 警笛追逐彩蛋 · 点击天空绽放迈阿密烟花',
  },
};

export function bootCyberPixelLab() {
  const canvas = document.getElementById('pixelStage');
  const previewRoot = document.getElementById('workbenchPreview');
  const preview = mountWorkbenchPreview(previewRoot);

  const host = new PixelStageHost(canvas, {
    kowloon: createKowloonScene,
    synthwave: createSynthwaveScene,
    matrix: createMatrixScene,
    kingdom: createKingdomScene,
    hyrule: createHyruleScene,
    gameboy: createGameboyScene,
    vice: createViceScene,
  });

  // DOM 缓存
  const els = {
    kicker: document.getElementById('sceneKicker'),
    title: document.getElementById('sceneTitle'),
    desc: document.getElementById('sceneDesc'),
    hint: document.getElementById('interactHint'),
    fps: document.getElementById('metricFps'),
    ms: document.getElementById('metricMs'),
    res: document.getElementById('metricRes'),
    saved: document.getElementById('metricSaved'),
    mem: document.getElementById('metricMem'),
    tunePanel: document.getElementById('tunePanel'),
    bloomSlider: document.getElementById('bloomSlider'),
    bloomOut: document.getElementById('bloomOut'),
    scanlinesCheck: document.getElementById('scanlinesCheck'),
    pauseBtn: document.getElementById('pauseBtn'),
    themeBtn: document.getElementById('themeToggleBtn'),
    wbThemePill: document.getElementById('wbThemePill'),
  };

  let currentOverlay = 'none';

  function syncHud() {
    const meta = SCENE_META[host.sceneKey];
    els.kicker.textContent = meta.kicker;
    els.title.textContent = meta.title;
    els.desc.textContent = meta.desc;
    els.hint.textContent = meta.hint;

    document.querySelectorAll('[data-scene]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.scene === host.sceneKey));
    });
    document.querySelectorAll('[data-run]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.run === host.runState));
    });
    document.querySelectorAll('[data-overlay-mode]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.overlayMode === currentOverlay));
    });
    document.querySelectorAll('[data-px]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.px) === host.pixelSize));
    });
    document.querySelectorAll('[data-fps]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.fps) === host.targetFps));
    });
    els.pauseBtn.setAttribute('aria-pressed', String(host.paused));
    els.pauseBtn.textContent = host.paused ? '继续' : '暂停';
    els.themeBtn.setAttribute('aria-pressed', String(host.theme === 'light'));
    els.themeBtn.innerHTML = host.theme === 'light' ? '<kbd>T</kbd>浅色' : '<kbd>T</kbd>深色';
    if (els.wbThemePill) els.wbThemePill.textContent = host.theme === 'light' ? '浅色主题' : '深色主题';
  }

  function renderMetrics(m) {
    els.fps.textContent = `${m.fps} fps`;
    els.ms.textContent = `${m.drawMs.toFixed(2)} ms`;
    els.res.textContent = `${m.bufW}×${m.bufH}`;
    els.saved.textContent = `-${m.pixelRatioSaved}%`;
    els.mem.textContent = `~${m.estMemMb} MB`;
  }

  function selectScene(key) {
    if (!SCENE_META[key]) return;
    host.setScene(key);
    syncHud();
    renderMetrics(host.metrics);
  }

  function selectOverlay(mode) {
    currentOverlay = mode;
    preview.setOverlay(mode);
    host.setMode(mode === 'chat' ? 'ambient' : 'hero');
    syncHud();
  }

  function selectRunState(state) {
    host.setRunState(state);
    syncHud();
  }

  function selectTheme(theme) {
    host.setTheme(theme);
    syncHud();
    renderMetrics(host.metrics);
  }

  // 绑定按钮事件
  document.querySelectorAll('[data-scene]').forEach(btn => {
    btn.addEventListener('click', () => selectScene(btn.dataset.scene));
  });
  document.querySelectorAll('[data-run]').forEach(btn => {
    btn.addEventListener('click', () => selectRunState(btn.dataset.run));
  });
  document.querySelectorAll('[data-overlay-mode]').forEach(btn => {
    btn.addEventListener('click', () => selectOverlay(btn.dataset.overlayMode));
  });
  document.querySelectorAll('[data-px]').forEach(btn => {
    btn.addEventListener('click', () => {
      host.setPixelSize(Number(btn.dataset.px));
      syncHud();
      renderMetrics(host.metrics);
    });
  });
  document.querySelectorAll('[data-fps]').forEach(btn => {
    btn.addEventListener('click', () => {
      host.setTargetFps(Number(btn.dataset.fps));
      syncHud();
    });
  });

  document.getElementById('burstBtn').addEventListener('click', () => {
    const spots = {
      kowloon: [0.70, 0.42],
      synthwave: [0.66, 0.72],
      matrix: [0.64, 0.48],
      kingdom: [0.57, 0.69],
      hyrule: [0.76, 0.80],
      gameboy: [0.62, 0.46],
      vice: [0.64, 0.88],
    };
    const [u, v] = spots[host.sceneKey] || [0.66, 0.50];
    host.impact(u, v);
  });

  els.themeBtn.addEventListener('click', () => {
    selectTheme(host.theme === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('tuneBtn').addEventListener('click', () => {
    const next = !els.tunePanel.hidden;
    els.tunePanel.hidden = next;
    document.getElementById('tuneBtn').setAttribute('aria-pressed', String(!next));
  });

  els.pauseBtn.addEventListener('click', () => {
    host.paused = !host.paused;
    syncHud();
  });

  document.getElementById('hideHudBtn').addEventListener('click', () => {
    document.body.classList.add('hud-hidden');
  });
  document.getElementById('hudRestoreBtn').addEventListener('click', () => {
    document.body.classList.remove('hud-hidden');
  });

  els.bloomSlider.addEventListener('input', () => {
    const val = Number(els.bloomSlider.value);
    els.bloomOut.textContent = `${val}%`;
    host.setBloomLevel(val / 100);
  });

  els.scanlinesCheck.addEventListener('change', () => {
    host.scanlines = els.scanlinesCheck.checked;
  });

  // 画布指针互动事件（过滤掉控制栏上的点击）
  const isUiTarget = el => Boolean(el && el.closest && el.closest('.top-hud, .dock-wrap, .tune-panel, .hud-restore'));

  window.addEventListener('pointermove', e => {
    host.setPointer(e.clientX, e.clientY, true);
  });
  window.addEventListener('pointerleave', () => {
    host.pointer.active = false;
    host.setPointerDown(false);
  });
  window.addEventListener('pointerdown', e => {
    if (e.button !== 0 || isUiTarget(e.target)) return;
    host.setPointer(e.clientX, e.clientY, true);
    host.setPointerDown(true);
    host.impact(e.clientX / window.innerWidth, e.clientY / window.innerHeight);
  });
  window.addEventListener('pointerup', () => host.setPointerDown(false));
  window.addEventListener('pointercancel', () => host.setPointerDown(false));
  window.addEventListener('resize', () => {
    host.resize();
    renderMetrics(host.metrics);
  });

  // 键盘快捷键：1-7 切换方案，T 切换深浅主题，W 循环工作台叠加，Space 暂停，H 隐藏控制栏
  const keyMap = {
    '1': 'kowloon', '2': 'synthwave', '3': 'matrix',
    '4': 'kingdom', '5': 'hyrule', '6': 'gameboy', '7': 'vice',
  };
  window.addEventListener('keydown', e => {
    if (e.target && e.target.tagName === 'INPUT') return;
    if (keyMap[e.key]) selectScene(keyMap[e.key]);
    else if (e.key === 't' || e.key === 'T') selectTheme(host.theme === 'dark' ? 'light' : 'dark');
    else if (e.key === 'w' || e.key === 'W') {
      const order = ['none', 'hero', 'chat'];
      selectOverlay(order[(order.indexOf(currentOverlay) + 1) % order.length]);
    } else if (e.key === 'h' || e.key === 'H') {
      document.body.classList.toggle('hud-hidden');
    } else if (e.key === ' ') {
      e.preventDefault();
      host.paused = !host.paused;
      syncHud();
    }
  });

  // 支持 URL 查询参数直达指定演示状态（方便自动化截图对比）
  const params = new URLSearchParams(window.location.search);
  const initScene = params.get('scene') || 'kowloon';
  const initOverlay = params.get('overlay') || 'none';
  const initState = params.get('state') || 'idle';
  const initTheme = params.get('theme') === 'light' ? 'light' : 'dark';
  const initHud = params.get('hud');

  host.onMetrics(renderMetrics);
  host.theme = initTheme;
  document.documentElement.dataset.theme = initTheme;
  selectScene(SCENE_META[initScene] ? initScene : 'kowloon');
  selectOverlay(['none', 'hero', 'chat'].includes(initOverlay) ? initOverlay : 'none');
  selectRunState(['idle', 'running', 'pending'].includes(initState) ? initState : 'idle');
  if (initHud === '0') document.body.classList.add('hud-hidden');

  host.start();
  renderMetrics(host.metrics);

  // 暴露与旧 OmpParticles 兼容的调试/自动化接口
  window.OmpCyberLab = {
    host,
    selectScene,
    selectOverlay,
    selectRunState,
    selectTheme,
    triggerBurst(u = 0.68, v = 0.46) {
      host.impact(u, v);
      host.renderSingleFrame(0.033);
    },
    advanceFrames(count = 6) {
      for (let i = 0; i < count; i++) host.renderSingleFrame(0.045);
    },
    getMetrics: () => ({ ...host.metrics }),
  };
}
