# AGENTS.md

每次开工前核对基准分支 `dev4.0`（仅在落后远端时 `git pull --ff-only`）并记录 `$base = git rev-parse HEAD`；日常单线程小改动可直接在本分支或当前干净工作区修改，仅在并发任务或高风险改动时按需创建开发 worktree。

## 1. 项目结构

```text
omp-bot/
├─ Cargo.toml                      # Rust workspace: crates/supervisor, crates/protocol, crates/app (锁定 anomalyco/rune rev)
├─ package.json                    # Bun workspace/scripts: runtime/* -> vendor/oh-my-pi
├─ crates/
│  ├─ supervisor/                  # 纯 std::thread Dual-Plane Actor、Worker 池、winsqlite3 RO/RW MTP、ApprovalArbiter、LSP 上限（严禁依赖 rune* / procwatch / tokio）
│  ├─ protocol/                    # Plane A/B 与 Read/Command/Notification DTO、8 类 RenderBlock、SwitchGate、<=512 KiB Blob 分块、SessionStartMeta
│  └─ app/                         # Rust + Rune UI 壳（WindowMap、El::virtual_rows、rune-kit、a11y-tree、opt-in qa-tooling、双平台原生 WebView 抽屉）
├─ runtime/
│  ├─ omp-compat/                  # 零改上游 OMP 兼容层（installGlobal 隔离、stripHeavySessionOptions、LSP 并发上限 2-3、GC/dispose 包装）
│  └─ omp-worker/                  # 双模 Bun Worker（Full Mode + BatchWorktree spawns:""；two-layer live_delta / entry_committed、hasUI extensionRunner、requestId 幂等）
├─ scripts/
│  ├─ setup.py                     # 跨机器一键拉取子模块、Bun/Cargo/Rune 依赖并编译原生 addon
│  ├─ gate.py                      # 全仓唯一门禁入口 (--fast / --pr / --milestone [--skip-bench])
│  ├─ test_gate.py                 # 门禁脚本单测
│  ├─ bench_4_0.py                 # 隔离 4.0 基准测试套件（多仓/Worktree/Hot-Cold/LSP/SQLite-MTP）
│  └─ pack/                        # 便携打包与 Loopback SSE 自检（package_portable.py / loopback_verify.py / auth_inject.py）
├─ docs/                           # 8 份扁平活文档 + manual-acceptance/ + evidence/ 真机 WebP 审核截图
├─ ui-reference/                   # Gitignored 本地视觉与交互原型资产（保持完整，严禁代码直接引用）
├─ vendor/oh-my-pi/                # 纯只读上游子模块（upstream/main 3766207235cff9469925705895436938820722e6, 19.8.14）
└─ .agents/
   ├─ agents/omp-bot-ui-qa.md      # 定制真机 UI 审核与全流程 E2E 子 Agent（独立验真，禁改业务代码）
   └─ skills/
      ├─ omp-bot-cr/               # 仓库级代码评审技能（含 Mock Illusion Guard 与 6 轴扫描）
      └─ omp-bot-ui-qa/            # 双轨 L3.5a/L3.5b 采集、12 维审核与 E2E 资产（scripts/ui_probe.ps1 + inspect_socket.ps1 + e2e/）
```

## 2. 全局红线

1. **桌面技术栈与最新 Rune 基线**：
   - 使用 **Rust + Rune**（对齐 `anomalyco/rune` `dev` HEAD `fe9b5cfd5409a32d66958d3ecad4645197ae2c75`，`#11932`，2026-12-23），启用 `a11y-tree`、`accessibility` 与 L3.5a 专用 opt-in `qa-tooling`（`rune/tooling`，默认发版关闭）；优先复用 `rune-kit` / `rune-kit-core`（`markdown`、`syntax`、`mermaid`、`math`、`ansi-log`、`chart`、`code-editor`、`table`）、`El::virtual_items` / `El::virtual_rows`、`rune-edit`、`rune-headless`、`rune-url` 与 `procwatch`。
   - 全仓禁止 `wry`、`webview2-com`、`webview2-sys`、`webkit2gtk`、`tauri`、`cef`、`libcef`、`electron`；`crates/` 禁止网络/异步运行时 crate（`reqwest`、`hyper`、`ureq`、`tungstenite`、`tokio-tungstenite`、`tokio`）。
   - 仅 M2.4/M2.5 预览抽屉可在 `crates/app/src/webview.rs` 按平台加载系统原生 WebView（Windows Edge WebView2 / macOS `WKWebView` 骨架），细则见 [docs/decisions.md](docs/decisions.md)；继续禁 `AddHostObjectToScript`、`add_WebMessageReceived`、`PostWebMessage*`、`SetVirtualHostNameToFolderMapping`、`webview2loader.dll` 及 COM 槽位 `34/35/36/37/49/50`，保持零宿主 IPC 与零凭据暴露。界面使用简体中文，技术标识符保留原文。
