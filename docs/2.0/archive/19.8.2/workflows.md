# 从一次输入到会话恢复，哪些流程要进 Fork

> 归档说明：本文件保留 OMP `v19.8.2` 早期调研快照，仅供追溯历史边界。当前版本能力与状态以 [capabilities.md](../../capabilities.md) 与 [acceptance.md](../../native-selection/acceptance.md) 为准。

[总方案](../../README.md) · [原生命令](rpc.md) · [斜杠命令](commands.md) · [交互](../../interaction.md)

按 [InteractiveMode](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/interactive-mode.ts)、[CLI 启动](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/main.ts)、[扩展契约](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/extensibility/extensions/types.ts)、[RPC 分派](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/rpc-mode.ts)逐段比较。以下路径相对 `packages/coding-agent/src`。直、改、桌可以同时成立。例如审批的执行在 OMP，远程呈现可能需要增补字段，窗口交互仍属桌面。

## 1. 先核对运行条件

同一份模型和工具清单不能证明行为等价。第一阶段先对下表逐项做默认启动、显式配置和权限受限三组对照。

| 行为 | 19.8.2 的实际差异 | 落点与判据 |
|---|---|---|
| 工具及扩展 UI | `main.ts:2231,2686`，rpc-ui 多传 setToolUIContext，rpc 不启用同一工具 UI。`--no-ui` 又独立影响扩展 | **直**，用 rpc-ui 保留工具交互，验证 Ask 与扩展各自有回答端。启动扩展不能被握手阻塞 |
| 可用工具与信任 | `--no-tools` 把 tools 变成完整受限集合并关闭发现。普通 `--tools` 与它不同。TUI 的目标恢复也拒绝受限会话 | **直**，同条件比较，不为跑通取消权限。受限环境还要开目标、计划、特殊工具属于**额外需求**，需改原生准入与工具注册，不能靠桌面伪造 |
| 中性默认配置 | `applyProtocolDefaults` 与[38 个设置标记](../../settings.md)。作用域含任务、工作树、顾问、记忆、作业上限、顾问层级 | **直**，显式配置可用。要求开箱一致则**改**，由 OMP 选择匹配交互客户端的默认集合。分别核空配置与显式覆盖，勿把 38 个标记解释为 38 个已证实的值差异 |
| 首次使用和身份 | 无可用模型可能在 ready 前退出。`session/auth-broker-config.ts:357` 交互宿主遇代理不可达立即失败，其他宿主重试并写标准错误 | **改**，先接原生设置和登录入口，出现配置问题允许返回选择，传递可恢复原因。**桌**提供取消、授权和重试 |
| 会话模型恢复 | `allowSessionModelFallback` 只给交互模式。RPC 启动恢复缺模型可发 session-model-restore 并退出 | **直**，先启动可用空会话再 open/switch，显式选择替代模型。**改**，若需同款原生回退提示，复用恢复分支。未经选择不把原会话交给其他模型 |
| 标题、暖启动、后台发现 | `PI_NO_TITLE`、autoTitle、deferHintCompression、deferInteractiveStartupWork、延迟加载、通知与启动前输入策略有差异 | **改**，要同款自动标题、重规划刷新、子代理标题、原生预热和启动提示就接回同一机制。`PI_RPC_EMIT_TITLE` 只控制窗口标题通知。**桌**显示进度并保留就绪前输入 |
| 全局配置、更新和主题 | `main.ts:1995,2679` 全局配置监视在两者均有，主题监视、启动更新与变更日志入口另行判断 | **直**，沿用全局监听。**改**，公开主题和生效通知。**桌**负责配套产品升级、重启提示与外观 |
| 权限、工具意图、任务耗时预估 | `settingsApproval` 只给 TUI。`sdk.ts:intentTracingActive` 未配置时跟随宿主类型。`task/completion-probe.ts:47` 还判断顶层交互宿主 | **直**，可显式设置工具意图。**改**，接入配置变更确认和任务估算准入，显示附加调用成本。以实际工具声明、拒绝后文件不变、估算请求次数验收 |
| 富媒体、等待、电脑操作 | `tuiTranscript` 影响 `sdk.ts:5160` 提示能力、`tools/wait.ts` 等待结束轮次、`tools/computer/supervisor.ts` 部分敏感确认 | **改**，区分可渲染格式、可等待、可安全答复三件事，逐项接回。不能把布尔值强设为真。**桌**验证图文、控制权提示与拒绝 |
| 后台和终端 | backgroundLifecycle 为 externalHost，`main.ts:1978` 强制服务持久，rpc-ui 设置 PI_NO_PTY。`waitShellJobs` 的启动条件也排除协议模式 | **改**，复用原服务所有权和退出策略，提供交互终端输入、尺寸、状态和关闭。**桌**处理焦点、绘制和断连。以后台任务在切换、结束、退出时的真实结果为准 |
| 代理通信、其他终端 | 两种模式均绑定 Agent Mesh。`modes/warp-events.ts` 的 Warp 桥有独立的交互入口。`system-prompt.ts:995` 等待告警通道不同 | **直**，保留原通信。**改**，缺少的运行告警按来源投影。**桌**映射终端通知、外部应用和系统整合，不能承诺在任意终端宿主启用 Warp |
| 生命周期钩子 | `modes/runtime-init.ts` 有非交互扩展初始化。`modes/controllers/extension-ui-controller.ts` 另绑定模式、审阅和交互上下文 | **改**，对齐 session_start、模式变化、视图切换、关闭前拦截和异常清理。相同钩子只发一次。**桌**显示拒绝与正常退出 |

