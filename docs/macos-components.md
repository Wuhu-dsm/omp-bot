# catboy 的 macOS 界面组件

[架构分工](architecture.md#macos-界面选型) · [原型与校对](ui-spec.md#macos-校对顺序) · [同版实拍](acceptance/m1.md#macos-界面校对)

[GlassKit.swift](../clients/swift/UI/shell/Appearance/GlassKit.swift) 是共享样式入口。所有颜色从当前风景或纯色主题的 `Palette` 取得。窗口内的动态风景继续由同一张 Metal 画布绘制。

## 视觉令牌

字体、边缘与动效先取 `GlassTextRole`、`GlassStroke` 和 `GlassMotion`，页面不得另起一套字号、字重或常态描边。Kami 排版在全窗使用同一套仓耳今楷02。AppKit 通过 `DesktopAppearance.font(_:)` 与 SwiftUI 的 `Font.glass(_:)` 共用文字角色。标题、选中和强调用 W05，常规文字用 W04。中英文和数字统一，正文保留 0.3 pt 字距。代码使用 Ioskeley Mono，中文回退今楷。系统菜单、SF Symbol 与数学符号沿用原生专用字形。TextKit 行内胶囊使用 12 pt 的 `captionStrong`，以原生基线和插入点为准。

| 文字角色 | 字族、字号与字重 | 用途 |
| --- | --- | --- |
| `panelTitle` | 仓耳今楷02 20 pt / W05 500 | 弹层与抽屉主标题，一个面板一个，与阅读标题同族 |
| `title` | 仓耳今楷02 17 pt / W05 500 | 窗口会话名、搜索标题和内容分区标题 |
| `emphasis` | 仓耳今楷02 20 pt / W05 500 | 局部需要编辑感的重点标题，不用于普通按钮 |
| `body`、`bodyStrong` | 仓耳今楷02 14 pt / W04、W05 | 侧栏会话与操作、用户正文与强调正文，固定 22 pt 行高 |
| `input` | 仓耳今楷02 15 pt / W04 | 风景输入框，固定 23 pt 行高；非风景输入仍用 `body` |
| `label`、`labelStrong` | 仓耳今楷02 13 pt / W04、W05 | 工作区路径、按钮、列表与选中态；选中态不得升到 Bold |
| `caption`、`captionStrong` | 仓耳今楷02 12 pt / W04、W05 | 辅助说明、状态、徽标与分组标题 |
| `micro` | 仓耳今楷02 11 pt / W04 | 仅限密集图表坐标和确无空间的读数，不用于普通说明或操作 |
| `readingBody`、`readingStrong` | 仓耳今楷02 16 pt / W04 400、W05 500 | 助手正文、列表、引用与阅读抽屉，固定 25 pt 行高 |
| `readingTitle1` 至 `readingTitle6` | 仓耳今楷02 28、24、21、19、17、16 pt / W05 500 | Markdown 六级标题，行高依次 34、30、27、25、22、25 pt，以书刻感与明确阶梯建立阅读节奏，不用合成粗体 |
| `readingMetric`、`readingCompactMetric` | 仓耳今楷02 27、23 pt / W05 500 | 用量关键读数，配合等宽数字特性，不用于普通按钮 |
| `code` | Ioskeley Mono 13 pt / Regular | 代码与等宽技术内容，固定 20 pt 行高；中文注释回退仓耳今楷02 |

- 助手阅读正文保持 16/25 pt，用户正文保持 14/22 pt，风景输入保持 15/23 pt。普通说明与操作不得低于 12 pt。仓耳今楷02 正文使用 Kami 今楷基线的 0.3 pt 字距，标题与操作文字不添加编辑排版字距。衬线只用 400/500，禁止 100、900 和合成 700；Markdown 普通强调与强强调均使用 W05，再按字身的 1% 与 2.6% 加厚笔画，不改变字宽和行距。
- 字体资源固定为仓耳官方 `TsangerJinKai02-W04.ttf` 与 `TsangerJinKai02-W05.ttf`，授权说明随正式包分发，文件摘要见 `assets/desktop/TsangerJinKai02.sha256`。官方允许个人非商业免费使用，本项目仅在该场景嵌入原始文件，不做子集或改名，商业使用另行取得授权，缺资源或静默回退均视为失败。
- 普通玻璃与实色面板不画深色实线外框。`GlassStroke.none` 为常态；旧系统材质和低透明度表面用 `GlassStroke.hairline` 的渐变亮边，选中用 `GlassStroke.selection`，焦点用 `GlassStroke.focus`，提高对比度用 `GlassStroke.contrast`。内嵌控件不重复描边。
- 分隔线只用于表达信息分组，采用 `GlassStroke.separator`，不能拿通栏实线代替面板层次。按下、悬停、选中和面板转场继续共用 `GlassMotion`，新组件不得另写时长或弹簧。
- 组件只显示当前决策所需的信息。重复运行与流转状态优先使用一致图形，不用文字占据常态空间；对象名称、必要错误、风险、权限与无障碍说明保留文字。图标已明确表达时，不在同一组件重复堆叠标题、副标题和快捷键，图形状态必须有悬停说明和 VoiceOver 名称。

### 浅色无背景

浅色纯色是独立的阅读主题，不是风景玻璃的降透明度版本。整体采用暖白瓷面、墨灰文字和青绿操作色，禁止再叠米黄、棕色或青绿洗涤层。

| 角色 | 色值 | 使用位置 |
| --- | --- | --- |
| `stock` | `#f4f3f0` | 主阅读画布 |
| `chrome` | `#faf9f7` | 左侧导航与右侧抽屉 |
| `popover` | `#fffefb` | 输入托盘、追问框、用户气泡与弹层 |
| `control` | `#e9e8e4` | 内嵌控件与低对比代码底 |
| `statusBar` | `#e9e7e2` | 全宽底栏，实色微渐变 |
| `ink`、`secondary` | `#292d32`、`#535b63` | 正文与次要信息 |
| `muted`、`faint` | `#686f76`、`#818890` | 辅助说明与非关键读数，在画布上的对比度分别不低于 4.5:1、3:1 |

- 导航、正文、编辑器和底栏的明度关系必须可辨。导航与底栏不铺整片白色或主题色渐变，编辑器、气泡和弹层使用实色，透明叠色只用于局部状态。
- 字体沿用统一角色，不为纯色主题另缩字号。主要按钮使用墨灰底和浅色文字，青绿只用于当前操作、焦点、选中与关键标识。
- 普通面板保持无深色外框，依靠画布明度差、顶部微光和轻影分层。浅色纯色阴影取中性墨灰，不能带棕色雾边。

## 组件索引

| 组件 | 适用位置 | 用法 |
| --- | --- | --- |
| `GlassSurface`、`GlassHost` | [标题按钮组](../clients/swift/UI/shell/WindowHeading.swift)、[窗口工具](../clients/swift/UI/shell/Workspace.swift) | SwiftUI 直接使用表面。AppKit 通过不拦截点击的宿主复用相同形状。顶栏左右各用一片清透玻璃，收展不改材质 |
| [NavigationGlass](../clients/swift/UI/shell/NavigationGlass.swift) | 字标、左侧会话、[底部状态栏](../clients/swift/UI/status_bar/StatusBar.swift) | 一块连续的清透异形玻璃。会话和设置选中态保留主题色，使用同款清透玻璃，普通会话行不采样。收起时整片平移。底部铺满窗口，用透明渐变、渐隐亮边和读数间的细分隔形成独立区域，不叠加第二层模糊 |
| [Panel](../clients/swift/UI/shell/Panel.swift) | `.right`、`.tray`、`.editor`、`.notice` | 首问和追问用清透玻璃与薄着色，常态不重复描边，键盘焦点保持柔光。右侧面板和通知保留常规材质。欢迎页托盘中的编辑器用 `embedded` 关闭第二次采样 |
| `GlassPress`、`GlassInset` | [会话栏](../clients/swift/UI/shell/Sidebar.swift)、[会话与服务](../clients/swift/UI/shell/Inspector.swift)、[外观设置](../clients/swift/UI/shell/AppearanceDrawer.swift) | 前者提供按下与悬停反馈，后者提供内层按钮底色。状态变化仍由使用方负责 |
| `GlassBadge`、[ComposerBar](../clients/swift/UI/composer/ComposerBar.swift) | 模型名、权限说明、示例菜单、发送与中断 | SwiftUI 负责标识和横向排版。沿用原生按钮、菜单和输入法响应链，完整的长模型名保留在悬停提示中 |
| `GlassMetrics`、`GlassMotion` | 两栏、编辑框、列表、标题与[原生按钮](../clients/swift/UI/shell/Appearance/MotionButton.swift) | 统一边距、弧度、回弹参数与动效时长。面板位置由[同一个窗口时钟](../clients/swift/UI/shell/WorkspaceMotion.swift)驱动 |
| `RunStatusMark` | [会话行](../clients/swift/UI/shell/Sidebar.swift) | 16 pt 固定状态槽。排队为时钟，准备为原生活动指示，生成中为三点节奏，待审批为举手，中断为停止，失败为感叹号，已中断为斜线圆，待核对为问号；完成与已处理留白。颜色只辅助形状，减动时保留静态图形 |

### 会话与输入

| 组件 | 复用方式 | 交互约束 |
| --- | --- | --- |
| [命令候选和引用](../clients/swift/UI/completion/Choices.swift)、[编辑历史](../clients/swift/UI/composer/Shortcuts.swift) | SwiftUI 绘制列表与选中态，由原生输入框处理选区和组合输入 | 鼠标与键盘指向同一候选。取消时还原草稿、选区和焦点，过期响应不得写到另一份草稿 |
| [附件条](../clients/swift/UI/composer/ComposerBar.swift)、[附件状态](../clients/swift/UI/composer/AttachmentShelf.swift)、[图片预览](../clients/swift/UI/composer/ImageGallery.swift) | 胶囊与原生预览共用本次选择的顺序和编号。文档预览只能引用同批显式选取的同目录文本。大图在所在屏幕铺满主题画布，浮动控件沿用 GlassSurface、GlassPress、主题字色和标准图标，避开屏幕安全区 | 失败项可移除。预览、切换、取消不上传。展开与发送只替换对应附件，保留正文里的同名示例 |
| [富文本](../clients/swift/UI/rich/ReadingMarkup.swift)、[阅读抽屉](../clients/swift/UI/reader/ReadingDrawer.swift) | TextKit 保持连续选区，图表和图片占独立行。抽屉复用右侧面板 | 流式更新保留阅读位置。正文保留可复制源码，网页仅在独立预览内加载 |
| [用量](../clients/swift/UI/status_bar/UsagePanel.swift)、[队列](../clients/swift/UI/queue/QueueCard.swift)、[侧问](../clients/swift/UI/aside/AsidePanel.swift) | 用量和队列卡片复用 SwiftUI 视图，侧问复用原生编辑器与右侧面板 | 按会话切换读数。队列按消息 ID 操作。侧问概览、详情互斥，便笺留在本机，转交主线前必须确认 |

### 对话里的表面与热区

- [编辑工具栏](../clients/swift/UI/composer/ComposerBar.swift)只为已连接的操作提供按钮、键盘入口与悬停反馈。只读的模型名称使用徽标，侧问不借用主会话的用量或队列操作。内嵌编辑器首次挂载和重新挂载后都须遵守空稿禁发、有效输入可发、生成可中断的约定。
- [候选层](../clients/swift/UI/completion/Choices.swift)与编辑器一起布局，借用输入托盘的实际宽度与上边缘。玻璃沿用外观快照，图标、悬停和选中行都从当前主题取色。引用面板用一列等高行，辅助说明区分同名目标。模型名和标识靠左，SDK 返回的上下文与价格分列靠右。列表下方同宽的分类区复用 GlassSurface 和 GlassPress，保留独立液态玻璃胶囊与圆钮，不进入 GlassEffectContainer。当前项用弱化强调色细边与柔和高光，其他项用发丝级墨色细边，图标直接以完整主题色绘制，避免玻璃容器淡化前景。局部强调色用于当前分类图标和价格，其余分类图标使用完整 `palette.ink` 单色前景，玻璃不得降低其不透明度；实际合成背景上的图标对比目标至少 3:1，文字至少 4.5:1，高对比度模式保留清晰描边。其他六类为独立圆形控件。分类区下边缘锚定在托盘上方，切换候选数量时只改变上方列表高度。短窗欢迎页在计算空稿位置时为分类区、至少一行候选和可辨认的猫咪字标预留空间。选中底色沿用 GlassMotion.selection，减少动态效果时不平移。输入 `/btw` 只筛选，选择后才成标签。仅用量有二级列表，预测直接切换。禁止拿草稿存导航状态。
- [行内标签](../clients/swift/UI/composer/PromptChips.swift)在输入区、待发列表、队列编辑和用户气泡复用 `GlassBadge`，占位标签、模型与附件胶囊共用清透玻璃，保留强调色图标和 12 pt 中等字重，按正文行高收紧内距。行内标签标题与同一行正文共用文字基线，图标在胶囊内居中。按实际排版逐行定位，换行、换肤、气泡入场中段和落定后均保持对齐。沿用有景、纯色和辅助功能的材质切换规则。附件显示类型和序号，侧问显示 `/btw`，引用显示可读名称或安全别名。点击气泡标签打开对应本地预览，保护标签仅展示别名。TextKit 保留原文与选区，整块换行和删除。标签排版后的原生插入点必须对齐可见胶囊边缘。正文示例不套样式。
- [内容抽屉](../clients/swift/UI/shell/ContentDrawer.swift)负责阅读和侧问的外框、缩放与关闭。窄窗与放大态保留窗口标题操作区。退场时正文与外框一起淡出，立即归还焦点并停止响应。切会话或撤销文件时立即清除旧内容。顶栏保留外观操作。
- [公式](../clients/swift/UI/rich/MathText.swift)在正文、列表、表格与块级表达式里共用原生排版。核对中文下标、分数、幂和复合分母的分组。无法解析的表达式保留原文。金额和反引号内的示例保留字面值。
- [代码与图形](../clients/swift/UI/rich/TranscriptMedia.swift)使用 TextKit 的实际文字范围绘制轻底；[表格](../clients/swift/UI/rich/TranscriptTable.swift)以留白为主、细分隔线为辅，只有表头保留极轻底色，行高与阅读正文一致。保持复制、搜索、选择和重排一致。图形预览和源码互切时保留原文，未经认可的主动内容只显示源码。
- [气泡操作](../clients/swift/UI/transcript/TranscriptActions.swift)在气泡下方常驻预留区，用透明度切换复制图标。移入、键盘焦点和辅助功能都能触发。不可见时不接收鼠标命中，代码和用户消息分别复制各自原文。阅读列右侧容不下回到底部按钮时，将它固定在复制热区左侧，与滚动条分开。悬停、聚焦和滚动不改变按钮横向位置。
- [会话正文](../clients/swift/UI/multi_window/Conversation.swift)与编辑框共用 `Workspace` 的列宽和中心线。风景下每个可见用户气泡用一片 21 pt 圆角的清透液态玻璃，边缘高光跟随系统材质。与正文同帧移动，不再绘制独立描边或叠加实底。旧系统用原生模糊材质，纯色、减少透明度与高对比度下回到实底。气泡内文字与标签按实际行高和字体升降部统一基线，排除段前距，单行、多行都垂直居中。助手正文保持通透，[行内代码](../clients/swift/UI/rich/InlineCode.swift)按 TextKit 换行拆成 6 pt 圆角底，复用气泡材质。纯色与降低透明度下使用主题实底，阅读抽屉沿用共享面板。主答已保存时，插话下方只显示插话的增量。核对同文消息、同轮连续追加、切回后补图和真正损坏的记录，见 [M67](manual-acceptance/m67.md)。

## 加一个面板内操作

在已有玻璃面板中复用内层填色。下例中的 `palette`、`motion` 和 `retry` 来自外观快照和上层命令。

```swift
Button(action: retry) {
    Label("重新连接", systemImage: "arrow.clockwise")
        .frame(maxWidth: .infinity, minHeight: 34)
        .background(GlassInset(palette: palette))
}
.buttonStyle(GlassPress(motion: motion))
```

## 布局与材质

- 左上角给交通灯、字标和开合按钮留出 40 pt 高的操作区。导航底面从顶端向下延伸，沿 20 pt 的内弧转入 30 pt 高的状态栏。内容区与拖动区独立命中。底栏切换背景后立即按新字体重新量宽。
- 右侧抽屉包含自己的标题，距上下边界与右侧各 10 pt，连续圆角 20 pt。内层操作常用 12 pt 圆角。
- 普通边缘依靠浅高光、填色与柔投影。浅色风景降低面板着色，纯色界面保留微弱的明暗过渡。高对比度与键盘焦点保留易辨认的边界。
- 编辑框圆角 23 pt，欢迎页托盘 26 pt。项目、草稿、工具行共用一个外轮廓和焦点柔光。内嵌编辑区只负责排版，关闭内部采样、描边和投影。欢迎页字标不绘制镜像。猫咪与托盘按空草稿确定起点，未发送不因输入或候选开合下移。首问和追问候选都在托盘上方，给候选预留完整行，避免遮住标志和标题。缩略图内不叠标题条，名称留在预览与辅助说明。气泡按可见内容布局。纯图也用同款标签，正文留空。正文、选择区和代码不铺整层玻璃。行内代码不改变原文索引、选择、搜索或复制。

## 交互细节

- [标题布局](../clients/swift/UI/shell/Workspace.swift)由左侧可用空间决定。左栏展开时标题距栏边 18 pt，收起时距展开按钮 16 pt，开合时跟随同一进度。宽度不足 840 pt 时放到第二行，左距 12 pt。欢迎页与会话共用起点。切换明暗或打开右栏只改变可用宽度。
- 控件使用共用的按压与悬停样式。悬停要在控件自身底色之上可见，指向相邻会话不移动选中底色。移出、失效和禁用时清除临时高亮。会话滚动条在用户滚动或拖动时显示，空闲淡出并退出鼠标命中，阅读锚点和可访问性操作保持原位。不可点击的模型名、项目说明和内存数字保留信息样式。
- 原生文本系统立即更新文本、组合区和选区。macOS 14 及以上仅在同一行单字键入、退格时让系统插入点沿水平方向缓出 80 ms。macOS 13 或系统插入点不可用时即时定位。再次输入从屏幕上的位置继续。切换草稿、选区、跨行、组合输入、失焦或停用动效时交还原生插入点。
- 控件按下缩至 96.5%，弹簧响应 0.22 s，阻尼比 0.76。列表共用同一个选中底色，在会话间以 0.32 s 响应、0.86 阻尼比移动。侧栏以 0.30 s 收敛，输入增高以 0.21 s 收敛。反向时从当前位置接续。工作区布局的显示回调晚到时，单次更新不能跳过展开中段。
- macOS 26 起用系统液态玻璃，旧系统回退到薄材质。纯色、减少透明度与提高对比度时改为实底。无版本旧偏好在本轮升级时默认开启动效一次，已升级版本中的手动关闭持续保留；系统减少动态效果始终优先，位置和按压状态立即就位，输入焦点与操作结果仍可见。

新增组件时复用所在区域的 `NSHostingView`。保持会话 ID 和焦点稳定，主题切换只更新外观快照。用[窗口规格](manual-acceptance/m57.md)检查 640 × 480、明暗风景、禁用状态和中途反向，再按[正式包复验](testing.md#macos-应用与真窗复验)更新同批截图。
