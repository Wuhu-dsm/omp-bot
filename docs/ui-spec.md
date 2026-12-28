# 5.0 原生桌面 UI 规格

本文件汇总已签收的纯界面、布局、键位、显式交互态、组件化映射与原型先行门禁规范。背景裁决见 [用户决策](decisions.md)，门禁校验见 [测试规格与门禁](testing.md)。

## 1. UI 还原与原型先行门禁（Prototype-First Gate）

1. **先读 HTML 原型并实时渲染，再写代码**：原有设计目录 `ui-reference/` 的 **HTML 文件**（及关联 CSS/JS、`theme-colors.json`、`.svg`、`.wgsl` 结构化源码）是唯一 UI 设计事实（总览见 `ui-reference/index.html`）。动工与验收须读取对应 HTML 源码并实时渲染核对视觉（严禁将 `.spec-bar`、`.spec-note`、`.review-rail` 评审栏带入产品画面）。**`ui-reference/` 内的静态截图（`catboy-*.png`、`frames/*.png`、`rendered-1440p/*.png`、`M0-M1-baseline/**/*.png`、`screenshots-*/*.png`）不是事实，严禁作为校对基准**。若入口 HTML 仅为包裹截图的画廊页（如 `ui-reference/00-brand-shell/welcome/index.html` 与 `ui-reference/00-brand-shell/scenery/preview/palette.html`），须改读复用外壳的真实 HTML 原型及结构化 Token/SVG/WGSL 源码。
2. **HTML 实时渲染对照与 L3.5 真机 12 维审核**：涉及可见前端 UI 的切片合入前由 `omp-bot-ui-qa` 采集真机 WebP，对照对应 HTML 原型源码与实时渲染视觉按 [.agents/skills/omp-bot-ui-qa/SKILL.md](../.agents/skills/omp-bot-ui-qa/SKILL.md) 执行 12 维审核与 Clean 闭环（返工上限 2 轮；无可见 UI 变更豁免）；严禁将复合缩略预览卡降级为纯文字横条，或擅自增画原稿没有的条/按钮。
3. **非像素级比对放行**：不在具体 `px` 或 RGBA 数值上斤斤计较，仅由渲染引擎造成的抗锯齿/字形微差记录一句即通过；但上述组件交互形式、材质/透明度/边框/泛光/景深、过渡动效与 Hover/Click 反馈必须保真。
4. **统一动效与高对比度兜底**：桌面运行时使用统一动效，不提供减弱动效设置开关；但原型中的 `@media (forced-colors: active)` 高对比度边框与高亮焦点语义须保留，确保高对比度下状态文字、焦点环与选中态完整可读。
5. **生产代码禁引原型**：Swift 客户端和服务端生产代码不得引用 `ui-reference/` 路径或任何离线样例数据、模拟时钟与场景开关。

### macOS 校对顺序

**Mac 界面组件**　见[组件索引与用法](macos-components.md)。按本轮决定保留原稿的风景构图与左中右分工。Mac 上字标、左栏和底栏沿一条轮廓连续过渡，顶部外弧和底部内弧均为 20 pt。收起侧栏后底部保留整行玻璃。无背景或需要降低透明度时整片切到实底。右侧抽屉距外沿与底栏各 10 pt，连续圆角 20 pt。检查空态及多行切换、长标题、选中底色移动、明暗主题切换及底部开关。每个面板只采一次玻璃。普通边缘靠折光和投影区分，保持高对比模式的轮廓与焦点提示。欢迎页去掉字标倒影，项目、编辑、工具三行共用托盘的轮廓和焦点光。浅色降低着色遮盖，无背景时用微弱的明暗过渡。静帧须等背景和主题过渡完成，转场另取真实中间帧。