2. **HTML + JS Prototype-First Gate（硬门禁）**：
   - **凡路线图中尚未确立对应视觉/交互设计的功能，开工前必须先用 HTML + JS 完成原型图与原型稿确认，实际代码再用 Rust 复刻，未确认原型前不得开工。**
   - `crates/app/src/` 中除基础骨架（`main.rs`、`lib.rs`、`webview.rs`、`shell.rs`）外，任何新增功能文件/模块必须映射到 [docs/ui-spec.md](docs/ui-spec.md) `## 原型状态矩阵（Prototype Gate）` 中状态为 `Signed` 或 `TextDecisionOnly` 的切片（`crates/app/src/shell/*` 子模块归属 `00 Brand Shell`）；`Draft` 与 `Unprototyped` 切片严禁提前编写 Rust 实现。
   - `crates/` 与 `runtime/` 代码严禁引用 `ui-reference/`，也不得在 `ui-reference/` 之外提交跟踪任何原型 HTML/JS 文件。验收时须以对应原型 HTML（源码及实时渲染视觉）为唯一基准，严禁将 `ui-reference/` 静态图片当作事实；禁止把复合组件降级为文字横条；桌面使用统一动效，不跟随系统减弱动效。
3. **架构边界（Single Native Process + Dual-Plane Supervisor + Dual-Mode Zero-Edit Worker）**：
   - `crates/supervisor` 严禁依赖 `rune`、`rune-*`、`procwatch` 或 `tokio`，仅通过 Read/Command 双平面 trait（`ReadView` + `CommandSink` + `SupervisorFrontendBoundary`）与 `crates/app` 通信；切会话 100% 纯只读（`0` SQLite 写入、`0` 锁变动、`0` Bun Worker 唤醒）。
   - `crates/app` 与 `crates/protocol` 严禁依赖或加载 `rusqlite`、`sqlx`、`libsqlite3*` 或 `winsqlite3`；SQLite MTP RO/RW 双连接与 `< 16 ms` 读平面仅存在于 `crates/supervisor`（经 `libloading` 绑定系统 `winsqlite3.dll`），支持 `jsonl_sync` 纯 Rust `.jsonl` 尾行叠加同步与 `IdleReaper`（空闲探针 Worker `20 s` 自动退出回 `宿主 待机`）。
   - `runtime/omp-compat/` + `runtime/omp-worker/` 负责零改上游多会话隔离（`AgentLifecycleManager.installGlobal`、每会话唯一 `agentId` + `agentRegistry`、`bindProcessState: false`、`MCPManager.installGlobal` 且 Batch 模式不传 `localProtocolOptions`、每会话暂停与审批路由、`hasUI` 门控 `extensionRunner.initialize`），并复用上游 `__omp_worker_daemon` 14 个模块；宿主机注入 `(worker_id, incarnation, seq)` 围栏拦截僵尸 Worker 事件。
   - `EditStore::close()` 不可逆：`Hot -> Cold-MTP` 必须检查忙碌态（`evictColdWithStatus`）并执行 `await session.dispose()` + `stripHeavySessionOptions()` + 防抖 `Bun.gc(true)`；`Cold-MTP -> Hot` 必须通过 `createAgentSession(...)` 创建新实例。全局 LSP 并发上限通过 LRU 租约驱逐控制在 `2–3` 个。
