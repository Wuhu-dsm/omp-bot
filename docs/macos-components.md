# 年糕 B · macOS 组件手册

[试用组件](ui-signed/niangao/library.html) · [完整工作区](ui-signed/niangao/index.html?scene=send&accent=rose) · [签收范围](ui-spec.md#原型状态矩阵prototype-gate) · [真窗校对](ui-spec.md#macos-校对顺序) · [原生分工](architecture.md#macos-界面选型)

界面分三层。**画布**给正文和阅读留出空间。**控件**用明度区分当前操作，提示、搜索、抽屉和弹窗按遮挡范围管理焦点。**角色和状态**用局部动作说明正在发生的事。烟粉只标记用户一侧的表达，蓝色区分确认与可操作的信息。输入、审批、错误和授权说明保留文字。

新 UI 先用组件库拼出可操作版本，把需求编号、状态、预期动作和取消路径放在一起供用户确认。随后按下列角色和尺寸接入原生组件。样本只演示外观与交互，产品的命令、名称和状态取自实际业务。文中尺寸为逻辑点，颜色用 sRGB。

## 视觉令牌

### 颜色与层次

[试切明暗](ui-signed/niangao/library.html#colors)。[色板](../assets/desktop/theme-colors.json)供 [DesktopAppearance](../clients/swift/UI/shell/Appearance/DesktopAppearance.swift)读取，窗口传递当前 `Palette`。视图使用语义角色或 `p.fill(_:)`。表中为默认色，辅助功能可提高对比度。浮层下方不可透出另一套文字。仅 `.menu` 在 `allowsMenuBlur` 时可用系统模糊。

| 角色 | 浅色 | 深色 | 用法 |
| --- | --- | --- | --- |
| `stock` | `#fcfcfc` | `#181819` | 阅读画布、主工作区 |
| `chrome`、`statusBar` | `#f3f4f5` | `#181819` | 导航、底部读数，深色下以分隔线区分 |
| `agentBubble`、`control` | `#e9eaeb` | `#1f1f20` | 助手气泡、低对比内嵌控件 |
| `panel`、`code` | `#f3f4f5` | `#28292b` | 面板、代码和审批详情 |
| `popover` | `#ffffff` | `#323435` | 浮层 |
| `composer` | `#fefefe` | `#323232` | 托盘、审批外层。实底加强为 `#ffffff` 与 `#343435` |
| `dialog`、`tile` | `#fcfcfc`、`#efefef` | `#28292b`、`#414244` | 设置窗及内部组 |
| `userBubble`、`send` | `#d6cdcf` | `#5c4d50` | 接正文前景色 |
| `primary` | `#0064d4` | `#0064d4` | 审批和主要确认，白色前景 |
| `accent`、`statusBlue` | `#0064d4`、`#0064d4` | `#1793ff`、`#0088ff` | 链接与状态分别取色 |
| `focus` | `#1277d2` | `#43a9ff` | 键盘焦点 |
| `ink`、`secondary`、`muted` | `#111112`、`#4b4d4f`、`#626569` | `#ffffff`、`#c4c6c9`、`#a1a4a8` | 正文、次要信息、说明 |
| `row`、`action` | 黑色 2.4%、5.1% | 白色 5.9%、12.2% | 行反馈与次级按钮，叠在各自实底上 |
| `line`、`scrim` | 黑色 10.2%、10.2% | 白色 12.2%、黑色 40% | 细分隔和模态遮罩 |

在实际合成底色上测主文字、辅助文字、非关键提示或图标，目标依次为 7∶1、4.5∶1、3∶1。`faint` 和 `tertiary` 只给弱读数或装饰。错误、警告、成功分别用 `error`、`warning`、`success` 加图标或文字。常态不描整圈边。`DesktopStroke` 分隔 0.5、选中 1、键盘焦点和增强对比 1.5。

### 字体

[文字样本](ui-signed/niangao/library.html#type) · [DesktopTypography](../clients/swift/UI/shell/Appearance/DesktopTypography.swift)

`DesktopTextRole` 同时供 SwiftUI 的 `.font(.desktop(.body))` 和 AppKit 的 `look.font(.body)` 使用。普通文字 Regular，强调、标题和读数 Medium。全局使用系统字体和系统中文字形，代码用系统等宽。数学专用字形与原生符号沿用各自的渲染入口。

| 角色 | 字号 / 行高 | 例子 |
| --- | --- | --- |
| `panelTitle`、`emphasis` | 20 / 26 | 面板主标题 |
| `title` | 16 / 22 | 分区标题 |
| `readingBody`、`readingStrong` | 16 / 22 | 对话正文、列表、引用、阅读 |
| `input` | 15 / 24 | 输入与占位 |
| `body`、`bodyStrong` | 14 / 20 | 导航、设置、确认按钮 |
| `label`、`labelStrong` | 13 / 18 | 列表、审批详情 |
| `caption`、`captionStrong`、`micro` | 12 / 16、11 / 14 | 辅助说明与行内标签，最小号限密集读数 |
| `code` | 14 / 21 | 行内代码、代码块 |
| `readingTitle1` 至 `readingTitle6` | 28 / 34、24 / 30、21 / 27、19 / 25、17 / 22、16 / 22 | Markdown 标题 |
| `readingMetric`、`readingCompactMetric` | 27 / 32、23 / 28 | 用量和额度 |

聊天文本通过 `look.chatFont(_:)` 读取本机偏好。系统字体、系统圆体与系统等宽保留旧偏好键。手选字号 13–19 仅改变聊天输入和双方正文，手选 15 仍为手动值。预览即时重排，不重建草稿。取消复原，重置回角色默认值。代码、标题和操作尺寸独立。

## 基础组件

[控件与状态](ui-signed/niangao/library.html#button) · [分段与开关](ui-signed/niangao/library.html#selection) · [菜单](ui-signed/niangao/library.html#menu) · [DesktopKit](../clients/swift/UI/shell/Appearance/DesktopKit.swift) · [DesktopSurface](../clients/swift/UI/shell/Appearance/DesktopSurface.swift) · [Panel](../clients/swift/UI/shell/Panel.swift) · [Controls](../clients/swift/UI/shell/Controls.swift)

| 组件 | 使用方法 | 约束 |
| --- | --- | --- |
| `DesktopSurface`、`DesktopHost` | 前者供 SwiftUI，后者给 AppKit。按 `.canvas`、`.sidebar`、`.control`、`.popup`、`.tile`、`.code` 等角色选底 | 单个轮廓只铺一层。普通控件及代码半径 12，组卡 16，菜单 20，弹窗 24，设置与输入 32 |
| `Panel`、`DesktopOverlay` | `.right` 放贴边资料栏，左侧保留 1 pt 分隔线。`.editor` 和 `.tray` 放输入，`.approval` 专用于审批，`.notice` 放通知，`.card` 放组卡。`.menu`、`.dialog`、`.settings` 分别承载菜单、确认和设置 | 模态阻断背后的鼠标、按键和辅助功能。内嵌编辑器共用已有底板。依次退出，焦点返回触发控件 |
| `DesktopInset`、`DesktopSelection`、`DesktopSegments` | 内嵌底、当前选中行和分段。多项复用同一块移动的选中底色 | 悬停、键盘指向和已确认值分开。拖动或移出不提交 |
| `Action`、`MotionButton`、`DesktopButtonStyle` | 发送用 `.send`。主要确认用 `.primary`。次要操作在 Action 用 `.subtle`，在 SwiftUI 用 `.secondary`。关闭用 `.close` | 确认区高 32、常规最小宽 100、相邻距 8，关闭圆钮 28。禁用降低明度，保留原因。危险确认初始聚焦取消 |
| `DesktopPress`、`DesktopFeedback` | 热区内用亮度区分按下与悬停，保持原轮廓 | 普通按钮不整体缩放。失焦、移出、隐藏、禁用时清理瞬时反馈。隐藏按钮不拦截点击 |
| `styleInsetField`、`DesktopBadge` | 输入使用原生光标。`.inline` 20，`.model` 和 `.information` 25，`.standard` 27 | 模型可点区域高 30，信息样式无可点暗示。长名中间省略，完整提示和辅助说明保留 |
| `ProviderMark`、`NianGaoSymbol` | 前者按实际供应商标识取图，后者承载模板图标。其余图标用同组、同线重系统符号 | 供应商未知时用中性占位。原地切换明暗时单色图跟随前景，品牌色保留。按钮提供动作名称，避免重复朗读装饰图形 |

### 加一个面板内操作

复用当前窗口的外观对象和命令。`canRetry` 与 `retry` 由调用方按真实可重试状态传入。结果未知仍走人工核对。

```swift
Button(action: retry) {
    Label("重新连接", systemImage: "arrow.clockwise")
        .font(.desktop(.body))
        .frame(maxWidth: .infinity, minHeight: 36)
        .background(DesktopInset(palette: look.palette))
}
.buttonStyle(DesktopPress(motion: look.animatesControls, palette: look.palette))
.disabled(!canRetry)
```

### 年糕和图标

[动作预览](ui-signed/niangao/library.html#avatar) · [图标](ui-signed/niangao/library.html#icons) · [资源清单](../assets/desktop/niangao/manifest.json) · [原生播放器](../clients/swift/UI/shell/Appearance/CatboyView.swift)

- `CatboyView(look)` 由 AppKit 复用，SwiftUI 用 `NianGaoAvatar(look, pose: .idle, size: 56)`。`look.coat` 默认奶白，可换蓝灰、可可。选择跟随当前配置域，重启保留，不经 IPC。三套各十个 480 × 480 透明动画，挥手原片每秒 24 帧，其他原片每秒 30 帧。包内只存一份源资产。
- [播放时钟](../clients/swift/UI/shell/Appearance/WindowFrameClock.swift)跟随窗口所在显示器的刷新节奏。macOS 14 及以上使用窗口显示链接，macOS 13 使用对应屏幕的显示回调。换屏与改变显示模式须重新绑定。素材时间轴保持原速，按目标时刻混合相邻画面。全幅透明原片保持一份，后台建立各帧的位置索引，每次只将目标帧交给 ImageIO。左轨和主头像共享相同帧，各自按当前进度预取四帧。单次动作结束前预取下一动作，结尾不混入另一姿态，切换动作或服装时拒绝过期帧。
- 定时采样和像素检查覆盖 60 与 120 Hz，实机记录屏幕上限、有效显示回调和停顿。未连接的显示器不得作为已实测。减动、后台暂停和系统节能不保证以屏幕峰值播放。
- 头像限定在圆形内。浅底 `#f2eee9`，深底 `#000000`。左轨 48、会话 56、欢迎和资料 128。短窗会话缩到 40–48，欢迎页优先保留 96–128，展开候选至少保留 44 与 8 间隙。占位和实际画面同框，不能挤扁头身或漏方角。
- 首屏挥手后待机。倾听时可点头，休息时可伸懒腰。思考、工作、制作和完成不被悬停打断。失焦、遮挡、隐藏时暂停，恢复不追赶。相同动作和睡衣恢复时沿用已显示的相邻两帧与混合权重。减动取静帧，点击与辅助操作仍有效。
- `NianGaoRailIcon` 由按钮宿主接收悬停和焦点。对话点点、搜索镜片等仅在进入时演一次，离开复原，快速反向不叠播。`NianGaoIcon.arrow.image(look, size: 18)` 与 `NianGaoSymbol(.arrow, look, size: 18)` 共用源路径。应用图标 256 像素，菜单栏图标为 48 像素模板、显示 18 pt，点击恢复主窗，退出撤下。

| 动作 | idle | wave | listen | think | work | make | done | rest | nod | stretch |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 帧数 | 156 | 96 | 96 | 90 | 126 | 120 | 65 | 165 | 66 | 100 |
| 减动帧，从 0 计 | 34 | 30 | 40 | 42 | 51 | 51 | 26 | 61 | 11 | 45 |

[逐帧查看](ui-signed/niangao/index.html?motion=work)只供本地复核。按下暂停应停留在眼前帧。拖动进度后换装，同一动作继续使用相同帧号。试 0.5、1 和 1.5 倍、重播、快速切换与键盘定位，迟到的帧不能覆盖当前选择。减动时默认静止，用户仍可主动逐帧查看。关闭后停止调度。进度控件与预览图集不进入应用包。

### 交互细节

[动效样本](ui-signed/niangao/library.html#motion) · [原生按钮](../clients/swift/UI/shell/Appearance/MotionButton.swift) · [布局时钟](../clients/swift/UI/shell/WorkspaceMotion.swift)

| 对象 | 时序 | 取消和反向 |
| --- | --- | --- |
| 热区与选中 | 悬停 120 ms，选中 240 ms，曲线 `(0.15, 1, 0.4, 1)` | 指针离开恢复，选择从当前呈现位置继续 |
| 折展与输入 | 面板 320 ms，聚焦和失焦 260 ms，多行输入 180 ms，候选 150 ms | 共用窗口刷新时钟。直接拖动跟手，松手后再收敛。反向不中断正文、编辑或选区 |
| 发送与停止 | 槽位展开 160 ms。旧图标 90 ms 淡出到 0.6 倍，新图标延迟 35 ms，从 0.6 倍用 320 ms 弹簧进入，刚度 520、阻尼 42、质量 1 | 仅图标缩放。按下到松开之间切换动作、会话、运行或禁用时，旧点击失效，切回也不续按。交叠期间不响应新的鼠标按压。键盘与辅助按压读取当前动作，保持单次触发 |
| 审批与详情 | B 原稿从下方 7 pt、35% 不透明度出现，380 ms。详情折展 320 ms | 仅调呈现。允许时点按真实窗口连续可见时长独立判断 |
| 光标、流式与等待 | macOS 14 起，同一行单字键入或退格时插入点水平缓出 80 ms。消息入场上移 8 pt，等待三点错相 | 组合、换行、选区变化、失焦、旧系统或减动直接用系统插入点。首批正文、停止和失败终止等待 |

使用 `DesktopMotion` 和 `look.animatesControls`。手动关闭或系统减动直接显示目标值，保留静态高亮、进度文字与焦点。只有装饰可延后，禁止延后文本写入、审批失效和读屏反馈。

## 业务组件

先在[工作区](ui-signed/niangao/library.html#overview)切换状态，再按下列入口和原编号核对原生实现。[点子列表](ui-signed/niangao/library.html#ideas)只演示分组、图文行和更多菜单，不增加点子业务。具体实测范围见[Muse 交互与业务差异](niangao-reference.md)。

### 工作区和两侧导航

左轨使用画布 `stock`，展开中的入口用 `panel` 圆底。浅色下会话列表为 `chrome`，与左轨区分。主对话用空心气泡，侧问用带两行文字的气泡，统一为 44 点热区。

[左侧导航](ui-signed/niangao/library.html#sidebar) · [资料栏](ui-signed/niangao/library.html#profile) · [Workspace](../clients/swift/UI/shell/Workspace.swift) · [Sidebar](../clients/swift/UI/shell/Sidebar.swift) · [Inspector](../clients/swift/UI/shell/Inspector.swift)

| 区域 | 尺寸与排列 | 交互和反例 |
| --- | --- | --- |
| 左轨 | 宽 78，交通灯下放圆形头像。图标热区 44，中心距 56，对话与搜索画布 32，其余 24 | 点头像打开资料，重复点对话收展会话栏。会话查找、侧问、新建和设置走实际命令。未读或审批只用真实状态。短窗所有操作可达 |
| 会话列表 | 默认 240，最大 420。顶部高 60，边距 12，搜索胶囊高 36。行高 36、圆角 12、左右内距 12。双行结果高 48 | 按载入标题与标识筛选。重名附真实标识区分。选中底不跟随鼠标。`RunStatusMark` 固定 16 槽位，表现排队、准备、生成、待审批、中断、失败或待核对，完成留白 |
| 分隔条 | 命中宽 16，避开顶部按钮和底栏。为中栏留 420。若被资料栏或小窗临时夹限，重开按用户宽度恢复 | 窗口未激活也能首按左键开始拖动，仅限未被遮挡且启用的分隔条。位移不超过 4 视作点击。收起时右拖达到 64 展开。展开时向左拖至剩余宽度不超过 20 收起。左右键每次 24，Shift 加速到 96，Home 回 240，空格或回车切换。Esc、失焦、覆盖或变窗取消 |
| 紧凑窗 | 宽小于 840 初始隐藏左侧，顶栏展开 78 + 240。无拖条。常规窗收起仍留 78 | 点遮罩或 Esc 关闭，归还输入焦点。保留窗口拖动空区和交通灯。窄左侧、资料栏与内容抽屉避免重叠 |
| 会话标题与底栏 | 圆形头像和「年糕」居中，短窗可横排。全宽状态栏高 30，工作区和抽屉留出底栏 | 系统标题区分新建和真实会话。审批提示取当前请求。用量与内存可辨，长模型名在帮助和辅助名称可读。宿主待机与停服分开 |
| 资料 | 右侧宽 360，窗宽至少 1140 且中栏可留 420 时并排，否则覆盖。标题 22，四段高 36，内距 4，图标 20 | 活动显示项目、权限、服务和重连。审批仅指向实际待办。外观可换装与切主题。会话点选实际已载入项。无数据保留空态。遮挡时禁止背后审批 |

宽窄切换保留用户偏好与选区。搜索按钮和 ⌘K 快开会话，⌘F 和 ⌥/ 用于正文，⌥O 用于链接，⌘R 保留历史入口。短窗、同名、无标题、取消拖动和审批遮挡分别按 [M57](manual-acceptance/m57.md) 复验。

### 会话与输入

[输入](ui-signed/niangao/library.html#composer) · [候选](ui-signed/niangao/library.html#completion) · [附件](ui-signed/niangao/library.html#attachment) · [Composer](../clients/swift/UI/composer/Composer.swift) · [候选层](../clients/swift/UI/completion/Choices.swift)

- 普通编辑以系统插入点表示焦点。托盘保留中性底与阴影，聚焦前后不画蓝框。增强对比度下外层静止描边 1.5 点，聚焦加粗到 3 点。内嵌编辑器不重复描边。
- 首问宽限 720，水平留白至少 24，紧凑时 16。[工作位置](../clients/swift/UI/composer/ComposerLocation.swift)独占 36 高的一行，胶囊高 28，居中，下方留 8。三个标识共享柔和胶囊底，按「本机 / 工作区 / 分支」的顺序用细分隔划开，图标 16，标题单行。追问、队列和审批同宽，上限 768，距中栏两侧至少 16。长稿增高后内部滚动。附件区按实际状态增高 37 或 59。
- 编辑面单行收起 58，展开 112。首问展开含环境行共 148。浅色底 `#fefefe`、深色底 `#323232`，两层阴影沿用下表的第一级。默认及全键盘控制无彩色描边，增强对比度用墨色。聚焦转场 260 ms，从当前高度连续反向，保留输入实例、选区和光标。聊天底边不变，欢迎页保留托盘起点。已打开的输入辅助面板保持展开，退出后归还焦点。短窗口的多行稿将触及高度上限时，文字与工具之间的留白最多收紧 8 点，至少保留 10 点。
- [编辑工具](../clients/swift/UI/composer/ComposerBar.swift)用 18 模板与 32 热区，左右距 13，图标间距 4。加号后为盾牌权限，右端从左至右为真实上下文环、层叠模型图标和名称、听写、发送或停止。按实际能力保留预设与插话。窄窗先缩短按钮文案，再仅保留图标、提示和辅助名称。撤销只对本会话真实授权开放。工具透明度与垂直偏移跟随托盘高度，前半程隐藏，后半程平滑进入。失焦收回辅助工具。系统听写不自动提交。
- [候选](../clients/swift/UI/completion/Completions.swift)距托盘 8，内距 6，半径 16，命令双行高 56，左右内距 12，选行半径 12，面板不高于 256。其他紧凑行高 32，最多 10 行，20 项分页。键盘能抵达屏外与末项。分类条锚定底边，选中类为长胶囊，其余按 SDK 顺序显示六个圆钮。名称与标识左对齐，SDK 上下文和价格靠右。模型价格和当前类图标用强调色。切分类保留查询及焦点，Esc 还原草稿。异步刷新不得关闭刚打开的命令菜单。

| 浮层 | 几何和内容 | 明暗与阴影 |
| --- | --- | --- |
| 托盘与命令候选 | 与输入列同宽，候选列表有独立滚动和截断，短标题在上，说明在下 | 一级。黑墨 `#111112` 下移 2，模糊 8 和 16，透明度分别 8% 与 4%。候选浅色白、深色 `#28292b` |
| 工具说明卡 | 宽度上限 392，半径 32，内距 16，圆形关闭 28，次级通栏高 36 半径 16 | 一级。浅色 `#fcfcfc`，深色 `#28292b`。次级浅色底叠黑 5%，悬停时亮度乘 0.975，按下乘 0.965 |
| 锚定菜单 | 紧凑工具保留圆角与留白。锚点和首行不随悬停漂移 | 三级。下移 6 和 8，模糊 16 和 32，透明度 16% 与 12%。减透和高对比走实色 |
| 大图说明卡 | 对照补图的大封面变体，名义宽 393，半径 38，锚点间隔 14，底距 20。只在有真实大图说明时使用 | 浅色柔焦、顶部 1 点内高光，深色 `#28292b`。投影扩散到 60。示意邀请功能不进入产品 |

[启动环](../clients/swift/UI/multi_window/StartupWindow.swift)外径 60、线宽 8，圆头双弧每 2.5 秒旋转两周并叠加变速位移，沿弧使用 `#0082fb`、`#0064e0`、`#0040dc` 三个蓝色色标。握手完成后若有内容需要恢复，[骨架](../clients/swift/UI/multi_window/StartupSkeleton.swift)沿用最终画布、侧栏、输入列和年糕圆框的几何。会话末段三行按可用宽度的 1/3、1/2、2/5 排列。欢迎页预留工作位置和展开后的托盘。深色骨架最亮约 `#212122`，以 2 秒为周期做轻微呼吸。减动时保持静帧。真实连接、历史、快捷键、待发核对和模型目录处理完再交接，普通交接为 190 ms。首次配置、真实错误、待审和减动直接进入对应界面。任何演示用延时只属于交互稿。

[输入工具浮层](../clients/swift/UI/composer/ComposerPopover.swift)复用菜单和说明卡的外观。先交给浮层处理键盘和辅助功能。快捷键不会穿透到审批或发送。切换会话、失焦和失去编辑权都要关闭。恢复输入时保留原选区。系统听写只向当前前台窗口的可编辑文本框派发一次，命令未受理时提供系统路径。

- [行内标签](../clients/swift/UI/composer/PromptChips.swift)在草稿、侧问、队列和气泡内保留插入位置。图标与短名称整体排版，正文与标题共享基线。退格整块删除，换行、换肤和入场不移动文本插入点。保护标签只显示别名。正文中同样的字面示例保留原样。附件失败保留编号、文件名和原因，按[附件规格](ui-spec.md#m23-粘贴拖放与附件)独立移除。

| 编辑状态 | 右侧操作 | 可独立验证的反例 |
| --- | --- | --- |
| 空白且无图 | 收回发送槽 | 空白与未确认组合不误发，清空后仍有有效图片则保留发送 |
| 有效输入 | 烟粉发送 | 禁用模型、权限不足、处理中与失败分别检查，保稿并说明原因 |
| 生成或中断中 | 仅可中断时显示停止，正在停止禁重复 | 无法中断时不根据提示文本推断。按实际路由区分插话和续发 |
| 只读 | 锁定与接管说明 | 不显示可发送暗示。外部占用禁止强抢 |
| 队列编辑 | 保存该项 | 操作按原 ID 生效，附件位置和主线草稿不变 |

### 对话里的表面与热区

[对话](ui-signed/niangao/library.html#chat) · [代码](ui-signed/niangao/index.html?scene=code) · [会话](../clients/swift/UI/multi_window/Conversation.swift) · [正文](../clients/swift/UI/transcript/TranscriptDocument.swift)

- 阅读列最大 720，与输入框共用中心线。右侧用户气泡上限取列宽 88% 与 520 较小值，左侧助手短文按字形收窄。内距横 15 纵 11，最小高 44，半径 22。同组相接侧半径 6，分段距 4。B 常规组距 16。原生用户消息下方为复制热区留 24，下一轮约 31。窄窗避免与回到底部及滚动条重合。
- [工具行](../clients/swift/UI/transcript/ToolRow.swift)占 34 点，内收 1 点放置 32 点高的图文按钮。按调用独立展开，进度变更和重连沿用原有顺序。
- [消息操作](../clients/swift/UI/transcript/TranscriptActions.swift)允许指针从气泡移到图标。聚焦和辅助操作可触发，移出且失焦后不可命中，复制反馈不挤动正文。已发图片在上方靠右，标签保留原文位置。滚动条仅滚动和拖动时出现，空闲淡出并让出命中区。
- 等待胶囊 62 × 44，三个 8 点、间距 4，辅助名称「工作中」。[流式显字](../clients/swift/UI/transcript/StreamReveal.swift)只改变已接收字符的临时前景，按阅读顺序显现。原文、语法颜色、选区与滚动锚点稳定。相邻增量不重播，停用动效立即显示完整已收正文。切走后再回，核对历史补图、同文不同项和插话，见 [M67](manual-acceptance/m67.md)。
- [富文本](../clients/swift/UI/rich/ReadingMarkup.swift)维持单一可选文本流。[行内代码](../clients/swift/UI/rich/InlineCode.swift)按行分段，圆角 6。代码块在正文内半径 12，保留高亮、复制和超长行。表头、间距与细分隔区分列。公式检查中文、分母与上下标，无法解析时保留原文。SVG 与源码互切保留源字符串，HTML 围栏只显示代码。

### 审批、队列与接管

[审批](ui-signed/niangao/library.html#approval) · [待发](ui-signed/niangao/library.html#queue) · [只读](ui-signed/niangao/library.html#readonly) · [DecisionCard](../clients/swift/UI/approval/DecisionCard.swift)

- 审批使用 `Panel(look, .approval)`，与输入共用 `.composer` 底色，独立布局和反馈。卡片在输入上方 12，圆角 24、内距 16、分组距 12。请求标题 14/20，详情 13/18、半径和内距 12。长命令和范围可选择、滚动，保留完整风险说明。主次按钮并排，详情折展不移走批准与拒绝。短窗优先让详情内部滚动。
- 普通回车保留草稿。Ctrl+Enter 仅允许一次，Esc 拒绝，Ctrl+O 仅切换当前可用范围。拒绝可立即执行。允许须同一次尝试与调用持续可见满 500 ms，重新可见重计。详情遮挡或改变焦点后复验边界，见 [M75](manual-acceptance/m75.md)。
- [待发卡](../clients/swift/UI/queue/QueueCard.swift)按稳定编号折展、前移、编辑、撤回。清空与提交后按真实结果更新。失败保留再次处理入口。只读条保持在编辑区上方。断线、未知结果、外部占用、接管、恢复与撤销许可分别说明。重试必须由用户明确发起。

### 搜索、抽屉和本地预览

[搜索](ui-signed/niangao/library.html#search) · [预览](ui-signed/niangao/library.html#preview) · [侧问](ui-signed/niangao/library.html#aside) · [SearchHeader](../clients/swift/UI/shell/SearchHeader.swift) · [ContentDrawer](../clients/swift/UI/shell/ContentDrawer.swift)

- 快开使用画布色浮层 `.finder`，最大宽 512、圆角 24，首行高 64，放大镜 16、间隔 12。会话搜索从窗高 1/4 起，按结果数收放至半窗，最多保留 352 点的结果区。零结果用放大镜、提示及新的搜索建议。翻查输入历史和阅读结果时，面板保持位置与高度。搜索光标与正文同色。结果高 48，圆形图标底 36，标题与摘要分行。首行和范围选择常驻，结果单独滚动。只定位最新结果一次。无匹配、无权限与失败分开。切主题不清查询，Esc 恢复原稿和选区。
- [阅读](../clients/swift/UI/reader/ReadingDrawer.swift)与[侧问](../clients/swift/UI/aside/AsidePanel.swift)共用尺寸、放大和关闭工具。并排与覆盖按[抽屉规则](ui-spec.md#m24m25-富内容搜索与抽屉)。侧问独立编辑和取消，便笺与转交预览分开，转交前确认。网页限授权预览，不提供宿主桥、凭据与越界导航。换肤不重载网页，撤权立即清空。

### 模型与设置的表面

[引导](ui-signed/niangao/library.html#setup) · [模型](ui-signed/niangao/library.html#model) · [设置](ui-signed/niangao/library.html#settings) · [权限](ui-signed/niangao/library.html#permission) · [用量](ui-signed/niangao/library.html#usage)

| 入口 | 排布 | 关键交互 |
| --- | --- | --- |
| [设置](../clients/swift/UI/settings/SettingsPanel.swift) | 常规与权限上限 800 × 600。标题区 60，导航宽 224，行高 32，图标 20，组内距 16–24，组半径 16 | 面板宽不超过 700 时分类改菜单。内容独立滚动，底部操作常驻。搜索中文或标识，按住预览、松开或失焦复原。修改可取消，读回来源和生效范围 |
| [首次设置](../clients/swift/UI/onboarding/ProviderSheet.swift) | 跟随账号和登录方式行数，长名称可辨 | 先选中，再点一次或回车激活。稍后设置保稿。授权可取消，重新进入用真实身份和默认选项 |
| [模型快选](../clients/swift/UI/settings/picker/QuickPicker.swift) | 距输入框 8 点，避开当前窗口实际标题区。首问向下，追问优先向上。搜索、候选和档位各自留位 | 当前勾、候选、光标独立。滑条保留一次按压，跨边界及反向不提交。高档窄光带，减动保留静态标签。见[键盘与作用域](ui-spec.md#模型与运行配置) |
| [模型中心](../clients/swift/UI/settings/models/ModelHubView.swift) | 复杂三列上限 1120 × 700，窄窗保留两列和详情返回 | 区分当前会话与设置。轮换、预设差异、备用顺序和账号各自确认，工作区只读 |
| [会话用量](../clients/swift/UI/status_bar/UsagePanel.swift)及[账号额度](../clients/swift/UI/settings/billing/BillingPanel.swift) | 会话用量上限 960 × 648，分段和更新时间常驻。图例、单位和周期独立可见 | 分开会话、账号与项目归属。缺报保留未知，查看不重置额度。窄窗可读长单位与多账号结果 |

同一状态打开面板后再切外观、缩放和快速返回。按 [M79](manual-acceptance/m79.md) 至 [M84](manual-acceptance/m84.md) 逐项复验。交互示例与历史回执均不能代替本轮签收。
