# M3-S3 技术与交互规格：交互式 Bash PTY、本机多标签终端与后台服务只读输出

> **状态**：**已完成验收（2026-12-18）**。全栈实现、OMP `19.7.1` 补丁（359/600 行，0 守护进程补丁、0 Rust）、360 项桌面与服务单测、离屏 Electron 全链路验收（实测 CLS = 0.002，含 6 张实景截图）与本地 `7863` 端口真实模型端到端验收均已通过。  
> **关联文档**：[M3 总技术规格](m3-orchestration-and-pty.md) · [M3 交付计划](../plans/m3-delivery.md) · [M3-S0 源码实证](../research/m3-s0-omp-1971-audit.md) · [双主题规范](ui-design-tokens.md)  
> **评审原型**：[M3-S3 独立交互原型](../../prototypes/m3-s3-review/index.html)（离线样例，含无头 Chrome 2x 双主题实景截图）  
> **补丁预算**：**~32–40 行极薄 TS 补丁**（仅 `src/tools/bash-interactive.ts` + `src/tools/bash.ts` 注入 `interactivePtyRunners` WeakMap，**0 行守护进程补丁、0 Rust**；累计补丁 ~353–361 / 600 行，远低于 430 行软上限）

---

## 1. 产品与交互契约（已获用户确认）

沿用工作台已定双主题 Token 与尺寸（顶栏 38px、底栏 26px、深色 `#070708` / 浅色 `#ffffff`、右侧分栏抽屉共享互斥与 `< 830px` 窄窗平滑覆盖、全简体中文、**零布局偏移 CLS = 0**）。

### 1.1 顶栏概览图标与常驻「终端」入口
1. **顶栏保持极简**：**不在顶栏新增独立终端按钮**；将顶栏既有「概览」按钮图标替换为**圆角方框内三条横线（第三条较短）**，概览卡片标题同步使用同一图标。
2. **概览常驻「终端」**：右侧 `SessionOverview` 在任意活跃会话（含空白会话、冷态历史会话）均可展开，顶部区域常驻 **`终端`** 入口（`SquareTerminal` 图标 + `终端` + 活跃本机终端数徽标）。
3. **连续新建语义**：每次点击概览里的「终端」或终端抽屉顶栏的 **`＋`** 按钮，都会在当前会话下**新建一个独立本机终端标签**（点三次即打开三个独立本机终端标签）；快捷键 `Ctrl/⌘ + `` ` 快速切换终端抽屉显隐（若尚无任何终端标签则自动新建首个本机终端）。

### 1.2 统一右侧终端抽屉（多标签顶栏）
纳入统一互斥体系 `WorkspaceDrawer = 'subagent' | 'jobs' | 'review' | 'plan' | 'terminal'`，支持放大通栏、`< 830px` 窄窗平滑覆盖与 `Escape` 焦点回位。顶栏为固定 `40px` 高度的横向多标签条（溢出平滑横滚并自动将当前标签滚入可视区，绝不裁切标签徽标与关闭按钮），统一承载三类标签：

| 标签类型 | 标识与入口 | 交互与能力 | 关闭标签 / 退出应用语义 |
|---|---|---|---|
| **本机自用终端**（`local`） | `>_ zsh` / `>_ pwsh`（后续编号 `zsh 2`、`zsh 3`），无额外徽标；点概览「终端」或顶栏 `＋` 新建 | `@xterm/xterm` + `@xterm/addon-fit` 全功能交互；**按会话隔离**，默认工作目录为当前会话 `cwd`（含 worktree）；**0 Worker、0 SDK 补丁** | 切换会话时后台保活、切回保留完整画面与运行进程；**点击标签 `×` 或退出桌面端时立即清理对应 PTY 进程树** |
| **Agent 交互式 Bash PTY**（`pty`） | 蓝色 `代理` 徽标；模型调起 `bash(pty: true)` 时**一律自动展开终端抽屉并切换至该标签**（覆盖当前已打开的其他抽屉） | `@xterm/xterm` 全功能交互（键盘/方向键/`Ctrl+C`/`resize`）；对话流保留工具行并展示「交互终端运行中」状态与「聚焦终端」按钮；抽屉副栏提供独立**「终止命令」**按钮（仅中止该 PTY 并向模型返回 `[aborted]` 工具错误，不打断整轮对话） | 运行中标签不显示 `×`，点抽屉右上角关闭仅后台保活；整轮 `abort()` 或退出应用时通过 `onStart(pid)` + `killTree` 彻底回收进程树 |
| **后台项目服务输出**（`service`） | 绿色 `只读` 徽标；从概览「后台服务」行或对话流点开 | **极简只读 + 停止**：副栏展示「后台服务输出」、只读徽标与「停止服务」（二次确认）；命令条展示脱敏启动命令与「复制命令」；正文实时显示带行号的 ANSI 彩色输出；**不做**服务输入、重启、`persist`/`detached` 模式切换或外源 PID 收编/解除收编 | 点击标签 `×` 仅关闭日志查看不停服；点击「停止服务」确认停止；**退出桌面端时自动停止全部托管服务** |

