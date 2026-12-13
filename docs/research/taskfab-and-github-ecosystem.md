# TaskFab 数字员工与 2026 桌面 Agent 生态对照

- 调查日期：2026-12-13
- 本地参照：`D:\up-v2\.codex-write-probe-20261111\task-fab - 副本`（只读）。HEAD `e1ac6da`，`2026-12-10 04:35:32 +0800`，`feat: 新增debug路由`
- 上游仓库（README 自称）：<https://github.com/huxixx/TaskFab>
- GitHub 数字快照：同日 GraphQL `stargazerCount` / `pushedAt`。旧 org 是否仍指向现仓库，用 `gh api repos/<old>` 的 `full_name` 核对，不是网页跳转猜测
- 本文只记录已打开的源码、清单和 API 字段。未跑构建，未改参照仓库（跨会话委托专题补充见 [TaskFab 与 Orca 跨会话委托与责任转移核对记录](./taskfab-and-orca-delegation-evidence.md)，仅供后续 S2 备查）

---

## A. TaskFab（本地副本）

### A1. 技术栈与工程

不是 Electron，也不是 Tauri。产品是 **本地优先的 Node 服务 + Vue SPA**；Desktop 只是原生壳，把同一套 runtime 拉到 loopback。

| 层 | 实测 |
|---|---|
| 运行时 | Node `>=24`，`packageManager: pnpm@11.13.1`，`"type": "module"` |
| 语言 | TypeScript `^5.9.2`，`target/module` = `ES2023` / `NodeNext`，`verbatimModuleSyntax`、`exactOptionalPropertyTypes`、`noUncheckedIndexedAccess` |
| 布局 | pnpm workspace：`apps/*`、`packages/*`。包：`@taskfab/core`、`@taskfab/server`、`@taskfab/cli`、`@taskfab/web` |
| 服务 | Fastify `^5.6.2` + `@fastify/websocket` `^11.2.0` + `@fastify/static` + `@fastify/multipart`。默认端口 **8888** |
| 前端 | Vue `^3.4`、Vite `^5`、Pinia `^2.1`、`vue-i18n` `^9.14.5`、Tailwind CSS **3.4.17**、Less、`reka-ui` `^2.9.10`、`class-variance-authority`、`lucide-vue-next`、`vue-sonner`、`xterm` `^5.3`、`marked`、`mermaid`、`highlight.js`、`dompurify` |
| 路由 | 顶层不用 `createRouter`。`App.vue` + `useTopLevelRouteSync.ts` 手写 hash：`#/console`（数字员工）与 `#/chat`（代码会话）。`vue-router` 在依赖里，`components.d.ts` 会自动注册 `RouterLink`，但产品 IA 不走它 |
| 状态 | Pinia。员工相关：`stores/controlPlatform.ts`、`employeeStatus.ts`、`connectors.ts`、`console.ts` |
| 持久化 | **无 ORM**。`node:sqlite` 的 `DatabaseSync`，文件名 `taskfab_state.sqlite3`（`DEFAULT_DATABASE_FILENAME`）。另有用户 `config.json`。`SQLITE_SCHEMA_VERSION = 46`，可迁移起点 `SQLITE_OLDEST_MIGRATABLE_SCHEMA_VERSION = 23`。WAL，写锁默认 30s |
| 模型 | 进程内 SDK：`@anthropic-ai/sdk` `^0.120`、`openai` `^7.5`，另有 Gemini transport。不是外挂 coding-agent CLI |
| MCP | `@modelcontextprotocol/sdk` `^1.30`。传输：`StdioClientTransport` / `SSEClientTransport` / `StreamableHTTPClientTransport`（`packages/taskfab-core/src/infrastructure/mcp/client.ts`） |
| CLI TUI | `@earendil-works/pi-tui` **0.84.2**（`apps/taskfab-cli`）。包装器 `taskfab` / `taskfab.bat` 调 `corepack pnpm` |
| 定时 | 产品级 cron：`croner` `^10.0.1`。员工心跳是自研 interval + SQLite lease，不是 cron |
| IM | 飞书走自研 gateway / `lark-cli`；企微 `@wecom/aibot-node-sdk` `1.0.7` 长连接。GitHub 事件走宿主 `gh` CLI，Gitee 走 v5 HTTP |
| 桌面 | Windows：C# WinForms + **WebView2**（构建脚本钉 `WebView2Version = 1.0.2849.39`）+ 内置 `runtime/node/node.exe` + NSIS（`tools/desktop/installer.nsi`）。macOS：Swift tools **6.0**、`macOS(.v13)`、AppKit + **WKWebView**（`tools/desktop/macos/Package.swift`）。本地 `tools/desktop/VERSION` = **1.5.3**。README 公开包仍写 pre-release `v1.4.3-alpha`，且声明 Mac `signed=false` / `notarized=false` |
| 测试 | Vitest `^3.2.4`（core/server/cli/web）；`node --test` 覆盖 `tools/dev/taskfab-service*.mjs` 与 skills；Playwright `^1.60` 只在 web e2e 脚本里，不是全仓默认 runner |
| 许可证 | 仓库根 README 写明 **未放置许可证文件** |

进程模型：Desktop/CLI 拉起 **同一个 Node 进程** 上的 Fastify。壳与页面之间没有 Electron IPC，只有 `http://127.0.0.1:<port>/` 与 WebSocket。源码开发时 Vite 在 `127.0.0.1:3003`，把 `/api` 和 `/ws` 代理到 8888。

数据目录：源码与 Desktop 默认共用一份用户数据（`TASKFAB_DATA_DIR` 可隔离）。README：Windows `%LOCALAPPDATA%\TaskFab`，macOS `~/Library/Application Support/TaskFab`。同一数据目录不要开两个端口。

### A2. 模块边界

