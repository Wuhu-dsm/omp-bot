# 工具、审批、扩展与多代理交互

> 归档说明：本文件保留 OMP `v19.8.2` 早期调研快照，仅供追溯历史边界。当前版本能力与状态以 [capabilities.md](../../capabilities.md) 与 [acceptance.md](../../native-selection/acceptance.md) 为准。

范围为 [OMP v19.8.2 的 coding-agent 源码](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src)。下文路径相对该目录，`../test` 指同包测试。本文是源码核查与验收设计，未运行文中场景。

**判定单位是用户能完成的操作。** “直”指已有 RPC 入口或模型在同一 OMP 会话内调用原生工具。“改”指等价交互需要修改 OMP。“桌”指窗口、输入、设备或呈现工作。多项并列时分别描述哪一段能复用。受模型、账号、工作区、平台、设置、子代理深度、模式影响的能力，只在对应 TUI 条件成立时比较。能被模型调用不意味着人可以在桌面按钮上直接执行该工具。

## 1. 先验证实际可见的能力

1. 按 `main.ts:1749–1758,1946,2231–2239,2686–2694`，优先验证 `--mode rpc-ui`。它给工具注入交互上下文，`--mode rpc` 只开扩展对话并不能证明工具有 UI。`--no-ui` 禁用扩展界面，工具交互另算。不能用 `--no-tools` 加名单模拟全功能 TUI，受限模式会关闭自动发现、MCP、特殊工具、Eval 前奏等。
2. 先接收 UI 请求再等初始化完成。扩展可在 `session_start` 中等待选择。通过 `get_state.dumpTools` 看当前模型收到的工具定义，用 `prompt` 提交 `/tools` 核对活动、未激活及挂载工具。前者缺少完整来源和开关原因，后者给出文本。做原生工具目录时在 OMP 公开 `session/session-tools.ts` 的实际展示结果和变更，包含规范名、模型调用名、来源、挂载位置及状态。桌面不从文件名推测。
3. 以 `tools/builtin-names.ts` 的 30 个常规名、4 个隐藏名，`tools/special-tools.ts` 的 4 个特殊名核对。再查 `tools/registry.ts:640–677,723–932,1009–1041` 的工厂与准入、`sdk.ts` 的动态注册。旧名 `search` 归入 `grep`。同一能力可能被扩展替换、作为 Bash 命令挂载，或通过 Eval 命名空间暴露。不能把表中数量当作每轮的模型工具数。

## 2. 常规工具全表

调用和返回由 OMP 承担。下表“桌”列也给出最小对照用例。需新增的业务操作仅限“改”列所述情形。依据为 `tools/registry.ts` 的同名工厂、`tools/` 下实现与 `ui/tools/` 同名展示器，例外入口列在表内。

