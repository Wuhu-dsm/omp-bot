# 全量设计文档（Design）

> 面向 AI Agent 与开发者的精简架构基线。本文件仅描述已落地实现或已确认锁定的架构基线，不臆测未实现模块。

查阅当前代码请从[技术分层架构与实现](../../architecture.md)进入，内含运行时分层图、命令时序、数据写入权与故障恢复路径。下文的已锁定选型还包含后续里程碑，不能视作全部已实现。

## 1. 当前架构状态

- **已锁定技术基线**：详见 [ADR-001：核心技术选型锁定记录](../../adr/0001-core-tech-stack.md)（`D1–D7`，`D3-B` 独立受管 Bun SDK + `v19.6.0` 首个验收基线、[19.6.1 受管升级](https://github.com/Wuhu-dsm/omp-bot/issues/1) + 方案二配置共用与会话隔离）。
- **已落地实现（至 `S1-M2`）**：五包单向拓扑、独立 Bun 依赖轨、6+1 套类型检查、静态守卫和三端契约。Electron 托管控制面，React 工作台通过沙箱桥接入。控制面与受管 Bun 通过私有管道通信，支持配置预检、会话单写者、SQLite WAL、按需调度、HTTP/SSE、交互恢复与文件存证。

## 2. 已锁定架构选型基线（ADR-001 + Q1–Q5 + S1-M2 落地结构）

1. **桌面运行框架与进程模型（`D1-1` / `D2-R2` / `D2-M1`）**：
   - Electron 44/45 薄壳（锁定通过 Windows 安装门禁的 45 安全补丁版），**Windows x64 安装包先行**，macOS（`arm64`/`x64`）与 Linux 按同门禁后续开放。
   - **双层本地运行时**：**Node 24 `omp-botd`**（Electron UtilityProcess，关窗留托盘常驻、彻底退出即停止，Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器；使用独立非 OMP OS 锁并将应用锁与 Worker 写者存活证明分离）+ **独立受管 Bun（`>=1.4.4`）子进程 `omp-runtime-worker`**（经本机私有 IPC 接入 `omp-botd`，不同工作区与信任域强制分进程隔离）。
2. **OMP 核心集成方案与会话隔离（`D3-B` + 方案二）**：
   - **双轨依赖隔离**：应用轨由根 `pnpm`（`pnpm@11.13.1`）管理；受管 Bun 轨由独立目录 `runtime/bun-worker/package.json`（物理脱离 `pnpm-workspace.yaml`）唯一精确锁定 `@oh-my-pi/pi-coding-agent@19.6.1`、11 个同版本子包及平台 `.node` 叶子包，全部 SDK 导入封闭在 `packages/worker` 单一防腐层内；严禁 Fork/Patch 上游 OMP。
   - **配置共用 + GUI 会话独立隔离**：共用 `~/.omp/agent/` 配置，GUI 会话强制写入 `<guiSessionsRoot>/<encodedDirName>`（禁用 `createEmptySessionFile` 并显式绑定 `/move`/`/wt` 目标目录，写入前叠加物理 `realpath`/junction 守卫）；`omp-botd` 独占 `/schedule` 定时触发权（Worker 禁调原生 `scheduledPrompts.start()`，每次投递经 `deliver_scheduled_prompt` 意图围栏），外部终端导入与历史分叉默认停用继承的定时任务。
   - SDK 接点与工程边界见[原始调研](../../research/v19.6.0-sdk-parity-and-scope.md)；产品范围、交互和排期以[指令与桌面交互决策表](./omp-command-parity.md)为准。
3. **UI 技术栈、交互定稿与视觉基线（`D4-1` + Q1–Q5 原型定稿）**：
   - React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn；Zustand + TanStack Query + TanStack Virtual + CodeMirror 6 + xterm.js（仅普通开发终端，不设 GUI→TUI 切换）+ React Flow。全系统简体中文，变更交付真实浏览器截图。
   - 单主会话 Antigravity 三栏形态（无底部面板）；深色采用 OMP 曜石黑（`#070708`）+ 顶部 2px 流光光束 + 半透磨砂框体 + 全工作台（欢迎页与对话页）WebGL2 月面地形与 28k 外层星尘（含 2D 像素弧回退：**空闲态**支持悬停探照灯与点击月冕爆发/震荡冲击波，**运行态**切为等高测绘与扫掠脉冲波并支持点击扫描波，编辑框聚焦柔化辉光与流速），浅色采用 **方案 E · 纯静光晕无颗粒**；新建会话居中展示赛博粒子 + 湿镜反射 **π 雕塑 Logo**；编辑框外框 1.5px 棱镜流光配纯净磨砂内芯，原生控件优先，仅指定操作由 `/` 面板唤起，模式开启以底栏图标胶囊标识，底栏右侧内置 **款式 1 · 环形微仪（Orbital Ring，三色棱镜渐变环）**；`ExtensionUIContext` 8 类阻塞交互卡与 `/plan` 的 `实施此计划？` 锁定在编辑框正上方。
4. **核心领域划分、内存闭环与持久化（`D5-1` / `D6-P1` / `D6-C2` / Q4）**：
   - **内存闭环**：历史浏览/审查/微调/普通终端与 `/schedule` 等待期保持 `0` 活跃 Bun Worker；活跃会话按 `cold → starting → hot → draining` 治理（配合独立 `exitConfirmed` 与 `readonly_quarantined` 隔离态）+ 30–60 秒安全休眠 + 双维度准入控制（默认并发上限 3，可配）。
   - **持久化与数字员工**：受管 Worker 独占 GUI 独立会话目录 JSONL 写权；应用与数字员工数据使用 `omp-bot.sqlite`（WAL + Drizzle ORM）纯关系表（禁 `payload_json` 双写）；凭据经 Electron `safeStorage` 隔离存储；`S1` → `S2`（数字员工三层模型 + 飞书长连接/GitHub 渠道）→ `S3`（多端分发）。
5. **工程化、六套生产编译隔离与 AST 守卫（`D7-2` + `S1-M0` 已落地）**：
   - 锁定 **`typescript@6.0.3`**、Biome `2.6.11`、Vitest `5.1.2`、`pnpm@11.13.1`；
   - 6 套生产 `tsconfig` 全部排除测试目录，另配 `tsconfig.test.json`；Desktop Main（Node 24 / `NodeNext`）与 Preload（DOM / `Bundler` / `types: []` + 窄 `bridge.d.ts`）彻底分离；
   - `scripts/check-boundaries.mjs` 复用 TS 6.0.3 Compiler API 自动核验 5 类红线：SDK 隔离与 `"19.6.1"` 精确锁（对照 `docs/codespec/specs/v19.6.1-golden-snapshot.json`）、Preload 完整可达闭包零 Node 内置与零 Node 全局自由标识符、包单向依赖、单文件 ≤400 行、契约中文 TSDoc。
   - Preload 按入口编译配置追踪共享模块、路径别名及条件导出的运行时分支，对可达依赖同样执行工作区边界检查。编译隔离夹具引用真实桥接声明和契约，避免替身声明掩盖类型泄漏。

## 3. 已落地模块索引与工作区脚本

### 3.1 包拓扑与模块职责

| 模块路径 | 包名 / 角色 | 编译配置 | 核心职责与入口 |
|---|---|---|---|
| `packages/contracts` | `@omp-bot/contracts` | `packages/contracts/tsconfig.json`（宿主无关，`types: []`） | 三端唯一跨进程契约与零外部依赖纯函数校验器：`src/index.ts`（出口）、`validators.ts`、`artifacts.ts`、`events.ts` / `session-events.ts` / `message-events.ts`、`extension-ui.ts`、`outcomes.ts`、`worker-lifecycle.ts`、`lease.ts`、`session-meta.ts`、`ui-protocol.ts` |
| `packages/worker` | `@omp-bot/worker` | `packages/worker/tsconfig.json`（`ES2024` / `Bundler`） | `src/main.ts`、`worker-host.ts` 接入私有管道；`preflight-*`、`sdk-environment.ts` 先于 SDK；`managed-storage*`、`sdk-adapter.ts` 管理会话；`projection*`、`artifact-store.ts` 投影事件与工件 |
| `packages/daemon` | `@omp-bot/daemon` | `packages/daemon/tsconfig.json`（Node 24 / `NodeNext`） | `src/main.ts`、`control.ts` 可信宿主入口；`loopback*`、`event-feed.ts` 服务客户端；`writer-lock.ts`、`supervisor.ts` 管理写者；`operations.ts`、`scheduler.ts`、`store*` 记账、唤醒与对账 |
| `apps/web` | `@omp-bot/web` | `apps/web/tsconfig.json`（DOM / `Bundler`） | React 19 / Vite：`src/main.tsx`、`Workspace.tsx`、`chat/` 时间线、`dialogs/` 交互与 `visual/` 双主题 |
| `apps/desktop` | `@omp-bot/desktop` | `tsconfig.main.json`（Node 24）+ `tsconfig.preload.json`（DOM，`types: []`） | Electron 45.7.0：`src/main/` 管理窗口、托盘、宿主检查及控制面生命周期，`src/preload/index.ts` 暴露受限接口 |
| `runtime/bun-worker` | `@omp-bot/bun-worker-runtime` | 独立目录（脱离 `pnpm-workspace.yaml`） | 主包、11 子包和 `win32-x64` 原生叶子包必需，其余 5 个平台叶子包可选；均精确锁定 `19.6.1`，不得跨依赖段重复或使用 SDK 别名。`S1-M1` 生成并锁定 `bun.lock` |
| `scripts` | 构建、静态守卫与验收 | Node 24 ESM + `typescript@6.0.3` | `check-boundaries.mjs`、`boundary-ast.mjs`、`build-desktop.mjs`、`start-desktop.mjs`、`test-desktop.mjs`、`desktop-scenario.mjs` |

### 3.2 已验证根脚本命令（`package.json`）

| 命令 | 说明 |
|---|---|
| `pnpm check:boundaries` | 执行 `node scripts/check-boundaries.mjs` 核验全部 5 类架构与规范红线 |
| `pnpm lint` | 执行 `biome check .` 检查全仓格式与静态规则 |
| `pnpm typecheck` | 逐一校验全部 6 套生产 `tsconfig` 与 `tsconfig.test.json` |
| `pnpm test` | 执行 `vitest run` 运行 `packages/**`、`apps/**`、`scripts/**` 全部测试 |
| `pnpm verify` | 顺序执行 `check:boundaries` + `lint` + `typecheck` + `test` 完整门禁 |
| `pnpm daemon` | 由可信宿主以私有管道启动，握手信息不得进入普通终端或日志 |
| `pnpm build:desktop` | Vite 构建本地页面，esbuild 分别构建 Main、Preload、控制面入口 |
| `pnpm desktop` | 构建并启动真实工作台 |
| `pnpm test:desktop` | 隔离的 Electron / Playwright 实景验收，`--native` 增加人工核对窗口 |
| `pnpm probe:upgrade` | 核对隔离的 19.6.0、19.6.1 实装来源、导出和原生离线回合，跨进程续接旧日志 |
| `pnpm probe:memory` | Windows x64 下对比源码、预打包、`--smol` 与空闲 GC 前后进程指标 |

### 3.3 运行时边界与恢复

`packages/worker/src/sdk-session-options.ts` 将活动分支预设绑定到会话内存层，不绑定进程状态。`sdk-model-selection.ts` 预检可用默认角色并精确恢复历史选择器，依次取历史等级、恢复选择器等级、同模型同路由的显式角色等级、预设等级和模型默认值。契约 `ManagedModelIdentity`（`provider`、`id`、`upstream`）经由 `initialize`/`ready` 与控制面 `runtime_sessions`（`store-model-identity.ts`，兼容旧账本列迁移并拒绝降级或矛盾覆盖）持久化，显式区分目录原始 ID 与聚合器固定上游来源；缺乏结构化账本证明时，仅放行内置非聚合器目录自有 `@` 行与内置聚合器固定路由，其余路由形字面 `@` ID 与自定义聚合器路由一律拒绝恢复。存储预检与目录恢复共享 `activeManagedModelSelector`，仅剥离最外层单个思考等级后按规范身份精确查找，绝不递归解释剩余模型 ID；双解无账本证明、`:max`/`:auto` 同名字面冲突或聚合器字面 ID（大小写不敏感）遮蔽 `@upstream` 路由时拒绝恢复。就绪前和派发时（含主子任务）均核对结构化模型身份与上游路由。受管存储的同步和原子写入均支持字符串和原始字节段，不绕过租约与物理路径检查。

1. 控制面持有独立 SQLite 文件锁；`node:sqlite` + Drizzle 的业务库启用 WAL。会话索引持久化来源、导入边界、路径、路由、租约代次及 PID；操作与逐条定时投递意图在同一事务提交。只索引原生 JSONL，另存差异、事件水位与迟到回执，不复制会话正文。
2. `managed-runtime.ts` 的初始化、就绪与调度消息仅走私有管道。获得授权、通过预检后才加载 SDK。Worker 使用源码 + `--smol`，避免打包破坏原生按需线程；在安全空闲边界执行 GC。新进程预留至少 512 MiB 物理内存和 1,280 MiB 提交额度，启动中的槽逐个计入。
3. 会话保留位串行化唤醒、定时增删和投递；普通用户回合可插话，中止不等待投递结束。投递只有在原生接纳、对应回合正常终止且持久化后才成功。重启先裁决悬挂意图、推进事件断点，遗留进程退出确认后再重扫定义，不能用锁释放代替写者退出。

### 3.4 桌面与轮次存证

1. **宿主**：Main 核对窗口、顶层 frame 和本地文档，禁止外部导航、新窗及通用 IPC。`contracts/src/desktop.ts` 定义类型配对的 `request` 与 `subscribe`。`daemon/src/desktop/host.ts` 通过私有通道接入；普通命令复用认证回环，事件来自同一发布点。目录授权、核对候选及原生裁决只走宿主私有通道。UtilityProcess 退出确认后方可重建，不沿用跨代确认，不重派请求。
2. **读模型**：`connection.ts` 与 `session-reducer.ts` 按会话维护 Zustand 热态，先订阅，再取快照并丢弃旧水位。`desktop/history.ts` 缓存当前租约队列和暂停，退役后清理。TanStack Query 以会话和快照代次隔离历史，`history-page.ts` 按序列化字节限页，游标绑定消息、偏移与内容摘要。时间线用 Virtual 动态测高；队列读权威快照，不由时间线另存副本。
3. **交互**：`tool-ui.ts` 按租约和请求 ID 消费一次，超限提示外置，批准前重验工件及原请求。问答与表单从展示时计时；其他请求由 Worker 截止。沙箱用安全字段重建控件，不执行原始 HTML。含密码控件的普通表单在 Worker 与渲染两侧拒绝；密文走独立原语。原生通知不含正文。
4. **身份和权限**：`sdk-turn-owner.ts` 绑定持久化用户节点。插话和追问只用 `joinActiveTurn`，不可空闲发起。`sdk-workspace-tools.ts` 在 SDK 展开前捕获原参数，执行前核对脱敏边界。`sdk-workspace-task.ts` 启动内存子会话，使用独立的 SDK 注册身份与工件前缀、synthetic developer 提示和父轮次，沿用委托时的父模型、路由与本轮有效思考等级，自动模式不重新分类。`sdk-workspace-policy.ts` 复核当前配置及来源世代，主子写删均不能绕过原生拒绝或一次性人审。
5. **文件协议**：`workspace-writes.ts` 使用跨进程物理路径锁。`write-evidence.ts` 在会话私有 `turn-evidence/<writeId>/` 持柄保存意图与前后像。Worker 发 `file_intent`，控制面以 `writeId` 独立登记 `file_write` 后发 `file_permit`。许可后复核租约、授权、取消、证据、目录链及原始字节。`guarded-file.ts` 在 Windows x64 本地固定 NTFS 卷用内核事务和绑定句柄写删，禁重解析点、硬链接、私有目录及不安全降级。后像核验并封存后才回 `operation_outcome`；落笔后无法确认则断联。`runtime_turn_diffs` 只收已确认的连续证据，不用入队状态或 Git 反推。

## 4. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立初始架构基线与待决策架构项清单 |
| 2026-12-14 | `ADR-001` 定稿（`D3-B` + 方案二） | 锁定 `D1–D7` 全套技术选型、首个验收基线 `v19.6.0`、方案二会话隔离与 P1–P5 前置探针门禁 |
| 2026-12-14 | 步骤 2 原型定稿 & 路线图建立 | 回写 Q1–Q5 交互/视觉定稿、Q4 内存闭环与 [开发路线图](../../roadmap.md) |
| 2026-12-14 | `S1-M0` 验收归档（`2026-12-14-s1-m0-workspace-scaffold`） | 合入五包 Monorepo 拓扑、6+1 套编译配置、`runtime/bun-worker` 双轨清单、TS 6.0.3 AST 守卫、模块索引与已验证根脚本 |
| 2026-12-14 | `S1-M1` 验收归档 | 合入受管 SDK、控制面、持久化与恢复设计，见[验收记录](../changes/archives/2026-12-14-s1-m1-managed-runtime/validation.md) |
| 2026-12-15 | `S1-M2` 验收归档 | 桌面宿主、会话投影、人工干预与文件许可，见[验收记录](../changes/archives/2026-12-15-s1-m2-workbench/validation.md) |
| 2026-12-15 | 受管 SDK 19.6.1 | 会话级预设、路由身份、混合字节写入及原生选择降级；基础路由行已删除或无账本的嵌套后缀场景仍有偏差，见[例外放行记录](../changes/issue-1-sdk-1961/tasks.md) |
