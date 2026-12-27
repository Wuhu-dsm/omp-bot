# 测试规格与门禁（omp-bot 4.0）

> [Pi Roam 性能测试清单](proposals/pi-roam/performance.md)和[本机对照实测](proposals/pi-roam/results.md)是改造评估附件，暂未变更本页门禁。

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
   - 使用 `rune-headless` + `LoopbackSupervisor` 仅验证**纯 UI 壳层微交互**（布局、窄窗 `640×480`、已确认场景与明暗切换、快捷键、IME 拦截），**禁止用 `LoopbackSupervisor` 替代跨层真实链路验证**。
   - **单一夹具 + 单入口**：每个 crate（`crates/supervisor`、`crates/protocol`、`crates/app`）最多 **1 个**集成测试入口 `tests/suite/main.rs`（可拆子模块如 `harness.rs` / `loopback_llm.rs` / `m1_ui.rs` / `m1_fullstack.rs`）。
3. **L2.5 全栈无头旅程（核心新增，接入 `--pr`）**
   - 使用 `OmpAppShell (rune-headless)` ↔ **真实 `SupervisorEngine`（`winsqlite3`）** ↔ **真实 `omp-worker --stdio`** ↔ **本地 `127.0.0.1` Loopback SSE**（如 `l25_m1_fullstack_journey`）。
   - 共享进程优先扩现有旅程。只有启动条件或故障边界不兼容才新增独立旅程。M1 在原 A 追问前查零 Worker，追问时查一次主请求携带 A 且无 B，再次重启对照用户和助手的顺序、ID、正文与 MTP、JSONL。工具结果内部行单列。另测冷启新会话和首条消息可见性。
   - 在 M1 同一条旅程复用已打开的 A、B 会话。M3.3 两次拒绝同一路径、一次授权、会话授权与后续免询均检查实际文件。M4.4 两个 Rune 窗口共享 Supervisor，核对独立草稿、旧审批、连续发送与排队 ID 重放。重启后让独立进程在 Windows 以不共享写入的方式打开 A 的 JSONL，拒绝接管时比对原文件字节，解除占用后经确认重开且不发送，手动续问核对文件路径、前缀、追加量和主请求次数。使用对应的[工具规格](manual-acceptance/m3.md)与[会话规格](manual-acceptance/m4.md)检查点。离屏操作不计入真窗签收。
   - `m2_fullstack::l25_m2_configured_steering` 让独立 Worker 读取 `steeringTarget: aside`。主流未结束时，打开概览无分流开关，`/usage` 就地处理，普通追问只发起一次侧问，主线无新增请求、排队项或追问记录。
   - `m2_fullstack::l25_m2_conversation` 需要单独的无自动重试配置、可控慢流、图片与侧问并行、可预期的 400 响应和万条冷历史。依次核对主动补全、确认注入、队列重建、手动重试、分支、预测开关、提前发送和超过 512 KiB 的正文往返。与 M1 共享 Rune 驱动和回环服务，独立检查完整通过记录。两种包都在空缓存下自检离线预测。保留未采纳的建议立即退出，检查非空的 `ngram.snapshot` 和反馈、租约日志。`test_js_predictor_resolves_bundled_native_offline` 在含中文和空格的独立目录用实际 Bun 禁止安装，核对构建标记解析到唯一的包内原生库。
4. **L3 真实隔离 Worker + `vendor/oh-my-pi` + `winsqlite3` 冒烟（全仓硬封顶 `<= 3` 条）**
   - 以 `fn l3_*` 命名，仅保留 `<= 3` 条高价值跨进程冒烟：
     1. `l3_worker_handshake_and_render_blocks`：隔离目录启动 `runtime/omp-worker` + `vendor/oh-my-pi`，校验握手、8 类 `RenderBlock` 投影与 Blob 分块。
     2. `l3_multi_worktree_isolation_and_lsp_cap`：多 Worktree 隔离并发 + 全局 LSP 并发上限 + 退出后 0 孤儿进程、子进程路径隔离、临时 worktree 清理干净。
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
| `--fast` | 开发与定位 | ≤5 s | 静态边界、只读上游、原型矩阵、文件与文档、规格及截图引用。无编译，不读旧的运行结果 |
| `--pr` | 切片合入 | ≤60 s | 含 fast、Python 单测、两个 Bun 包的类型检查和测试、离线 Rust L1/L2/L2.5。必须实际通过 `m1_fullstack::l25_m1_fullstack_journey`、M1 五个检查点、`m2_fullstack::l25_m2_conversation` 和 `m2_fullstack::l25_m2_configured_steering` |
| `--milestone` | 里程碑或升级 | ≤10 min | 含 PR、上列三条 L3 的实际通过记录和 A–D 基准。兼容旧参数 `--require-l3`。加 `--skip-bench` 仅覆盖 PR 和 L3，结果为 `partial` |

用 `--base $base` 对照开工提交，包含已提交、暂存、未暂存和未跟踪的产品文件。不传时以 `HEAD` 为准。当前变更中的新规格和修改行自动关联，复用原行时传 `--cases M1.2-09,M1.2-10`。纯重构可传 `--no-behavior "提取同一格式化函数"`。删除 Case 或减少验证层另需 `--case-reason "原因"`。说明和实际范围写在 `case_scope`，由 CR 对照原需求、行为分支及反例复核。并发任务在独立工作区做差异检查。

