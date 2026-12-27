# omp-bot 4.0

基于 **Rust + Rune** 与纯只读 **`vendor/oh-my-pi`** 的原生 Windows 多仓库 / 多 Worktree 桌面智能体工作台。

## 架构概览

- **原生 Rust 单进程 Dual-Plane 底座**：
  - `crates/protocol/`：Plane A/B 与 Read/Command/Notification 双平面 DTO、8 类稳定 `RenderBlock` 投影、`SwitchGate`（前端窗口焦点与 500 ms 审批防误触令牌）、`<= 512 KiB` Blob 分块及零成本 Bot 会话元数据 `SessionStartMeta`。
  - `crates/supervisor/`：纯 `std::thread` Dual-Plane Actor 引擎（`ReadView` + `CommandSink` + `SessionActorMap` + `SessionOpQueue`）、`(worker_id, incarnation, seq)` 围栏、Win32 `winsqlite3.dll` RO/RW 双连接 MTP（`< 16 ms` 纯只读切换）+ `jsonl_sync` 增量扫尾、`SessionActor` 归属 `ApprovalArbiter`、Worker 池调度、`IdleReaper`（空闲探针 20 s 自动退回 `宿主 待机`）与全局 `2–3` 并发 LSP 租约淘汰。**严格零 `rune` / `rune-*` / `procwatch` / `tokio` 依赖**，为未来 Bot 接入保留纯粹边界。
  - `crates/app/`：Rust + Rune 原生桌面 UI 壳层（纯观察者 + 命令派发者，UI 主线程零阻塞），`El::virtual_rows` 虚拟滚动、`rune-kit` 富内容渲染、`rune-edit` 编辑器、`a11y-tree` / `accessibility`（以及 L3.5a 专用 opt-in `qa-tooling`）、`procwatch` 监控与双平台原生 WebView 抽屉（`crates/app/src/webview.rs`）。
- **零修改双模 Bun 运行时**：
  - `runtime/omp-compat/`：外置全局门面作用域隔离（`AgentLifecycle` / `AgentRegistry` / `MCPManager`）、`Hot`/`Cold-MTP` 生命周期与 `stripHeavySessionOptions()` 释放、LSP 并发上限、异步租约探测与 8 类 `RenderBlock` 投影。
  - `runtime/omp-worker/`：`FullRepo` 与 `BatchWorktree`（`spawns: ""` 单进程托管 `10+` 并行 Worktree）双模 Worker，提供 `live_delta` / `entry_committed` 双层流式事件、`requestId` 幂等去重、`evictColdWithStatus` 忙碌守卫与 `hasUI` 门控 `extensionRunner.initialize`，并复用上游 `__omp_worker_daemon` 14 个共享模块。
- **纯只读上游核心**：`vendor/oh-my-pi/` 锁定于 `upstream/main` `3766207235cff9469925705895436938820722e6`（`19.8.14`），**0 修改文件、0 补丁**。

## 核心文档索引

| 文档 | 说明 |
| --- | --- |
| [技术架构](docs/architecture.md) | 4.0 Dual-Plane 拓扑、Read/Command 平面、多仓库/Worktree/Hot-Cold/LSP 治理与 3 处 Bot 接缝 |
| [技术选型](docs/tech-selection.md) | Rust + Rune 底座选型、OMP 公开 API 验证清单与 4.0 隔离基准实测结果 |
| [用户决策](docs/decisions.md) | 4.0 架构治理裁决、Dual-Plane 重构决议、双平台原生 WebView 边界与排除清单 |
| [路线图](docs/roadmap.md) | M0–M9 4.0 里程碑规划、Stage 0–4 演进顺序与 HTML + JS 原型先行门禁 |
| [功能验收表](docs/acceptance.md) | M0–M9 切片验收条件、F01–F17 用例与 L3.5 真机 WebP 截图/UI 审核状态 |
| [验收规格索引](docs/manual-acceptance/README.md) | 行为预期、验证层、用例 ID 与 L4 人工项 |
| [UI 规格](docs/ui-spec.md) | `ui-reference/` 对齐、Prototype Gate 状态矩阵、显式交互态规范与 Rune 组件映射 |
| [测试规格与门禁](docs/testing.md) | L1/L2/L2.5/L3/L3.5a/L3.5b/L4 验证体系、`scripts/gate.py` 门禁与 6 轴不变量 |
| [Fork 台账](docs/fork-ledger.md) | `vendor/oh-my-pi` 纯只读锁定记录与外部兼容层架构说明 |
| `ui-reference/index.html` | 本地已忽略的视觉与交互参考资产总入口（详见 `ui-reference/README.md`） |

## 对话与输入

按 `F1` 查看快捷键。`Enter` 发送，`Shift+Enter` 换行。`Ctrl+R` 查找已发提示，`Esc` 回到原草稿。要在当前对话里找一段回复，用 `Alt+/` 搜索，`Tab` 切范围，`Ctrl+Enter` 留在命中位置。

