# 独立全屏应用、附属面板与终端边界

> 归档说明：本文件保留 OMP `v19.8.2` 早期调研快照，仅供追溯历史边界。当前版本能力与状态以 [capabilities.md](../../capabilities.md) 与 [acceptance.md](../../native-selection/acceptance.md) 为准。

基线为 [OMP v19.8.2 源码](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src)。下文路径均相对 `packages/coding-agent/src/`。本册按真实调用点静态核查，覆盖聊天之外的交互、选择器和实时看板。验收条目是后续需要运行的场景。本次未启动这些应用、执行仓库写操作、发送直播、上传文件或跑付费基准。

**结论**　桌面端可以在 OMP 提供数据与操作后重现大部分工作流。仅扩展会话 RPC 还无法产生终端绘制帧、检测真实终端能力或直接展示任意扩展 JSX。全量对齐要分别验收业务结果、桌面交互、原终端互操作。保留原终端运行入口可以覆盖最后一类，不应把这个入口计作桌面原生界面已完成。

## 核查口径

- 从 `cli-commands.ts` 的注册表沿 `commands/*.ts` 查到实际运行入口，再反查全屏容器、实时看板及面板的使用点。聊天入口另见 [命令表](commands.md) 和 [交互分册](../../interaction.md)。这里只列需交互、实时刷新或容易被误认作应用的附属入口，普通纯文本 CLI 不计入全屏清单。
- 原生 RPC 以 `modes/rpc/rpc-types.ts` 和 `modes/rpc/rpc-mode.ts` 的实际派发为准，详见 [RPC 分册](rpc.md)。表中的“无”指没有对应的完整原生操作。已经有独立 CLI、可输出 JSON、能通过 `bash` 启动进程，均不能据此宣称已有会话 RPC。新增能力均为提议。
- [ui/apps](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src/ui/apps) 有 **8 个应用目录、4 个公共文件**。下表 8 行各对应一个实际挂载的目录。另 4 个文件均未独立挂为应用。全屏、浮层、聊天小组件和命令行动态看板的生命周期各自不同。

## 八个挂载目录