`--fast` 解析编号行，拒绝失效入口、错层、共享的裸测试名、空测试和明显的自比较。`--pr` 核对本轮 Python、Rust 通过记录和 Bun JUnit 的非零断言，具名检查点还要匹配隔离目录中的成功记录。`cases` 逐项列出 `passed` 和 `pending`。真窗、发包或更高档验证须在对应阶段另验，不计入源码的通过项。规格摘要 `spec_sha256` 变化将使旧结果失效。

每次门禁在 `target/gate/<运行 ID>/` 写 `summary.json` 与 `run.log`，遵循 `CARGO_TARGET_DIR`，也可用 `OMP_GATE_OUTPUT` 指定本次 D 盘输出根。每阶段打印开始、结果与耗时。故障先看终端末尾的失败阶段、最近成功阶段和日志。只对本轮实际运行作结论。Rust 关键检查点由断言后写入全新隔离目录，日志和模型正文不能代填。机器结果不改规格或正式验收状态。

M1 的 L2.5 与[真窗运行器](../.agents/skills/omp-bot-ui-qa/e2e/README.md)共用五个标识。`deny` 核对零副作用，`allow_once` 核对一次追加，`restore` 核对重启历史，`resume_same` 核对原 A 追问及二次重启，`new_after_restart` 核对重启后新建。两条轨道各自出结果。真窗按实际章节报告，机器运行成功不能替代视觉审核、正式包实模或 L4 签收。

M2 的 [L2.5 真实旅程](../crates/app/tests/suite/m2_fullstack.rs)和[真窗完整流程](../.agents/skills/omp-bot-ui-qa/e2e/m2_full_flow.json)分别记录独立的检查点。门禁要求 M1 完整旅程、M2 主旅程和配置分流三条 L2.5 旅程均有本轮通过记录。M2 真窗覆盖编辑伸缩与还焦、补全切域、附件反例、富内容、页面资源、排队与注入后的恢复，按[行为规格](manual-acceptance/m2.md)分别核对动作后的断言和最终清理。

候选标识包含 Git 提交及源码、未跟踪输入、锁文件和验证资产的摘要。QA 另记实际可执行文件和旅程，便携包包含其运行时。不同运行不得拼为一次成功，源码、QA 构建、包内 Worker 和正式包分开陈述。途中输入变化、漏跑、检查点缺失、日志异常和清理失败均不能判通过。指向其他构建的历史证据仅作对照。

### 便携包实测

Windows x64 在仓库根目录执行。先按 [README](../README.md) 生成默认包和 `--worker-format js` 对照包。测试读取包内程序与原生库，在临时目录生成独立配置、会话和本机 SSE 模型。不要把真实凭据复制到测试目录。可将 `TEMP`、`TMP`、`TMPDIR` 指向有足够空间的 D 盘目录。

```powershell
# $build 使用 README 生成包时的名称。用单包时去掉 --compare。
py -3 -X utf8 scripts/bench_4_0.py --portable "dist/$build" --compare "dist/$build-js" --repeats 12 --waves 3 --report "dist/$build.json"

# 针对包内 Worker 执行 M1、M2 主旅程和配置分流三条 L2.5 旅程
$env:OMP_TEST_PORTABLE_ROOT = (Resolve-Path "dist/$build").Path
try {
    cargo test --release --locked --offline -p omp-app --test suite l25_
} finally {
    Remove-Item Env:OMP_TEST_PORTABLE_ROOT
}
```

Windows x64 的 `omp-app` 为主线程预留 4 MiB 栈空间，`m2_windows_stack_for_restored_rich_transcript` 检查 PE 文件的栈预留和初始提交。开发和测试配置仅为 `wasmi` 开启二级优化，以遵守 Rune 的单公式超时。`m2_formula_finishes_without_user_input` 要求静置时完成排版并显示公式图像。

公式开销单独运行 `py -3 -X utf8 scripts/bench_4_0.py --portable "dist/$build" --suite math --waves 3 --report "dist/$build-math.json"`。每轮在同一离屏窗口依次显示相同正文的普通代码、公式、返回普通代码。公式完成后才开始静置，每阶段静置 3 秒后采样 3 次，按进程树分别报告 `WorkingSetPrivate`、`PrivateUsage` 和 `WorkingSet`。该项不混入 A–D，也不计入常规便携包对比。

用 `--suite conversation --waves 3` 补测 M2 万条对话。独立进程预写两份各 10,000 条、每条 5 个块的 MTP 历史。检查尾页 50 条、Alt+/ 加载首末记录、100 次中文输入及删除、120 次滚轮移动、20 次往返切换与全量重读。每次只读切换必须零命令、零 Worker。初次展开和第 5、10、15、20 轮均静置 3 秒，再取 3 个进程树样本。输入可能调用单词预测，放在全部只读测量之后，单独核对命令类型和退出状态。输入和滚轮仅计事件至 Rune 离屏帧完成的耗时，保留逐次原值，物理显示与实际帧间隔另验。