| 工具 | 直用范围及改动条件 | 桌面展示与验收 |
|---|---|---|
| `read` | 直。文件、目录、网络、压缩包、数据库、PDF、二进制及内部地址由原生路径分发。改。用户独立打开受管资源时补只读查询 | 文件位置、摘要、行号、媒体和截断引用，复核读到的版本 |
| `bash` | 直。模型命令、持续 shell 状态、嵌套命令。人发命令另有 RPC `bash`、`abort_bash`。改。交互 PTY、后台作业详情见第 6 节 | 命令进度、输出、退出码、截断、取消，区分工具和用户输入 |
| `edit` | 直。`edit/index.ts` 决定格式、冲突与写入，含原生补丁呈现 | 文件差异、冲突和失败位置，取消后核对磁盘 |
| `ast_grep` | 直。受结构查询开关控制 | 匹配范围、上下文和无结果 |
| `ast_edit` | 直。受结构编辑开关控制 | 变更预览、应用结果和部分失败 |
| `ask` | 直。用 `rpc-ui` 接整张表单。改。完整超时、协作和拒绝语义见第 4 节 | 表单、卡片、撤销和并发交互 |
| `debug` | 直。OMP 调试适配器协议会话，不保证所有平台有适配器 | 断点、栈、变量、继续与结束 |
| `eval` | 直。JS、Python 内核、原生桥接和前奏。改。电脑授权及后台状态见下文 | 代码、日志、进度、图像及子调用归属 |
| `github` | 直。`tools/gh.ts`，由配置和外部凭据决定可用性 | 仓库、议题、拉取请求、差异、流水线状态和错误 |
| `gitlab` | 直。`tools/gl.ts` | 项目、合并请求、差异、流水线与账号失败 |
| `glob` | 直。文件匹配由原生实现 | 结果、根目录、数量和截断 |
| `grep` | 直。文本搜索与过滤 | 分组、行号、命中和无结果 |
| `find` | 直。`tools/jfind/index.ts`，自动模式依赖评判模型探测 | 语义结果、不可用状态和模型变更后重查 |
| `lsp` | 直。`lsp/tool.ts`，受语言服务与工具开关限制 | 定义、引用、诊断、重命名回执和服务缺失 |
| `checkpoint` | 直。`tools/checkpoint.ts`，与 rewind 成对准入 | 检查点及定位，核对上下文 |
| `rewind` | 直。沿用会话回退规则 | 恢复后的会话路径和消息，不假设能回滚任意磁盘更改 |
| `context_notes` | 直。开启实验上下文管理时读取或替换笔记 | 读回结果与续会话一致 |
| `new_context` | 直。申请在当前轮后切换上下文 | 等原生结果后更新视图，不提前清屏 |
| `security_scan` | 直。沿用原生功能开关、预检和确认 | 用户可见状态、取消和已批准结果 |
| `task` | 直。`task/index.ts` 派发，RPC 提供活动代理观察、单停和插话。改。完整代理中心见第 5 节 | 父子树、进度、消息、产物和取消 |
| `wait` | 直。等待任务、服务和消息。改。TUI 的等待提示、结束与唤醒条件有差异 | 显示等待原因及恢复，勿把每次循环结束都视为完成 |
| `todo` | 直。原生工具、`get_state.todoPhases`、`set_todos`，检查 prewalk 和结构化输出对名单的影响 | 阶段、任务和完成状态，重开核对 |
| `web_search` | 直。`web/search/index.ts` | 来源、链接、搜索阶段、失败和取消 |
| `write` | 直。文件生成、替换、内部地址写入。改。`cfg://` 写入需单独交互能力 | 生成中和写入完成分开，展示最终变更 |
| `memory_edit` | 直。依赖 mnemopi 后端 | 修改、遗忘、失败后回读 |
| `retain` | 直。依赖 hindsight 或 mnemopi | 存储回执与来源 |
| `recall` | 直。同上 | 召回列表、引用和空结果 |
| `reflect` | 直。同上 | 合成答案和失败状态 |
| `learn` | 直。自动学习启用且后端支持，含 local，检查任务深度 | 学习结果、持久化位置和开关 |
| `manage_skill` | 直。受自动学习与任务范围控制 | 技能创建、更新、删除后重新发现 |

## 3. 其他工具、命名空间与地址

| 名称与入口 | 原生能力、缺口和桌面职责 |
|---|---|
| 隐藏 `yield`、`think` | 直。前者按输出约束返回结构化结果，后者依赖外部思考。桌面区分中间思考、结果与终止。以实际工厂选择为准 |
| 隐藏 `goal`、`video_read` | 直。目标工具由目标模式决定，视频由原生视频能力判断。改。目标的引导、预算等完整操作要接回模式流程。桌面呈现状态、媒体与失败 |
| 特殊 `resolve`、`reject` | 直。`tools/resolve.ts` 对有延迟执行能力的工具应用或丢弃待定动作。桌面呈现预览与最终回执，区分模型决定和用户审批 |
| 特殊 `propose` | 改。`specialToolCommands` 需要计划提案处理器，原生 RPC 没有完整计划审阅。复用 OMP 的提案、等待裁决、批注和执行顺序。桌面只提交选择 |
| 特殊 `report_issue` | 直。Auto-QA 开启时按已有授权处理。改。`modes/interactive-mode.ts` 注入 `setAutoQaConsentHandler`，RPC 缺同等首次征询。桌面展示实际报告和未来授权范围，关闭不视为同意 |
| 动态 `generate_image`、`tts` | 直。`sdk.ts:4549–4554` 注册，受设置、显式选择及供应商影响。桌面显示产物、播放和另存，校验来源 |
| `vibe_spawn`、`vibe_send`、`vibe_wait`、`vibe_kill`、`vibe_list` | 改。`tools/vibe.ts`、`AgentSession.activateVibeTools` 已有模式内执行。RPC 要接入模式进入、退出、恢复、工具集保护和冲突限制。桌面展示成员、对话与状态 |
| `init_experiment`、`run_experiment`、`log_experiment`、`update_notes` | 直。`autoresearch/index.ts` 内建扩展启用后使用原实验与记录流程。改。`autoresearch/dashboard.tsx` 使用工厂 Widget 和 `ui.custom`，须输出面板数据或复用原生渲染。桌面呈现指标、基线和回退结果 |
| `advise`、顾问受准入的其他工具 | 直。`session/session-advisors.ts` 创建顾问专属工具，`sdk.ts` 创建授权目录。改。完整审阅状态、工具来源与只读记录需要显式查询。不能把顾问当普通可写子代理 |
| Eval 的 `browser`、`computer` | 直。由 `sdk.ts:3242–3281` 按会话设置接入，浏览器会话、附着、下载与截图由 OMP 处理。改。电脑敏感操作见第 4 节。桌面提供系统授权、接管提示、图像与下载目标 |
| Eval 的 `ratchet`、`archive`、`commit`、`dsm` | 直。分别复用原生阶段核准、归档、选择性提交及已配置后端的能力。`ratchet/prelude-definition.ts` 明确要求批准、修订或中止。桌面呈现预览、授权、进度和回执 |
| Eval 的桥接及 MCP 命名空间 | 直。`eval/*-bridge.ts` 处理 agent、workpool、shell、write、判断、预算、补全、句柄等内核交互。启用后动态绑定 MCP。改。嵌套批次缺少机器可读归属时从 OMP 派发点补发，桌面不解析脚本文本来猜 |
| 动态扩展、自定义工具、MCP、模型专用别名 | 直。`sdk.ts:4452–4536` 合并来源、去重、包装、接管或替换同名实现。桌面显示当轮真实来源，旧名、别名及服务端工具不可重复计数 |

