# 年糕 B · 输入与模型组件手册

[交互与签收范围](UI.md) · [基础组件](../../../docs/macos-components.md#基础组件) · [颜色与字体](../../../docs/macos-components.md#视觉令牌)

尺寸为窗口内容区的逻辑点。表中是合稿的常规尺寸。小窗优先保留输入、搜索、选中项和确认操作，正文或列表在各自区域滚动。以定稿的 1440 × 900 点核对几何，再连续缩放到 640 × 480 点。

## 标题与输入

| 原生组件 | 排列与尺寸 | 空间不足时 |
| --- | --- | --- |
| [ConversationHeading](../UI/shell/WindowHeading.swift) · [ComposerLocation](../UI/composer/ComposerLocation.swift) | 首问标题入口高 36，宽度上限取 440 与标题栏宽度 62% 的较小值。项目 14 中等字重，分支 13 常规。下拉箭头表示展开状态 | 标题栏宽不超过 590 时改为 13 与 12，小于 410 只留项目，小于 344 省去文件夹图标。避开窗口按钮和拖动区 |
| [LocationCard](../UI/shell/LocationCard.swift) | 在入口下方 7 点处左对齐。宽 298，圆角 22，行间距 11。图标和字段在左，完整值在右 | 卡片限于可见区，长名换行。标题截短不影响卡片和辅助名称 |
| [Composer](../UI/composer/Composer.swift) · [ComposerBar](../UI/composer/ComposerBar.swift) | 首问与追问的宽度上限分别为 720、768。默认高 112，圆角 26。上排输入 15/24，左右留 21。下排高 32，距边缘 13。首问快捷问题在框下，用轻量图文 | 保留原生光标和选区。长稿沿用视口 24% 与 192 的上限，空间紧张先收起装饰 |
| [ComposerTools](../UI/composer/ComposerTools.swift) | 「＋」右邻供应商标志、模型名、档位与箭头。右侧顺序为权限、16 点用量环与已用率、听写、发送或停止 | 先截短长模型名，再收为图标，最后缩减权限与用量的文字，保留完整辅助名称。无报告时保留未知状态 |
| [ComposerPopover](../UI/composer/ComposerPopover.swift) · [候选](../UI/completion/Completions.swift) | [「＋」](../UI/composer/Paste.swift)只打开文件选择器。权限、听写和指令候选距框 8，候选与输入框同宽 | 保证末项可达。面板与候选出现时工具行保留原位。关闭后隐藏项不接受点击 |

[启动骨架](../UI/multi_window/StartupSkeleton.swift)对齐双行托盘。工作位置只占标题区。无附件且正文一行时，合稿中欢迎标题、贴底末条内容、[审批卡](../UI/approval/DecisionCard.swift)距输入框分别约 24、25、12。末条内容仍须容纳原生复制热区。

## 顶部悬浮按钮

[会话标题栏](../UI/shell/WindowHeading.swift)保留 56 点圆形头像与 30 点高的名牌，上下重叠 4 点，审批时保留二行提示。名牌使用 profile，右侧操作使用 composer，图标和标题用 ink。头像剪裁与投影分层，浅色去掉暖色硬边。增强对比度时用边线替代投影。紧凑窗口保留横向布局。

## 常驻工具与反馈

- 编辑区最小高度 32。用户点击或悬停时保持原位，取消框外工具和相邻内容位移。附件在文字上方，长文在工具行上方滚动。
- 所有可用按钮使用手形指针，复用原生悬停、按下和焦点反馈。快选打开时箭头翻转，关闭恢复。发送按钮显隐时给听写和相邻操作让位，减动时直接到位。停止沿用本次请求标识。
- 未取得报告时保留未知状态。只读或被遮挡时沿用能力限制。状态由图形、文字与辅助说明共同表达。

[权限说明](../UI/composer/ComposerPermission.swift)与上下文在同一侧。常驻标签采用 12.5 点系统字和 16 点图形。免确认使用闪电、需确认使用盾牌。窄窗先保留权限文字。按下有原生轻反馈，弹层占用独立焦点，关闭恢复之前的输入位置。

## 面板

登录和模型设置居中显示。模型快选对齐输入框左侧，用量与听写卡片对齐右侧。与框留 8 点间距，紧凑窗口可改在下方或居中。

浅色和深色下，登录与模型设置的背景遮罩不透明度分别为 24% 和 43%。快选和上下文的菜单底色不透明度分别为 96% 和 97%，减少透明度时用实底。面板不遮挡可用的输入与工具区域。

| 组件 | 常规尺寸与内容 | 紧凑布局 |
| --- | --- | --- |
| 供应商登录 C · [ProviderLogin](../UI/onboarding/ProviderLogin.swift) · [授权步骤](../UI/onboarding/ProviderLoginSteps.swift) | 790 × 534，左栏宽 222。搜索高 34，供应商行高 40。右侧标志 48，主按钮高 41 | 宽度不足 590 时目录横向滚动。低窗标志缩至 39。等待、输入、重开授权页沿用 [ProviderFlow](../UI/onboarding/ProviderFlow.swift) |
| 切换模型 A · [QuickPicker](../UI/settings/picker/QuickPicker.swift) · [预览](../UI/settings/picker/QuickPreview.swift) | 610 × 425，圆角 25。上栏高 58，供应商栏宽 45，结果行高 38，预览宽 197，[思考档位](../UI/settings/picker/EffortRibbon.swift)区高 54。角色搜索 420 × 310，行高 51 | 不够宽时先省略预览。低窗上下栏各高 46，窗高不超过 500 时行高 34、圆角 20。档位不可调时明确锁定 |
| 模型设置 C · [ModelHubView](../UI/settings/models/ModelHubView.swift) · [角色分配](../UI/settings/models/HubAssignment.swift) | 1110 × 704，上栏高 60，底栏高 66。左栏宽 206，中栏放筛选和模型列表，右侧[详情](../UI/settings/models/HubDetails.swift)宽 310，分配时宽 345 | 缩减导航与次要指标，保留返回列表和取消路径。分配时只操作当前角色与档位 |
| 上下文 A · [UsageOverlay](../UI/status_bar/UsagePanel.swift) · [ContextChart](../UI/status_bar/ContextChart.swift) | 384 × 335，展开分布 466 × 628，展开本会话用量 384 × 463。16 × 16 方格与图例共用 `ContextMap` | 限高后内部滚动。小分类仍可从图例选取。保留精确值、金额缺报与统计说明 |

## 资源与辅助功能

- [色板](../../../assets/desktop/theme-colors.json)通过 [DesktopAppearance](../UI/shell/Appearance/DesktopAppearance.swift) 读取。[Panel](../UI/shell/Panel.swift) 与 [DesktopSurface](../UI/shell/Appearance/DesktopSurface.swift) 使用同一层底色。仅菜单可模糊。减少透明度或提高对比度时使用实底。正文、提示和选中分别取 `ink`、`secondary` 和 `picked`，错误和只读另有文字。
- [年糕资源](../../../assets/desktop/niangao/manifest.json)复用原头像与 [NianGaoIcon](../UI/shell/Appearance/NianGaoIcon.swift) 模板。[供应商资源](../../../assets/desktop/providers/manifest.json)交给 `ProviderMark`，缺图用已有缩写或系统占位。按标识取图，不按名称推断品牌。[模型图表](../UI/settings/picker/Frontier.swift)只用公开目录的点和路由定位候选。
- 图标按钮提供帮助和 VoiceOver 操作名。搜索光标跟随正文色。面板打开后切换明暗、减动和高对比，查询、焦点和草稿选区均保留。隐藏或被遮挡的操作从命中和辅助功能中移除。

## 会话状态与年糕资料

| 组件 | 定稿尺寸与动效 |
| --- | --- |
| 顶部年糕与进度 | 常规头像 56 点，名牌从头像底部向上叠 4 点。无状态时一行，有实际阶段时两行。状态字号约 12 点。标签切换在短距离内淡入，进度标记从执行到完成顺势收束。相同状态不重新开播 |
| 会话行 | 45 点选中面，前置 25 点小图。行末状态槽固定 16 点。运行中三条错峰摆动，完成用勾，禁用动画时可从形状读出 |
| 右侧资料 | 360 点宽，128 点圆形头像距顶 70 点，铅笔 32 点。四个 16 点图标放在 36 点分段轨内。常规分段轨距顶 302 点，内边距 16 点。列表项以 40 点图形和两段文字呈现 |
| 分屏资料卡 | 只在聊天列浮出，最多 444 点宽，上下留 16 点，圆角 17 点。128 点头像距窗口顶 44 点，分段轨距窗口顶 260 点。右侧空白、代码、来源、网页及作品各有自己的滚动。窄窗缩小圆头像，资料内容独立滚动 |
| 全宽阅读器 | 常规窗头像缩至 48 点放在左轨。无轨时安放在阅读器标题旁，关闭与恢复分屏仍可用 |
| 输入常驻控件 | 加号、供应商标志、模型名和箭头靠左。右侧权限、上下文、听写、发送和停止使用原生热区。窄窗先隐去模型文字及上下文数值，权限保留中文说明 |
| 正文与工具组 | 助手及用户气泡上限分别为 494 和 450 点。组标题约 30 点，单步约 34 点，沿正文左边缘按调用顺序排列。展开后保留阅读锚点和单行摘要，点按单步打开原生结果阅读区。新工具行短程淡入 |

资料标题、分段控件、各页正文与原生编辑/预览分别保留焦点。普通面层使用原有主题色，悬浮卡有细边和柔影。深色、高对比与减少透明度使用现有原生回退。屏幕变化复用 [WindowFrameClock](../UI/shell/Appearance/WindowFrameClock.swift)，同一头像在同一窗内移位和缩放。

[年糕动态 · 组件资产](Assets/NianGao.html)收录此次确认的浅深布局、播报关键状态与 32 个小像。其固定文字仅用于检查设计样式。应用只使用真实会话值。