默认 `--suite all`，可按以下四种场景分别输出 JSON。无参数运行仍为 A–D 基准。两包对照会核对 `omp-app.exe` 和原生库 SHA-256，按轮交替启动顺序。调用方为同源 release 离屏程序 `crates/app/examples/portable_bench`，计时不含框架编译、模型公网和显示器合成。

| 场景 | 起止点与校验 |
| --- | --- |
| `interaction` | 全新配置启动 Rune、鉴权、首问、同工作区新建和冷恢复、跨工作区首问、热问、重启续问、停止与重发、延迟 300 ms 与 75 段流。记录 Enter 到主请求、首个正文元素与完成。A→B→A 验证内容、0 命令和 Worker 数不变。 |
| `parallel` | 1、4、10 个 FullRepo 会话各自冷启动，使用独立 root ID 和同一份空目录。所有 SSE 流同时保持打开，稳定 2 秒后采样。释放后再次采样，确认每条都落入对应会话，无重复主请求。 |
| `idle` | 仅鉴权的 Worker 在空闲时退出，分别记录退出前后内存。 |
| `cold` | 使用 `mtp_bench` 灌入 0、100、1,000 个只读历史会话，每会话 20 条记录。非空场景切换 100 次，验证正文与 0 Worker。 |

除公式套件外，以下四项补充测量需单独指定。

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
   - 解析 [docs/ui-spec.md](ui-spec.md) 的 `## 原型状态矩阵（Prototype Gate）`（`| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |`）：任何位于 `crates/app/src/` 的非基础文件/模块（`main.rs`、`lib.rs`、`webview.rs`、`shell.rs` 之外）必须仅映射到状态为 `Signed` 或 `TextDecisionOnly` 的切片；若映射到 `Draft`、`Unprototyped` 或未登记，或表中存在非法状态，`--fast` 直接失败。`参考资产` 列禁止引用 `.png`/`.webp`/`.jpg`/`.jpeg`/`.gif` 静态图片，`Signed` 行必须引用至少 1 个 `.html` 原型文件。
   - `crates/` 与 `runtime/` 代码禁止引用 `ui-reference/` 或 `prototypes/`，且 `ui-reference/` 与 `vendor/` 之外严禁跟踪原型 HTML/JS 文件。
4. **Crate 边界与依赖黑名单**：
   - `crates/supervisor/` 严禁在 `Cargo.toml`、`Cargo.lock`（`omp-supervisor` 依赖树）或 `crates/supervisor/src/` 生产源码中依赖/导入 `rune`、`rune-*` 或 `procwatch`。
   - `crates/app/` 与 `crates/protocol/` 严禁依赖或加载 `rusqlite`、`sqlx`、`libsqlite3*` 或 `winsqlite3`（SQLite MTP 专属 `crates/supervisor/`）。
   - 全仓禁止 `wry`、`webview2-com`、`webview2-sys`、`webkit2gtk`、`tauri`、`tauri-runtime-wry`、`cef`、`libcef`、`electron`；`crates/` 禁止 `reqwest`、`hyper`、`ureq`、`tungstenite`、`tokio-tungstenite`、`tokio`。
5. **M2.4/M2.5 原生 WebView 隔离**：`embeddedbrowserwebview.dll` 与 `webview.rs` 仅限 `crates/app/src/webview.rs`；全部 `crates/` 禁止 `AddHostObjectToScript`、`add_WebMessageReceived`、`PostWebMessageAsJson`、`PostWebMessageAsString`、`SetVirtualHostNameToFolderMapping`、`webview2loader.dll` 及 COM 槽位 `34/35/36/37/49/50`。
6. **防膨胀与文件行数闸门**：禁跨 crate `#[path = ".../src/..."]` 逃出所属 crate 目录；`crates/*/tests/*.rs` 须为空且 `tests/*/main.rs <= 1`；全仓 `fn l3_* <= 3`；生产代码文件 `> 500` 行告警、`> 800` 行阻断。
7. **规格与证据**。检查核心文档与本地链接。已建立的切片规格逐行检查编号归属和唯一性、验证层、非 L4 自动化用例 ID，兼容旧结果列。总表一行一个切片，UI 通过必须链接 `docs/evidence/` 下的受控截图并有对应规格。静态门禁只检查结构与引用，实际执行以当次运行结果为准。

## 4. 失败处理与复验

按[开发约定](../AGENTS.md)选择出口。隔离在启动前完成，子进程显式指定临时家目录、工作数据和缓存路径，保留工具链安装路径。检查配置及沙箱内的副作用，不遍历真实 `~/.omp/`，也不把这些检查称作系统文件访问审计。

首次异常保留动作、观察值、候选、最近成功点。区分产品不符、工具错误、环境阻塞、版本不符和缺证。先按单一假设验证最短路径与邻近回归。长编译先查进程、日志和已有超时。换命令、会话或工作区不重置同错计数。半次运行不可跨候选拼接，定向成功只覆盖实际路径。UI 复拍上限和权限见[独立 QA](../.agents/agents/omp-bot-ui-qa.md)。