4. **严格只读 `vendor/oh-my-pi/`**：
   - 子模块锁定 `upstream/main` `3766207235cff9469925705895436938820722e6`（`19.8.14`）。**严禁修改任何上游源码，严禁产生 ahead of `upstream/main` 的本地提交，严禁任何 `.patch` 文件，严禁调用 `runRpcMode` 或修改 `gen:rpc`。**
   - `pi_natives.win32-x64.node` 必须直接由 `bun --cwd=vendor/oh-my-pi run build:native` 构建并通过 `PI_NATIVES_DIR` 加载（`*.node` 与 `node_modules` 均在子模块 `.gitignore` 中，必须保持 `git -C vendor/oh-my-pi status --short` 为空）。
5. **预留 3 个零成本 Bot 接缝与归属隔离**：
   - 本阶段不实现 Bot，但必须保持 3 个零成本接缝：`crates/supervisor` 无 Rune 边界、`ApprovalArbiter`（待决审批归属 `SessionActor`，携带 `(session_id, worker_incarnation, window/SwitchGate, request_id, tool_call_id)` 与切回重计 `500 ms` 可见防误触，仅断连/崩溃/关闭/超时 fail-closed）、`SessionStartMeta { source, channel_id, thread_id, requester, policy_profile }`。
   - 所有测试与基准运行必须在临时隔离目录（`OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP`/`TMP`）中执行，严禁读写 `~/.omp/` 与使用并发不安全的 `std::env::set_var`（统一经 `WorkerRuntimeConfig::extra_env` / `scrub_ambient_providers` 注入子进程）。**唯一受控例外**：仅 `omp-bot-ui-qa` 跑 L3.5b 真实模型真机冒烟且无 `.env.local` 时，显式传入 `-SeedAuthFrom` 可只读拷贝源库（连同 `-wal`/`-shm`）至临时目录 `auth.db` 并在退出销毁（零回写 `~/.omp/`；若含密文行会依赖 Windows 系统凭据保险库，详见 [SKILL.md](.agents/skills/omp-bot-ui-qa/SKILL.md)）；`scripts/gate.py`、`cargo test`、`scripts/bench_4_0.py` 与 L3.5a 绝对禁止触碰 `~/.omp/`。

## 3. 执行、门禁与防内耗纪律

- **R2 开发流（Beat 1.5 + 阶段锁 + 6 轴契约）**：
  - 编码任何切片前，须先在 [docs/manual-acceptance/](docs/manual-acceptance/README.md) 对应 `m<N>.md` 补齐 `验证层` 与 `自动化用例 ID` 两列，仅 4 类纯人工主观/物理项允许标 `L4-ONLY`（真实中文 IME 候选、跨屏 DPI 拖曳、高刷主观流畅度、托盘物理手感），其余 100% 绑定 `L1`/`L2`/`L2.5`/`L3.5a`/`L3.5b`；开工前过一遍 6 轴不变量（多轮不覆写、A→B→A 隔离、中断 <1s 与真实工具审批、持久化==实流==重启 MTP==`.jsonl`、打包 `cli.js` 一致、0 孤儿/0 `~/.omp/`/`< 16 ms`）。
  - 处于方案对齐/讨论/决策记录阶段时严格遵守**阶段锁**，仅更新文档，未拍板前不修改 `crates/` 或 `runtime/`。
- **三档唯一门禁**：`scripts/gate.py` 是全仓唯一门禁入口。日常改代码跑 `py -3 -X utf8 scripts/gate.py --fast`（`< 5 s`）与改动包单测；切片合入前跑 `--pr`（含 `test_gate.py`、`omp-compat` & `omp-worker` `check:types` + `bun test`、及含 `l25_*` 的 `cargo test --locked --offline -- --skip l3_`）；里程碑收口跑 `--milestone`（含 `l3_*` 与隔离基准 `scripts/bench_4_0.py`，可传 `--skip-bench` 仅复测 L3）。
- **测试金字塔与防膨胀**：
  - 每个 crate 最多 1 个集成测试入口 `tests/suite/main.rs`（可拆子模块）；禁止新增 `prove_*.py`、`check_*.py`、`verify_*.py` 或 `experiments/`；顶层脚本仅允许 `scripts/setup.py`、`scripts/gate.py`、`scripts/test_gate.py`、`scripts/bench_4_0.py`。
  - 全仓真实无模型 `fn l3_*` 冒烟硬封顶 `<= 3` 条；生产源码单文件 `> 500` 行告警、`> 800` 行阻断（目标 `< 500` 行）。