### 21 个原生内部地址与主机桥

`internal-urls/router.ts:105–129` 登记以下处理器。原生工具在其允许的读写范围内直接使用。桌面预览若需要脱离模型单独读取，须在 OMP 暴露同会话的只读解析入口，遵守原生作用域和脱敏，不能将 URL 直接当本地文件路径。

- 知识和配置有 `skill://`、`rule://`、`memory://`、`cfg://`、`omp://`、`help://`。其中 `internal-urls/cfg-protocol.ts:373–401` 拒绝没有 `settingsApproval` 权限的写入。RPC 要接入顶层会话逐次设置审批，保留子代理和非交互调用的拒绝逻辑。
- 会话和产物有 `agent://`、`history://`、`session://`、`local://`、`attachment://`、`proc://`、`conflict://`。区分最终产物、历史与运行中状态，预览不得消费异步交付。
- 外部资源有 `ssh://`、`security://`、`vault://`、`issue://`、`pr://`、`mr://`、`git://`、`mcp://`。沿用每个处理器的授权和可见范围，凭据与原始会话对象不下发到页面。
- 桌面专有能力已有 `set_host_tools` 对应 `host_tool_call`、`host_tool_update`、`host_tool_result`、`host_tool_cancel`，以及 `set_host_uri_schemes` 对应 `host_uri_request`、`host_uri_result`、`host_uri_cancel`。见 `modes/rpc/host-tools.ts`、`host-uris.ts`。只为实际桌面能力注册。主机 URI 桥处理 OMP 向宿主发起的请求，不能反用于任意读取 OMP 内部地址。

## 4. 审批、提问、表单