## 2. 模式不是五个独立开关

已有 `ExtensionSessionModes.getState/set`、`SessionModeRequest`、`SessionModeResult`、`mode_changed`。这些是**进程内契约**。`InteractiveMode:918–921,3340–3553` 持有实际实现，`AgentSession` 默认给出的部分审阅方法是空操作。不能只在 rpc-mode.ts 新增 case 然后调用未绑定的上下文。优先让两个入口调用原有判断，保留已经存在的 busy、conflict、disabled、invalid_request、重复操作不变以及不同入口的交互差异。扩展权限和本地操作者授权要分别判断。

| 功能 | 直接复用 | 需要改 OMP 的位置及桌面职责 | 关键反例 |
|---|---|---|---|
| 进入计划、带首条输入、退出、默认开启 | 原生计划状态、草案保护、工具和模式日志 | **改** `#enterPlanMode/#exitPlanMode/#tearDownPlanMode`、`handlePlanModeCommand`、`#applyPlanModeDefault`，接回临时模型与思考档、运行中延迟切模、非 MCP 工具恢复和中断。**桌**显示草案和临时选择 | 同名扩展 Write 不得绕过保护，退出恢复原工具，技能、图文首条只送一次 |
| 提案、重开审阅、编辑、批注、另存 | `session.preparePlanForReview`、`plan-mode/*`、`plan-review-model.ts` | **改** `openPlanReview`、`handlePlanApproval`、`getPendingPlanReview` 与 `resolvePlanReview`，公开审阅 ID、选项、档位、可用原因与结束事件。读写、外部改稿、注释用原路径。**桌**承接面板、文件选择、外部编辑器 | 两端同时答、旧审阅作废、保存后仍可审、取消不执行。不能用普通 select 覆盖整个审阅 |
| 批准后执行 | 现有选择 execute、compact、keep、refine、save，原生 `#approvePlan` | **改** `#planKeepContextChoice` 随执行模型重算，原生一次性完成上下文处理、审批引用、持久化与后续派发。**桌**只回传选择、角色和反馈 | 保留超窗被拒、反馈空白被拒、压缩取消或失败、未开始执行、重复点击 |
| 目标创建、查询、暂停、继续、放弃 | **直** `RpcGoalController` 和 `GoalRuntime`。普通会话可创建并设初始预算 | **改** `handleGoalModeCommand`、`#replaceGoalFromObjective`、`#handleGoalBudgetCommand`、`handleGuidedGoalCommand`，补替换、变更与取消预算、引导访谈和附件。**桌**展示目标详情及计费 | 活跃与暂停目标不可被第二次 create 悄悄覆盖。切模式、达到预算和终止后不复活 |
| 目标自动续轮 | **直**，启用 `goal.continuationModes` 的 rpc 项后已有驱动、停止和进度判断 | **改**，默认仅 interactive。TUI `#goalContinuationReady/#scheduleGoalContinuation` 还看草稿、待投递、循环、输入窗口及 800 ms 延迟，RPC 按生命周期判断。为严格同感提供编辑占用事实，原生决定何时续轮，禁止保留两条驱动 | 新草稿、无工具进展、显式停止、切回原分支、进程重启暂停各测试一次 |
| Vibe | 已有 `VibeSessionRegistry`、工具和结果自投递 | **改** `handleVibeModeCommand`、`#enterVibeMode/#exitVibeMode`、`#quiesceVibeForSessionSwitch`，复用只读主控、fast/good、持续子会话与所有者。**桌**展示工作墙 | 旧会话的工作者不能控制，等待和异步结果不重复，失败后不残留错误工具 |
| 精准 | 已有 `session.setPreciseModeState` 与原生复核 | **改** `handlePreciseModeCommand`、`#enterPreciseMode/#exitPreciseMode`，恢复原生纠偏、条件和上限。**桌**呈现进度 | 未通过时按原规则纠正，达到上限停止，技能和手工退出不多发一轮 |
| 循环 | `modes/loop-limit.ts`、`loop-condition.ts`、`#loopIteration` | **改**，复用次数、时长、条件、替换、暂停、重新捕获、普通/压缩/重置、错误与中止。**桌**报告草稿占用、提供停止键 | Esc 暂停与彻底退出分开，切换时不残留条件进程，Vibe 与 reset 的冲突由原生判定 |
| 全局暂停 | 进程内 `agentPauseGate` | **改**，返回实际可暂停的对象和仍运行工作，恢复和关闭释放。**桌**明确影响哪个进程 | 暂停、终止、继续生成和暂停目标四种动作不互换 |
| 定时提示 | `session/scheduled-prompts.ts`、`AgentSession.scheduledPrompts` 的持久化和投递 | **改** `InteractiveMode.#runScheduledPrompts` 才启动调度，接回启动、关闭、时长、指定时间、额度重置、列表和取消。**桌**本地时区与倒计时。原会话需要常驻时不能自行收进程 | busy 重试、跨会话切换、取消撞到期、退回、重启恢复。离线守护和跨崩溃恰好一次没有原生保证 |
| 模式恢复、冲突、扩展 | 已有模式日志、`buildSessionContext` 和 RPC 目标恢复 | **改** `#reconcileModeFromSession`、`#planSessionModeTransition`、`#holdModeChanges`。恢复终态后再通知，不自建全局互斥表。**桌**看到拒绝显示原因 | 计划、目标、暂停目标、Vibe、精准、循环分别跨切换及重启。按原生判断能否共存，不能假定五者全互斥 |