```text
taskfab / taskfab.bat          唯一命令入口
apps/taskfab-cli               TUI + 把 server 当库启动
apps/taskfab-server            Fastify 路由、员工运行时、连接器、调度、WS
apps/taskfab-web               Vue 工作台（构建产物由 server 静态托管）
packages/taskfab-core          模式、工具、MCP、模型、SQLite
tools/desktop                  Win/mac 壳与安装器，不是应用逻辑
config/                        模式 prompt：TASKFAB_DIGITAL_EMPLOYEE_*.md、skills、mcp_configs
```

`apps/taskfab-server/src` 按域拆目录：`employee/`、`connector/`、`session/`、`turn/`、`scheduler/`、`websocket/`、`worktree/`、`mcp/`、`memory/`、`shell/`、`runtime/`。核心循环仍在 `employee/employee-runtime.ts`（约 3095 行），调度在 `employee-kernel-scheduler.ts`。

Agent 不走 ACP，也不把 Claude Code / Codex 当子进程主路径。模式注册在 `packages/taskfab-core/src/domain/agent/mode-registry.ts`：

| mode | 角色 | 工具面 | `max_iters` |
|---|---|---|---|
| `assistant` | 代码会话根 | builtin + MCP + CLI delegation | 默认 |
| `digital_employee_executive` | 心智。prompt `TASKFAB_DIGITAL_EMPLOYEE_EXECUTIVE.md` | builtin/MCP/CLI delegation **全关**，只用管理工具 | 30 |
| `deep_work` | worker 默认模式。prompt `TASKFAB_DEEP_WORK.md` | builtin + MCP + CLI delegation，`subagent_visibility: ["*"]` | 200 |
| `digital_employee_expression` | 表达层。prompt `TASKFAB_DIGITAL_EMPLOYEE_EXPRESSION.md` | 工具全关，`parallel_tool_calls: false` | 1 |

三个 mode 都是 `user_selectable: false`。代码会话用户选的是 `assistant`。

会话流：浏览器/TUI 发 WS；员工控制台另外用 SSE。`app.ts` 注册：

- `/ws/:clientId` 会话通道
- `/ws/shell`、`/ws/terminal`
- `GET /api/digital-employees/events`：`text/event-stream`，15s `: keepalive`

客户端消息类型在 `websocket/message-protocol.ts`：`user-message`、`interrupt`、`approval-response`、`get-pending-approvals`、`btw-query`、`get-incremental-events`、`get-recovery-skeleton` 等。审批是会话协议的一等消息，不是员工工具名。

Worker **不是独立 OS 进程**。`dispatch_worker` 在同一 Node 里开隔离 session，可选 git worktree，再跑 `deep_work` turn。重活隔离靠会话 + worktree + capability pack，不靠 sidecar。

### A3. 数字员工数据模型

配置真源是 SQLite 表 `digital_employees`，不是一堆 JSON 文件。列很瘦，业务字段在 `payload_json`：

```sql
CREATE TABLE digital_employees (
    employee_id TEXT PRIMARY KEY,
    display_name TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    lane TEXT,
    lifecycle_state TEXT,
    capability_pack_id TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    payload_json TEXT NOT NULL
);
```

API 投影是 `EmployeeService` 的 `DigitalEmployeeView`（`employee-service.ts`）：

- 身份：`id`、`display_name`、`lane`、`enabled`
- 生命周期：`lifecycle_state` ∈ `active | paused | disabled`
- 模型：`capability_pack_id` + `capability_pack_ids`，层只有三档：`executive | worker | expression`（`RUNTIME_MODEL_LAYERS`）。Pack 再绑 slot：`working`、`multimodal`、`image`、`web_search`、`subagent`、`topic`。默认 pack id `pack_default`
- 能力策略 `capability_policy`：`skills` / `mcp.servers` / `mcp.tools`，各有 `allowlist`、`default_active`、`disabled`（`capability-policy.ts`）。执行体 mode 本身关掉 MCP；策略作用在 worker / 代码会话
- 工作区：`project_home`、`worktree_strategy`、`worker_plan_mode`、`app_mode`、`kanban_url`、`memory_profile`
- 人设：`rules_prompt`、`interaction_persona`
- 节奏：`progress_interval_seconds`、`objective_continuation_interval_seconds`
- 职责：`standing_duties[]`、`tracks[]`、`ephemeral_tracks`
- 渠道绑定（员工侧只存引用）：`connectors[]`、`chats[]`、`wechat_chats[]`、`repos[]`、`send_identity`、`fetch_identity`、`feishu_identity`、`wechat_identity`
- 运行时拼接：`live_status`

凭证不进员工行。连接器 profile 在文档库 `connector_profiles`（`factory.ts`：`new SqliteDocumentStore(database, "connector_profiles")`）。类型目录 `connector/catalog.ts`：

| id | 状态 | 鉴权 |
|---|---|---|
| `taskfab_group` | available | 本地群，无 OAuth |
| `feishu` | available | 用户 OAuth / `lark-cli` profile |
| `feishu_bot` | available | app_id/secret，可配 `polling_interval_seconds` 默认 60 |
| `github` | available | 宿主 `gh`，不在 TaskFab 里存 token |
| `gitee` | available | `access_token` write-only |
| `wecom_aibot` | available | BotID/Secret，SDK 长连接 |
| `dingtalk`、`pipeline` | `coming_soon` | 无实现 |

可 patch 字段白名单：`display_name`、`enabled`、`lane`、`send_identity`、`fetch_identity`、`project_home`、`worktree_strategy`、`worker_plan_mode`、`app_mode`、`kanban_url`、`memory_profile`、`rules_prompt`、`interaction_persona`、节奏、pack、`capability_policy`、`standing_duties`、`lifecycle_state`、`ephemeral_tracks`、`tracks`。

看板卡是第二张关系表，正文仍是 JSON：

```sql
CREATE TABLE cards (
    employee_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    kind TEXT NOT NULL DEFAULT 'task',
    updated_at TEXT NOT NULL DEFAULT '',
    card_json TEXT NOT NULL,
    PRIMARY KEY (employee_id, card_id)
);
```

`KanbanCard`（`kanban-service.ts`）：