| 目录与真实入口 | 用户操作 | 现有 RPC 可复用 | 需在 OMP 内补齐 | 必须留在桌面及验收 |
|---|---|---|---|---|
| `git`　`omp git [revision]` 和 `/git [revision]`。见 `commands/git.ts`、`cli/git-tui.tsx` 的 `runGitTui`、`showGitOverlay`、`presentGitApp` | 文件或目录树、状态和作者头像、折叠、跳转文件或变更、缩略图、文件/分栏/行内/区块视图、换行、忽略空白或格式、刷新、帮助。按文件/区块/选中行暂存、撤销暂存、二次确认丢弃，AI 选择暂存、编辑或生成提交说明并提交 | 无。一次 `bash` 或 `/commit` 无法复用审阅状态 | 复用 `createHost`、`cli/git-tui/state.ts` 的 GitModel 和 `ui/apps/git/app-model.ts` 原操作。仓库定位、固定版本、差异、选行补丁、冲突与未跟踪限制、AI 调用和记账均由 OMP 执行 | 桌面负责树、缩略图、差异排版、选区和确认。对照 `git/help.tsx` 与实际动作，覆盖空消息生成时可能自动暂存、旧选区、冲突、取消丢弃、固定版本只读、非仓库错误和重开刷新 |
| `ps-top`　`omp ps` 的列表分支，`cli/ps-cli.ts` 的 `runPsCommand`、`ui/apps/ps-top/model.ts` | 双 TTY 且未选纯文本/JSON 时进入。切换当前与全部范围、按单元查看详情、跟随日志、停止、重启、强制结束。键盘 x 直接结束，指针操作有确认 | 无。`get_subagents` 和 `/jobs` 不覆盖守护进程管理的全部单元 | 复用 `cli/ps-data.ts` 及原守护进程客户端。列表只探测，离线回读存储。按单元 ID 操作，保留浏览器专用重启路径、日志类型及失败信息 | 稳定选择、高亮、滚动、确认与返回。验收无守护进程时只查看不唤起、同名单元不串项目、列表重排后目标不漂移、结束后停刷新。若统一强制结束确认，记录键盘差异 |
| `live-visualizer`　`modes/controllers/live-command-controller.ts` 的 LiveVisualizer、LiveDevicePicker | 通话阶段、音量动态显示，空格静音，i/o 选麦克风和扬声器，Esc 停止 | `live_start`、`live_connect`、`live_mute`、`live_stop` 及 `live_phase`、`live_levels`、`live_transcript`、`live_end`。听写另有 `dictation_start/stop` | 若由 OMP 采集音频，需要导出它拥有的设备列表、当前选择和切换结果。已有连接逻辑只保留一份 | 若由桌面提供 WebRTC 媒体，设备、授权、音量显示和媒体释放归桌面。验收断设备、拒绝麦克风、重复停止、切换输出不重启第二路采集 |
| `shell-visualizer`　`modes/interactive/transcript.tsx` 和 `modes/controllers/selector-controller.ts` 注入 `presentShellInspector` | 从具备检查数据的终端记录进入，切换视图、图层、分栏，跟随实时画面或回放，定位、逐步、变速、选取、展开和重置 | 无。普通 `bash` 结果和工具增量不提供完整可回放现场 | 暴露原检查数据源的可用性、快照、帧或轨迹读取与订阅、结束和丢失范围。保留原记录身份和时序 | 桌面负责时间轴、分栏和播放手势。验收实时转回放再追到最新、历史无记录时禁用、关闭释放订阅。回放不能再执行原命令 |
| `autoresearch`　`sdk.ts` 注册内置扩展，`autoresearch/index.ts` 和 `autoresearch/dashboard.tsx` 连接小组件与全屏视图 | `/autoresearch` 切换或带目标启动，`off` 关闭，`clear` 支持 `--keep-tree` 或 `--reset-tree`。Ctrl+X 展开，Ctrl+Shift+X 打开滚动大图，Esc/q 返回 | 注册成功时可发现并调用扩展命令、接收工具事件。RPC `setWidget` 只传文本数组，组件工厂和 `ctx.ui.custom` 无法直接呈现 | 复用扩展的分支检查、初始化/运行/记录实验和更新笔记四工具、分支与会话恢复、清理和确认。输出原面板所需的目标、运行序列、指标、历史与可用操作 | 图表、小组件折叠和全屏浏览归桌面。验收切换分支和会话后指标不串、清理取消不改工作树、缺席时不显示入口、出现命令但无图表时只算部分覆盖 |
| `log-viewer`　`/debug logs`，`debug/index.tsx` 的 `#viewLogs` | 浏览当日日志、筛选、限定当前进程、加载更早记录、展开、选区与复制 | 无。调试日志与模型消息不同 | 沿用日志读源、分页、进程筛选、无记录和读取错误。仅按用户请求提供允许查看的数据 | 搜索栏、选区、滚动、剪贴板。验收切换进程过滤后分页不混，空日志无假数据，退出关闭查看器 |
| `raw-sse`　`/debug raw-sse`，`debug/index.tsx` 的 `#viewRawSse`、`ui/apps/raw-sse/raw-sse.tsx` | 对照当前目标的原始流，跟随尾部、滚动、格式化 JSON、复制 | 无。RPC 的消息增量已转换，无法恢复供应商原帧 | 按原生捕获范围提供原记录、目标、时间与缺失状态。敏感内容需在 OMP 出口控制 | 桌面负责查看、复制前预览。验收聚焦子代理、空捕获、非 JSON 帧和中途退出，不把诊断内容并入对话 |
| `protocol-probe`　`/debug protocols`，`debug/index.tsx` 的 `#viewProtocols` | 实测终端颜色、样式、字形、文本尺寸、链接、图像和通知。通知有实际副作用 | 无。`negotiate_protocol` 只协商 RPC 版本 | 要求验证真实终端时保留原探针与终端。仅能转交实际测到的能力 | 桌面可单独验证字体、链接、媒体和系统通知。验收区分实际终端、桌面自身和不可用，未附终端时不声称协议通过 |

**挂载复核**　`ui/apps/fullscreen.tsx` 中 `presentFullscreen` 借用当前 shell，`withStandaloneShell` 拥有独立生命周期，`runStandalone` 组合两者。`standalone-picker.tsx` 提供搜索单选与文本输入，只在这里核到 `cleanse/picker.ts` 和 `cli/setup-cli.ts` 的调用。`viewer-frame.tsx` 的 ViewerFrameModel 由日志与原始流复用。`index.ts` 只重导出选择器和查看框架。不能只按导出表发现应用，也不能给这四个文件各造一个命令。

