# 调研证据与复核办法

[返回总方案](README.md) · [原生 RPC 表](archive/19.8.2/rpc.md) · [逐视图索引](views.md)

## 基线及证据等级

本次从上游独立取材。用 [oh-my-pi v19.8.2](https://github.com/can1357/oh-my-pi/tree/e3b95344b3f24c7bbe42c9e482b05419cd337a00) 和 `@oh-my-pi/pi-coding-agent@19.8.2`。标签对应 `e3b95344b3f24c7bbe42c9e482b05419cd337a00`。比对发布包与 Git 标签的 `packages/coding-agent/src/modes`，目录递归比较无差异。未以已有桌面功能、补丁或包结构作为需求基线。后文源码路径以该 coding-agent 包的 `src` 为根。

- **源码核查**覆盖下列固定清单及调用条件。分三路并行查命令与附属应用、交互与视图、工具与扩展，再独立核对 RPC 分派、设置宿主、交互宿主和实际协议输出。逐项查可行性与实际跑过的场景分开记录。
- **运行实测**仅指本页列出的原版进程实验。用 macOS arm64、Bun 1.4.5、临时工作区、独立 HOME、临时配置与会话路径。模型回复由上游自带的[本地测试服务](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/test/rpc-wire/fake-openai-server.ts)在回环地址提供，没使用个人密钥或付费模型。运行的 OMP 会话、工具、协议和持久化均为原版。
- **设计提议**表示已有可追溯入口和需补的能力，尚未在 Fork 或桌面实现。未执行账号注销、实际分享、直播、安装、真实设备操作、付费基准等有外部影响的行为。没有开启可见桌面窗口。未逐项完成 TUI 对 GUI 的运行验收。

## 独立清单对账

| 从哪里枚举 | 本次核对结果 | 去哪里看 |
|---|---|---|
| [RPC schema](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/wire/rpc-wire.schema.json) 中 `x-rpc.commands` 和 `RpcAgentEvent` 的各分支 | 78 个命令在首列各有一行，35 个核心事件类型逐名命中。UI、宿主、语音等其他帧分列 | [协议](archive/19.8.2/rpc.md) |
| [内置命令表](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/slash-commands/builtin-registry.ts) 八组定义 | 96 主名、11 别名，按注册键反查无遗漏。13 仅共享处理器、38 双路径、45 仅 TUI。31 条带声明的子命令共 164 项，逐组保留顺序 | [命令](archive/19.8.2/commands.md) |
| `get_available_commands`、加载器和激活规则 | 另核文件、三个自带自定义命令及实验扩展。焦点、来宾、内联和特殊输入有各自入口。运行时覆盖同名命令时须重取来源 | [流程](archive/19.8.2/workflows.md)和[命令](archive/19.8.2/commands.md) |
| 合并应用与 TUI 的按键定义，按动作 ID 去重。另取 `STATUS_LINE_SEGMENT_IDS` | 68 个应用动作加 34 个通用动作，共 102 个。29 个状态项逐名命中。局部键、鼠标、手势、悬浮及焦点规则单列 | [交互](interaction.md) |
| `tools/builtin-names.ts`、`special-tools.ts`、`internal-urls/router.ts`、工具工厂和展示注册 | 30 个普通、4 个隐藏、4 个特殊工具，另列动态工具、命名空间及 21 个地址。41 个字面量展示键全命中，文件数与注册键数不同 | [工具](archive/19.8.2/tools.md) |
| `extensibility/extensions/types.ts` 的 `ExtensionUIContext` 顶层成员 | 35 项逐名命中，另列编辑器子接口、可执行工厂与回调边界 | [工具](archive/19.8.2/tools.md) |
| `orderedSettings()` 与 `createSettingsHost().entries` | 713 个路径全部命中。540 个通用行含 64 个带条件、4 个凭据行，另有 173 个路径。38 项带 RPC 默认策略标记，不能推断有效值必然不同 | [设置](settings.md) |
| 枚举 `src` 下全部 `.tsx` 文件，再按目录和文件名拼回相对路径 | 209 个不同路径逐一对应，无缺失或多余。包括 68 个浮层相关文件、8 个应用子目录及 `ui` 外的 19 个文件。另查非 JSX 的挂载和事件处理 | [视图](views.md)和[独立应用](archive/19.8.2/apps.md) |

这些核对能发现漏列名字，不能证明所有分支均运行成功。内置、外部、隐藏、条件启用及只在特定系统存在的能力要分组对照。对未来安装的第三方扩展，完整性单位是扩展所使用的 API 与运行环境。同版空配置的命令列表不能穷举用户将来安装的每个面板。

## 在原版 RPC 上观察到的行为

用 `--mode rpc-ui --offline`。以原生逐行 JSON 通信，从启动即读标准输出，按请求 ID 关联回复，标准错误分开。先核无模型及仅有配置的进程，再用测试服务生成的 `fake/fake-model` 运行真实轮次，结束后关闭测试进程。以下是按字段摘录的观测值，排除路径、密钥和大段原始请求。

| 实验条件及输入 | 观察结果 | 对方案的影响 |
|---|---|---|
| 空配置、无可用模型、受限工具、禁用会话持久化 | 未见 `ready`，标准错误报告没有默认模型，退出码 1 | 不能把首次登录完全寄托于已就绪会话内的 `login` |
| 临时模型配置，`--no-tools --tools read,ask`。发协商、提问、过滤、目录、状态、代理、分页、目标、树、条目、订阅、统计、旁问、模型菜单、思考级别、登录供应商和租约，共 17 条 | 16 成功，`goal` 创建按受限模式拒绝。`ready` 宣告初始 1、支持 1/2、帧上限 1048576、重组上限 67108864。编号 2 的 `set_ask_dialog` 在编号 1 的协商回复前到达 | 回复不按请求顺序匹配，不能根据菜单判断动作可用 |
| 受限、无技能配置与普通全新配置的命令发现。再核显式禁用扩展的测试会话 | 分别为 52（51 内置加 init）、56（另有 green、review、annotate、autoresearch）。后一次测试会话启动推送 53（51 内置加 init、autoresearch） | 取当前实例的目录和变更事件，不把任意一次观测值写死 |
| 模拟服务，受限读和提问工具，持久会话。普通问候，随后请求读取临时 `sample.txt` | 收到 pong。原生 read 调用、工具结果和模型后续回复均含对应的 `offline evidence`。两轮都收到完成和会话结算 | 基础消息、工具和历史走原 RPC |
| 同一受限会话及移除 `--no-tools` 的另一会话分别投递 `/plan` | 两次都触发模型。历史中能看到普通用户消息，返回 pong，`prompt_result.agentInvoked=true`，没有进入计划 | 不能用 `prompt` 试探仅 TUI 的命令。交互命令需要专用入口与明确拒绝 |
| 将 `/stats` 经原文本处理器投递 | 收到无请求 ID 的 `command_output`，`response.data.agentInvoked=false`，没有该请求的 `prompt_result` | 本地命令与模型轮次的完成条件不同。并发输出需要明确归属 |
| 关闭后用 `--resume` 恢复同一会话，再取 `get_messages_page` | 返回 8 条，包含工具往返及上面的普通 `/plan` 消息 | 恢复读取原生持久记录，不另建桌面消息库 |
| 启用 write 与 `always-ask`。让测试服务请求写临时文件，在审批时发送两个相同 follow-up、查询及两次撤回 | 收到 `extension_ui_request`，方法 select、审批标记为真、含工具调用 ID 和三个决定。交错读取只看到 1 条，两个撤回各返回 `removed=true` | 单次快照不证明另一请求丢失。桌面按原顺序响应和重新取数。相同正文不作为稳定主键 |
| 依照上条原请求 ID 返回拒绝 | 工具结束 `isError=true`，临时目标未写入，外层 `prompt_result` 仍为 completed 且 `sessionSettled=true` | 分开判断工具结果、整轮结果和持久副作用。审批拒绝不能展示为写入成功 |
| 移除 `--no-tools`，工具限制为 read、ask，建立、暂停、恢复、丢弃目标 | 四次成功，目标事件依次 active、paused、active、dropped。未观察到自动新轮，默认续跑模式另见流程分册 | 已有目标状态动作，自动续跑及交互停止条件必须另验 |

## 版本变动时如何复核

锁定新标签及发布包版本，重取上表各集合，双向比较增加、删除、别名和来源变化。重读启动准入、分派和实际调用者，即使名称没变也要比较默认值、确认时机和持久化。复跑上面各组，另对同一份初始测试数据各用独立副本跑 TUI 与桌面。先比较模型轮数、工具调用、用户决定、文件副作用、日志和重开状态，再比较所见、焦点与手势。差异回填到对应分册，标明有意差异、阻塞或上游已补，不能用总覆盖百分数替代验收。

## 19.8.4 补充复测与决策依据

此节独立于上文 19.8.2 的原始盘点。对照 [19.8.4 对应源码](https://github.com/can1357/oh-my-pi/tree/8894f6f8e14a056e48b35d0c8d3dd7067f8b2cb2) 和原版发布包，使用 macOS arm64、Bun 1.4.5、独立 HOME、配置、工作目录和会话目录。模型服务只监听本机回环，使用 19.8.2 的[上游测试服务](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/test/rpc-wire/fake-openai-server.ts)。测试实际运行 OMP 及原工具流程，模型内容有脚本控制。没有连接真实模型，没有启动桌面 GUI。

### 进程实验

两个入口各启动两次。共同使用 `--offline --no-extensions --no-skills --no-context-files --no-prewalk --no-rules --no-lsp --model fake/fake-model`，不使用 `--no-tools`。单独保存各自会话。两组使用相同的命令和普通消息，工具白名单、退出方式及通信方式有下述差异。

| 步骤 | RPC | 交互入口 |
|---|---|---|
| 启动 | `--mode rpc-ui --tools read,ask`，独立 `--session-dir` | 普通私有 PTY，`TERM_PROGRAM=omp-desktop-pty-audit`、`OMP_SKIP_SETUP=1`、`--tools read,ask,write --approval-mode always-ask`。完成 TSP 握手 |
| 进入计划并发送 hello | `prompt` 发送 `/plan`，收到 `command_output`，内容为 `Plan mode on`，`agentInvoked=false`。核对 `get_state.planModeEnabled=true`。再发送普通消息，等其结束 | 通过当前输入节点提交 `/plan`，检查计划标志。提交同一普通消息并等待结束 |
| 退出和重开 | 关闭 stdin。用 `--resume` 指定刚才的同一文件。核对实际会话路径后查状态，计划为 false。日志模式事件为 plan → none | `/quit` 退出，`--resume` 恢复此组同一文件。`omp.composer.fact` 仍有计划标识。日志为 plan → plan。再次主动输入 `/plan` 退出后才出现 none |
| 代码复核 | [RpcPlanController](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/modes/rpc/rpc-plan.ts#L228-L232) 在载入已记录的计划时显式追加 none。排除仅是客户端漏画标记 | 恢复与最终选择继续走 [InteractiveMode](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/coding-agent/src/modes/interactive-mode.ts#L5210-L5249)。此次没有遍历所有执行档位或进行完整计划审阅 |

随后在交互入口触发两次面向不同目标文件的写入，依次为 `proof-a.txt` 与 `proof-b.txt`。两张审批卡先后出现相同路径 `dock/composer/approval/0/actions/deny`。分别点击当次拒绝按钮，两次工具结果均为用户拒绝，两个目标都未生成。**这只证实控件路径会重复。** 尚未证实原版存在延迟点击误批。桌面实验组需额外注入第一次的滞后答复，验证不能结算第二次请求。

### 版本差异

| 对账集合 | 19.8.2 | 19.8.4 | 设计影响 |
|---|---|---|---|
| 内置命令 | 96 个主名，51 个带文本处理器 | 95 个主名，52 个带文本处理器，其中 39 个另有交互处理器，13 个只有共享处理器，43 个仅有交互实现。11 个别名，164 条子命令声明 | `/plan` 现在有文本入口。`/wrapped` 与相关年度回顾入口移除。带处理器也可能只提示用户打开交互界面 |
| RPC 命令及键位动作 | 78、102 | 78、102 | 同数量不意味着实际行为一致 |
| 设置总路径及面板行 | 713、540 | 714、541 | 增加 `paste.autoFileThreshold`。`providers.stencilDeltaTunnel` 变更为 `providers.deltaTunnel`。验证旧配置读取和热生效 |
| TSP | 52 类节点、12 类操作、26 个事件名 | wire 定义相同 | [发送端](https://github.com/can1357/oh-my-pi/blob/v19.8.4/packages/tui/src/native/backend.ts) 调整常规批次大小与慢输出处理，另验大历史、单次超大操作、重同步和焦点 |

命令取内置注册表的主名、别名、子命令和实际处理器，设置分别读取 `orderedSettings` 与 `createSettingsHost().entries`。协议与键位按源码声明对照。以上只有所列场景进行了进程复测，不能推断所有入口都已完成桌面验收。宿主验证按 3.0 规格执行，后续交付按[各期验收表](acceptance.md)逐项核对。

## 19.8.6 升级回归

主仓库从 `691385a` 合入 `56c38ef` 的分支配置。上游 [v19.8.6](https://github.com/can1357/oh-my-pi/tree/d2bc257862d32a378efb5d776714949235aa3153) 与原适配 `be6ab7f` 的试合并树和 [Fork 成品](https://github.com/Wuhu-dsm/oh-my-pi/commit/2447d2b9ab069b336d4340afaf38923eb05acc7a) 一致。启动、POSIX、Windows 直传对照分别锁定 `3629f8e`、`953ebbf`、`a246689`，均由成品提交可达。适配仍为 10 个文件，增加 315 行、删除 25 行。桌面生产源码只更换插件路径一行，没有新增状态或兼容分支。

本机证据在 `D:/Codex/outputs/omp-1986/`。使用隔离配置与回环模型，未请求外部模型。能力归属见[本版变化](capabilities.md#1984-至-1986-的变化)。

| 范围 | 同路径复验和实测 | 证据 |
| --- | --- | --- |
| 注册表 | `py -3 -X utf8 scripts/check_coverage.py --upstream` 先拦下三个缺项。更新后逐名一致，717 个设置、544 行面板，未删除路径 | `before.log`、`upstream.log`、`catalog.json` |
| 上游变化 | 将标签内的 openai-completions-cache-affinity、provider-image-budget、prompt-cache-fanout、conversation-flow 和 request-line 测试及其辅助文件放到隔离的同版适配包，在该适配包目录运行 `bun --no-install test`（参数 `--isolate ./pi-ai/test ./pi-coding-agent/test`），107 项通过 | `targeted.log` |
| 宿主 | 按[验收矩阵](testing-gates.md#检查命令与证据)执行历史 19.8.6 宿主对照与回归。六个和十个文件严格类型检查通过 | `wsl.log`、`windows.log` |
| 桌面 | 2.0 时期基于 19.8.6 的基础交互、首启、更新偏好、失联恢复和脱敏复验（历史档案，不替代 3.0 验收） | `basic.log`、`startup.log`、`recovery.log`、`migration.py`、`migration.log`、`negative.log` |
| 原生包 | 2.0 时期 19.8.6 隔离包诊断留档（历史档案，不替代 3.0 验收） | `private/manifest.json`、`private/0-chat/chat.png`、`private.log` |

## 19.8.9 归零对齐（3.0 基线）

3.0 废弃 2.0 时期在 `vendor/oh-my-pi` 的 51 文件定制修改，将 `vendor/oh-my-pi` 直接归零对齐到上游正式版 [v19.8.9](https://github.com/can1357/oh-my-pi/tree/c6884ae630a67e6ab7d59ebdab70db0f51e171da)（锁定 [OMP 提交 c6884ae](https://github.com/can1357/oh-my-pi/tree/c6884ae630a67e6ab7d59ebdab70db0f51e171da)，对应 npm `@oh-my-pi/pi-coding-agent@19.8.9`）。差异汇总见[能力变化](capabilities.md#1986-至-1989-的变化)，并通过 `py -3 -X utf8 scripts/check_coverage.py --upstream` 完成注册表逐名对账。
