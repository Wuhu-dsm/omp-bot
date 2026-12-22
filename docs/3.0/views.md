# 从界面源码反查功能

[总方案](README.md) · [交互细节](interaction.md) · [工具逐项](archive/19.8.2/tools.md) · [独立应用](archive/19.8.2/apps.md) · [工作流](archive/19.8.2/workflows.md)

清单以 [上游 coding-agent/src](https://github.com/can1357/oh-my-pi/tree/c6884ae630a67e6ab7d59ebdab70db0f51e171da/packages/coding-agent/src) 为根。反查全部 208 个 `.tsx` 文件，目录加文件名再加扩展名即源码路径。189 个在 `ui`，19 个在其外。每个文件只列一次。组件数量不等于功能数量，同一操作可能跨多个文件，未挂载的视图也不自动成为需求。**直**、**改**、**桌**分别表示现有 RPC、OMP 需补、桌面职责。具体静态判断以各分册中的调用方为准。

相比 19.8.2 移除 `ui/overlays/panels/wrapped` 的 `deck-view` 和 `index`，对应能力已由 2026-12-22 用户裁决正式豁免，见[裁决豁免清单](acceptance.md#裁决豁免清单)。表内每行仅列出一个主责切片，共享组件在“对应能力与归属”列注明后续复验切片，各期只核对该入口实际参与的操作。

| 目录 | 文件名去除后缀 | 对应能力与归属 | 切片 |
|---|---|---|---|
| `ui/apps` | `git/app`、`git/diff-pane`、`git/help`、`git/sidebar` | 改，共用工作树、暂存、提交、差异及选择范围。桌，[只读审阅](ui/m4-ui-decisions.md#只读审阅)含文件列表、帮助与差异导航，不挂载写入按钮和对应快捷键 | M4.1 |
| `ui/apps` | `live-visualizer/device-picker`、`live-visualizer/live-visualizer`、`live-visualizer/model-picker` | 直，原生实时语音事件。改，设备枚举与模型切换。桌，权限、波形和焦点 | M8.3 |
| `ui/apps` | `log-viewer/log-viewer`、`protocol-probe/protocol-probe`、`raw-sse/raw-sse` | 改，授权后提取诊断信息。桌，检索与复制。真实终端探测要原环境 | M8.5 |
| `ui/apps` | `ps-top/ps-top`、`shell-visualizer/shell-visualizer` | 改，进程指标和 Bash 呈现数据。桌，排序、刷新、可视化 | M8.1 |
| `ui/apps` | `autoresearch/dashboard` | 改，实验曲线与原扩展选择回调。桌，图形和过滤（独立看板后续在 M8.5 复验） | M6.4 |
| `ui/apps` | `fullscreen`、`standalone-picker`、`viewer-frame` | 桌，全屏框架、列表选择、返回焦点。各数据源见独立应用 | M8.5 |
| `ui/setup` | `wizard`、`splash`、`scenes/choice`、`scenes/composer`、`scenes/glyph`、`scenes/model`、`scenes/sign-in`、`scenes/theme`、`scenes/updates` | 直，部分模型选择和登录。改，复用首次启动、向导路径与落盘。桌，启动图、选择、登录、编辑预览、字形、主题与更新。choice 是通用场景组件（登录、主题与设置场景后续在 M5.1、M5.3 复验） | M1.1 |
| `ui/welcome` | `welcome` | 桌，欢迎页、快捷提示及空会话布局。改，提供当前环境与可用能力 | M1.1 |
| `ui/composer` | `chips`、`completion-popup`、`composer` | 直，提交、目录、单词预测。改，原生附件、指向对象、动态补全、命令和扩展变换。桌，编辑、候选、标签、光标与输入法（补全、附件与粘贴后续在 M2.2、M2.3 复验） | M1.2 |
| `ui/dock` | `deferred`、`queue` | 直，排队操作与变化。改，延迟运行与队列状态。桌，队列、撤回和待发送提示 | M2.6 |
| `ui/dock` | `pending-shell` | 改，待提交命令输出和 Shell 归属。桌，待发送 Shell 提示与切换 | M8.1 |
| `ui/dock` | `subagents`、`tangents`、`tray` | 直，子代理生命周期和订阅。改，补最小化终端、岔题、后台活动选择及操作。桌，托盘、展开、切焦点 | M6.1 |
| `ui/dock` | `jobs` | 改，补作业树、运行进度与操作。桌，作业托盘、展开与定位 | M6.2 |
| `ui/dock` | `pills`、`progress`、`status`、`working` | 直，压缩、重试和运行事件。改，下载、判断批次、剩余时间、额外运行阶段。桌，进度、计时和状态标识 | M2.4 |
| `ui/dock` | `model-cycle` | 直，模型循环。改，原生循环候选。桌，展开和布局 | M5.2 |
| `ui/dock` | `todo`、`tape` | 直，待办与任务流状态。改，工作流通知。桌，展开和布局 | M6.2 |
| `ui/dock` | `widgets` | 直，文本组件。改，组件工厂。桌，展开和布局 | M7.5 |
| `ui/fleet` | `tangent`、`thread` | 直，已有子代理进展。改，保持岔题、作业及代理线程归属、发送、回执和继续操作。桌，分栏与按钮 | M6.1 |
| `ui/extensions` | `render-output` | 直，文本。改，保留原厂对象、节点与重绘上下文或另用终端。桌，限制交互区域 | M7.5 |
| `ui/forms` | `field`、`html-form/html-form`、`html-form/swipe-deck` | 直，普通问题及表单。改，缺失的扩展交互。桌，字段、媒体、倒计时、卡片手势、备注与撤回（扩展表单回调后续在 M7.5 复验） | M3.4 |
| `ui/status` | `composer-facts`、`status-line` | 直，模型和统计的子集。改，状态事实与预设。桌，29 项排布及裁剪 | M2.4 |
| `ui/shell` | `transcript` | 直，消息流和历史。改，补消息与运行身份的关联。桌，滚动、锚点、虚拟列表和焦点 | M8.1 |
| `ui/overlays` | `advisor-config/advisor-config` | 改，顾问配置、适用范围和验证。桌，表单 | M5.2 |
| `ui/overlays` | `composer-shape-preview`、`sheet` | 桌，输入框形状预览、浮层栈、关闭与焦点回归 | M5.3 |
| `ui/overlays` | `settings/provider-limits`、`settings/settings` | 直，局部命令。改，供应商限制、有效值与写入副作用。桌，导航、说明及确认 | M5.3 |
| `ui/overlays` | `plugins/selector`、`plugins/settings` | 直，局部命令。改，插件选择器、设置有效值与写入副作用。桌，导航、说明及确认 | M7.3 |
| `ui/overlays/panels` | `agent-transcript-viewer` | 直，子代理历史及订阅。改，补详情、聚焦和可用动作。桌，跟随、暂停滚动及返回 | M6.1 |
| `ui/overlays/panels` | `annotation-review`、`plan-review`、`plan-save` | 改，批注、计划修订、保存位置和决策回原生等待点。桌，选区、差异、编辑和确认 | M3.5 |
| `ui/overlays/panels` | `secret-paste-prompt` | 改，私密粘贴检测与保护决策。桌，脱敏、临时/命名/普通粘贴选择 | M2.3 |
| `ui/overlays/panels` | `approval-dialog` | 直，标准审批选择。改，补策略与记忆范围。桌，倒计时和明确拒绝 | M3.3 |
| `ui/overlays/panels` | `ask-dialog`、`hook-dialogs` | 直，标准选择、提问、编辑。改，缺失的决策与钩子变体。桌，倒计时与明确拒绝 | M3.4 |
| `ui/overlays/panels` | `btw-answer`、`btw-history-panel`、`btw-note`、`btw-panel`、`btw-question` | 直，旁问、记录与追问。改，注释、回填、附件和完整历史关联。桌，独立问题和回答区域 | M2.7 |
| `ui/overlays/panels` | `cleanse-panel`、`omfg-panel`、`report-panel` | 改，复用清理及反馈的选择、进度、取消和完成。桌，预览目标，滚动查看和关闭报告 | M6.4 |
| `ui/overlays/panels` | `bordered-loader`、`common`、`error-banner`、`pause-screen` | 桌，加载、暂停、通用样式、错误展开。改，将可执行的错误动作、继续、重试和停止交给原控制器（`/pause` 命令后续在 M6.3 验收） | M1.3 |
| `ui/overlays/panels` | `codex-reset-fireworks`、`usage-dashboard`、`usage-row` | 直，部分用量。改，补配额周期、重置时间和事件。桌，明细、动画与减少动态效果 | M5.5 |
| `ui/overlays/panels` | `context-viewer`、`session-info` | 直，会话与上下文部分数据。改，提供分解与详情。桌，图形与详情 | M4.5 |
| `ui/overlays/panels` | `snapcompact-shape-preview` | 改，压缩预览与资格。桌，预览与撤回 | M5.3 |
| `ui/overlays/panels` | `extensions-dashboard` | 直，部分扩展命令。改，检查器、启停与变更后绑定。桌，分类与结果 | M7.3 |
| `ui/overlays/panels` | `mcp-add-wizard` | 直，部分服务命令。改，发现、连接、工具清单与授权。桌，向导与结果 | M7.4 |
| `ui/overlays/panels` | `hotkeys-sheet` | 改，快捷键有效映射与冲突。桌，键位表 | M2.1 |
| `ui/overlays/panels` | `login-dialog` | 直，部分 OAuth。改，登录追问与受控输入。桌，浏览器与登录表单 | M5.1 |
| `ui/overlays/panels` | `move-overlay` | 改，移动预检及回滚。桌，目录选择与确认 | M4.1 |
| `ui/overlays/panels` | `spotlight-sheet` | 改，Spotlight 工具结果留删依据。桌，详情与翻页 | M4.5 |
| `ui/overlays/panels` | `pty-console` | 改，双向终端。桌，交互终端与缩放 | M8.1 |
| `ui/overlays/panels` | `perf-report`、`stats-notice` | 改，性能与统计入口。桌，图表、翻页及导出 | M8.5 |
| `ui/overlays/pickers` | `agent-hub`、`agents-hub` | 直，活动代理。改，区分运行中子代理、各来源的代理定义与 AI 草拟。桌，筛选、动作和详情 | M6.1 |
| `ui/overlays/pickers` | `jobs-panel` | 直，部分作业命令。改，作业管理。桌，筛选、动作和详情 | M6.2 |
| `ui/overlays/pickers` | `session-selector` | 直，会话导航。改，跨会话目录与管理动作。桌，[快速打开 A](ui/m4-ui-decisions.md#m42-会话查找与恢复)、搜索、筛选、无项目分组与确认 | M4.2 |
| `ui/overlays/pickers` | `conversation-graph`、`session-graph`、`tree-selector`、`rewind-selector`、`transcript-turns` | 直，树与部分导航。改，图关系、回退、部分保留与重答。桌，[居中单列表 B、图谱、定位与原位回退确认](ui/m4-ui-decisions.md#m43-会话树与回退)（跨会话家族入口同步对照 M4.2） | M4.3 |
| `ui/overlays/pickers` | `history-search` | 直，公开历史。改，受限历史与检索。桌，搜索与原稿恢复 | M2.1 |
| `ui/overlays/pickers` | `copy-selector`、`link-browser` | 直，公开消息。改，原生可复制目标及链接定位。桌，搜索、剪贴板、打开目标 | M2.5 |
| `ui/overlays/pickers` | `hook-selector`、`search-selector`、`select-sheet` | 直，静态选择。改，按原逻辑动态检索、分页和中止。桌，选择与焦点（扩展 `select`/`searchSelect` 后续在 M7.5 复验） | M3.4 |
| `ui/overlays/pickers` | `logout-account-selector`、`oauth-selector`、`session-account-selector` | 直，部分账号、登录和断开。改，区分本机退出与账号固定。桌，要求用户选择具体影响范围 | M5.1 |
| `ui/overlays/pickers` | `reset-usage-selector` | 改，额度重置资格与结果。桌，二次确认与撤回 | M5.5 |
| `ui/overlays/pickers` | `model-browser`、`model-hub`、`model-picker`、`provider-icon-selector`、`thinking-selector` | 直，模型候选与思考等级。改，发现、模型配置、图标及角色范围。桌，浏览、筛选和预览 | M5.2 |
| `ui/tools` | `agent-common`、`file-common`、`search-common`、`grouped-output`、`default` | 直，原始调用和结果。桌，共用卡片、分组和未知类型回退。改，缺失的原生格式及分组依据 | M3.1 |
| `ui/tools` | `ask`、`ast-edit`、`ast-grep`、`autoresearch`、`bash`、`changes`、`debug`、`edit`、`eval`、`find`、`github`、`gitlab`、`glob`、`goal`、`grep`、`irc`、`jobs/widget`、`lsp`、`mcp`、`memory`、`proc-read`、`propose`、`read-url`、`read`、`resolve`、`run`、`task`、`think`、`todo`、`tool-command`、`vibe`、`wait`、`web-search`、`write`、`yield` | 逐工具判断见工具分册。直，模型调用已启用工具。改，未传的详情、附加操作和专属部件。桌，分别呈现参数、流、进度、结果及失败（资源全文、差异与长输出后续在 M3.2 复验） | M3.1 |
| `ui/transcript` | `ansi-text`、`exec-run` | 直，消息与命令输出。改，补执行上下文。桌，转义显示、折叠、复制和定位 | M2.4 |
| `ui/transcript` | `btw-aside` | 直，旁问。改，旁注锚点。桌，折叠、复制和定位 | M2.7 |
| `ui/transcript` | `read-group`、`tool-block` | 直，工具结果。改，合并依据和原生渲染。桌，折叠、复制和定位 | M3.1 |
| `ui/transcript/messages` | `advisor-message`、`assistant-message`、`user-message`、`skill-message` | 直，角色、分块和历史。改，补顾问、技能、草稿及分支身份。桌，分别显示思考、文本、附件及轮次菜单（顾问与技能完整流程后续在 M5.2、M7.3 复验） | M1.2 |
| `ui/transcript/messages` | `late-diagnostics`、`notices`、`request-line` | 直，部分通知。改，迟到的诊断与原请求行。桌，定点更新、展开和确认 | M2.4 |
| `ui/transcript/messages` | `async-cards` | 直，部分进度。改，异步任务关联。桌，定点更新、展开和确认 | M6.2 |
| `ui/transcript/messages` | `mcp-auth` | 改，MCP 登录动作。桌，授权卡片、展开和确认 | M7.4 |
| `ui/transcript/messages` | `frame`、`markers`、`panel`、`summaries` | 直，现有文本、摘要或命令输出。改，缺失的模型替换、缓存未命中、摘要边界和动作。桌，框、标记、分隔与详情 | M2.4 |
| `ui/transcript/messages` | `changelog` | 直，现有变更日志文本。改，命令结果与详情。桌，框与展开 | M7.1 |
| `ui/transcript/messages` | `file-mention`、`image` | 直，已返回的文件引用和图片。改，补资源来源。桌，预览、缩放、授权打开 | M2.3 |
| `ui/transcript/messages` | `read-gallery` | 改，补图集顺序与资源读取。桌，预览、缩放、授权打开 | M3.2 |
| `ui/transcript/figures` | `browser`、`figure-markdown`、`presented-block`、`spotlight`、`svg-figure`、`table-chart` | 直，已传 Markdown 和内容块。改，语义块、裁剪详情和原生图形信息。桌，滚动浏览、表格转图、SVG 预览与源码回退（`spotlight` 后续对照 M4.5，原生图形交互后续在 M8.6 复验） | M2.4 |
| `ui/transcript/figures` | `collab` | 改，协作邀请与二维码来源。桌，邀请展示与权限提示 | M6.5 |
| `ui/transcript/figures` | `embed` | 改，嵌入资源来源与限制。桌，受限嵌入与源码回退（浏览器协同入口后续对照 M8.1） | M8.6 |
| `modes/controllers` | `command-views` | 直，部分文本。改，原交互宿主产生的命令结果。桌，按类型渲染或承载原视图 | M7.1 |
| `modes/controllers` | `mcp-blocks` | 改，MCP 块。桌，按类型渲染或承载原视图 | M7.4 |
| `modes/controllers` | `event-blocks`、`extension-ui-blocks`、`selector-views` | 直，部分 UI 请求。改，事件块、扩展区与选择器。桌，按类型渲染或承载原视图 | M7.5 |
| `modes/interactive` | `frame`、`messages`、`transcript`、`update-notice` | 直，消息和状态。改，启动、更新、显示块和原终端帧。桌，窗口结构、滚动和升级提示（命令视图扩展行为后续在 M7.1 复验） | M1.2 |
| `cli` | `predict-cli` | 改，预测调试。桌，在正式会话建立前也可选择或取消 | M2.2 |
| `cli` | `git-tui` | 改，复用已有 Git 操作。桌，在正式会话建立前也可选择或取消 | M4.1 |
| `cli` | `session-picker` | 改，启动选择器。桌，在正式会话建立前也可选择或取消 | M4.2 |
| `.` | `autoresearch/dashboard`、`cleanse/cli-board` | 改，沿用实验与清理入口的运行状态。桌，面板、控制、实时刷新（独立看板后续在 M8.5 复验） | M6.4 |
| `.` | `stream/console-tui` | 改，沿用串流入口的运行状态。桌，控制台与实时刷新 | M8.4 |
| `.` | `debug/index`、`if-bench/board`、`size-bench/board`、`wm-bench/board` | 改，沿用调试与三类基准入口的运行状态。桌，面板、控制、实时刷新和终端兼容 | M8.5 |

## 为什么还要核对非 JSX 入口

- `ui/transcript/messages/turn-actions.ts` 定义长按菜单，桌面用悬浮或键盘菜单提供复制、编辑后重发（只对用户）、重试、回退、从这里分叉。前者为本地能力，其余操作都要保留目标条目和确认，不能以当前末条替代。`ui/transcript/figures/browser.tsx` 的终端滚动框在 Tern 端是空列，原生表面自行提供历史浏览，另接桌面滚动和定位。
- `modes/view-model/prompt` 的附件、缓存、自定义编辑器、拼写、图片引用、文字预测、队列与欢迎提示经 [交互分册](interaction.md) 核对。`modes/view-model/overlays` 与 `modes/components/extensions` 的选择、过滤、插件检查器和服务状态不由组件名决定。复用它们的原生来源，不能只把空面板画出来。
- `modes/warp-events.ts` 与 `main.ts:2336–2342` 有顶层交互会话的 Warp 事件桥，条件还包括启动扩展策略和终端协商。开始、切换、分支、消息、审批请求与结果、工具、结束等信号仅在对应终端环境才有原效果。桌面可利用现有事件展示相同进度。若承诺与 Warp 本体联动，验原终端及多路复用器的 OSC 传递，不能把文字序列写进 RPC。
- 工具、命令、协议、设置、按键、宿主回调和附属 CLI 另做注册表及调用点核对。诸如 `/annotate` 的全屏路径由工厂运行，不能靠 `.tsx` 文件名发现。新增视图、删除入口和动态注册变更均须同步评估。

## TSP 复用的真实工作量

[视图宿主](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/tui/src/host.ts) 在终端驱动上探测 hello，握手通过才选择原生表面。当前 [TSP v1](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/wire/src/tsp.ts) 走终端 APC 消息，定义 `main`、`dock`、`layer`。协议有流量额度、分块、资源、样式及重同步。若复用此路径，OMP 保持树和动作处理函数，桌面实现协商过的渲染与输入。**下表所有项均没有现成会话 RPC 的 TSP 通道。** 也不能因 TSP 有某类节点就假设所有扩展都返回这种节点。

| 52 种节点分组 | 桌面端必须验证 |
|---|---|
| `col`、`row`、`card`、`section`、`rule`、`spacer`、`el` | 结构、嵌套、受限样式、布局变化和可访问性。自定义元素需限制内容和事件 |
| `text`、`md`、`code`、`diff`、`ansi`、`math`、`rows` | 富文本、选择复制、分栏、行宽和回退，禁止把原始终端控制序列当作系统动作 |
| `image`、`media`、`web`、`attachment` | 资源分块、缓存和回收、来源、权限及失败占位。不能给嵌入内容宿主权限 |
| `kv`、`table`、`tree`、`json`、`badge`、`kbd`、`icon` | 层级、选区、折叠、键位和符号 |
| `spinner`、`shimmer`、`elapsed`、`progress`、`rate` | 时间、计量、降低动效与隐藏窗口 |
| `list`、`item`、`tabs`、`editor`、`input`、`button`、`buttons`、`menu` | 局部焦点、虚拟列表、组合输入、选择、提交与取消 |
| `doc`、`status`、`seg`、`overlay`、`toast`、`picker`、`prefs` | 正文、状态栏、浮层、提示、筛选和设置。窗口层级与视图层级分别管理 |
| `tool`、`checklist`、`agent`、`chart`、`meter`、`effort`、`shell` | 专属呈现、单位和动作。Shell 展示节点不自动提供双向终端 |

| 26 个不同的 `TspEvent.ev` | 必验行为 |
|---|---|
| `ack`、`resize`、`visible`、`checkout`、`features`、`theme`、`motion`、`error`、`gone` | 帧确认、重排、可见性、查看状态、能力变化、主题、动效、错误与销毁。回收后不得继续向旧节点派发 |
| `toggle`、`select`、`activate`、`range`、`action`、`focus`、`hold` | 区分展开和打开、选择和执行、范围、焦点和长按的起止。保留表面与节点 ID |
| `change`、`comment`、`uncomment`、`editing`、`edit`、`undo`、`send` | 结构值、图片、文本、批注、编辑增量与撤销。按联合类型核全部载荷，输入法结束前不重复提交 |
| `audio-endpoints`、`live-levels`、`live-ended` | 端点切换、电平和结束原因，验证同一个通话只由一处管理 |

原生表面与终端的扩展呈现也有差别。[legacy.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/ui/tools/legacy.ts) 允许返回节点或按宽度画行的对象。节点两端都能绘制，后者仅供终端，Tern 仍显示语义卡片或通用卡片。这和 `canvas` 可以投影为行是两条路径。即使实现全部节点也不能消除这项差异。