| 操作 | 原生 RPC 可复用 | 为 TUI 等价需要改 OMP | 桌面职责与验收 |
|---|---|---|---|
| 工具准入与批准 | `extensibility/extensions/wrapper.ts`、`tools/approval.ts` 负责策略、受限目录、单次或记忆授权与结算。RPC 无 `approve` 时原生回退到 `select`，携带 `approval` 标识，可带 `toolCallId`、`parentToolCallId` | 恢复完整的精简与展开说明、命令、会话和目标范围、可记忆选项。由 OMP 发稳定选择标识，避免桌面解析英文标签推断权限。当前已经能回送实际选项 | 展示发起方和父调用，严格模式按键、刚出现时防误按、详情展开。中文显示与原值分开。并行同名调用仅结算目标请求 |
| 等待审批时插话 | 有原生插话和队列事件 | `modes/controllers/extension-ui-controller.ts:622–681` 的 `showCollabAwareApproval` 在新插话入队时拒绝等待的调用并调整投递顺序。把这一段原流程接给 RPC，不能由窗口分别发拒绝和插话拼接 | 审批仍在排队、刚显示、刚选择时各插话一次，核对工具是否执行和模型收到的顺序 |
| 嵌套请求、撤销与超时 | `extension_ui_request` 按 `id` 对应 `extension_ui_response`，`method=cancel` 用 `targetId` 关闭。可在启动期间应答 | RPC 的 `requestRpcDialog` 在请求阶段计时。TUI 的 `timeoutStartsOnPresentation` 从呈现开始。需要原生呈现、活动和计时恢复语义，避免后台排队消耗交互时间 | 分开显示多个待答请求，取消、切会话、断开后丢弃迟到结果。超时不自行授予权限 |
| 结构化问题 | `set_ask_dialog` 开启扩展 `askDialog`，一次传所有问题。OMP 校验问题顺序、ID、单选、多选、自由输入和推荐项 | 仅在完整还原对话时序和协作时需要改动。不要将此开关当作 HTML 表单开关 | 本地维护尚未提交答案。对比取消、超时、含重复选项的无效答案 |
| 工具 `ask` 的 HTML 表单 | `method=form` 无需开启上述选项。`tools/html-form/parse.ts`、`data.ts` 与 `requestRpcFormDialog` 解析并校验。超出当前帧能力直接报错 | 优先复用同版解析结果。若 UI 无法加载解析模块，OMP 直接输出字段、展示块及约束。补齐用户输入后重置计时、到期时按 TUI 当前值而非 RPC 默认值处理的差异 | 单选、复选、下拉、其他、禁用、隐藏同名、文本、数值、必填、范围、分组、多行、默认值、表格、列表、代码、图片、SVG、Mermaid、`booldeck` 左右决策及跳过。按结构渲染，拒绝执行表单脚本，媒体走授权 |
| MCP 表单 | `mcp/elicitation.ts` 已将询问转成表单，普通表单可提交或取消 | RPC 缺 `declinableFormDialog`，补独立拒绝操作，区分用户拒绝、关窗取消、合法提交和纠错 | 表明服务器来源，验收三种结果和校验失败后保留原填内容 |
| 电脑控制 | 原生 Eval 准入和只读检查可用，需设备和环境支持 | `tools/computer/supervisor.ts:294–306,474–510` 要求本地交互，`tuiTranscript` 对 RPC 为假。即使 `confirm` 可用也不能处理部分敏感操作和供应商确认。需单独设计可信本地确认与中断入口，复用原生授权、期限和撤销。不能简单改开关冒充 TUI | 保留操作系统授权、可信本机提示、主动停止和焦点交还。验收超时、拒绝、撤销及远程来宾无权限 |
| 协作来宾 | 单一 RPC 客户端的应答可用 | `ExtensionUIController` 的本机和来宾并行征询包括选择、批准、编辑、问题和表单。复用先答结算、取消另一方和来宾掉线时保留本地交互的逻辑，按原生协作权限过滤 | 区分本人和来宾，验收只读来宾、同时答复、断线与重新进入，不能显示第二个有效答复入口 |

`tools/approval.ts`、`tools/approval-cache.ts`、`tools/approval-targets.ts` 是权限判断依据。按 `always-ask`、`always-ask-cached`、`write`、`yolo`、用户规则及强制安全确认分别验证，不将普通工具的免询问策略扩展到额外确认。密码输入使用 `input.secret`，不进入聊天或诊断。OAuth 的 `login` 有独立限制，不因支持密码框就认为能完成所有供应商流程。

## 5. 子代理、顾问、协作与代理中心

