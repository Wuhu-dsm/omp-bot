# omp-bot 4.0

基于 **Rust + Rune** 与纯只读 **`vendor/oh-my-pi`** 的原生 Windows 多仓库 / 多 Worktree 桌面智能体工作台。

## 架构概览

- **原生 Rust 单进程底座**：
  - `crates/protocol/`：Plane A/B 通信契约、8 类稳定 `RenderBlock` 投影、`SwitchGate` 五元输入归属校验、`<= 512 KiB` Blob 分块及零成本 Bot 会话启动元数据 `SessionStartMeta`。
  - `crates/supervisor/`：Worker 池调度（`FullRepo` / `BatchWorktree`）、基于 Win32 `winsqlite3.dll` 的 `< 16 ms` SQLite MTP 读平面、`ApprovalArbiter`（含 `500 ms` 可见防误触）与全局 `2–3` 并发 LSP 租约淘汰。**严格零 `rune` / `rune-*` / `procwatch` 依赖**，为未来 Bot 接入保留纯粹边界。
  - `crates/app/`：Rust + Rune 原生桌面 UI 壳层，`El::virtual_rows` 虚拟滚动、`rune-kit` 富内容渲染、`rune-edit` 编辑器、`procwatch` 监控，以及 M2.5 严格隔离的 Edge WebView2 外链抽屉边界（`crates/app/src/webview.rs`）。
- **零修改双模 Bun 运行时**：
  - `runtime/omp-compat/`：外置全局门面作用域隔离（`AgentLifecycle` / `AgentRegistry` / `MCPManager`）、`Hot`/`Cold-MTP` 生命周期与防抖 GC、LSP 并发上限、异步租约探测与 8 类 `RenderBlock` 投影。
  - `runtime/omp-worker/`：`FullRepo`（单活跃仓库独立进程）与 `BatchWorktree`（`spawns: ""` 单进程托管 `10+` 并行 Worktree）双模 Worker，并直接复用上游 `__omp_worker_daemon` 14 个共享模块。
- **纯只读上游核心**：`vendor/oh-my-pi/` 锁定于 `upstream/main` `3766207235cff9469925705895436938820722e6`（`19.8.14`），**0 修改文件、0 补丁**。

## 核心文档索引

| 文档 | 说明 |
| --- | --- |
| [技术架构](docs/architecture.md) | 4.0 进程拓扑、Plane A/B 读/写平面、多仓库/Worktree/Hot-Cold/LSP 治理与 3 处 Bot 接缝 |
| [技术选型](docs/tech-selection.md) | Rust + Rune 底座选型、OMP 公开 API 验证清单与 4.0 隔离基准实测结果 |
| [用户决策](docs/decisions.md) | 4.0 架构治理裁决、品牌动效规范、M2.5 WebView2 隔离边界与明确排除清单 |
| [路线图](docs/roadmap.md) | M0–M9 4.0 里程碑规划、Stage 0–4 演进顺序与 HTML + JS 原型先行门禁 |
| [功能验收表](docs/acceptance.md) | M0–M9 切片验收条件、F01–F17 用例与 L3.5 真机 WebP 截图/UI 审核状态 |
| [UI 规格](docs/ui-spec.md) | `ui-reference/` 对齐、Prototype Gate 状态矩阵、显式交互态规范与 Rune 组件映射 |
| [测试规格与门禁](docs/testing.md) | 四层测试金字塔、L3.5 `omp-bot-ui-qa` 真机全流程审核、`scripts/gate.py` 门禁与 L4 用户终验 |
| [Fork 台账](docs/fork-ledger.md) | `vendor/oh-my-pi` 纯只读锁定记录与外部兼容层架构说明 |
| `ui-reference/index.html` | 本地已忽略的视觉与交互参考资产总入口（详见 `ui-reference/README.md`） |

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
# 提交前快速静态门禁（含 Fork 只读锁、依赖黑名单、原型先行门禁、链接检查）
py -3 -X utf8 scripts/gate.py --fast

# PR 级门禁（--fast + test_gate.py + TS 类型检查 + Rust 离线单测）
py -3 -X utf8 scripts/gate.py --pr

# 里程碑收口门禁（--pr + L3 跨进程冒烟 + 真桌面端到端验收）
py -3 -X utf8 scripts/gate.py --milestone
```

### 3. 运行 4.0 隔离基准测试

```powershell
py -3 -X utf8 scripts/bench_4_0.py
```

## 隔离环境变量（严禁触碰 `~/.omp/`）

桌面运行、测试与基准验证均通过独立目录环境变量完全隔离，绝不读写或拷贝宿主机 `~/.omp/`：

| 变量名 | 用途 |
| --- | --- |
| `OMP_BOT_HOME` | 隔离应用配置、MTP 数据库与临时状态根目录 |
| `PI_CODING_AGENT_DIR` | 隔离 OMP Agent 运行态配置与会话目录 |
| `OMP_DAEMON_DIR` | 隔离上游 `__omp_worker_daemon` 管道/套接字与共享模块状态 |
| `OMP_DAEMON_TCP` | 可选 Daemon TCP 监听地址（默认走隔离命名管道） |
| `PI_NATIVES_DIR` | 指向由 `vendor/oh-my-pi` 编译出的 `pi_natives.win32-x64.node` 目录 |
