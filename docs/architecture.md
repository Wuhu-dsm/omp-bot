# omp-bot 4.0 架构设计（`dev4.0`）

> 本文档定义 `omp-bot` 4.0 的总体架构、零改上游多会话隔离、内存与存储治理、Plane A/B 双平面与 `< 16 ms` SQLite MTP 切屏、8 类 `RenderBlock` 工具投影契约、3 个零成本 Bot 接缝以及 4.0 仓库目录蓝图。

---

## 1. 总体拓扑（Single Native Process + Dual-Mode Zero-Edit Worker）

`omp-bot` 4.0 采用**单原生 Rust 桌面进程 + 双模零改上游 Bun Worker 池 + 复用上游共享后台 Daemon** 的四层拓扑：

```text
+-----------------------------------------------------------------------------------+
| crates/app (Rust + Rune 桌面壳)                                                    |
|  - WindowMap (每窗口单调 SwitchGate)                                               |
|  - OmpAppShell / El::virtual_rows / rune-kit / rune-edit / rune-headless / procwatch |
|  - crates/app/src/webview.rs (M2.4/M2.5 双平台原生 WebView 抽屉边界)                 |
+-----------------------------------------+-----------------------------------------+
                                          | SupervisorFrontendBoundary (Trait / Local IPC)
                                          | (crates/protocol: Plane A/B, RenderBlock, SwitchGate)
+-----------------------------------------v-----------------------------------------+
| crates/supervisor (纯 Rust 进程与投影引擎 — 严禁依赖 rune* / procwatch)           |
|  - WorkerPoolManager (FullRepo vs BatchWorktree 调度与热复用)                      |
|  - LspCapTracker (全局 2-3 个并发 LSP 上限与 LRU 租约驱逐)                         |
|  - ArbiterRouter / ApprovalArbiter (500 ms 可见防误触 + SwitchGate fail-closed)   |
|  - MtpStore (libloading 动态加载系统 winsqlite3.dll WAL 投影与 < 16 ms 读平面)     |
+-------------------+---------------------------------------------+-----------------+
                    | Stdio JSON-RPC / Local IPC                  | 共享复用
+-------------------v-------------------+         +---------------v-----------------+
| runtime/omp-worker + runtime/omp-compat | <-----> | vendor/oh-my-pi                 |
|  - DualModeWorkerHost:                |         |  __omp_worker_daemon (14 模块)  |
|    1) Full Mode Worker (单仓/独占)     |         |  - lsp, disasm, blob, infer,    |
|    2) Batch Worktree Mode (spawns:"") |         |    speech, predict, agents,     |
|  - AsyncLocalStorage Scope 隔离       |         |    mutex, provider-slots, mcp,  |
|  - HotColdLifecycleManager / LspCap   |         |    transcripts, perf, judgment, |
+-------------------+-------------------+         |    session-leases               |
                    |                             +---------------------------------+
                    v
      vendor/oh-my-pi (纯只读子模块 @ upstream/main 3766207235cff9469925705895436938820722e6)
```

### 1.1 硬性边界约束

1. **`crates/supervisor` 严禁依赖 Rune**：`crates/supervisor/Cargo.toml` 禁止引入 `rune`、`rune-*` 或 `procwatch`；`crates/app` 仅通过 `SupervisorFrontendBoundary` trait（或 Local IPC 帧）与之交互。
2. **SQLite 严格收敛于 `crates/supervisor`**：`crates/app` 与 `crates/protocol` 严禁依赖或加载 `rusqlite`、`sqlx`、`libsqlite3*` 或 `winsqlite3`；全仓唯一的 SQLite MTP 状态与读平面位于 `crates/supervisor/src/winsqlite.rs` 与 `crates/supervisor/src/mtp.rs`。
3. **`vendor/oh-my-pi/` 严格只读**：锁定 `upstream/main` `3766207235cff9469925705895436938820722e6`（`19.8.14`），零上游源码修改、零本地超前提交、零 `.patch` 文件、严禁调用 `runRpcMode` 或修改 `gen:rpc`。
4. **Native Addon 原生同源构建**：`pi_natives.win32-x64.node` 直接由 `bun --cwd=vendor/oh-my-pi run build:native` 构建并经 `PI_NATIVES_DIR` 加载（位于子模块 `.gitignore` 内，保持 `git -C vendor/oh-my-pi status --short` 为空）。

---

## 2. 双模零改 OMP 兼容层（`runtime/omp-compat/` + `runtime/omp-worker/`）

### 2.1 两种 Worker 托管模式