## 3. 一次会话里的其他完整流程

| 场景 | 直用或原有依托 | 需改 OMP 及桌面交付 |
|---|---|---|
| 启动参数和切目录 | `main.ts`、`cli/args.ts`、`cli/flag-tables.ts` 支持 profile、配置覆盖、模型与角色、思考、服务层级、工具与审批、扩展/技能/规则、工作区、费用上限、外部会话导入 | **桌**以结构化选择建立启动上下文，路径来自本地授权。**改**，RPC 不接受 CLI 的 @file 参数，初始富文本按原生提交路径接。`--plan` 指角色模型，不能当作进入计划。`--goal`、`--restore` 在 `cli/args.ts:81–105` 要求交互终端，另接启动目标和 `task/restore.ts`，不可靠拼参数 |
| 新建、继续、恢复、图谱、改名、归档、删除、跨目录 | 已有原生树、标签、分支、快照、模型恢复和租约。TUI 的选择器、`SessionManager` 与 `cli/session-picker.tsx` 已能查询候选 | **改**，补跨会话目录和检索、恢复运行中子代理、选择器动作及影响确认。**桌**负责多窗口、项目范围和结果浏览，不另建会话库。验证当前会话删除、重名、取消、切走再回来、外部文件变化、同一会话不双写 |
| 重新编辑、回退、分叉和迁移 | `branch`、`fork`、`navigate_tree`、`/move`、`/wt` 各有不同作用。TUI 的提交前撤销与持久分支分开 | **改**，补齐富文本、媒体、引用、树选择和 TUI 携带在途工作分叉语义，沿用迁移钩子及撤销规则。**桌**只恢复编辑器和选择位置。测试未落盘消息、已落盘消息、未提交文件、活动作业与旧叶不变 |
| 输入、路由、撤回、魔法词 | `modes/controllers/input-controller.ts`、`session/agent-session.ts`、`modes/rpc/rpc-mode.ts:dispatchOrderedUserInput` | **改**，对齐 masked 输入、来源、工具前缀、技能与富文本、附件位置、补全、预处理期间取消和未开始消息恢复。`emitInput` 的 source 区分 interactive 与 rpc，不能假定第三方钩子相同。**桌**负责 IME、编辑、图标与授权。详见[输入表](../../interaction.md) |
| 压缩、交接、预走模型与自动规划 | **直**，`compact`、`handoff`、`session/prewalk.ts`、`main.ts` 的 prewalk 和 plan-yolo 选项可复用 | **改**，补齐交互预览、阻塞原因、取消与结果。自动 plan-yolo 不等于人工审批。验证预走触发前后模型、上下文来源、降级、无可用目标模型、手工切换、仅触发一次 |
| 规则、记忆、技能和顾问 | `session` 的规则注入、`autolearn/controller.ts`、记忆后端、顾问事件与交互命令，具体受设置及能力约束 | **改**，补记忆检查与管理、顾问原生配置、复核投影和历史、终止与补审语义。**桌**标明额外调用、数据范围、取消与更新。验证禁用、临时层覆盖、工作区切换与主轮完成后还有补审 |
| 旁问、分支话题、反馈成规则、清理任务 | **直**，`rpc-btw.ts` 一次一个旁问，按 recordId 追问，可请求 inject 建议，话题与 TUI 共用历史 | **改**，补图片、原话题分支、注入确认，复用 `BtwController`、`TanCommandController`、`OmfgController` 和 `CleanseCommandController` 的各自流程。**桌**保留焦点/便笺/历史筛选。取消某条不得停止主轮 |
| 服务、后台 Shell、进程残留和工作树 | **直**，可用条件下原生启动并读结果。服务管理与执行终端分开 | **改**，`o2ctl/services.ts:21–27` 对管理与启动有不同门槛，`session/leftover-processes.ts` 只在交互宿主扫描和收尾。`exec/shell-job-controller.ts:259`、`task/executor.ts:6523` 的等待与清理不同。**桌**明确列出归属与结束影响，分别验证切会话、关闭、退出、孤儿和有限写入任务 |
| 任务、团队和接管 | **直**，RPC 订阅、历史、单停与指导已有部分。TUI 还含 `registry/*`、`modes/agent-hub-runtime.ts`、`task/restore.ts` | **改**，按原生状态开放聚焦、控制、重启后找回、子会话切模与归属。**桌**实现树、活动和详情。测试旧 ID、消息延迟、父代理退出及多层子代理，见[工具册](tools.md) |
| 远程、分享、协作、来宾、直播与录制 | **直**，部分共享命令、`live_*`、`dictation_*` 各有专门用途 | **改**，复用 `collab/*`、`stream/*`、`modes/controllers/live-command-controller.ts`。协作权限、会话切换、失败恢复、流式广播、屏幕录制、实时语音是不同协议。**桌**处理分享同意、私密链接、录制提示与设备。原终端录制缺终端帧时不能宣称格式等价 |
| 下载、安装、技能描述优化与进度 | `downloads/activity.ts`、`InteractiveMode:1841` 和 HUD 订阅 | **改**，把进度、来源、完成及失败送给宿主，禁用配置不触发额外工作。**桌**显示进度并可查看原错误 |
| 启动信任和宿主能力 | `session/client-bridge.ts` 为 ACP 的文件、终端与权限接口，标准 RPC 没有对应整套接线。`extensibility/extensions/runner.ts:2203` 的 isProjectTrusted 恒真 | **改**，需要时复用已有宿主交互入口，不能以该函数判定用户已授权。**桌**明确工作区和扩展加载信任，严格控制对本机文件、终端、浏览器与系统操作的访问 |

