/**
 * omp-bot 桌面端真实工作台预览叠加层（严格消费 ui-design-tokens 配色与磨砂规则）
 *
 * 用于在裁决台内一键切换「纯净全景 / 欢迎态工作台 / 对话流工作台」，
 * 直接检验 3 套赛博像素背景在真实聊天阅读区与磨砂卡片下的视觉融合度与文字可读性。
 */

/** 生成模拟工作台 HTML 骨架并挂载到指定容器 */
export function mountWorkbenchPreview(container) {
  container.innerHTML = `
    <div class="wb-shell" data-overlay="none" aria-hidden="true">
      <header class="wb-titlebar">
        <div class="wb-title-left">
          <span class="wb-pi-mark">π</span>
          <span class="wb-crumb-proj">omp-bot</span>
          <span class="wb-crumb-sep">/</span>
          <span class="wb-crumb-chat">赛博像素背景渲染管线评测</span>
        </div>
        <div class="wb-title-right">
          <span class="wb-pill" id="wbThemePill">深色主题</span>
          <span class="wb-pill wb-pill-live">低开销模式</span>
        </div>
      </header>
      <div class="wb-body">
        <aside class="wb-sidebar">
          <div class="wb-new-btn">＋ 新建会话</div>
          <div class="wb-sec-label">omp-bot</div>
          <div class="wb-row wb-row-active">
            <i class="wb-lamp wb-lamp-active"></i>
            <span>赛博像素背景渲染管线评测</span>
            <time>刚刚</time>
          </div>
          <div class="wb-row">
            <i class="wb-lamp wb-lamp-idle"></i>
            <span>桌面端渲染性能剖析与降耗</span>
            <time>18m</time>
          </div>
          <div class="wb-row">
            <i class="wb-lamp wb-lamp-attn"></i>
            <span>双主题磨砂卡片可读性验收</span>
            <time>1h</time>
          </div>
          <div class="wb-row">
            <i class="wb-lamp wb-lamp-idle"></i>
            <span>Worker 冷启动与 IPC 延迟</span>
            <time>3h</time>
          </div>
        </aside>

        <main class="wb-main">
          <!-- 欢迎态视图（hero） -->
          <section class="wb-hero-stage">
            <div class="wb-hero-logo">
              <div class="wb-hero-pi">π</div>
              <div class="wb-hero-wordmark">omp-bot</div>
              <p class="wb-hero-sub">点击空白像素画布任意位置触发互动特效，或切换下方方案对比</p>
            </div>
            <div class="wb-composer">
              <div class="wb-composer-text">输入任务指令，或拖入项目文件开始协作…</div>
              <div class="wb-composer-foot">
                <span class="wb-meta-tag">claude-sonnet-4 · 均衡思考</span>
                <span class="wb-send-btn">↑</span>
              </div>
            </div>
          </section>

          <!-- 对话流视图（chat） -->
          <section class="wb-chat-stage">
            <div class="wb-stream">
              <div class="wb-user-bubble">
                对比旧月面 WebGL2 方案，新像素引擎在 MacBook Retina 屏上的渲染耗时和显存占用下降了多少？
              </div>
              <div class="wb-tool-line">
                <span class="wb-dot-ok"></span>
                <span>已完成分析 · <code>prototypes/cyber-pixel-bg/src/core.js</code></span>
              </div>
              <div class="wb-assistant-prose">
                <p>通过将渲染目标限定在低分辨率离屏像素缓冲（像素块 <code>3px</code>）并预烘烤静态建筑与主板图层，单帧需计算的像素数从 <strong>570 万</strong> 降至约 <strong>11 万</strong>（下降 <strong>98%</strong>）。</p>
                <p>主画布仅执行一次无插值硬边放大，彻底省去每像素 30+ 次 WebGL2 纹理步进与 56,000 颗叠加粒子，实测单帧绘制稳定控制在 <strong>1ms 左右</strong>，同时右侧视觉焦点区与对话正文区自然分层，兼顾赛博霓虹氛围与长时间编码阅读舒适度。</p>
              </div>
            </div>
            <div class="wb-composer">
              <div class="wb-composer-text">继续追问或下发下一步修改指令…</div>
              <div class="wb-composer-foot">
                <span class="wb-meta-tag">工作目录 · cyber_neon_pixel_background</span>
                <span class="wb-send-btn">↑</span>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  `;

  const shell = container.querySelector('.wb-shell');
  return {
    /** 切换叠加视图模式：none | hero | chat */
    setOverlay(mode) {
      shell.dataset.overlay = mode;
    },
  };
}