**动态入口复核**　原版 `rpc-ui` 的两组受限或禁用扩展样本分别为 51 个 builtin 加 `/init`，以及 51 个 builtin 加 `/init` 和扩展 `/autoresearch`。第二组即使有 `--no-extensions` 仍出现该扩展。应对照 `sdk.ts` 的 `restrictToolNames` 分支与实际目录，不能写死数量。另一次普通配置观测到 56 项，见[运行实测](../../evidence.md)。目录样本只验证发现，未实际运行实验或验证面板。

## 开始会话前、设置与编辑

| 入口与主要操作 | 现有 RPC 可复用 | 需在 OMP 内补齐 | 必须留在桌面及验收 |
|---|---|---|---|
| `omp --resume` 及 `--from-claude`、`--from-codex`、`--from-agy` 的来源选择。见 `main.ts` 的 loadSessionPicker，`cli/session-picker.tsx` 的 selectSession | 已知路径用 `switch_session`。可查 `get_session_lease`，当前会话可 `set_session_name`。`resume` 续跑当前会话，`open_session` 还可能创建会话 | 在选定活动会话之前复用原枚举、项目/全局切换、历史搜索、会话家族树、置顶、重命名、删除、来源限制与外部导入。复用 `/resume` 对应的 SessionSelector 数据 | 搜索、树、确认、Esc 取消和退出。验收历史库不可读仍能选、外部来源不提供原生库专属修改、取消不空建会话、选定后只切换一次 |
| 首次启动、`omp setup` 强制向导、启动闪屏。见 `commands/setup.ts`、`modes/setup.ts`、`ui/setup/wizard.tsx` | 部分账号、模型选择。没有向导进度 API | 复用 selectSetupScenes、runSetupWizard 的版本和适用条件。依序为供应商、模型、字形、输入框、主题、更新。终端能力、安装方式影响场景，Tern 跳过字形/输入框/主题。完整向导保存完成版本，`/setup` 和 `/providers` 仅打开供应商页，不改完成版本 | 桌面负责外观、动效偏好、首屏和跳过交互。验收首次、升级、强制重跑、无适用场景、仅供应商、低动态模式。无参数 `omp setup` 需双 TTY，不能向 RPC stdin 注入按键 |
| `omp setup speech`、`omp setup python`，`cli/setup-cli.ts` | 无。语音会话和听写指令不能检查依赖 | 复用语音识别和语音合成两次本地模型选择、角色保存、下载与进度，Python 返回解释器及可用性。两组件的 `--json` 或 `--check` 用于报告，无组件时报错 | 桌面负责选择、进度、错误。验收仅检查不下载、取消选择、模型已存在、无本地候选、解释器未找到。非 TTY 安装可能直接采用配置值，不能代替交互选择 |
| `omp config` 与 `/settings`，`commands/config.ts`、`commands/settings.ts` | 模型、思考、排队、压缩、重试等专用设置可复用。无通用配置界面 RPC | 复用原 list/get/set/reset/path/init-xdg 的校验、来源和写入语义，保留 list 的 global/project 范围及 get/list 额外覆盖层。详见 [设置分册](../../settings.md) | 设置视图、筛选、编辑、重启提示。验收来源覆盖与重置后的有效值。`omp config` 是 CLI，`commands/settings.ts` 声明配置项，没有注册 `omp settings` 应用 |
| `omp login`、授权短提示与 `omp acp` 特例。见 `cli/login-cli.ts`、`cli/oauth-terminal.ts`、`cli/auth-broker-cli.ts`、`commands/secrets.ts`、`commands/acp.ts` | `get_login_providers`、`login`、`get_logout_accounts`、`logout`，已有打开网址、进度和普通 OAuth 回填。拒绝秘密输入及授权网址发出前的普通提问，风险确认例外 | 复用 OMP 供应商和凭据流程，补齐受保护输入或原终端授权回跳、取消和刷新。ACP 只有 terminal-auth 特例进入根交互模式，其余为协议服务 | 受保护输入控件、浏览器和取消。验收取消后账户不变、失败不暴露敏感输入、回调成功只刷新一次。短提示没有独立全屏入口 |
| `omp predict`，`commands/predict.ts`、`cli/predict-cli.tsx` | `predict_word` 与 `predict_word_feedback` 服务普通输入框，前者仅返回后缀 | 复用每通道 WordCompletionProvider 和守护进程预测，导出 auto、ngram、smollm、macOS 另有 apple 的实际引擎、后缀、置信度、延迟、错误。对比模式不写学习反馈 | 并排预览、Tab 接受首通道、Enter 清空、Esc/Ctrl+C 退出。验收平台差异、超时和乱序结果、不写入对话历史或反馈 |

