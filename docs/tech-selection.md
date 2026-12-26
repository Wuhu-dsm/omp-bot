# omp-bot 4.0 技术选型与实测基准报告（`dev4.0`）

> 本文档记录 `omp-bot` 4.0 的已验证框架/依赖基线、技术选型论证与被否决方案，以及在严格隔离目录下通过 `py -3 -X utf8 scripts/bench_4_0.py` 跑出的真实基准测试结果。所有数值均来自真实命令执行输出，零估算、零插值。

---

## 1. 已验证框架与依赖基线

### 1.1 工具链与运行时环境（实测）

| 组件 | 已验证版本 / 提交 | 备注 |
| --- | --- | --- |
| 操作系统 | `Microsoft Windows 11 专业版 (10.0.22621 Build 22621)` | x64 桌面目标平台 |
| CPU / 内存 | `13th Gen Intel(R) Core(TM) i7-13700KF`（24 逻辑核心）/ `31.84 GiB` RAM | 基准实测宿主机 |
| Rust 工具链 | `rustc 1.100.1 (20ddd0171 2026-11-25)` / `cargo 1.100.1 (3acc79c0c 2026-11-05)` | Rust Edition `2024`、`--locked --offline` |
| Bun 运行时 | `bun 1.5.0` | 满足上游 `engines.bun >= 1.4.4` |
| Python | `Python 3.13.14` | 运行 `scripts/gate.py` 与 `scripts/bench_4_0.py` |
| SQLite 动态库 | `C:\Windows\System32\winsqlite3.dll`（实测 `sqlite_version = 3.34.1`） | 经 `libloading 0.9` 动态加载 |

### 1.2 上游 OMP 子模块基线（`vendor/oh-my-pi/`）

- **仓库与提交**：`https://github.com/can1357/oh-my-pi.git` (`upstream/main`) 锁定 **`3766207235cff9469925705895436938820722e6`**（Merge PR `#24243`，`@oh-my-pi/pi-coding-agent` `19.8.14`）。
- **只读约束**：`git -C vendor/oh-my-pi status --short` 必须为空，本地超前 `upstream/main` 提交数为 `0`，禁止任何 `.patch` 文件。
- **原生 Addon**：`vendor/oh-my-pi/packages/natives/native/pi_natives.win32-x64.node` 必须直接由 `bun --cwd=vendor/oh-my-pi run build:native` 在 `37662072` 上原生构建，并通过环境变量 `PI_NATIVES_DIR` 加载。
- **关键已验证上游导出与模块**：
  - `createAgentSession`（`src/sdk.ts:714,2173`）、`AuthStorage`、`ModelRegistry`、`SessionManager`、`Settings`
  - `./registry/*`（`AgentLifecycleManager.installGlobal`、`AgentRegistry.installGlobal`）与 `./irc/bus`（`IrcBus.installGlobal`）
  - `MCPManager.installGlobal`（`src/mcp/manager.ts:419`）
  - `removeSessionWorktree`（`src/session/session-worktree.ts:330`）
  - `FileSessionStorage`（`src/session/session-storage.ts:706`）与 `probeSessionLeases`（`src/session/lease-client.ts`）
  - `__omp_worker_daemon`（`DAEMON_WORKER_ARG`，`src/daemon/modules/index.ts` 注册全部 **14 个模块**：`agents`、`blob`、`disasm`、`infer`、`judgment`、`lsp`、`mcp`、`mutex`、`perf`、`predict`、`provider-slots`、`session-leases`、`speech`、`transcripts`）

### 1.3 Rune 桌面 UI 框架基线（`anomalyco/rune`）