| 模式 | `WorkerMode` | `spawns` | `bindProcessState` | 适用场景 |
| --- | --- | --- | --- | --- |
| **Full Mode Worker** | `full_repo` | `"*"`（允许子代理/完整扩展） | `true` | 单仓库独占会话、需要子代理调度（`SUBAGENT_WORKER_THRESHOLD = 9`）或进程级扩展全局状态的会话 |
| **Batch Worktree Mode** | `batch_worktree` | `""`（`resolveSpawnPolicy("")` 禁用子代理） | `false` | 同一仓库下并行打开 10+ Git Worktree 会话，共享单个 Bun Worker 进程以压低内存开销 |

### 2.2 针对 `sdk.ts` 的 5 项全局状态碰撞治理

在不修改 `vendor/oh-my-pi/packages/coding-agent/src/sdk.ts` 一行代码的前提下，`runtime/omp-compat/src/scope.ts` 与 `runtime/omp-worker/src/worker.ts` 联合消除已验证的 5 处进程全局碰撞：

1. **`sdk.ts:7014`（顶层 `session.dispose()` 调用 `AgentLifecycleManager.global().dispose()`）**：
   - 在任何 `createAgentSession(...)` 调用前，`installGlobalCompatFacades()` 通过 `@oh-my-pi/pi-coding-agent/registry/*` 与 `./irc/bus` 导出调用 `AgentLifecycleManager.installGlobal(...)`、`AgentRegistry.installGlobal(...)` 与 `IrcBus.installGlobal(...)`，底层由 Node/Bun `AsyncLocalStorage<CompatSessionScope>` 路由。
   - 多会话 Batch Worker 中调用 `session.dispose()` 时，生命周期代理仅释放**当前调用会话所属作用域**（`current.lifecycle.dispose(deadlineAt)`），绝不波及同进程兄弟会话。
2. **`sdk.ts:2995+`（默认 `agentId = "Main"` 引发 `AgentIdOwnedError`）**：
   - `DualModeWorkerHost.openSession()` 为每个会话强制生成唯一 `agentId = "root:<sessionId>"`，并在 `HotColdLifecycleManager.openHot()` 中传入独立的 `scope.registry`（`AgentRegistry` 实例），使 10+ 并行 Worktree 会话互不抢占 `"Main"`。
3. **`sdk.ts:2211-2216, 3339-3346, 7025`（`bindProcessState` 与 `shutdownTinyTitleClient()`）**：
   - `BatchWorktree` 模式强制设置 `bindProcessState: false`，跳过全局 `initializeWithSettings`、`bindEffects`、全局 `setActiveSkills`/`setActiveRules`，并阻止 `session.dispose()` 关闭共享 `tinyTitleClient`。
   - 每个会话单独构建 `Settings.loadIsolated({ cwd, agentDir }).cloneForCwd(cwd)`，确保各 Worktree 的规则、设置与扩展配置独立生效。
4. **`sdk.ts:3350, 3355-3357, 3541`（`MCPManager`、`LocalProtocolHandler.setOverride`、`AsyncJobManager`）**：
   - `installGlobalCompatFacades()` 在首次 `createAgentSession()` 前安装 `MCPManager.installGlobal(...)` 代理，使 `instance()` / `load()` / `available()` 按当前 `CompatSessionScope` 隔离分发。
   - `BatchWorktree` 模式**不传** `options.localProtocolOptions`，避免 `sdk.ts:3355` 覆写进程全局 `LocalProtocolHandler.setOverride(...)`，让 `sdk.ts` 为每个会话自动绑定各自的 `artifactsDir` 与 `sessionId`。
5. **`packages/agent/src/pause.ts:138`、`cfg-protocol.ts:125`、`report-tool-issue.ts:298`**：
   - 会话级暂停通过 `DualModeWorkerHost` 的 `pauseSession()` / `resumeSession()` / `enqueueTurn()` 在会话队列层拦截新 Turn/Steer/Follow-up，不触碰全局 `agentPauseGate`。
   - `setCfgApprovalHost(...)` 与 `setAutoQaConsentHandler(...)` 在 Worker 启动时注册一次，内部读取 `AsyncLocalStorage` 当前 `sessionId` 并经 `ApprovalRouterHooks` 路由至 `crates/supervisor` 的 `ApprovalArbiter`。需要过程级全局扩展或 `spawns !== ""` 的会话自动调度至独立 `FullRepo` Worker。

### 2.3 共享 Daemon 与 Worktree 清理