- `status`：`open | in_progress | blocked | done | failed | superseded`
- `kind`：`task | standing | objective`
- `execution_status`：`idle | admitting | running | succeeded | failed | stalled | interrupted`
- worker 指针：`worker_session_id`、`execution_attempt`、`execution_event_after_version`
- 计划：`plan_mode: sequential | parallel`、`subtasks`、`steps`（objective）、`work_steps`、估时/燃尽字段
- 完成门：`completion_requirements`、`completion_evidence`、`completion_gate`
- 例行：`routine_interval_seconds`、`active_windows`、`standing_timezone`
- 溯源：`wiki_group_id`、`reply_target_sink`、`history`

相关表（同一 SQLite 平面，`schema.ts`）：

- `intents` / `promises` / `renders`：出站表达、承诺、已渲染文本
- `scheduler_lease`：`(employee_id PK, owner_id, owner_process, epoch, heartbeat_at, acquired_at)`，防多进程双心智
- `monitors`：员工自建轮询（`kind` 默认 `poll`，`interval_seconds` 默认 60）
- `internal_groups` / `_members` / `_messages` / `_artifacts`：员工之间的本地群
- `memories`：`project_id + employee_id + scope + type + content_hash` 唯一
- `employee_track_state`、`employee_commit_claims`、`employee_intentions`、`employee_episodes`、`employee_perceptions`、`employee_identity_anchors`
- `approval_requests` / `approval_grants`：会话级人工批准，FK 到 `apps(app_id)`
- `user_prompt_queue`、`agent_message_queue`：持久队列
- `durable_documents`：含员工会话文档（自激定时器存在 `employeeSessions` namespace，不单开表）
- `background_commands`：长命令输出游标

记忆不是独立向量库表。V2 记忆在 `docs/features/F002-*` 有设计，运行时字段是 `memory_profile` + `memories` 行 + episode/perception。本次未把 embedding 索引当成已落地的员工必选依赖。

可移植包：`employee/digital-employee-package.ts`，路由 `POST /api/digital-employees/import-package` 与 `validate`。UI：`EmployeePackageImportPanel.vue`。

### A4. 生命周期与执行引擎

创建：

1. UI 四步向导 `EmployeeWizard.vue`：`basics` 基础配置、`capabilities` 能力与环境、`delivery` 发布方式、`review` 确认创建。文案在 `zh-CN.ts` 的 `wizard.steps`
2. `POST /api/digital-employees` → `EmployeeService.upsert`，再 `feishu.startLongConnections()` / `wecom.startLongConnections()`
3. 向导还可 `POST /api/digital-employees/wizard/install`、`GET .../wizard/env-check`
4. 不绑 IM 也能用。空员工时工作台引导创建/导入

生命周期 API：

- `POST /api/digital-employees/:id/lifecycle`，body `state`
- `POST /api/digital-employees/:id/pause`：有 `card_id` 则 `stopWorker`，否则 `interruptExecutive`
- `POST .../nudge`：仅 `enabled && lifecycle_state === active`，否则 409。写入 executive wake，sink 默认 `taskfab-console:<id>`
- `POST .../drain-now`：立刻抽干心智队列
- `PATCH /api/digital-employees/:id`：配置热更新。README 称 worktree 策略对**下次派工**生效，不必重启员工

唤醒源（都进 `ExecutiveWakeQueue`，再由 kernel tick 串行抽干）：

| 源 | 机制 |
|---|---|
| 工作台对话 / nudge | HTTP → `enqueueExecutiveWake`，source 如 `control-plane.nudge` |
| 飞书 | 长连接或 bot 轮询；入站先落库再唤醒 |
| 企微 | `@wecom/aibot-node-sdk` 长连接，心跳由 SDK 做 |
| GitHub / Gitee | `CodeHostPollerService` 轮询 issue/PR/评论，高水位在 poller state |
| 内部群 | `internal_group_messages`，sink 前缀 `TASKFAB_GROUP_SINK_PREFIX` |
| 进度 tick | `EmployeeKernelScheduler`，默认 **15s** `setInterval`，heartbeat 约为 `stealTimeout/3`（构造默认 steal **60s**） |
| 自激定时 | `ScheduledWakeService`：`after_seconds` 整数，**30s–864000s（10 天）**，文档存在 `employeeSessions`，重启后续跑 |
| 例行职责 | `standing_duties` 物化成 `kind=standing` 卡，自带 `routine_interval_seconds` |
| 监视器 | `create_monitor` 工具写入 `monitors`，poll 命令 |
| 客观续作 | `objective_continuation_interval_seconds` |

`EmployeeKernelScheduler` 注释写明：这不是用户产品里的 `scheduled_tasks`。产品定时在 `scheduler/scheduler-service.ts`，触发 `relative | interval | cron`，绑定 `bind_existing | new_session`，状态 `active | paused | completed | failed | cancelled`，用 `croner` 算下次触发，跑的是普通 turn 或注册 executor。两套调度不要合成一个。

多进程：lease 的 `owner_process = pid:<pid>`。启动时同步 `heartbeatRoster()`，避免共享库的多个 web 进程同时 drain。停机先安装 deny authority，等 in-flight cycle 结束再放 lease。一个员工 tick 失败不会饿死花名册（`Promise.all` 按员工并行，员工内部 FIFO）。

派工：

- 工具 `dispatch_worker` / `dispatch_workers`（`executive-tools.ts`）
- `worktree_strategy === "none"`：`sessions.bindDirectWorkspace(sessionId, projectHome)`
- 其他非空策略：`worktrees.createOrReclaim`，名字 `taskfab/worker-` + `sha256(employeeId + "\0" + cardId)` 前 20 hex
- UI 文案有四档：`none`、`per_issue`、`per_chat`、`shared`（`zh-CN.ts`）。运行时检索只看到 `"none"` 一个分支。隔离键是员工+卡，不是 issue id / chat id。文案比实现细
- worker session tag：`role=worker`、`mode=deep_work`、`capability_pack_id` 取 worker 层、`track_id`、`execution_mode`
- 完成要过 `card-completion-gate`，不是模型说 done 就算 done
- 心智工具还有：`kanban_list/search/get/update`、`work_block`、`stop_worker`、`message_worker`、`communicate`、`dismiss_signal`、`objective_set/advance/complete`、`create_monitor`、`list_monitors`、`list_promises`、`promise_update`、`mind_track_update`、`causal_commit/update`、`arm_conditional`、群 wiki `search/read/write_group_wiki_page`