## 4. 内置注册表外仍能由用户触发的功能

在 [自带命令加载器](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/extensibility/custom-commands/loader.ts) 中还有三条。它们优先级低，用户或项目可以覆盖。全新配置实测返回下列三条及另两条动态来源，不能算进 96 个内建主名。

| 来源与动作 | 直 | 改及桌 |
|---|---|---|
| `/green` | `bundled/ci-green/index.ts` 读取分支、标签、远端并形成原提示。用当前注册的自定义命令提交 | **桌**给出来源和实际结果，别自己循环检查 CI。核无标签、无远端和被覆盖 |
| `/review` | `bundled/review/index.ts` 可解析仓库路径、代码托管引用和附加要求，已有选择、通知和编辑对话 | **改**，确认有无 UI 的不同路径，完整搜索、工作区/分支/提交/拉取请求与自定义说明选择沿用原流程。**桌**按结构呈现，取消不触发评审 |
| `/annotate` | `bundled/annotate/api.ts` 的 submit 能消费已定位批注，属于原生内部能力，无现成 RPC 命令 | **改**，open 对非 TUI 明拒，`fullscreen.ts` 依赖 ui.custom。保留冻结差异、最新回复、会话、文件、自定义文本、草稿恢复、摘要、外部编辑器及反馈回填。**桌**负责选区与批注交互，不重算原位置 |
| `/autoresearch` | `autoresearch/index.ts` 注册命令、实验工具和快捷键，启用时模型可调用 | **改**，提供状态与仪表盘或复用原视图。**桌**图表、选择、折叠与全屏。详见[独立应用](apps.md) |
| `/init` | 原生文件命令，隔离环境发现。优先级与内容取当前 OMP 注册结果 | **桌**展示来源并走原 prompt，避免重复展开。若还要交互参数补全则**改**原生补全接口 |

