# omp-bot

**面向 OMP（Oh My Pi）会话的本地桌面开发工作台。** 项目目标是让开发者在同一个窗口里发起任务、审批工具调用、审查代码变化并验证结果。

[快速开始](#快速开始) · [技术分层](#技术分层) · [实现指南](./docs/architecture.md) · [开发路线图](./docs/roadmap.md) · [参与开发](#参与开发)

> **开发阶段：S1-M2 已完成。** Windows x64 可从源码启动桌面工作台。尚未提供安装包。[桌面实景与验收记录](./docs/codespec/changes/archives/2026-12-15-s1-m2-workbench/validation.md)

## 现在能做什么

- **在桌面运行 OMP 会话**：选择项目或已有工作树，发送提示、插话、追问或中止。切换会话后各自保留草稿和待答请求。支持深浅主题、工具回执、长结果分段查看和用量明细。
- **核对再写入**：保留本地 `read`、`grep`、`glob`、`ask`，另提供 `workspace_write`、`workspace_delete`、`workspace_task`。主助手和子任务每次写删都需单次批准，按用户轮次保存改动前后原始字节。现阶段不提供撤回或分叉界面。
- **与终端分开保存历史**：复用个人 OMP 配置，桌面会话写入独立目录。遇到不兼容配置时先停止启动，避免自动改写配置。
- **按需启动执行进程**：读取历史、查询已保存的差异、等待提醒时无需常驻 Bun Worker。到期后由控制面唤醒对应会话。
- **处理断线和崩溃**：客户端可从事件游标续接；操作发出后若无法确认结果，会保留为“结果未知”，不自动重发。

例如，三条提醒同时到期，执行第二条时进程中断：第一条不会重复执行，第二条留待核对，第三条仍可继续。这个场景可以在下面的多进程测试中复现。

## 快速开始

### 1. 准备环境

| 环境 | 要求 |
|---|---|
| 操作系统 | 当前验证平台为 Windows x64，以下命令使用 PowerShell |
| 应用运行时 | Node.js 24、pnpm 11.13.1 |
| 执行运行时 | 独立的 Bun ≥ 1.4.4，已验证 1.4.5；需要 `bun.exe` 的绝对路径 |
| OMP SDK | 受管依赖树精确锁定 19.6.1，无需全局安装 OMP CLI，不跟随终端版本自动切换；[升级联验与例外放行](https://github.com/Wuhu-dsm/omp-bot/issues/1#issuecomment-7710737080) |

> **恢复旧会话前**：若删除了原聚合器模型并改用同名 `@host` 直连模型，请先恢复原配置，否则请求可能发往其他端点（[#2](https://github.com/Wuhu-dsm/omp-bot/issues/2)）。若账本没有模型身份且目录中存在 `x:low`、`x:low:high` 这类同名多层后缀，先核实原模型，避免误选（[#3](https://github.com/Wuhu-dsm/omp-bot/issues/3)）。

### 2. 安装两套依赖

在仓库根目录执行。将第一行替换为本机路径；新开终端后也要设置 `OMP_BOT_BUN`。根目录的 pnpm 安装**不会**安装 SDK。

```powershell
$env:OMP_BOT_BUN = 'D:\tools\bun-1.4.5\bun.exe'
& $env:OMP_BOT_BUN --version
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @omp-bot/desktop exec install-electron

Push-Location runtime/bun-worker
try {
    & $env:OMP_BOT_BUN install --frozen-lockfile --ignore-scripts
} finally {
    Pop-Location
}
```

### 3. 启动工作台

```powershell
pnpm desktop
```

在「新建会话」选择工作目录并发送提示。推理需要兼容的 OMP 配置和可用模型。若同一目录有其他会话正在执行，提交前会要求确认。关窗后应用留在托盘，从托盘退出才会停止控制面和写者。

工作区写入要求支持事务的 Windows x64 本地固定 NTFS 卷，单份镜像上限 16 MiB。路径或基线变化、撤权、镜像超限或系统不能提供保护时拒绝写入，不降级为普通文件覆盖。

没有配置模型时，运行 `pnpm test:desktop`。它在隔离目录启动真实 Electron、控制面、SQLite 和受管 SDK，只替换模型流，**不需要密钥，也不验证外网推理**。截图保存在 `attachments/m2/`。要核对原生对话框，运行 `pnpm test:desktop --native`，在测试文件 `待核对.txt` 的窗口中选择「保留未知」。

提交改动前运行完整检查：

```powershell
pnpm verify
```

## 技术分层

[![omp-bot 分层架构：本机宿主和客户端、Node 控制面、按会话启动的 Bun Worker、SQLite 账本与独立会话文件](./docs/assets/runtime-layers.svg)](./docs/assets/runtime-layers.svg)

[查看原尺寸分层图](./docs/assets/runtime-layers.svg) · [跟踪一次提示的执行路径](./docs/architecture.md#一次提示的执行路径) · [查看数据与写入权](./docs/architecture.md#数据与写入权) · [了解故障恢复](./docs/architecture.md#故障与恢复)

### 仓库导航

| 目录 | 从这里开始 |
|---|---|
| [packages/daemon](./packages/daemon/src) | Node 控制面：回环服务、会话调度、租约和 SQLite 账本 |
| [packages/worker](./packages/worker/src) | Bun 执行层：共享配置预检、SDK 适配、会话存储和事件投影 |
| [packages/contracts](./packages/contracts/src) | 客户端、控制面和 Worker 共用的消息类型与校验器 |
| [runtime/bun-worker](./runtime/bun-worker) | 独立的 SDK 清单、锁文件和解析配置 |
| [apps/desktop](./apps/desktop) · [apps/web](./apps/web) | Electron 主进程、沙箱 Preload、托盘与 React 工作台 |
| [scripts](./scripts) | 架构边界检查、编译隔离用例和运行时探针 |

## 开发命令

| 命令 | 用途 |
|---|---|
| `pnpm build:desktop` | 构建渲染端、宿主、沙箱桥及控制面入口 |
| `pnpm desktop` | 构建并启动桌面工作台 |
| `pnpm test:desktop` | 构建并运行隔离桌面场景和故障恢复验收 |
| `pnpm verify` | 依次执行下列四项检查 |
| `pnpm check:boundaries` | 检查包依赖、SDK 版本、Preload 隔离、源码行数和契约注释 |
| `pnpm lint` | Biome 格式与代码质量检查 |
| `pnpm typecheck` | 六套生产配置和一套测试配置的 TypeScript 严格检查 |
| `pnpm test` | 运行 Vitest 单元测试及真实进程集成测试 |
| `pnpm probe:memory` | 单独测量 Windows 下源码与预打包、`--smol`、空闲 GC 对内存的影响 |
| `pnpm probe:upgrade` | 对比 19.6.0 → 19.6.1 的导出、离线续接和旧缓存拒绝；默认从 Git 提交 `f9ca5cf` 取旧清单和锁并临时冻结安装。浅克隆或离线时用 `OMP_BOT_PROBE_DIR` 指向已安装 19.6.0 的独立运行时目录 |

## 常见问题

**为什么 `pnpm daemon` 不能直接打开工作台？** 这是供本机宿主拉起的进程入口。它需要私有管道或 Node IPC 传递会话、地址和临时令牌，不是交互式终端。开发接入请看[接入协议](./docs/architecture.md#接入协议)，不要把握手内容输出到日志。

**找不到 SDK 或提示 Bun 版本不兼容？** 确认当前终端的 `OMP_BOT_BUN` 是正确版本的绝对路径，并使用同一可执行文件在 `runtime/bun-worker` 下完成冻结安装。项目不会自动回退到系统 Bun。

**会改动终端的 OMP 数据吗？** 桌面数据默认位于 `~/.omp-bot/`，不会把桌面历史写进 `~/.omp/agent/sessions/`。SDK 仍共用个人配置、认证、自定义会话路径登记和媒体目录。不要用外部命令同时移动或改写正在使用的桌面会话。

## 参与开发

日常集成分支为 `dev`，稳定分支为 `main`。提交问题时请附平台、Node 与 Bun 版本、复现步骤和脱敏后的错误信息，不要附带令牌、密钥、个人配置或完整会话。

- **理解产品**：[领域术语](./docs/CONTEXT.md) · [工作台边界与原型决策](./docs/s1-workbench-boundaries.md) · [路线图](./docs/roadmap.md)
- **理解实现**：[技术架构与实现](./docs/architecture.md) · [核心技术选型](./docs/adr/0001-core-tech-stack.md) · [系统上下文](./docs/codespec/service_context.md) · [M1 验收记录](./docs/codespec/changes/archives/2026-12-14-s1-m1-managed-runtime/validation.md)
- **准备变更**：[项目工作流](./AGENTS.md) · [全量规格](./docs/codespec/specs/spec.md) · [全量设计](./docs/codespec/specs/design.md) · [编码规范](./docs/codespec/guidelines/coding.md) · [测试规范](./docs/codespec/guidelines/unittest.md)
