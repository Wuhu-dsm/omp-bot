# AGENTS.md

每次开工前核对基准分支 `dev4.0`（仅在落后远端时 `git pull --ff-only`）并记录 `$base = git rev-parse HEAD`；日常单线程小改动可直接在本分支或当前干净工作区修改，仅在并发任务或高风险改动时按需创建开发 worktree。

## 1. 项目结构

```text
omp-bot/
├─ Cargo.toml                      # Rust workspace: crates/supervisor, crates/protocol, crates/app (锁定 anomalyco/rune rev)
├─ package.json                    # Bun workspace/scripts: runtime/* -> vendor/oh-my-pi
├─ crates/
│  ├─ supervisor/                  # 进程生命周期、Worker 池、winsqlite3 MTP、ApprovalArbiter、LSP 上限、IPC（严禁依赖 rune* / procwatch）
│  ├─ protocol/                    # Plane A/B 线协议、8 类 RenderBlock、SwitchGate、<=512 KiB Blob 分块、SessionStartMeta
│  └─ app/                         # Rust + Rune UI 壳（WindowMap、El::virtual_rows、rune-kit、双平台原生 WebView 抽屉）
├─ runtime/
│  ├─ omp-compat/                  # 零改上游 OMP 兼容层（installGlobal 隔离、LSP 并发上限 2-3、GC/dispose 包装）
│  └─ omp-worker/                  # 双模 Bun Worker（Full Mode Worker + spawns:"" Batch Worktree Repo Worker）
├─ scripts/
│  ├─ setup.py                     # 跨机器一键拉取子模块、Bun/Cargo/Rune 依赖并编译原生 addon
│  ├─ gate.py                      # 全仓唯一门禁入口 (--fast / --pr / --milestone)
│  ├─ test_gate.py                 # 门禁脚本单测
│  └─ bench_4_0.py                 # 隔离 4.0 基准测试套件（多仓/Worktree/Hot-Cold/LSP/SQLite-MTP）
├─ docs/                           # 8 份扁平活文档 + evidence/ 真机 WebP 审核截图
├─ ui-reference/                   # Gitignored 本地视觉与交互原型资产（保持完整，严禁代码直接引用）
├─ vendor/oh-my-pi/                # 纯只读上游子模块（upstream/main 3766207235cff9469925705895436938820722e6, 19.8.14）
└─ .agents/
   ├─ agents/omp-bot-ui-qa.md      # 定制真机 UI 审核与全流程 E2E 子 Agent 定义
   └─ skills/
      ├─ omp-bot-cr/               # 仓库级代码评审技能
      └─ omp-bot-ui-qa/            # 真机 WebP 采集、12 维审核与全流程 E2E 资产（scripts/ + e2e/）
```

## 2. 全局红线

1. **桌面技术栈与最新 Rune 基线**：
   - 使用 **Rust + Rune**（对齐 `anomalyco/rune` `dev` HEAD `fe9b5cfd5409a32d66958d3ecad4645197ae2c75`，`#11932`，2026-12-23），优先复用 `rune-kit` / `rune-kit-core`（`markdown`、`syntax`、`mermaid`、`math`、`ansi-log`、`chart`、`code-editor`、`table`）、`El::virtual_items` / `El::virtual_rows`、`rune-edit`、`rune-headless`、`rune-url` 与 `procwatch`。
   - 全仓禁止 `wry`、`webview2-com`、`webview2-sys`、`webkit2gtk`、`tauri`、`cef`、`libcef`、`electron`；`crates/` 禁止网络/异步运行时 crate（`reqwest`、`hyper`、`ureq`、`tungstenite`、`tokio-tungstenite`、`tokio`）。
   - 仅 M2.4/M2.5 预览抽屉可在 `crates/app/src/webview.rs` 按平台加载系统原生 WebView（Windows Edge WebView2 / macOS `WKWebView` 骨架），细则见 [docs/decisions.md](docs/decisions.md)；继续禁 `AddHostObjectToScript`、`add_WebMessageReceived`、`PostWebMessage*`、`SetVirtualHostNameToFolderMapping`、`webview2loader.dll` 及 COM 槽位 `34/35/36/37/49/50`，保持零宿主 IPC 与零凭据暴露。界面使用简体中文，技术标识符保留原文。
2. **HTML + JS Prototype-First Gate（硬门禁）**：
   - **凡路线图中尚未确立对应视觉/交互设计的功能，开工前必须先用 HTML + JS 完成原型图与原型稿确认，实际代码再用 Rust 复刻，未确认原型前不得开工。**
   - `crates/app/src/` 中除基础骨架（`main.rs`、`lib.rs`、`webview.rs`、`shell.rs`）外，任何新增功能文件/模块必须映射到 [docs/ui-spec.md](docs/ui-spec.md) `## 原型状态矩阵（Prototype Gate）` 中状态为 `Signed` 或 `TextDecisionOnly` 的切片；`Draft` 与 `Unprototyped` 切片严禁提前编写 Rust 实现。
   - `crates/` 与 `runtime/` 代码严禁引用 `ui-reference/`，也不得在 `ui-reference/` 之外提交跟踪任何原型 HTML/JS 文件。验收时须以对应原型 HTML（源码及实时渲染视觉）为唯一基准，严禁将 `ui-reference/` 静态图片当作事实；禁止把复合组件降级为文字横条；桌面使用统一动效，不跟随系统减弱动效。
