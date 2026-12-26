# 测试规格与门禁（omp-bot 4.0）

本制度在分层自动化金字塔（**L1 / L2 / L2.5 / L3 + 阶段出口基准**）之上衔接 **L3.5a/L3.5b 双轨真机 UI 审核**与 **L4 用户终验**，同时通过可机检的静态门禁守住 Crate 边界、只读上游子模块、防膨胀、验收表一致性及 HTML + JS 原型先行红线。

## 1. 测试分层与真机闭环（L1–L4）

1. **L1 纯逻辑与协议契约单测（毫秒级，全并发）**
   - Rust `cargo test --locked --offline`：
     - `crates/protocol`：8 类 `RenderBlock` 映射、Read/Command/Notification 双平面 DTO、`SwitchGate`、`<= 512 KiB` Blob 分块、`SessionStartMeta` 可选字段。
     - `crates/supervisor`：`winsqlite3.dll` RO/RW 双连接与 `session_entries` 迁移、`< 16 ms` 纯只读切换、`SessionActor` 审批归属与 `500 ms` 守卫、`incarnation` 围栏、`WorkerPoolManager` 三档调度、`IdleReaper`（`20 s` 空闲探针自动退出回 `宿主 待机`）、`jsonl_sync` 外部扫尾、`LspCapTracker` 全局 2–3 并发 LRU 驱逐、`worker_log` 滚动落盘与子进程 env 清理。
     - `crates/app`：`WindowMap` 单调切根、`NoopWebViewHost` 边界与 `rune-url` 校验。
   - Bun `bun test` / `check:types`：`runtime/omp-compat/src/compat.test.ts`（`stripHeavySessionOptions`、5 项 `installGlobal` 作用域隔离、`LspCap`）与 `runtime/omp-worker/src/worker.test.ts`（双层 `live_delta` / `entry_committed`、`requestId` 64 条去重、`evictColdWithStatus` 忙碌守卫、`modelsPath`、`hasUI` 门控 `extensionRunner.initialize`）。
   - **只测行为不测实现**：通过公开接口喂真实输入，禁止拿假 Mock 冒充跨层功能验真。
2. **L2 离屏 UI 微交互回归（秒级，并发）**
   - 使用 `rune-headless` + `LoopbackSupervisor` 仅验证**纯 UI 壳层微交互**（布局、窄窗 `640×480`、7 景与明暗切换、快捷键、IME 拦截），**禁止用 `LoopbackSupervisor` 替代跨层真实链路验证**。
   - **单一夹具 + 单入口**：每个 crate（`crates/supervisor`、`crates/protocol`、`crates/app`）最多 **1 个**集成测试入口 `tests/suite/main.rs`（可拆子模块如 `harness.rs` / `loopback_llm.rs` / `m1_ui.rs` / `m1_fullstack.rs`）。
3. **L2.5 全栈无头旅程（核心新增，接入 `--pr`）**
   - 使用 `OmpAppShell (rune-headless)` ↔ **真实 `SupervisorEngine`（`winsqlite3`）** ↔ **真实 `omp-worker --stdio`** ↔ **本地 `127.0.0.1` Loopback SSE**（如 `l25_m1_fullstack_journey`）。
   - 每个里程碑维护 1 条共享进程的端到端旅程，在隔离临时目录串行跑完该里程碑的 **6 轴行为不变量**：多轮 `N >= 2` 追问不覆写、`A -> new B -> A` 纯只读切会话与后台审批保留、`< 1 s` 流式中断、真实 `bash` 工具审批（`500 ms` 守卫 + 拒绝零副作用 + 放行 1 次）、重启 MTP 恢复与 `宿主 待机`、`0` 孤儿进程、`0` `~/.omp/` 写入。
4. **L3 真实隔离 Worker + `vendor/oh-my-pi` + `winsqlite3` 冒烟（全仓硬封顶 `<= 3` 条）**
   - 以 `fn l3_*` 命名，仅保留 `<= 3` 条高价值跨进程冒烟：
     1. `l3_worker_handshake_and_render_blocks`：隔离目录启动 `runtime/omp-worker` + `vendor/oh-my-pi`，校验握手、8 类 `RenderBlock` 投影与 Blob 分块。
     2. `l3_multi_worktree_isolation_and_lsp_cap`：多 Worktree 隔离并发 + 全局 LSP 并发上限 + 退出后 0 孤儿进程、`~/.omp/` 零变动、临时 worktree 清理干净。
     3. `l3_hot_cold_mtp_dispose_and_rehydrate`：`Hot -> Cold-MTP`（`session.dispose()`）释放后经 `winsqlite3` MTP 快速切回并以全新 `createAgentSession` 恢复。