### 外部编辑器与批注

| 实际触发位置 | OMP 已有语义与 RPC 缺口 | 桌面职责与验收 |
|---|---|---|
| 输入框 `modes/controllers/input-controller.ts`，扩展提示 `extension-ui-controller.ts`、`selector-controller.ts` | 已有 `extension_ui_request` 的 editor 文本往返。外部编辑入口仍要保留原编辑上下文、草稿与返回行为，普通 composer 使用 `.omp.md` | 本机宿主按用户偏好启动、等待、恢复焦点，保留附件与草稿。复用 `utils/external-editor.ts` 的 `$VISUAL`、`$EDITOR`、Windows 默认策略。无配置、退出失败、取消和空文件分开验证 |
| `/local [target]` 或 `app.local.open`，`modes/local-file-editor.ts` | 无专用 RPC。OMP 按当前会话列出或解析 `local://` 实际目标并校验，来宾拒绝。这里编辑原文件 | 桌面选择并打开已授权目标。验收会话切换、路径越界、丢失文件、只读、来宾及非零退出 |
| `/todo edit`、计划文件与计划批注。见 `modes/controllers/todo-command-controller.ts`、`modes/interactive-mode.ts` 的 #openPlanInExternalEditor、#openPlanAnnotationInExternalEditor | `set_todos` 只接收结构化结果。复用原 `.todo.md` 生成和解析、计划路径、临时稿、保留尾换行、写回与刷新。计划批注走草稿回调 | 编辑器窗口、临时稿交互。验收错误格式不覆盖原任务，计划保存后同步更新审核面板，批注取消不改文件 |
| Tern 的粘贴块编辑按钮，`modes/interactive/frame.tsx` | `getTernEditorCommand` 依赖 `TERN_EXE`，`editInEditorLive` 每次保存更新对应粘贴块。普通 RPC 无此按钮 | 属未发送草稿，可由桌面自己的编辑器和粘贴块直接完成。验收多次保存、关闭、删除粘贴块后晚到的写入不复活旧内容 |

**容易漏掉的附属全屏入口**　`extensibility/custom-commands/loader.ts` 还装载 `/green`、`/review`、`/annotate` 三个可被覆盖的打包自定义命令。见 `sdk.ts` 的 customCommandsPromise，禁用扩展发现或严格限制工具名时会跳过这次发现。它们不计入内置斜杠注册表。需以运行时命令来源为准。

- `/green` 由 `bundled/ci-green/index.ts` 生成提示，无全屏入口。`/review` 的 `bundled/review/index.ts` 支持仓库、本地变更、远端评审目标和自定义说明。可复用命令派发与标准选择、编辑请求。无 UI 时会走不同的提示生成路径，需分别验证直接指定目标和交互选择。
- `/annotate` 和注释 API 在 `bundled/annotate/{index,api,fullscreen,text-source}.ts` 调用自定义全屏视图。来源含最新回答、指定会话消息、文件、提示文字、保存的草稿、代码评审。原 RPC 的 `custom()` 直接返回空结果，`pasteToEditor` 降为 `setEditorText`。无 UI 的文本批注会报错，代码评审则转入 ReviewCommand。三条路径不可混同。
- OMP 需复用目标冻结、草稿保存与恢复、原文或注释的外部编辑、摘要与反馈生成。桌面提供文本/差异选区、批注编辑、来源选择和草稿恢复提示。验收恢复未写完的笔记、摘要失败、取消、编辑源文件与会话快照的区别。文本批注只粘贴，代码批注按原动作区分粘贴与提交评审，已有草稿不能被静默覆盖。

## 协作、直播、录制与回放