对照 [Agent Hub 功能清单](https://github.com/can1357/oh-my-pi/blob/v19.8.2/docs/agent-hub.md)、`modes/agent-hub-runtime.ts`、`modes/view-model/overlays/agent-hub*.ts` 以及 `modes/rpc/rpc-subagents.ts`。

| 操作 | 结论与原生复用点 | 桌面验收 |
|---|---|---|
| 派发、并行、隔离、前台与后台 | 直。由 `task/index.ts`、`task/executor.ts`、`task/structured-subagent.ts`、`eval/workpool-bridge.ts` 负责。保留角色、每次选模、深度、工作树与父调用策略。子代理默认无 UI，父任务批准和用户规则仍有效，见 `task/executor.ts:1537–1539,6112` | 同轮并行、嵌套、失败、重试、部分取消和工作树产物。独立逐子工具弹窗属于产品变化 |
| 活动代理发现与观察 | 直。`get_subagents` 查询，`set_subagent_subscription` 选 `off`、`progress`、`events`。默认关闭推送仍追踪快照。接 `subagent_lifecycle`、`subagent_progress` 和最高级的 `subagent_event` | 先订阅再对齐快照，父调用、来源、实时意图、进度及错误以原生字段为准。折叠、展开、隐藏置顶条及实时预览在桌面 |
| 活动实例消息和停止 | 直。`steer_subagent` 经子会话 `prompt` 处理，`cancel_subagent` 走 `AgentLifecycleManager.release` 和终止。要求同根且运行中，取消失效对象可回 `false` | 发往正确实例，主会话无该用户消息。单停不影响同级代理，子树按原生清理 |
| 查看记录 | 直。`get_subagent_messages` 对已知 ID 或记录文件按 `fromByte` 读完整条目。终态移出活动快照后，部分记录引用仅在有限缓存中保留 | 增量查看、文件尚未写完和切会话，不能把活动快照当持久名册 |
| 完整名册、停驻、复活、闲时发送 | 改。桥接 `createAgentHubRuntime`、`registerPersistedSubagents`、`AgentRegistry`、`AgentLifecycleManager` 和现有焦点切换路径。恢复停驻、已杀死标记、层级、空闲实例、唤起后发送、普通用户与来宾差异 | 返回主会话、点击精确跳转、杀死后重开再复活、父子层级与产物不串。桌面不新建第二个子会话代替复活 |
| 检查器、活动、IRC 消息 | 改。用 `modes/view-model/overlays/agent-activity.ts`、`agent-transcript-viewer.ts` 和 `IrcBus` 补活跃及历史状态、消息、未读、工具参数、模型、重试、费用、上下文、输出和补丁路径 | 列表、树、筛选、活动跳转、按代理及子树过滤、自动跟随、新增活动提示。未知指标留空 |
| 定义与配置 | 改。`/agents` 是定义中心，由 `modes/agents-hub-deps.ts` 等提供发现、启用、模型、prewalk 和顾问配置。不要映射到 `get_subagents` | 设置变更、重新发现、作用范围与下次派发一致 |
| 顾问与只读记录 | 直。`/advisor` 的开关、状态和历史文本，以及 `advisor_cost_changed`、`advisor_yielded`、`advisor_catchup_start/end` 和会话消息。改。交互配置、检查器、只读历史和等待复核状态经原生只读投影提供 | 多顾问并发、追赶、只读记录可查看，不可发送、复活、杀死或复制给来宾 |
| 协作主机和访客 | 改。复用 `collab/controller.ts`、`host.ts`、`guest.ts` 维护邀请、权限、同步、连接和远程操作。按原生控制面暴露状态，复用访客观察和允许的代理操作 | 显示角色和连接、邀请链接交给系统分享，退出后撤销操作入口。访客无本机目录访问能力 |

## 6. 异步作业、终端与服务

| 功能 | 直用与缺口 | 桌面职责与验收 |
|---|---|---|
| 当前会话后台作业 | 直。通过 `prompt` 调 `/jobs`、`/jobs full`、`/jobs kill <id>` 或 `all`，复用 `slash-commands/builtin-session.ts`，得到文本。改。结构化目录及操作结果复用 `AgentSession.getAsyncJobSnapshot`、`cancelAsyncJob` 与 `async/job-control.ts` | 区分运行、完成、失败、取消。按所属会话确认单停和全停，不能把命令被接纳当作作业已结束 |
| 跨代理作业面板与状态条 | 改。复用 `modes/interactive-mode.ts` 的 `#jobsSheetSessions`、作业订阅、`getRunningJobWidgets` 和 `ui/overlays/pickers/jobs-panel.tsx` 的源数据。补父子树、运行意图、耗时、日志尾、输出及文件管线、执行轨迹、退出码、进度组件 | 选择任务、切换输出源、滚动、收起、跳转，检查隐藏时继续运行，查看不消费交付 |
| 等待、暂停和唤醒 | 直。`session/loop-end-wire.ts` 将暂停也编码为 `agent_end`，看 `isTerminal`、`yielded`、`awaitingAsyncWork`、`prompt_result.sessionSettled` 和 `session_settled`。改。RPC 的 `externalHost` 与 TUI 的 `interactive` 对等待和投递有差异，`tools/wait.ts:452,965,982` 还读 `tuiTranscript`。须在 OMP 内对齐实际任务和消息驱动逻辑 | 等待后台 Bash、Eval、子代理、来信、服务与主动中止，核对一次恢复和最终记录。窗口不猜测续轮 |
| 用户普通命令 | 直。`bash` 可选 `excludeFromContext`，配 `abort_bash`。不等同于交互终端 | 显示执行和退出，区分写入会话与排除上下文 |
| 模型交互式 Bash | 改。`main.ts:1946` 对 rpc-ui 强制 `PI_NO_PTY=1`。`tools/bash-pty-selection.ts` 与 `tools/bash-interactive.ts` 还依赖原生 UI 和 `custom`。将原 PTY 生命周期接入可协商的远端输入、尺寸、输出、等待输入、取消与退出。沿用 OMP 的超时和清理，不直接去掉开关 | 按终端实例绑定按键、粘贴、缩放、应用光标键、重绘、隐藏再打开和强停。核对图形输出、退出码以及结束后输入被拒绝 |
| 扩展请求打开外部终端 | 改。`openTerminal` 需复用 `subprocess/terminal-launch.ts` 的请求及结果语义。桌面自有独立终端不需要模型工具入口 | 系统终端、多路复用分组、窗口权限及不支持时的回执 |
| 命名服务和受管进程 | 直。在允许配置下，原生 Bash 能命名启动、等待就绪并通过 `proc://` 读取。改。`o2ctl/services.ts:21–27` 中 `canManageServices` 只在 interactive 开放，因此标准 RPC 不能直用 `o2ctl services` 管理和接管。GUI 操作复用 `launch/services.ts` 和 `o2ctl/services.ts` 的登记、接管、列表、状态、日志、输入、模式、重启、停止、脱管。服务自己的 PTY 与有限命令的 PTY 分开 | 核对工作区、实例归属、准备就绪、日志续读、进程结束与重新连接。脱管保留进程，不能将后台服务误作当前会话作业停止 |

## 7. MCP、插件、市场与发现

核对 `slash-commands/helpers/mcp.ts:396–449` 的真实分派。RPC 通过 `executeAcpBuiltinSlashCommand` 接入文本处理器。帮助列出的动作可能只返回说明。桌面管理页不能靠解析这些英文回显维护配置。

| 动作 | 直 | 改 OMP | 桌 |
|---|---|---|---|
| MCP 工具与资源 | 原生发现、连接、工具包装调用、进度、资源解析、Eval 绑定，按配置启用。支持 `/mcp list`、`test`、`resources`、`prompts`、`help` | 需要实时结构化目录时复用 `mcp/manager.ts` 和 `extensibility/inventory/mcp-runtime.ts`，涵盖运行状态、冲突、健康与来源 | 展示连接、分页、资源和提示选择。核对断开后名单及时变化 |
| MCP 配置 | `add` 带完整参数、`remove` 或 `rm`、`enable`、`disable` 由原生命令执行 | 交互向导复用 `ui/overlays/panels/mcp-add-wizard-model.ts` 和实际校验。原生 `reload` 只调用 `refreshCommands`，实际工具重载另接 TUI 的管理路径 | 选择工作区或用户范围、传输、参数与敏感输入。成功后重新取有效目录 |
| MCP 登录、重连、通知 | `reauth` 有文本模式处理，可按浏览器流程授权 | `unauth`、`reconnect`、`notifications` 在文本处理器只给提示。复用 `modes/controllers/mcp-command-controller.ts` 的授权移除、重连、订阅与通知处理 | 打开系统浏览器、显示状态与通知。验收授权取消、连接丢失、刷新后工具可调用 |
| 市场来源与插件 | `/marketplace` 的 add、remove、update、list、discover、带参数 install 和 uninstall、installed、upgrade、help。`/plugins` 的 list、enable、disable 及作用域、重载逻辑见 `slash-commands/builtin-marketplace.ts` | 无参数浏览器、安装和卸载选择器、风险或许可提示及结构化进度需要桥接原生选择与管理器。核对命令真实处理结果 | 选择来源、版本、作用域和确认，检查冲突、失败、重启后发现结果 |
| 扩展控制中心 | `/tools`、`get_available_commands`、`available_commands_update`、`extension_error` 提供部分线索 | `/extensions` 及别名 `/status` 只有 TUI。复用 `extensibility/inventory/extension-dashboard.ts` 和 `ui/overlays/panels/extensions-data.ts`。需要来源、优先级、遮蔽、启用、禁用原因、单项及整来源开关、详情和刷新 | 10 类分别核对扩展模块、技能、工具、斜杠命令、规则、MCP、钩子、提示、上下文文件、指令。支持搜索、分组和查看实际生效内容 |
| 动态扩展 | 已加载扩展的命令、模型提供方、工具、标志、待办后端、文件写入及删除回退、会话与工具钩子继续在 OMP 内执行 | 交互式快捷键、渲染器、补全及运行中注册变更见下节。动态来源和同名遮蔽由原生注册表决定 | 显示实际能力与失败，不在页面加载用户插件。对照启动、热重载、禁用、切会话后旧动作失效 |

## 8. 扩展 UI 全接口核对

以 `extensibility/extensions/types.ts:439–615` 的 `ExtensionUIContext` 对照 `modes/controllers/extension-ui-controller.ts:264–364` 的 TUI 实际绑定及 `modes/rpc/rpc-mode.ts:1867–2075` 的 `RpcExtensionUIContext`。归类包含可选成员与状态属性。技术标识保持源码原名。

| 成员 | RPC 现状 | 对齐方式 |
|---|---|---|
| `select`、`confirm`、`input`、`editor` | 直。支持选项描述、初选、标记、已选索引、普通确认、掩码、预填和提示风格。各请求字段不同 | 桌面选择、编辑和提交，原始选项值原样返回。外部编辑器由桌面接管 |
| `supportsEditor`、`timeoutStartsOnPresentation` | 前者为真，后者未提供 | 桌面支持编辑器，计时差异按第 4 节处理 |
| `searchSelect` | 缺少动态列表，`extensibility/extensions/search-select.ts` 可降级到输入加选择 | 改。原生保留搜索源和对象，按查询与分页返回选项，桌面过滤输入不持有扩展对象 |
| `askDialog`、`formDialog`、`declinableFormDialog`、`approve` | 前两项可用，后两项缺失或降级 | 第 4 节逐项对齐 |
| `notify`、`setStatus`、`setTitle` | 直。标题需要 `PI_RPC_EMIT_TITLE=1` | 桌面通知、状态区、标题，验证更新和清除 |
| `setWorkingMessage`、`setWidget` | 工作提示无动作。组件仅转发字符串行、放置位置和清除，工厂被忽略 | 改。接工作状态及组件所有者、生命周期，工厂见下文。桌面按键名替换、清除 |
| `setFooter`、`setHeader` | 该版本 RPC 和实际 TUI 绑定均为空操作 | 无额外等价需求。以后上游实际支持时复核，不能仅据接口声明算缺口 |
| `openTerminal`、`onTerminalInput` | 前者缺失，后者不监听 | 改。需要请求终端与真实输入分发。桌面提供窗口和焦点，遵守当前会话授权 |
| `custom` | 直接返回 `undefined`，未调用工厂 | 改。内建视图优先输出业务数据，任意第三方视图保留原厂执行环境 |
| `setEditorText`、`pasteToEditor`、`getEditorText` | 只发送文本替换指令。粘贴退化为覆盖，读取恒为空串 | 改。区分替换和插入，接编辑器当前文本和选区。同步读取受进程时序限制，严格兼容需保留原生编辑器执行路径 |
| `addAutocompleteProvider`、`composer` | 工厂被忽略，编辑钩子缺失 | 改。逐项核对 `addKeyHandler`、`addDecorator`、`setSubmitTransform`、`setShape`、`vimState`、`onVimChange`。扩展注册顺序和提交变换在 OMP 执行。桌面负责输入法、按键和选区 |
| `theme`、`getAllThemes`、`getTheme`、`setTheme` | 当前主题可读，枚举为空、查找无值、切换失败 | 改。复用 `ui/theme/service.ts` 按名称加载与切换。TUI 也不直接接受主题对象。桌面映射显示 |
| `getToolsExpanded`、`setToolsExpanded` | 固定为假，设置无效 | 改。若扩展依赖展开态，需传回真实状态。普通折叠由桌面处理 |
| `rerenderMessage`、`refreshTranscript`、`getLinkClicksAvailable` | 不重绘，不刷新，链接可用性固定为假 | 改。转发重绘目标、链接能力和 `link_activate`，接回 `registerLinkScheme`。桌面负责命中、焦点与系统链接分流 |

额外核对 `registerShortcut`、`registerMessageRenderer`、`registerAssistantThinkingRenderer`、`registerAssistantTextRenderer`、`registerTranscriptPresenter`、`registerComposerShape`、工具 `renderCall` 和 `renderResult`。注册成功不保证 RPC 消费它们。扩展发起的命令和自带绘图能力需要分别验收。

### 为什么不能承诺任意插件的等价 GUI

`ui/extensions/render-output.tsx` 接受 pi-tui 节点或带 `render(width)` 的对象。工厂可以持有闭包、时间、主题、按键、原始粘贴、焦点、重绘回调及任意类型返回值。RPC 的 JSON 对话本身不能传送可执行对象。

- 内建功能优先复用原生数据与操作。对特定已知组件可传递声明式内容和动作，回调仍留在 OMP。
- 若目标包含未经改造的第三方交互，需另验原生 TUI 宿主。候选是同一会话中运行原生视图，经 pi-tui 的 Tern 原生后端传递可支持的视图事件，或在隔离终端承载原 TUI。依据为 [TUI 运行时](https://github.com/can1357/oh-my-pi/blob/v19.8.2/docs/tui-runtime-internals.md)。两条路线均未证实能把任意组件转换为桌面原生控件，终端接管本身也不算 GUI 等价。禁止为同一会话并排启动另一个写入者。
- 验收样本必须包括同步编辑器读取、拦截下一次按键、动态补全、带状态视图、异步组件、重绘与销毁、扩展主动改写提交、链接回调及原始终端输入。未能运行某项时明确标记兼容范围，不能静默提交默认值。

## 9. 展示与回归核对

`modes/rpc/rpc-session-events.ts` 转发原生事件。`message_start/update/end` 带 `messageId`，`set_event_filter` 支持完整或差量消息。工具执行沿用 `tool_execution_start/update/end` 和真实调用 ID。流式参数预览、执行中输出、最终结果、后台完成各自核对。暂存进度和用户选择可在桌面保留，完整结论以 OMP 事件和记录为准。

对照 `ui/tools/index.ts` 引入的 `registerToolPresenter`，共 41 个字面量展示键。它们是视觉覆盖基线，不能据此推导工具目录。

- 文件和搜索共 13 个。包括 `read`、`edit`、`apply_patch`、`write`、`changes`、`ast_edit`、`ast_grep`、`find`、`glob`、`grep`、`lsp`、`github`、`gitlab`。
- 会话与执行共 15 个。包括 `ask`、`bash`、`debug`、`eval`、`goal`、`propose`、`reject`、`report_issue`、`resolve`、`task`、`think`、`todo`、`wait`、`web_search`、`yield`。
- 记忆、实验与 Vibe 共 13 个。包括 `learn`、`retain`、`recall`、`reflect`、`init_experiment`、`run_experiment`、`log_experiment`、`update_notes`、`vibe_spawn`、`vibe_send`、`vibe_wait`、`vibe_kill`、`vibe_list`。
- 另查 `ui/tools/` 的默认与兼容展示、MCP、命令嵌套、IRC、URL 与进程读取、作业、管线、分组输出、长结果转产物和文件差异。视觉重排留桌面，缺少最终详情、媒体或来源时从原生记录补查询，不推测执行结果。

复验入口包括上游 `../test/rpc-extension-ui.test.ts`、`rpc-host-tools.test.ts`、`rpc-host-uris.test.ts`、`rpc-event-filter.test.ts`、`rpc-subagents.test.ts`、`rpc-cancel-subagent.test.ts`、`rpc-steer-subagent.test.ts`、`rpc-session-settle.test.ts`。这些测试可对照现有协议，不能证明待补交互已通过。每个域至少对照成功、取消、运行中断开、重开和无对应权限五类结果。比较真实工具名单、提交次数、用户选择、最终文件或配置、会话记录与恢复态。外部账号、平台权限、运行时插件实例需按实际环境独立验证。

## 10. 钩子和自定义工具复核

[HookUIContext](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/extensibility/hooks/types.ts#L70) 的 11 个成员也给 `CustomToolUIContext` 使用。先确认该调用方已实际收到 UI 上下文且 `hasUI` 成立。`rpc-mode.ts:2075,2157` 的工具注入和扩展启动分开。不应把扩展注册成功解释为每个钩子都已挂接。

- **直**，`select`、`confirm`、`input`、`notify`、`setStatus`、`setEditorText`、`editor` 可以利用已有结构化传输，桌面负责选择、输入、取消、状态移除、替换草稿和全屏编辑。
- **改**，`searchSelect` 需要动态结果，`getEditorText` 需要真实草稿，`theme` 需同步有效主题。`custom` 需要原上下文运行工厂和回调。工具的 `renderCall` 和 `renderResult` 若返回纯行对象，原生表面会降级，见[逐视图索引](../../views.md)。测局部参数尚未完整、执行中更新、异常、中止和重开。

[返回总方案](../../README.md)