3. **架构边界（Single Native Process + Dual-Mode Zero-Edit Worker）**：
   - `crates/supervisor` 严禁依赖 `rune`、`rune-*` 或 `procwatch`，仅通过 trait / Local IPC 边界（`SupervisorFrontendBoundary`）与 `crates/app` 通信。
   - `crates/app` 与 `crates/protocol` 严禁依赖或加载 `rusqlite`、`sqlx`、`libsqlite3*` 或 `winsqlite3`；SQLite MTP 投影与 `< 16 ms` 读平面仅存在于 `crates/supervisor`（经 `libloading` 绑定系统 `winsqlite3.dll`）。
   - `runtime/omp-compat/` + `runtime/omp-worker/` 负责零改上游多会话隔离（`AgentLifecycleManager.installGlobal`、每会话唯一 `agentId` + `agentRegistry`、`bindProcessState: false`、`MCPManager.installGlobal` 且 Batch 模式不传 `localProtocolOptions`、每会话暂停与审批路由），并复用上游 `__omp_worker_daemon` 14 个模块。
   - `EditStore::close()` 不可逆：`Hot -> Cold-MTP` 必须完整执行 `await session.dispose()` + 清除引用 + 防抖 `Bun.gc(true)`；`Cold-MTP -> Hot` 必须通过 `createAgentSession(...)` 创建新实例。全局 LSP 并发上限通过 LRU 租约驱逐控制在 `2–3` 个。
4. **严格只读 `vendor/oh-my-pi/`**：
   - 子模块锁定 `upstream/main` `3766207235cff9469925705895436938820722e6`（`19.8.14`）。**严禁修改任何上游源码，严禁产生 ahead of `upstream/main` 的本地提交，严禁任何 `.patch` 文件，严禁调用 `runRpcMode` 或修改 `gen:rpc`。**
   - `pi_natives.win32-x64.node` 必须直接由 `bun --cwd=vendor/oh-my-pi run build:native` 构建并通过 `PI_NATIVES_DIR` 加载（`*.node` 与 `node_modules` 均在子模块 `.gitignore` 中，必须保持 `git -C vendor/oh-my-pi status --short` 为空）。
5. **预留 3 个零成本 Bot 接缝与归属隔离**：
   - 本阶段不实现 Bot，但必须保持 3 个零成本接缝：`crates/supervisor` 无 Rune 边界、`ApprovalArbiter`（携带 `(window, root_id, switch_seq, epoch, request_id, tool_call_id)` 与 `500 ms` 可见防误触，切根/移交/刷新后旧授权 fail-closed）、`SessionStartMeta { source, channel_id, thread_id, requester, policy_profile }`。
   - 所有测试与基准运行必须在临时隔离目录（`OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP`/`TMP`）中执行，严禁读写 `~/.omp/`。**唯一受控例外**：仅 `omp-bot-ui-qa` 显式传入 `-SeedAuthFrom` 跑真实模型真机 E2E 时，可将源库（连同 `-wal`/`-shm`）**只读拷贝**为临时目录内的 `auth.db` 并在退出销毁（零回写 `~/.omp/`；若含密文行会依赖 Windows 系统凭据保险库，详见 [SKILL.md](.agents/skills/omp-bot-ui-qa/SKILL.md)）；`scripts/gate.py`、`cargo test` 与 `scripts/bench_4_0.py` 继续绝对禁止触碰 `~/.omp/`。

## 3. 执行、门禁与防内耗纪律

- **三档唯一门禁**：`scripts/gate.py` 是全仓唯一门禁入口。日常改代码跑 `py -3 -X utf8 scripts/gate.py --fast` 与改动 crate 的 `cargo test --locked --offline`；切片合入前跑 `--pr`；里程碑收口跑 `--milestone`。
- **四层测试金字塔与防膨胀**：
  - 每个 crate 最多 1 个集成测试入口 `tests/suite/main.rs`；禁止新增 `prove_*.py`、`check_*.py`、`verify_*.py` 或 `experiments/`；顶层脚本仅允许 `scripts/setup.py`、`scripts/gate.py`、`scripts/test_gate.py`、`scripts/bench_4_0.py`。
  - 全仓真实无模型 `fn l3_*` 冒烟硬封顶 `<= 3` 条；生产源码单文件 `> 500` 行告警、`> 800` 行阻断。