| 入口 | 原生调用链与 RPC 缺口 | 桌面职责与验收 |
|---|---|---|
| `/collab`、`omp collab list`、`omp collab link` | 无专用 RPC。主持、可控或只读邀请、中继、成员列表、状态及停止由 OMP 保持。见 `slash-commands/builtin-collaboration.ts`、`commands/collab.ts`。后两项只发现本地主持者和按明确选择取链接，支持 JSON，取链接有 `--view` | 桌面展示成员、可见权限、链接或二维码。验收只查列表不泄露邀请，明确请求才显示对应权限链接，停止后状态一致 |
| `omp join`、`/join`、`/leave` | `commands/join.ts` 要求双 TTY，交给根交互模式执行。无专用 RPC。复用 `collab/guest.ts` 的欢迎帧、分片快照、本地副本身份、增量重连、活动状态校正、来宾命令限制及离开。可写来宾提交给主持者，本地不另起模型轮次 | 私密输入、参与者界面、重连中和只读提示。验收两来宾与主持者各自文件独立、重连不另建副本、只读不能发送、拒绝后草稿恢复、离开清理。邀请链接不进入提示或历史 |
| `omp stream` 前台直播控制台 | `commands/stream.ts` → `stream/streamer.ts` 的 runStreamConsole、StreamMuxHost → `stream/console-tui.tsx`。双 TTY 且未选 `--no-tui` 才挂载，其他情况走按行控制台。无对应 RPC，`live_*` 处理的是语音通话。OMP 负责 Stencil 身份、服务器、标题、频道、面板和聊天室事件 | 显示连接状态、面板尺寸、观众、通知、聊天和历史选择。验收 Enter 发送、上下键历史、控制台内 `/title` 和 `/quit`、Ctrl+C 退出、占用冲突、断线。两个控制台指令不计入会话命令表 |
| 直播发布与 `/record` | `stream/publisher.ts` 的 StreamPublisher 订阅终端绘制帧，沿用原脱敏、编码和复用链路。`stream/recording.ts` 的 SessionRecorder 记录可回放画面。没有原生 RPC 帧源，消息事件不足以还原遮罩、浮层和屏幕尺寸 | 桌面提供明确的开始/停止入口和持续可见的录制提示。要兼容原格式，保留真实 OMP 终端绘制并验证录制内容。另录 GUI 窗口属于独立能力，不能按原终端互操作验收 |
| `omp play [file]` 与 `omp clip [file]` | `commands/play.ts`、`stream/player.ts` 播放指定或最新 `.ompcast`，要求终端输出，支持 `--speed`、`--idle-limit`。无专用 RPC。复用原解析、计时和帧应用。`commands/clip.ts` 另行校验标题、说明、服务器与上传身份 | 桌面负责选择、预览、空格暂停/继续、q/Esc/Ctrl+C 退出。验收无录像、损坏文件、跳过空闲、结束恢复输入、原版播放器能读。上传须用户明确发起，录制完成不自动发布 |

## 全屏暂停、诊断与统计

| 入口与行为 | 现有 RPC 及 OMP 改造归属 | 桌面及关键验收 |
|---|---|---|
| `/pause`，`slash-commands/builtin-control.ts` 的 runPauseScreen | 无。复用进程内 agentPauseGate 和 pauseWorkStatus，统计主代理、子代理、顾问未结束的轮次及未完成作业，恢复时释放。不能用 `abort`、`resume` 或暂停单个目标替代 | 展示持续时间、仍在运行的任务和恢复操作。验收重复暂停、任务逐渐结束、窗口异常关闭或 RPC 断开时不会永久冻结或提前解除其他窗口的暂停 |
| `/debug`，`debug/index.tsx` 的 run 分派 14 项 | 无整套诊断 RPC。除上表 logs、raw-sse、protocols 三项，另有 performance、work、dump、memory、request、system、terminal、transcript、open-artifacts、clear-cache、remote-debugger。沿用 OMP 的采样和停止、报告生成、各代理最近请求、系统和实际终端信息、所看会话的记录与产物、清理统计与确认。远程调试只按明确授权保留原入口 | 报告查看、打开目录、风险提示和清理确认。验收请求页随代理加入/退出更新，切换焦点后记录和产物定位正确，缺 terminal 不伪造结果，取消清理无副作用。`commands/debug.ts` 仅对指定进程提供 profile/report/memory，未挂载同一菜单 |
| `omp stats`、`/stats`、`/trace`，`cli/stats-cli.ts`、`slash-commands/helpers/stats-dashboard.ts` | 可直接复用文本处理器启动或复用统计服务、打开仪表盘或取得会话追踪地址。`get_session_stats` 只返回单会话统计。嵌入时需由 OMP 返回实际地址并抑制重复外开，沿用既有数据同步、汇总与评估。CLI 的 JSON/summary 分支不打开面板 | 原版通过 Tern 或浏览器展示。桌面只需提供受限的页面容器或系统浏览器、前后台与关闭。验收端口已用、复用已有服务、无会话文件、关闭自有页面不杀掉别人的服务。评估类操作保持用户主动触发 |
| `omp wrapped [year]`、`/wrapped`、季节性邀请，`cli/wrapped-cli.ts`、`modes/interactive-mode.ts`、`wrapped/{offer,play,share}.ts` | 无。复用同步、年度计算、资格、邀请标记、卡片顺序和隐私裁剪后的 GIF 导出，CLI 双 TTY。不得从当前会话统计外推全年 | 卡片动画、上一张/下一张、暂停、静音、收藏和保存提示。验收样本不足、跨年、同季不重复提示、末卡停止、含个人原文的卡片不能导出、并发保存以最后选择为准 |