### 1.3 零 CLS（Cumulative Layout Shift）与视觉工艺标准
1. **固定结构骨架**：顶栏 `38px`、标签栏 `40px`、副栏 `34px`、命令条 `34px` 均为显式固定高度并声明 `contain: layout style`，所有动态数字（标签数、服务数、行号）启用 `font-variant-numeric: tabular-nums`。
2. **终端视口稳定性**：`@xterm/xterm` 宿主容器严格 `flex: 1 1 0; min-height: 0; overflow: hidden; contain: strict;`，通过 `ResizeObserver` + 单帧 `requestAnimationFrame` 合批调用 `FitAddon.fit()` 并上报 `resize`，避免抖动与布局回流。
3. **双主题 ANSI 调色板**：深色模式（`#08090c` 终端底色，柔和冷白 `#eceef4` 前景与高辨识度 16 色 ANSI）与浅色模式（`#f9fafc` 终端底色，深墨 `#141722` 前景与 WCGA AA 对比度校准的 16 色 ANSI）无缝随全局主题切换。
4. **验收门禁**：离屏 Electron E2E 使用 `PerformanceObserver({ type: 'layout-shift', buffered: true })` 实测打开概览、新建多标签终端、切换标签、展开交互 PTY、查看服务输出、切换深浅主题全流程 **CLS = 0（允许阈值 < 0.01）**。

---

## 2. 分层架构与协议契约

### 2.1 OMP SDK 极薄补丁（仅 2 文件，~32–40 行，0 守护进程补丁）
- **`src/tools/bash-interactive.ts`**：
  - 导出 `BashInteractiveOptions` 接口（补充可选 `toolCallId?: string`）、`InteractivePtyRunner` 类型、`interactivePtyRunners = new WeakMap<object, InteractivePtyRunner>()` 与 `export function terminalEnv`。
  - 原 `runInteractiveBashPty` TUI 实现体零改动。
- **`src/tools/bash.ts`**：
  - 通过 `interactivePtyRunners.get(this.session.getAgentSession?.() ?? this.session)` 解析根会话注册的桌面 PTY Runner；
  - `#ptyAvailable`、`#runOnTerminal` 与执行分支在存在注册 Runner 时走桌面交互 PTY；
  - **永久保留 `process.env.PI_NO_PTY = "1"`**，确保非交互 `bash`、`!`/`!!` 与所有子代理（即使 `hasUI: true`）100% 零 PTY 泄漏。

### 2.2 协议增量（`packages/protocol/src/terminal.ts` 新建）
保持 `types.ts` ≤ 400 行，新建 `terminal.ts` 集中定义并从 `index.ts` 重导出：
- **能力位**：`TERMINAL_PTY_CAPABILITY = "terminal.pty"`（于 `capabilities.ts` 声明，Worker `hello_ack.capabilities` 广播）。
- **休眠阻断原因**：`SleepBusyReason` 新增 `"active_terminals"`（活跃 Agent 交互 PTY 期间阻止 Worker 空闲休眠）。
- **非串行命令**（Worker `bridge/dispatcher.ts` 全部绕过 `serialQueue`，防止被挂起中的 `session.prompt` 死锁）：
  - `terminal.write`：`{ terminalId: string; data: string }`
  - `terminal.resize`：`{ terminalId: string; cols: number; rows: number }`
  - `terminal.kill`：`{ terminalId: string }`（仅中止对应 PTY，回传 `cancelled: true`）
  - `session.read_service_logs`：`{ serviceId: string; generation: string; lines?: number; cursor?: number }` -> 只读返回脱敏日志与递增 `cursor`、服务状态及脱敏启动命令。