- **离屏与双轨真机边界（L3.5a + L3.5b + L4）**：
  - 普通开发 Agent 与 `omp-bot-cr` **禁止启动可见窗口**。
  - **涉及可见前端 UI 的切片**合入前须由独立只读/取证子 Agent `omp-bot-ui-qa`（**严禁直接修改 `crates/` 或 `runtime/` 业务代码**）执行 **L3.5a**（`--features qa-tooling` + `--inspect-socket` + Loopback SSE + SQL/stderr/SLA 断言 + 12 维 HTML 原型审视）与发包前 **L3.5b**（正式便携包 + `kimi-code/k3.2-flash` 冒烟），详见 [.agents/skills/omp-bot-ui-qa/SKILL.md](.agents/skills/omp-bot-ui-qa/SKILL.md)；返工上限 2 轮。无可见 UI 变更的需求在 `docs/acceptance.md` 标 `不涉及 UI`。
  - **L4 用户终验**仅覆盖 `m<N>.md` 中标 `L4-ONLY` 的真实人工项；便携包默认模型优先使用 `.env.local` 中的 `KIMI_API_KEY`（`kimi-code/k3.2-flash` > `xai-oauth/grok-4.6` > `xai/grok-4.6`），且 `package_portable.py` 必跑嵌入式 Loopback SSE 端到端自检。
- **真实测量纪律（无估算数据）**：禁止用估算、插值或 post-`Bun.gc(true)` 瞬时波谷冒充稳态物理内存；Windows 内存必须分列报告 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`（`Win32_PerfRawData_PerfProc_Process` + `procwatch`），基准统一由 `scripts/bench_4_0.py` 在隔离目录实测产生。
- **同错即停**：未做基于假设的有效修改前，同一命令连续 2 次相同根因报错立刻停跑查根因。
- **提交与合入前**：核对 `git status --short`、`git diff --name-status $base`、`git diff --check $base`，跑 `py -3 -X utf8 scripts/gate.py --pr` 并对照 [.agents/skills/omp-bot-cr/SKILL.md](.agents/skills/omp-bot-cr/SKILL.md) 审查（含 Mock Illusion Guard、6 轴不变量、L3.5a/b 证据与 `docs/acceptance.md` 一致性）；全部通过后再合入本地 `dev4.0`。

## 4. 按需文档

| 场景 | 文档 |
| --- | --- |
| 里程碑路线图、4.0 切片与原型闸门 | [docs/roadmap.md](docs/roadmap.md) |
| 4.0 架构拓扑、Dual-Plane 调度/MTP 与 3 Bot 接缝 | [docs/architecture.md](docs/architecture.md) |
| 4.0 技术选型、API 实证与基准实测数据 | [docs/tech-selection.md](docs/tech-selection.md) |
| 已拍板产品/UI/WebView2 决策与 4.0 架构裁决 | [docs/decisions.md](docs/decisions.md) |
| `ui-reference/` 对齐矩阵、交互状态、组件化与原型门禁 | [docs/ui-spec.md](docs/ui-spec.md) |
| M0–M9 功能验收总表与 F01–F17 用例 | [docs/acceptance.md](docs/acceptance.md) |
| 各切片 L4 人工验收表索引与模板 | [docs/manual-acceptance/README.md](docs/manual-acceptance/README.md) |
| 测试金字塔（L1/L2/L2.5/L3/L3.5a/L3.5b/L4）与门禁规则 | [docs/testing.md](docs/testing.md) |
| `vendor/oh-my-pi` 只读锁版本台账（零上游改动） | [docs/fork-ledger.md](docs/fork-ledger.md) |
| 代码评审红线（提交与合入前必跑） | [.agents/skills/omp-bot-cr/SKILL.md](.agents/skills/omp-bot-cr/SKILL.md) |
| 双轨真机 WebP 截图、E2E 与 12 维 UI 审核 | [.agents/skills/omp-bot-ui-qa/SKILL.md](.agents/skills/omp-bot-ui-qa/SKILL.md) · [.agents/agents/omp-bot-ui-qa.md](.agents/agents/omp-bot-ui-qa.md) |