统计页另在 [packages/stats/src/client/app/nav.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/stats/src/client/app/nav.ts) 注册了 12 个页面，覆盖概览、模型、供应商、成本、请求、错误、追踪、工具、挫折度、项目、增益和 Spotlight。该版本的页面依赖 Web。2.0 原生桌面需核对上游数据与操作入口，逐页验证中文展示和功能结果。尚未验证的部分列入 [M3 功能缺口](../../native-selection/acceptance.md)，不得以嵌入原网页销项。

## 五个动态看板与非全屏入口

`modes/view-model/chrome/live-board.ts` 的 createLiveBoard 有下列五处业务调用。它们以运行进度和结算结果为核心，不提供一个可直接嵌入的远程组件。基准均没有专用会话 RPC，原 CLI 支持 JSON，`cli/bench-runtime.ts` 和 `cli/bench-cli.ts` 在 JSON 模式不绘制交互看板。需要桌面实时展示时，在原运行器已有的进度与结果出口增加 RPC 传递，保留模型解析、并发、评分、用量和终止处理。桌面只发起一次用户确认的运行，提供参数选择、进度、对比表和取消交互。

| 入口与源码 | OMP 原运行内容 | 单项验收 |
|---|---|---|
| `omp bench`，`cli/bench-cli.ts` | 聊天、预填充、生成、混合配置，分阶段/并行比较与冷暖缓存对 | 分模式核对延迟、吞吐、失败和费用，验证不支持缓存的供应商及部分模型失败 |
| `omp if-bench`，`if-bench/index.ts`、`board.tsx` | 逐轮增加指令和数组操作，逐模型显示进度和得分 | 同一配置逐轮对照原 JSON 的动作与失败轮次 |
| `omp wm-bench`，`wm-bench/index.ts`、`board.tsx` | 打乱的名单任务，递增规模并细化估计工作记忆跨度 | 固定种子、边界、细化次数，核对各次尝试、跨度和用量 |
| `omp size-bench`，`size-bench/index.ts`、`board.tsx` | 多模型探测、分组评分、标定曲线和规模估计 | 核对探测数、并发、曲线及估计值，明确显示为估计 |
| `omp cleanse`，`cleanse/index.ts`、`picker.ts`、`cli-board.tsx` | 双 TTY 可选检查器或自述目标，也可选择全部。复用 runCleanse 及 CleanseRunUi 的检测、修复分工、进度、复查、取消。聊天内 `/cleanse` 另走 CleanseCommandController | RPC 缺入口。桌面仅呈现原选择、阶段、各代理、跳过和失败原因。验收取消选择不启动、测试开关、并发限制、运行中取消、最终报告与原生一致 |

**其余边界**

- `omp shell` 的 `cli/shell-cli.ts` 是持久嵌入式 Bash 行控制台，有 .help、.exit、目录、快照、超时和中断。`omp zsh`、`omp bash`、`omp sh` 在 `cli.ts` 提前分派到 `cli/native-shell.ts` 的 runShellMain，注册项用于帮助与补全。均未挂载 shell-visualizer。RPC `bash`、`abort_bash` 可做单次执行与中止。若提供真实交互终端，保留原进程，桌面负责独立终端、输入和尺寸。验收变量延续、中断后恢复、退出不关闭聊天，终端字节不混入 JSONL。
- `omp ps` 另有命令行 send、mode 与 logs 的跟随、过滤、行数和起点参数，不能据此在全屏面板声称每项均有按钮。`cli/gallery-cli.ts` 和 `cli/gallery-screenshot.ts` 渲染样例或输出截图，没有独立交互循环。两者都无需为了对齐 TUI 专门新增桌面操作。
- 独立界面先确认原生入口在当前构建、平台、终端类型和会话身份下可达，再检查打开、操作、取消、关闭与重入。调用端不得把不可达的界面命令当普通提示发给模型，也不得为一项操作同时启动 CLI 与会话 RPC。涉及更改仓库、启动评估、分享或发布的验收，应在隔离测试环境显式触发并核对副作用次数。

[返回总方案](../../README.md) · [逐视图索引](../../views.md) · [核查证据](../../evidence.md)