- **已验证提交**：`anomalyco/rune` `dev` HEAD **`fe9b5cfd5409a32d66958d3ecad4645197ae2c75`**（`#11932`，2026-12-23，`crates` tree SHA `f055e44285cd222079d614efd2d0d8475484607c`）。`Cargo.toml` 直接按锁定 `rev` 引用上游仓库，新机器执行 `py -3 -X utf8 scripts/setup.py` 自动拉入 Cargo 全局缓存后即可离线构建（亦支持 `--rune-path` 生成本地 gitignored `.cargo/config.toml`）。
- **已接入核心 Crate 与精确 Cargo Features**：
  - `rune`：Edition `2024`，启用 `full-runtime`、`virtual-list`、`text-edit`、`text-full`、`retained-paint`、`partial-damage`、`uber-shaders`、`cpu-boot`、`layer-effects`、`wgsl-compiler`、`svg`、`png`、`webp`、`jpeg`、`gif`、`embedded-fonts`、`json`、`headless`、`desktop-shell`、`icons`、`a11y-tree`、`accessibility`（外加 `crates/app` L3.5a 专用 opt-in feature `qa-tooling = ["rune/tooling"]`，默认及正式发布包不编译）；提供 `El::virtual_items` / `El::virtual_rows` / `El::virtual_rows_key_with` / `El::virtual_rows_version` / `El::virtual_rows_append_only`。
  - `rune-kit` / `rune-kit-core`：精确启用 Cargo features `syntax`、`markdown`、`mermaid`、`math`、`ansi-log`、`chart`、`code-editor`、`table`（注：`diff`、`scroll_bar`、`tree`、`overlays`、`controls`、`feedback` 为 `crates/rune-kit-core/src/lib.rs` 导出模块而非 Cargo feature）。
  - `rune-edit`（`TextEdit`）、`rune-headless`（`#![forbid(unsafe_code)]` 无头渲染验证）、`rune-url`（`#![no_std]`，`#![forbid(unsafe_code)]` URL 安全解析）、`procwatch`（跨平台 CPU/内存监控，Windows 三列内存采样与 `Win32_PerfRawData_PerfProc_Process` 配合）。

### 1.4 Rust Workspace 离线依赖清单

- `crates/protocol`：`serde 1.0`、`serde_json 1.0`、`thiserror 2.0`。
- `crates/supervisor`：`omp-protocol`、`libloading 0.9`（离线缓存 `0.9.1`）、`serde 1.0`、`serde_json 1.0`、`thiserror 2.0`（开发依赖 `tempfile 3.27`）。
- `crates/app`：`omp-protocol`、`omp-supervisor`、`procwatch`、`rune`、`rune-edit`、`rune-headless`、`rune-kit`、`rune-kit-core`、`rune-url`、`serde 1.0`、`serde_json 1.0`。

---

## 2. 技术选型论证与被否决方案

| 决策域 | 4.0 采纳方案 | 被否决替代方案 | 核心原因与实证依据 |
| --- | --- | --- | --- |
| **上游兼容策略** | 严格只读 `vendor/oh-my-pi/` + 独立兼容层 `runtime/omp-compat/` & `runtime/omp-worker/`（`AsyncLocalStorage` Scope + `installGlobal` + `bindProcessState: false`） | Fork 并修改 `vendor/oh-my-pi` 源码 / 维护 `.patch` / 调用 `runRpcMode` 或修改 `gen:rpc` | 保持上游 `19.8.14` 零合并冲突升级能力；经实测验证，零改动即可在同一 Bun 进程内安全托管 10 个并行 `spawns: ""` Worktree 会话（`212.21 MiB` `WorkingSetPrivate`）且支持 `Hot <-> Cold-MTP` 20 轮零崩溃循环。 |
| **SQLite MTP 引擎** | `crates/supervisor` 通过 `libloading 0.9` 动态加载 Windows 系统 `winsqlite3.dll`（`3.34.1`），采用 `SQLITE_OPEN_READONLY`（`ReadView`）+ `SQLITE_OPEN_READWRITE`（`Actor` 单写者）WAL 双连接、Entry 粒度 `session_entries`/`block_bodies` 与 `jsonl_sync` 只读扫尾 | 引入 `rusqlite`、`sqlx`、`libsqlite3-sys` 或在 `crates/app` 内直连 SQLite，或切会话触发写锁 | 离线 Cargo 缓存无 `rusqlite`/`libsqlite3-sys`，且动态绑定 `winsqlite3.dll` 无需 C 编译器、零网络依赖；RO/RW 双连接彻底隔离读路径与后台写入，2,400 条目规模下切屏维持亚毫秒级（`p95 < 1 ms`）。 |
| **架构解耦边界** | `crates/supervisor` 严禁依赖 `rune*`/`procwatch`/`tokio`，以纯 `std::thread` Dual-Plane Actor 暴露 `ReadView` + `CommandSink` + `SupervisorFrontendBoundary`；子进程环境通过 `WorkerRuntimeConfig::extra_env` / `scrub_ambient_providers` 隔离，Worker `stderr` 与慢 RPC 落盘 `$OMP_BOT_HOME/logs/worker.log` | 在 UI 进程中持有全局互斥锁阻塞启动子进程、用 `std::env::set_var` 竞争或静默丢弃 `stderr` | 保持原生渲染壳 UI 主线程零阻塞、全链路可观测，并为 `L2.5` 无头旅程测试与 3 个零成本 Bot 接缝提供稳定边界。 |
| **超链接与 HTML 抽屉预览** | 仅 M2.4/M2.5 抽屉在 `crates/app/src/webview.rs` 按平台加载系统原生 WebView（Windows Edge WebView2 / macOS `WKWebView` 骨架，细则见 [用户决策](decisions.md)） | 引入 `wry`、`webview2-com`、`webview2-sys`、`webkit2gtk`、`tauri`、`cef`、`electron` 或暴露宿主 IPC (`AddHostObjectToScript` / `PostWebMessage*` / COM 槽位 `34/35/36/37/49/50`) | 主对话、工具块、代码编辑器、Diff 与 Mermaid 全部由 `rune-kit` 原生 GPU 绘制；WebView 仅承载点击超链接后的右侧抽屉，保持零宿主 IPC 与零凭据暴露。 |
| **Rust 异步与网络依赖** | `crates/` 保持纯同步 Rust + Win32/Local IPC，禁用 `tokio` / `reqwest` / `hyper` / `ureq` / `tungstenite` | 在原生 Rust 壳中引入 `tokio` 全套异步运行时或 HTTP 客户端 | 模型与 MCP 网络流量全部由 `runtime/omp-worker` 与上游 `__omp_worker_daemon` 承担，Rust 壳保持极简、低体积与确定性帧调度。 |
| **内存释放与重水合** | `Hot -> Cold-MTP` 执行 `session.dispose()` + 剥离 `lastOptions` 重对象 + 防抖 `Bun.gc(true)`；`Cold-MTP -> Hot` 重建全新 `AgentSession` | 仅清理缓存后复用已关闭 `EditStore` 的旧 `AgentSession`，或上报 GC 后瞬时波谷 | 上游 `EditStore::close()` 不可逆；剥离重对象并重建实例后，实测 `Hot -> Cold-MTP` 稳定释放 `22.69–38.69 MiB` `WorkingSetPrivate`，且重水合后 `EditStore` 与 400 条消息 100% 可用。 |

