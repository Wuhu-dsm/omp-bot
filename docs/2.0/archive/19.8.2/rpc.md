# 现成 RPC 的 78 个命令与事件边界

> 归档说明：本文件保留 OMP `v19.8.2` 早期调研快照，仅供追溯历史边界。当前版本能力与状态以 [capabilities.md](../../capabilities.md) 与 [acceptance.md](../../native-selection/acceptance.md) 为准。

[返回总方案](../../README.md) · [斜杠命令](commands.md) · [流程差异](workflows.md) · [实测记录](../../evidence.md)

以 [v19.8.2 协议文档](https://github.com/can1357/oh-my-pi/blob/e3b95344b3f24c7bbe42c9e482b05419cd337a00/docs/rpc.md)、[命令联合类型](https://github.com/can1357/oh-my-pi/blob/e3b95344b3f24c7bbe42c9e482b05419cd337a00/packages/coding-agent/src/modes/rpc/rpc-types.ts)、[实际分派](https://github.com/can1357/oh-my-pi/blob/e3b95344b3f24c7bbe42c9e482b05419cd337a00/packages/coding-agent/src/modes/rpc/rpc-mode.ts)和 [wire 定义](https://github.com/can1357/oh-my-pi/tree/e3b95344b3f24c7bbe42c9e482b05419cd337a00/packages/coding-agent/src/modes/rpc/wire)交叉核对。下文文件名相对 `packages/coding-agent/src/modes/rpc/`。**每行第一列都是已存在的命令**。只需第二列时无需改源码。第三列说明完整 TUI 操作中还需原生补充的部分或桌面的验收责任，不代表整行要重做。

## 连接与输入

| 命令 | 可以直接复用 | 限制及验收 |
|---|---|---|
| `negotiate_protocol` | 从 ready 的版本 1 协商到 2 | 桌面先装好启动弹窗接收器，等协商成功再依赖分块 |
| `prompt` | 文字、图片、流中指定投递方式、共享命令、技能、输入钩子 | 位置化富文本和显式命令失败语义需补。对照裸文本、命令、拦截、排队和失败 |
| `steer` | 向正在进行的推理补充消息和图片 | 按实际消息事件确认。独立命令不承诺对应的 prompt_result |
| `follow_up` | 后续输入和图片 | 使用队列快照，已交给内核的条目不由 GUI 自动重发 |
| `remove_queued_message` | 指定队列按文本撤回首个匹配，回传可恢复信息 | 保持 TUI 首匹配无需改。若 GUI 可点选同文不同图的第二条，才补稳定条目标识 |
| `promote_queued_message` | 按消息文本将下一轮输入提升为插话 | 查 promoted 与新队列，已取走的输入不可假报成功 |
| `abort` | 打断当前会话工作，通知目标控制器及内建命令 | 不代表已清空队列或取消独立后台任务 |
| `abort_and_prompt` | 先打断再投递新输入 | 与 prompt 一样区分同步本地完成、受理、最终状态 |
| `abort_and_restore_queue` | 先收回队列再打断，包含部分已出队但未记录的用户输入 | 桌面恢复原文和图，测大图片、用户已有草稿、回执丢失 |
| `abort_and_deliver_queue` | 空回车中断并让内核交付队列 | 回读 aborted，条件不满足为正常无动作 |
| `resume` | 同一上下文继续生成，等价继续类快捷输入 | 打开旧会话另用 open_session 等。后续错误可晚于回执 |
| `set_steering_mode` | 设置单条或全部插话 | 读取实际 steeringMode |
| `set_follow_up_mode` | 设置单条或全部后续投递 | 读取实际 followUpMode |
| `set_interrupt_mode` | 立即打断或等待 | 对照忙时输入，不在窗口另设消费时钟 |
| `set_event_filter` | 选择会话事件，可切 full 或 delta | 事件过滤不覆盖所有通知。delta 缺累计副本，按消息与内容块合并，结束帧校正 |
| `set_ask_dialog` | 开启结构化多问题交互 | 启动期可先于其他响应。不开启时可能经选择和编辑框交互 |
| `get_available_commands` | 获取当前可发现命令及来源 | 不可作为 TUI 全集或所有参数能执行的证明。需扩充操作结果与条件 |

## 会话、历史和上下文

| 命令 | 可以直接复用 | 限制及验收 |
|---|---|---|
| `new_session` | 新建，可指定父会话或未占用 ID | 扩展可取消。创建成功后再换可见会话 |
| `open_session` | 按目录或会话 ID 打开，允许新建，已打开时可无动作 | 无匹配可能新建。严格只恢复指定会话时需先核对目标，不能把新建当成功续写 |
| `switch_session` | 切到现有路径或 ID，可显式覆盖模型 | 处理失败、取消、目标模型不可用。工作区访问由桌面限定 |
| `clear_context` | 就地清上下文并保留会话身份，丢弃旧待发项 | 忙时可能拒绝，不能清界面后假装已执行 |
| `get_state` | 模型、思考、速度、忙闲、队列、目标、Todo、上下文、系统提示、工具 | 缺完整面板、计划审阅、对话恢复与全部任务状态。限定向页面投影的字段 |
| `get_entries` | 追加顺序的持久条目、叶节点、since 增量 | 未知游标重取。不能当成跨进程实时事件回放 |
| `get_tree` | 完整树与活动叶 | 桌面绘制和筛选。大树需协议 v2，超逻辑上限再补原生分页 |
| `get_messages` | 当前内存消息 | 不含所有历史分支，长会话优先分页 |
| `get_messages_page` | 按稳定内存快照分页。默认 100 条，上限 256 条，页预算 768 KiB | `rpc-messages.ts`。流中或压缩中可返回 session_busy，游标失效重启该快照 |
| `get_branch_messages` | 当前分支消息 | 树与分支变化以回读为准 |
| `get_last_assistant_text` | 最近助手纯文本 | 只覆盖最后文本复制，多目标和富媒体复制由桌面展示层补足 |
| `branch` | 在指定条目分支并获得选中文本 | 验证取消、草稿与原图。文件回滚不是此命令 |
| `fork` | 从空闲会话快照分叉，可指定条目 | `handleRpcSessionChange` 强制 requireIdle。TUI 携带运行中 Bash 的分叉需要改 OMP |
| `navigate_tree` | 树导航，可附摘要指令，返回取消、编辑器信息等 | 需补 `keepPart` 和重新作答。现有分派遇 `reopenAsk` 返回 `ask_reanswer_unsupported`。桌面不修改日志父链 |
| `abort_branch_summary` | 中止分支摘要 | 树选择恢复取原生结果 |
| `set_label` | 写入或移除条目标签 | 区分条目标签和会话名 |
| `set_session_name` | 手动改名 | CLI RPC 关闭自动标题，自动标题与重规划刷新需另接 |
| `get_session_stats` | 会话用量、成本等统计 | 全局订阅与年度报告另走原生统计 |
| `get_session_lease` | 查询一组会话 ID 的持有和未知情况 | 只查租约，无法替代工作区服务控制或接管 |
| `export_html` | 调用原生导出 | 桌面负责目的路径选择、覆盖确认、打开和失败反馈 |
| `compact` | 按指令压缩 | 压缩进度用事件，手工取消和特定策略面板核对原流程 |
| `handoff` | 调用 session.compact 的 handoff 模式 | 不能推定另建进程或会话，读回结果与后续上下文 |
| `set_auto_compaction` | 切换自动压缩 | 阈值、方法顺序、按模型配置另属设置 |
| `set_cache_warming` | 原生缓存预热策略 | 区分策略配置和真实预热成功 |
| `set_auto_retry` | 开关自动重试 | 重试次数和链式回退另属设置 |
| `abort_retry` | 停止重试 | 重试终结与整轮结束分开显示 |

## 模型、身份与运行能力

| 命令 | 可以直接复用 | 限制及验收 |
|---|---|---|
| `get_available_models` | 已发现模型 | 不代表全部账号、隐藏模型和角色设置 |
| `get_model_picker` | 查询、限制行数、模型选择数据 | 完整模型中心见[设置](../../settings.md) |
| `set_model` | 供应商、模型、可选思考及 role | 与 TUI 临时选择和持久绑定分别验，不从名称推断作用域 |
| `cycle_model` | 原生轮换 | 可空结果，桌面显示实际模型 |
| `get_available_thinking_levels` | 查询当前可选等级 | 根据模型刷新，包括不支持思考的情况 |
| `set_thinking_level` | 原生设置 | 区分 configuredThinkingLevel 与本轮实际档位 |
| `cycle_thinking_level` | 原生循环 | 按返回值刷新 |
| `set_fast_mode` | 切换加速 | 启用与生效分开，按模型及供应商判断 |
| `set_slow_mode` | 切换低优先级 | 检查支持情况及 session/global 范围 |
| `get_login_providers` | 可登录的 OAuth 提供方 | 进程先得能启动。不等于任意自定义模型端点 |
| `login` | 打开授权 URL、回填支持的授权码、警告确认 | 前置交互和秘密追问受限。全新环境首次设置需补 |
| `get_logout_accounts` | 按供应商列可注销账号 | 不包含完整优先策略 |
| `logout` | 指定凭据注销 | 只用返回的账号 ID。默认 `disconnect` 在部分供应商还会撤销远端授权，需补 `sign-out-local` 才可独立提供本机退出 |
| `goal` | get、create、pause、resume、drop 与目标变化事件 | 默认延续策略、受限工具、替换、预算修改、引导式访谈见[工作流](workflows.md) |
| `set_todos` | 提交阶段列表，读回 todoPhases | 用同一后端，确认后再更新。配置外部后端走插件路径 |
| `bash` | 执行命令，可按 ready 声明选择排除上下文 | 不能替代 PTY 键盘、尺寸和附着，也不直接覆盖 Python 前缀 |
| `abort_bash` | 中止前台 Bash | 不提供任意后台作业单停 |
| `set_host_tools` | 注册宿主工具、接收调用和取消、发回增量和结果 | 只有宿主独有功能才使用，不用此入口重造内核工具 |
| `set_host_uri_schemes` | 注册宿主资源读写协议 | 桌面授权、取消和资源范围。不能开放无约束 URL 访问 |
| `set_subagent_subscription` | off、progress、events | 先订阅再快照，按实例合并 |
| `get_subagents` | 当前登记的子代理 | 缺完整历史、复活与焦点语义 |
| `get_subagent_messages` | 按子代理或登记的文件地址，按字节继续读 | 验证轮换、最后半行、过期标识、无磁盘记录 |
| `cancel_subagent` | 按活动 ID 单停 | 检查 cancelled。不可失配后改为终止主会话 |
| `steer_subagent` | 按活动 ID 补充文字 | 不提供全部复活、附件和子会话控制能力 |

## 旁问、语音与预测

| 命令 | 可以直接复用 | 限制及验收 |
|---|---|---|
| `btw` | 临时旁问、结果记录与增量 | TUI 追问、分支、注入与并行话题逐一对照，不能把旁问文本重新作为主轮 prompt |
| `btw_cancel` | 取消指定记录 | 用记录 ID 与所属会话关联 |
| `get_btw_history` | 取旁问历史 | RpcBtwHistoryRecord 省略 title，需同款标题时补原生投影 |
| `live_start` | 同会话启动实时语音 | 设备与权限由所在系统控制，测试无法打开设备 |
| `live_connect` | 提交 SDP 建连 | 区分媒体由宿主管理和本机音频两条路径，处理挂断 |
| `live_mute` | 设置静音 | 以状态回传为准，不改变系统音量 |
| `live_stop` | 停止语音 | 音频设备与 UI 焦点释放 |
| `dictation_start` | 按 captureId 开始听写 | 只改草稿，录制手势由桌面决定 |
| `dictation_stop` | 停止并等待转写 | 迟到文字不得覆盖其他窗口或新草稿 |
| `predict_word` | 文本与 UTF-16 光标产生后缀 | 不是文件、技能、表情和扩展提供的全部补全 |
| `predict_word_feedback` | 反馈采纳或拒绝 | 对应原始光标与建议，覆盖中文和组合字符 |

## 命令之外的帧也属于协议

`wire/rpc-wire.schema.json` 的 `x-rpc` 指向以下联合，`rpc-session-events.ts` 在筛选之前给消息标识，跨进程不能把这些标识当成持久条目 ID。每组列出原生已有的名称，桌面订阅后做显示与对账。

| 数据流 | 帧 | 必须保留的区别 |
|---|---|---|
| 会话运行 | `agent_start`、`agent_end`、`turn_start`、`turn_end` | 一次运行可能有多轮，yielded 为 false 时还可能有后续动作 |
| 消息与工具 | `message_start`、`message_update`、`message_end`、`tool_execution_start`、`tool_execution_update`、`tool_stream_update`、`tool_execution_end` | 分别按消息、内容块和调用归属，错误属于具体工具。嵌套消息不能打断外层归属 |
| 压缩和重试 | `auto_compaction_start`、`auto_compaction_end`、`manual_compaction_start`、`manual_compaction_end`、`auto_retry_start`、`auto_retry_end`、`retry_fallback_applied`、`retry_fallback_succeeded` | 分别标明自动、手工、回退已采用、回退成功 |
| 模型状态 | `cache_warming_start`、`cache_warming_end`、`model_changed`、`thinking_level_changed`、`config_warnings_changed` | 有效值、后台活动和告警分开展示 |
| 顾问与提醒 | `advisor_cost_changed`、`advisor_yielded`、`advisor_catchup_start`、`advisor_catchup_end`、`ttsr_triggered`、`todo_reminder`、`todo_auto_clear` | 费用、让出、补审、规则与任务清理，不能猜测为主会话回复 |
| 其他会话事件 | `irc_message`、`notice`、`goal_updated`、`queue_update` | 按来源分区，队列缩短不证明用户消息已经落盘 |
| 协议通知 | `ready`、`prompt_result`、`session_settled`、`extension_error`、`available_commands_update`、`command_output`、`session_info_update`、`config_update`、`rpc_frame_error` | 与 `response` 分离。命令输出没有普遍请求归属，`config_update` 不是全设置快照 |
| 代理与侧问 | `subagent_lifecycle`、`subagent_progress`、`subagent_event`、`btw_delta`、`btw_record` | 按代理与话题 ID 展示，订阅等级决定粒度 |
| 音频 | `live_phase`、`live_levels`、`live_transcript`、`live_end`、`dictation_state`、`dictation_transcript`、`dictation_end` | 对话与草稿听写分别收尾 |
| UI 请求 | `extension_ui_request` 的 `select`、`confirm`、`input`、`editor`、`ask`、`form`、`cancel`、`notify`、`setStatus`、`setWidget`、`setTitle`、`set_editor_text`、`open_url` | 只有需答复的请求发 `extension_ui_response`。保留原始选项值，翻译仅限显示，取消按 ID 结清。组件工厂和非结构式交互见[工具分册](tools.md) |
| 宿主调用 | `host_tool_call`、`host_tool_cancel`、`host_uri_request`、`host_uri_cancel` | 回传 `host_tool_update`、`host_tool_result`、`host_uri_result`，只允许本次注册并经宿主授权的能力 |

## 传输、失败与并发约束

1. **启动。** 使用标准输入输出上的自定义 JSONL。标准错误独立读取。`ready` 只表明协议已就绪，扩展初始化仍可能等待对话。启动时即处理 UI，不能让队列中的一般命令堵住回答。恢复失败可能在 ready 前发 notice 并退出。用 `get_state` 和命令目录确认会话可用。
2. **分帧。** 按 ready 公告处理。该版本标准输出单物理帧含换行最大 1 MiB，协商成功后超大对象通过 `rpc_chunk` 连续发出，逻辑重组上限 64 MiB。输入仍为单行，不接收分块，超 64 MiB 报解析错误。大媒体如超限应评估现有引用和原生附件入口，不能靠任意本机路径绕过授权。`rpc-output.ts` 的积压、合并和溢出行为须做慢读测试。
3. **受理和完成。** 请求都带 ID。按 ID 关联 response，不能按相邻行匹配。同步内建命令返回 `data.agentInvoked=false` 时已经结束，不等 prompt_result。其余已受理的 prompt 或 abort_and_prompt 处理匹配的 prompt_result，包含 completed、aborted、error。单独的 steer、follow_up、resume 不能照套此规则。工具拒绝看 tool_execution_end，不能用 prompt_result 的成功覆盖。
4. **空闲和关闭。** `agent_end`、让出本轮、`session_settled`、可以销毁进程是不同条件。允许后台作业、定时器、代理、服务和待答窗口按原生语义存活。禁止窗口隐藏就关闭。关闭 stdin 触发原生清理，读完 stdout 与退出码再收尾。失联期间写入结果未知时先查持久记录，不能自动重发或重批。
5. **客户端选择。** `rpc-client.ts` 有自定义启动器、v2 解帧、订阅和分页，默认以 Bun 启动 rpc，内部还用 Bun 环境与休眠，未覆盖全部原始协议。先验证宿主运行时可否直接加载或仅抽离已有纯编解码。如果用 Node 宿主，按同版 wire 契约接标准管道，禁止为复用某个包装器再起业务服务。`wire/index.ts`、`wire/commands.ts` 和 `rpc-types.ts` 有各自的作者入口，改命令时一起更新分派、类型、生成定义和必要客户端，运行上游 `gen:rpc` 以及 `test/rpc-wire` 一致性检查。
