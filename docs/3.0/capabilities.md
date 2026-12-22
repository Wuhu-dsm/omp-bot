# OMP TUI 能力覆盖清单

[路线图与覆盖图](README.md#能力覆盖图) · [切片验收表](acceptance.md) · [检查和放行](../repository-checks.md)

**基线为 [Oh My Pi v19.8.9](https://github.com/can1357/oh-my-pi/tree/c6884ae630a67e6ab7d59ebdab70db0f51e171da)。** 先按下面的切片找到具体标识符，再去验收表看用户操作和通过条件。每个名字单独核对。覆盖图和编号表示计划归属，不能据此推断桌面已支持。

| 查找维度 | 锁定范围 | 如何判定 |
| --- | --- | --- |
| 命令 | 95 主名、11 别名、164 子命令声明 | 以下省略前导斜杠，别名用等号指向主名。所属 M 检查真实效果。M7 统一回归命令路由，后续硬件效果在 M8 复测。参照[命令分册](archive/19.8.2/commands.md)的交互、文本和参数差异 |
| 非命令入口 | 103 个键位动作、29 个状态栏段、[208 个界面源文件](views.md) | 对每项从原始入口操作。按[交互分册](interaction.md)补查局部键位、鼠标、焦点、IME、手势、空态、通知和窄窗。共享视图按首次涉及的功能当期核查 |
| 工具 | 30 内置、4 隐藏、4 特殊 | M3 验卡片和调用语义，M4 至 M8 结合[工具分册](archive/19.8.2/tools.md)验业务效果。发现工具、条件暴露与不可用情形分别验 |
| 设置 | [十页 548 项和另外 173 项](settings.md) | M5.3、M5.4 按路径逐项核查，合计 721 项。运行时的实际体验仍在各功能首次交付时验 |
| 协议与回调 | 52 类节点、12 类操作、26 种事件、78 个 RPC、35 个扩展 UI 成员 | 对照[原生控件](archive/19.8.2/tsp.md)、[RPC 语义与核心事件](archive/19.8.2/rpc.md)和原回调。纯协议条目记录其支撑的操作或原生替代路径。禁止为了打勾另建 RPC 或放开不可用的动作 |
| 动态及无注册名能力 | [运行流程与宿主回调](archive/19.8.2/workflows.md)、[独立应用](archive/19.8.2/apps.md)、[版本差异](evidence.md) | 按下方运行时清单复核。升级时新增、删除、改名、默认行为改变均需分配切片。旧版 `/wrapped` 经 2026-12-22 裁决正式豁免，见[裁决豁免清单](acceptance.md#裁决豁免清单) |

## 19.8.6 至 19.8.9 的变化

新增 4 个面板设置项（`thinkingTitles`、`live.model`、`task.capEffortAtParent`、`tools.agentCursorStyle`）、1 个键位动作（`app.btw.fold`）与 1 个视图文件（`ui/apps/live-visualizer/model-picker.tsx`），其余注册项与 `19.8.6` 保持一致。

| 切片 | 原生入口与回归场景 |
| --- | --- |
| M1.3 | `TERN_HIBERNATE_RESUME` 唤醒时保持休眠前画面可见（`holdFirstFrame`），恢复后再无缝切换到可写态 |
| M2.4、M5.3 | `thinkingTitles` 控制在思考块与工作行显示短标题替代摘要，并核对隐藏思考块时的活体指示 |
| M2.7 | `app.btw.fold`（`Alt+S`）折叠或展开最新旁支或 `/btw` 便笺，发送新旁支或轮次结束自动折叠 |
| M3.1、M5.3 | `tools.agentCursorStyle` 控制代理光标样式，`write` 报告自动格式化后的磁盘漂移 |
| M5.2 | `modelRoleStorage` 新增 `session` 会话级存储，角色编辑与预设切换不改动全局或项目配置 |
| M6.1、M5.3 | `task.capEffortAtParent` 约束子代理思考等级上限，背景 Shell 结束后持续可读 `local://` 输出 |
| M8.3、M5.3 | `live.model` 与 `ui/apps/live-visualizer/model-picker.tsx` 支持实时通话中切换 GPT-Live 与 Grok Voice 3.0 |

## 19.8.4 至 19.8.6 的变化

新增三个设置，原有路径全部保留。M5.3 检查三项的读写、重启与重置，运行效果按下表验收。其余注册项逐名对账，语义变化仍须单独验收。

| 切片 | 原生入口与回归场景 |
| --- | --- |
| M2.4 | `display.requestStatusDelaySeconds` 控制无进展时的请求说明，默认由 20 秒延至 60 秒。切换等待、重试和无数据状态后按新阈值验证 |
| M2.6 | 远程网关流截断后的同模型重试与切换顺序按供应商验证。桌面本机通道仍只尝试一次，禁止静默重发 |
| M3.2、M3.4、M3.5 | 长输出在多字节边界保持顺序，SQLite 大整数保真，语言服务启动时取消不影响后续调用，外部修改后重命名取最新文件。嵌套强调符号不丢字。Ask 卡片链接和逐步生成的 SVG 可用，计划审阅侧栏切换保持滚动位置 |
| M4.2、M4.5 | 最后一步是 Shell 命令时恢复不重发。切换分词器重算上下文，Spotlight 优先裁旧思考。热缓存中保持已裁图片和 Snapcompact 工具结果的表示稳定。归档帧最多使用供应商图片预算的一半，至少一帧，另测 Stencil Cloud 图片数量和大小上限 |
| M5.1、M5.2、M5.5 | 保留 Google 账号验证链接。核对 DeepSeek V4 思考等级映射、GPT-5.6+ 共享缓存前缀与长缓存计费范围。`modelOverrides` 支持通配符，按文件顺序叠加，再以精确项覆盖，逐字段检查嵌套选项 |
| M6.1、M6.3 | `task.promptCacheFanout` 默认关闭，开启后验证支持的并行子代理共享前缀、首输出和失败释放。核对子代理恢复时可选的 `parentEffortCeiling`、旧记录缺字段、显式模型例外、最新任务排序与热缓存下目标工具切换 |
| M6.2 | 作业关联可选的 `toolCallId`。在 Shell 和 eval 中等待子任务时排除自身，后台等待期间不提前退出 |
| M8.1、M8.3、M8.5、M8.6 | 浏览器精确匹配标签页，检查中继重启、失焦终端滚轮和忙碌动画。`live.idleStopMinutes` 默认 10 分钟，0 禁用，无语音且无代理工作时才挂断。追踪核对 Judgment 属性、用户标记和属性长度限制 |

## 运行时清单

静态注册表不能枚举每台机器上的全部扩展和外设。在相同版本、配置、账号、工作区、插件及设备下分别导出 TUI 与桌面可用项，按来源、标识、目标、启用条件比较。下列每项都要记录用例与差异，零发现也要注明环境和原因。只在 TUI 可见的项必须补进对应切片，不能用静态计数抵消。

| 阶段 | 还需发现和验证的入口 | 必测变化 |
| --- | --- | --- |
| M1 | 空配置、首启向导、信任、取消、恢复、工作目录、运行错误 | 无模型、模型失联、异常关闭、再次启动 |
| M2 | 局部编辑键、键位冲突、候选、历史、粘贴菜单、附件、链接、鼠标、状态条件 | 合成中、队列中、键盘布局、窗口缩放、表面重建 |
| M3 | 工具意图、成组调用、钩子请求、内部资源地址、计划审阅与临时表单 | 工具可用集、请求身份、超时、焦点与拒绝 |
| M4 | 项目及历史来源、会话家族、目录、环境规则、迁移与上下文策略 | 根、分支、观察者、写入权、损坏历史 |
| M5 | 供应商发现、端点、账号、模型角色、预设、权限、隐藏设置与主题 | 空配置、项目覆盖、过期、额度、热生效和重启 |
| M6 | 代理、模型目标、任务、模式、定时、后台、协作角色和运行期回调 | 主从切换、角色变化、取消、关闭最后一窗再回到任务 |
| M7 | 文件、扩展、模板、技能、MCP、保留名、内联和子代理白名单、外部命令、插件 UI | 安装前后、同名、无参、有参、禁止、热更新、卸载、旧节点回调 |
| M8 | 系统入口、终端和全屏、图形与指针、设备、外部应用、录播、调试与独立看板 | 权限、无设备、热拔插、尺寸变化、崩溃和返回焦点 |
| M9 | 将以上发现集与本次构建重新比对 | 干净安装与原地升级分别核对。此前版本可用的能力逐项查差异 |

## 逐项索引

设置、视图以分册内的完整路径为准。下表中每项只有一个主责切片，同一入口涉及的其他场景在相关阶段追加回归。M0 是既有验证，M9 汇总全部条目。

### M1 最小可用客户端

[验收条件](acceptance.md#m1-最小可用客户端)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M1.1 | 节点 | `col`、`row`、`card`、`section`、`rule`、`spacer`、`text` |
| M1.1 | 节点 | `kbd`、`badge`、`icon`、`spinner`、`overlay`、`toast` |
| M1.1 | 事件 | `ack`、`error`、`features`、`focus`、`gone`、`resize`、`visible` |
| M1.1 | RPC | `negotiate_protocol`、`get_state` |
| M1.2 | 键位 | `tui.input.newLine`、`tui.input.submit`、`app.interrupt` |
| M1.2 | 节点 | `editor`、`input`、`button`、`buttons`、`md` |
| M1.2 | 操作 | `add`、`set`、`text`、`splice`、`move`、`del`、`settle` |
| M1.2 | 操作 | `focus`、`reveal`、`scroll`、`suspend`、`resume` |
| M1.2 | 事件 | `edit`、`editing`、`send` |
| M1.2 | RPC | `prompt`、`abort`、`get_messages` |
| M1.3 | 事件 | `activate`、`action` |
| M1.4 | 命令 | `exit`、`quit` |
| M1.4 | 别名 | `q=quit` |
| M1.4 | 键位 | `app.exit` |
| M1.4 | RPC | `resume` |

### M2 完整对话与输入体验

[验收条件](acceptance.md#m2-完整对话与输入体验)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M2.1 | 命令 | `hotkeys` |
| M2.1 | 键位 | `tui.editor.selectAll`、`tui.editor.cursorUp`、`tui.editor.cursorDown`、`tui.editor.cursorLeft`、`tui.editor.cursorRight`、`tui.editor.cursorWordLeft`、`tui.editor.cursorWordRight` |
| M2.1 | 键位 | `tui.editor.cursorLineStart`、`tui.editor.cursorLineEnd`、`tui.editor.jumpForward`、`tui.editor.jumpBackward`、`tui.editor.pageUp`、`tui.editor.pageDown`、`tui.editor.deleteCharBackward` |
| M2.1 | 键位 | `tui.editor.deleteCharForward`、`tui.editor.deleteWordBackward`、`tui.editor.deleteWordForward`、`tui.editor.deleteToLineStart`、`tui.editor.deleteToLineEnd`、`tui.editor.yank`、`tui.editor.yankPop` |
| M2.1 | 键位 | `tui.editor.undo`、`tui.editor.redo`、`tui.editor.spellingSuggestions`、`app.clear`、`app.history.search`、`tui.input.copy` |
| M2.1 | 事件 | `undo` |
| M2.2 | 键位 | `tui.input.tab` |
| M2.2 | RPC | `predict_word`、`predict_word_feedback` |
| M2.3 | 键位 | `app.clipboard.pasteImage`、`app.clipboard.pasteTextRaw` |
| M2.3 | 节点 | `attachment`、`image` |
| M2.4 | 键位 | `app.display.reset`、`app.thinking.toggle` |
| M2.4 | 状态栏 | `pi`、`status`、`model`、`mode`、`path`、`git`、`pr` |
| M2.4 | 状态栏 | `subagents`、`token_in`、`token_out`、`token_total`、`token_rate`、`cost`、`context_pct` |
| M2.4 | 状态栏 | `context_total`、`time_spent`、`time`、`session`、`hostname`、`cache_read`、`cache_write` |
| M2.4 | 状态栏 | `cache_hit`、`cache`、`session_name`、`usage`、`collab`、`stream`、`vim` |
| M2.4 | 状态栏 | `tree` |
| M2.4 | 节点 | `code`、`diff`、`ansi`、`math`、`media`、`kv`、`table` |
| M2.4 | 节点 | `json`、`shimmer`、`elapsed`、`progress`、`rate`、`status`、`seg` |
| M2.5 | 命令 | `copy`、`open` |
| M2.5 | 键位 | `app.transcript.pageUp`、`app.transcript.pageDown`、`app.transcript.halfPageUp`、`app.transcript.halfPageDown`、`app.transcript.previousPrompt`、`app.transcript.nextPrompt`、`app.transcript.search` |
| M2.5 | 键位 | `app.transcript.selectLeft`、`app.transcript.selectRight`、`app.transcript.selectUp`、`app.transcript.selectDown`、`app.transcript.selectLineStart`、`app.transcript.selectLineEnd`、`app.transcript.clearSelection` |
| M2.5 | 键位 | `app.transcript.copySelection`、`app.transcript.lineUp`、`app.transcript.lineDown`、`app.transcript.top`、`app.transcript.bottom`、`app.clipboard.copyLine`、`app.clipboard.copyPrompt` |
| M2.5 | 键位 | `app.links.hint` |
| M2.5 | 事件 | `range`、`hold` |
| M2.5 | RPC | `get_last_assistant_text`、`get_messages_page` |
| M2.6 | 命令 | `retry`、`queue` |
| M2.6 | 键位 | `app.message.followUp`、`app.retry`、`app.message.dequeue` |
| M2.6 | RPC | `steer`、`follow_up`、`remove_queued_message`、`promote_queued_message`、`abort_and_prompt`、`abort_and_restore_queue`、`abort_and_deliver_queue` |
| M2.6 | RPC | `set_steering_mode`、`set_follow_up_mode`、`set_interrupt_mode`、`set_auto_retry`、`abort_retry` |
| M2.7 | 命令 | `btw` |
| M2.7 | 键位 | `app.btw.inject`、`app.btw.fold` |
| M2.7 | RPC | `btw`、`btw_cancel`、`get_btw_history` |

### M3 完整工具与交互

[验收条件](acceptance.md#m3-完整工具与交互) · [工具、审批、表单与计划审阅定稿](ui/m3-ui-decisions.md)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M3.1 | 命令 | `tools`、`force` |
| M3.1 | 别名 | `force:=force` |
| M3.1 | 键位 | `app.tools.expand`、`app.tools.toggleVisibility` |
| M3.1 | 内置工具 | `read`、`bash`、`edit`、`ast_grep`、`ast_edit`、`ask`、`debug` |
| M3.1 | 内置工具 | `eval`、`github`、`gitlab`、`glob`、`grep`、`find`、`lsp` |
| M3.1 | 内置工具 | `checkpoint`、`rewind`、`context_notes`、`new_context`、`security_scan`、`task`、`wait` |
| M3.1 | 内置工具 | `todo`、`web_search`、`write`、`memory_edit`、`retain`、`recall`、`reflect` |
| M3.1 | 内置工具 | `learn`、`manage_skill` |
| M3.1 | 隐藏工具 | `yield`、`goal`、`think`、`video_read` |
| M3.1 | 特殊工具 | `resolve`、`reject`、`propose`、`report_issue` |
| M3.1 | 节点 | `tool` |
| M3.1 | 事件 | `toggle` |
| M3.3 | 命令 | `forget-approvals` |
| M3.3 | 键位 | `app.approval.approve` |
| M3.4 | 键位 | `tui.select.up`、`tui.select.down`、`tui.select.pageUp`、`tui.select.pageDown`、`tui.select.confirm`、`tui.select.cancel`、`app.ask.hide` |
| M3.4 | 键位 | `app.ask.note` |
| M3.4 | 节点 | `list`、`item`、`tabs`、`menu`、`picker`、`rows` |
| M3.4 | 事件 | `change`、`select` |
| M3.4 | RPC | `set_ask_dialog` |
| M3.5 | 命令 | `plan`、`plan-review` |
| M3.5 | 键位 | `app.plan.toggle` |
| M3.5 | 节点 | `doc`、`checklist` |
| M3.5 | 事件 | `comment`、`uncomment` |

### M4 完整会话与工作台

[验收条件](acceptance.md#m4-完整会话与工作台) · [会话与工作台定稿](ui/m4-ui-decisions.md)

`/git` 打开[只读审阅](ui/m4-ui-decisions.md#只读审阅)。默认查看整个工作树，干净时查看 HEAD，指定修订时查看该次提交。消息里的「审阅」只看本轮记录。暂存、手动提交和撤销另走原生写入入口，`/commit` 显式发起代理提交。

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M4.1 | 命令 | `move`、`wt`、`add-dir`、`remove-dir`、`dirs`、`git`、`commit` |
| M4.1 | 别名 | `cd=move`、`worktree=wt` |
| M4.2 | 命令 | `session`、`new`、`resume`、`rename`、`delete`、`pin`、`unpin` |
| M4.2 | 子命令 | `session info`、`session delete`、`session pin`、`session unpin` |
| M4.2 | 键位 | `app.session.new`、`app.session.resume`、`app.session.togglePath`、`app.session.toggleSort`、`app.session.rename`、`app.session.delete`、`app.session.deleteNoninvasive` |
| M4.2 | 键位 | `app.session.pin`、`app.session.unpin` |
| M4.2 | RPC | `new_session`、`open_session`、`get_entries`、`set_session_name` |
| M4.3 | 命令 | `branch`、`tree`、`fork` |
| M4.3 | 别名 | `rewind=branch` |
| M4.3 | 子命令 | `fork pane`、`fork window`、`fork tab` |
| M4.3 | 键位 | `app.session.tree`、`app.session.fork`、`app.session.family`、`app.tree.previousBranch`、`app.tree.nextBranch`、`app.tree.graph` |
| M4.3 | 节点 | `tree` |
| M4.3 | RPC | `get_tree`、`branch`、`fork`、`navigate_tree`、`abort_branch_summary`、`set_label`、`get_branch_messages` |
| M4.4 | 命令 | `restart` |
| M4.4 | 键位 | `app.session.observe` |
| M4.4 | 事件 | `checkout` |
| M4.4 | RPC | `get_session_lease`、`switch_session` |
| M4.5 | 命令 | `context`、`compact`、`shake`、`handoff`、`clear`、`fresh` |
| M4.5 | 子命令 | `compact remote`、`compact snapcompact`、`compact handoff`、`compact spotlight`、`compact shake`、`compact smolscan`、`compact soft` |
| M4.5 | 子命令 | `shake elide`、`shake images`、`shake thinking` |
| M4.5 | RPC | `clear_context`、`compact`、`set_auto_compaction`、`handoff` |
| M4.6 | 命令 | `memory`、`export`、`share`、`dump` |
| M4.6 | 子命令 | `dump all`、`dump anon`、`memory view`、`memory stats`、`memory diagnose`、`memory queue`、`memory sync` |
| M4.6 | 子命令 | `memory clear`、`memory reset`、`memory enqueue`、`memory rebuild`、`memory mm list`、`memory mm show`、`memory mm refresh` |
| M4.6 | 子命令 | `memory mm history`、`memory mm seed`、`memory mm delete`、`memory mm reload` |
| M4.6 | RPC | `export_html` |

### M5 模型与运行配置

[验收条件](acceptance.md#m5-模型与运行配置)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M5.1 | 命令 | `login`、`logout`、`setup`、`secrets` |
| M5.1 | 别名 | `providers=setup` |
| M5.1 | 子命令 | `setup providers`、`secrets list`、`secrets add`、`secrets rm` |
| M5.1 | RPC | `get_login_providers`、`login`、`get_logout_accounts`、`logout` |
| M5.2 | 命令 | `model`、`switch`、`fast`、`ultrafast`、`slow`、`extended-context`、`modelpreset` |
| M5.2 | 命令 | `sampling`、`effort`、`advisor` |
| M5.2 | 别名 | `models=model` |
| M5.2 | 子命令 | `extended-context on`、`extended-context off`、`extended-context status`、`modelpreset list`、`modelpreset save`、`modelpreset switch`、`modelpreset clear` |
| M5.2 | 子命令 | `modelpreset delete`、`sampling temperature`、`sampling top_p`、`sampling top_k`、`effort off`、`effort minimal`、`effort low` |
| M5.2 | 子命令 | `effort medium`、`effort high`、`effort xhigh`、`effort max`、`effort persistent`、`effort auto`、`advisor on` |
| M5.2 | 子命令 | `advisor off`、`advisor status`、`advisor dump`、`advisor configure` |
| M5.2 | 键位 | `app.thinking.cycle`、`app.model.cycleForward`、`app.model.cycleBackward`、`app.model.select`、`app.model.selectTemporary` |
| M5.2 | 节点 | `effort` |
| M5.2 | RPC | `set_fast_mode`、`set_slow_mode`、`set_model`、`cycle_model`、`get_available_models`、`get_model_picker`、`set_thinking_level` |
| M5.2 | RPC | `cycle_thinking_level`、`get_available_thinking_levels`、`set_cache_warming` |
| M5.3 | 命令 | `settings` |
| M5.3 | 节点 | `prefs` |
| M5.3 | 事件 | `theme`、`motion` |
| M5.5 | 命令 | `usage` |
| M5.5 | 子命令 | `usage show`、`usage reset` |
| M5.5 | 节点 | `meter` |
| M5.5 | RPC | `get_session_stats` |

### M6 Agent 与高级工作流

[验收条件](acceptance.md#m6-agent-与高级工作流)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M6.1 | 命令 | `agents`、`hub`、`tan` |
| M6.1 | 别名 | `subagents=hub` |
| M6.1 | 键位 | `app.agents.hub` |
| M6.1 | 节点 | `agent` |
| M6.1 | RPC | `set_subagent_subscription`、`set_event_filter`、`get_subagents`、`get_subagent_messages`、`cancel_subagent`、`steer_subagent` |
| M6.2 | 命令 | `jobs`、`todo` |
| M6.2 | 子命令 | `todo edit`、`todo copy`、`todo expand`、`todo collapse`、`todo export`、`todo import`、`todo append` |
| M6.2 | 子命令 | `todo start`、`todo done`、`todo drop`、`todo rm`、`jobs full`、`jobs kill` |
| M6.2 | RPC | `set_todos` |
| M6.3 | 命令 | `goal`、`guided-goal`、`loop`、`precise`、`vibe`、`prewalk`、`ratchet` |
| M6.3 | 命令 | `schedule`、`pause` |
| M6.3 | 子命令 | `goal set`、`goal show`、`goal pause`、`goal resume`、`goal drop`、`goal budget`、`prewalk restart` |
| M6.3 | 子命令 | `prewalk off`、`schedule list`、`schedule cancel` |
| M6.3 | RPC | `goal` |
| M6.4 | 命令 | `security`、`skillful`、`omfg`、`cleanse` |
| M6.4 | 子命令 | `security plan`、`security scan`、`security status`、`security cancel`、`security scans`、`security show`、`security import` |
| M6.4 | 子命令 | `security export`、`security validate`、`security compare`、`security disposition`、`skillful on`、`skillful off`、`skillful status` |
| M6.5 | 命令 | `collab`、`join`、`leave` |
| M6.5 | 子命令 | `collab view`、`collab list`、`collab status`、`collab stop` |

### M7 命令与扩展生态

[验收条件](acceptance.md#m7-命令与扩展生态)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M7.1 | 命令 | `changelog` |
| M7.1 | 子命令 | `changelog full`、`changelog last` |
| M7.1 | RPC | `get_available_commands` |
| M7.2 | 命令 | `reload` |
| M7.2 | 别名 | `refresh=reload` |
| M7.2 | 子命令 | `reload tree`、`reload keep` |
| M7.3 | 命令 | `marketplace`、`plugins`、`skills`、`extensions` |
| M7.3 | 别名 | `status=extensions`、`plugin=plugins` |
| M7.3 | 子命令 | `marketplace add`、`marketplace remove`、`marketplace update`、`marketplace list`、`marketplace discover`、`marketplace install`、`marketplace uninstall` |
| M7.3 | 子命令 | `marketplace installed`、`marketplace upgrade`、`marketplace help`、`plugins list`、`plugins enable`、`plugins disable`、`skills search` |
| M7.3 | 子命令 | `skills install`、`skills installed`、`skills update`、`skills learned`、`skills forget` |
| M7.4 | 命令 | `mcp` |
| M7.4 | 子命令 | `mcp add`、`mcp list`、`mcp remove`、`mcp test`、`mcp reauth`、`mcp unauth`、`mcp enable` |
| M7.4 | 子命令 | `mcp disable`、`mcp reconnect`、`mcp reload`、`mcp resources`、`mcp prompts`、`mcp notifications`、`mcp help` |
| M7.5 | 扩展接口 | `timeoutStartsOnPresentation`、`supportsEditor`、`select`、`searchSelect`、`confirm`、`openTerminal`、`input` |
| M7.5 | 扩展接口 | `askDialog`、`formDialog`、`declinableFormDialog`、`approve`、`notify`、`onTerminalInput`、`rerenderMessage` |
| M7.5 | 扩展接口 | `refreshTranscript`、`getLinkClicksAvailable`、`setStatus`、`setWorkingMessage`、`setWidget`、`setFooter`、`setHeader` |
| M7.5 | 扩展接口 | `setTitle`、`custom`、`setEditorText`、`pasteToEditor`、`getEditorText`、`editor`、`addAutocompleteProvider` |
| M7.5 | 扩展接口 | `composer`、`theme`、`getAllThemes`、`getTheme`、`setTheme`、`getToolsExpanded`、`setToolsExpanded` |
| M7.5 | 节点 | `el` |
| M7.5 | RPC | `set_host_tools`、`set_host_uri_schemes` |

### M8 系统集成与特殊能力

[验收条件](acceptance.md#m8-系统集成与特殊能力)

| 切片 | 类型 | 标识符 |
| --- | --- | --- |
| M8.1 | 命令 | `browser`、`computer`、`ssh` |
| M8.1 | 子命令 | `browser headless`、`browser visible`、`ssh add`、`ssh list`、`ssh remove`、`ssh help` |
| M8.1 | 键位 | `app.suspend` |
| M8.1 | 节点 | `shell` |
| M8.1 | RPC | `bash`、`abort_bash` |
| M8.2 | 命令 | `local` |
| M8.2 | 键位 | `app.editor.external`、`app.local.open` |
| M8.3 | 命令 | `live` |
| M8.3 | 键位 | `app.stt.pushToTalk`、`app.stt.toggle`、`app.live.toggle` |
| M8.3 | 事件 | `audio-endpoints`、`live-ended`、`live-levels` |
| M8.3 | RPC | `live_start`、`live_connect`、`live_stop`、`live_mute`、`dictation_start`、`dictation_stop` |
| M8.4 | 命令 | `record` |
| M8.5 | 命令 | `debug`、`trace`、`stats`、`perf` |
| M8.5 | 子命令 | `debug open-artifacts`、`debug performance`、`debug work`、`debug dump`、`debug memory`、`debug logs`、`debug system` |
| M8.5 | 子命令 | `debug terminal`、`debug protocols`、`debug request`、`debug raw-sse`、`debug remote-debugger`、`debug transcript`、`debug clear-cache` |
| M8.5 | 节点 | `chart`、`web` |