表达：心智不直接对外发最终话术。`communicate` 写入 intent；`digital_employee_expression` 用 gist 决定首发/抑制/增量/更正；结果进 `renders`。`max_iters: 1`，避免表达层自己开工具循环。

审计：卡 `history`、`session_events`、intent/render、episode、perception、approval 行、WS incremental events。调试面有 `/api/debug/sqlite/...`，会 redact `digital_employees` 密钥（`debug-inspector`）。

### A5. 多员工协作、审批、人在回路

协作原语是 **内部群 + communicate + 看板**，不是自由 agent mesh。

- 建群：`internal_groups` + `internal_group_members`。消息带 `mentions`、`work_card_id`、附件 BLOB
- `communicate` 可带 `targetEmployeeId`，把意图送到另一个员工的 sink
- 承诺：`promises` 有 `soft_deadline_at`；HTTP `POST .../promises/:promiseId/fulfill|cancel`
- 人在回路：
  - 控制台 nudge / 对话（人工指令进 wake，sender 文案是「中控（人工指令）」）
  - 生命周期暂停/停 worker
  - 会话审批：`approval-response` WS + `approval_requests`
  - 插件 `ask-user`（`domain/plugin/system/ask-user.ts`）在 **有插件工具的 mode**（worker / assistant），执行体 mode 关掉了 plugin tools
- 通知：员工事件走 SSE；Desktop 另有宠物窗（`PetWindow.cs` / `PetWindowController.swift`），独立 WebView profile，不是系统托盘代理架构
- 没有独立 inbox 产品对象。待人处理的东西落在：blocked 卡、open promise、pending approval、内部群未读消息

### A6. UI

| 面 | 路径 / 组件 |
|---|---|
| 默认入口 | `#/console`，`ConsoleView.vue` |
| 代码会话 | `#/chat`，`ChatView.vue`（Diff、文件树、终端、Skills、MCP、定时任务） |
| 员工页签 | `ConsoleTab = chat \| timeline \| board \| cognition`。hash：`#/console/:id[/board\|timeline\|cognition][/config]` |
| 配置 | 叠在页签后的 `/config`，组件 `control-platform/EmployeeDetail.vue`（生命周期、连接器、project home、导出包） |
| 看板 | `KanbanBoardView.vue`、`KanbanBurnChart.vue`、`KanbanGanttChart.vue` |
| 对话 | `EmployeeChatPanel.vue` |
| 花名册 | `ConsoleSidebar.vue` + 连接器轨 `ConnectorRail.vue`。连接器 hash：`#/console/connector/<type>[/<profile>]` |
| 向导 | `EmployeeWizard.vue` 四步。IM 可选，文案明确「无需接入 IM 也能立即使用」 |
| 空态 | 无员工时引导创建/导入 |

设置里的模型 / Skills / MCP / 插件 / 定时任务是代码会话与全局配置，不是每个员工一棵独立 IDE。

### A7. 值得借 / 不该照搬

值得借：

1. **心智 / worker / 表达三层**，并且用 mode 把工具面切开。执行体不能自己改仓库，表达层不能开工具。这比「一个长会话又聊又写代码」稳。
2. **看板是跨消息锚点**，卡状态和 execution 状态分开。续作对着 card_id，不靠聊天记忆。
3. **连接器 profile 与员工解耦**。凭证一处，员工只存 `profile_id`。IM 不是员工存在的前提。
4. **单心智 + lease**。共享 SQLite 时用 `scheduler_lease` 保证只有一个进程 drain。停机先夺权再放锁。
5. **CLI / Web / Desktop 同一 runtime**。壳只负责起进程和加载 loopback，不复制业务。
6. **按层选模型**（executive / worker / expression），而不是一个全局模型打所有角色。
7. **完成门、commit claim、wake 幂等 id**（`requestScope` 哈希）适合重放，不要只靠模型自觉。

不该照搬：

1. `employee-runtime.ts` 已是上帝对象。数字员工、worktree、飞书、企微、代码托管、内部群、完成门全揉在一个类。omp-bot 应拆成 wake、admission、outbound 三个端口。
2. `payload_json` + 关系列双写。查询靠列，真相在 JSON。schema 已走到 v46，迁移链从 v23 保留。新系统要么关系化关键字段，要么文档库，不要两套都当真源。
3. 自研 WinForms/WebView2 + Swift/WKWebView 换来了「不捆 Chromium」，代价是两条壳、宠物窗、签名/公证（本地 VERSION 1.5.3，公开文档仍是未公证的 1.4.3-alpha）。除非明确拒绝 Electron 体积，否则维护成本高于收益。
4. 手写 hash 路由与 `vue-router` 并存。嵌套 `#/console/:id/:tab/config` 已经需要专门测试文件。新 UI 用一个路由器。
5. Web 生产构建 `minify: false`（`vite.config.ts`）。可读性优先，不是发布形态。
6. worktree 策略文案四档、运行时只分 none / 非 none。不要把 UI 枚举当成隔离语义。
7. 执行体工具名（`causal_commit`、`arm_conditional`、`mind_track_update`）和 TaskFab 认知模型绑死。借边界，不借词表。
8. GitHub 依赖宿主 `gh` 登录态。换机器或无 TTY 的 Desktop 会静默失去事件源。凭证要有应用内托管，而不是假设 CLI 已登录。
9. 无 LICENSE。不能把这份源码当可再分发组件抄进 omp-bot。
10. 同一数据目录禁止多端口。lease 解决的是双心智，不解决两个端口抢 WAL。