---

## 3. 隔离基准验证报告（实测数据）

### 3.1 执行命令与隔离条件

- **唯一基准执行命令**：
  ```powershell
  py -3 -X utf8 scripts/bench_4_0.py
  ```
- **严格隔离条件**：
  - 每次运行创建独立 `tempfile.TemporaryDirectory(prefix="omp_bench_4_0_")`，并将 `OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP`、`TMP` 全部指向临时目录内部。
  - `PI_NATIVES_DIR` 指向 `vendor/oh-my-pi/packages/natives/native`（由 `vendor/oh-my-pi` `@ 37662072` 构建的 `pi_natives.win32-x64.node`）。
  - 通过目录指纹前后对比验证真实宿主机 `~/.omp/` 未被基准进程读写（`user_omp_untouched = true`, `user_omp_changed_files = []`）。
  - Windows 内存统一通过 `Win32_PerfRawData_PerfProc_Process` 分列采集 `WorkingSetPrivate`、`PrivateUsage`（对应 `PrivateBytes`）与 `WorkingSet` 三列，且 `Cold-MTP` 采样前强制静置 `2,000 ms`（禁止采信 `Bun.gc(true)` 瞬时波谷）。
- **实测总结果**：`overall_passed = true`（exit code `0`，Dual-Plane 重构后 `refactor/dual-plane-supervisor` 实测复跑，`user_omp_untouched = true`）。

### 3.2 Workload A：多仓（4 仓 + 13 Worktree）内存与 Worker 复用

在临时磁盘构建 4 个合成 Git 仓库（`repo-0` 含 10 个并行 Worktree，`repo-1..3` 各含 1 个 Worktree，共 13 个 Worktree，每个配置 200-Turn / 400-Message 真实 `.jsonl` 转录本），并启动隔离上游 `__omp_worker_daemon`：

| 测试项 | 指标 | 实测值 | 门禁要求 | 状态 |
| --- | --- | --- | --- | --- |
| 上游 `__omp_worker_daemon` | 注册模块数 | `14`（全量 14 模块在线） | 14 模块完整可用 | PASS |
| **Batch Worktree Mode (`spawns: ""`)**（1 个 Bun Worker 托管 10 个 200-Turn 并行 Worktree） | `WorkingSetPrivate` | **`217.01 MiB`** | `<= 550 MiB` | PASS |
| 同上（三列内存完整报告） | `PrivateUsage` | **`509.44 MiB`** | 同步记录 | PASS |
| 同上（三列内存完整报告） | `WorkingSet` | **`254.00 MiB`** | 同步记录 | PASS |
| **Multi-Repo Full Mode**（4 个 Repo Worker × 20 轮打开/切换/关闭） | 热复用命中率 | **`20 / 20`** | `>= 19 / 20` | PASS |
| Full Mode 单 Repo Worker 稳态内存区间 | 三列内存范围 | `WSP 202.54–204.02 MiB` / `Priv 513.08–524.02 MiB` / `WS 240.62–241.84 MiB` | 同步记录 | PASS |
| `removeSessionWorktree()` 清理 | 清理数量 & 残留 | 清理 `13` 个、`git worktree list` 残留 `0`、目录残留 `0` | `0` 残留 | PASS |

