# 5.0 原生桌面 UI 规格

**catboy 当前以 macOS 实际组件为设计基准。** 新界面优先复用 [SwiftUI 组件](macos-components.md)，窗口、菜单、文本输入、富文本、焦点与系统事件沿用 AppKit，风景与欢迎页绘制沿用 Metal。采用 macOS 26 的设计语言，同时保留旧系统与辅助功能下的可用布局。

## 1. 实施与验收优先级

1. 先核对[最新产品决定](decisions.md#当前交付范围)和用户验收反馈。变更某项约定时，一起更新本页、对应组件和[可执行规格](manual-acceptance/README.md)，保留能捕获旧问题的反例。
2. 看[已经签收的组件](macos-components.md)及其[最近真窗记录](acceptance.md#macos-界面校对)。同类操作沿用同一控件、材质、弹簧、焦点与无障碍行为。新需求缺少样式时，从相邻的原生组件扩展。
3. 旧 HTML 为大屏桌面设计。仅用它补充功能、交互状态、场景构图和历史意图。与已确认的 Mac 组件冲突时采用现行 Mac 标准。矩阵继续管理切片范围，`Signed` 表示已有历史依据，新模块仍需已确认的交互范围。不得因参考稿中出现了控件而恢复已删除的入口。
4. 需要核查旧稿时阅读对应 HTML、CSS、JS 或结构化素材并实时渲染。画廊中的静态截图只作索引。生产代码不得引用 `ui-reference/`、演示数据、模拟时钟或原型的评审控件。禁止把复合组件简化成文字替代品。

### macOS 校对顺序

| 检查对象 | 现行要求 | 校对动作 |
| --- | --- | --- |
| 字标与标题 | 左上角只放一个可回首页的 `catboy` 艺术字标。普通窗避让交通灯，全屏隐藏交通灯时字标平滑靠左。工作区和会话标题共用一行，左栏展开时距栏边 18 pt，收起时距展开按钮 16 pt。窗口宽度低于 840 pt 时标题另起一行，距左边 12 pt | 在 839 和 840 pt 两侧、普通与全屏各检查一次。进出全屏、折展、快速反向不碰按钮。欢迎页、首问、换会话和右栏开合时标题起点稳定。正文和输入框仍在可用区居中 |
| 导航与底栏 | 字标、会话列表、外观设置和全宽 30 pt 底栏共享连续表面，顶部外弧与底部内弧 20 pt。底栏靠渐变、柔光和读数间隔独立分层。右栏内收 10 pt，连续圆角 20 pt | 检查收栏后的底部透色、转角和阴影，切换风景后重新量宽。左栏不加独立悬浮卡、风景信息或缩略图条，顶栏不恢复彩蛋名和纯风景按钮 |
| 明暗和景深 | 以庞镇夜雨的可读性、透色和层次为参照。玻璃表面只采样一次。普通主题用柔和高光、明暗差和投影区分边缘，避免醒目实线与双重描边。正文和代码后保留阅读遮罩 | 检查浅色风景、深色风景及无背景的浅深两套。浅色须看得出背景层次，纯色靠微渐变与柔影区分。减少透明度、提高对比度时保留可辨识的实底、焦点和选中态 |
| 欢迎页与编辑区 | 中央字标无倒影。首问的项目、工作区、分支、输入和工具行共用 26 pt 圆角托盘及焦点柔光，内层不再描边、投影或采样。追问为 23 pt 圆角独立输入框 | 观察聚焦、输入多行、撤销、清空、切换草稿和 640 × 480 pt 窄窗。操作区不挤压或盖住正文，示例问题只插入草稿 |
| 输入与回复 | 首字和中文组合开始时立即隐藏占位，回到空白后恢复。文本、选区、候选框与发送逻辑遵循系统位置。发送即有气泡轻移和等待反馈，首段有效回复替换等待状态 | 连续键入、退格和快速反向只移动一个插入点。组合、跨行、换会话和选区变化不拖尾。实测慢答、快答、中断和失败均无残留 |

### 对话组件校对

| 检查对象 | 现行要求 | 必验场景 |
| --- | --- | --- |
| 命令与引用 | `/`、`@` 候选跟随首问托盘或追问输入框的外沿，两端对齐。浮在上方，留 6 pt 间距。空间不足时减少可见行并滚动，保留当前选中项 | 欢迎页带项目行、追问、多行、窄窗。面板开着切换明暗及风景，核对四套背景与当前选中行。项目、正文输入和工具栏始终可操作 |
| 富文本 | 代码和表格采用主题色的轻底与连续圆角。标题和内容共享轮廓，表头、行底和列间距可辨。图形默认展示可读预览。流式补齐后自动重排 | 用含中文注释、路径和渐变的 SVG 往返源码。动能定理整块及列表内均能区分分数、上下标、希腊字母和中文。窄窗不吞列。确认货币、行内代码、安全限制与不支持语法的原文 |
| 消息间距与复制 | 用代码卡片的实际绘制下沿核对与下一气泡的距离。气泡下方预留复制热区，悬停或键盘聚焦时出现。复制原文有成功反馈 | 指针从气泡移至图标不消失，移出后隐藏、不截获点击。复制不挪动相邻消息，切会话不复制旧内容。非末屏滚至复制与回到底部同高，窄窗和并排窄列也要能分别点击，滚动条不遮挡 |
| 阅读与侧问 | 右上角不再放侧问或侧栏开关。输入 `/` 可发现 `/btw`。点击链接与唤起侧问复用同一侧抽屉的材质、边距、缩放、关闭与转场 | 宽窗并排、窄窗覆盖，切换和反向时检查标题、边缘、正文和焦点。关闭返回原稿与选区，再打开不串话题 |
| 输入工具 | 主会话、侧问与队列编辑共用输入组件。加号的悬停提示和辅助功能名称同时说明附件和示例。仅展示当前区域可执行的操作，模型只读时显示为信息 | 从空侧问开始，依次测试空格、回车、键入、清空、有效图片、失败附件、生成中断与重试。空稿禁发且无错误提示。主会话仍可续发和插话 |
| 生成中切换 | 同一连接、同一轮且增量连续时，切回会话应保留已显示的文字并继续追加。切到别处不能显示原会话的回复。真实缺段、重试或断线时按快照恢复 | 等正文出现后切走，仍在生成时切回。核对原前缀、后续新文字和图片，不能退回只有“工作中”的状态。单独核对中断与落定后的历史。只检查最后一屏无法证明中途连续 |
| 完成反馈 | 正文、会话行、待发区、发送按钮和错误提示须对应同一轮实际状态。完成后残留排队标记、短暂误报历史不可读均视为失败 | 先插话后续发，以及带大图历史下先续发后插话。取证后再切走、重开、加载更早消息。全程记录提示和附件，区分停服、并发追加与文件损坏 |

### 交互细节与取证

- **悬停**　字标及顶栏、会话行、抽屉、风景预览与浮条、编辑区操作按可用性逐个检查。移入只提亮当前热区，不能被不透明底色遮住。移出、禁用后复原。选中行在悬停时仍可辨识。只读信息不制造点击暗示，禁用按钮无按压反馈。键盘焦点独立可见，关闭抽屉归还输入焦点。
- **动效**　相邻会话继续共用同一块平移的选中底色。悬停不改变选择。折展、切页、选中、按下与释放沿用[共用参数](macos-components.md#交互细节)。中途反向从当前位置接续。短距离打字与删除只平滑移动插入点，禁止延迟文字或异步修改选区。关闭动效或启用系统减少动态效果时立即落位，保留静态高亮和等待反馈。失焦暂停装饰动效。
- **证据**　按[真窗流程](testing.md#macos-应用与真窗复验)在总表嵌入同一候选的原始截图。记录主题、窗口尺寸、缩放、焦点及动作。悬停要看移入前、停留、移出和禁用，动画要看起点、中间帧、终点与反向。保留关键帧、录屏或实测轨迹，不能用静帧推断流畅度。旧稿对照图仅说明场景和差异。漏测、首错和复测分列。

## 原型状态矩阵（Prototype Gate）

`scripts/gate.py --fast` 自动解析下表。模块前缀是计划中的 Swift 路径，并不表示已经建成。macOS 可见模块归入 `clients/swift/UI/`，共享协议和状态不属于可见模块。路径调整须同步更新矩阵。**`原型状态` 列仅允许使用 `Signed`、`TextDecisionOnly`、`Draft`、`Unprototyped` 四种枚举值**；任何处于 `Draft` 或 `Unprototyped` 的切片，严禁在 Swift 客户端中提前建立对应业务功能模块。**`参考资产` 列禁止引用 `.png`/`.webp`/`.jpg`/`.jpeg`/`.gif` 静态图片；`Signed` 行必须引用至少 1 个 `.html` 原型文件。**

| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |
| --- | --- | --- | --- |
| 00 Brand Shell | Signed | `clients/swift/UI/shell` | `ui-reference/00-brand-shell/scenery/preview/games.html`（风景与外观抽屉）、`ui-reference/M2-conversation/m2-3/index.html`（复用外壳原型）、`ui-reference/00-brand-shell/theme-colors.json`、`ui-reference/00-brand-shell/welcome/dark-coat/catboy.wgsl`（注：`00-brand-shell/welcome/index.html` 仅为截图画廊页，不作壳层事实） |
| M2.1 | Signed | `clients/swift/UI/composer` | `ui-reference/M2-conversation/m2-3/index.html`（沿用 R8 共用编辑框） |
| M2.2 | Signed | `clients/swift/UI/completion` | `ui-reference/M2-conversation/m2-2/index.html`、`ui-reference/M2-conversation/m2-3/index.html` |
| M2.3 | Signed | `clients/swift/UI/composer/AttachmentShelf`、`clients/swift/UI/composer/Paste`、`clients/swift/UI/composer/ImageGallery` | `ui-reference/M2-conversation/m2-3/index.html?slice=3` |
| M2.4 | Signed | `clients/swift/UI/transcript`、`clients/swift/UI/rich`、`clients/swift/UI/status_bar` | `ui-reference/M2-conversation/m2-3/index.html?slice=4`（已排除 R9 HTML 预览卡） |
| M2.5 | Signed | `clients/swift/UI/reader`、`clients/swift/UI/webview` | `ui-reference/M2-conversation/m2-3/index.html?slice=5` |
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

## 2. 交互状态与历史参考

下表保留历史交互语义，供检查状态遗漏。Mac 的命中区域、图标、颜色、动效和辅助功能依现行原生组件及上方校对要求实施。CSS 类名、Windows 专属样式与旧稿数值只用于定位。

| 区域 | `:hover`（悬停） | `:active` / 点击（按下） | `:focus-visible`（键盘焦点） | `:disabled` / 只读 | 高对比度 / 特殊策略 |
| --- | --- | --- | --- | --- | --- |
| 品牌与欢迎页 | 猫脸轻微跟随指针，可点击字标和按钮局部高亮 | 点字标回到欢迎页，按钮按下轻缩并回弹 | 轮廓清楚，不被玻璃裁切 | 禁用时仅显示状态 | 保留系统窗口控件、托盘与高对比语义 |
| 对话与输入 | 会话、菜单和工具按钮各自高亮，指针移出后恢复 | 选中底色平移，发送后立刻出现反馈 | 输入区外层柔光，焦点随操作返回 | 空白、只读、等待审批和不可用状态不得误发 | 组合文字优先，减少动态效果时取消位移 |
| **`M3-tools/` 工具流、审阅与审批** | `34 px` 工具行悬停（`.action:hover` / `.file:hover`）仅高亮当前所指操作或文件（`--hover` + `--ink`，文件路径位置下划线 `underline-offset: 3px`）；行号悬停（`.code-row:hover`）显示批注按钮 `i`；审批次要按钮与范围项 `:hover` 切 `--hover`，`.primary:hover` `83% --send-bg` 或 `85% --ink`；**重试按钮鼠标悬停不加紫框**。 | 工具行 `.action`/`.file`/`.summary`/`.count` `:active:enabled` 切 `--picked`；审批 `.primary:active` 切 `72% --send-bg`（计划批准 `translateY(1px)`）；批注与保存 `.primary:active` `translateY(1px)`；Ask 提交 `.ask-submit:active` `scale(0.96)`。 | 所有工具、抽屉、批注与表单按钮 `:focus-visible` 显 `1.5px solid var(--glass-focus)`（`outline-offset: -2px`；Ask 与阅读高亮 `2px solid var(--accent)`）；重试仅键盘聚焦显示焦点环。 | 禁用工具/文件/按钮 `opacity: 0.45–0.55, cursor: default`；**审批卡归属 `SessionActor`（切会话/切窗保持挂起、侧栏显示「待确认审批」徽标，切回重计本窗口 `500 ms` 守卫）**，展示或切回后 `500 ms` 内禁止批准（仅可立即拒绝），未满 `500 ms` 时批准区呈禁用态（`opacity: 0.46`）；严格模式下聚焦答复按钮不响应空格/`Enter` 误触；过期/越权资源不可提交旧批注。 | 仅新片段透明度柔显（正文 `8%->100%, 240 ms`，工具行 `12%->100%, 200 ms`，自动收拢 `260 ms`）；有选区/焦点/手动展开/抽屉打开时不自动收拢；`forced-colors: active` 用 `ButtonText`/`Highlight`/`CanvasText` 保留可读标记。 |
| **`M4-workbench/` 会话树、多窗与面板** | 侧栏项目行/工作树行/会话树列表行 `:hover` 切 `--hover`（当前会话行常驻 `--picked` + `1px var(--border)`，后台流式/待确认/异常会话显示实时状态徽标）；分隔线 `#rdResize`/`#seam` 悬停显 `2px var(--active)` 导轨；标签关闭按钮在细指针设备非悬停非当前态淡隐，悬停/聚焦恢复；用户与助手气泡悬停显操作图标（用户仅时间/复制/「回退到这里」，无省略号菜单）。 | `.primary:enabled:active` 切 `scale(0.96)` + `--active` 背景 + `--stock` 前景；普通操作按钮 `:active` 切 `--picked` 或 `--control-hover`；M4.5 `.solid45:active` `opacity: 0.72`、`.plain45:active` `translateY(1px)`。 | 树/历史/上下文面板按钮 `:focus-visible` 显 `1.5px–2px solid var(--active)`（`outline-offset: -2px`）；输入框聚焦显 `--active` 边框与 `15%` 外晕；M4.3 树选中行聚焦带 `30% --active` 内框；M4.5 关闭浮层还焦到圆环。 | **多窗独立观测，服务按稳定意图号幂等受理，同会话串行执行。同一会话仅一窗编辑，另窗须确认接管，外部进程占用同一会话时只读**，编辑框上沿显示眼睛图标 +「只读」+ 右侧「接管编辑」；输入框 `readOnly = true`、发送键改锁图标且 `disabled`；禁用附件、模型切换、权限与审批操作；M4.6 删除/清理/分享弹窗默认聚焦「取消」。 | 概览卡与右侧抽屉严格互斥；`forced-colors: active` 对树选中行与切换态显 `2px solid Highlight`；断线未知结果状态禁用发送与移交，须核对并勾选确认后方可解除保护。 |

## 3. Swift 原生组件与平台映射

1. **Token 化色板与字体约束**：
   - 色彩取自当前风景或纯色主题的 `Palette`。使用共用的玻璃、按钮和焦点样式，避免各自写死色值、描边与阴影。
   - 复用产品内置字体与系统中文回退。核对长标题、中文组合、表情、数字和代码的行高与省略。
2. **严格剥离原型包装壳**：
   - 原生桌面组件中，必须彻底剥离原型 HTML 中的 `.spec-bar`、`.spec-note`、`.review-rail`、场景选择器（`#kind`/`#variant`）与 `data-preview` 演示辅助属性。
3. **原生控件**
   - **长对话 / 会话列表 / 会话树 / 搜索结果**：使用原生虚拟列表承载万条级增量投影，禁止每次增量全量重建视图。
   - **主/侧问/批注输入框**采用平台文本系统，默认单行最小 `26 px`、字号 `14 px`、行高 `22 px`。主输入框单行最小 `27 px`，开启风景时字号 `15 px`、行高 `23 px`，按 `12` 行、窗口高度的 `26%` 和 `256 px` 三者中较小的上限自适应伸缩。中文 IME 组合期禁止拦截快捷键或触发提交。
   - **富文本、工具块、代码差异与图表**由共享内容协议映射到原生组件。须保留 8 类内容的可观察结果，覆盖代码、Markdown、数学、Mermaid、ANSI 日志、图表、表格、差异、选区与滚动。
   - L2 独立核对状态与输入，L3.5a 按交付平台用真实窗口复核。系统 WebView 仅限 M2.4/M2.5 的预览抽屉，遵守[隔离决策](decisions.md)。调试能力不得随正式包发布。

## 4. Catboy 壳层、布局与 M2–M4 核心规格

### 4.1 品牌壳层、底栏与十一套风景（`00-brand-shell`）
- **欢迎页**：浅色奶油 / 深色烟紫配色，保留风景着色、猫脸呼吸与眨眼动效，不再重复绘制品牌文字。项目与分支仅在欢迎页首条消息提交前选择。
- **底部状态栏**：占窗口底部完整 `30 pt`。有背景时字标、左栏和底栏共享沿窗边转弯的玻璃。底栏通过渐隐高光、浅渐变和读数间隔呈现独立层次。左侧收起时底部仍覆盖全宽。关闭风景时连续过渡到不透明的底部基色（浅色 `#eee5d8` / 深色 `#17191e`）。正文和右抽屉避让底栏。左侧仅保留模型用量与内存（区分客户端与后台服务，Runner 未驻留时用 `宿主 待机`，不可据此推断 Server 已退出），右侧空白无入口。
- 左上角艺术字标、彩色应用图标与简化描边菜单栏图标分工明确。点字标回欢迎页，菜单栏图标可恢复主窗，应用退出时撤下。
- **十一景**沿用用户已确认的 `00 Brand Shell` 交互稿 `ui-reference/00-brand-shell/scenery/preview/games.html`。浅色有陶森特、联邦废土、春日农场、风之旷野、蘑菇浅滩、西部牧场，深色有庞镇夜雨、巴黎暮钟、霓虹港、月球表面、暮色穹顶。支持无背景基色与顶栏开关。
- 窗口共用动态取景，两侧毛玻璃，透明会话正文保留渐变阅读遮罩。主题驱动猫脸耳饰、编辑框反光和按钮颜色，十一处地标可触发彩蛋。巴黎信仰之跃临时隐藏界面后恢复。文字编辑、审批和层叠浮窗优先处理输入。
- 单击地标、点外观抽屉的场景互动按钮或在欢迎页连点猫脸三次可触发彩蛋。离开输入框后，`←` / `→` 切景，`1` 到 `4` 直达四款游戏，`G` 打开全部风景，`F` 切换纯风景，`E` 触发彩蛋，空格暂停或继续，`Esc` 退出。窗口失焦时动效停钟，切景直接呈现新图。重启后保留当前风景、明暗偏好、动效开关和减少透明度设置。

### 4.2 全局快捷键与排除项

下列按键沿用旧 Windows 设计的动作。macOS 按 [M2 开发前决策](decisions.md#m2-开发前决策)优先使用 ⌘ 快捷键。检查系统、菜单和输入法冲突后，保留无冲突的 Ctrl 快捷键。
- `Ctrl+B` 收放左侧栏；`Ctrl+K` 搜索会话/快速切换；`Alt+/` 居中阅读搜索弹窗；`Alt+O` 链接提示标签与历史扩展链接浏览器；`Ctrl+T` 折展思考过程；`Ctrl+Shift+V` 原样粘贴纯文本；`F5`/`Alt+R` 回复下方单次重试；`Alt+L` 重探外观重绘；`Esc` 关闭当前弹层/取消搜索并还原位置。
- 明确排除：Vim / Emacs 编辑键位、`/copy`、`/open`、`/wrapped` 年度回顾、暂停投递/继续发送队列按钮、R9 HTML 预览卡与 HTML 离线沙箱、`omp predict` 桌面 UI。

### 4.3 M2–M4 已签收/决议行为基线
- **M2.2 补全、引用与预测（全量不删减）**：`/` 面板名称与说明 `13 px`、图标 `15 px`、状态 `12 px`、整行高 `32 px`，空间足够时显示 10 条整行。遇到窄窗、多行草稿或首问项目行时，按托盘上方可用高度显示完整行，其余可滚动到达。图标按命令区分，子命令沿用父图标。列表名称省略前导 `/`，无障碍名称和实际插入值保留 `/`；`@` 七类引用（文件、`@m:`、`@chat:`、`@git:`、`@int:`、`@ssh:`、`@s:`）支持 `Tab`/`Shift+Tab` 切换；`^` 仅作当轮模型指定（`Shift+←/→` 调思考等级），底栏确认才切会话模型；预测共用 `14 px`/`22 px`，无 Tab 键帽，采纳不跳行不发送；含本机单词预测守护进程与退出清理（整句预测默认关、可显式开）。
- **M2.3 粘贴、拖放与附件**：`< 100` 行且 `<= 1000` 字符直插，`100–999` 行或超 `1000` 字符折为缩略预览胶囊，`>= 1000` 行转 `local://`（末尾 `\n` 不额外计行）；敏感密钥弹窗首尾留字中间打码（空名回车临时保护，填名存 `@s:名字`，`Esc` 取消且不插入内容，只有选择「粘贴原文」才插入原文）；用户主动选择文件或图片并发送后才可按模型能力上传。图片上限 `20 MiB`，非视觉模型新增图片居中拦截，切模型保留已有图片。读取前按插入顺序分配 `#n`，失败胶囊保留文件名、编号和原因。上方提示失败项不会发送，支持定位、单项移除和一键移除失败项；麦克风按钮留原型外观与禁用提示（归属 M8.3）。
- **M2.4 富内容与连接状态行**：支持 Markdown、代码高亮、表格、公式、Mermaid、图片、SVG、超链接等。按 [M2 开发前决策](decisions.md#m2-开发前决策)优先使用 Swift 原生能力，并随生态支持扩展格式。正文保持通透，代码块使用独立的低对比度材质，支持一键复制。五张缩略图同排等宽，单格宽高比 3∶4，间隙 `3 px`。点击图片打开 R8 大图预览，保留独立的原生窗口按钮。深底工具栏显示文件名和序号，缩放下拉框以适配尺寸为 100%，可选 50%、75%、100%、150% 和 200%。左右圆钮与方向键循环翻页，保留倍率，关闭后还焦原图。悬停时仅框内图片放大至 `1.075` 倍，移出还原；SVG 代码块支持「预览 / 代码」切换渲染，默认预览；HTML 围栏与裸 HTML 文档统一按普通 `html` 代码块渲染（不做 R9 预览卡）；外链、本地 `.html` 与 `local://` 资源以超链接 UI 渲染，点击直接打开右侧抽屉 WebView（非 HTML 的 `local://` 走原生阅读抽屉）；连接状态行默认 `60 s` 无进展才显示转圈与阶段；内嵌 `<iframe>` 仅作外链提示卡，点击可打开抽屉。
- **M2.5 搜索、链接与右侧抽屉**：`Alt+/` 居中搜索清空旧结果且仅接受最后一次查询。摘要取命中段的可见文字，链接只显示命中的链接文字，代码保留字面符号；阅读与侧问都按工作区宽度排版。达到 710 pt 时并排显示，侧面占 42%，限制在 370–540 pt（含外侧间隔），为正文保留至少 340 pt。窄窗或放大时覆盖工作区并避让顶部标题；抽屉 WebView 行为边界见 [用户决策](decisions.md)。
- **M2.6 队列与重试**：生成中可继续输入，支持本轮插话 `steer` 和本轮结束后续发 `followUp`。输入框上方可折叠圆角队列卡片（「待发消息」+ 数量徽标 + 时机说明 + 折叠箭头），每行仅提前发送、编辑、撤回 3 个动作（按稳定队列项 ID）；生成中 `/usage` 或点用量直接打开面板不中断回复。
- **M2.7 侧问与旁注**：概览与右侧详情互斥。操作区提供查看主会话、有打开标签时的返回侧问和可写时的新建侧问。生成中分流由 `steeringTarget` 控制，概览无开关。详情独立草稿/选区/阅读位置，停止侧问不停止主回复；未确认不入主历史，确认仅写一次。
- **M3.1–M3.5 工具与审批**：8 类 `RenderBlock` 承载全量上游工具（原型已设计的工具做精修卡片，其余走默认折叠卡）；`34 px` 工具行与柔显入场（240/200 ms）及 260 ms 自动收拢；M3.2 资源抽屉占工作区 49%（`382–720 px`），支持 `a` 行间批注与 `A` 整文件批注；M3.3 审批默认只显「拒绝」与「允许一次」，强制 `500 ms` 可见防误触，绑定原窗口、连接、会话、任务、执行尝试、工具调用与有效期，切回后从卡片真正可见起重计；M3.4 逐题切换 Ask 表单；M3.5 计划审阅抽屉与居中冲突弹窗（宽 `<= 510 px`）。
- **M4.1–M4.6 工作台与会话**：M4.1（R6 文本决议）右上概览与抽屉互斥、只读 Git 审阅不触发暂存/提交；M4.2（A 文本决议）单列快速打开选择器，支持无项目会话；M4.3 居中单列表会话树、用户消息原位回退、分叉后轻文字「返回原会话」；M4.4 编辑框上沿只读「接管编辑」条、断线保护核对与退出协商；M4.5 编辑框圆环浮层（上限 `606 × 668 px`、16×16 分布格、同窗外框定高）；M4.6 居中设置与记忆导出弹窗（最大 `884 × 626 px`，涵盖 10 类设置、生效规则、16 KiB 会话笔记、脱敏导出与确认分享）。
