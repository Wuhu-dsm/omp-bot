# OMP 核心、Tern 与 OMP Studio：桌面集成调研

## 结论

1. **原版 OMP 可作为独立桌面侧车。** `--mode rpc` / `--mode rpc-ui` 是官方 stdio JSONL 接口；`protocolVersion: 2` 解决大型出站帧分块，不是新增审批、计划评审或扩展 UI 的能力版本。选择 `rpc-ui` 是启用工具问答的独立决定；配 `--no-ui` 会关闭扩展交互，并让依赖扩展 UI 的工具审批拒绝执行。协议不要求桌面 Host 使用 Bun，但 OMP 的进程内 SDK 要求 Bun。[RPC 实现][o-rpc-mode] · [协议规范][o-rpc] · [SDK][o-sdk]
2. **Tern 并不是未公开的 RPC v3。** 公开的 Tern Surface Protocol（TSP v1）经 PTY 的 APC 转义序列传送语义 UI 树、补丁与动作；OMP 侧的编码器、差分器、事件路由和假终端在 MIT 仓库中。第三方可以写终端端的 TSP 实现，但公开的 Tern SDK 主要帮助程序端发出 TSP，不是可直接嵌入的桌面渲染器。Tern 浏览器/分屏又有独立的 daemon 协议。[TSP 规范][t-spec] · [OMP wire][o-tsp] · [Tern SDK][t-sdk] · [浏览器 wire][o-tern-wire]
3. **Studio 不是原版 `omp --mode rpc` 的皮肤。** Electron/Node Host 启动固定上游提交加 Overlay/Seam 的 Bun Runtime，使用 `--mode studio-host` 和带认证的私有 Named Pipe/Unix Socket Bridge；浏览器的 HTTP/WebSocket 是另一个 Host 接口。换成 PATH 上的原版二进制不会得到相同功能。[Studio 架构][s-arch] · [补丁说明][s-patch] · [启动源码][s-launch] · [CLI 接缝][s-patch1]
4. **推荐路线（架构判断）**：优先用原版 `rpc-ui` + v2 构建可替换的会话侧车适配器，桌面自行实现渲染、交互和审批；将完整原生计划批注、扩展任意 TUI 组件、Tern 浏览器以及完整 Agent Hub 判为单独的能力差额，不承诺 RPC 自动覆盖。仅当业务必须复用这些能力时，再分别比较 Bun SDK 自有交互端口、Studio 式最小补丁、TSP 兼容终端；三种路线有不同的长期升级成本。[RPC 实现][o-rpc-mode] · [SDK][o-sdk] · [原生计划评审][o-interactive] · [Studio Bridge][s-bridge-doc] · [TSP 规范][t-spec]

## 1. 证据基线、发布和 Windows

| 项目 | GitHub 快照 | 最新 Release 与实际审阅源码 |
| --- | --- | --- |
| `can1357/oh-my-pi` | 41,076 星，MIT，`main`，未归档。`main` HEAD `c473a2a2b354b21c3a2daf8c91fe764a0f1419fc`（2026-12-13 12:38:57 UTC，实时 PR/MR 搜索与分页）；同日还有会话级模型预设修复 `1a0cab27`、TUI tangent 卡修复 `18eece43`。[仓库 API][o-meta] · [提交 API][o-commits] · [许可证][o-license] | `v19.6.0`（2026-12-13 02:12:50 UTC，标签提交 `f8e5b80a`）；下文代码锚定 `main` HEAD，不假定 Release 包含此后的提交。[Release][o-release] · [标签提交][o-release-commit] |
| `the-snowpear/omp-studio` | 325 星，MIT，`main`，未归档；仓库创建于 2026-08-21。仓库所有者 `the-snowpear`，贡献者 API 的首位为该账号（741 次；API 快照，不等于全量提交计数）。HEAD `11832b6d4b632b5b75b7228cfa3804551ac63ffe`（2026-12-13 11:08:45 UTC，合入失败服务通知撤除的 #107）。有正式安装包和持续提交，但版本仍为 `0.2.x`，不能由星数推断生产可靠性。[仓库 API][s-meta] · [贡献者][s-contributors] · [提交 API][s-commits] · [许可证][s-license] | `v0.2.16`（2026-12-10 16:50:08 UTC，标签提交 `af854031`）发布 Runtime `19.4.3-studio.6`；审阅 HEAD 的 pin 已是 OMP `v19.5.0` / `a5f826f1852f60006122faf97da8a784dee50396`，Bridge 报告 `studio.10`，不是运行原版 `v19.6.0`。区分桌面版本、Runtime 版本、源码 pin 三项。[Release][s-release] · [标签提交][s-release-commit] · [pin][s-pin] · [补丁清单][s-series] · [Bridge hello][s-bridge] |

