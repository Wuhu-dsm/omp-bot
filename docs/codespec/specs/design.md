# 全量设计文档（Design）

> 面向 AI Agent 与开发者的精简架构基线。本文件仅描述已落地实现或已确认锁定的架构基线，不臆测未实现模块。

## 1. 当前架构状态

- **已锁定技术基线**：详见 [ADR-001：核心技术选型锁定记录](../../adr/0001-core-tech-stack.md)（`D1–D7`，`D3-B` 独立受管 Bun SDK + `v19.6.0` 验收基线 + 方案二配置共用与会话隔离）。
- **已落地实现（`S1-M0` 已验收归档）**：已完成 Monorepo 五包单向拓扑、`runtime/bun-worker/package.json` 独立受管 Bun 轨清单、锁定 `typescript@6.0.3` 的 6 套生产 + 1 套测试 `tsconfig`、Biome `2.6.11`、Vitest `5.1.2`、基于 TS Compiler API 的 5 类静态架构守卫、`@omp-bot/contracts` 全量三端契约包及 `packages/worker` 清单/分桶纯函数（`pnpm verify` 全绿，151 项单元测试通过）；准备进入 `S1-M1` 双层运行时研发。

## 2. 已锁定架构选型基线（ADR-001 + Q1–Q5 + S1-M0 落地结构）

1. **桌面运行框架与进程模型（`D1-1` / `D2-R2` / `D2-M1`）**：
   - Electron 44/45 薄壳（锁定通过 Windows 安装门禁的 45 安全补丁版），**Windows x64 安装包先行**，macOS（`arm64`/`x64`）与 Linux 按同门禁后续开放。
   - **双层本地运行时**：**Node 24 `omp-botd`**（Electron UtilityProcess，关窗留托盘常驻、彻底退出即停止，Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器；使用独立非 OMP OS 锁并将应用锁与 Worker 写者存活证明分离）+ **独立受管 Bun（`>=1.4.4`）子进程 `omp-runtime-worker`**（经本机私有 IPC 接入 `omp-botd`，不同工作区与信任域强制分进程隔离）。
2. **OMP 核心集成方案与会话隔离（`D3-B` + 方案二）**：
   - **双轨依赖隔离**：应用轨由根 `pnpm`（`pnpm@11.13.1`）管理；受管 Bun 轨由独立目录 `runtime/bun-worker/package.json`（物理脱离 `pnpm-workspace.yaml`）唯一精确锁定 `@oh-my-pi/pi-coding-agent@19.6.0`、11 个同版本子包及平台 `.node` 叶子包，全部 SDK 导入封闭在 `packages/worker` 单一防腐层内；严禁 Fork/Patch 上游 OMP。
   - **配置共用 + GUI 会话独立隔离**：共用 `~/.omp/agent/` 配置，GUI 会话强制写入 `<guiSessionsRoot>/<encodedDirName>`（禁用 `createEmptySessionFile` 并显式绑定 `/move`/`/wt` 目标目录，写入前叠加物理 `realpath`/junction 守卫）；`omp-botd` 独占 `/schedule` 定时触发权（Worker 禁调原生 `scheduledPrompts.start()`，每次投递经 `deliver_scheduled_prompt` 意图围栏），外部终端导入与历史分叉默认停用继承的定时任务。
   - 能力分层与避坑基线见 [v19.6.0 D3-B 能力靠齐、分批范围与工程边界](../../research/v19.6.0-sdk-parity-and-scope.md)。
3. **UI 技术栈、交互定稿与视觉基线（`D4-1` + Q1–Q5 原型定稿）**：
   - React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn；Zustand + TanStack Query + TanStack Virtual + CodeMirror 6 + xterm.js（仅普通开发终端，不设 GUI→TUI 切换）+ React Flow。全系统简体中文，变更交付真实浏览器截图。
   - 单主会话 Antigravity 三栏形态（无底部面板）；深色采用 OMP 曜石黑 + 全工作台 WebGL2 粒子弧浪（含 2D 回退）与棱镜流光，浅色采用 **方案 E · 纯静光晕无颗粒**；新建会话居中展示赛博粒子 + 湿镜反射 **π 雕塑 Logo**；编辑框常规指令由 `/` 面板唤起，模式开启以底栏图标胶囊标识，底栏右侧内置 **款式 1 · 环形微仪（Orbital Ring）**；`ExtensionUIContext` 8 类阻塞交互卡与 `/plan` 的 `实施此计划？` 锁定在编辑框正上方。
4. **核心领域划分、内存闭环与持久化（`D5-1` / `D6-P1` / `D6-C2` / Q4）**：
   - **内存闭环**：历史浏览/审查/微调/普通终端与 `/schedule` 等待期保持 `0` 活跃 Bun Worker；活跃会话按 `cold → starting → hot → draining` 治理（配合独立 `exitConfirmed` 与 `readonly_quarantined` 隔离态）+ 30–60 秒安全休眠 + 双维度准入控制（默认并发上限 3，可配）。
   - **持久化与数字员工**：受管 Worker 独占 GUI 独立会话目录 JSONL 写权；应用与数字员工数据使用 `omp-bot.sqlite`（WAL + Drizzle ORM）纯关系表（禁 `payload_json` 双写）；凭据经 Electron `safeStorage` 隔离存储；`S1` → `S2`（数字员工三层模型 + 飞书长连接/GitHub 渠道）→ `S3`（多端分发）。
