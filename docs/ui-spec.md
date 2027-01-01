# 年糕 B · macOS 界面规格

[打开 B 版工作区](ui-signed/niangao/index.html) · [试用组件](ui-signed/niangao/library.html) · [原生组件手册](macos-components.md) · [业务验收](manual-acceptance/README.md) · [当前决定](decisions.md#当前交付范围)

**本次确认的范围是 B 的设计语言和原有交互。** 用这套外观更新现有 macOS 功能。角色采用穿布偶猫睡衣的年糕。应用名仍为 `catboy`。样本中的通话、邀请、点子、反应、预置回复和模拟认证只用于观察组件。资料栏展示本项目已有的活动、审批、外观和会话。产品仅显示已接通的操作，既有命令与业务入口全部保留。

## 实施与验收优先级

1. 新 UI 需求先做可交互稿。沿用[组件库](ui-signed/niangao/library.html)的基础件和组合方式，展示真实动作路径、空态、失败、取消、明暗及窄窗。记录原需求编号、可直接打开的入口、这次改了什么、用户确认的范围和仍需决定的内容。
2. 用户确认后更新[矩阵](#原型状态矩阵prototype-gate)、对应组件和[可执行规格](manual-acceptance/README.md)，再写原生实现。改变行为须有能独立失败的反例。现有功能迁移外观时仍按原编号查业务回执。不得将复用公共外观登记为某项业务的单独签收。
3. 原型保存在 `docs/ui-signed/niangao/`，用本地浏览器打开交互页。产品只取 `assets/desktop/` 交付清单内的资源。禁用原型、评审开关、样例和模拟时钟驱动产品或进入安装包。SwiftUI 负责组件，AppKit 管理窗口、原生文本与事件。系统 WebView 仅用于[隔离预览](decisions.md#3-系统-webview-隔离)。
4. 核对[同候选真窗](testing.md#macos-应用与真窗复验)。每轮明确原型状态、实际执行、首错、修后结果及缺项。已确认的新反馈同步修订本页与反例。Windows 保留行为编号，延期到对应平台实测。

### 实现前职责核查

| 问题 | 核查结果 |
| --- | --- |
| 锁定 SDK 提供什么 | [上游台账](fork-ledger.md)的 19.8.14 在 `packages/coding-agent/src/index.ts` 导出 `ui/theme/service.ts`。`initTheme`、`setThemeSlot`、`followTerminal` 处理终端配色与能力。候选原文、引用、附件投影、消息和工具按[职责表](manual-acceptance/m3.0/ownership.md)复用，模型按[模型与运行配置](proposals/5.0/model-runtime.md)复用 |
| TUI 怎样调用 | `modes/startup-composer.ts` 初始化主题，`modes/settings.ts` 写入明暗槽，`modes/interactive-mode.ts` 跟随终端。`modes/controllers/input-controller.ts` 管理终端输入、粘贴和提交。以上接口不提供 AppKit 窗口、头像或审批可见时间 |
| 产品还负责什么 | Swift 负责原生颜色、排版、动画、窗口几何、焦点、中文组合输入和可见性。保留原 IPC、会话标识、关联调用与各层授权边界。Server 独占业务写，Runner 通过适配包使用 SDK。禁止在界面复制协议映射、模型字典或转换规则 |
| 只删除旧逻辑够吗 | 移除旧字体、字标、材质和角色绘制只能消除冲突。还需复用原编辑器、列表、回调和阅读锚点，接入 B 的语义色、状态、帧播放、侧栏几何与控件反馈。保留有效外观偏好、取消路径和可访问性 |

### 分区复用核对

路径相对锁定上游 `packages/coding-agent/src/`。下表把四项核查落实到具体消费者。已有业务沿用[职责与反例](manual-acceptance/m3.0/ownership.md)。

| 原号 | SDK 提供 | TUI 调用点 | 产品职责 | 只删除仍缺什么 |
| --- | --- | --- | --- | --- |
| M1.1、M56–57 | `sdk.ts` 创建会话，`ui/theme/service.ts` 管理终端主题 | `interactive-mode.ts` 设置欢迎内容和工作信息 | 用真实状态驱动头像与导航，系统偏好保存在本机 | 圆形裁切、帧暂停、分隔条命中和键盘 |
| M2.1–M2.3 | `ModelRegistry`、`applyCompletion`、`BUILTIN_SLASH_COMMAND_DEFS` 和富文本投影 | `input-controller.ts` 输入、候选和提交 | 使用既有原文、范围、图序和模型能力，编辑器保护组合与选区 | 发送和锁定切换、失败附件、紧凑候选 |
| M2.4–M2.5 | `AgentSession` 事件、`SessionManager.getBranch/getEntries`、`session/search-query.ts` | `event-controller.ts` 消息更新，`selector-controller.ts` 历史检索 | 公开 IPC 和适配器历史投影，TextKit 排版、复制与滚动 | 助手气泡、流式选区、摘要和焦点归还 |
| M2.6–M2.7 | `steer`、`followUp`、`runBtwTurn`、`splitBtwInject` | `input-controller.ts` 分流，`btw-controller.ts` 侧问历史和执行 | 原稳定队列 ID、侧问草稿和确认路径 | 区分保存、插话、中断与侧问取消 |
| M3.3、M4.4 | `ExtensionUIContext`、`toolCallId` 和原答复回调 | `extension-ui-controller.ts` 设置 `approvalOwnsComposer`，输入控制器检查占用 | 继续由 Server 和 Runner 校验执行与权限，Swift 只处理可见性、应答与交接提示 | 请求原文、范围、阻断反馈和 500 ms 重计 |
| M5.1–M5.2 | `AuthStorage`、`ModelRegistry`、`model-presets.ts` 和 `AgentSession.setModel` | `modes/setup.ts` 与 `selector-controller.ts` 登录和选择 | 展示既有身份、可用模型、档位和作用域 | 已选与候选的区分、紧凑布局和取消 |
| M5.3–M5.5 | `config/settings.ts`、`computeSessionContextBreakdown`、`authStorage.usage.reports` | `modes/settings.ts`、`selector-controller.ts` 与 `command-controller.ts` | 设备偏好、权限来源与真实报告分开呈现 | 预览回滚、分段、缺报和分域读数 |

### 纯色外观治理

浅色雾白、深色近墨。系统字用于导航、正文与编辑，代码用系统等宽。主画布、侧栏、助手气泡、输入托盘和弹窗靠明度与分隔分层。用户气泡和发送键共用烟粉，审批及确认用蓝底白字。焦点、链接、警告与错误各有角色。仅菜单可模糊，减少透明度或提高对比度时用实底。详见[令牌与用法](macos-components.md#视觉令牌)。

| 动作 | 分开判定的结果 | 规格或层级 |
| --- | --- | --- |
| 读取旧的跟随系统、显式明暗、动效和透明度选项，再保存 | 保留有效偏好，写回无旧背景键。默认字体和中文字形正确，代码等宽。无风景入口，手选字号保留 | M1.1-05、M1.1-06、M1.1-06a，[M56](manual-acceptance/m56.md)，L2 |
| 对照源清单与正式包 | 两套色板、年糕动作、菜单栏和应用图标、供应商资源可解码。缺件、替换、额外原型、旧字体或着色器应失败 | 静态、L2、L3.5b |
| 打开控件后换肤、提高对比度、减少透明度、切换减动 | 当前视图即时更新，焦点、选区和滚动锚点不丢。主文字与主面至少 7∶1，辅助正文至少 4.5∶1，图标与弱提示至少 3∶1。无动画仍能读懂状态 | M1.1-06b、M1.1-08，[M57](manual-acceptance/m57.md)，L2、L3.5a |

### macOS 校对顺序

以原型 CSS 像素对应窗口内容区的逻辑点。先用相同数据在 1280 × 820 和 640 × 480 对照，再试连续拖宽、全屏和快速反向。锁定范围以[组件手册](macos-components.md)和下表为准。

| 操作 | 独立核对 |
| --- | --- |
| 打开[欢迎页](ui-signed/niangao/index.html?scene=home)，输入、清空、插图，再打开候选 | 年糕在圆框内活动。左轨 48、会话头像 56、欢迎页 128。可用高度不足时先保留有效输入和完整候选行。输入前后项目行与工具行不跳位。项目和分支只在首问发送前选择。无字标和倒影 |
| 反复点[对话](ui-signed/niangao/library.html#sidebar)，拖动列表边界，试键盘与取消 | 常规窗左轨固定 78，列表默认 240，最多 420。合起只留左轨，恢复上次用户宽度。快速反向不闪回，取消拖动不写入宽度。常规窗无重复折叠键。核对 839 与 840 两侧，紧凑窗从顶栏可开，遮罩只拦截背后内容 |
| 切换同名会话、跨窗与进入全屏 | 原生交通灯、标题、按钮和窗口拖动区独立命中。项目与会话长名称可辨。状态槽稳定，待审批、生成和异常均有文字辅助说明。底栏保留用量和内存，正常模型名见编辑器、悬停和辅助说明。区分客户端、服务与执行进程，宿主待机不误报为停服 |
| 聚焦[输入](ui-signed/niangao/library.html#composer)，发送、停止、续发、切会话 | 占位在首字或组合开始时消失，空白时恢复。发送后立即有反馈，首批有效回复替换等待。键盘、中途取消及重挂时无重复投递、焦点丢失或按钮重叠 |
| 打开[审批](ui-signed/niangao/index.html?scene=approval)，折展详情并切换窗口 | 位于输入上方，操作常驻，长描述可滚动。独立验证 499 ms、500 ms、失焦、遮挡、切回、过期与拒绝。动效设置不改变允许时点 |
| 打开[搜索](ui-signed/niangao/library.html#search)、[设置](ui-signed/niangao/library.html#settings)、侧抽屉及二级确认 | 默认焦点可见，滚动结果不挤掉标题或提交行。空结果、错误、只读、加载和取消可达。Esc 从最上层退出，底层点击与辅助功能隔离，恢复原输入焦点、光标和阅读位置 |
| 悬停左轨、会话行、消息工具、附件组，切换辅助功能 | 图标有局部反馈，目标外项目不动。选中与悬停分离，移出和禁用后恢复。图标按钮有帮助与 VoiceOver 名称。暂停装饰动画后操作含义依旧可辨 |

### 对话组件校对

| 检查对象 | 现行要求 | 必验场景 |
| --- | --- | --- |
| 命令与引用 | `/`、`@` 候选跟随首问托盘或追问输入框的外沿，两端对齐。两种布局都在输入上方，留 8 pt 间距。空间不足时减少可见行并滚动，保留当前选中项 | 欢迎页带项目行、追问、多行、窄窗。面板开着切换明暗，核对两套纯色与当前选中行。项目、正文输入和工具栏始终可操作。按[扩展边界](manual-acceptance/m77.md)复验未开放命令。收起候选再回车仍保留草稿与焦点，模型异步刷新不关闭刚打开的命令候选 |
| 富文本 | 列表续行对齐，公式与引导语紧邻。强调跨行并紧邻中文标点仍可辨。行内代码等宽、按行折分，复制不增加空格。代码块与表格用中性底，表头和列距分明。开围栏即显代码卡，保持语法颜色，图形收齐后重排 | 用含中文注释、路径、渐变和本地静态投影的 SVG 往返源码，核对主体、透明区和原文。投影合成按系统能力单独检查。动能定理整块及列表内均能区分分数、上下标、希腊字母和中文。窄窗不吞列。确认货币、行内代码、安全限制与不支持语法的原文 |
| 消息与复制 | 正文和输入同轴。烟粉用户气泡靠右，中性助手气泡靠左。连续气泡减小相邻角与间隔。图在用户正文上方靠右排布，正文保留原位标签。悬停或聚焦显示复制入口，工具预留区不挤正文 | 指针从气泡移至图标不消失，移出后隐藏、不截获点击。复制不挪动相邻消息，切会话不复制旧内容。非末屏滚至复制与回到底部同高，窄窗和并排窄列也要能分别点击，滚动条只在滚动或拖动时可见，停下淡出，隐藏时让出热区 |
| 阅读与侧问 | 右上角不再放侧问或侧栏开关。输入 `/` 可发现 `/btw`。点击链接与唤起侧问复用同一侧抽屉的底色、边距、缩放、关闭与转场 | 宽窗并排、窄窗覆盖，切换和反向时检查标题、边缘、正文和焦点。关闭返回原稿与选区，再打开不串话题 |
| 输入工具 | 主会话、侧问与队列编辑共用输入组件。图片、文档、折叠文本在编辑框、待发队列和用户气泡内复用同一行内 `DesktopBadge`。主框的 `/btw` 也用该组件。每枚标签由中性胶囊包裹，图标、短标题和序号整体排版，正文不露内部括号或井号。保留原插入位置，编辑可整块退格，重新编辑待发项保留原图文关系。加号的悬停提示和辅助功能名称同时说明附件和示例。仅展示当前区域可执行的操作，模型只读时显示为信息 | 从空侧问开始，依次测试空格、回车、键入、清空、有效图片、失败附件、生成中断与重试。空稿禁发且无错误提示。主会话仍可续发和插话 |
| 工具与审批 | M3.0 按[工具与审批规格](manual-acceptance/m75.md)核对基础交互。随文工具行保持 34 pt 行高、15 pt 语义图标、状态和独立展开。审批复用编辑框上方的原生卡片，拒绝与允许一次常驻，仅在 SDK 给出会话批准选项时展开范围。切换窗口或收紧资源许可后按新卡重新计时。适用模式与来源取设置中的 SDK 有效值 | 499 ms 内不批准，重新可见满 500 ms 方可通过。普通回车保留草稿，Ctrl+Enter 允许一次，Esc 拒绝当前请求，Ctrl+O 仅切换当前可用范围。核对窄窗不遮挡按钮、交接不复用应答、进度更新无重复行，失败与服务不可用不能显示为成功 |
| 流式回复 | 首字随首批正文出现。同一条回答的新增文字按阅读顺序连续渐显，后到的字不能抢先变亮，已显示的字不回暗。动效只改显示，关闭动效或结束生成时立即显示已收到的全文 | 让长段和单字在前一段尚未显完时连续到达，检查两段交界、中途选区与末字。再核对停顿后继续、代码高亮、取消和减动 |
| 生成中切换 | 同一连接、同一轮且增量连续时，切回会话应保留已显示的文字并继续追加。切到别处不能显示原会话的回复。真实缺段、重试或断线时按快照恢复 | 等正文出现后切走，仍在生成时切回。核对原前缀、后续新文字和图片，不能退回只有“工作中”的状态。单独核对中断与落定后的历史。只检查最后一屏无法证明中途连续 |
| 插话与补图 | 同一轮的主答与插话回复各显示一次。旧图加载期间连续写入消息，图文仍应归属各自的气泡 | 主答已保存、插话仍在生成时检查每条内容。再等下一次写入，核对原图、续发图片和整窗提示。保留同文回答，禁止按文本相同合并不同消息 |
| 完成反馈 | 正文、会话行、待发区、发送按钮和错误提示须对应同一轮实际状态。完成后残留排队标记、短暂误报历史不可读均视为失败 | 先插话后续发，以及带大图历史下先续发后插话。取证后再切走、重开、加载更早消息。全程记录提示和附件，区分停服、并发追加与文件损坏 |

### 交互细节与取证

- 进入工作区后记录整组按钮和缩略图的初始状态。依次核查指针进入、停留、离开、切换键盘焦点、禁用及恢复。悬停不改选择。只读信息没有按压暗示，禁用控件不响应操作。比较相邻项的大小、位置、墨迹和命中区。
- [动效](macos-components.md#交互细节)跟随窗口刷新。年糕保留素材原速，根据所在屏幕的刷新时刻预取和合成相邻帧。换屏时重新跟随新屏幕，不以原片帧率限制显示。沿用同一块选中底色，折展和快速反向从当前帧接续。手动关动效与系统减动均立即落位，仍保留静态反馈。失焦、遮挡和隐藏暂停装饰播放，恢复不补赶。文本、选区和回执即时生效。
- 界面用简体中文，技术标识照原文。检查图标名称、悬停帮助、禁用原因、键盘顺序和焦点环。选中、错误、只读与审批状态要有颜色之外的标记。
- [L2](testing.md#功能验证与界面校对)以真实组件测几何、像素和命中。L2.5 走隔离业务回环。L3.5a 真窗核对过渡前、中、后及反向，L3.5b 核对同候选签名包。按[复验流程](testing.md#macos-应用与真窗复验)记录明暗、尺寸、缩放、动作、焦点和 WebP。动画留连续采样或录屏。中文 IME 候选、跨屏 DPI、高刷手感和托盘物理手感单列 L4。

### 模型与运行配置

F15、M5.1–M5.5 沿用已接通的功能。用[引导](ui-signed/niangao/library.html#setup)、[快选](ui-signed/niangao/library.html#model)、[设置](ui-signed/niangao/library.html#settings)、[权限](ui-signed/niangao/library.html#permission)和[用量](ui-signed/niangao/library.html#usage)观察组件。原型不授予登录、外发或使用凭据的权限。

- 聚焦后点击输入框右侧的模型按钮展开快选。首问在下方，追问优先在上方，窄窗优先保住列表、搜索与底部思考条。当前模型用勾表示，候选行单独选中。指针经过候选行时只反馈明度，不改变选择或档位。图表与思考条保持原样。点非焦点行先定位，再点焦点行或回车确认。上下键移焦，左右键逐档，Tab 切供应商，`@` 查已指派的轮换角色。
- 思考条持续跟踪一次按压，拖到边缘或快速反向不会换行、丢焦或提交。SDK 决定可选档位与跨模型映射。退出保留当前模型明确调过的档位，放弃其他候选与未确认的仅本轮选择。Esc 先清空搜索，仍存在的候选保持焦点。再按 Esc 时不把其他候选的档位写回当前模型。无可用档位明确锁定。高档窄光带、档位标签和减少动态效果时的静态区分按[组件约定](macos-components.md)核对。
- 预设名或 `/modelpreset` 展开分组差异。可整组切换、保存、退出与删除。确认前不生效，工作区预设只读。保留独立的轮换顺序、账号、额度和备用链。`/model`、`/models` 进中心，`/switch` 进快选，设置模型的菜单与当前会话选择分开。
- `/usage` 与 `/usage show` 和底栏用量按钮打开同一会话用量面板，`/usage context` 打开上下文。主线、侧问和队列都不消费这些指令。设置与“用量与额度”快捷键打开账号和供应商明细，查看不重置额度。
- 未配置且没有会话时，首次连接到支持供应商管理的服务后显示首次设置。选择「稍后设置」回到原草稿，从「连接供应商」可重新打开。浏览既有会话和断线重连不打断输入。
- 登录先检索供应商，再选择连接方式和账号，明确未配置、过期、只读、撤销与退出。设置搜索、来源、取消与重置必须与真正的消费者一致。图表缺报留空，账号、额度与用量按授权域和单位分开。
- 个人域的「供应商与账号」单列自定义供应商。通过「新增供应商」或行内「编辑」打开同一原生表单，填写地址、协议、认证与模型。已保存的密钥仅显示状态。保存后原窗口刷新模型目录，可直接打开模型选择。删除只在确认后生效，取消返回列表。复用同页的分组底色、表单焦点与按钮样式。
- 登录列表点未选中的行时先选中，再点该行或按回车激活。确认个人域中可用的 SDK 浏览器方式后立即请求授权。收到 SDK 授权链接后自动打开默认浏览器一次，页面保留重新打开入口，并提示系统打开失败。关闭向导取消当前授权，完成后显示已连接账号。首次设置已有唯一可用默认模型时，点击「完成」即可进入对话。有多项可用模型时沿用原生选模步骤。账号页的退出确认说明本地作用域。模型实收由功能层取证。

### 启动、输入与浮层

| 过程 | 进入条件 | 稳定结果与退出 |
| --- | --- | --- |
| [首次打开](ui-signed/niangao/index.html?scene=launch&accent=rose) | 服务尚未握手，窗口只有与当前主题同色的画布和居中蓝色弧环 | 握手后若仍需恢复，在原位置接入欢迎骨架。已就绪时直接显示可用界面，不人为等待 |
| [恢复上次会话](ui-signed/niangao/index.html?scene=restore&accent=rose) | 恢复列表、会话、快捷键、待受理意图和模型时，显示导航、末段文字和输入框占位 | 真实状态就绪后揭开会话。未配置、不可用和失败各自通向已有的引导、错误或重试。普通重连不遮掉现有工作 |
| 欢迎页 | 年糕、问候、工作位置和输入框共享中心线 | 本机、工作区和分支在一个胶囊里顺序排列，长名称中间截短，能查看全名。无分支沿用实际文案，不能伪造分支 |
| [编辑与失焦](ui-signed/niangao/index.html?scene=send&accent=rose) | 在输入区点击或用键盘进入，向上展开工具行。欢迎页固定顶部，向下留出编辑空间 | 左侧加号，右侧依次上下文、模型、听写、发送或停止。运行中才提供队列操作。失焦收起附加工具，保留加号、草稿和实际可用的发送或停止。空稿不显示发送。长稿仅露出第一行，重新聚焦定位原选区 |
| 工具菜单 | 在同一输入区上打开附件、模型、上下文或听写说明 | 保留工具行和选区，关闭后返回原编辑器。已移除的待发消息不留孤立的菜单。弹层遮住审批时清空可见计时，同一请求的状态刷新保持菜单，关闭后重新计满 500 ms。取消、切会话或权限变化不得误发、误停或确认旧请求。附图、长稿、中文组字和插话仍遵守原规则 |
| 弱化动态效果 | 关闭动效或启用系统减弱动态效果 | 立即切到正确终态。无循环闪烁、半透明残留或不可点击的透明层 |

初次显示工作区以前，后台不接收输入、快捷键或审批。进入后审批按实际可见和聚焦状态重新计时。输入框在浅深主题及全键盘控制下都不加蓝色焦框。键盘焦点由光标、各个控件的焦点状态和展开行为表达，增强对比度仅保留中性轮廓。

系统听写是原生编辑命令。用户点按麦克风才向当前可编辑的文本框派发，应用不采集音频、不向模型发送听写结果、不自动提交、不自动开启系统设置。只读、遮挡、组合输入时禁止派发。系统未受理时保留草稿并提供「编辑」菜单指引。M8.3 的独立录音与转写仍按原范围执行。

### 年糕 B 会话工作区

用户确认将第二稿接入 B，移除已废弃的整套原型与重复的附件示例。本次范围是浏览器交互稿，原生签收范围不变。工作区和组件库复用[会话视图](ui-signed/niangao/conversation.html)。按下文的 SDK 和 TUI 核查，切换演示会话、外观与回放由本地预览负责，无需调用 SDK 或改动原生事件。仅删除旧入口无法让用户在 B 的会话列表中切换、编辑及回放。

从侧栏进入两条示例，切换明暗和窗口宽度应保留草稿与当前步骤。切回普通会话，原有发送、停止与审批仍可用。切换会话暂停回放，切回可继续。缩窄窗口时，原先靠底的消息仍能看到当前工具动作，已向上滚动的用户保留阅读位置。按 [M51.1-05](manual-acceptance/m51.md) 检查入口依赖及旧稿回流。

### 输入与气泡标签

[在 B 里试用标签](ui-signed/niangao/index.html?scene=tags) · [组件库](ui-signed/niangao/library.html#tags) · [Muse 附件参考](niangao-reference.md#输入选择与搜索)

M2.1–M2.4、M2.6、M2.7 本次只调整演示外观。保留年糕 B 的托盘、正文、气泡和工具位置。编辑时用缩略图与两行附件摘要留出独立的移除位置。行内改用高 20、圆角 6 的小标签，保留图标、安全短标题和原序号。已发图靠右，标签留在句中。预览只用本地示例。

第二稿沿用标签外形，按相邻文字的字框中心校对图、文与底。对比 936 像素宽的首稿，输入框和已发气泡的标签低 2 像素，待发区低 1.5 像素。复测混排、窄窗换行、长文件名、侧问和待发区，中心偏差不超过半像素。原生端按排版度量核对，不照搬浏览器偏移量。

- **SDK 和 TUI**　沿用上文分区核查及[职责表 B18、B19](manual-acceptance/m3.0/ownership.md)。19.8.14 的 `SessionAtomRefs`、`richTextToPlainCopy`、`applyCompletion` 与 `SessionSecrets` 负责绑定、原文、候选与密钥。TUI 的 `modes/controllers/input-controller.ts` 通过 `insertRichText`、`registerNamedSecret` 和 `submit` 处理富输入。外观稿不执行这些操作。
- **产品边界**　[原位标签](../clients/swift/UI/composer/PromptChips.swift)保留位置、基线、选择与整块删除。[附件行](../clients/swift/UI/composer/ComposerBar.swift)保留预览、移除和错误。仅删胶囊底仍不能区分这些操作。密钥只示意锁和别名，当前工作区的敏感粘贴只提供取消或明确粘贴原文。文档有安全展示名时才显示文件名，只有行数时沿用文档编号及行数。稿中展示名不要求增加数据字段。
- **反例**　按 [M64.1-03、09](manual-acceptance/m64.md)、[M67.1-01](manual-acceptance/m67.md) 与 [M68.1-04](manual-acceptance/m68.md) 校对。换肤和窄窗不拆开图标与标题。删除中间项不改邻项编号。失败项保留原因，不能出现在已发气泡。普通同文不变标签，引用不增加附件行，侧问指令不进入已发正文。别名无原值、展开或复制密钥操作。

### 回复排版与进度

[在 B 里回放雨巷与鹈鹕示例](ui-signed/niangao/index.html?scene=activity) · [组件库](ui-signed/niangao/library.html#activity)。M1.2、M2.4、M3.0.5 的展示共用此稿。参照本机 Muse 20.1 的正文与工具展示，沿用 22 pt 气泡、18 pt 角色状态圆角与一级投影。恢复正常段落和圆点列表。行内代码用 15 pt 等宽字、每侧 2 pt 留白与浅底色，保留换行与复制原文，不按语言或文字内容套样式。

| 核查 | 本轮界限 |
| --- | --- |
| SDK 与 TUI | 锁定版 `packages/ai/src/types.ts` 的 `ThinkingContent.summary` 标明摘要来源，未标记不能认作公开内容。`modes/controllers/event-controller.ts` 消费最近的思考标题、工具意图及工具开始、更新、结束事件。Markdown 和工具展示沿用 [B14、B15](manual-acceptance/m3.0/ownership.md) 与 [M75](manual-acceptance/m75.md)。 |
| 桌面 | [公开投影](../runtime/omp-adapter/src/entry.ts)与[流式投影](../runtime/omp-adapter/src/replies.ts)仅放行明确公开的摘要。草稿中“思考全文”只演示已有可公开正文时的折展，当前桌面没有这类输入。禁用私有增量、签名、加密块、原始参数和本地拼写的摘要。 |
| 工具 | 锁定 TUI 的 `workingIntentLabel` 使用 SDK 的 `toolIntentLabel`，结束时由 `#forgetToolIntent` 撤销。[工具事件](../runtime/omp-adapter/src/tool-events.ts)与[桌面模型](../clients/swift/Sources/OmpClient/Tools.swift)只提供公开名称、状态与有限摘要，没有这些意图和目标文件。示例使用独立创作的动作、对象与结果。禁止按工具名手写转换表、推测路径或拿参数补齐。 |
| 为何不能只删 | 去掉[行内代码](../clients/swift/UI/rich/InlineCode.swift)的白底仍需保留原文间距与层次。只去掉“正在回复”不能表明工具在运行。顶部与当前回答末尾应共用同一轮的最新公开进展，已有正文不能遮住新状态。需要批准、停止、失败或结束时立即撤掉活跃提示。 |
| 实时思考 | 按 [M57.2-02、M57.3-02](manual-acceptance/m57.md) 校对。公开摘要优先，长文只在展开区出现。离开思考阶段即从角色胶囊、回答、折叠内容与辅助功能树撤下思考文字，重新展开工具也不能出现。无公开内容和调用时不提供空展开。仅改变可见呈现。 |
| 动作与反例 | 按 [M75.2-03](manual-acceptance/m75.md) 校对。回放中依次读规范、定位元素、写动画、保存页面、检查效果。进行中显示动作和对象，点开看详情。当前动作有运动提示，暂停、减动与结束时停止。切换步骤保留已展开的工具和阅读位置，工具失败显示原因。所有示例只在本地回放。 |

## 原型状态矩阵（Prototype Gate）

`scripts/gate.py --fast` 读取下表。`Signed` 仅指本轮 B 原稿中已确认的外观与交互，以参考资产列的入口限定范围。`Inherited` 标注现有模块复用 B 组件的迁移，交互示例供比对，未单独签收。M5 正式准出仍需独立确认。`Draft` 是待确认的新稿，`Unprototyped` 表示尚无当前稿。新模块及新交互须先补交互稿并获得用户确认。状态、链接、覆盖范围和源码路径须同步更新。新增业务目录须在表中明确登记。每条已签收切片至少有一个已确认的组件库入口，目录中的 `approvedFor` 对应切片原名。封存稿、共用按钮或独立迁移示例不能代替业务确认。

| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |
| --- | --- | --- | --- |
| 00 Brand Shell | Signed | `clients/swift/UI/shell` | `docs/ui-signed/niangao/index.html?scene=send&accent=rose`、`docs/ui-signed/niangao/library.html#overview`、`docs/ui-signed/niangao/library.html#sidebar`、`docs/ui-signed/niangao/library.html#avatar`、`docs/ui-signed/niangao/library.html#type`、`docs/ui-signed/niangao/library.html#motion`、`docs/ui-signed/niangao/library.html#button` |
| M2.1 | Signed | `clients/swift/UI/composer` | `docs/ui-signed/niangao/library.html#composer`、`docs/ui-signed/niangao/library.html#tags` |
| M2.2 | Inherited | `clients/swift/UI/completion` | `docs/ui-signed/niangao/library.html#completion` |
| M2.3 | Inherited | `clients/swift/UI/composer/AttachmentShelf`、`clients/swift/UI/composer/Paste`、`clients/swift/UI/composer/ImageGallery` | `docs/ui-signed/niangao/library.html#tags`、`docs/ui-signed/niangao/index.html?scene=tags` |
| M2.4 | Signed | `clients/swift/UI/transcript`、`clients/swift/UI/rich`、`clients/swift/UI/status_bar` | `docs/ui-signed/niangao/library.html#chat`、`docs/ui-signed/niangao/library.html#activity`、`docs/ui-signed/niangao/index.html?scene=activity`、`docs/ui-signed/niangao/conversation.html` |
| M2.5 | Inherited | `clients/swift/UI/reader`、`clients/swift/UI/webview` | `docs/ui-signed/niangao/library.html#search`、`docs/ui-signed/niangao/library.html#preview` |
| M2.6 | Inherited | `clients/swift/UI/queue` | `docs/ui-signed/niangao/library.html#queue` |
| M2.7 | Inherited | `clients/swift/UI/aside` | `docs/ui-signed/niangao/library.html#aside` |
| M3.1 | Unprototyped | `clients/swift/UI/tools` | — |
| M3.2 | Unprototyped | `clients/swift/UI/resource_review` | — |
| M3.3 | Signed | `clients/swift/UI/approval` | `docs/ui-signed/niangao/library.html#approval` |
| M3.4 | Unprototyped | `clients/swift/UI/ask_form` | — |
| M3.5 | Unprototyped | `clients/swift/UI/plan_review` | — |
| M4.1 | Unprototyped | `clients/swift/UI/workspace` | — |
| M4.2 | Unprototyped | `clients/swift/UI/session_picker` | — |
| M4.3 | Unprototyped | `clients/swift/UI/session_tree` | — |
| M4.4 | Inherited | `clients/swift/UI/multi_window` | `docs/ui-signed/niangao/library.html#readonly` |
| M4.5 | Unprototyped | `clients/swift/UI/context_panel` | — |
| M4.6 | Unprototyped | `clients/swift/UI/memory_export` | — |
| M5.1 | Inherited | `clients/swift/UI/onboarding` | `docs/ui-signed/niangao/library.html#setup` |
| M5.2 | Inherited | `clients/swift/UI/settings/models`、`clients/swift/UI/settings/picker` | `docs/ui-signed/niangao/library.html#model` |
| M5.3–M5.5 | Inherited | `clients/swift/UI/settings` | `docs/ui-signed/niangao/library.html#settings`、`docs/ui-signed/niangao/library.html#usage`、`docs/ui-signed/niangao/library.html#permission` |
| M6.1–M6.5 | Unprototyped | `clients/swift/UI/agents` | — |
| M7.1–M7.5 | Unprototyped | `clients/swift/UI/extensions` | — |
| M8.1–M8.6 | Unprototyped | `clients/swift/UI/integrations` | — |
| 多仓/Worktree/冷热面板 | Unprototyped | `clients/swift/UI/worktree_board` | — |

## 业务行为与边界

### M2.1–M2.2 输入、补全与预测

- 主线、侧问和批注沿用平台文本系统。输入 15/24 pt，按内容、可用空间、视口 24% 和 192 pt 上限增长，超限内部滚动。首次输入、附件变化和短窗保持候选可达。组合期间不抢按键，普通输入和快捷键沿用实际命令路由。
- `/` 与 `@` 在编辑器上方同宽展开。会话按当前 SDK 命令目录展示可用动作。模型与预设入口沿用[模型与运行配置](#模型与运行配置)。回车打开用量概览，单击或 → 展开 show、context，← 返回。预测每次切换一次，无子项。两者均不回填或发送。选中侧问才插入 `/btw` 标签，再回车进入。
- `@` 空查询用 Tab 或 Shift+Tab 切换七类，按 SDK 顺序排列。检索时同宽搜索区显示放大镜、查询、当前候选名及可用价格，切分类保留查询与焦点。未锁定分类时可用 `@kimi` 等供应商前缀检索已授权模型，无匹配时不误报为限定文件。
- 点击候选或当前胶囊、Tab、回车、行尾方向键 → 确认后才插入。名称与安全别名供阅读，插入和投递沿用 SDK 原文。退格或向前删除整枚标签。`^` 仅本轮。词建议与整句建议采纳不跳行、不发送。禁用行不执行。
- 连接状态正常时不重复铺开模型和地址。连续 60 秒无进展才显示连接阶段和等待图形。状态栏保留用量入口，点击打开会话用量。上下文从圆环进入，优先贴托盘右上，空间不足居中，内容独立滚动。

### M2.3 粘贴、拖放与附件

- 少于 100 行且不超过 1000 字符直插。100 至 999 行或超 1000 字符折为预览。1000 行起转 `local://`，末尾 `\n` 不另计行。敏感密钥确认全文掩码，空名回车临时保护，填名存 `@s:名字`，Esc 取消且不插入。仅选择「粘贴原文」才插入原文。
- 读取前按插入顺序分配 `#n`。图片上限 20 MiB。非视觉模型新增图片居中提示，切换模型保留已有图片。失败项保留名称、编号和原因，可定位、单项移除或批量移除失败项，明确跳过哪些附件。仅用户选取并发送后可按模型能力上传。
- 文档预览只取同批明确选择的同目录文本。预览、翻页和取消不得触发上传。清空最后一个文字仍有可发送图片时保留有效标签。编辑器可调用系统听写。独立录音与转写归 M8.3，未接通时不提供模拟录音。

### M2.4–M2.5 富内容、搜索与抽屉

- 使用原生增量投影呈现长历史、会话、搜索结果、Markdown、列表、ANSI 日志、代码、公式、表格、差异、图表、Mermaid、图片和链接。核对选区、滚动锚点、复制与原文。不得按增量全量重建长列表。
- 一排五张缩略图，宽高比 3∶4，间隙 3 pt。只放图，文件名和编号留在本地提示、辅助说明与放大预览。悬停只放大框内图片至 1.075 倍。点击在所在屏幕全屏预览，工具避让安全区。100% 适配可用区域，另有 50%、75%、150%、200%。多图才显示页码、左右圆钮与方向键循环翻页，保留倍率，关闭还焦原图。
- SVG 默认预览，可切到代码。未允许的主动内容保留源码。HTML 围栏与裸 HTML 均按代码呈现，`<iframe>` 仅作外链提示。外链、本地 HTML 和 `local://` HTML 点击后走隔离 WebView，其他本地内容用原生阅读抽屉。
- 阅读搜索清空旧结果，仅接纳最新查询。摘要使用可见文字，链接只显示命中部分，代码保留字面符号。阅读与侧问复用侧抽屉。可用区达到 710 pt 时并排，侧面占 42%，限 370–540 pt，给正文保留至少 340 pt。窄窗或放大态覆盖工作区，避开标题与底部操作。切换内容、关闭、撤销文件或聚焦另一会话时旧页面立即停止命中。
- 会话用量保留分段选择、更新时间、刷新、最紧额度、过去一年、近 30 天、最忙一天和趋势图。按供应商展示窗口、进度、剩余和重置。年度活动按周排布并展示活跃天数与最长连续。明细含模型、输入、输出、缓存命中、请求、费用。无报告保留原因，窄窗折行或滚动。上下文保留 16 × 16 分布格、估算分类、预留、可用、分区提示、精确值和五项会话指标。禁止从界面重算 SDK 统计。

### M2.6–M2.7 队列与侧问

- 生成中仍可编辑。插话 `steer`、续发 `followUp`、侧问 `steeringTarget` 按现有路由区分，保留双回车和 ⌥↩。待发卡显示数量、时机与折展箭头。行内只提供提前发送、编辑和撤回，按稳定 ID 操作。编辑完成只保存该项。用量查看不中断生成。
- 侧问概览与详情互斥，按上下文保留主会话、返回侧问、新建侧问。概览无分流开关。详情独立保存草稿、选区与阅读位置，停止侧问不影响主回复。便笺留在本机，转交主线前确认且仅写一次。

### M3–M4 权限、接管和恢复

- M3.3 默认显示「允许一次」和「拒绝」，有受限范围才展开更多选项。原窗口、连接、会话、任务、尝试、调用和有效期全部匹配且持续可见满 500 ms 方可批准。可立即拒绝。失焦、遮挡、切会话、接管或权限收紧使原计时失效。令牌过期与迟到回执均不复用。用户未明确允许时不得重发未知结果。
- M4.4 多窗独立观察。同一会话仅一窗编辑。只读条显示眼睛、状态和「接管编辑」。锁定发送、附件、切模型、权限和审批。接管须确认，外部占用不可强抢。断线结果未知时禁止发送与移交，恢复先核对，保留风险确认、退出协商和旧审批失效。
- 未建模块保留[原需求编号](proposals/5.0/reuse.md)。M3.1 八类 `RenderBlock` 与按需收拢，存在选区、焦点、手动展开或打开抽屉时不自动收拢，M3.2 资源审阅与行间 `a`、整文件 `A` 批注，M3.4 逐题表单，M3.5 计划和冲突审阅。M4.1 概览与抽屉互斥、Git 只读，M4.2 快开支持无项目会话，M4.3 会话树、原位回退与分叉返回，M4.5 上下文，M4.6 十类设置、16 KiB 会话笔记和脱敏导出确认。以上范围先按矩阵制稿，不据此开新入口。

### 全局快捷键与排除项

按[M2 开发前决策](decisions.md#m2-开发前决策)优先使用 ⌘，保留与系统、菜单和输入法无冲突的键位。以下为原动作编号对应的默认键，实际按当前设置与焦点路由。

- `Ctrl+B` 收展列表，`Ctrl+K` 快开，`Alt+/` 阅读搜索，`Alt+O` 链接提示与历史链接，`Ctrl+T` 折展思考，`Ctrl+Shift+V` 原样粘贴，`F5` 或 `Alt+R` 单次重试，`Alt+L` 重探外观，`Esc` 退出当前层并还原位置。审批按[工具与审批规格](manual-acceptance/m75.md)优先。
- 排除 Vim 与 Emacs 键位、`/copy`、`/open`、`/wrapped`、暂停和恢复投递按钮、R9 HTML 卡、HTML 离线沙箱与 `omp predict` 桌面界面。

## 历史存档

`ui-reference/` 和 `docs/ui-signed/M5-models/` 均已作废并从工作区移除。原件只留在 Git 历史（`27c5d0e5`），门禁拒绝这两个目录中的文件回流。历史文本决议、旧截图与旧验收回执仅记录当时的候选。不得用于当前矩阵、组件开发、验收或补签。原行为编号、已执行事实和未解决的反例继续保留。