- **离屏与真机边界（L3.5 受控真窗 + L4 用户终验）**：
  - 日常回归仍以 L1/L2 离屏与无头验证为主，普通开发 Agent 与 `omp-bot-cr` **禁止启动可见窗口**。
  - **涉及可见前端 UI 的切片**合入前须由专职子 Agent `omp-bot-ui-qa` 执行 L3.5 真机 WebP 截图、全流程 E2E、12 维非像素级审核与 Clean 返工闭环（单一权威源见 [.agents/skills/omp-bot-ui-qa/SKILL.md](.agents/skills/omp-bot-ui-qa/SKILL.md) / [.agents/agents/omp-bot-ui-qa.md](.agents/agents/omp-bot-ui-qa.md)）；返工上限 2 轮（同缺陷 2 次无改善提前熔断交人审）。
  - **无可见 UI 变更的需求**（如纯底座 `M0.*`、后端/协议/Worker/脚本/文档变更）**直接跳过 L3.5**，在 `docs/acceptance.md` 标为 `不涉及 UI`。
  - **L4 用户终验**（真实中文 IME 组合中切窗、跨显示器 DPI 拖曳、高刷流畅度主观观感、系统托盘与通知体验）仍留给用户本人并标记待验；**每个切片合入或交付验收前须在 [docs/manual-acceptance/](docs/manual-acceptance/README.md) 对应里程碑文件 `m<N>.md` 中维护一张独立人工验收表**（并在 [docs/acceptance.md](docs/acceptance.md) 挂链）。
- **真实测量纪律（无估算数据）**：禁止用估算、插值或 post-`Bun.gc(true)` 瞬时波谷冒充稳态物理内存；Windows 内存必须分列报告 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`（`Win32_PerfRawData_PerfProc_Process` + `procwatch`），基准统一由 `scripts/bench_4_0.py` 在隔离目录实测产生。
- **同错即停**：未做基于假设的有效修改前，同一命令连续 2 次相同根因报错立刻停跑查根因。
- **提交与合入前**：核对 `git status --short`、`git diff --name-status $base`、`git diff --check $base`，跑 `py -3 -X utf8 scripts/gate.py --pr` 并对照 [.agents/skills/omp-bot-cr/SKILL.md](.agents/skills/omp-bot-cr/SKILL.md) 审查（涉及前端的切片须同步核查 `docs/acceptance.md` 的 WebP 真机截图、`UI 审核通过（Clean）` 或返工熔断移交状态）；全部通过后再合入本地 `dev4.0`。汇报须给出命令、预期、实测与增删行数，空项写「0」或「无」。
- **提效与防返工纪律**：
  - 按需创建 worktree（并发或高风险改动）时用 `py -3 -X utf8 scripts/setup.py --worktree <目录> --branch <分支>` 一键就绪（含共享 `vendor/oh-my-pi`、`pi_natives` 与 4 条 `node_modules` 链接）；启动分钟级 L3.5 真机采集或打包前先过 3 秒预检（依赖链接完整 + `.env.local` 或未过期鉴权）。
  - CR 坚持 `diff-first`，跳过 `scripts/gate.py --fast` 已覆盖的机械检查并按改动规模选模型；无依赖的 CR、跨模型审计与打包准备应并行派发。
  - 收工前一次性跑完目标产物的端到端最小验真（如打包脚本内置的外部 `cwd` `probe_auth` + `open_session` + `evict_cold` + `shutdown`）；日常小切片免跑双轮跨模型审计，留给里程碑收口或高风险底座变更。

## 4. 按需文档

| 场景 | 文档 |
| --- | --- |
| 里程碑路线图、4.0 切片与原型闸门 | [docs/roadmap.md](docs/roadmap.md) |
| 4.0 架构拓扑、内存/LSP/MTP 治理与 3 Bot 接缝 | [docs/architecture.md](docs/architecture.md) |
| 4.0 技术选型、API 实证与基准实测数据 | [docs/tech-selection.md](docs/tech-selection.md) |
| 已拍板产品/UI/WebView2 决策与 4.0 架构裁决 | [docs/decisions.md](docs/decisions.md) |
| `ui-reference/` 对齐矩阵、交互状态、组件化与原型门禁 | [docs/ui-spec.md](docs/ui-spec.md) |
| M0–M9 功能验收总表与 F01–F17 用例 | [docs/acceptance.md](docs/acceptance.md) |
| 各切片 L4 人工验收表索引与模板 | [docs/manual-acceptance/README.md](docs/manual-acceptance/README.md) |
| 四层测试金字塔、门禁规则与 L4 手测清单 | [docs/testing.md](docs/testing.md) |
| `vendor/oh-my-pi` 只读锁版本台账（零上游改动） | [docs/fork-ledger.md](docs/fork-ledger.md) |
| 代码评审红线（提交与合入前必跑） | [.agents/skills/omp-bot-cr/SKILL.md](.agents/skills/omp-bot-cr/SKILL.md) |
| 真机 WebP 截图、全流程 E2E 与 12 维 UI 审核 | [.agents/skills/omp-bot-ui-qa/SKILL.md](.agents/skills/omp-bot-ui-qa/SKILL.md) · [.agents/agents/omp-bot-ui-qa.md](.agents/agents/omp-bot-ui-qa.md) |