- **上游 `__omp_worker_daemon`**：直接复用 `vendor/oh-my-pi/packages/coding-agent/src/cli.ts __omp_worker_daemon`，通过 `OMP_DAEMON_DIR`（测试隔离）与 `OMP_DAEMON_TCP` 控制端点，共享全部 **14 个后台模块**：
  `lsp`、`disasm`、`blob`、`infer`、`speech`、`predict`、`agents`、`mutex`、`provider-slots`、`mcp`、`transcripts`、`perf`、`judgment`、`session-leases`。
- **Worktree 清理**：调用 `@oh-my-pi/pi-coding-agent/session/session-worktree` 的 `removeSessionWorktree(wt, moved)` 删除临时 Worktree 与非保留分支，确保 `git worktree list --porcelain` 零残留。

---

## 3. 内存、生命周期与存储治理

### 3.1 `Hot` / `Warm` / `Cold-MTP` 三态与 `EditStore::close()` 不可逆约束

上游 `EditStore::close()`（`crates/edit/src/store.rs:636`）将原生状态设为不可逆 `closed: true` 并丢弃后续写入，且 `sdk.ts:6503` 在 `session.dispose()` 时自动关闭 `EditStore`。因此 `HotColdLifecycleManager`（`runtime/omp-compat/src/lifecycle.ts`）与 `DualModeWorkerHost`（`runtime/omp-worker/src/worker.ts`）严格遵循以下状态机：

1. **Hot -> Warm（轻量收缩）**：
   - `shrinkToWarm()` 仅标记温度为 `warm` 并清理 Worker 侧瞬态缓存，**严禁**调用 `session.dispose()` 或 `EditStore.close()`。
2. **Hot / Warm -> Cold-MTP（完整淘汰与真实内存释放）**：
   - `evictToColdMtp()` 在会话自身 `CompatSessionScope` 内执行 `await liveResult.session.dispose()`，将 `handle.result` 置 `null`；
   - 通过 `stripHeavySessionOptions()` 剥离 `sessionManager`（含全部已解析消息历史）、`settings`、`authStorage`、`modelRegistry`、`mcpManager`、`agentRegistry`、`asyncJobManager`、`localProtocolOptions` 等重对象引用，仅保留轻量标量重启配置与 `sessionDir` / `sessionFile` 路径；
   - 销毁该会话的 `CompatSessionScope` 并调度防抖 `Bun.gc(true)`（默认 `150 ms` 防抖，禁止以 GC 瞬时波谷作为稳态基准）。
3. **Cold-MTP -> Hot（全量重建，绝不复用已关闭 `EditStore`）**：
   - `rehydrateHot()` 始终重新构建 `SessionManager.open(...)`（或 `create(...)`）、`Settings`、`AuthStorage`、`ModelRegistry`，并调用 `createAgentSession(...)` 生成全新 `AgentSession` 与全新可用的 `EditStore`。

### 3.2 全局 LSP 并发上限（2–3）与孤儿清理

- 上游 daemon `lsp` 模块默认保持 `SERVER_LINGER_MS = 5 * 60 * 1_000`（5 分钟）且无全局并发总数上限。
- `crates/supervisor/src/pool.rs` 的 `LspCapTracker` 与 `runtime/omp-compat/src/lsp-cap.ts` 的 `LspConcurrencyManager` 共同实施机器级上限 `maxConcurrent ∈ [1, 3]`（默认 `3`）：
  - 新建请求达到上限时，按 **LRU 租约优先（先驱逐 `activeLeases == 0` 且 `lastUsedMs` 最小者，必要时回退到最少租约且最旧者）** 驱逐并向子进程发送 `SIGTERM`（超时 `800 ms` 升级 `SIGKILL`）；
  - Worker 退出或 `shutdownAll()` 时同步清零全部受管 LSP 子进程，在 Windows 上配合 JobObject / 显式进程树收割防止孤儿残留。

### 3.3 存储单写者锁与非阻塞 Lease 预探针

- 复用上游 `FileSessionStorage`（`src/session/session-storage.ts:706`）单写者描述符与原子 staging rename（`withPublishLease`）。
- `runtime/omp-compat/src/storage-leases.ts` 的 `probeSessionLeasesAsync()` 通过微任务 + `setTimeout(..., 0)` 异步脱离 UI 关键帧路径执行 `probeSessionLeases(...)`（`SharedArrayBuffer` + `MessagePort`），避免阻塞桌面首帧与切屏。

---

## 4. Plane A/B 双平面与 `< 16 ms` SQLite MTP 切屏

### 4.1 协议双平面与 512 KiB Blob 分块

`crates/protocol/` 定义前后端通信双平面：