---

## B. GitHub 同类项目（2026-12-13 快照）

### B0. 仓库迁移（API `full_name`，不是搜索引擎）

| 旧路径 | 现路径 |
|---|---|
| `sst/opencode` | `anomalyco/opencode` |
| `block/goose` | `aaif-goose/goose` |
| `getAsterisk/claudia` | `winfunc/opcode` |
| `badlogic/pi-mono` | `earendil-works/pi` |
| `superset-sh/superset` | `ParadevAI/Paradev`（包名仍是 `@superset/repo`） |
| `cmux/cmux` | 不存在。现仓库 `manaflow-ai/cmux` |
| Conductor | 本次 `gh search repos "conductor coding agents worktree"` 无高信号开源命中。`pingdotgg/t3code` README 把它和 Codex Desktop、Claude Desktop、Cursor Glass 并列为闭源灵感，不是可检的 OSS 仓库 |

`21st-dev/1code`：5554 stars，Apache-2.0，**已 archived**，`pushedAt` 2026-03-06。不列入现役对照。`stravu/crystal`：3133 stars，MIT，`pushedAt` 2026-02-26，描述写明已改名 Nimbalyst，同样不列入。

### B1. 总表

stars / `pushedAt` 来自 2026-12-13 GraphQL。日期取 UTC 的日历日。