5. **工程化、六套生产编译隔离与 AST 守卫（`D7-2` + `S1-M0` 已落地）**：
   - 锁定 **`typescript@6.0.3`**、Biome `2.6.11`、Vitest `5.1.2`、`pnpm@11.13.1`；
   - 6 套生产 `tsconfig` 全部排除测试目录，另配 `tsconfig.test.json`；Desktop Main（Node 24 / `NodeNext`）与 Preload（DOM / `Bundler` / `types: []` + 窄 `bridge.d.ts`）彻底分离；
   - `scripts/check-boundaries.mjs` 复用 TS 6.0.3 Compiler API 自动核验 5 类红线：SDK 隔离与 `"19.6.0"` 精确锁（对照 `docs/codespec/specs/v19.6.0-golden-snapshot.json`）、Preload 完整可达闭包零 Node 内置与零 Node 全局自由标识符、包单向依赖、单文件 ≤400 行、契约中文 TSDoc。

## 3. 已落地模块索引与工作区脚本

### 3.1 包拓扑与模块职责

| 模块路径 | 包名 / 角色 | 编译配置 | 核心职责与入口 |
|---|---|---|---|
| `packages/contracts` | `@omp-bot/contracts` | `packages/contracts/tsconfig.json`（宿主无关，`types: []`） | 三端唯一跨进程契约与零外部依赖纯函数校验器：`src/index.ts`（出口）、`validators.ts`、`artifacts.ts`、`events.ts` / `session-events.ts` / `message-events.ts`、`extension-ui.ts`、`outcomes.ts`、`worker-lifecycle.ts`、`lease.ts`、`session-meta.ts`、`ui-protocol.ts` |
| `packages/worker` | `@omp-bot/worker` | `packages/worker/tsconfig.json`（`ES2024` / `Bundler`） | 唯一允许导入 `@oh-my-pi/*` 的受管 Bun 防腐层：`src/runtime-manifest.ts`（受管清单自检）、`src/session-dir-guard.ts`（规范化分桶与必填双根守卫）、`src/index.ts`（`S1-M1` 接入真实 SDK） |
| `packages/daemon` | `@omp-bot/daemon` | `packages/daemon/tsconfig.json`（Node 24 / `NodeNext`） | Node 24 `omp-botd` 控制面骨架：`src/index.ts`（`S1-M1` 落地 HTTP/WS、SQLite、独立 OS 锁与单调度源） |
| `apps/web` | `@omp-bot/web` | `apps/web/tsconfig.json`（DOM / `Bundler`） | 前端工作台渲染层骨架：`src/index.ts`（`S1-M2` 落地 React 19 UI） |
| `apps/desktop` | `@omp-bot/desktop` | `tsconfig.main.json`（Node 24）+ `tsconfig.preload.json`（DOM，`types: []`） | Electron 44/45 薄壳骨架：`src/main/index.ts`、`src/preload/bridge.d.ts`、`src/preload/index.ts` |
| `runtime/bun-worker` | `@omp-bot/bun-worker-runtime` | 独立目录（脱离 `pnpm-workspace.yaml`） | `package.json` 唯一精确锁定 `@oh-my-pi/*@19.6.0`（主包 + 11 子包 + 6 平台 `.node` 叶子包）；`S1-M1` 生成并锁定 `bun.lock` |
| `scripts` | 静态架构守卫 | Node 24 ESM + `typescript@6.0.3` | `check-boundaries.mjs`、`boundary-ast.mjs` 及 `__tests__/{check-boundaries,tsconfig-isolation}.test.ts` |

### 3.2 已验证根脚本命令（`package.json`）

| 命令 | 说明 |
|---|---|
| `pnpm check:boundaries` | 执行 `node scripts/check-boundaries.mjs` 核验全部 5 类架构与规范红线 |
| `pnpm lint` | 执行 `biome check .` 检查全仓格式与静态规则 |
| `pnpm typecheck` | 逐一校验全部 6 套生产 `tsconfig` 与 `tsconfig.test.json` |
| `pnpm test` | 执行 `vitest run` 运行 `packages/**`、`apps/**`、`scripts/**` 全部测试 |
| `pnpm verify` | 顺序执行 `check:boundaries` + `lint` + `typecheck` + `test` 完整门禁 |

## 4. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立初始架构基线与待决策架构项清单 |
| 2026-12-14 | `ADR-001` 定稿（`D3-B` + 方案二） | 锁定 `D1–D7` 全套技术选型、首个验收基线 `v19.6.0`、方案二会话隔离与 P1–P5 前置探针门禁 |
| 2026-12-14 | 步骤 2 原型定稿 & 路线图建立 | 回写 Q1–Q5 交互/视觉定稿、Q4 内存闭环与 [开发路线图](../../roadmap.md) |
| 2026-12-14 | `S1-M0` 验收归档（`2026-12-14-s1-m0-workspace-scaffold`） | 合入五包 Monorepo 拓扑、6+1 套编译配置、`runtime/bun-worker` 双轨清单、TS 6.0.3 AST 守卫、模块索引与已验证根脚本 |