- **Plane A（低延迟控制与 UI 投影快路径，`PlaneAMessage`）**：
  - 消息：`SwitchWindow`、`SessionList`、`SessionTail`、`BlockDelta`、`ApprovalPrompt`、`ApprovalResolve`。
  - **禁止**在 Plane A 携带数 MB 级原始工具输出或二进制载荷；超大正文通过 `body_blob_id` 异步引用。
- **Plane B（异步大块与生命周期重载平面，`PlaneBMessage`）**：
  - `BlobChunk` 强制执行 `MAX_BLOB_CHUNK_BYTES = 512 * 1024`（`<= 512 KiB`）分块校验与重组（`chunk_blob` / `reassemble_blob`）；
  - 承担 `RehydrateRequest` 与 `TranscriptSyncComplete`。

### 4.2 `winsqlite3.dll` SQLite MTP 读平面

`crates/supervisor/src/winsqlite.rs` 通过 `libloading 0.9` 动态加载 Windows 系统自带 `C:\Windows\System32\winsqlite3.dll`（实测版本 `3.34.1`），实现零 C 工具链、100% `--locked --offline` 构建：

- 连接级配置：`PRAGMA journal_mode = WAL`、`PRAGMA synchronous = NORMAL`、`PRAGMA temp_store = MEMORY`、`PRAGMA cache_size = -16384`。
- `MtpStore`（`crates/supervisor/src/mtp.rs`）维护 3 张投影表（`sessions`、`turns`、`render_blocks`）与降序覆盖索引，预编译 8 条 `sqlite3_stmt` 复用句柄。
- 即使会话处于 `Cold-MTP`（Bun Worker 中无内存 `AgentSession`），UI 切屏仍直接从 `MtpStore::query_session_switch()` 读取 `SessionSummary` + 尾部窗口 `TurnProjection` + `RenderBlock`，在 12 Worktree × 200 Turn（2,400 Turns / 12,000 Blocks）规模下实测 **`p50 = 0.286 ms`、`p95 = 0.298 ms`**，远低于 `< 16 ms` 预算。

### 4.3 `SwitchGate` 与审批 Fail-Closed 策略

- `SwitchGate`（`crates/protocol/src/gate.rs`）携带四元组 `(window_id, root_id, switch_seq, epoch)`，每次切会话递增 `switch_seq`，Worker 重启或冷重水合递增 `epoch`。
- `WindowMap`（`crates/app/src/lib.rs`）与 `SupervisorEngine::switch_session()`（`crates/supervisor/src/lib.rs`）在切窗/切根时：
  1. 立即关闭旧窗口隔离预览（`webview.close_for_window(window_id)`）；
  2. 对所有绑定旧 `SwitchGate` 的待决审批执行 `fail_close_for_gate()`（强制返回 `approved: false, scope: ApprovalScope::Deny`）；
  3. 仅放行完全匹配当前活动 `SwitchGate::accepts()` 的渲染增量与审批决议。
- `ApprovalArbiter`（`crates/supervisor/src/approval.rs`）对所有批准操作（`approved: true`）强制执行 **`500 ms` 可见防误触保护（`APPROVAL_VISIBLE_GUARD_MS = 500`）**，拒绝（`Deny`）立即放行；Worker 崩溃、断开或超时一律 fail-closed。

---

## 5. 上游全量工具面 -> 8 类稳定 `RenderBlock` 映射契约

`crates/protocol/src/render_block.rs`（`classify_tool_category`）与 `runtime/omp-compat/src/render-projector.ts`（`classifyToolCategory` / `projectToolToRenderBlock`）保持严格对称映射，将 `vendor/oh-my-pi` `19.8.14` 全部内置/隐藏/特殊/Vibe/Eval Prelude/运行时及动态 MCP 工具确定性归入 **8 类稳定 `RenderBlockCategory`**：

