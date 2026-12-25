# 测试规格与门禁（omp-bot 4.0）

本制度在四层自动化金字塔（L1/L2/L3 + 阶段出口基准）之上衔接 L3.5 受控真窗 UI 审核与 L4 用户终验，同时通过可机检的静态门禁守住 Crate 边界、只读上游子模块、防膨胀及 HTML + JS 原型先行红线。

## 1. 测试分层与真机闭环（L1–L4）

1. **L1 纯逻辑与协议契约单测（毫秒级，全并发）**
   - Rust `cargo test --locked --offline`：
     - `crates/protocol`：8 类 `RenderBlock` 映射、Plane A/B 线协议、`SwitchGate` 单调版本与 `<= 512 KiB` Blob 分块、`SessionStartMeta` 可选字段。
     - `crates/supervisor`：`winsqlite3.dll` MTP 投影与 `< 16 ms` 切换查询、`ApprovalArbiter` 500 ms 可见防误触与切根 fail-closed、`WorkerPoolManager` 双模调度、`LspCapTracker` 全局 2–3 并发 LRU 驱逐。
     - `crates/app`：`WindowMap` 单调切根、隔离 `NoopWebViewHost` 边界与 `rune-url` 校验。
   - Bun `bun test` / `check:types`：`runtime/omp-compat/`（`installGlobal` 作用域隔离、`LspCap`、`RenderProjector`、`StorageLeases`）与 `runtime/omp-worker/`（Full Mode 与 `spawns: ""` Batch Worktree 模式）。
   - **只测行为不测实现**：通过公开接口喂真实输入，断言返回值、错误码、帧或状态变化；禁止为私有 helper 补水测，修 bug 优先向已有用例追加反例。
2. **L2 离屏 UI + 隔离回环旅程回归（秒级，并发）**
   - 使用 `rune-headless` 离屏能力 + 本地隔离回环 `SupervisorFrontendBoundary` 跑通交互、焦点、`El::virtual_rows` 滚动锚点、队列、取消与清理。
   - **单一夹具 + 单入口**：每个 crate（`crates/supervisor`、`crates/protocol`、`crates/app`）最多 **1 个**集成测试入口 `tests/suite/main.rs`，新场景向现有旅程追加断言，严禁另起新 E2E 脚本或 `prove_*.py`。
3. **L3 真实隔离 Worker + `vendor/oh-my-pi` + `winsqlite3` 冒烟（全仓硬封顶 `<= 3` 条）**
   - 以 `fn l3_*` 命名，仅保留 `<= 3` 条高价值跨进程冒烟：
     1. `l3_worker_handshake_and_render_blocks`：隔离目录启动 `runtime/omp-worker` + `vendor/oh-my-pi`，校验握手、8 类 `RenderBlock` 投影与 Blob 分块。
     2. `l3_multi_worktree_isolation_and_lsp_cap`：多 Worktree 隔离并发 + 全局 LSP 并发上限 + 退出后 0 孤儿进程、`~/.omp/` 零变动、临时 worktree 清理干净。
     3. `l3_hot_cold_mtp_dispose_and_rehydrate`：`Hot -> Cold-MTP`（`session.dispose()`）释放后经 `winsqlite3` MTP 快速切回并以全新 `createAgentSession` 恢复。
4. **阶段出口性能基准（`scripts/bench_4_0.py`）、L3.5 真机 UI 审核与 L4 用户终验**
   - 所有性能指标必须在隔离临时目录（`OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP`/`TMP` 全隔离，零碰 `~/.omp/`）下由真实 `bun` + 真实 `vendor/oh-my-pi`（`37662072` + 本仓构建的 `PI_NATIVES_DIR`）+ 真实 `crates/supervisor` `winsqlite3.dll` 实测产生，严禁估算数据。
   - Windows 物理内存必须通过 `Win32_PerfRawData_PerfProc_Process`（配对 `procwatch`）分列报告 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`，且静默采样本必须经过 `2,000 ms` 空闲稳定期，禁止将 `Bun.gc(true)` 瞬时波谷作为稳态内存。
   - **L3.5 真机全流程 E2E 与 UI 审核（`omp-bot-ui-qa` 专职）**：仅针对涉及可见前端 UI 的切片（无可见 UI 变更的需求标 `不涉及 UI` 并跳过）。全部执行细则、12 维清单、适用性分级、并行蜂群、2 轮返工熔断与 `auth.db` 隔离限制以 [.agents/skills/omp-bot-ui-qa/SKILL.md](../.agents/skills/omp-bot-ui-qa/SKILL.md) 为唯一权威源。
   - **L4 用户终验**（仅由用户本人完成）：中文 IME 实时组合中切会话、真实多窗不抢焦点与托盘迁移、跨显示器 DPI 拖曳、M2.5 WebView2 实际交互与关闭清理、高刷显示流式/排版主观观感。

## 2. 唯一门禁入口：`scripts/gate.py`

全仓 `scripts/` 顶层仅允许 `setup.py`、`gate.py`、`test_gate.py`、`bench_4_0.py`。严禁新增 `prove_*`、`check_*`、`verify_*`、`gate*` 脚本或 `experiments/`。

| 档位 | 何时执行 | 观测参考线（非报错线） | 内容 |
| --- | --- | ---: | --- |
| `--fast` | 每次改动 / 提交前 | `<= 5 s` | 静态不变量、Crate 边界、禁用库、WebView2 槽位、只读 `vendor/oh-my-pi` 锁、Prototype-First Gate、防膨胀与行数闸门、8 份核心文档链接（零编译） |
| `--pr` | 切片合入 `dev4.0` 前 | `<= 60 s` | `--fast` + `test_gate.py` + `runtime/omp-compat` & `runtime/omp-worker` `check:types` + `cargo test --locked --offline --manifest-path Cargo.toml -- --skip l3_` |
| `--milestone` | 里程碑收口 / 升级 OMP 或 Rune | `<= 10 min` | `--pr` + 全仓封顶 `<= 3` 条 `fn l3_*` 冒烟（`--require-l3` 可要求非零）+ 阶段出口真实基准 `scripts/bench_4_0.py` |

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
7. **8 份核心文档完整、本地链接有效与 UI 审核截图卡控**：`docs/roadmap.md`、`docs/architecture.md`、`docs/tech-selection.md`、`docs/decisions.md`、`docs/ui-spec.md`、`docs/acceptance.md`、`docs/testing.md`、`docs/fork-ledger.md` 必须齐全，所有本地 Markdown 链接必须指向真实文件或目录；`docs/acceptance.md` 第 6 列（`真机截图与 UI 审核`）凡以 `UI 审核通过` 开头，必须在该列内链接至少 1 张仓库内非忽略（`git ls-files --cached --others --exclude-standard`，合入前须 `git add` 跟踪）且位于 `docs/evidence/` 下的 `.webp`/`.png` 截图。

## 4. 三拍节奏与反内耗纪律

1. **Pre-M 三拍顺序**：Beat 1 对齐 `ui-reference/` 原型、决策与协议边界（未确认原型先过 HTML+JS 确认） -> Beat 2 冻结共享类型与失败反例 -> Beat 3 并行编码并回填验收表。
2. **同错即停**：未做基于假设的有效修改前，同一命令连续 2 次相同根因报错立刻停跑，缩小复现查根因。
3. **节点与阻塞汇报**：每到门禁边界或遇阻塞，区分「产品故障」「未执行」「待归档」，同时报「失败条目数」与「独立根因缺陷数」。
4. **只复验失败与影响路径**：已通过且未受改动影响的用例不重复重跑；同一候选不重复跑性能基准。