按[本机验收反馈](decisions.md#当前交付范围)，应用名称为 `catboy`。标题区合并为单个可回首页的艺术字标，使用欢迎页矢量笔画和水滴。普通窗口按实际交通灯避让，全屏隐藏交通灯后弹簧左移，退出时恢复。收起侧栏仍显示完整字标和相邻的展开按钮，新建窗口按钮随侧栏隐去。工作区和会话标题一起对齐会话正文列的左缘，欢迎页对齐输入框左缘。全屏时字标单独移动。收栏和打开右抽屉时随内容列重排，窄窗放不下时标题移至工具下一行。核对浅色和深色、可读对比、玻璃边缘、减少透明度与减少动态效果。左侧会话列表延伸到外观设置上方，取消风景信息、快选、全部风景及相关按钮。顶栏去掉彩蛋与纯风景入口，保留服务、选景和主题。核对输入首字和组合态与提示互斥，首问及追问的新气泡轻移淡入，首段有效回复取代「工作中」。关闭动效仍须有等待反馈。macOS 14 起可见窗口按显示刷新回调推进过渡，旧系统和离屏窗口用定时器。静置风景可降频，失焦停钟。

1. 风景模式以[游戏风景交互稿](../ui-reference/00-brand-shell/scenery/preview/games.html)的实际渲染为准。原型以同一场景、相同窗口内容尺寸和相同开合状态取景。记录系统限制引起的尺寸差。无背景、会话、审批按对应签收稿。保留真实项目、会话和模型状态。
2. 同时检查明亮与暗色背景。观察同一幅景物在左右栏、正文与输入框下的延续、颜色衰减、模糊和亮边。对比活动窗口与失焦、编辑框内外圆角与投影、系统高对比度及减少透明度的实色回退。不能只查透明度常数。
3. 核对折叠、展开和切页的起点、中途与落点。中途反向、拖窄窗口、暂停动效后，检查输入框是否随可用区居中，正文、焦点、滚动位置与草稿是否保留。窄窗遮罩不得把点击或回车传给审批和发送。
4. 原稿以大桌面为主。Mac 保留交通灯与拖动区，短窗优先保留开关和输入。示例问题仅插入草稿。两段主题选择切换实际明暗外观。根据[复验流程](testing.md#macos-应用与真窗复验)在总表写清平台调整和可见差异，并内嵌同批截图。

## 原型状态矩阵（Prototype Gate）

`scripts/gate.py --fast` 自动解析下表。模块前缀是计划中的 Swift 路径，并不表示已经建成。macOS 可见模块归入 `clients/swift/UI/`，共享协议和状态不属于可见模块。路径调整须同步更新矩阵。**`原型状态` 列仅允许使用 `Signed`、`TextDecisionOnly`、`Draft`、`Unprototyped` 四种枚举值**；任何处于 `Draft` 或 `Unprototyped` 的切片，严禁在 Swift 客户端中提前建立对应业务功能模块。**`参考资产` 列禁止引用 `.png`/`.webp`/`.jpg`/`.jpeg`/`.gif` 静态图片；`Signed` 行必须引用至少 1 个 `.html` 原型文件。**

| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |
| --- | --- | --- | --- |
| 00 Brand Shell | Signed | `clients/swift/UI/shell` | `ui-reference/00-brand-shell/scenery/preview/games.html`（风景与外观抽屉）、`ui-reference/M2-conversation/m2-3/index.html`（复用外壳原型）、`ui-reference/00-brand-shell/theme-colors.json`、`ui-reference/00-brand-shell/welcome/dark-coat/catboy.wgsl`（注：`00-brand-shell/welcome/index.html` 仅为截图画廊页，不作壳层事实） |
| M2.1 | Signed | `clients/swift/UI/composer`、`clients/swift/UI/panels` | `ui-reference/M2-conversation/m2-3/index.html`（沿用 R8 共用编辑框） |
| M2.2 | Signed | `clients/swift/UI/completion` | `ui-reference/M2-conversation/m2-2/index.html`、`ui-reference/M2-conversation/m2-3/index.html` |
| M2.3 | Signed | `clients/swift/UI/attachments` | `ui-reference/M2-conversation/m2-3/index.html?slice=3` |
| M2.4 | Signed | `clients/swift/UI/transcript`、`clients/swift/UI/connection`、`clients/swift/UI/status_bar`、`clients/swift/UI/rich`、`clients/swift/UI/projection` | `ui-reference/M2-conversation/m2-3/index.html?slice=4`（已排除 R9 HTML 预览卡） |
| M2.5 | Signed | `clients/swift/UI/history`、`clients/swift/UI/reader`、`clients/swift/UI/webview` | `ui-reference/M2-conversation/m2-3/index.html?slice=5` |
| M2.6 | Signed | `clients/swift/UI/queue` | `ui-reference/M2-conversation/m2-3/index.html?slice=6` |
| M2.7 | Signed | `clients/swift/UI/aside` | `ui-reference/M2-conversation/m2-3/index.html?slice=7` |
| M3.1 | Signed | `clients/swift/UI/tools` | `ui-reference/M3-tools/m3-1-tool-stream/signed-r3.html`、`ui-reference/M3-tools/m3-1-tool-stream/index.html` |
| M3.2 | Signed | `clients/swift/UI/resource_review` | `ui-reference/M3-tools/m3-2-resource-review/signed-r2.html` |
| M3.3 | Signed | `clients/swift/UI/approval` | `ui-reference/M3-tools/m3-3-approval/index.html`、`ui-reference/M3-tools/m3-3-approval/signed-r2.html` |
| M3.4 | Signed | `clients/swift/UI/ask_form` | `ui-reference/M3-tools/m3-4-ask-forms/signed-r2.html` |
| M3.5 | Signed | `clients/swift/UI/plan_review` | `ui-reference/M3-tools/m3-5-plan-review/signed-r3.html` |
| M4.1 | TextDecisionOnly | `clients/swift/UI/workspace` | `ui-reference/M4-workbench/m4-ui-decisions.md`（R6 文本决议；注：`ui-reference/` 缺失签收 HTML，仅存 R1 草稿 `ui-reference/M4-workbench/m4-1-workspace-r1-draft/index.html`，视觉细节若有歧义须先补齐并确认 HTML+JS 原型再编码） |
| M4.2 | TextDecisionOnly | `clients/swift/UI/session_picker` | `ui-reference/M4-workbench/m4-ui-decisions.md`（A 文本决议；注：`ui-reference/` 缺失签收 HTML，视觉细节若有歧义须先补齐并确认 HTML+JS 原型再编码） |
| M4.3 | Signed | `clients/swift/UI/session_tree` | `ui-reference/M4-workbench/m4-3-session-tree/signed-b.html` |
| M4.4 | Signed | `clients/swift/UI/multi_window` | `ui-reference/M4-workbench/m4-4-multi-window/signed-a.html` |
| M4.5 | Signed | `clients/swift/UI/context_panel` | `ui-reference/M4-workbench/m4-5-context/signed-a.html` |
| M4.6 | Signed | `clients/swift/UI/memory_export` | `ui-reference/M4-workbench/m4-6-memory-export/signed-a.html` |
| M5.1 | Draft | `clients/swift/UI/onboarding` | `ui-reference/M5-setup-draft/m5-1-onboarding/index.html`（草案，须正式定稿签收后再编码） |
| M5.2–M5.5 | Unprototyped | `clients/swift/UI/settings` | — |
| M6.1–M6.5 | Unprototyped | `clients/swift/UI/agents` | — |
| M7.1–M7.5 | Unprototyped | `clients/swift/UI/extensions` | — |
| M8.1–M8.6 | Unprototyped | `clients/swift/UI/integrations` | — |
| 多仓/Worktree/冷热面板 | Unprototyped | `clients/swift/UI/worktree_board` | —（多仓库、10+ 并行 Worktree 与会话驻留状态管理视图，凡超出 M4.1 R6 文本决议的交互须先完成 HTML+JS 原型确认） |

## 2. 显式交互状态规范（基于 `ui-reference/` 实盘抽取）

所有可交互元素必须完整实现 `:hover`、`:active`/点击、`:focus-visible`、`:disabled`/只读 与高对比度/减动兜底状态，不得仅保留默认静态样式：

| 区域 | `:hover`（悬停） | `:active` / 点击（按下） | `:focus-visible`（键盘焦点） | `:disabled` / 只读 | 高对比度 / 特殊策略 |
| --- | --- | --- | --- | --- | --- |
| **`00-brand-shell/` 品牌壳层与欢迎页** | Catboy 猫脸悬停轻抬（WGSL `0.007 * light.w + 0.014 * lean * (uv.x - 0.5)`）与指针聚光高光跟随（`spotlight`）；风景配色切按钮边框切 `--accent`。 | 左上角 `18 pt` 主题着色猫脸点击返回欢迎页；通知区域托盘简化描边图标单击聚焦/还原主窗。 | 链接与按钮显示 `2px solid var(--accent)`（`outline-offset: 3px`）。 | 底部 `30 pt` 全宽状态栏与左栏共用材质，风景下透色，纯色下实底，右侧完全空白且非交互；左侧仅用量与内存。 | 窗口失焦或隐藏时风景/猫脸着色器停钟，停止呼吸、眨眼与扫光运算。 |
| **`M2-conversation/` 对话与输入（R2 + R8）** | `.tb-icon-btn` / `.sb-row` / `.msg-act-btn` / `.cp-attach` / `.cp-pill` / `.cp-ring` / `.st-item` / `.menu-item` / `.overview-item` 悬停切 `--hover` 背景与 `--ink` 前景；`.tb-win-btn.close:hover` 切 `#e81123` + `#fff`；`.cp-editor:hover` 边框切 `--border-strong`（外缘 `.cp-edge:hover` 切 `--rim-hover`）；`.cp-send:hover` `brightness(1.08)`；`.command-row:hover` 内描边 `22% --cmd-face` + `5%` 底色；`.m23-button.is-primary:hover` `86% --ink`；`.read-thumb:hover img` 放大 `1.075` 倍。 | `.cp-send:active` `scale(0.95)`；`.cp-bar button:active:enabled` `scale(0.96)`；`.m23-button` / `.menu-item` / `.m23-icon-btn` / `.tile-action` / `.tile-remove` `:enabled:active` `scale(0.97)`；`.jump-bottom:active` `scale(0.94)`；`.choice:active:not([aria-disabled=true])` 切 `--hair`；`.command-row:active` 切 `--cmd-pick`；`.overview-item:active` / `.m24-btn:active` 切 `--picked`。 | 窗口按钮/控件统一 `1.5px solid var(--glass-focus)`（`outline-offset: -2px`）；`.cp-bar button:focus-visible` 显 `1.5px solid var(--glass-focus)`（`shell.css` 中 `2px solid var(--violet)`）；`.m23-*` 与 `#composerTop` 显 `2px solid var(--m23-focus)`；`.jump-bottom:focus-visible` `2px solid var(--glass-focus)`；`.msg-row` / `.rd-viewport` `1px solid var(--cyan)`。 | `.cp-send:disabled` 降透明（`0.45–0.74`）、`cursor: default`、取消缩放；`.cp-bar button:disabled:not(.cp-send)` `opacity: 0.5`；`.cp-edge.is-disabled .cp-bar button` `pointer-events: none`；`.choice[aria-disabled=true]` `opacity: 0.48, cursor: not-allowed`；`.command-row[aria-disabled=true]` `opacity: 0.7`；`.m23-button:disabled` `opacity: 0.5, cursor: not-allowed`；`.m24-btn:disabled` `opacity: 0.42`；只读输入停用补全、预测与提交。 | `@media (forced-colors: active)` 下保持焦点轮廓与选中边框；队列 3 动作仅提前发送/编辑/撤回，无暂停/继续按钮；`F5`/`Alt+R` 重试不丢草稿。 |
| **`M3-tools/` 工具流、审阅与审批** | `34 px` 工具行悬停（`.action:hover` / `.file:hover`）仅高亮当前所指操作或文件（`--hover` + `--ink`，文件路径位置下划线 `underline-offset: 3px`）；行号悬停（`.code-row:hover`）显示批注按钮 `i`；审批次要按钮与范围项 `:hover` 切 `--hover`，`.primary:hover` `83% --send-bg` 或 `85% --ink`；**重试按钮鼠标悬停不加紫框**。 | 工具行 `.action`/`.file`/`.summary`/`.count` `:active:enabled` 切 `--picked`；审批 `.primary:active` 切 `72% --send-bg`（计划批准 `translateY(1px)`）；批注与保存 `.primary:active` `translateY(1px)`；Ask 提交 `.ask-submit:active` `scale(0.96)`。 | 所有工具、抽屉、批注与表单按钮 `:focus-visible` 显 `1.5px solid var(--glass-focus)`（`outline-offset: -2px`；Ask 与阅读高亮 `2px solid var(--accent)`）；重试仅键盘聚焦显示焦点环。 | 禁用工具/文件/按钮 `opacity: 0.45–0.55, cursor: default`；**审批卡归属 `SessionActor`（切会话/切窗保持挂起、侧栏显示「待确认审批」徽标，切回重计本窗口 `500 ms` 守卫）**，展示或切回后 `500 ms` 内禁止批准（仅可立即拒绝），未满 `500 ms` 时批准区呈禁用态（`opacity: 0.46`）；严格模式下聚焦答复按钮不响应空格/`Enter` 误触；过期/越权资源不可提交旧批注。 | 仅新片段透明度柔显（正文 `8%->100%, 240 ms`，工具行 `12%->100%, 200 ms`，自动收拢 `260 ms`）；有选区/焦点/手动展开/抽屉打开时不自动收拢；`forced-colors: active` 用 `ButtonText`/`Highlight`/`CanvasText` 保留可读标记。 |
| **`M4-workbench/` 会话树、多窗与面板** | 侧栏项目行/工作树行/会话树列表行 `:hover` 切 `--hover`（当前会话行常驻 `--picked` + `1px var(--border)`，后台流式/待确认/异常会话显示实时状态徽标）；分隔线 `#rdResize`/`#seam` 悬停显 `2px var(--active)` 导轨；标签关闭按钮在细指针设备非悬停非当前态淡隐，悬停/聚焦恢复；用户与助手气泡悬停显操作图标（用户仅时间/复制/「回退到这里」，无省略号菜单）。 | `.primary:enabled:active` 切 `scale(0.96)` + `--active` 背景 + `--stock` 前景；普通操作按钮 `:active` 切 `--picked` 或 `--control-hover`；M4.5 `.solid45:active` `opacity: 0.72`、`.plain45:active` `translateY(1px)`。 | 树/历史/上下文面板按钮 `:focus-visible` 显 `1.5px–2px solid var(--active)`（`outline-offset: -2px`）；输入框聚焦显 `--active` 边框与 `15%` 外晕；M4.3 树选中行聚焦带 `30% --active` 内框；M4.5 关闭浮层还焦到圆环。 | **多窗独立观测，服务按稳定意图号幂等受理，同会话串行执行。同一会话仅一窗编辑，另窗须确认接管，外部进程占用同一会话时只读**，编辑框上沿显示眼睛图标 +「只读」+ 右侧「接管编辑」；输入框 `readOnly = true`、发送键改锁图标且 `disabled`；禁用附件、模型切换、权限与审批操作；M4.6 删除/清理/分享弹窗默认聚焦「取消」。 | 概览卡与右侧抽屉严格互斥；`forced-colors: active` 对树选中行与切换态显 `2px solid Highlight`；断线未知结果状态禁用发送与移交，须核对并勾选确认后方可解除保护。 |

## 3. Swift 原生组件与平台映射

1. **Token 化色板与字体约束**：
   - 全部色值统一派生自 `ui-reference/00-brand-shell/theme-colors.json` 与 `ui-reference/M2-conversation/assets/shell.css` 语义 Token（`--ink`、`--secondary`、`--muted`、`--faint`、`--stock`、`--chrome`、`--hover`、`--picked`、`--control`、`--popover`、`--line`、`--border`、`--border-strong`、`--glass-focus`、`--active`、`--ok`、`--warn`、`--err` 及 11 套风景主题色板），禁止在 Swift 组件中散落硬编码色值。
   - 字体沿用内置 `Geist`、`IoskeleyMono`（`ui-reference/00-brand-shell/fonts/`）与系统中文回退字体，Windows 核对 `Segoe UI Variable Text` 与 `Microsoft YaHei UI`，macOS 核对系统中文字体。
2. **严格剥离原型包装壳**：
   - 复刻为 原生桌面组件时，必须彻底剥离原型 HTML 中的 `.spec-bar`、`.spec-note`、`.review-rail`、场景选择器（`#kind`/`#variant`）与 `data-preview` 演示辅助属性。
3. **原生控件**
   - **长对话 / 会话列表 / 会话树 / 搜索结果**：使用原生虚拟列表承载万条级增量投影，禁止每次增量全量重建视图。
   - **主/侧问/批注输入框**采用平台文本系统，默认单行最小 `26 px`、字号 `14 px`、行高 `22 px`。主输入框单行最小 `27 px`，开启风景时字号 `15 px`、行高 `23 px`，按 `12` 行、窗口高度的 `26%` 和 `256 px` 三者中较小的上限自适应伸缩。中文 IME 组合期禁止拦截快捷键或触发提交。
   - **富文本、工具块、代码差异与图表**由共享内容协议映射到原生组件。须保留 8 类内容的可观察结果，覆盖代码、Markdown、数学、Mermaid、ANSI 日志、图表、表格、差异、选区与滚动。
   - L2 独立核对状态与输入，L3.5a 用两端真实窗口复核。系统 WebView 仅限 M2.4/M2.5 的预览抽屉，遵守[隔离决策](decisions.md)。调试能力不得随正式包发布。

## 4. Catboy 壳层、布局与 M2–M4 核心规格

### 4.1 品牌壳层、底栏与十一套风景（`00-brand-shell`）
- **欢迎页**：浅色奶油 / 深色烟紫配色，保留风景着色、猫脸呼吸与眨眼动效，不再重复绘制品牌文字。项目与分支仅在欢迎页首条消息提交前选择。
- **底部状态栏**：占窗口底部完整 `30 pt`。有背景时字标、左栏和底栏共享沿窗边转弯的玻璃。底栏通过渐隐高光、浅渐变和读数间隔呈现独立层次。左侧收起时底部仍覆盖全宽。关闭风景时连续过渡到不透明的底部基色（浅色 `#eee5d8` / 深色 `#17191e`）。正文和右抽屉避让底栏。左侧仅保留模型用量与内存（区分客户端与后台服务，Runner 未驻留时用 `宿主 待机`，不可据此推断 Server 已退出），右侧空白无入口。
- **三款图标**：（1）`18 pt` 左上角主题着色猫脸（点击回欢迎页）；（2）彩色透明外角多尺寸桌面/窗口 ICO；（3）简化描边托盘 ICO（单击聚焦/还原主窗，退出撤下）。
- **十一景**沿用用户已确认的 `00 Brand Shell` 交互稿 `ui-reference/00-brand-shell/scenery/preview/games.html`。浅色有陶森特、联邦废土、春日农场、风之旷野、蘑菇浅滩、西部牧场，深色有庞镇夜雨、巴黎暮钟、霓虹港、月球表面、暮色穹顶。支持无背景基色与顶栏开关。
- 窗口共用动态取景，两侧毛玻璃，透明会话正文保留渐变阅读遮罩。主题驱动猫脸耳饰、编辑框反光和按钮颜色，十一处地标可触发彩蛋。巴黎信仰之跃临时隐藏界面后恢复。文字编辑、审批和层叠浮窗优先处理输入。
- 单击地标、点外观抽屉的场景互动按钮或在欢迎页连点猫脸三次可触发彩蛋。离开输入框后，`←` / `→` 切景，`1` 到 `4` 直达四款游戏，`G` 打开全部风景，`F` 切换纯风景，`E` 触发彩蛋，空格暂停或继续，`Esc` 退出。窗口失焦时动效停钟，切景直接呈现新图。重启后保留当前风景、明暗偏好、动效开关和减少透明度设置。

### 4.2 全局快捷键与排除项

下列按键是已有 Windows 设计。macOS 按系统习惯复核 Cmd、Ctrl、菜单和 IME 冲突，保留相同动作。
- `Ctrl+B` 收放左侧栏；`Ctrl+K` 搜索会话/快速切换；`Alt+/` 居中阅读搜索弹窗；`Alt+O` 链接提示标签与历史扩展链接浏览器；`Ctrl+T` 折展思考过程；`Ctrl+Shift+V` 原样粘贴纯文本；`F5`/`Alt+R` 回复下方单次重试；`Alt+L` 重探外观重绘；`Esc` 关闭当前弹层/取消搜索并还原位置。
- 明确排除：Vim / Emacs 编辑键位、`/copy`、`/open`、`/wrapped` 年度回顾、暂停投递/继续发送队列按钮、R9 HTML 预览卡与 HTML 离线沙箱、`omp predict` 桌面 UI。

### 4.3 M2–M4 已签收/决议行为基线
- **M2.2 补全、引用与预测（全量不删减）**：`/` 面板名称与说明 `13 px`、图标 `15 px`、状态 `12 px`、整行高 `32 px`，宽窄窗均显 10 条整行。图标按命令区分，子命令沿用父图标。列表名称省略前导 `/`，无障碍名称和实际插入值保留 `/`；`@` 七类引用（文件、`@m:`、`@chat:`、`@git:`、`@int:`、`@ssh:`、`@s:`）支持 `Tab`/`Shift+Tab` 切换；`^` 仅作当轮模型指定（`Shift+←/→` 调思考等级），底栏确认才切会话模型；预测共用 `14 px`/`22 px`，无 Tab 键帽，采纳不跳行不发送；含本机单词预测守护进程与退出清理（整句预测默认关、可显式开）。
- **M2.3 粘贴、拖放与附件**：`< 100` 行且 `<= 1000` 字符直插，`100–999` 行或超 `1000` 字符折为缩略预览胶囊，`>= 1000` 行转 `local://`（末尾 `\n` 不额外计行）；敏感密钥弹窗首尾留字中间打码（空名回车临时保护，填名存 `@s:名字`，`Esc` 贴原文）；图片上限 `20 MiB`，非视觉模型新增图片居中拦截，切模型保留已有图片。读取前按插入顺序分配 `#n`，失败胶囊保留文件名、编号和原因。上方提示失败项不会发送，支持定位、单项移除和一键移除失败项；麦克风按钮留原型外观与禁用提示（归属 M8.3）。
- **M2.4 富内容与连接状态行**：使用原生富内容及 SVG。五张缩略图同排等宽，单格宽高比 3∶4，间隙 `3 px`。点击图片打开 R8 大图预览，保留独立的原生窗口按钮。深底工具栏显示文件名和序号，缩放下拉框以适配尺寸为 100%，可选 50%、75%、100%、150% 和 200%。左右圆钮与方向键循环翻页，保留倍率，关闭后还焦原图。悬停时仅框内图片放大至 `1.075` 倍，移出还原；SVG 代码块支持「预览 / 代码」切换渲染，默认预览；HTML 围栏与裸 HTML 文档统一按普通 `html` 代码块渲染（不做 R9 预览卡）；外链、本地 `.html` 与 `local://` 资源以超链接 UI 渲染，点击直接打开右侧抽屉 WebView（非 HTML 的 `local://` 走原生阅读抽屉）；连接状态行默认 `60 s` 无进展才显示转圈与阶段；内嵌 `<iframe>` 仅作外链提示卡，点击可打开抽屉。
- **M2.5 搜索、链接与右侧抽屉**：`Alt+/` 居中搜索清空旧结果且仅接受最后一次查询。摘要取命中段的可见文字，链接只显示命中的链接文字，代码保留字面符号；右侧阅读抽屉宽窗（工作区 `> 640 px`）并排非模态挤压正文（宽 40%、限 `340–580 px`、正文保底 `>= 340 px`），窄窗或放大占满工作区；抽屉 WebView 行为边界见 [用户决策](decisions.md)。
- **M2.6 队列与重试**：输入框上方可折叠圆角队列卡片（「待发消息」+ 数量徽标 + 时机说明 + 折叠箭头），每行仅提前发送、编辑、撤回 3 个动作（按稳定队列项 ID）；生成中 `/usage` 或点用量直接打开面板不中断回复。
- **M2.7 侧问与旁注**：概览与右侧详情互斥。操作区提供查看主会话、有打开标签时的返回侧问和可写时的新建侧问。生成中分流由 `steeringTarget` 控制，概览无开关。详情独立草稿/选区/阅读位置，停止侧问不停止主回复；未确认不入主历史，确认仅写一次。
- **M3.1–M3.5 工具与审批**：8 类 `RenderBlock` 承载全量上游工具（原型已设计的工具做精修卡片，其余走默认折叠卡）；`34 px` 工具行与柔显入场（240/200 ms）及 260 ms 自动收拢；M3.2 资源抽屉占工作区 49%（`382–720 px`），支持 `a` 行间批注与 `A` 整文件批注；M3.3 审批默认只显「拒绝」与「允许一次」，强制 `500 ms` 可见防误触，绑定原窗口、连接、会话、任务、执行尝试、工具调用与有效期，切回后从卡片真正可见起重计；M3.4 逐题切换 Ask 表单；M3.5 计划审阅抽屉与居中冲突弹窗（宽 `<= 510 px`）。
- **M4.1–M4.6 工作台与会话**：M4.1（R6 文本决议）右上概览与抽屉互斥、只读 Git 审阅不触发暂存/提交；M4.2（A 文本决议）单列快速打开选择器，支持无项目会话；M4.3 居中单列表会话树、用户消息原位回退、分叉后轻文字「返回原会话」；M4.4 编辑框上沿只读「接管编辑」条、断线保护核对与退出协商；M4.5 编辑框圆环浮层（上限 `606 × 668 px`、16×16 分布格、同窗外框定高）；M4.6 居中设置与记忆导出弹窗（最大 `884 × 626 px`，涵盖 10 类设置、生效规则、16 KiB 会话笔记、脱敏导出与确认分享）。