- **下行事件**（经 16ms / 32–64 KiB 合批限流，防止击穿 16 MiB 单帧上限）：
  - `terminal_opened`：`{ terminalId, toolCallId?, command, cwd, cols, rows, startedAt }`
  - `terminal_data`：`{ terminalId, chunk }`
  - `terminal_closed`：`{ terminalId, exitCode?, cancelled, timedOut }`
- **`ServiceItem` 扩展**（`packages/protocol/src/services.ts`）：补充可选脱敏字段 `command?: string` 与 `cwd?: string`。

### 2.3 Worker 交互 PTY 运行器与清理（`packages/worker/src/adapter/`）
- 新建 `packages/worker/src/adapter/interactive-pty.ts`（≤ 300 行）：
  - 在 `openDesktopSession` / `session-bootstrap.ts` 仅对桌面根会话向 `interactivePtyRunners` 注册 Runner；
  - 使用 `@oh-my-pi/pi-natives` `PtySession.startArgv()` 启动交互 PTY，严格经过原生 `terminalEnv(options.env)`、`TerminalGraphicsDecoder`、`StreamNewlineNormalizer`、`OutputSink` 输出脱敏 `BashInteractiveResult` 回传模型；
  - 实时捕获 `onStart(pid)`；收到 `terminal.kill` 仅杀当前 PTY 并返回 `cancelled: true`；收到整轮 `signal.abort` 或 `dispose()` 时，同步调用 `ptySession.kill()` + `Process.fromPid(pid)?.killTree()`（兜底 Windows `listLeftoverProcesses()` 恒空及 macOS `/bin/sh` 环境变量受限问题）；
  - 统计活跃 PTY 数量，接入 `SessionRuntime` 与 `evaluateSleepIfIdle`（输出 `"active_terminals"`）。
- 新建 `packages/worker/src/adapter/local-pty-cli.ts`（≤ 180 行），经 `packages/worker/src/main.ts` `--local-pty` 独立轻量入口暴露：
  - **不初始化 `OmpSdkAdapter`、不启会话 Worker**；直接调用预编译包内置 `@oh-my-pi/pi-natives` `PtySession` 启动本机默认 Shell（macOS/Linux `process.env.SHELL || /bin/zsh` / `/bin/sh` 交互登录壳；Windows `pwsh.exe` / `powershell.exe` / `cmd.exe`）；
  - 经 stdio 行分隔 JSON 接收 `open` / `write` / `resize` / `kill`，实时合批吐出 `opened` / `data` / `exit`；父进程断开 stdin 时立即 `pty.kill()` + `Process.fromPid(pid)?.killTree()` 自清理零残留。

### 2.4 Host-Core 与桌面主进程（零内核本机终端外设）
- **`packages/host-core/`**：
  - 新建 `pool-terminal.ts`：透传 `terminal.{write,resize,kill}` 与 `session.read_service_logs`（非唤醒、校验 `runtimeEpoch` 与 `TERMINAL_PTY_CAPABILITY`）；
  - `pool-guards.ts` 与 `pool-lifecycle.ts` 追踪 `activeTerminals` 数量，活跃时阻止自动空闲休眠。
- **`apps/desktop/src/main/`**：
  - 新建 `local-terminal.ts`（≤ 250 行）：管理按会话隔离的本机终端 PTY 子进程（直接拉起 `workerExecutable --local-pty`，冷态 0 会话 Worker），提供 `openLocal` / `writeLocal` / `resizeLocal` / `closeLocal` / `listLocal` / `disposeAll`；
  - 新建 `terminal-ipc.ts`（保持 `ipc-handlers.ts` ≤ 400 行）：绑定 `desktop.terminal.*` 与 `host.readServiceLogs` IPC；
  - **退出全清理**：`ipc-handlers.ts` `dispose()` 链同时调用 `localTerminal.disposeAll()` 与 `host.dispose()`，确保关闭单标签与退出桌面端时，所有本机终端子进程树与托管后台服务进程 100% 回收零残留。