### 3.3 Workload B：`Hot` <-> `Cold-MTP` 循环回收与内存释放（10 重会话 × 200 Turn × 20 轮）

在单 Worker 内加载 10 个 200-Turn（400 条消息）重会话，执行 20 轮 `Hot -> Cold-MTP`（`2,000 ms` 静置后采样）`-> Hot` 重水合，记录三列物理内存与 `EditStore` / 转录连续性校验：

| 轮次 | 状态 | `WorkingSetPrivate` (MiB) | `PrivateUsage` (MiB) | `WorkingSet` (MiB) | 释放增量（WSP / Priv） | 重水合 & `EditStore` 校验 |
| --- | --- | --- | --- | --- | --- | --- |
| `r=20` | `Hot` | `277.99` | `582.88` | `318.05` | — | — |
| `r=20` | `Cold-MTP` | `254.18` | `566.73` | `294.25` | **`-23.81 MiB` / `-16.15 MiB`** | `4/4` 采样轮 `400` msgs、`EditStore=true` |

- **`r5 -> r20` 静态漂移（`Cold-MTP`）**：
  - `WorkingSetPrivate` 漂移：**`13.69 MiB`**（门禁上限 `max(5%, 16 MiB) = 16.00 MiB`）-> **PASS**
  - `PrivateUsage` 漂移：**`9.43 MiB`**（门禁上限 `max(5%, 16 MiB)`）-> **PASS**
  - （注：`HotColdLifecycleManager::evictToColdMtp()` 调用 `stripHeavySessionOptions()` 剥离 `lastOptions` 重对象引用，并由 `evictColdWithStatus` 守卫忙碌会话。）

### 3.4 Workload C：全局 LSP 并发上限（`maxConcurrentLsp = 3`）

跨 4 个仓库、8 个目录依次通过 `runtime/omp-compat`（`LspConcurrencyManager`）启动真实轻量 stdio JSON-RPC LSP 桩进程，同时校验 `crates/supervisor::LspCapTracker` 一致性，后台持续通过 Win32 `CreateToolhelp32Snapshot` 轮询操作系统存活 PID：

| 指标 | 实测值 | 门禁要求 | 状态 |
| --- | --- | --- | --- |
| 覆盖仓库 / 目录数 | `4` 仓 / `8` 目录 | `4` 仓 / `>= 6` 目录 | PASS |
| 全程最大并发存活 LSP PID 数 | **`3`** | 每采样点均 `<= 3` | PASS |
| LRU 驱逐触发次数 & 被驱逐后存活数 | 触发 `5` 次、存活 `0` 个 | 驱逐后彻底终止 | PASS |
| 关闭后孤儿 LSP 进程数 | **`0`** | `0` 孤儿残留 | PASS |
| `crates/supervisor::LspCapTracker` 单元测试 | 通过（`supervisor_cap_parity_test = true`） | 语义一致 | PASS |

### 3.5 Workload D：真实 `crates/supervisor` SQLite MTP 切屏延迟（`< 16 ms`）

编译并执行真实 Release 二进制 `target/release/mtp_bench.exe`（经 `libloading` 动态加载系统 `winsqlite3.dll` `3.34.1`，RO `MtpReader` + RW `MtpWriter` WAL 双连接），写入 12 Worktree × 200 Entries（2,400 `session_entries` / 12,000 `render_blocks`），随后执行 100 次伪随机纯只读会话切换 + 30-Entry 尾部窗口投影查询：

| 指标 | 实测值 | 门禁要求 | 状态 |
| --- | --- | --- | --- |
| `winsqlite3.dll` 版本 | `3.34.1` | 系统动态加载 | PASS |
| 数据规模 | `12` 会话 / `2,400` Entries / `12,000` Blocks | `>= 2,400` Entries / `10,000+` Rows | PASS |
| **切屏查询 `p50_ms`** | **`0.6083 ms`** | `< 16.0 ms`（目标 `<= 8 ms`） | PASS |
| **切屏查询 `p95_ms`** | **`0.7335 ms`** | `< 16.0 ms` | PASS |
| 切屏查询最大值（`max_ms`） | `0.8305 ms` | — | PASS |
