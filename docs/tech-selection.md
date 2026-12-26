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

## 4. Windows 便携包拆包和预编译复测（2026-12-27）

保留 Rune 客户端、Rust Supervisor、原有按需 Worker 和 OMP 19.8.14。默认包使用 `omp-engine.exe --stdio`，对照包使用 `bun.exe --no-env-file cli.js --stdio`。两者来自同一工作树（基准 `0bfb5e1`，含未提交修改），核对过客户端和原生库的 SHA-256。[复测步骤与口径](testing.md#便携包实测)。

Windows 11、i7-13700KF、31.84 GiB、Bun 1.5.0。release 离屏 Rune 与真实 Supervisor 驱动成品 Worker，主请求只到本地回环 SSE。启动包从创建离屏进程开始计时，包含原有鉴权探针。每轮新建配置，依次启动和重启，不预建会话。冷启动指进程与会话冷启，未清空系统页缓存。每版 12 轮交替对照，下表单位 ms。P95 使用最近秩，每版只有 12 个样本的场景下等于本次最慢值。

| 场景 | 每版 N | 旧 JS P50 | 预编译 P50 | 旧 JS P95 | 预编译 P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 启动至鉴权就绪 | 12 | 1,448 | 324 | 1,487 | 548 |
| 启动至首次回答正文 | 12 | 3,107 | 760 | 3,244 | 1,332 |
| 鉴权后首问按键至正文 | 12 | 1,646 | 433 | 1,763 | 781 |
| 点击新建至欢迎页首帧 | 24 | 3.19 | 3.17 | 3.48 | 3.33 |
| 同工作区新会话首问 | 12 | 257 | 241 | 291 | 418 |
| 同工作区冷会话再问 | 12 | 322 | 314 | 331 | 484 |
| 跨工作区首问 | 12 | 2,957 | 633 | 3,115 | 702 |
| 重启后续问按键至正文 | 12 | 3,040 | 693 | 5,873 | 1,132 |
| 热会话追问 | 36 | 20.03 | 20.03 | 20.79 | 20.65 |
| 切换至下一帧 | 288 | 3.66 | 3.71 | 4.61 | 6.46 |
| 点击停止至流式结束 | 12 | 22.93 | 22.75 | 23.68 | 23.18 |

启动首答、跨区首问、重启续问均为 12/12 配对更快。已有 Worker 时提升有限，同区新建和冷恢复的 P95 本轮更慢。保留了第 12 组两包均出现的长尾，不能据中位数保证每次启动低于 1 秒。新版 288 次切换无命令、无 Worker 数变动，最慢 11.97 ms。两包 312 次主请求的 12 个工具及参数定义哈希一致。测试不覆盖公网模型排队、桌面合成及 GPU 内存。

重启续问的冷态由新进程及 Worker 数判定。两包合计 24 次重启，切回 A 前后均为 0 Worker，续问后为 1 并恢复原有上下文。读平面无实时覆盖时会沿用 MTP 上次持久化的温度，导致 `was_hot` 对 A 仍为真。不能用这个侧栏标记推断存在常驻进程。本次保持原有显示逻辑。

### 新目录首次运行

每次把程序及原生库复制到新的 D 盘目录，再用新配置启动。下表保留三组全部读数，单位 ms。三次不足以估计稳定的尾延迟。文件复制时间单独排除，未禁用任何系统防护。不同目录的首次加载与同目录多次启动需要分开看。

| 启动至首次正文 | 第 1 组 | 第 2 组 | 第 3 组 |
| --- | ---: | ---: | ---: |
| 旧版 JS | 8,946 | 6,250 | 10,774 |
| 拆包和预编译 | 1,350 | 4,788 | 10,400 |
| 其中新版启动至鉴权就绪 | 907 | 4,342 | 9,908 |
| 其中新版鉴权后按键至首答 | 440 | 444 | 490 |

新目录三次首次启动的离屏首帧分别在 66、80、111 ms 出现。首次鉴权期间仍可能等待数秒。三个目录各自重启后再发问，按键至正文分别为 672、674、675 ms。应解压一次并保留目录，以免每次重新部署。测试没有把等待归因于特定安全软件、磁盘或缓存。

### 两类等待的区分

- 为分离进程创建和 SDK 初始化，另做 3 次新目录 `startup-probe`。预编译 Worker 首次创建子进程到 `Popen` 返回耗时 420、10,176、8,909 ms，随后首次 `ping` 用时 376、196、194 ms，`probe_auth` 用时 107、147、217 ms。各路径再起一个新进程只需 3.1、2.7、3.0 ms 即从 `Popen` 返回。这组诊断单独运行，不能逐项相加替代上面的首答统计。
- 没有可选模型时，直接调用 SDK 的 `open_session` 还可能触发 OMP 的 `modelRegistry.refresh("online-if-uncached")`。固定目录空配置的旧 JS 和预编译包分别出现过 11.68 s 和 10.51 s。旧 JS 的独立跟踪中，两个公开模型目录请求并行等待约 10 s，租约没有超时。提供隔离的本地模型目录后旧 JS 同路径首开约 1.61 s。这个诊断没有发送用户问题。旧单文件租约测试固定使用无凭据的回环模型，仍保留 8.5 s、2 s、3 s 的首开、驱逐及再开门槛。生产的模型发现流程保持原样。

### 进程树内存与并发

私有物理内存用 `WorkingSetPrivate`，提交量用 `PrivateUsage`，总工作集用 `WorkingSet`。单位 MiB，箭头左侧为旧 JS，右侧为预编译。各并发数重复 3 批，每批在流保持打开且稳定至少 2 秒后取 3 次快照的中位数，再取批次中位数。范围包含测试宿主、控制台、Worker 和子进程，排除回环服务。工作集相加会重复计算共享页。

| 场景 | 私有物理 | 提交量 | 总工作集 | 新版私有物理占整机 |
| --- | ---: | ---: | ---: | ---: |
| 1 路输出 | 292.7 → 128.5 | 525.3 → 367.3 | 342.3 → 203.6 | 0.39% |
| 4 路输出 | 1,160.5 → 502.1 | 2,111.0 → 1,470.2 | 1,317.4 → 763.5 | 1.54% |
| 10 路输出 | 2,885.7 → 1,211.0 | 5,289.4 → 3,603.2 | 3,256.1 → 1,830.1 | 3.71% |
| 10 路完成约 25 秒，仍热 | 2,849.7 → 1,215.3 | 5,141.8 → 3,542.6 | 3,222.6 → 1,840.7 | 3.73% |
| 空启鉴权后 | 148.8 → 69.0 | 299.7 → 211.7 | 204.3 → 154.1 | 0.21% |
| 鉴权探针退出后 | 9.8 → 9.7 | 11.0 → 10.9 | 35.8 → 35.7 | 0.03% |
| 100 个冷会话 | 13.8 → 13.7 | 15.5 → 15.4 | 42.0 → 41.9 | 0.04% |
| 1,000 个冷会话 | 14.5 → 14.6 | 16.2 → 16.3 | 42.7 → 42.8 | 0.04% |

- 1 / 4 / 10 路从统一发令到所有会话正文可读，分别从 2,997 / 3,153 / 3,919 ms 降到 674 / 784 / 1,220 ms。各路使用独立 FullRepo 根标识与同一空目录，同时持有 N 条真实 SSE 请求。10 路为已测规模，未探测容量上限。
- 自然回收另测一组预编译包。4 路结束约 13 秒后为 502.5 / 1,467.8 / 762.1 MiB。保持生产的 180 秒会话空闲和 60 秒空 Worker 回收设置，约 240.7 秒时最后一个 Worker 退出。5 秒后观测到 0 热会话、0 Worker，离屏 Supervisor 进程树为 7.0 / 8.1 / 20.6 MiB，未手动触发 GC。单独的鉴权探针约 20 秒退出。
- 冷历史每个会话 20 条 MTP 记录，每个非空规模切换 100 次，0 命令、0 Worker。冷历史包含离屏 Rune，和仅 Supervisor 的并发测试分开比较。
- Worker 发布文件从 192.8 MiB 增至 262.6 MiB。换来的收益集中在启动与活跃会话物理内存，热问和只读切换基本持平。

### 单进程重会话循环

成品包各测 3 批，直接启动一个 BatchWorktree Worker，打开 10 个各 200 轮的历史会话。每批执行 20 轮全量驱逐与恢复，在第 5、10、15、20 轮分别检查冷、热状态和 4,000 条消息 ID、各会话内容。6 批共 1,200 次恢复，记录与顺序一致，正常退出。下表仅计保持运行的 Worker，静置 2 秒后 3 次取中位数，再取各批中位数，单位 MiB。

| 状态 | 私有物理 旧 → 新 | 提交量 旧 → 新 | 总工作集 旧 → 新 |
| --- | ---: | ---: | ---: |
| 第 5 轮全部转冷 | 314.11 → 154.16 | 563.74 → 397.49 | 349.25 → 213.41 |
| 第 20 轮驱逐前 | 347.86 → 185.59 | 598.41 → 426.83 | 383.21 → 245.29 |
| 第 20 轮全部转冷 | 328.62 → 168.45 | 579.84 → 415.23 | 363.98 → 228.20 |

串行恢复 10 个重会话的中位耗时从 1,392.67 ms 到 1,385.50 ms。第 5 至 20 轮，预编译包冷态私有物理分别增长 13.42、13.96、15.31 MiB，提交量分别增长 17.71、15.93、20.71 MiB。第 3 批的提交量增幅超过按源码规则计算的 19.78 MiB 参考线。样本不能证明长期内存恒定，亦不足以判定泄漏。成品包走标准输入输出并校验历史，原 Workload B 直接导入源代码并验证 EditStore，两项分开记录。

### 4.0 源码门禁复查

本次 `--milestone --require-l3` 的 PR 检查、3 项 L3 和基准 A、C、D 通过，**Workload B 未通过，整体里程碑门禁未通过**。独立重跑 A–D 也只有 B 超限。与上方历史基准区分，以下为 2026-12-27 实测第 5 到第 20 轮冷态的变化量。单位 MiB，私有物理上限 16 MiB。

| 运行 | 私有物理变化 | 提交量变化 / 上限 | EditStore 与历史 |
| --- | ---: | ---: | --- |
| 原提交 `0bfb5e1` 的 B 用例 | 18.88 | 25.73 / 26.85 | 通过 |
| 本次里程碑 | 18.89 | 26.74 / 26.84 | 通过 |
| 独立重跑 A–D | 18.78 | 15.81 / 27.22 | 通过 |

B 用例直接导入 `DualModeWorkerHost`，不经过便携包选择逻辑。对照取自基准提交的 6 个 Python 脚本，同时逐个核对 11 个 TypeScript 生产文件与原提交一致。改动前已能复现这项漂移。保留原验收阈值，未调整生产的会话回收策略。