### 2.5 桌面渲染层（`apps/desktop/src/renderer/`）
- 安装 `@xterm/xterm` 与 `@xterm/addon-fit`（复用 `vite.config.ts` 已配置的 `terminal` 分块组，满足单块 ≤ 500 KB 红线）。
- 新建目录 `apps/desktop/src/renderer/terminal/`（每个文件 ≤ 300 行）：
  - `store.ts` / `runtime/terminal.ts`：管理每会话的终端标签表（`local` / `pty` / `service`）、活跃标签 ID、Agent PTY 缓冲区与服务只读日志轮询；
  - `xterm-view.tsx`：封装 `@xterm/xterm` + `FitAddon`、双主题 16 色 ANSI 主题同步、16ms 写入合批、`ResizeObserver` + `rAF` 零 CLS 尺寸同步、复制粘贴；
  - `service-view.tsx`：极简只读后台服务输出视图（命令条 + 复制 + 行号 ANSI 日志 + 二次确认停止服务）；
  - `drawer.tsx`：统一右侧终端抽屉（40px 多标签顶栏、`+` 新建本机终端、放大/收起、三种标签专属副栏）；
  - `overview-section.tsx`：概览内常驻「终端」入口与轻量「后台服务」快捷行（点击打开只读输出，右侧圆圈停止图标一键确认停止）。
- 修改既有模块（均严格控制 ≤ 400 行）：
  - `shell/titlebar.tsx` & `overview/index.tsx`：替换概览图标为圆角三横线 SVG；
  - `overview/navigation.ts` & `subagents/workspace.tsx`：扩展 `WorkspaceDrawer` 加入 `'terminal'`；`overviewAvailable` 在会话内恒可用（因为「终端」常驻）；收到 `terminal_opened` 时一律自动展开 `'terminal'` 抽屉并切至新 PTY 标签；
  - `shell/index.tsx`：绑定全局快捷键 `Ctrl/⌘ + `` `；
  - `stream/tool-row.tsx`：交互式 `bash` 工具行展示「交互终端运行中 / 已完成 / 已中止」与「聚焦终端」按钮。

---

## 3. 验收标准（DoD）

1. **静态与补丁门禁**：
   - `bun run arch:guard`（0 违规，全部业务文件 ≤ 400 行）；
   - `bun run typecheck`（0 错误）；
   - `bun run verify:s15:upgrade` 与 `scripts/verify-s15-upgrade.test.mjs` 全通过（补丁 ≤ 365 / 600 行，0 Rust，0 守护进程补丁）；
   - `bun run build:worker` 与 `bun run build:desktop` 全通过（单分块 ≤ 500 KB）。
2. **单元测试与集成测试**：
   - 覆盖 `interactive-pty.ts`（根会话注册与子代理/非交互 `PI_NO_PTY=1` 零泄漏、输入/缩放/单停返回 `[aborted]` 不中断整轮、`abort`/`dispose` 杀进程树、`active_terminals` 防休眠）；
   - 覆盖 `--local-pty` CLI 生命周期（启动、读写、resize、关闭与 stdin 断开自清理）；
   - 覆盖 `read_service_logs` 只读增量游标与脱敏；
   - 覆盖渲染层多标签状态机（连续点击新建 3 个标签、切会话保活、关标签销毁、Agent PTY 自动覆盖展开）。
3. **离屏 Electron 全链路 E2E（含真实模型 7863 端口验收 + CLS + 实景截图）**：
   - 新建 `apps/desktop/e2e/m3-s3.mjs`：
     - **冷态 0 Worker**：打开概览（核验新图标与「终端」入口）、连续新建 3 个本机终端标签、运行真实 shell 命令（如 `pwd`、`echo`）、切换会话保活验证、关闭单标签验证对应 PID 立即退出；
     - **真实模型端到端验收（本地 `7863` 端口）**：通过隔离中继/配置使用真实模型触发交互式 `bash(pty: true)`（自动展开终端抽屉、键盘交互完成并回传结果给模型继续回复）及单停交互命令不中断整轮；
     - **后台服务只读输出与停止**：启动命名后台服务、在概览与终端抽屉中查看只读实时输出、关闭标签不停服、确认停止与退出桌面端 100% 进程零残留；
     - **性能与视觉门禁**：程序化校验 `CLS < 0.01`（目标 `0`），留存深色/浅色/窄窗全状态实景截图并逐帧核验，0 页面错误，0 未清理残留进程；
   - 回归既有 `m3-s2.mjs`、`m3-s1.mjs`、`permission.mjs`、`stream.mjs`。