5. **阶段出口性能基准（`scripts/bench_4_0.py`）、双轨 L3.5 真机审核与 L4 用户终验**
   - 所有性能指标必须在隔离临时目录（`OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP`/`TMP` 全隔离，零碰 `~/.omp/`）下由真实 `bun` + 真实 `vendor/oh-my-pi`（`37662072` + 本仓构建的 `PI_NATIVES_DIR`）+ 真实 `crates/supervisor` `winsqlite3.dll` 实测产生，严禁估算数据。
   - Windows 物理内存必须通过 `Win32_PerfRawData_PerfProc_Process`（配对 `procwatch`）分列报告 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`，且静默采样本必须经过 `2,000 ms` 空闲稳定期，禁止将 `Bun.gc(true)` 瞬时波谷作为稳态内存。
   - **L3.5a / L3.5b 双轨真机 E2E 与 UI 审核（`omp-bot-ui-qa` 独立验真，禁改 `crates/`/`runtime/`）**：
     - **L3.5a**：`--features qa-tooling` 构建 + `--inspect-socket`（JSON-RPC 2.0 v2）+ Loopback SSE + `-TempBase` + `mtp.db`/stderr/`worker.log`/SLA 断言 + 12 维 HTML 原型审视。
     - **L3.5b**：正式 release 便携包 + `kimi-code/k3.2-flash`（`.env.local` 优先）1–2 句实模冷启/流式/优雅退出冒烟；返工上限 2 轮。无可见 UI 变更的需求标 `不涉及 UI` 并跳过。完整细则见 [.agents/skills/omp-bot-ui-qa/SKILL.md](../.agents/skills/omp-bot-ui-qa/SKILL.md)。
   - **L4 用户终验（`L4-ONLY`）**：仅限于 4 类自动化无法主观评判的项——真实中文 IME 实时组合候选体验、跨显示器 DPI 拖曳、高刷显示主观流畅度与系统托盘物理手感。

## 2. 唯一门禁入口：`scripts/gate.py`

全仓 `scripts/` 顶层仅允许 `setup.py`、`gate.py`、`test_gate.py`、`bench_4_0.py`（子目录 `scripts/gate_lib/`、`scripts/bench/`、`scripts/pack/` 按模块化管理且生产文件 `< 500` 行）。严禁新增 `prove_*`、`check_*`、`verify_*`、`gate*` 脚本或 `experiments/`。

| 档位 | 何时执行 | 观测参考线（非报错线） | 内容 |
| --- | --- | ---: | --- |
| `--fast` | 每次改动 / 提交前 | `<= 5 s` | 静态不变量、Crate 边界、禁用库、WebView2 槽位、只读 `vendor/oh-my-pi` 锁、Prototype-First Gate、防膨胀与行数闸门、`docs/acceptance.md` 与 `docs/manual-acceptance/m<N>.md` 一致性（`通过`/`可人工验收` 切片禁挂 `待真机审核`/`待人工接管` 且非 `L4-ONLY` 行须绑定 `自动化用例 ID`；`不涉及 UI`、`F01–F17` 与 WIP 行豁免）、8 份核心文档链接（零编译） |
| `--pr` | 切片合入 `dev4.0` 前 | `<= 60 s` | `--fast` + `test_gate.py` + `runtime/omp-compat` & `runtime/omp-worker` `check:types` 与 `bun test` + `cargo test --locked --offline --manifest-path Cargo.toml -- --skip l3_`（覆盖 L1 + L2 + `l25_*`） |
| `--milestone` | 里程碑收口 / 升级 OMP 或 Rune | `<= 10 min` | `--pr` + 全仓封顶 `<= 3` 条 `fn l3_*` 冒烟（`--require-l3` 可要求非零）+ 阶段出口真实基准 `scripts/bench_4_0.py`（支持 `--skip-bench` 仅复测 L3） |

### 便携包实测

Windows x64 在仓库根目录执行。先按 [README](../README.md) 生成默认包和 `--worker-format js` 对照包。测试读取包内程序与原生库，在临时目录生成独立配置、会话和本机 SSE 模型。不要把真实凭据复制到测试目录。可将 `TEMP`、`TMP`、`TMPDIR` 指向有足够空间的 D 盘目录。

```powershell
# $build 使用 README 生成包时的名称。用单包时去掉 --compare。
py -3 -X utf8 scripts/bench_4_0.py --portable "dist/$build" --compare "dist/$build-js" --repeats 12 --waves 3 --report "dist/$build.json"

