# omp-bot 4.0 架构设计（`dev4.0`）

> 2026-12-27 保留现有中间层。便携包改用拆包和预编译字节码，详见第 2.4 节。[Pi Roam 预研](proposals/pi-roam/README.md)归档。

> 本文档定义 `omp-bot` 4.0 的总体架构、零改上游多会话隔离、内存与存储治理、Plane A/B 双平面与 `< 16 ms` SQLite MTP 切屏、8 类 `RenderBlock` 工具投影契约、3 个零成本 Bot 接缝以及 4.0 仓库目录蓝图。

---

## 1. 总体拓扑（Single Native Process + Dual-Mode Zero-Edit Worker）

`omp-bot` 4.0 采用**单原生 Rust 桌面进程 + 双模零改上游 Bun Worker 池 + 复用上游共享后台 Daemon** 的四层拓扑：

```text
+-----------------------------------------------------------------------------------+
| crates/app (Rust + Rune 桌面壳 — 纯观察者 + 命令派发者，永不阻塞 UI 线程)          |
|  - WindowViewState (active_session_id / view_seq / drafts / approval_shown_at_ms) |
|  - OmpAppShell / El::virtual_rows / rune-kit / rune-edit / a11y-tree / opt-in qa-tooling |
|  - crates/app/src/webview.rs (M2.4/M2.5 双平台原生 WebView 抽屉边界)                 |
+----------------------+-------------------------------------+----------------------+
                       | Read Plane (非阻塞 < 1 ms)           | Command Plane (非阻塞 mpsc)
                       | RO winsqlite3 WAL + LiveStateCache  | SendPrompt / Abort / ResolveApproval
+----------------------v-------------------------------------v----------------------+
| crates/supervisor (纯 std::thread Actor 引擎 — 严禁依赖 rune* / procwatch / tokio) |
|  - ReadView: 独立只读 winsqlite3 WAL 连接 + Arc<RwLock<LiveStateCache>> + jsonl 扫尾|
|  - SessionActorMap: 每 session_id 独立状态机 (Desired + Observed + LiveTail)       |
|  - SessionOpQueue: 每会话严格串行化 hydrate -> run_turn -> evict_cold -> remove    |
|  - CurrentWorkers: (worker_id, incarnation, seq) 宿主机围栏，拒收僵尸 Worker 上报   |
|  - WorkerPoolManager + LspCapTracker (2-3 上限) + IdleReaper (双条件空闲回收)       |
|  - ApprovalStore / ApprovalArbiter (审批归属会话 + 500 ms 窗口可见守卫)            |
|  - CommittedMtpWriter: 单写者 winsqlite3，按 OMP message_end entry_id 原子落盘     |
+-------------------+---------------------------------------------+-----------------+
                    | Stdio JSON-RPC + (incarnation, seq)         | 共享复用
+-------------------v-------------------+         +---------------v-----------------+
| runtime/omp-worker + runtime/omp-compat | <-----> | vendor/oh-my-pi                 |
|  - DualModeWorkerHost:                |         |  __omp_worker_daemon (14 模块)  |
|    1) Full Mode Worker (顺序复用/并发隔离) |      |  - lsp, disasm, blob, infer,    |
|    2) Batch Worktree Mode (spawns:"") |         |    speech, predict, agents,     |
|  - AsyncLocalStorage Scope 隔离       |         |    mutex, provider-slots, mcp,  |
|  - HotColdLifecycleManager (含剥离重对象) |       |    transcripts, perf, judgment, |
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

- **上游 `__omp_worker_daemon`**：由双模 Worker 直接进入上游 `daemon/server` 的 `startDaemonFromEnvironment()`，通过 `OMP_DAEMON_DIR`（测试隔离）与 `OMP_DAEMON_TCP` 控制端点，共享全部 **14 个后台模块**：
  `lsp`、`disasm`、`blob`、`infer`、`speech`、`predict`、`agents`、`mutex`、`provider-slots`、`mcp`、`transcripts`、`perf`、`judgment`、`session-leases`。
- **Worktree 清理**：调用 `@oh-my-pi/pi-coding-agent/session/session-worktree` 的 `removeSessionWorktree(wt, moved)` 删除临时 Worktree 与非保留分支，确保 `git worktree list --porcelain` 零残留。
- **双层出站事件与幂等/日志可观测性**：`turn_stream.ts` 严格分流瞬态 `live_delta` 与 `message_end` 确定性 `entry_committed`（带 `entryId`/`parentId`）；`worker.ts` 维护每会话 64 条 `requestId` 幂等去重、`evictColdWithStatus(sessionId, force)` 忙碌守卫、显式 `modelsPath` 传参，并通过 `session_ui.ts` 在 `hasUI === true` 时为每会话隔离初始化 `extensionRunner.initialize(...)`；`worker_client.rs` 将子进程 `stderr` 与 `> 2000 ms` 慢 RPC 滚动落盘至 `$OMP_BOT_HOME/logs/worker.log`，并通过 `WorkerRuntimeConfig::extra_env`/`scrub_ambient_providers` 隔离注入子进程环境（零 `std::env::set_var`）。

### 2.4 便携包启动与只读上游 Host Contract

Windows x64 的默认构建使用 Bun `--compile --format=esm --splitting --bytecode`。Bun 将按需加载的模块和字节码嵌入 `runtime/omp-worker/omp-engine.exe`，启动时关闭 dotenv 和 bunfig 自动加载。Rust Supervisor 直接执行 `omp-engine.exe --stdio`。会话、工具、审批、MTP 与 Worker 池仍走原有代码，未增加备用进程或预建会话。编译版原生库按 `pi-natives/package.json` 的版本放在 `runtime/native/<version>/`，`PI_NATIVES_DIR` 指向 `runtime/native`。

| 场景 | Worker 启动命令 | 入口与约束 |
| --- | --- | --- |
| 默认便携包 | `omp-engine.exe --stdio` | `Catboy.cmd` 指定包内入口。直接运行 `omp-app.exe` 时优先从程序所在目录发现同一入口。 |
| 旧包或 `--worker-format js` | `bun.exe --no-env-file cli.js --stdio` | 兼容包用 Bun 按需加载 ESM 分块。原生库仍在 `runtime/native/`，私有包清单让守护进程离线核对同一文件的构建标记。 |
| 源码开发 | `bun --no-env-file src/cli.ts --stdio` | 继续使用只读子模块的原生库。显式 `OMP_WORKER_CLI` 可覆盖入口，`OMP_BUN_BIN` 只作用于脚本。 |

三者共用 `runtime/omp-worker/src/cli.ts`。便携包不携带 `./lease-worker.ts` 等源码，必须保持以下四项契约。

1. 在主路径（`--stdio` / `--smoke`）及全部子 Worker 入口分支同步调用 `declareWorkerHostEntry()`，由上游 `worker-host` 记录 `Bun.main`，子线程可以重新进入当前分发入口。
2. **同步 Worker 邮箱挂载**：对 `__omp_worker_session_lease` 与 `__omp_worker_transcript_index` 等通过 `worker_threads` 启动的 ESM 子模块，必须先同步挂载 `installWorkerInbox(parentPort)` 缓存首批 `postMessage`，再以动态 `import(...)` 进入上游模块，防止异步加载窗口丢失首条握手消息；
3. 单词预测使用上游守护进程。`__omp_worker_daemon` 只加载 `daemon/server`。其余 `isWorkerHostSelector(arg) || arg === SHELL_PROCESS_SELECTOR` 分支统一委派给 `@oh-my-pi/pi-coding-agent/cli`。桌面 Worker 仅向自己的 PID 目录发出关闭请求。退出前等候反馈应答，在同一连接上确认租约释放请求已送达。
4. `runtime/omp-worker/src/worker.test.ts` 保留旧 JS 包选择器测试。`scripts/pack/loopback_verify.py` 对实际成品执行跨 `STALL_MIN_MS`（间隔 1.1 秒）的两轮问答、历史、中止、驱逐和关闭，检查零租约超时。空缓存下显示单词预测后立即退出，检查持久化和清理日志。用 `OMP_TEST_PORTABLE_ROOT` 运行 `l25_m1_fullstack_journey` 与 `l25_m2_conversation` 检查真实审批、重启历史、离线预测和本地控制类慢 RPC。

---

## 3. 内存、生命周期与存储治理

### 3.1 `Hot` / `Warm` / `Cold-MTP` 三态与 `EditStore::close()` 不可逆约束

上游 `EditStore::close()`（`crates/edit/src/store.rs:636`）将原生状态设为不可逆 `closed: true` 并丢弃后续写入，且 `sdk.ts:6503` 在 `session.dispose()` 时自动关闭 `EditStore`。因此 `HotColdLifecycleManager`（`runtime/omp-compat/src/lifecycle.ts`）与 `DualModeWorkerHost`（`runtime/omp-worker/src/worker.ts`）严格遵循以下状态机：

1. **Hot -> Warm（轻量收缩）**：
   - `shrinkToWarm()` 仅标记温度为 `warm` 并清理 Worker 侧瞬态缓存，**严禁**调用 `session.dispose()` 或 `EditStore.close()`。
2. **Hot / Warm -> Cold-MTP（完整淘汰与真实内存释放）**：
   - `evictToColdMtp()` 先校验会话忙碌态（流式运行中或存在待决审批时拒绝常规冷淘汰，强关路径须先 `abort` 并等待 `finalizeTurn`），再在会话自身 `CompatSessionScope` 内执行 `await liveResult.session.dispose()`，将 `handle.result` 置 `null`；
   - 通过 `stripHeavySessionOptions()` 剥离 `sessionManager`（含全部已解析消息历史）、`settings`、`authStorage`、`modelRegistry`、`mcpManager`、`agentRegistry`、`asyncJobManager`、`localProtocolOptions` 等重对象引用，仅保留轻量标量重启配置与 `sessionDir` / `sessionFile` 路径；
   - 销毁该会话的 `CompatSessionScope` 并调度防抖 `Bun.gc(true)`（默认 `150 ms` 防抖，禁止以 GC 瞬时波谷作为稳态基准）。
3. **Cold-MTP -> Hot（全量重建，绝不复用已关闭 `EditStore`）**：
   - `rehydrateHot()` 始终重新构建 `SessionManager.open(...)`（或 `create(...)`）、`Settings`、`AuthStorage`、`ModelRegistry`，并调用 `createAgentSession(...)` 生成全新 `AgentSession` 与全新可用的 `EditStore`。
4. **三档自适应调度与双条件空闲回收（`IdleReaper`）**：
   - 严禁将两个同时活跃执行的 `FullRepo`（`bindProcessState: true` 或 `spawns: "*"`）热会话放入同一 Bun 进程并发运行；
   - **同仓顺序使用**：切会话不启 Worker；在新会话发消息前，对同仓空闲旧会话执行 `evict_cold` + `pool.release_session`，将同一热 `FullRepo` Bun 进程无泄漏复用于新会话；
   - **并行 Worktree**：走 `BatchWorktree`（`spawns: ""`, `bindProcessState: false`，单进程托管 10+ 会话）；
   - **真并发多 `FullRepo`**：弹性启动独立 Worker，空闲满 TTL 后自动 `evict_cold`；当 Worker 内活跃会话归零且满空载 TTL（含空启鉴权探针 Worker 空闲 15–30 s）后优雅 `shutdown` 回到 `宿主 待机`；退出必须等待 stdout 读线程排空、JobObject 进程组终止与 `CurrentWorkers` 注销，60 s 内二次异常断连触发熔断。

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

### 4.2 `winsqlite3.dll` 读写双连接、Committed Entry 与 Live Tail 分治

`crates/supervisor/src/winsqlite.rs` 通过 `libloading 0.9` 动态加载 Windows 系统自带 `C:\Windows\System32\winsqlite3.dll`（实测版本 `3.34.1`），实现零 C 工具链、100% `--locked --offline` 构建：

- **读写双连接 WAL 隔离**：
  - **Read Plane（`ReadView`）**：持有独立 `SQLITE_OPEN_READONLY` 连接 + `Arc<RwLock<LiveStateCache>>`。切会话仅调用 `get_session_view(session_id, tail_entries)`，**零 SQLite 写入、零锁变动、零 Bun Worker 唤醒**，永不被子进程拉起或写事务阻塞（2,400 Turns / 12,000 Blocks 实测 `p50 = 0.286 ms`、`p95 = 0.298 ms`）。
  - **Command Plane（`SupervisorActor`）**：运行在独立纯 `std::thread` 上，独占 `SQLITE_OPEN_READWRITE` 写连接、每会话串行 `SessionOpQueue`、`WorkerPoolManager`、`CurrentWorkers` 与 `IdleReaper`。
- **Committed Layer vs Ephemeral Live Tail**：
  - **Committed Layer（SQLite `sessions` / `session_entries` / `render_blocks` / `block_bodies`）**：严格按 OMP `AgentSession` 的每条 `SessionEntry`（`user` / `assistant` / `toolResult`）在 `message_end` 拿到确定 `(entry_id, parent_id)` 时幂等原子落盘；记录 `.jsonl` 的 `(session_file, synced_bytes, synced_mtime_ms)`，支持纯 Rust 只读增量扫尾同步外部 CLI 写入而无需唤醒 Worker。
  - **Ephemeral Live Tail（纯内存）**：未落盘的流式文本/思考增量与运行中工具输出仅存于 `SessionActor.live_tail`（映射到 `LiveStateCache`），**绝不将临时占位 ID（如 `asst-N`）写入 SQLite**；该条消息触发 `entry_committed` 落盘后原子摘除对应在途态，彻底消除多步工具调用的 `entry_id` 碰撞与切回重复块。

### 4.3 `(worker_id, incarnation, seq)` 围栏、会话审批与 `SwitchGate` 守卫

- **废除 `writable_by_root` 与后端 `st.gate` 丢事件**：
  - 同仓库多会话互不抢写权；单进程多窗平等观测同一 `SessionActor` 并串行幂等提交（`request_id` 去重），仅跨独立 OS 进程写同一 `.jsonl` 冲突时进入硬只读。
  - 每次 `WorkerClient::spawn` 由 Supervisor 宿主机分配单调递增的 `worker_incarnation: u64`（登记于 `CurrentWorkers`）并在 stdout 读线程绑定；任何旧/僵尸 Worker 的迟到事件或回调一律按 `incarnation != current` 丢弃。
  - 后台运行中会话的事件完整更新 `LiveStateCache` 与侧栏徽标；前端窗口仅按 `active_session_id` 渲染当前视图，绝不丢弃后台会话状态。
- **审批归属 `SessionActor` 与 `500 ms` 窗口防误触**：
  - 待决审批存放在 `SessionActor.pending_approvals`，**切会话或切窗保持挂起、不向 Worker 发 `deny`、不破坏前会话状态**（与 `F09` 一致），侧栏显示待确认徽标。
  - `SwitchGate`（`crates/protocol/src/gate.rs`）收敛为前端窗口上下文与审批防误触令牌 `(window_id, root_id, switch_seq, epoch)`：切回存在挂起审批的会话时重计本窗口 `shown_at_ms`；`ApprovalArbiter` 对批准操作（`approved: true`）强制校验 `(session_id, worker_incarnation, request_id, tool_call_id)`、当前窗口焦点一致及 **`500 ms` 可见防误触（`APPROVAL_VISIBLE_GUARD_MS = 500`）**，拒绝（`Deny`）立即可点；仅在 Worker 崩溃/断开、会话关闭或显式超时时自动 fail-closed。
  - 切窗/切会话仍立即关闭旧窗口隔离 WebView 抽屉（`webview.close_for_window(window_id)`）。

---

### 4.4 对话输入、历史与预览

- **输入与请求**。草稿、选区、候选、阅读锚点分别属于窗口和对应会话。补全对照会话、请求、文本修订号和选区，避免过期结果覆盖新输入。冷会话的显式查询可走轻量探针。切换会话只读快照，完整历史按需在后台读，搜索以最新查询为准。正文和大批量命中用虚拟行。少量命中用滚动列。只有绘制输入预测时才读取主框光标，避免其他弹窗的焦点变化触发额外的布局回滚。原样粘贴回调核对发起时的编辑框、草稿归属、修订号与选区，切会话或借用队列编辑框时丢弃过期请求。底栏在已有轮询中每秒最多采样一次客户端内存，不为采样单独唤醒。
- **队列与附件**。Supervisor 保管待发项和实际图片字节，窗口按稳定 ID 获取正文、文件名和投递状态，通过进程内共享引用在后台解码小图，引用不序列化。重建同一进程中的窗口保留队列。编辑时单独保留原草稿及其在途附件，保存时只向该队列项追加新图片。按请求和序号发送分片，单片编码后预留 RPC 元数据空间。Worker 在目标会话内按序组装，只消费一次，拒收或释放会话时丢弃相应缓存。重试使用新的请求 ID，结果未知时先核对。
- **消息与旁注**。实时块的正文引用按会话和当前尾部保留。提交后的正文随 MTP 事务落盘。对上游外置图片保留现成的 MTP 数据，缺失时由 Supervisor 只读解析 `blob:sha256:` 标识，仅允许隔离环境 `blobs` 目录下的规范文件名和最多 20 MiB 内容。侧问历史与主线分开，私有便笺留在会话资源目录。确认注入只追加一条有来源的自定义消息，主线流式时等该轮结束后再写入。分支检查已继承的注入记录。
- **渲染与系统预览**。正文交给 Rune Markdown、图片解码器和公式客户端。用户点击网页链接后才为当前标签创建 `NativeView`。Windows 系统组件仅从 `crates/app/src/webview.rs` 加载，私有子模块 `webview/platform/abi.rs` 管理 COM 引用和回调。对照 SDK `1.0.2849.39` 的 `WebView2.h`，从 `IUnknown` 起计，请求事件和过滤器为 55、57。使用 [ICoreWebView2_11](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_11) 的会话方法 99 配置当前页。按 [WebView2 安全建议](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security) 禁用宿主对象和消息，禁止弹窗、授权和下载。每次创建独立临时用户目录，关闭后回收。本地 HTML 仅提供经过路径校验的只读资源。平台限制见[用户决策](decisions.md)。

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

1. **`crates/supervisor` 无 Rune 边界**：`ReadView` + `SupervisorFrontendBoundary`（Read/Command 双平面 trait）使 `crates/supervisor` 可被桌面 Rune 壳或未来的无头 Bot 适配器共同驱动，编译期零 UI 依赖。
2. **`ApprovalArbiter` 审批仲裁接缝**：`crates/supervisor/src/approval.rs` 抽象 `ApprovalArbiter` trait，待决审批归属 `SessionActor` 并绑定 `(session_id, worker_incarnation, request_id, tool_call_id)` 与窗口 `SwitchGate` + `500 ms` 可见防误触守卫，可由本地 UI 卡片或未来远程策略器实现并默认断连/超时 fail-closed。
3. **`SessionStartMeta` 会话来源元数据**：`crates/protocol/src/wire.rs` 与 `runtime/omp-worker/src/worker.ts` 均支持可选字段 `SessionStartMeta { source, channel_id, thread_id, requester, policy_profile }`；本地桌面启动时该字段为 `None`（`skip_serializing_if = "Option::is_none"`），零序列化与内存开销。

---

## 7. 4.0 仓库目录蓝图

```text
omp-bot/
├─ Cargo.toml                      # Rust workspace: crates/protocol, crates/supervisor, crates/app (锁定 anomalyco/rune rev)
├─ package.json                    # Bun workspace/scripts: runtime/* -> vendor/oh-my-pi
├─ crates/
│  ├─ protocol/                    # Plane A/B 与 Read/Command/Notification DTO、8 类 RenderBlock、SwitchGate、<=512 KiB Blob 分块
│  ├─ supervisor/                  # 纯 std::thread Dual-Plane Actor、ReadView/CommandSink、winsqlite3 RO/RW MTP、jsonl_sync、ApprovalArbiter、LSP 上限（严禁 rune* / procwatch / tokio）
│  └─ app/                         # Rust + Rune UI 壳、shell/*（含 ui_state/notifications）、El::virtual_rows、rune-kit、a11y-tree、opt-in qa-tooling、双平台原生 WebView 抽屉
├─ runtime/
│  ├─ omp-compat/                  # 零改上游 OMP 兼容层（installGlobal 隔离、stripHeavySessionOptions、LSP 并发上限 2-3、异步 Lease）
│  └─ omp-worker/                  # 双模 Bun Worker（Full Mode + spawns:"" Batch Worktree；session_ui.ts hasUI、turn_stream.ts 双层事件）
├─ scripts/
│  ├─ setup.py                     # 跨机器一键拉取子模块、Bun/Cargo/Rune 依赖并编译原生 addon
│  ├─ gate.py                      # 全仓唯一门禁入口 (--fast / --pr / --milestone [--skip-bench])
│  ├─ test_gate.py                 # 门禁脚本单测
│  ├─ bench_4_0.py                 # 隔离 4.0 基准测试套件入口（多仓/Worktree/Hot-Cold/LSP/SQLite-MTP）
│  ├─ bench/                       # 基准子模块（win32_env / fixtures / workloads_ab / workloads_cd）
│  └─ pack/                        # 便携打包与 Loopback SSE 自检（package_portable.py / loopback_verify.py / auth_inject.py）
├─ docs/                           # 8 份扁平活文档
├─ ui-reference/                   # Gitignored 本地视觉与交互原型参考资产（保持完整，禁止代码直接引用）
├─ vendor/oh-my-pi/                # 纯只读上游子模块（upstream/main 3766207235cff9469925705895436938820722e6, 19.8.14）
├─ .agents/skills/omp-bot-cr/SKILL.md
├─ AGENTS.md
└─ README.md
```