| 仓库 | stars | license | push | 壳 / 前端 | Agent 集成 |
|---|---:|---|---|---|---|
| [openclaw/openclaw](https://github.com/openclaw/openclaw) | 396101 | MIT | 2026-12-13 | 自述有 macOS/iOS/Android/Windows/Linux 原生应用；控制面是本地 Gateway + Control UI。`package.json` `version` `2026.12.10`，引擎 sqlite+postgres | Gateway 本地控制平面。渠道插件（WhatsApp/Telegram/Slack/Discord/iMessage 等）。模型/harness 可替换。工具默认跑在 host，可 sandbox |
| [anomalyco/opencode](https://github.com/anomalyco/opencode) | 232743 | MIT | 2026-12-13 | **不是 Tauri/Electron**。Desktop（BETA）是 Rust workspace `packages/desktop`，UI 框架 Rune（`anomalyco/rune`）。语言主仓 Rust，默认分支 `dev` | 桌面通过 `opencode-kit`：HTTP/SSE/WS 客户端 + `service.json` 发现本地/远程 server。存储：native SQLite，wasm 走 localStorage/IndexedDB |
| [stablyai/orca](https://github.com/stablyai/orca) | 178799 | MIT | 2026-12-13 | Electron `45.6.1` + electron-builder `26.15.3` + React `~19.2.9`。`version` `1.4.214`。描述：parallel agentic IDE，桌面/移动/远程 runtime | 自述用用户自己的订阅驱动 Claude Code、Grok、Codex 等 bot fleet。仓内有 `src/main` 与 Rust clippy 脚本，混合壳 |
| [openai/codex](https://github.com/openai/codex) | 138184 | Apache-2.0 | 2026-12-13 | OSS 是 Rust CLI（`codex-rs`）+ app-server，不是开源 Codex Desktop GUI。Bazel + Cargo | app-server **JSON-RPC**。README 写明 local stdio desktop sessions，以及 WebSocket / remote-control。审批方法如 `item/commandExecution/requestApproval` |
| [earendil-works/pi](https://github.com/earendil-works/pi) | 126963 | MIT | 2026-12-13 | 工具包：统一 LLM API、agent loop、TUI、CLI。不是桌面 GUI | 被 TaskFab CLI（`@earendil-works/pi-tui@0.84.2`）和一批桌面壳复用。桌面在别的仓库 |
| [paperclipai/paperclip](https://github.com/paperclipai/paperclip) | 121428 | MIT | 2026-12-13 | Node server + React UI（`@paperclipai/ui`）。README 路线图 **Desktop App 仍是未做（⚪）** | 心跳队列唤醒自带或外部 agent（Claude Code、Codex、Cursor/Gemini/bash、OpenClaw HTTP）。组织图、预算、审批门 |
| [pingdotgg/t3code](https://github.com/pingdotgg/t3code) | 98692 | MIT | 2026-12-13 | monorepo：`apps/desktop` Electron **44.10.1**、`apps/server`、`apps/web`、`apps/mobile`。另有 `native/resource-monitor` Cargo | 不转售 token。驱动本机已登录的 Claude Code / Codex CLI。一 server 多客户端（桌面/Web/手机）。线程可绑 git worktree |
| [zed-industries/zed](https://github.com/zed-industries/zed) | 96719 | 双文件：`LICENSE-APACHE` + `LICENSE-GPL`（GPL-3.0 正文）。API `spdx_id=NOASSERTION` | 2026-12-13 | 原生 Rust 编辑器，不是 WebView 壳 | **ACP host**。External Agent 通常自带 runtime/auth/tools；Zed 提供 Agent Panel。MCP 配置会转发给外部 agent（`docs/src/ai/external-agents.md`） |
| [aaif-goose/goose](https://github.com/aaif-goose/goose) | 57585 | Apache-2.0 | 2026-12-11 | Electron **45.4.1** + Electron Forge 8 + Vite + React `^19.3.1`。桌面 `package.json` version `1.63.0`，Node `^24.22.3` | 桌面启动捆绑的 `goose` CLI，对其 **ACP server** 说话（`@agentclientprotocol/sdk` `2.9.1`）。`goosed` 仍在：Justfile 清理 `ui/desktop/src/bin/goosed`，文档称其为本地 daemon，管 CLI/扩展/LLM。远程模式有 TLS 指纹 `GOOSED_CERT_FINGERPRINT` |
| [CherryHQ/cherry-studio](https://github.com/CherryHQ/cherry-studio) | 54388 | AGPL-3.0 | 2026-12-13 | Electron **45.2.2** + electron-builder `26.15.6` + electron-vite + React `^19.3.1`。应用 version `2.2.8` | 应用内 agent runtime（`@cherrystudio/agent-runtime*`）+ `build:pi-acp`。SQLite：`better-sqlite3` `13.0.3`，Drizzle migration。多模型工作区，不是单一 coding-CLI 壳 |
| [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi) | 41076 | MIT | 2026-12-13 | **主产品是 TUI + 内嵌 IDE 能力**（README：约 80k 行 Rust core、LSP/DAP）。workspace 含 `tui`、`coding-agent`、`natives`、`collab-web`，不是 Electron 桌面 | 进程内 agent。子 agent、advisor 角色、`/collab` relay。Zed 里跑的是同一个 omp，不是第二套桥。桌面 GUI 在独立仓库 |
| [iOfficeAI/AionUi](https://github.com/iOfficeAI/AionUi) | 34835 | Apache-2.0 | 2026-11-05 | Electron `^37.10.3` + electron-builder `26.15.2` + electron-vite + React `^19.1.0`。version `2.2.2`。另有 `webui` 脚本 | `@agentclientprotocol/sdk` `^0.18.2`。描述：把 OpenClaw、Hermes、Claude Code、Codex、OpenCode 等 20+ CLI agent 收成 Cowork UI。push 停在 11 月初，比星标热度冷 |
| [manaflow-ai/cmux](https://github.com/manaflow-ai/cmux) | 29169 | LICENSE 正文：**GPL-3.0-or-later**（API `spdx_id` 空） | 2026-12-13 | **macOS 原生**，Ghostty 系终端，Swift。只有 macOS DMG | 不嵌入 agent。垂直 tab + 通知环，监视已有 coding-agent pane。嵌入 PTY，不是 ACP 客户端 |
| [BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban) | 28987 | Apache-2.0 | 2026-12-05 | 本地 Web，不是原生壳。Rust `server` bin + React 18 `packages/local-web`（Vite `^7.3.6`）。npm 包 version `0.1.48`，`npx` 启动 | 后端编排 Claude Code / Codex 等。dev 脚本把 frontend/backend 分成两个端口。worktree 清理可用 `DISABLE_WORKTREE_CLEANUP` |
| [winfunc/opcode](https://github.com/winfunc/opcode) | 22497 | AGPL-3.0 | 2026-11-06 | **Tauri 2** + React 18 + Vite + Tailwind 4。`src-tauri`：`rusqlite` 0.32、tray、notification、global-shortcut、updater。version `0.2.1` | 壳用 `tauri-plugin-shell` 拉起/管理 Claude Code 会话与后台 agent。星标高，提交已两个月未动 |
| [ParadevAI/Paradev](https://github.com/ParadevAI/Paradev) | 17389 | MIT | 2026-12-13 | Bun `1.4.3` + Turborepo。`apps/desktop`：Electron **44.10.0** + React `19.3.0`，产品名仍显示 Superset。还有 `api`、`relay`、`web`、`mobile`、`agent-worker` | 自述是 Codex App / Conductor 替代：并行编排用户自己的订阅。桌面 + relay + agent-worker 拆进程 |
| [eigent-ai/eigent](https://github.com/eigent-ai/eigent) | 16007 | Apache-2.0 | 2026-12-10 | Electron `^33.2.0`（明显旧于上面几家 44/45）+ React `^18.3.1` | 描述为 Claude Cowork 的开源替代。本次只核到壳和 license，未逐文件读其多 agent 协议 |
| [siteboon/claudecodeui](https://github.com/siteboon/claudecodeui) | 14999 | AGPL-3.0 | 2026-12-10 | 产品名已是 CloudCLI（`@cloudcli-ai/cloudcli` `1.37.13`）。Vite 客户端 + Node server，可选 Electron（`electron/main.js`，electron-builder dmg/nsis/deb） | Web/远程 UI 包一层 Claude Code、OpenCode、Cursor CLI、Codex。server 与桌面分离，桌面是 server 的壳 |
| [FaqFirebase/pi-desktop](https://github.com/FaqFirebase/pi-desktop) | 483 | Apache-2.0 | 2026-12-13 | electron-vite + electron-builder。version `0.2.4-alpha`。关键字写明 pi / oh-my-pi / electron | 桌面 GUI 包 Pi 与 oh-my-pi：聊天、文件、终端、diff。星标低，但是 Pi 生态里当天仍在推的桌面，且不是 `omp-studio` |
| [am-will/gooey-pi](https://github.com/am-will/gooey-pi) | 987 | MIT | 2026-10-25 | 描述为 Pi / OMP / Prime Agent 桌面工作区。主语言 TypeScript。未再拆 package.json | 比 `pi-desktop` 更久没推（10 月）。不作为现役基准 |

### B2. 分项架构要点

**OpenCode（`anomalyco/opencode`）**  
问「是不是 Tauri」：不是。`packages/desktop/Cargo.toml` 是独立 Rust workspace（edition 2024），成员含 `apps/desktop`、`apps/desktop-thin`、`apps/web`，UI 用 Rune，不是 WebView 套 React。`ARCHITECTURE.md` 把客户端收成 `crates/opencode-kit`：HTTP/SSE/WS、`service.json` 发现、session/transcript 模型。服务端仍在仓内 `packages/server`。桌面功能按 `features/*` 零交叉依赖拆 crate（review、terminal-surface、subagents、inbox、mcp、notifications）。插件是嵌入 JS（Psychoscript），热加载，不重新编译 Rust。  
做对了：壳与 agent server 分离，UI 状态机可测，SQLite 只是桌面存储不是 agent 真源。痛：自研 UI 栈（Rune）外溢成本极高；默认分支是 `dev`，桌面仍标 BETA。omp-bot 不该复制 Rune，该复制「kit 客户端 + 本地 server 发现」。

**Goose（`aaif-goose/goose`）**  
Electron 壳 + Rust agent。2026 的桌面 README 写的是：启动捆绑 CLI，对 ACP server 说话。`goosed` 名字还在日志和远程 TLS 文档里，所以是 **ACP 会话 + 本地 daemon**，不是纯 stdio 一次性 CLI。MCP 仍是扩展面。  
做对了：GUI 不实现 agent loop；ACP 让桌面和第三方前端共用后端。痛：Electron 45 + Forge + 捆绑 Rust 二进制，打包链长；远程 goosed 要管证书指纹。

**Codex（`openai/codex`）**  
开源仓库没有桌面 GUI。集成面是 `codex-rs/app-server` 的 JSON-RPC：stdio 给本机桌面，WebSocket 给远程。人审命令有独立 approval id，不能用会话级永久批准绕过。  
做对了：协议稳定、审批是协议消息。痛：官方桌面不在这个仓库，OSS 客户端要自己实现 JSON-RPC 客户端。若 omp-bot 要「驱动 Codex」而不是「变成 Codex」，应对 app-server，不要嵌 Rust crate。

**oh-my-pi / pi**  
`can1357/oh-my-pi` 把 IDE 能力做进 TUI（LSP、DAP、Rust core），协作用 `/collab` relay，不在主仓发 Electron。`earendil-works/pi` 是工具包。桌面是外围：`FaqFirebase/pi-desktop`（当天有推，483 stars）、`the-snowpear/omp-studio`（搜索可见，本次未拆包）、`am-will/gooey-pi`（10 月后停更）。TaskFab 只借用了 `pi-tui`，没有嵌入 omp。  
做对了：agent 与 GUI 分仓，GUI 可以死掉不影响 harness。痛：桌面碎片化，没有一个官方 GUI 成为默认壳。

**T3 Code / Paradev / Orca / vibe-kanban / opcode / CloudCLI**  
这一组的共同点是 **不拥有模型循环，拥有线程、worktree 和审批 UI**：

- T3：Electron 44 + 独立 server + 手机客户端。README 明确 worktree per thread、diff、一键 PR，以及远程（局域网 / Tailscale / T3 Connect）。
- Paradev（原 Superset）：Electron 44 + `agent-worker` + `relay`。包名还没改完，品牌迁移中。
- Orca：Electron 45，星标很高，定位是并行 agent IDE / bot fleet。
- vibe-kanban：Rust HTTP server + React。看板是产品，不是聊天侧栏。适合「多 agent 任务板」，不适合当桌面壳模板。
- opcode：Tauri 2 + shell 插件管 Claude Code，带 tray/通知/快捷键/SQLite。架构干净，但 2026-11-06 后无 push。AGPL。
- CloudCLI：先有 server，Electron 是可选打包。适合远程看会话，不适合当数字员工运行时。

**Cherry Studio / AionUi / Eigent**  
通用 AI 桌面，Electron + React，ACP 或自研 runtime 开始吃 coding CLI。Cherry 把 SQLite/Drizzle 和 pi-acp 构建进主应用，耦合最深，也最活跃（当天有 push）。AionUi 的 ACP SDK 还停在 `^0.18.2`，Goose 已是 `2.9.1`，版本差本身就是集成债。Eigent 的 Electron 33 更旧。  
做对了：一个壳收很多助手。痛：壳、运行时、ACP、SQLite 同进程，升级 CLI 协议会拖垮 UI。

**OpenClaw / Paperclip（数字员工相邻）**

- OpenClaw：Gateway 是控制平面，渠道是传输，执行默认可在 host 或 sandbox。配对审批（`openclaw pairing approve`）是人在回路。多 agent 靠配置，不靠组织图。版本号是日历 `2026.12.10`，schema 分 state/agent（42/48）。这是「员工活在 IM 里」的最强参照，不是 coding GUI。
- Paperclip：README 结构就是组织图、心跳、任务、治理/审批、预算。心跳来源是分派的工作、跟进消息、可选定时；外部 agent（含 OpenClaw）只要能收心跳就能被雇。桌面应用尚未做。这是「数字员工公司」模型，比 TaskFab 更偏组织和成本，比 TaskFab 少本地 coding worktree 细节。

**Zed / cmux**  
Zed 证明 ACP 可以让编辑器不拥有 agent。cmux 证明很多用户要的只是「多 pane + 该看的时候响」，agent 留在自己的 CLI。两者都不是 omp-bot 该复刻的 UI，但是集成边界的上限和下限。

**pi-desktop（`FaqFirebase/pi-desktop`，补核）**  
清单：`package.json` `version` `0.2.4-alpha`，锁文件是 `package-lock.json`（npm，不是 pnpm/bun）。壳 Electron `^43.7.7` + electron-builder `^26.0.12` + electron-vite `^3.1.0` / Vite `^6.3.5`。前端 React `^19.1.0` + Zustand `^5.0.5`，没有 Vue。编辑器 CodeMirror `^6.0.2`；工作区终端是 `node-pty` `^1.1.0` + `@xterm/xterm` `^5.5.0`。i18n 用 `i18next` `^26.4.2`。未看到 `better-sqlite3`：会话历史读引擎自己的目录，不自建 agent 库。

接入不是 SDK、不是 Bun sidecar、也不是把 agent 放进 PTY。`src/main/pi-rpc-manager.ts` 用 `child_process.spawn`，`stdio: ['pipe','pipe','pipe']`，参数 `--mode rpc`（常量 `RPC_MODE = 'rpc'`）。stdout 按 LF 切 JSONL，用 `id` 对请求/响应；注释写明还要处理 extension UI 的 request/response 子协议。启动探针是 RPC 命令 `get_state`，不是盲等首字节。`src/main/pi-binary-resolution.ts` 解析两套 CLI：Pi 包 `@earendil-works/pi-coding-agent`（二进制 `pi` / `pi.cmd`），OMP 包 `@oh-my-pi/pi-coding-agent`（`omp` / `omp.exe`，安装提示 `bun install -g`）。每个活会话一个子进程。README「Pi and OMP engines」：会话分别在 `~/.pi/agent/sessions` 与 `~/.omp/agent/sessions`；OMP profile 来自 `settings.json` 的 `defaultArgs --profile`，否则 `OMP_PROFILE`；模型文件 Pi 是 `~/.pi/agent/models.json`，OMP 是 `~/.omp/agent/models.yml`。`~/.pi/.env` 会注入子进程。Council（`src/main/agent-detection.ts`）另起 `claude` / `codex` 只读规划，不走这条 RPC。

覆盖到的 OMP 面：RPC 流式对话、工具折叠、diff、subagent 只读 transcript、skills、profile 下的 MCP/plugins、usage limits、extension `ctx.ui.setStatus`、worktree / linked task。权限规则文件 `resources/permission-rules.ts` 把 `lsp`、`dap`、`browser`、`computer`、`eval`、`task` 列为可 allow/deny 的工具名，所以这些调用能被闸住，但 GUI 没有对应的 LSP/DAP/computer 面板。仓内代码搜索无 `advisor`、无 `collab`。一次性查询会加 `--no-lsp`（`src/main/ipc/model-catalog-query.ts`、`src/main/commit-message-generator.ts`），说明它会关掉引擎 LSP，而不是把 omp 的 LSP/DAP、`/collab` relay、advisor、Python/Bun kernel 做进桌面。终端 PTY 是给人敲命令的，不是 agent 传输。

### B3. 2026 年桌面形态（从清单归纳，不是问卷）

1. **自研原生 UI**（OpenCode Rune、Zed、cmux）：性能和协议自由度最高，壳的工程量最大。
2. **Electron/Tauri 薄壳 + 本地协议**（Goose ACP、Codex JSON-RPC、T3/Paradev/Orca 的 server、opcode shell、pi-desktop）：GUI 与 agent 版本可以分开升。Electron 44–45 是 2026-12 活跃仓的主流，Tauri 2 有 opcode 先例但该仓已冷却。
3. **本地 Web，壳可选**（TaskFab、vibe-kanban、CloudCLI、Paperclip）：同一 UI 给浏览器和桌面。TaskFab 用 WebView2/WKWebView 避免再捆一份 Chromium；其他人直接 Electron。
4. **Gateway / 无桌面**（OpenClaw）：员工的「界面」是渠道。桌面只是 Control UI。

数字员工不该从第 1 类起盘。TaskFab、Paperclip、OpenClaw 分别给了三个可组合的核：

- TaskFab：心智与 worker 隔离、看板锚点、连接器 profile
- Paperclip：组织、心跳、审批、预算、外部 harness 适配器
- OpenClaw：渠道是传输、Gateway 是控制面、配对审批

---

## C. 对 omp-bot 桌面选型的直接含义

1. 桌面壳选 **Electron（或已有的 omp 宿主）+ 本地 HTTP/WS**，不要新写 WebView2/WKWebView 双壳，也不要上 Rune。协议对齐 2026 主流：会话流用 WS/SSE，工具审批用请求/响应 id，发现用本机端口文件或固定 loopback。
2. 数字员工运行时放在 **与 GUI 分离的本地服务**，但第一版可以同仓库。不要把员工 tick 写进渲染进程。TaskFab 的 lease 值得留：一员工一心智，多进程共享库必须有 owner。
3. 借 TaskFab 的三层工具面和看板，不借它的 `payload_json` 双写和 3000 行 runtime。员工配置用显式表或单文档，二选一。
4. 若要驱动 Codex / Claude Code / omp，走它们的协议（Codex app-server JSON-RPC、ACP、omp 自身），不要在 GUI 里再实现一套 agent loop。Cherry/AionUi 的「壳内再嵌一套 runtime」是后发成本。
5. 渠道（飞书/企微）做成 profile + sink，员工只存绑定。IM 掉线不能删员工。GitHub 不要假设 `gh` 已登录。
6. 人在回路至少三条独立流：工具审批（会话协议）、任务阻塞（看板）、渠道配对（OpenClaw 那种 approve code）。不要只用聊天里喊「停」。
7. AGPL 仓（Cherry、opcode、CloudCLI）只作行为参照，不复制源码。TaskFab 无许可证，同样只记设计、不搬文件。

---

## 来源索引

TaskFab 源码（均在本地副本内）：

- `package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`README.md`
- `apps/taskfab-web/package.json`、`vite.config.ts`、`src/App.vue`、`src/views/ConsoleView.vue`、`src/components/console/EmployeeWizard.vue`、`src/i18n/locales/zh-CN.ts`
- `apps/taskfab-server/package.json`、`src/app.ts`、`src/employee/employee-service.ts`、`employee-runtime.ts`、`employee-kernel-scheduler.ts`、`employee-routes.ts`、`kanban-service.ts`、`executive-tools.ts`、`scheduled-wake-service.ts`、`src/connector/catalog.ts`、`src/scheduler/scheduler-service.ts`、`src/websocket/message-protocol.ts`
- `packages/taskfab-core/src/domain/agent/mode-registry.ts`、`capability-pack.ts`、`capability-policy.ts`
- `packages/taskfab-core/src/infrastructure/persistence/sqlite/schema.ts`、`database.ts`、`factory.ts`
- `packages/taskfab-core/src/infrastructure/mcp/client.ts`
- `tools/desktop/VERSION`、`TaskFabDesktop.cs`、`build-launcher.ps1`、`macos/Package.swift`、`macos/README.md`

GitHub（2026-12-13，`gh api` / GraphQL）：上文每个仓库的 `package.json` 或 `Cargo.toml` / `README` / `ARCHITECTURE.md` / `LICENSE`。OpenCode 桌面架构：`packages/desktop/ARCHITECTURE.md`（ref `dev`）。Goose 桌面：`ui/desktop/README.md`。Codex app-server：`codex-rs/app-server/README.md`。Zed ACP：`docs/src/ai/external-agents.md`。cmux 许可证：仓库 `LICENSE` 开头声明 GPL-3.0-or-later。