| 想做什么 | 操作 |
| --- | --- |
| 选命令或引用 | 输入 `/` 查看命令。输入 `@` 后用 `Tab`、`Shift+Tab` 在文件、模型、会话、Git、集成、SSH 和密钥之间切换。 |
| 选择模型 | `^` 指定本轮模型，`Shift+←/→` 调整思考等级。`Alt+P` 打开会话模型面板，确认后生效。 |
| 采纳预测 | 行末按 `→` 或 `Tab` 采纳，`Esc` 取消。整句预测默认关闭，`/predict on` 开启后会额外调用模型，`/predict off` 关闭。 |
| 带上长文或图片 | 粘贴长文后点编号查看或编辑，满 1000 行转成 `local://` 引用。普通粘贴会提示保护疑似密钥，`Ctrl+Shift+V` 按原文粘贴，会跳过保护提示。图片单张上限 20 MiB。 |
| 阅读链接 | `Alt+O` 显示链接提示。点击链接打开右侧抽屉，Windows 网页预览需要系统 WebView2 运行时。 |
| 回复中补充消息 | 在待发队列里编辑、撤回或提前发送。`/usage` 直接打开用量。可以重试时按 `F5` 或 `Alt+R`。 |
| 独立追问 | 输入 `/btw 问题` 或 `? 问题` 发起侧问。便笺留在本地，选中回答并确认注入后才会写入主线。 |

具体边界和测试入口见 [M2 行为规格](docs/manual-acceptance/m2.md)。

## 常用开发与验证命令

### 1. 新机器一键拉取依赖与编译 Native 插件

```powershell
# 自动同步 vendor/oh-my-pi 只读子模块、安装 Bun 依赖、编译 pi_natives.*.node、
# 拉取锁定版本的 anomalyco/rune 与 Cargo 依赖至本地缓存，并运行快速门禁校验
py -3 -X utf8 scripts/setup.py

# 仅检查环境就绪状态（不改动文件）
py -3 -X utf8 scripts/setup.py --check

# 若处于离线环境且本机已有 Rune 检出，可生成本地忽略的 .cargo/config.toml 覆盖：
# py -3 -X utf8 scripts/setup.py --rune-path <本地 rune 目录>
```

> 严格禁止修改 `vendor/oh-my-pi/` 内任何源码文件；`git -C vendor/oh-my-pi status --short` 必须始终为空。`Cargo` 缓存就绪后，`scripts/gate.py --pr` 与 `cargo test --locked --offline` 可在主仓库与所有 `git worktree` 中完全离线运行。

### 2. 运行门禁（唯一验证入口）

```powershell
# 提交前快速静态门禁（含 Fork 只读锁、依赖黑名单、原型先行门禁、验收表一致性、链接检查）
py -3 -X utf8 scripts/gate.py --fast

# PR 级门禁（--fast + test_gate.py + omp-compat/omp-worker check:types & bun test + Rust L1/L2/L2.5 离线全测）
py -3 -X utf8 scripts/gate.py --pr

# 里程碑包含 PR、L3 和隔离 A–D 基准。加 --skip-bench 仍跑 PR 和 L3，只能作为部分复验。
py -3 -X utf8 scripts/gate.py --milestone
```

### 3. 运行 4.0 隔离基准与便携打包

```powershell
# 4.0 隔离基准测试
py -3 -X utf8 scripts/bench_4_0.py

# 默认把拆分的 ESM 模块和预编译字节码嵌入 omp-engine.exe，自动运行 Loopback SSE 自检
$build = "catboy-bytecode-$(Get-Date -Format yyyyMMdd-HHmmss)"
bun --no-env-file run package:portable -- --name $build

# 可选，用同一 release 客户端生成旧 JS 对照包，再测两个包的实际 Worker
bun --no-env-file run package:portable -- --name "$build-js" --worker-format js --no-auth --skip-build --skip-zip
py -3 -X utf8 scripts/bench_4_0.py --portable "dist/$build" --compare "dist/$build-js" --report "dist/$build.json"
```

解压到新目录后运行 `Catboy.cmd`。构建脚本按现有规则从 `.env.local` 等来源读取本地凭据，优先使用 `kimi-code/k3.2-flash`。**含凭据的包在 `data/agent/auth.db` 中保存明文密钥，仅限本人使用。** 对外分发请加 `--no-auth` 单独构建。打包时使用独立名称以免替换同名目录内的数据。测试方法见[便携包实测](docs/testing.md#便携包实测)。

## 隔离环境变量（严禁触碰 `~/.omp/`）

桌面运行、测试与基准验证均通过独立目录环境变量完全隔离，绝不读写或拷贝宿主机 `~/.omp/`：

| 变量名 | 用途 |
| --- | --- |
| `OMP_BOT_HOME` | 隔离应用配置、MTP 数据库、运行日志（`logs/worker.log`）与临时状态根目录 |
| `PI_CODING_AGENT_DIR` | 隔离 OMP Agent 运行态配置、`models.yml` 与认证文件目录 |
| `OMP_DAEMON_DIR` | 隔离上游 `__omp_worker_daemon` 管道/套接字与共享模块状态 |
| `OMP_DAEMON_TCP` | 可选 Daemon TCP 监听地址（默认走隔离命名管道） |
| `PI_NATIVES_DIR` | 指向由 `vendor/oh-my-pi` 编译出的 `pi_natives.win32-x64.node` 目录 |