| # | `RenderBlockCategory` | 映射的上游工具 / 内容源 |
| --- | --- | --- |
| 1 | `MarkdownText` | `assistant`、`user`、`markdown` 正文段落 |
| 2 | `Thinking` | `thinking` 内容块、隐藏工具 `think`（携带稳定 `(entry_id, segment_id)` 与 `content_epoch`） |
| 3 | `FileRead` | `read`、`glob`、`grep`（含 `search` 别名）、`find`、`ast_grep`、`context_notes`、`lsp` 只读动作（如 `definition`/`hover`/`references`） |
| 4 | `FileEdit` | `edit`、`write`、`ast_edit`、`checkpoint`、`rewind`、`lsp` 写入/重构动作（`rename`、`code_action`、`apply_edit`、`format`、`formatting`、`refactor`） |
| 5 | `ShellExec` | `bash`、`eval`、`debug`、`security_scan`，以及 `eval` preludes（`browser`、`computer`、`ratchet`、`archive`、`commit`、`dsm`） |
| 6 | `WebAndSearch` | `web_search`、`github`、`gitlab`、`video_read` |
| 7 | `AgentAndPlan` | `task`、`wait`、`todo`、`ask`、`goal`、`yield`、`resolve`、`reject`、`propose`、`new_context`、`vibe_spawn`、`vibe_send`、`vibe_wait`、`vibe_kill`、`vibe_list` |
| 8 | `MemoryAndMeta` | `retain`、`recall`、`reflect`、`memory_edit`、`learn`、`manage_skill`、`report_tool_issue`、`image_gen`、`tts`、全部 `mcp__*` 动态工具及未知扩展兜底 |

说明：上述完整工具表覆盖上游 `30` 个 `BUILTIN_TOOL_NAMES`、`4` 个 `HIDDEN_TOOL_NAMES`、`4` 个 `SPECIAL_TOOL_NAMES`、`5` 个 `VIBE_TOOL_NAMES`、`6` 个 `eval` preludes、`2` 个运行时工具及动态 `mcp__*` / 扩展工具。

---

## 6. 3 个零成本 Bot 接缝

本阶段不实现 Bot 运行时，但在架构契约中保留以下 3 个零运行时开销接缝：

1. **`crates/supervisor` 无 Rune 边界**：`SupervisorFrontendBoundary` trait 使 `crates/supervisor` 可被桌面 Rune 壳或未来的无头 Bot 适配器共同驱动，编译期零 UI 依赖。
2. **`ApprovalArbiter` 审批仲裁接缝**：`crates/supervisor/src/approval.rs` 抽象 `ApprovalArbiter` trait，携带 `(window_id, root_id, switch_seq, epoch)`、`request_id`、`tool_call_id` 与 `500 ms` 可见防误触守卫，可由本地 UI 卡片或未来远程策略器实现并默认 fail-closed。
3. **`SessionStartMeta` 会话来源元数据**：`crates/protocol/src/wire.rs` 与 `runtime/omp-worker/src/worker.ts` 均支持可选字段 `SessionStartMeta { source, channel_id, thread_id, requester, policy_profile }`；本地桌面启动时该字段为 `None`（`skip_serializing_if = "Option::is_none"`），零序列化与内存开销。

---

## 7. 4.0 仓库目录蓝图

```text
omp-bot/
├─ Cargo.toml                      # Rust workspace: crates/protocol, crates/supervisor, crates/app (锁定 anomalyco/rune rev)
├─ package.json                    # Bun workspace/scripts: runtime/* -> vendor/oh-my-pi
├─ crates/
│  ├─ protocol/                    # Plane A/B 线协议、8 类 RenderBlock、SwitchGate、<=512 KiB Blob 分块
│  ├─ supervisor/                  # 进程生命周期、Worker 池、winsqlite3 MTP、ApprovalArbiter、LSP 上限（严禁 rune* / procwatch）
│  └─ app/                         # Rust + Rune UI 壳、WindowMap、El::virtual_rows、rune-kit、双平台原生 WebView 抽屉
├─ runtime/
│  ├─ omp-compat/                  # 零改上游 OMP 兼容层（installGlobal 隔离、Hot/Cold、LSP 并发上限 2-3、异步 Lease）
│  └─ omp-worker/                  # 双模 Bun Worker（Full Mode Worker + spawns:"" Batch Worktree Repo Worker）
├─ scripts/
│  ├─ setup.py                     # 跨机器一键拉取子模块、Bun/Cargo/Rune 依赖并编译原生 addon
│  ├─ gate.py                      # 全仓唯一门禁入口 (--fast / --pr / --milestone)
│  ├─ test_gate.py                 # 门禁脚本单测
│  ├─ bench_4_0.py                 # 隔离 4.0 基准测试套件入口（多仓/Worktree/Hot-Cold/LSP/SQLite-MTP）
│  └─ bench/                       # 基准子模块（win32_env / fixtures / workloads_ab / workloads_cd）
├─ docs/                           # 8 份扁平活文档
├─ ui-reference/                   # Gitignored 本地视觉与交互原型参考资产（保持完整，禁止代码直接引用）
├─ vendor/oh-my-pi/                # 纯只读上游子模块（upstream/main 3766207235cff9469925705895436938820722e6, 19.8.14）
├─ .agents/skills/omp-bot-cr/SKILL.md
├─ AGENTS.md
└─ README.md
```