- **OMP 支持平台**：预编译 macOS x64/arm64、Linux x64/arm64（glibc/musl）、Windows x64/arm64；Alpine 的 musl 产物需系统 `libstdc++`/`libgcc`。Windows 官方 PowerShell 安装路径 `%LOCALAPPDATA%\omp\omp.exe`，PowerShell 5.1 或 7+。独立产物不要求 Host 另装 Bun；Bun 源码/包安装要求 ≥ `1.4.4`。[安装][o-install] · [发布资产][o-release]
- **本机信号（仅命令输出，不代替上游证据）**：`command -v omp` → `C:\Users\Administrator\AppData\Local\omp/omp`；`where.exe omp` → `C:\Users\Administrator\AppData\Local\omp\omp.exe`；`omp --version` → `omp/19.6.0`；`bun --version` → `1.3.14`；`node --version` → `v24.16.0`；`npm ls -g --depth=0` 未列出 `@oh-my-pi/pi-coding-agent`；`bun pm ls -g` 返回 `Lockfile not found`，不能证明 Bun 全局缓存中没有它。独立二进制能报告版本，而本机 PATH 上的 Bun 仍低于源码要求（命令输出 + [安装][o-install]）。未启动试验会话、未调用模型、未读取本机凭据。
- **OMP Windows 不等于完全无差异**：Windows Terminal 的待处理审批/追问键为 `Ctrl+Q`、替代剪贴板图片粘贴键为 `Alt+V`；RPC 特意用 fd 1 的 `fs.createWriteStream`，绕开 Bun 在 Windows 管道 `WriteFile` 阻塞 JS 线程的问题。原生加载器会把 DLL 式 `.node` 从受包管理器管理的目录移到缓存，避免持有文件句柄阻塞更新。公开问题包括 [#22755：内存清除遇锁文件][o-w1]、[#22643：eval 裸导入子目录入口][o-w2]、[#7626：WDAC 拦原生附加模块][o-w3]、[#14492：Bash 取消与子进程收尾顺序][o-w4]；这些是具体版本/环境报告，非所有 Windows 安装必现。[安装][o-install] · [RPC Windows stdout][o-rpc-mode] · [加载器][o-n-loader]

## 2. OMP 代码分层、SDK 和运行时

| 层 | 包、入口与关键依赖 |
| --- | --- |
| CLI / 会话编排 | `packages/coding-agent` → `@oh-my-pi/pi-coding-agent`，CLI `omp` → `src/cli.ts`，包根 `src/index.ts`；`src/main.ts` 处理参数、配置、启动及各 mode，`src/sdk.ts` 装配 `AgentSession`。依赖 `pi-agent-core`、`pi-ai`、`pi-catalog`、`pi-tui`、`pi-natives`、`pi-utils`、`pi-wire`、`pi-mnemopi`、`snapcompact`、`omptype`、`omp-stats`。会话层持有历史、模型选择、工具/扩展、队列及交互端口，不等同于 TUI。[包清单][o-ca-package] · [CLI][o-cli] · [启动分流][o-main] · [SDK][o-sdk-src] · [会话实现][o-session] |
| Agent 循环 | `packages/agent` → `@oh-my-pi/pi-agent-core`（`src/index.ts`），依赖 `pi-ai`、`pi-catalog`、`pi-natives`、`pi-utils`、`pi-wire`、`snapcompact`。`Agent` 管理状态及提示/事件，循环负责请求模型、流式组装、执行工具及后续轮次。[包清单][o-agent-pkg] · [`agent.ts`][o-agent] · [`agent-loop.ts`][o-loop] |
| 模型与凭据 | `packages/ai` → `@oh-my-pi/pi-ai`（`src/index.ts`），模型流、供应商、OAuth/凭据、媒体能力，依赖 `pi-catalog`、`pi-natives`、`pi-utils`、`pi-wire` 和 `omptype`；`packages/catalog` → `@oh-my-pi/pi-catalog` 提供模型目录与发现等子路径。[AI 包清单][o-ai-pkg] · [凭据存储][o-auth-store] · [目录包清单][o-catalog-pkg] |
| 两种 TUI 渲染 | `packages/tui` → `@oh-my-pi/pi-tui`（`src/index.ts`），依赖 `pi-natives`、`pi-utils`、`pi-wire`；交互模式驱动共享视图状态，终端端可按能力选择字符渲染或 TSP 原生表面。`packages/wire` → `@oh-my-pi/pi-wire`（`src/index.ts`），有 TSP、rich text、shell 可视化等 wire 类型。`Surface` 是表示层，不是 `AgentSession` 的控制协议。[TUI 包清单][o-tui-pkg] · [TUI 内部设计][o-tui-doc] · [Surface][o-surface] · [wire 包清单][o-wire-pkg] |
| 原生层 | `packages/natives` → `@oh-my-pi/pi-natives`，根入口 `native/index.js` 及 `.d.ts`，另有 `path`、`desktop`、`clipboard`、`vcs` 等子路径；Rust `crates/natives` 构建 N-API `cdylib`。搜索/文本、系统/媒体、PTY/进程依赖不同 Rust crate，不是把所有逻辑塞在 TS CLI 中。[原生包清单][o-n-package] · [Cargo][o-n-cargo] · [原生架构][o-n-arch] |
| 配套包 | workspace 还包括 `utils`、`omptype`、`mnemopi`、`snapcompact`、`stats`、`collab-web`、`browser-relay`、`metaharness` 等；其中 `omptype` 自己声明 Node ≥ 20 与 Bun ≥ 1.4.4，不能以此推定 coding-agent 可运行于 Node。[根包清单][o-root] · [工作区目录][o-packages] · [omptype][o-omptype] |

**SDK 的精确公共面。** 官方包根 `@oh-my-pi/pi-coding-agent` 暴露 `createAgentSession`、`AgentSession`/会话类型、`SessionManager`、`Settings`、`AuthStorage`、`ModelRegistry`、`AgentRegistry`、`discoverAuthStorage`、发现工具以及 `createTools`/`BUILTIN_TOOLS`。`@oh-my-pi/pi-coding-agent/sdk` 由包清单 `./*` 导出映射解析，范围更窄：包含工厂、配置与发现类型/助手，不导出 `SessionManager`、`AuthStorage`、`ModelRegistry`。正式名字是 `Settings`，不是从其他 Pi SDK 猜测的 `SettingsManager`。[包入口][o-index] · [包映射][o-ca-package] · [SDK 入口说明][o-sdk]

- `createAgentSession(options?)` 默认发现 `cwd`、`~/.omp/agent`、凭据、`models.yml`、有效配置、技能/规则/上下文/模板/命令/扩展、内建工具及已配置 MCP/LSP；可注入自定义设置、模型、工具、事件总线、系统提示及附加目录，可选文件型或 `SessionManager.inMemory()`。返回 `session`、`extensionsResult`、`setToolUIContext`、`eventBus`，以及可选 `subagentEventBus`、`mcpManager`、LSP 状态、后台模型发现等。调用 `session.subscribe()` 获取流，调用 `dispose()` 释放；宿主负责信号及生命周期。`hasUI` 默认 false，`interactivePrompts` 默认跟随它，但无 TUI 的 SDK Host 可单独启用后者。仅绑定工具 UI不等于初始化交互模式的扩展 UI/计划覆盖层。[SDK 文档][o-sdk] · [SDK 装配][o-sdk-src] · [交互扩展控制器][o-tui-ext]
- **SDK 推荐隔离进程的另一个原因**：多个顶层 SDK 会话可以并存，但最新的 `settings` holder 驱动进程级配置副作用；`bindProcessState:false` 或子任务上下文才退出这套进程级绑定。不能把不同用户、不同工作区、不同信任等级的会话默认视为同进程完全隔离。[SDK `bindProcessState`][o-sdk] · [SDK 装配][o-sdk-src]
- **可选存储后端不是默认数据源**：包根还导出索引型、SQL、Redis 会话存储。SQL 接口接受 Bun.SQL 兼容客户端（`postgres`/`mysql`/`sqlite`）；Redis 接口基于 `bun:redis` 客户端的子集，可由兼容客户端提供。它们是 SDK 存储接缝，不表示 CLI 默认写 SQL/Redis，也不改变 SDK 的 Bun 要求。[包根导出][o-index] · [SQL adapter][o-sql-storage] · [Redis adapter][o-redis-storage]

### Bun、Node 与原生依赖不能按文档表面 API 推断

| 实现位置 | 依赖与集成含义 |
| --- | --- |
| 进程内 SDK、CLI | 包直接发布 TS/ESM 源入口并声明 `engines.bun >=1.4.4`；CLI 使用 Bun 编译环境，启动使用 `Bun.env`，RPC 输入输出、子代理读取会用到 `Bun.file`/`Bun.sleep`。代码同时大量使用 `node:*`，不使全包变成 Node 兼容。Node/Electron Host 可以用自己的 stdio 客户端；不要将整个 SDK import 进 Electron 主进程或 WebView。[根清单][o-root] · [coding-agent 清单][o-ca-package] · [启动][o-main] · [RPC 输出][o-rpc-output] · [SDK 要求][o-sdk] |
| 后台服务与文件持久化 | 内部 daemon 以 `Bun.spawn` 启动进程，`Bun.file` 做部分运行时 I/O，内部状态 `bun:sqlite`；AI 凭据有 SQLite 实现，另设 broker store 接口。会话 JSONL 形状独立于 Bun，适合由 Node/其他语言只读消费；写入、修复、迁移应由 OMP 保持权威。[daemon units][o-units] · [daemon SQLite][o-daemon-db] · [凭据 SQLite][o-auth-sql] · [会话格式][o-format] |
| Rust/N-API | `.node` 是平台/架构相关产物；原生加载经 `process.dlopen`，workspace、安装包与 Bun 编译产物各有查找路径，使用平台 leaf 包或嵌入/缓存。N-API 可用于多个 JS runtime 并不证明此应用包支持任意 Node/Electron 组合。[原生加载器][o-n-loader] · [原生包清单][o-n-package] · [原生构建说明][o-n-build] |
| 纯 wire/适配层 | UTF-8 JSONL、JSON Schema、TSP 字节协议、历史解析和视图投影可由 Host 独立实现；官方有 `omp-rpc` Python、Rust、Go 客户端和 Bun TypeScript `RpcClient`。生成的 wire 类型及 `RpcFrameDecoder` 子路径可作为契约来源；是否能从 Node 完整加载某个 TS 子路径仍需验证该路径的传递依赖，不可泛化。[RPC 客户端和 schema][o-rpc] · [生成 schema][o-rpc-schema] · [TS 客户端][o-rpc-client] · [TSP 规范][t-spec] |

## 3. RPC：线协议、交互能力和与 TUI 的差额

### 3.1 v1 / v2 的实际区别

- OMP 启动后 stdout 只发协议，stderr 发诊断。首帧 `ready` 固定带 `protocolVersion:1`、`supportedProtocolVersions:[1,2]`、`maxFrameBytes:1048576`、`maxReassembledFrameBytes:67108864`。Host 发送 `{"id":"n","type":"negotiate_protocol","protocolVersion":2}`，收到成功 `response` 后服务端切换输出编码；没协商则保持 v1。该开关仅传给 `RpcFrameEncoder`，不是 UI feature flag，也不决定消息增量模式。[启动/协商实现][o-rpc-mode] · [帧编码][o-rpc-frame] · [Transport and Framing][o-rpc]
- v1 出站物理帧上限 1 MiB（含换行）；超限 `response` 失败，事件可能裁剪。v2 用不交错连续的 `rpc_chunk` (`chunkId`/`index`/`count`/`byteLength`/`data` base64) 分片重组同一 UTF-8 JSON，对逻辑帧仍有 64 MiB 上限，超限仍会返回错误。两版均可能压缩 `agent_end.messages`（`messageCount` 表示原数），不能把该帧当完整历史。入站始终是不分块的一行；建议不超过物理上限，输入超过 64 MiB 或非严格 UTF-8 会产生 `parse` 错误并继续读下一条。Host 必须持续消费 stdout（包括关闭 stdin 后）；积压可 spool 到私有临时文件，未交付上限为 128 MiB，输出失败不应伪装成会话完成。[RPC 帧与回压规范][o-rpc] · [生产实现][o-rpc-frame] · [输出 spool][o-rpc-output]
- `response.id` 对应请求，`success` 指命令受理或即时结果；`prompt_result` 对应具体提示的 `completed`/`aborted`/`error`，`session_settled` 才是会话静止。`agent_end` 还带 `isTerminal`/`yielded`/可选 `awaitingAsyncWork`。决定何时允许删除侧车、持久化或切换会话时，不能只等第一个 `agent_end`；等待交互期间还要让 UI/host-tool/URI 响应旁路通常的串行队列。[RPC 生命周期][o-rpc] · [输入分发][o-rpc-mode] · [帧类型][o-rpc-types]

### 3.2 完整命令面（审阅提交）

以下命令名取自 `RpcCommand`，参数/响应/取消语义以 wire schema 和规范为准。没有出现在这个联合类型中的 Studio 操作名不是原版 OMP 接口。[命令联合][o-rpc-types] · [wire schema][o-rpc-schema] · [RPC 规范][o-rpc]

| 用途 | `type` |
| --- | --- |
| 握手 | `negotiate_protocol` |
| 输入与中断 | `prompt`, `steer`, `follow_up`, `remove_queued_message`, `promote_queued_message`, `abort`, `abort_and_prompt`, `abort_and_restore_queue`, `abort_and_deliver_queue`, `resume` |
| 会话和树 | `new_session`, `clear_context`, `open_session`, `switch_session`, `branch`, `fork`, `navigate_tree`, `abort_branch_summary`, `set_label`, `get_entries`, `get_tree`, `get_branch_messages`, `get_session_lease`, `set_session_name`, `handoff`, `export_html` |
| 历史、状态与设置子集 | `get_state`, `get_messages`, `get_messages_page`, `get_last_assistant_text`, `get_session_stats`, `set_steering_mode`, `set_follow_up_mode`, `set_interrupt_mode`, `set_event_filter`, `set_todos`, `goal` |
| 模型与请求控制 | `set_model`, `cycle_model`, `get_available_models`, `get_model_picker`, `set_thinking_level`, `cycle_thinking_level`, `get_available_thinking_levels`, `set_fast_mode`, `set_slow_mode`, `compact`, `set_auto_compaction`, `set_cache_warming`, `set_auto_retry`, `abort_retry` |
| 人机与宿主能力 | `set_ask_dialog`, `get_available_commands`, `set_host_tools`, `set_host_uri_schemes`, `bash`, `abort_bash`, `get_login_providers`, `login`, `get_logout_accounts`, `logout`, `predict_word`, `predict_word_feedback` |
| 子代理 | `set_subagent_subscription`, `get_subagents`, `get_subagent_messages`, `cancel_subagent`, `steer_subagent` |
| 语音和旁问 | `live_start`, `live_connect`, `live_stop`, `live_mute`, `dictation_start`, `dictation_stop`, `btw`, `btw_cancel`, `get_btw_history` |

**事件与渲染。** 常规有 `agent_start/end`、`turn_start/end`、`message_start/update/end`（含 `messageId`）、`tool_execution_start/update/end` 与 `tool_stream_update`、压缩/重试/缓存预热、模型与思考级别、配置警告、`advisor_*`、`ttsr_triggered`、Todo、IRC、通知、Goal、`queue_update`；另有 `available_commands_update`、`command_output`、`session_info_update`、`config_update`、扩展 UI/错误、host tool/URI、`subagent_*`、`btw_*`、live/dictation 及传输错误帧。消息更新默认 `full`；通过 `set_event_filter` 可选 `messageUpdates:"delta"`（独立于 v2），按块消费 `text_delta`、`thinking_delta`、`toolcall_delta`，再用 `message_end` 对齐。模型输出、tool result/details、媒体引用和使用量不是像素：CLI 的 Markdown/ANSI/diff/图/图片渲染与桌面客户端的渲染需分别实现，不能从是否收到事件推导视觉一致。[事件规范][o-rpc] · [事件投影][o-rpc-events] · [会话事件][o-session-events] · [TUI 实现说明][o-tui-doc] · [TSP 节点][o-tsp]

### 3.3 对照：谁可以请求、谁画控件、谁能回复

| 流程 | 上游 RPC v1/v2（同一语义） | 原生 TUI / SDK 差额 |
| --- | --- | --- |
| 扩展标准交互 | `extension_ui_request` 的 `select`、`confirm`、`input`、`editor`、`form`、`cancel`；启用 `set_ask_dialog` 后扩展 `askDialog` 可发 `ask`。按请求 `id` 用 `extension_ui_response` 回 `{value}`、`{confirmed}`、`{cancelled:true,timedOut?}`、`{answers}` 或 `{data}`。`select` 有位置对齐的 `optionDetails`、初始索引、radio/checkbox 标记；`input.secret` 仅提示 Host 应遮盖输入。取消按 `targetId` 撤销对话；不能吞掉交互帧。[UI 规范][o-rpc] · [类型][o-rpc-types] | TUI 处理控件、焦点、键盘、超时呈现；SDK 由 Host 实现端口。不能因为收到 `secret:true` 就认为 RPC/Host 日志自动保护该值。[扩展 UI 控制器][o-tui-ext] · [SDK][o-sdk] |
| 内置 `ask` 与表单 | 普通 `rpc` 没有工具 UI；`rpc-ui` 才绑定 Tool UI，内置 `ask` 发一整个 `form`（HTML 表单），不同于扩展 `askDialog`；扩展 `formDialog` 在两种 RPC mode 均可用。Host 不支持表单必须取消；Plan 的 `ask` 可能没有超时，漏答会挂起。服务端验证答复，非法字段会使调用失败，不自动生成 UI 修正轮。[UI 规范][o-rpc] · [mode 绑定][o-main] · [`ask` 源码][o-ask] | 兼容 UI 需受限解析表单，不把扩展 HTML 当 Renderer 特权代码。ACP 有单独的结构化 elicitation，不等同于 HTML。[RPC 表单规范][o-rpc] · [ACP 表单适配][o-acp] |
| 工具授权、Bash 与差异预览 | 普通 `rpc` 或 `rpc-ui` 的有 UI 扩展 runner 可发送 `select` + `approval:true`；没有 TUI 的富审批控件，fallback 用文本提示及选项。`--no-ui` 使依赖该 runner 的审批 fail closed，即使 `rpc-ui` 的内置 `ask` 仍可交互。`bash` 请求是 Host 发起的 shell 命令，不是模型 `bash` 工具的批准接口；不可把发送 `bash` 当作同意某个工具提案。[批准 fallback][o-approval-code] · [RPC UI 与 Bash][o-rpc] · [RPC 命令分支][o-rpc-mode] | 原生 `approve` 可以携结构化提示、目标/文件夹、摘要及富展示；`presentApproval` 对比 `approve(...)` 与通用 `select(...)`。文件编辑结果/diff 数据可供 GUI 自绘，独立 Git 差异/分阶段操作与审批覆盖层不自动成为 RPC 控件。SDK 需自行提供 `approve`/审批 UI，不应默认允许。[工具审批][o-approvals] · [审批原生 UI][o-tui-approval] · [编辑机制][o-editing] |
| 原生 Plan review | 原版 `RpcCommand` 无设置 Plan mode/取待审计划/批注/提交评审决定的专用命令；`RpcExtensionUIRequest` 也无对应形状。内建 `/plan` 与 `/plan-review` 仅注册 `handleTui`，不会在 RPC 的共用非 TUI builtin dispatcher 上执行。通用 `confirm`/`form` 与 `goal` 不是原生 Plan review。RPC tree 导航对需重新回答 `ask` 的节点明确报 `ask_reanswer_unsupported`。[命令和 UI 联合][o-rpc-types] · [Plan builtin][o-builtins-modes] · [builtin dispatch][o-acp-builtins] · [tree 分支][o-rpc-mode] | TUI 安装 `setPlanProposalHandler`，调用 `preparePlanForReview`，用 `PlanReviewModel` 和 sheet，发 `plan_review_requested`/`plan_review_resolved` 扩展事件；支持编辑、批注、Refine/Approve、保存及模型选择。SDK `AgentSession` 提供 Plan 原语，扩展动作默认无待审项，TUI 接线才补齐；ACP 另有依赖客户端能力的显式计划批准，Studio 自有语义命令。[TUI Plan 实现][o-interactive] · [会话原语][o-session] · [计划文档][o-plan] · [ACP Plan][o-acp] · [Studio 能力表][s-caps] |
| 扩展展示与任意组件 | 支持单向 `notify`、`setStatus`、`setWidget`（`string[]`/清除+位置）、`set_editor_text`，`setTitle` 仅 `PI_RPC_EMIT_TITLE=1`；`pasteToEditor` 降为替换文本，`getEditorText` 空串。`custom()` 不渲染，组件型 widget/header/footer、`setWorkingMessage`、原始 terminal input、链接点击、重绘、一体化 autocomplete、主题切换及 tool expand 无 RPC TUI 等价项。`--no-ui` 关闭扩展展示；自动会话标题在 RPC 默认不生成，显式 `set_session_name` 不受该显示开关控制。[RPC UI 类][o-rpc-mode] · [规范][o-rpc] | 交互控制器支持 TUI 组件、侧面覆盖/状态与输入集成；扩展注册工具/命令/钩子仍可在 headless 运行。进程内也不能无损把一个终端组件 factory 自动变成 DOM 组件。[交互扩展控制器][o-tui-ext] · [扩展类型][o-extension-types] · [扩展文档][o-extending] |
| Agent Hub 与后台作业 | 默认不转发子代理；`progress` 开 lifecycle/progress，`events` 另开完整事件，`get_subagent_messages` 用注册的 ID/文件和 `fromByte` 续读完整行。`cancel_subagent`/`steer_subagent` 仅本会话拥有的可运行对象；没有原生 hub 的交互窗口，也没有通用 job watch/re-run 或各类 revive/release/stop-turn/switch 操作的同名命令。[子代理规范][o-rpc] · [注册表][o-rpc-subs] · [处理器和命令联合][o-rpc-mode] | TUI Agent Hub/Tern 覆盖 agent/job 卡、任务聊天、重试/取消/转向；SDK 可用 `subagentEventBus` 及会话原语自行构建，原生 daemon 的作业是另外的接口。[Agent Hub][o-hub] · [Tern 功能][o-tern] · [SDK][o-sdk] · [daemon 协议][o-daemon] |
| Slash、输入和图片 | `get_available_commands` + `available_commands_update` 是 OMP 字典，含 source/alias/hint/subcommands，不是 Pi `get_commands`。`prompt` 走可运行 builtin handler、扩展、文件/自定义命令与技能等分流；仅实现 `handleTui` 的 builtin 不能照搬，Host 应使用其实际支持的动态目录。图像随 `prompt`/`steer`/`follow_up` 传 `images`，快捷键、剪贴板、拖放、自定义编辑器和 `@file` 搜索 UI 仍属于 Host；下发 `bash` 可复用 shell 路径，不代表自带 `!` 按键入口。[RPC dispatch][o-rpc-mode] · [builtin 适配][o-acp-builtins] · [命令发现][o-command-discovery] · [RPC 类型][o-rpc-types] | 交互模式有实际 autocomplete、@ 路由、`!`/`!!` 语法、Slash、图片粘贴、Esc 中止和排队编辑。RPC 有明确的中断与队列原语，Host 需实现键盘/编辑器语义。[使用指南][o-using] · [快捷键][o-keys] · [输入控制器][o-input] |
| Auth、MCP 与设置 | `login` 子协议可发 `open_url`、`notify` 与授权 URL 之后的非秘密 `input`；不支持该 OAuth 流中 URL 前或标记 `secret:true` 的输入。RPC 不安装交互模式 MCP 认证 challenge handler。没有通用配置 CRUD、MCP mount/restart/auth、主题配置及完整模型角色配置的 RPC 命令集；SDK discovery/Settings/MCPManager 是可另接的一层。[RPC UI][o-rpc] · [RPC 类型][o-rpc-types] · [交互 MCP handler][o-interactive] · [SDK][o-sdk] | TUI `MCPCommandController` 处理 challenge，`/login`、`/mcp`、模型/设置选择器等独立。不要将 RPC 登录局部覆盖当作完整账号或管理界面。[MCP 文档][o-mcp] · [CLI 文档][o-cli-doc] · [供应商][o-providers] |

> 安全边界：应用须明确区分用户授权的 Host 命令、运行时工具调用批准、扩展 UI 回复、浏览器/本机操作。`--no-ui` 不是沙箱；启用 Host tool/URI 时，Host 自身还要校验工作区、权限、取消与用户身份。审批/交互拒绝应保持其原义，不用静默同意替代缺失 UI。[工具审批规则][o-approvals] · [Host Tool/URI 规范][o-rpc] · [审批实现][o-approval-code]

### 3.4 ACP、print、PTY 和后台服务不是同一接口

- `omp acp` / `--mode acp` 运行 LF 分隔的 stdio JSON-RPC ACP，代码通过 `@oh-my-pi/pi-utils/acp` 的 `AgentSideConnection` 与 `ndJsonStream`；支持新建/列表/载入/恢复/分叉/关闭、图片/嵌入资源、编辑器声明时的文件与终端回调、`session/request_permission`。ACP 的 MCP 由客户端配置（stdio/HTTP/SSE），不自动挂载 OMP 自己的 MCP 清单。具备扩展能力的客户端可经 `unstable_createElicitation` 接选择、确认、表单与 Plan `propose`；未明确选 Approve 或不支持时不批准，不等于 Tern 的可批注文档。适合作为编辑器标准通道，不保证 OMP 私有细节全覆盖。[ACP 文档][o-acp-doc] · [ACP stdio][o-acp-mode] · [ACP 适配][o-acp]
- `-p --mode text|json` 是输出型自动化，不是持续请求/回调协议。交互 CLI 可跑普通真 PTY，`--no-pty` 控制 shell 命令的 PTY；`rpc-ui` 启动也设置 `PI_NO_PTY=1`。因此有 Shell/工具调用不等于有即时交互 PTY 或终端键盘。桌面嵌 TUI 是另一条路径：保留原控件及交互，但普通 ANSI 终端不吐可直接被 React 消费的语义协议；需要 TSP 端时看下一节。[Headless][o-headless] · [CLI][o-cli-doc] · [mode 选择][o-main] · [TUI 内部实现][o-tui-doc]
- 上游**确有后台 daemon**：每用户 supervisor，Unix socket / Windows Named Pipe，`OMP_DAEMON_TCP` 可切 loopback TCP；先 `{v,token,client}` 的 LF JSON hello，再 `open/list/watch/logs/wait/send/stop/...`，`attach` 后改为 unit 的原始字节隧道。隐藏入口 `__omp_worker_daemon`，协议版本 1，处理共享 unit/作业、租约等；不是 HTTP/WebSocket 交互对话服务器。`omp stats` HTTP 仪表盘、`/collab`/relay 分享、浏览器 relay 和认证 broker 是各自的网络面，不应当作 `--mode rpc` 公共远程部署入口；在审阅 CLI mode/命令定义中没有找到同等通用的 HTTP/WS AgentSession 模式。[daemon wire][o-daemon] · [监听实现][o-daemon-server] · [CLI 入口][o-cli] · [CLI 模式][o-cli-doc] · [协作][o-collab] · [认证 broker CLI][o-auth-broker]

## 4. Tern：开源的程序端，与第三方可复用的边界

| 证据 | 技术含义 |
| --- | --- |
| [官方 TSP 规范][t-spec]、[Transport][t-transport]、[OMP `tsp.ts`][o-tsp]、[APC 编解码][o-apc] | TSP 是公开的 **Tern Surface Protocol v1**，PTY in-band，常用帧 `ESC _ tsp ; <verb> [;k=v]* ; <body> ESC \\`；body 是 UTF-8 JSON，blob transfer 使用 base64。程序发 query/open/frame/blob/styles/close，终端回 reply/event；规范另记反向 OSC 877 与终端兼容处理。可分块，程序端依协商 APC 限值发包。它描述 UI，不走 RPC stdio 的 `rpc_chunk`。[连接实现][o-tsp-conn] |
| [握手][t-hello]、[OMP 连接][o-tsp-conn]、[NativeBackend][o-tsp-backend]、[差分器][o-reconcile] | `hello` 协商 version、kinds/features、列数、主题外观、APC limit、frame credits；上游默认 TSP v1、APC 65,536 字节、2 credits，并额外限制 Windows ConPTY 帧体。OMP 在 `TERM_PROGRAM=tern` 可先乐观绘制后核对真实响应；普通终端回退 ANSI。Surface 树按 key/node ID 生成最小 add/set/move/append 等变更；接收端 ACK、保留节点与输入焦点；丢失时会重同步而非只用最后一条增量。[文档和帧][t-docs] · [输入与动作][t-input] |
| [语义节点][o-tsp]、[Surface][o-surface]、[TUI 测试 fake Tern][o-fake-tern] | 已有 renderer 友好的事件/UI 词汇（如 `md`、`doc`、`diff`、`image`、`web`、`tree`、编辑器、按钮/菜单、agent/job tray），还包括 inline/screen/flow 与布局/可访问动作。公开实现足以构建 PTY 接收端和使用假端做兼容性验证；这不等于上游提供第三方 GUI renderer、浏览器原生 host、兼容性认证或对全部内部组件的稳定 ABI。[Tern elements][t-elements] · [上游 TUI 架构][o-tui-doc] |
| [Tern 文档][o-tern]、[公开 `stencil-hq/tern-sdk`][t-repo]、[SDK 说明][t-sdk] | 第三方 CLI 可以用 Rust/Python/Go/`@stencil-hq/tern` 在 Tern 内绘制。`omp-bot` 若反向扮演宿主，则需要自己实现终端接收/UI 事件、回压、键盘/粘贴、布局和可选语义节点。OMP 仓库公开的是程序端加测试替身；官方文档仍把 Tern 应用标为 early access，未从所查来源核实完整 Tern 应用 renderer 的公开源仓库。不可把开源 SDK 说成整个 Tern 客户端开源。[Tern 官方入口][t-early] |
| [`tools/browser/tern/wire.ts`][o-tern-wire]、[Tern 文档][o-tern] | 浏览器 block、分屏 `fork` 及 Stencil token 走**另一条** Tern daemon Unix socket 脚本协议：`u32 LE` 长度 + UTF-8 JSON，`{"hello":{}}` / `welcome.ops` 能力探测、数字 ID；OMP 的 WebKit host 也可走同一 wire 的 stdio transport。不因桌面解析 TSP 就会自动得到浏览器、pane 恢复、账号共享或相关授权。对用户已有 Tern 页面，操作与导航仍需按身份/授权区分。[浏览器说明][o-web] |

**Windows 实现约束**：ConPTY 会丢终端 → 程序的 APC，Tern 在这条方向上使用 `OSC 877`；程序 → 终端仍用 APC。Tern 文档指出 Windows 自带 conhost 会重绘并丢弃 APC，TSP 需要 Tern 捆绑的 ConPTY。实现第三方宿主时，不能只假定任意 Windows PTY 控件都能双向透传 TSP。协议还规定反向消息不分块、正向分块必须连续，blob 用内容 SHA-256 命名；ACK 与资源上限需实作。[TSP Windows / Framing][t-transport] · [OMP PTY 帧上限][o-tsp-conn]

**适用场景（架构判断）**：RPC 接入自己的自由布局工作台时，复用的是会话事实与业务事件，总代价更可控；TSP 适用于目标明确为「容纳原生 OMP 交互表面」的终端模块，目标是保留 TUI 状态机，不取代 RPC 的结构化持久会话协议。[RPC][o-rpc] · [TSP 所有权划分][t-spec]

## 5. 建议移植的原生功能清单

| 功能域 | 源码/文档确认的边界 |
| --- | --- |
| 会话管理 | `--continue`/`--resume`，`/tree` 通过 `id`/`parentId`、`leafId` 管理分叉；`/fork`/worktree 可以独立持有后续记录，`/compact` 摘要，`/handoff`/交接另开有上下文的会话。默认 `~/.omp/agent/sessions/<project>/<timestamp>_<session-id>.jsonl`，首行当前格式为固定 256 字节 `title`，再为 `session` header、条目；旧档可直接以 header 开头。同名无 `.jsonl` 目录含工具输出/子代理/草稿；共享图片 blob 在 `~/.omp/agent/blobs/<sha256>`，旧会话可归档 `.jsonl.gz`。`get_entries` 是 append 顺序，`get_tree` 是原树，活跃分支另算；tail 可能半行，不能边读边当作可安全改写的人类存档。[Sessions][o-sessions] · [Tree][o-tree] · [JSONL 格式][o-format] · [会话实现][o-session-manager] · [RPC][o-rpc] |
| 渲染与度量 | 流式文本/思考/工具参数与输出、Markdown/ANSI、diff、图片/媒体、SVG/图形能力、附件引用、模型用量及缓存/费用。将消息与工具事件关联后，再构建显示；`get_session_stats` 和 [usage 文档][o-usage] 是汇总来源，浏览器或 Tern 卡片是投影，不是存档真相。应清楚区分 `thinking` 与 `redactedThinking` 的权限及可显示性；表单/网页/富媒体不是任由 Host 执行的内容。[RPC][o-rpc] · [格式与脱敏][o-format] · [TUI/TSP 语义][o-tsp] · [TUI 实现][o-tui-doc] |
| 供应商、模型角色、思考强度 | 支持 API keys、OAuth/订阅登录、网关和本地模型；`models.yml` 与角色选择器解耦。文本角色 `default`, `smol`, `slow`, `vision`, `plan`, `commit`, `tiny`, `memory`, `task`, `advisor`, `widget`；服务角色 `image`, `web`, `speech`, `dictation`, `judge`；支持别名 `@role`、fallback、预设和服务层级。文档列 `off/minimal/low/medium/high/xhigh/max/persistent/auto`，具体可选项依模型，RPC 发现包括 `off` 不包含 OMP 的 `auto`/`inherit` 选择器。[供应商][o-providers] · [角色][o-roles] · [RPC][o-rpc] |
| 文件与搜索 | `read`, `write`, `edit`, `grep`, `glob`, `find`；`edit` 的精确替换、hashline（行号/哈希定位）和 patch 是机制/配置，不能把所有名词当成注册的 RPC 工具；读取网页/文档/图片/SQLite 与内部 URL 内容属于 `read` 能力，`web_search` 是独立工具。`tools.commands` 启用时可经 shell 工具命令暴露部分低频工具，审批规则仍生效。[工具表][o-tools] · [编辑][o-editing] · [工厂注册表][o-tool-reg] |
| 执行、代码智能、浏览器 | `bash`、持久 Python/JS `eval`、`lsp`、DAP `debug`、`ast_grep`、`ast_edit`；浏览器、桌面控制和二进制分析是 `eval` 下的能力。`.ipynb` 本身走 `read`/编辑管线的 Rust cell 文本转换，不启动 kernel；执行单元代码走持续 Python `eval`，并不自动更新 notebook 文件。配合 `todo`、`ask`、`task`、`wait`、`checkpoint`/`rewind`、记忆工具及条件媒体工具。以实际有效配置、MCP 和扩展装配结果为准；Studio 的 Canvas 是其工作台能力，不能从其存在推定上游注册默认同名工具。[Built-in tools][o-tools] · [Notebook 实现说明][o-notebook] · [代码智能][o-code] · [工具工厂][o-tool-reg] · [工具导出][o-tool-index] · [Studio Canvas][s-readme] |
| 子代理、并行与作业 | `task` 内部编排、`wait` 等待、Agent Hub 管理、Vibe 委托、Advisor 独立评审、`/collab` 共享。`proc://`、`agent://`、`local://` 以及 `history://`、`session://`、`git://`、`skill://`、`mcp://` 等是 OMP 内部 URI 注册机制，不是服务 URL；区分可直接解析的资源、可写动作与 UI 控制。Host 可以增设 `set_host_uri_schemes`，并在自己的权限面内响应。[Subagents][o-subagents] · [Vibe][o-vibe] · [Agent Hub][o-hub] · [内部 URL][o-urls] · [Host URI][o-rpc] |
| 扩展和项目资源 | `AGENTS.md`/上下文文件与 `.omp/` 配置、Skill、提示模板、`ttsr` 流规则、插件/市场、MCP、扩展钩子/自定义工具与 Slash 命令。UI 组件、覆盖层/页、状态栏、主题、键位须按上节区分原生和协议投影；工具/命令/钩子更易复用，不能把第三方扩展代码直接装进 Renderer。[扩展][o-extending] · [扩展 API][o-extension-types] · [配置][o-settings] · [上下文][o-context-files] · [技能][o-skills] · [模板][o-templates] · [TTSR][o-ttsr] · [MCP][o-mcp] · [主题][o-themes] · [键位][o-keys] |
| 交互工作流 | Plan 先查和写计划，`propose` 发评审；`ask`、批准/拒绝/授权范围、`steer` 当前轮 / `follow_up` 下一轮及中断/恢复、图片粘贴和附件、`@file`/`@agent`、`!`/`!!`、`/commands` 类型目录。应把状态、审批和宿主启动参数分离，而非由 TUI 热键文本决定当前状态。[Plan][o-plan] · [Approvals][o-approvals] · [Using][o-using] · [Slash reference][o-slash] · [RPC][o-rpc] |

## 6. OMP Studio：实现、覆盖范围与真实代价

### 6.1 桌面、状态与持久层

| 层 | 确认证据 |
| --- | --- |
| 构建、运行时 | npm workspaces，根 `engines.node >=22`。`@omp-studio/desktop` 入口 `dist/src/main.js`，manifest Electron `^43.8.8`；主进程 Node、preload `contextBridge`，Renderer 不是 Tauri。桌面 NSIS/原生打包使用 electron-builder 配置，`node-pty` 从 ASAR 解包。Chrome 浏览器端可运行同一 React UI，通过独立 Web Host 实现 HTTP/WebSocket，不能因此称之为纯 Web 包。[根清单][s-root] · [桌面清单][s-desktop] · [preload][s-preload] · [打包][s-pack] · [Web server][s-web-server] |
| 前端 | React / React DOM `^19.1.0`、Vite `^6.4.6` 与 `@vitejs/plugin-react`、TypeScript `^5.9.0`；CodeMirror 6 编辑器、TanStack Virtual、xterm.js / `addon-fit`、React Flow、Markdown/Unified/remark/rehype/lowlight、Mermaid；浏览/文件视图依赖 PDF.js 等。状态是内部 `@omp-studio/client` 及 Renderer 的 store/React 订阅，如 `DockStore`、`conversationStore`/`conversationViewModel`，非 Redux/Zustand 全局中枢。[Renderer 清单][s-renderer] · [Vite][s-vite] · [App][s-app] · [对话工作台架构][s-renderer-doc] |
| 数据与数据库 | OMP Runtime 维护 transcript/会话；Host 会话目录读取 `.jsonl` 与 `.jsonl.gz`、不能替代单 writer。Host 自有 `workspaces.json` 原子写，命令账本用 JSONL，App 偏好用 `localStorage`；上游/Runtime 内部 SQLite（如凭据/维护）与 Host 的实际存储要分开看。架构调研还指出有 Host 侧同步 SQLite 热区，不能概括为「系统没有 SQLite」或「桌面所有状态都进同一个 DB」。[会话目录][s-catalog] · [账本][s-ledger] · [workspaces][s-workspaces] · [设置偏好][s-app-settings] · [数据库维护][s-purge] · [性能方案][s-perf] |

### 6.2 实际调用链与协议

1. Renderer → `window.ompStudio`/`@omp-studio/transport-desktop` → Electron IPC/preload → Host Facade；浏览器改走 `transport-web`/配对 HTTPS+WebSocket，最终使用同一产品接口。Host 包分成 `client-contract`、`studio-protocol`、`host-client-api`、`studio-host`、平台 adapter/安装器；本地/SSH/WSL 属不同执行目标，不是把远端 `omp` 标准 stdout 直接显示在页面。[拓扑][s-arch] · [preload][s-preload] · [Web server][s-web-server] · [Host 专题][s-bridge-doc]
2. `single-runtime-worker.ts` 用 `NodeRuntimeProcessPort` 启动经安装/认证的 `installed.entrypointPath`，`cwd` 是工作区，构造 `--mode studio-host --bridge-endpoint ... --bridge-token-file ... --bridge-runtime-epoch ...`，stdio `['ignore','ignore','pipe']`，stderr 诊断。`studio-host` 保留上游交互模式与同一 `AgentSession`/`SessionManager`，桥握手完成后才放行；Host 不解析 ANSI。单独的 Shell/终端视图用 `node-pty`，不能把这一用途与 agent Bridge 混为一谈。[启动][s-launch] · [进程端口][s-process] · [CLI patch][s-patch1] · [Runtime bootstrap][s-bootstrap] · [终端源码][s-pty]
3. Host↔Runtime 是私有 IPC（Windows Named Pipe / POSIX Unix Socket），不是 RPC JSONL、TSP 或 WebSocket。控制帧以两个 4 字节**大端**长度（payload、header）开头，后接 UTF-8 JSON header/body；不同于 Tern daemon 的单一小端长度。首帧 pre-epoch `0` 的 `hello`，一次性 token 文件被 Runtime 认领并删除，challenge proof 绑定运行时身份；返回 Runtime/上游 commit、协议版本、capability/command hash。随后强制 `runtime.snapshot`；重连应仍核对身份与 epoch。[帧编码][s-codec] · [Bridge 服务][s-bridge] · [Bridge 客户端][s-bridge-client] · [握手架构][s-bridge-doc]
4. `studio.event`/投影读模型、command receipts、snapshot 和 `runtimeEpoch/stateVersion/eventSeq` 独立于 view；`accepted` 非成功，重连以 snapshot/receipt tail 对账，缺序触发重同步；断线时未决危险操作标 `outcome_unknown`，不盲重放。交互有 generation/控制租约防旧审批覆盖新会话。Runtime 压高频对话差量，Host 和 Renderer 分别降噪/缓存、虚拟列表；慢读时 Bridge 可丢可重建事件并通过序号恢复，但不把终态 receipts 当可丢数据。[状态机专题][s-bridge-doc] · [Bridge 回压说明][s-bridge] · [会话控制器][s-session-controller] · [流投影][s-live-projector] · [Renderer 架构][s-renderer-doc]
5. **系统 Runtime 选项不是原版兼容保证**：解析器实际分 `managed` / `compatible-system` / `limited-system` / `rejected`。托管 Runtime 重算二进制散列并核对发行清单；system/custom 候选必须通过活体 Studio Bridge 探测，核对握手、能力/命令、快照与关闭行为，而不是看文件名或 `--version`。因此有系统 Runtime 入口，但未经 Studio Bridge 实现的普通 `omp --mode rpc` 不能满足它。[Runtime resolver][s-resolver] · [Studio 新 mode 的 patch][s-patch1]

### 6.3 具体功能、缺口与风险

| 功能 | 证据与边界 |
| --- | --- |
| 树、fork、恢复、diff | `session.tree.get/navigate/branch`、`session.fork.nonDestructive`、rewind/undo、handoff、项目 worktree 与可选时间旅行；冷历史可单独读取，`TurnDiffCard` 与 Git 服务有独立 diff 投影。原会话可在非破坏性 fork 时继续流式；不能把恢复整个工作区等同于跳到一条消息，Time Travel 默认关闭。[Runtime 能力][s-caps] · [会话命令][s-session-cmd] · [TurnDiffCard][s-diff] · [Git 服务][s-git] · [功能文档][s-readme] |
| Agent Hub / jobs / 队列 | `agent.list/get/spawn/send/kill/revive/release/transcript.read/conversation.read/subscribe`，`job.list/get/cancel/subscribe`；队列、`core.steer`/`core.followUp`/`core.abort`、pause/resume、Plan/Vibe/Goal 等均位于 Runtime 命令表，而非仅标在按钮上。Renderer 有 Subagent 与队列组件。未运行真人会话，不能宣称每种命令所有平台实测通过。[能力清单][s-caps] · [子代理 UI][s-subagent] · [队列 UI][s-queue] · [Overlay 说明][s-patch] |
| Plan 和审批 | 有 `mode.plan.enter/exit/review.open/review.saveAndQuit/review.respond`，Plan Workspace 及审批卡专用 UI；`StudioRemoteExtensionUiContext` 提供标准选择、confirm、输入、编辑、form、结构化 `approve`，经交互 port 围栏响应。该方案比原版 RPC 的通用 `select` 更接近原生，但仍是 Studio 自己画卡片，不是浏览器运行 OMP TUI overlay。[能力清单][s-caps] · [Plan Workspace][s-plan-ui] · [ApprovalCard][s-approval-ui] · [远程扩展 UI][s-remote-ui] · [交互端口][s-interaction-port] |
| MCP、Skills、模型、设置 | 能力中心可管理 Skills/Plugins/命令/MCP，MCP 运行时面板有挂载/卸载/重启和认证动作；有模型/供应商与账号管理、角色与 effort、runtime 设置。需要通过声明的能力与相应工作区，不是一套万能的上游配置代理。未声明项与渲染器显式不支持项应分别显示。[能力中心及模型][s-readme] · [MCP Runtime 面板][s-mcp-pane] · [运行能力][s-caps] · [不支持设置 UI][s-unsupported] |
| 扩展 UI 与 TUI 共存 | `remote-extension-ui.ts` 中 `custom()` 明确抛出不支持自定义终端 UI；`setWidget`（连字符串 widget 都无此远程显示）、`setStatus`、header/footer、title、工作消息、编辑器注入/读取、autocomplete、theme switch、tool expand 不支持或空实现。可通过显式 `tui.transfer` 切换原生手动兼容模式；不等价于 GUI 端完整扩展生态。相较上游 RPC，Studio 兼容的富审批/Plan 更多，但这一适配器的轻量展示面反而更少。[Studio 远程 UI 实现][s-remote-ui] · [Studio 能力][s-caps] · [原版 RPC UI 实现][o-rpc-mode] |
| 媒体与翻译边界 | 有浏览器工作台、计算机控制、dictation、Markdown/媒体；`live.start` 需已认证的前端音频 sideband，否则不能启动，`loop.enable` 不支持 token limit（使用 turns/minutes）。能力声明不证明所有组合可用：操作前读取握手 capability grade，而非渲染固定菜单。[Studio 能力与限制][s-caps] · [功能文档][s-readme] |
| Windows、macOS、Linux | 发布 Windows x64/arm64 安装器（无 Authenticode），macOS arm64 桌面包 ad hoc 签名、未公证，Linux x64 `.deb`/AppImage（上游文档基线 Ubuntu 24.04/glibc 2.39+）；远端包矩阵与桌面资产不同（另有 darwin-x64 / linux-arm64 远端）。Windows 历史故障 [#8 preload 沙箱][s-w8]、[#87 Runtime smoke EBUSY][s-w87] 已关闭；目前 worker 仍明确处理后台 Named Pipe 断线与恢复，不能把已关闭故障写成当前确定仍坏。[Release][s-release] · [平台和签名说明][s-readme] · [Windows worker][s-launch] |

**可借鉴的设计**：把 UI/传输、Host 领域操作、Runtime 事实与只读归档分开；用稳定会话标识/写者租约、序号/epoch、快照和审批 generation 维持恢复正确性；透传可观察的错误；独立 PTY 让 Shell 不阻塞 chat transport。流式读模型做有界存储与分页，不把所有文本解析、工具明细和大媒体堆进 React 根组件。[Studio 架构][s-arch] · [Host 专题][s-bridge-doc] · [Renderer 专题][s-renderer-doc]

**不宜直接复制的代价（架构判断）**：强耦合上游的 Overlay 加 4 组 Seam，补丁触及真实 CLI、会话、模式和扩展生命周期；更新要处理 OMP 变更、双端 wire、补丁/内容哈希、Bun/Rust/各平台原生二进制签名与发布、兼容数据/回滚。不能以「只是替换一个 CLI 路径」估算复用成本。私有 Bridge 上还有 token、租约、epoch、IPC/SSH/WSL/Web 与 worker generation，任何缩减版移植都应明确放弃哪些保证。Studio 自身的性能审计记录二级页重复扫盘、CodeMirror 大 chunk、串行桥接和同步 SQLite；这是项目记录的瓶颈及改造方案，不是对该机安装包的测量或广泛「不可用」结论。[补丁及升级流程][s-patch] · [Host 专题][s-bridge-doc] · [桥启动][s-launch] · [性能审计][s-perf]

## 7. 给 `omp-bot` 的集成判据

- **会话协议适配器**：记录运行时版本/能力、请求 ID、协商、`ready`/`prompt_result`/`session_settled`、全文/增量模式、事件顺序、停止及回压；启动受版本管理的原版二进制，不假设系统 Bun。恢复读 `get_entries`/`get_tree` 或只读历史，保留 OMP 为唯一会话 writer。[RPC][o-rpc] · [JSONL 规范][o-format] · [安装][o-install]
- **交互适配器**：从一开始支持响应标准 confirm/select/editor/form 和取消；不同意/关闭/运行时断线必须真实落入拒绝/取消状态。把外部链接、弹窗 HTML、附件、用户已有浏览器、模型工具资料当不可信输入，审批界面展示原始目标和权限范围。原生 Plan 批注等若进入验收范围，另设能力端口或清楚说明只能从原生端完成。[审批][o-approvals] · [RPC UI][o-rpc] · [Tern][o-tern] · [原生计划][o-interactive]
- **能力缺口度量**：先通过 RPC 覆盖聊天/树/工具事件/子代理/队列/标准弹窗；将「任意扩展组件」「Tern 浏览器/分屏」「完整原生 Plan」「MCP 安装/认证」「跨目标后台常驻」分别验证，不凭协议版本推断。若只缺业务回调，优先验证 Bun SDK 的宿主端口；若目标是几乎原样复刻 TUI，评估 TSP PTY 面；仅当必须共享上游运行期状态而上述方式都不足，再选择显式 pin/补丁。[SDK][o-sdk] · [RPC 能力][o-rpc] · [Studio 接缝][s-patch] · [TSP][t-spec]

**核验范围**：使用 GitHub API、固定提交的 GitHub 源码和官方文档；未构建/启动 Studio、未运行跨平台矩阵和图形行为验证，也未验证 Tern 专有客户端的内部实现。发现官方文本与源码/资产版本口径不同处，以上明确标注 Release、HEAD、Runtime 三条基线。源代码审阅证明相应分支与契约存在，不等于功能逐条运行验证。

[o-meta]: https://api.github.com/repos/can1357/oh-my-pi
[o-commits]: https://api.github.com/repos/can1357/oh-my-pi/commits?per_page=5
[o-release]: https://github.com/can1357/oh-my-pi/releases/tag/v19.6.0
[o-release-commit]: https://github.com/can1357/oh-my-pi/commit/f8e5b80af1229795be26731e0904864a0090f3de
[o-license]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/LICENSE
[o-root]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/package.json
[o-packages]: https://github.com/can1357/oh-my-pi/tree/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages
[o-w1]: https://github.com/can1357/oh-my-pi/issues/22755
[o-w2]: https://github.com/can1357/oh-my-pi/issues/22643
[o-w3]: https://github.com/can1357/oh-my-pi/issues/7626
[o-w4]: https://github.com/can1357/oh-my-pi/issues/14492
[o-install]: https://omp.sh/docs/install
[o-using]: https://omp.sh/docs/using
[o-providers]: https://omp.sh/docs/providers
[o-roles]: https://omp.sh/docs/roles
[o-usage]: https://omp.sh/docs/usage
[o-sessions]: https://omp.sh/docs/sessions
[o-tree]: https://omp.sh/docs/session-tree
[o-format]: https://omp.sh/docs/session-format
[o-tools]: https://omp.sh/docs/tools
[o-editing]: https://omp.sh/docs/editing
[o-code]: https://omp.sh/docs/code-intelligence
[o-notebook]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/notebook-tool-runtime.md
[o-web]: https://omp.sh/docs/web
[o-plan]: https://omp.sh/docs/plan
[o-approvals]: https://omp.sh/docs/approvals
[o-tern]: https://omp.sh/docs/tern
[o-vibe]: https://omp.sh/docs/vibe
[o-subagents]: https://omp.sh/docs/subagents
[o-hub]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/agent-hub.md
[o-collab]: https://omp.sh/docs/collab
[o-extending]: https://omp.sh/docs/extension-authoring
[o-settings]: https://omp.sh/docs/settings
[o-context-files]: https://omp.sh/docs/context-files
[o-skills]: https://omp.sh/docs/skills
[o-templates]: https://omp.sh/docs/prompt-templates
[o-ttsr]: https://omp.sh/docs/ttsr
[o-mcp]: https://omp.sh/docs/mcp
[o-themes]: https://omp.sh/docs/themes
[o-keys]: https://omp.sh/docs/keybindings
[o-slash]: https://omp.sh/docs/slash
[o-cli-doc]: https://omp.sh/docs/cli
[o-headless]: https://omp.sh/docs/headless
[o-acp-doc]: https://omp.sh/docs/acp
[o-ca-package]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/package.json
[o-cli]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/cli.ts
[o-main]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/main.ts
[o-index]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/index.ts
[o-sdk-src]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/sdk.ts
[o-sdk]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/sdk.md
[o-session]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/session/agent-session.ts
[o-session-manager]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/session/session-manager.ts
[o-sql-storage]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/session/sql-session-storage.ts#L8-L65
[o-redis-storage]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/session/redis-session-storage.ts#L10-L47
[o-session-events]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/session/agent-session-events.ts
[o-agent-pkg]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/agent/package.json
[o-agent]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/agent/src/agent.ts
[o-loop]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/agent/src/agent-loop.ts
[o-ai-pkg]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/ai/package.json
[o-catalog-pkg]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/catalog/package.json
[o-auth-store]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/ai/src/auth/store.ts
[o-auth-sql]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/ai/src/auth/sqlite-credential-store.ts
[o-tui-pkg]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/package.json
[o-tui-doc]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/tui-runtime-internals.md
[o-wire-pkg]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/wire/package.json
[o-omptype]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/omptype/package.json
[o-n-package]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/natives/package.json
[o-n-cargo]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/crates/natives/Cargo.toml
[o-n-arch]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/natives-architecture.md
[o-n-loader]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/natives-addon-loader-runtime.md
[o-n-build]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/natives-build-release-debugging.md
[o-rpc]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/rpc.md
[o-rpc-mode]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-mode.ts
[o-rpc-types]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-types.ts
[o-rpc-frame]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-frame.ts
[o-rpc-output]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-output.ts
[o-rpc-events]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-session-events.ts
[o-rpc-subs]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-subagents.ts
[o-rpc-client]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/rpc-client.ts
[o-rpc-schema]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/rpc/wire/rpc-wire.schema.json
[o-daemon]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/daemon/protocol.ts
[o-daemon-server]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/daemon/server.ts
[o-daemon-db]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/daemon/store.ts
[o-units]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/daemon/units.ts
[o-auth-broker]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/cli/auth-broker-cli.ts
[o-acp]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/acp/acp-agent.ts
[o-acp-mode]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/acp/acp-mode.ts
[o-acp-builtins]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/slash-commands/acp-builtins.ts
[o-builtins-modes]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/slash-commands/builtin-modes.ts#L330-L356
[o-command-discovery]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/slash-commands/available-commands.ts
[o-ask]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/tools/ask.ts
[o-approval-code]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/tools/approval.ts#L962-L995
[o-tool-reg]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/tools/registry.ts#L629-L685
[o-tool-index]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/tools/index.ts
[o-interactive]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/interactive-mode.ts
[o-input]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/controllers/input-controller.ts
[o-tui-ext]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/modes/controllers/extension-ui-controller.ts
[o-tui-approval]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/ui/overlays/panels/approval-dialog.tsx
[o-extension-types]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/extensibility/extensions/types.ts
[o-urls]: https://github.com/can1357/oh-my-pi/tree/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/internal-urls
[o-tsp]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/wire/src/tsp.ts
[o-surface]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/src/surface.ts
[o-apc]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/src/native/apc.ts
[o-tsp-conn]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/src/native/connection.ts
[o-tsp-backend]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/src/native/backend.ts
[o-reconcile]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/src/native/reconcile.ts
[o-fake-tern]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/tui/test/native/fake-tern.ts
[o-tern-wire]: https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/packages/coding-agent/src/tools/browser/tern/wire.ts
[t-spec]: https://docs.stencil.so/tern/protocol/
[t-transport]: https://docs.stencil.so/tern/protocol/transport.md
[t-hello]: https://docs.stencil.so/tern/protocol/handshake.md
[t-docs]: https://docs.stencil.so/tern/protocol/documents.md
[t-input]: https://docs.stencil.so/tern/protocol/input.md
[t-elements]: https://docs.stencil.so/tern/elements/index.md
[t-sdk]: https://docs.stencil.so/tern/protocol/sdks.md
[t-repo]: https://github.com/stencil-hq/tern-sdk
[t-early]: https://stencil.so/tern
[s-meta]: https://api.github.com/repos/the-snowpear/omp-studio
[s-contributors]: https://api.github.com/repos/the-snowpear/omp-studio/contributors?per_page=10
[s-commits]: https://api.github.com/repos/the-snowpear/omp-studio/commits?per_page=5
[s-release]: https://github.com/the-snowpear/omp-studio/releases/tag/v0.2.16
[s-release-commit]: https://github.com/the-snowpear/omp-studio/commit/af8540314d2559a5e9ba990662fca042ef4641d2
[s-w8]: https://github.com/the-snowpear/omp-studio/issues/8
[s-w87]: https://github.com/the-snowpear/omp-studio/issues/87
[s-license]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/LICENSE
[s-root]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/package.json
[s-desktop]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/package.json
[s-renderer]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/package.json
[s-vite]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/vite.config.ts
[s-app]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/App.tsx
[s-readme]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/README.en.md
[s-preload]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/src/preload.ts
[s-pack]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packaging/electron-builder.yml
[s-arch]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/docs/architecture.md
[s-bridge-doc]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/docs/architecture/runtime-bridge-and-host.md
[s-renderer-doc]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/docs/architecture/renderer-and-workbench.md
[s-pin]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/upstream.json
[s-patch]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/README.md
[s-series]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/patches/series.json
[s-patch1]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/patches/0001-studio-cli-entry.patch
[s-launch]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/src/single-runtime-worker.ts#L479-L557
[s-process]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/runtime-process-port.ts#L45-L95
[s-resolver]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/runtime-resolver.ts
[s-pty]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/src/terminal-pty.ts
[s-codec]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-protocol/src/frame-codec.ts
[s-bridge]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/bridge-server.ts
[s-bridge-client]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/bridge-client.ts
[s-bootstrap]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/host/bootstrap.ts
[s-caps]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/bridge-capabilities.ts
[s-session-controller]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/runtime-session-controller.ts
[s-session-cmd]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/src/session-commands.ts
[s-web-server]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/src/web/server.ts
[s-live-projector]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/services/conversation-live-projector.ts
[s-remote-ui]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/remote-extension-ui.ts
[s-interaction-port]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/services/interaction-port.ts
[s-catalog]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/session-catalog.ts
[s-ledger]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/command-ledger-store.ts
[s-workspaces]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/workspace-registry.ts
[s-app-settings]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/settings/appSettings.ts
[s-purge]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/packages/studio-host/src/session-purge-maintenance.ts
[s-diff]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/conversation/TurnDiffCard.tsx
[s-git]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/desktop/src/git-service.ts
[s-subagent]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/agents/SubagentRuntime195.tsx
[s-queue]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/composer/RuntimeQueue.tsx
[s-plan-ui]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/deck/PlanWorkspace.tsx
[s-approval-ui]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/deck/ApprovalCard.tsx
[s-mcp-pane]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/capabilities/McpRuntimePane.tsx
[s-unsupported]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/apps/renderer/src/settings/UnsupportedSettings.tsx
[s-perf]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/doc/secondary-pages-perf-plan.md