以上原生复用入口均是设计核查。需要改变执行条件之处先用同一上下文写行为规格，不能把函数存在当成无界面已可调用。

## 5. 只转发会话事件还会漏掉哪些宿主回调

以下均需在 Fork 复用交互宿主已经做出的决定。对话请求可沿用结构化 UI 传输，普通推送按来源区分。不能把监听器全部装两遍。

| 触发处 | 当前差距、复用路径和桌面验收 |
|---|---|
| `InteractiveMode:1798–1818` 运行中 MCP 授权 | 原宿主挂 `setAuthHandler`，用 `session.waitForUser` 包住授权挑战，对每个服务的相同警告去重。**改**，连接与重连均接入，授权中止回到原调用。**桌**，分辨服务和工作区。不能把一次 `/mcp reauth` 文本回复视作持续处理挑战 |
| `InteractiveMode:1820–1841` 后台进度 | LSP 启动、MCP 连接、判断批次和下载走事件总线或活动监听。**改**，补各自的初值、阶段、失败和清除，保留安静启动的过滤。**桌**，多任务并存时按来源、实例分开，不从答复文本推断进度 |
| `InteractiveMode:2554–2566` 配置地址 | `cfg://` 写入经 `setCfgApprovalHost`，区分有时限的答复和等待用户，应用后走 `handleSettingChange`。**改**，与设置面板共用作用域、审批和副作用。**桌**，展示变更和影响范围，验证拒绝、超时、切会话及仅一次写入。工具调用审批不能替代此确认 |
| `selector-controller.ts:1830–1844` 树内重新作答 | **直**，普通 `navigate_tree`。**改**，开放 `keepPart`，接回 `reopenAsk`、原表单和 `reanswerAskResult` 续步，现有 `rpc-mode.ts:2641` 会明确拒绝。**桌**，支持部分保留和重新作答，取消时核对叶节点、工具结果及草稿 |
| `InteractiveMode` 的持久化通知、图像写入、链接、标题、额度重置 | 已有消息和部分会话更新。**改**，补持久化失败、资源定位、当前链接能力和额度生命周期。**桌**，渲染离线可读图片、警告、标题和庆祝效果，链接过期后不能操作旧实例 |
| `InteractiveMode` 的 `onFrame`、`SessionRecorder` 及关闭流程 | **改**，原版录制和画面广播要有绘制帧生产者，单独共享消息不够。**桌**，显式区分屏幕内容、消息分享和实时语音，停播、退出、异常恢复均须确认最终文件和观众连接状态。见[独立应用](apps.md) |
