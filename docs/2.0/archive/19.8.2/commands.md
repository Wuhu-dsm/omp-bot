# OMP 19.8.2 的斜杠命令逐项对照

> 归档说明：本文件保留 OMP `v19.8.2` 早期调研快照，仅供追溯历史边界。当前版本能力与状态以 [capabilities.md](../../capabilities.md) 与 [acceptance.md](../../native-selection/acceptance.md) 为准。

> 本册保留 19.8.2 的参数和路由调查。当前 19.8.6 按[逐项清单](../../capabilities.md)的 95 个主名验收。旧版 `/wrapped` 已移除，在 M8.7 单列处理。

**96 个内置主名中，51 个能通过 RPC 的 `prompt` 进入内置文本处理器。这个数字既低估可做的操作，也高估完整的交互。** 例如 `/branch` 没有文本处理器，RPC 有 `branch`。反过来，`/advisor configure` 出现在目录里，却只返回“需要 TUI”的提示。把这些字符串原样发给模型还可能把指令、附件或凭据当成普通用户消息。

证据来自 OMP v19.8.2 未修改的发行源码。下文路径相对 [packages/coding-agent/src](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src)。查 [统一注册表](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-registry.ts#L52-L71) 的八个数组、[命令目录](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/available-commands.ts)、[文本派发](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/acp-builtins.ts) 和 [RPC 实际调用链](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/rpc-mode.ts#L2249-L2379)。表内数字指向对应 `slash-commands/builtin-*.ts` 主名行，工厂生成的两条用调用行。本文引用的运行验证仅覆盖命令目录，以下逐项行为是源码裁决，未逐个执行有外部影响的动作。

| 源文件后缀 | 主名 | 仅 handle | 两者都有 | 仅 handleTui | 可在草稿中执行 |
|---|---:|---:|---:|---:|---:|
| modes | 24 | 4 | 10 | 10 | 11 |
| collaboration | 11 | 0 | 6 | 5 | 1 |
| session | 24 | 0 | 10 | 14 | 9 |
| commit | 1 | 1 | 0 | 0 | 0 |
| lifecycle | 27 | 6 | 10 | 11 | 2 |
| marketplace | 2 | 1 | 1 | 0 | 0 |
| skills | 1 | 0 | 0 | 1 | 0 |
| control | 6 | 1 | 1 | 4 | 0 |
| 合计 | **96** | **13** | **38** | **45** | **23** |

另外有 11 个别名声明，含 `/force:` 前缀。命令名共计 107 个注册键，冒号形式按分隔符解析。原版 `--mode rpc-ui --no-tools --tools read,ask --no-skills --no-session` 的隔离会话实测 `get_available_commands` 返回 52 条，分为 51 个 builtin 和 1 个 file（`/init`）。这说明目录照样列出当前工具限制下不能完成的能力。

**读表方式**　「共」表示 TUI 和 RPC 共用 `handle`，「双」表示 TUI 优先调用另一个 `handleTui`，「界」表示没有 RPC 文本处理器。「原」指可以原样调用的 RPC 操作，写“文本”时特指 `prompt` 的斜杠路径，「改」指为达到该项的 TUI 语义需要补的 OMP 源码，「桌」指桌面交互或系统职责。一般的展示、授权、中文文案适用于全部条目。文本能用时仍需统一解决后文的回执与结构化展示问题。

## 模型、模式与设置

依据 [builtin-modes.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-modes.ts)、`modes/interactive-mode.ts` 对应的 `handle*ModeCommand`、`modes/rpc/rpc-goal.ts`。

| 命令 | 行 / 分派 | 能复用的范围、缺口与验收点 |
|---|---|---|
| `/security` | 288 共 | 原有内置文本处理器。这里只登记命令存在，桌面权限不得随命令目录自动放行。 |
| `/settings` | 309 界 | 改，提供原生设置项、有效值和来源、可选项、写入及重启提示。桌，设置视图，重开核对生效范围。 |
| `/setup`、`/providers` | 316 界 | 原，OAuth 的部分步骤。改，无参及 providers 的登录和网络搜索供应商向导。桌，逐步选择与授权。 |
| `/plan` | 331 界 | 改，接入 `handlePlanModeCommand` 的进入、退出、首条富文本、模式冲突、工具限制、临时模型及恢复。桌，草稿与模式提示。 |
| `/plan-review` | 350 界 | 改，桥接 `openPlanReview` 和批准后的处理，核对重开最新稿、拒绝、修改、执行和取消。桌，审阅编辑。 |
| `/vibe` | 358 界 | 改，接入原只读调度和持久快、优两类工作会话。桌，展示会话和被阻塞原因。 |
| `/precise` | 373 界 | 改，进入、退出和复核续跑，验证复核不通过时只触发原生续轮。 |
| `/goal` | 388 界 | 原，`goal` 的 get/create/pause/resume/drop 和创建预算。改，菜单、set 替换、独立 budget 修改或关闭、附件、模式互斥和恢复对齐。show 用 get，受限会话及自动续跑策略需单测。 |
| `/guided-goal` | 412 界 | 改，复用 `handleGuidedGoalCommand` 的临时工具、隐藏访谈、忙时排队、建立目标或退出清理。桌，保留原稿。 |
| `/loop` | 420 界 | 改，复用 `modes/loop-limit.ts`、`loop-condition.ts` 和执行路径，覆盖次数、时长、条件、替换、暂停、停止及条件失败。不得在页面定时重复发 prompt。 |
| `/queue` | 447 界 | 原，`follow_up` 或 `prompt` 指定 followUp。改，完整覆盖空闲即发、草稿撤回、附件位置、压缩等待顺序和别名语法。 |
| `/model`、`/models` | 460 双 | 原，`get_model_picker`、`get_available_models` 及文本查询。TUI 指定模型走 `switchModelTui`，文本走 `setModel`，会话临时切换用下一行。改，角色及默认写入选项按原选择器暴露。桌，选择器。 |
| `/switch` | 500 双 | 原，文本带参数走 `setModelTemporary`，支持模糊名、角色、推理与速度后缀。桌，无参打开临时选择器，验证新会话不受影响。 |
| `/fast` | 535 双 | 原，`set_fast_mode` 或文本开关。旧参数 ultra 走超快档。 |
| `/ultrafast` | 536 双 | 原，文本开关。核对供应商不支持、回落快档及有效状态。 |
| `/slow` | 538 双 | 原，`set_slow_mode` 或文本开关。低优先级时段与服务档位由供应商实现决定。 |
| `/skillful` | 548 双 | 原，文本 on/off/status/toggle，核对仅会话技能清单变化。 |
| `/extended-context` | 576 双 | 原，文本 on/off/status/toggle，核对原生设置持久化。 |
| `/computer` | 601 共 | 原，文本切换会话能力，前提是当前工具允许。桌，系统权限和交互。能力不可用时保留原错误。 |
| `/ratchet` | 617 双 | 原，文本可准备并开始任务。改，TUI 使用隐藏首条消息和忙时 followUp，文本返回普通提示，须复用相同交付方式及工具可用检查。 |
| `/prewalk` | 651 共 | 原，文本设置目标、restart 指定来源与目标、off 取消。核对待办条件和交接后模型。 |
| `/modelpreset` | 715 双 | 原，文本 list/save/switch/clear/delete。改，返回可选项、当前值、被覆盖及项目只读状态。桌，无参选择。 |
| `/sampling` | 776 共 | 原，文本查看和设定 temperature、top_p、top_k 或 default。无效参数不得更新。 |
| `/effort` | 816 双 | 原，`get_available_thinking_levels`、`set_thinking_level` 或文本。桌，按模型能力显示选项。 |

## 协作、分享与本地动作

依据 [builtin-collaboration.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-collaboration.ts)、`modes/controllers/command-controller.ts`、`collab/guest.ts`。

| 命令 | 行 / 分派 | 能复用的范围、缺口与验收点 |
|---|---|---|
| `/advisor` | 159 双 | 原，文本切换、toggle/on/off/status/dump，含 raw。改，configure 只有提示，补配置编辑、审阅和状态事件。桌，历史复制、配置面板。 |
| `/export` | 211 双 | 原，`export_html` 或文本含 --themes 与路径。桌，选择目标、打开结果。copy 形式两端都提示用 dump。 |
| `/trace` | 231 双 | 原，文本启动统计服务并返回会话追踪地址。桌，打开已验证的本地链接。无会话文件时拒绝。 |
| `/dump` | 255 双 | 原，文本返回会话和可能含敏感内容的请求文件路径，all、anon 生成不同归档。桌，用户触发复制与提示。改，分离正文与文件元数据，避免误复制。 |
| `/share` | 303 双 | 原，文本执行原分享流程。桌，明确授权后才发起，结果链接不写遥测。 |
| `/collab` | 325 界 | 改，复用原生主持、start、view、list、status、stop、中继选择、成员及重连。桌，链接、二维码展示和参与人状态。 |
| `/join` | 410 界 | 改，加入、同步、只读与可写来宾限制。桌，私密输入。链接绝不可走对话提示或历史。 |
| `/leave` | 440 界 | 改，断开来宾并恢复本地会话。验收重连中的退出和晚到的帧。 |
| `/browser` | 459 双 | 原，文本 headless（hidden）或 visible（show、headful），无参切换。核对设置已修改但运行时应用失败的状态。 |
| `/copy` | 512 界 | 原，消息读取。桌，选段、复制正文、code、cmd（command）、link（url）。改，暴露原生候选与 local 路径创建，防止复制语义分叉。 |
| `/open` | 541 界 | 桌，打开最后链接或选定链接，兼容 link/url。若要求精确匹配，改，复用 OMP 的最后链接提取。 |

## 会话、仪表盘、账户、工具与提交

依据 [builtin-session.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-session.ts)、[builtin-commit.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-commit.ts)、`slash-commands/helpers/{todo,mcp}.ts`、`modes/controllers/{selector-controller,mcp-command-controller}.ts`。

| 命令 | 行 / 分派 | 能复用的范围、缺口与验收点 |
|---|---|---|
| `/secrets` | 417 界 | 改，list、add、rm 的秘密元数据、隐藏输入、覆盖确认、按名称或临时编号移除。桌，只用专用私密输入框，值不进命令历史。 |
| `/schedule` | 430 界 | 改，时长、时刻、额度重置（reset 或 limit）、list、cancel 单项或 all。复用 `session.scheduledPrompts` 和原生到期交付。桌，显示时区、未入表时留稿。 |
| `/todo` | 446 双 | 原，无参、help、?、export/import、append/start/done/drop/rm，另有 `set_todos`。copy 只输出文本。桌，复制和展开/收起。改，复用 edit 的 Markdown 往返及变更检查。 |
| `/session` | 477 双 | 原，info、账户 pin/unpin、delete 文本路径。改，pin 无参返回可选账户结构。delete 要沿用 TUI 确认、附件清理和返回选择器，不能直发文本绕过确认。桌，选择与响应。 |
| `/jobs` | 559 双 | 原，文本树、full、kill 单项或 all。改，返回带身份的作业树、状态推送和详情，避免从报表解析操作目标。桌，树与详情。 |
| `/usage` | 589 双 | 原，show 报表及 reset 指定目标，reset 无参列候选。改，提供额度周期和可重置账户结构。桌，确认具体消费对象。 |
| `/wrapped` | 615 界 | 改，导出原生年度数据和可选年份。桌，年度回顾与播放控制。 |
| `/stats` | 630 双 | 原，文本启动统计面板，支持 host 与 port。原 helpers/stats-dashboard.ts 已会打开 Tern 或浏览器，桌面勿重复打开。改，如要内嵌，返回地址并抑制外开，沿用本会话统计计费。 |
| `/perf` | 671 双 | 原，文本按天数读取采样报告。桌，展示热点与停顿，区分未启用。 |
| `/changelog` | 703 双 | 原，默认、full、last 可带数量。桌，发布记录浏览。 |
| `/hotkeys` | 725 界 | 桌，当前生效快捷键帮助。改，若支持用户原键位和插件快捷键，需原生解析后的映射及冲突信息。 |
| `/tools` | 732 双 | 原，文本加 `get_state.dumpTools`。改，补足未激活项和原面板明细，区分已注册、已启用和当前对模型可见。 |
| `/context` | 758 双 | 原，文本摘要、`get_state.contextUsage`。改，暴露原浏览器分项、具体内容、压缩和缓存口径。桌，按需展开明细。 |
| `/extensions`、`/status` | 774 界 | 改，对接扩展控制中心的来源、状态、诊断及操作。桌，列表与详情。仅 plugins 清单不能替代。 |
| `/agents` | 781 界 | 改，对接代理定义和逐代理模型、prewalk、顾问编辑。桌，配置面板。与运行中 hub 分开。 |
| `/git` | 787 界 | 改，复用原 Git 应用对路径、差异、暂存及提交的处理。桌，分栏审阅、编辑提交说明和确认。 |
| `/local` | 795 界 | 改，复用当前会话 local:// 的候选、名称解析与打开目标。桌，选择文件、外部编辑和返回。 |
| `/hub`、`/subagents` | 803 界 | 原，`set_subagent_subscription`、`get_subagents`、`get_subagent_messages`、`steer_subagent`、`cancel_subagent`。改，完整聚焦、已结束实例及子会话操作。桌，运行树和焦点。 |
| `/branch`、`/rewind` | 813 界 | 原，`get_entries`、`branch` 按 entryId 回退，返回 text 与 cancelled。桌，消息选择及恢复原稿。改，若富文本和图片未包含，原生返回完整选中输入。 |
| `/fork` | 820 界 | 原，`fork` 只接受空闲快照。改，TUI 忙时可中止后原地分叉，也能不动原会话另开窗格。桌，pane/window/tab 落到分栏或窗口。核对原分支仍可继续。 |
| `/tree` | 839 界 | 原，`get_tree`、`navigate_tree`、`set_label`、`abort_branch_summary`。桌，导航、过滤和摘要选择。 |
| `/login` | 845 界 | 原，`get_login_providers`、`login`、open_url 和授权后普通输入。改，原 RPC 明确拒绝 secret 或授权前的普通交互提示，需接回受保护的输入及手动回调。桌，浏览器与私密表单。 |
| `/logout` | 874 界 | 原，`get_logout_accounts` 和 `logout` 指定账户，后者默认断开授权。改，按供应商支持情况另传 `sign-out-local`。桌，明确区分仅本机退出和可能撤销远程授权的断开，呈现剩余来源和远程退出失败。 |
| `/mcp` | 888 双 | 原，help/list/add/remove（rm）/test/enable/disable/resources/prompts/reauth 的文本路径。改，补向导、URL 探测、状态同步、unauth/reconnect/notifications，后三者在文本处理器明拒。reload 文本只刷新命令，需接原生运行时工具重绑。桌，配置表单与授权回调。 |
| `/commit` | 15 共 | 原，文本带可选说明，依赖已公布的 commit 前奏，按原生归因生成草案并交给模型。桌，呈现工具批准和结果。与手动 Git 提交分开验收。 |

## 生命周期、上下文和后台任务

依据 [builtin-lifecycle.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts)、`modes/controllers/command-controller.ts`、`session/compaction/registry.ts` 和 `debug/menu.ts`。

| 命令 | 行 / 分派 | 能复用的范围、缺口与验收点 |
|---|---|---|
| `/ssh` | 544 双 | 原，文本 add/list/remove（rm）/help，保留用户或项目作用域。桌，主机配置表单与凭据路径选择。 |
| `/new` | 563 界 | 原，`new_session`，检查 cancelled 后再更新界面。桌，重置焦点和草稿。改，需同步 TUI 会话切换时的附加模式清理。 |
| `/fresh` | 569 双 | 原，文本重置供应商流状态，保留本地历史，流式中拒绝。 |
| `/clear` | 586 界 | 原，`clear_context` 返回移除数量或忙态。桌，更新当前会话，不另建会话。 |
| `/delete` | 594 界 | 改，沿用 `handleDeleteCommand` 的丢弃并新建流程。区别于 `/session delete` 的返回会话选择器。桌，呈现确认与失败。 |
| `/compact` | 600 双 | 原，`compact` 或文本指定 remote、snapcompact、handoff、spotlight、shake、smolscan、soft 和允许的关注点。改，复用 TUI 的候选过滤、排到让出轮次后、会话变化退回及取消，后台命令要有结算。 |
| `/reload`、`/refresh` | 619 共 | 原，文本含 tree、keep 及组合，刷新上下文或保留缓存。改，RPC 的 reloadPluginState 仅刷新技能、命令和缓存等，补 TUI 的 MCP 热重载。两端扩展钩子与工具变化均需重启。 |
| `/shake` | 638 双 | 原，文本 elide/images/thinking。验收可恢复重内容、图片和思考块的差异。 |
| `/handoff` | 663 双 | 原，`handoff` 或文本，--local 仅文本可生成无模型交接文件。改，带队列的压缩语义同 compact。桌，打开交接文件。 |
| `/resume` | 672 界 | 原，已知目标用 `switch_session`，核对 `open_session` 新建语义。改，历史检索、跨目录目标、续接与 @claude/@codex/@agy 导入。桌，选择器。RPC 的 `resume` 等同继续当前轮的快捷输入。 |
| `/pin` | 706 共 | 原，文本按当前或指定会话切换列表置顶。改，补列表状态变化，RPC 未提供 notifySessionPinChanged 回调。与 OAuth 账户固定分开。 |
| `/unpin` | 720 共 | 原，文本取消置顶。改，同上。连续取消不得重新置顶。 |
| `/btw` | 734 界 | 原，`btw` 支持 recordId 与 inject，另有 `btw_cancel` 和 `get_btw_history`。改，补图片和完整话题交互。桌，便笺焦点、追问及历史。 |
| `/tan` | 742 界 | 改，复用 `TanCommandController` 的后台支线、附件、焦点、继续和结束。桌，支线面板。不可用普通侧问冒充独立代理。 |
| `/omfg` | 750 界 | 改，复用 `OmfgController` 将反馈转为规则的原生流程。桌，审阅和确认，带图的纯文本命令退稿。 |
| `/cleanse` | 758 界 | 改，复用 `CleanseCommandController`，覆盖范围、测试、并发数与模型选项。桌，进度、结果及取消。 |
| `/retry` | 766 双 | 原，文本重试上次失败轮，关注 agentInvoked 与 prompt_result。手动重试和设置自动重试是两种行为。 |
| `/debug` | 789 界 | 改，按原生菜单提供允许的诊断数据。桌，目录打开、报告、终端能力差异和明确授权，详见下文。 |
| `/memory` | 806 双 | 原，文本 view/stats/diagnose/queue/sync/clear/reset/enqueue/rebuild，注意底层后端差异。改，mm 的 list/show/refresh/history/seed/delete（remove）/reload 在文本路径不支持，接回原 TUI。 |
| `/rename` | 834 双 | 原，文本显式或异步生成标题，`set_session_name` 仅非空标题。桌，观察 session_info_update。晚到生成不能覆盖用户修改。 |
| `/move`、`/cd` | 861 双 | 原，文本指定路径迁移。改，补无参目录选择、原生校验和结构化迁移结果。桌，选择和工作区授权，核对真实 cwd。 |
| `/wt`、`/worktree` | 892 双 | 原，文本含可选分支，委托原生迁移、原目录清理策略和钩子。改，补交互分支与逐步结果。桌，在操作前显示影响和确认。 |
| `/add-dir` | 935 共 | 原，文本添加多根工作区路径。桌，目录选择。 |
| `/remove-dir` | 944 共 | 原，文本移除额外根，验证并非删除磁盘目录。 |
| `/dirs` | 953 共 | 原，文本列出当前根。改，作为文件浏览范围时由 OMP 返回结构化有效路径。 |
| `/exit` | 963 界 | 桌，关闭当前客户端，原，RPC 经 stdin EOF 退出。改，缺失的退出协商、活动任务和未保存内容确认须沿用原生路径。 |
| `/restart` | 968 界 | 桌，重启进程并保留启动参数。改，接回原会话恢复及运行中子代理接管，验证没有双写或重复起轮。 |

## 市场、技能与全局动作

依据 [builtin-marketplace.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-marketplace.ts)、[builtin-skills.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-skills.ts) 和 [builtin-control.ts](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-control.ts)。

| 命令 | 行 / 分派 | 能复用的范围、缺口与验收点 |
|---|---|---|
| `/marketplace` | 218 双 | 原，文本 help/add/remove（rm）/update/list/discover/install/uninstall/installed/upgrade，安装和卸载需显式目标。改，无参浏览、安装和卸载选择、来源与作用域冲突信息。桌，选择器、确认和结果。 |
| `/plugins`、`/plugin` | 297 共 | 原，文本 list/enable/disable，支持作用域，含 npm 和市场。改，复用与 reload 相同的实时刷新。 |
| `/skills` | 104 界 | 改，接回 help、search、install、installed、update、learned、forget，含全局或项目安装、来源审阅及刷新。桌，搜索、确认、进度。与调用技能分开。 |
| `/force`、`/force:` | 95 双 | 原，指定下轮工具，可带本轮提示。核对找不到工具时不提交附带文本，成功时只派发一次。 |
| `/live` | 145 界 | 原，`live_start`、`live_connect`、`live_stop`、`live_mute`。桌，麦克风授权、媒体连接、静音。改，核对不同供应商的 TUI 选项和插话状态，逐项补缺。 |
| `/record` | 154 界 | 改，复用 `stream/recording.ts` 与 SessionRecorder 的原格式需真实终端画面来源。桌，录制 GUI 属独立体验。若要求原版 omp play 回放，需保留原 TUI 渲染链并实测。 |
| `/pause` | 163 界 | 改，复用进程内 agentPauseGate、pauseWorkStatus 和退出释放，覆盖子代理、顾问及 Vibe。桌，展示未停工作和恢复。不得当成 abort 或 RPC 的 resume。 |
| `/forget-approvals` | 172 共 | 原，文本清理记录过的文件与目录授权。桌，提示作用域，验证下次重新询问。 |
| `/quit`、`/q` | 182 界 | 桌，同 exit。两者共用 shutdownHandlerTui，关闭一个会话不得误退其他窗口。 |

### 调试菜单的 14 个动作

`debug/menu.ts` 的代码标识按以下职责验收。没有对应的通用 RPC 调试面板。桌面应先展现范围和风险，涉及内部请求的材料不得透传或写普通日志。

- open-artifacts 由 OMP 提供会话工件根，桌面打开。clear-cache 调 OMP 原清理策略，先说明影响。
- performance、work、dump、memory、logs、system 在 OMP 内采集，桌面提供开始、停止、展示和保存。区分 OMP 进程与桌面进程。
- request、raw-sse 涉及供应商请求与流，必须保留原可见性限制，单独验证敏感字段。remote-debugger 为实验性专用操作，独立做授权审查。
- terminal、protocols、transcript 指向真实终端属性、终端协议测试和 TUI 当前所见。GUI 的环境信息及会话导出可以另做，不能证明原终端行为可用。

## 动态命令及不在 RPC 清单上的用法

对照 [TUI 补全来源](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/interactive-mode.ts#L2875-L2974)、[输入控制](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/controllers/input-controller.ts#L1640-L1904)、[AgentSession 实际展开顺序](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/session/agent-session.ts#L11298-L11353)。以下集合随工作区、版本和配置变化，不能冻结为产品内置枚举。

| 来源或入口 | 原生可用 | 要补的 OMP 语义 | 桌面验收 |
|---|---|---|---|
| `/init` 与文件命令 | `task/commands.ts` 内嵌 init.md，`extensibility/slash-commands.ts` 合入发现结果。RPC 标为 file，普通 prompt 能展开 | TUI 的 side: true 文件先走侧问，需复用原判断、模板展开和话题投递 | 有同名覆盖时只走有效来源，主会话不出现侧问 |
| `/skill:<name>` | 开启技能命令后 RPC 自带 resolveRpcSkillInvocation、buildUserSkillPrompt 和排队回执，支持图片 | 对齐技能卡、富文本和忙态路由，入口禁用时不要误发任务 | 刷新后重查，不能按旧列表强投 |
| 扩展命令 | extensionRunner 执行，RPC 发现并保留处理器别名 | 复用完整保留字、命名空间优先级、补全回调、交互和命令作用域 | 扩展不得静默遮蔽仅 TUI 可用的内置名 |
| 自定义命令与 MCP 提示 | `session.customCommands` 按 mcp: 路径标注 mcp_prompt，普通 prompt 可调用 | 参数补全、来源和热更新。命令可能完全消费或返回提示 | 输出归属明确，返回提示时不再提交第二次 |
| 提示模板 | `AgentSession` 在文件命令之后展开 | TUI 过滤已被命令或别名占用的新候选。RPC 目录没有模板来源，须补 | 同名模板不可抢占命令 |
| 裸词、缩写和内联 | RPC 有 continueShortcuts 及 resume，普通斜杠可用冒号分隔参数 | 复用 `#resolveBareSlashCommand`、`parseQueueShorthand`、`runInlineBuiltin` 和 TUI 路由。空会话 exit/quit/q、可选裸词二次确认、前导空格转义、`?` 侧问和 `->`、`=>` 待发各有语义 | 桌面持有草稿、焦点与确认呈现，内联操作不得清空原稿或触发普通提示 |
| 目标会话 | 主会话和子代理具有不同调用通道 | 由 OMP 判断当前聚焦目标、审批占用、协作角色及允许参数。无权不得回退到主会话 | 切焦点、代理结束、审批占用时不得误投 |

**内联白名单**　23 个主名为 settings、model、switch、fast、ultrafast、slow、skillful、extended-context、computer、sampling、effort、advisor、todo、session、jobs、usage、perf、changelog、hotkeys、tools、context、debug、dirs。只接受原生 `inlineArgumentCompleter` 允许的完整参数和主名，不能把所有可补全的参数都当作内联动作。模型角色、MCP、effort、compact、reload、目录和 local 文件等动态候选见 `slash-commands/builtin-completions.ts`。扩展还可包装整个补全器。

**聚焦子代理**　`slash-commands/subagent-commands.ts` 定义 31 个受理主名。按该层允许任意参数的有 btw、copy、effort、export、model、retry、switch、changelog、context、debug、dirs、extended-context、rename、sampling、share、skillful、slow、stats、tools、trace，仍需通过对应处理器校验。jobs 只查默认或 full，usage 只查默认或 show，session 只查默认或 info，todo 仅无参，memory 只允许查看类操作，reload 限 tree/keep，advisor 限状态、导出和开关，dump 限默认、all、anon，computer、fast、ultrafast 限无参或开关。聚焦 TUI 走目标会话的界面处理器，子代理无界面派发仅运行有文本处理器的允许项。

**协作来宾**　`collab/guest.ts` 的来宾名单列 dump、export、copy、open、help、hotkeys、theme、settings、leave、collab、exit、quit。help、theme 不在本版内置注册表里，不能凭名单认定另有两个命令。只读权限、主持者操作、来宾本地操作及被阻止后的原稿恢复均须分开测试。

## 让命令真正能在桌面工作

1. **区分显式操作与普通自然语言。** RPC 的 `prompt` 经输入钩子、技能、文本内置处理器，再进入会话的扩展、自定义、文件及模板路径。`steer`、`follow_up` 及 `abort_and_prompt` 不走同一内置派发分支。TUI 先检查 allowArgs、焦点、来宾、内联和原稿归属，RPC 文本入口仅判断是否有 handle。未实现的显式动作要在 OMP 返回不可用，不能以文本提示冒充执行。测试用无模型环境检查误投。
2. **优先复用专用 RPC。** 原生结构能完成的动作直接调用。文本路径已有完整行为时沿用当前处理器。对返回英文报告但需要桌面交互的路径，在原处理点增加结构化结果和可选动作，不靠中文界面反向解析提示。
3. **按真实调用补一次收尾。** 当前 `command_output` 只有文本，`usage()` 的 failed 没有被普通 RPC 成功帧表达。纯本地命令可只回 `agentInvoked: false`，异步压缩、自动标题和 MCP 重新授权还会稍后输出。补来源请求、目标会话、业务结果、异步完成或取消信号。继续由 OMP 摘取原始输出，桌面只以确认结果更新动作状态。
4. **只桥接现有流程。** 先尝试将选择、确认、编辑等交互换成 RPC UI 请求。依赖终端私有对象时再提取同一段业务函数给两个入口共用。不要在桌面复制这 96 行的路由，也不要求创建 96 个新 RPC。
5. **验收按行为逐项对照。** 固定版本与配置，在独立目录对照相同起始会话的 TUI 与桌面。每条主名和别名单测成功、参数无效、无权、取消和重开。存在异步行为的加忙态、切会话与中止，核对模型调用数、活动工具、日志记录、设置落盘及未提交附件。目录数、确认帧和截图均不能单独作为通过依据。

## 逐个核对声明的子命令

31 条主命令合计声明 164 条 `subcommands`。下表按注册顺序列出完整名字，带空格的名字算一条。它们用于发现和补全，不能凭名字认定每个处理器、每种参数或每种模式均可用。无参交互、别名、特殊参数、自由文本和隐藏入口以正文及[完整流程](workflows.md)为准。

| 主命令 | 数量 | 声明项 | 路径 |
|---|---:|---|---|
| `/security` | 11 | `plan`、`scan`、`status`、`cancel`、`scans`、`show`、`import`、`export`、`validate`、`compare`、`disposition` | 共用文本入口，只盘点命令与权限边界 |
| `/setup` | 1 | `providers` | 改向导，桌面处理授权 |
| `/goal` | 6 | `set`、`show`、`pause`、`resume`、`drop`、`budget` | 原生 get/create/pause/resume/drop，改已有目标的预算、替换和交互 |
| `/skillful` | 3 | `on`、`off`、`status` | 原文本，验证开关生效范围 |
| `/extended-context` | 3 | `on`、`off`、`status` | 原文本，验证模型资格 |
| `/prewalk` | 2 | `restart`、`off` | 原文本，按现有前置条件执行 |
| `/modelpreset` | 5 | `list`、`save`、`switch`、`clear`、`delete` | 原文本，改选择器元数据 |
| `/sampling` | 3 | `temperature`、`top_p`、`top_k` | 原文本，以原生校验为准 |
| `/effort` | 9 | `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`、`persistent`、`auto` | 原文本或专用接口，桌面显示支持值 |
| `/advisor` | 5 | `on`、`off`、`status`、`dump`、`configure` | 配置需改，其他按文本路径，核对 dump 输出 |
| `/dump` | 2 | `all`、`anon` | 原文本，桌面负责文件操作和敏感提示 |
| `/collab` | 4 | `view`、`list`、`status`、`stop` | 改主持及查看流程 |
| `/browser` | 2 | `headless`、`visible` | 原文本，核对浏览器实际状态 |
| `/secrets` | 3 | `list`、`add`、`rm` | 改私密流程，不在命令行携带值 |
| `/schedule` | 2 | `list`、`cancel` | 改调度，桌面显示时区 |
| `/todo` | 11 | `edit`、`copy`、`expand`、`collapse`、`export`、`import`、`append`、`start`、`done`、`drop`、`rm` | 改编辑，桌面负责复制和展开，其余原文本 |
| `/session` | 4 | `info`、`delete`、`pin`、`unpin` | 原文本，改删除确认与无参账号选择 |
| `/jobs` | 2 | `full`、`kill` | 原文本，改实时作业层次 |
| `/usage` | 2 | `show`、`reset` | 原文本，改额度明细和目标选择 |
| `/changelog` | 2 | `full`、`last` | 原文本，桌面浏览 |
| `/fork` | 3 | `pane`、`window`、`tab` | 改分叉，桌面选择目的容器 |
| `/mcp` | 14 | `add`、`list`、`remove`、`test`、`reauth`、`unauth`、`enable`、`disable`、`reconnect`、`reload`、`resources`、`prompts`、`notifications`、`help` | unauth、reconnect、notifications 和运行中重载需改，其余核对向导与显式参数差异 |
| `/ssh` | 4 | `add`、`list`、`remove`、`help` | 原文本，桌面选择配置和路径 |
| `/compact` | 7 | `remote`、`snapcompact`、`handoff`、`spotlight`、`shake`、`smolscan`、`soft` | 原生压缩，改交互筛选、忙态与中止 |
| `/reload` | 2 | `tree`、`keep` | 原文本，改热重载差异 |
| `/shake` | 3 | `elide`、`images`、`thinking` | 原文本，桌面展示变化 |
| `/debug` | 14 | `open-artifacts`、`performance`、`work`、`dump`、`memory`、`logs`、`system`、`terminal`、`protocols`、`request`、`raw-sse`、`remote-debugger`、`transcript`、`clear-cache` | 改诊断菜单，终端专属项见独立应用 |
| `/memory` | 16 | `view`、`stats`、`diagnose`、`queue`、`sync`、`clear`、`reset`、`enqueue`、`rebuild`、`mm list`、`mm show`、`mm refresh`、`mm history`、`mm seed`、`mm delete`、`mm reload` | mm 七项需改，其余按后端支持复用文本 |
| `/marketplace` | 10 | `add`、`remove`、`update`、`list`、`discover`、`install`、`uninstall`、`installed`、`upgrade`、`help` | 原文本，改无参选择、冲突确认 |
| `/plugins` | 3 | `list`、`enable`、`disable` | 原文本，改生效反馈 |
| `/skills` | 6 | `search`、`install`、`installed`、`update`、`learned`、`forget` | 改技能管理，桌面展示搜索、安装及来源 |

[返回总方案](../../README.md) · [实测与覆盖检查](../../evidence.md)