# 针对包内 Worker 执行原有 L2.5 审批、流式和重启全流程
$env:OMP_TEST_PORTABLE_ROOT = (Resolve-Path "dist/$build").Path
try {
    cargo test --release --locked --offline -p omp-app --test suite l25_m1_fullstack_journey
} finally {
    Remove-Item Env:OMP_TEST_PORTABLE_ROOT
}
```

默认 `--suite all`，可按以下四种场景分别输出 JSON。无参数运行仍为 A–D 基准。两包对照会核对 `omp-app.exe` 和原生库 SHA-256，按轮交替启动顺序。调用方为同源 release 离屏程序 `crates/app/examples/portable_bench`，计时不含框架编译、模型公网和显示器合成。

| 场景 | 起止点与校验 |
| --- | --- |
| `interaction` | 全新配置启动 Rune、鉴权、首问、同工作区新建和冷恢复、跨工作区首问、热问、重启续问、停止与重发、延迟 300 ms 与 75 段流。记录 Enter 到主请求、首个正文元素与完成。A→B→A 验证内容、0 命令和 Worker 数不变。 |
| `parallel` | 1、4、10 个 FullRepo 会话各自冷启动，使用独立 root ID 和同一份空目录。所有 SSE 流同时保持打开，稳定 2 秒后采样。释放后再次采样，确认每条都落入对应会话，无重复主请求。 |
| `idle` | 仅鉴权的 Worker 在空闲时退出，分别记录退出前后内存。 |
| `cold` | 使用 `mtp_bench` 灌入 0、100、1,000 个只读历史会话，每会话 20 条记录。非空场景切换 100 次，验证正文与 0 Worker。 |

四项补充测量需单独指定。

- `--suite fresh-path --repeats 3` 为每次启动复制一套程序与原生库至新目录，排除复制耗时，不复制用户数据，也不清理操作系统页缓存。
- `--suite startup-probe --repeats 3` 在新目录直接启动包内 Worker 两次，每次使用独立的回环模型配置和空历史，依次测进程创建、首次 `ping` 和 `probe_auth` 的耗时。此项独立诊断不使用 Rune，结果不计入首问。
- `--suite reap` 同时完成 4 路问答，保留生产超时，轮询 Worker 退出并核对会话退冷，5 秒后再次采样。
- `--suite recycle --waves 3` 直接用包内 Worker 的标准输入输出接口，在单个 BatchWorktree 进程加载 10 份各 200 轮的合成历史。逐轮校验 10 次驱逐和 10 次恢复，5/10/15/20 轮的热态和冷态均静置 2 秒，每次取 3 条 Windows 进程计数器快照。恢复后核对 4,000 条消息 ID 和各会话的答复内容。只计 Worker PID，独立记录每轮耗时和三列内存。源码 Workload B 另有 EditStore 校验，采样时间及请求路径不同，仍由原门禁单独判定。

每个测量进程置于独立 Windows 作业对象中。并行、空闲及冷历史套件通过 `Win32_PerfRawData_PerfProc_Process` 采集作业内全部进程的 `WorkingSetPrivate`、`PrivateUsage`（PrivateBytes）和 `WorkingSet`。每个窗口取 3 次快照，前后成员一致才记录。同步保留宿主 `procwatch`，缺失值为 null。作业退出后必须无残留。报告中 `overall_passed` 为 true 才算完整，时间单位 ms，原始内存单位 bytes。历史和并行内存分别统计，禁止将共享页重复计入的 WorkingSet 总和当作独占物理内存。

## 3. `--fast` 自动强制的硬红线

1. **禁止跟踪被忽略文件**：`git ls-files -z -ci --exclude-standard` 必须为空，确保 `ui-reference/`、`node_modules/`、`target/` 等本地资产不被误提交。
2. **严格只读 `vendor/oh-my-pi/`**：
   - 全仓禁止 `*.patch` 文件；
   - `git -C vendor/oh-my-pi status --short` 必须为空；
   - `vendor/oh-my-pi` `HEAD` 必须等于 `docs/fork-ledger.md` 与 `README.md` 锁定的 SHA（`3766207235cff9469925705895436938820722e6`）；
   - 当 `refs/remotes/upstream/main` 存在时，`git -C vendor/oh-my-pi rev-list --count upstream/main..HEAD` 必须为 `0`；
   - `crates/` 与 `runtime/` 禁止导入或调用 `runRpcMode`。
3. **HTML + JS Prototype-First Gate（可机检门禁）**：
   - 必须原样在 `AGENTS.md`、`docs/roadmap.md`、`docs/ui-spec.md`、`docs/testing.md` 四处包含强制条款：
     `凡路线图中尚未确立对应视觉/交互设计的功能，开工前必须先用 HTML + JS 完成原型图与原型稿确认，实际代码再用 Rust 复刻，未确认原型前不得开工。`
   - 解析 [docs/ui-spec.md](ui-spec.md) 的 `## 原型状态矩阵（Prototype Gate）`（`| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |`）：任何位于 `crates/app/src/` 的非基础文件/模块（`main.rs`、`lib.rs`、`webview.rs`、`shell.rs` 之外）必须仅映射到状态为 `Signed` 或 `TextDecisionOnly` 的切片；若映射到 `Draft`、`Unprototyped` 或未登记，或表中存在非法状态，`--fast` 直接失败。`参考资产` 列禁止引用 `.png`/`.webp`/`.jpg`/`.jpeg`/`.gif` 静态图片，`Signed` 行必须引用至少 1 个 `.html` 原型文件。
   - `crates/` 与 `runtime/` 代码禁止引用 `ui-reference/` 或 `prototypes/`，且 `ui-reference/` 与 `vendor/` 之外严禁跟踪原型 HTML/JS 文件。
4. **Crate 边界与依赖黑名单**：
   - `crates/supervisor/` 严禁在 `Cargo.toml`、`Cargo.lock`（`omp-supervisor` 依赖树）或 `crates/supervisor/src/` 生产源码中依赖/导入 `rune`、`rune-*` 或 `procwatch`。
   - `crates/app/` 与 `crates/protocol/` 严禁依赖或加载 `rusqlite`、`sqlx`、`libsqlite3*` 或 `winsqlite3`（SQLite MTP 专属 `crates/supervisor/`）。
   - 全仓禁止 `wry`、`webview2-com`、`webview2-sys`、`webkit2gtk`、`tauri`、`tauri-runtime-wry`、`cef`、`libcef`、`electron`；`crates/` 禁止 `reqwest`、`hyper`、`ureq`、`tungstenite`、`tokio-tungstenite`、`tokio`。
5. **M2.4/M2.5 原生 WebView 隔离**：`embeddedbrowserwebview.dll` 与 `webview.rs` 仅限 `crates/app/src/webview.rs`；全部 `crates/` 禁止 `AddHostObjectToScript`、`add_WebMessageReceived`、`PostWebMessageAsJson`、`PostWebMessageAsString`、`SetVirtualHostNameToFolderMapping`、`webview2loader.dll` 及 COM 槽位 `34/35/36/37/49/50`。
6. **防膨胀与文件行数闸门**：禁跨 crate `#[path = ".../src/..."]` 逃出所属 crate 目录；`crates/*/tests/*.rs` 须为空且 `tests/*/main.rs <= 1`；全仓 `fn l3_* <= 3`；生产代码文件 `> 500` 行告警、`> 800` 行阻断。
7. **8 份核心文档完整、本地链接有效、UI 审核截图与验收表一致性卡控**：`docs/roadmap.md`、`docs/architecture.md`、`docs/tech-selection.md`、`docs/decisions.md`、`docs/ui-spec.md`、`docs/acceptance.md`、`docs/testing.md`、`docs/fork-ledger.md` 必须齐全，所有本地 Markdown 链接必须指向真实文件或目录；`docs/acceptance.md` 第 6 列（`真机截图与 UI 审核`）凡以 `UI 审核通过` 开头，必须在该列内链接至少 1 张仓库内非忽略且位于 `docs/evidence/` 下的 `.webp`/`.png` 截图；凡非 `不涉及 UI` 的里程碑切片（`M1.*–M9.*`）在 `状态` 标为 `通过` / `可人工验收` 时，第 6 列不得为 `待真机审核` / `待人工接管`，且 `docs/manual-acceptance/m<N>.md` 中对应切片所有非 `L4-ONLY` 行均须填有 `自动化用例 ID`。

## 4. R2 四拍节奏、Beat 1.5 与反内耗纪律

1. **编码前 Beat 1.5（5 分钟前置表 + 6 轴快检）**：
   - 先更新 `docs/manual-acceptance/m<N>.md` 补全切片验收项、`验证层`（仅 4 类纯人工主观/物理项可标 `L4-ONLY`）与 `自动化用例 ID`；
   - 对高风险跨层切片（M2.6 队列、M3.3 审批、M4.1 多仓 Worktree、M4.4 多窗）按需发起 1 次只读 Challenger 边界反例梳理；
   - 逐项核对 6 轴行为不变量，覆盖多轮 `N >= 2` 不覆写、`A -> B -> A` 纯只读切换与后台保留、`< 1 s` 中断与真实工具审批、持久化 == 实流 == 重启 MTP == `.jsonl`、打包 `omp-engine.exe` 与旧版 `cli.js` 一致性、0 孤儿 / 0 `~/.omp/` / `< 16 ms` 切换。
2. **阶段锁**：讨论方案、对齐需求或记录决策时严格停留在文档，未经确认不动 `crates/` 与 `runtime/`。
3. **同错即停与只复验受影响路径**：同一命令连续 2 次相同根因报错立刻停跑查根因；已通过且未受改动影响的用例不重复重跑。
