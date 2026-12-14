# [S1-M0] Monorepo 脚手架、工程工具链与核心契约

## 1. 背景与动机

### 1.1 现状痛点

当前 `omp-bot` 仓库仍处于绿地文档阶段：虽然已完成 [ADR-001](../../../adr/0001-core-tech-stack.md)（`D1–D7`）、[S1 边界与 Q1–Q5 原型定稿](../../../s1-workbench-boundaries.md)、[步骤 1b Windows 探针（P1–P5）](../../../research/step-1b-windows-sdk-probe-report.md) 与 [全周期开发路线图](../../../roadmap.md)，但仓库尚未引入 `pnpm` Workspace、五宿主严格编译配置、代码质量门禁、测试骨架与跨进程强类型契约。

若直接进入运行时（`S1-M1`）或界面（`S1-M2`）编码，极易在第一天发生四类架构漂移：
1. `@oh-my-pi/*` SDK 依赖向 Electron Main、Node 控制面 `omp-botd` 或前端包泄漏，或因写进工作区 `package.json` 与 Node 轨 `pnpm install` 冲突，破坏 `D3-B` 单一防腐层与 `D7-2` 双轨分离边界；
2. Electron Preload 共用 Main `tsconfig` 或通过共享包传递导入 Node 内置模块，导致 `sandbox: true` 白屏（复现 OMP Studio `#8` 伤疤）；
3. `omp-botd ↔ omp-runtime-worker` 与 `omp-botd ↔ UI` 协议缺乏统一纯函数校验器与上游黄金真值快照，导致租约定向序号、36+13 事件载荷、8 类 `ExtensionUIContext` 阻塞交互原语（含撤销与非阻塞 UI 信号）、整帧 4 KiB 工件预算与 `outcome_unknown` 失联裁决语义分裂；
4. 会话分桶目录编码与路径隔离缺少上游黄金向量与必填双根守卫，埋下 `S1-M1` 越界写回外部 `~/.omp/agent/sessions/` 的隐患。

### 1.2 业务驱动

通过最小而坚固的 `S1-M0` 里程碑，一次性建立 Monorepo 包边界、五宿主独立 TypeScript 编译配置、基于 TS 编译器 AST/模块解析的静态架构守卫、独立受管 Bun 轨权威清单、`v19.6.0`（`f8e5b80a`）黄金真值快照以及三端统一纯函数校验契约包 `@omp-bot/contracts`，使后续 `S1-M1 ～ S1-M5` 与 `S2` 按依赖顺序在严格类型与自动化门禁下稳健推进，零返工对接真实 SDK 与未来上游多路复用演进。

---

## 2. 变更内容

### 2.1 功能清单

| 功能ID | 功能名称 | 优先级 | 说明 |
|---|---|---|---|
| **F-01** | `pnpm` Workspace 五包骨架与独立 Bun 轨清单 | P0 | 建立 `packages/contracts`、`packages/worker`、`packages/daemon`、`apps/web`、`apps/desktop` 五包单向依赖结构，并在独立目录 `runtime/bun-worker/package.json` 唯一声明精确锁定 `"19.6.0"` 的主包、11 子包与平台 `.node` 叶子包 |
| **F-02** | `typescript@6.0.3` 六套独立生产编译配置 + Biome + Vitest 基线 | P0 | 锁定支持完整 Compiler API 的 **`typescript@6.0.3`**（避免 `typescript@7.0.x` 移除旧 Compiler API），落地 `tsconfig.base.json`、**6 套独立生产 `tsconfig`**（1 套宿主无关 `contracts` + 5 套实际宿主：`daemon`、`worker`、`web`、`desktop` Main 与 Preload，生产配置全部排除测试）+ `tsconfig.test.json`、Biome 与覆盖 `packages/**`/`apps/**`/`scripts/**` 的 Vitest 配置 |
| **F-03** | 基于 TS 6.0.3 Compiler API 的静态架构守卫脚本 | P0 | `scripts/check-boundaries.mjs` 统一守门 5 类红线：SDK 隔离、`"19.6.0"` 精确锁（对照永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json`）、Preload 可达闭包零 Node 内置与零 Node 全局自由标识符、`contracts`/`web` 零 `node:*`、单向依赖、单文件 ≤400 行与中文 TSDoc |
| **F-04** | `@omp-bot/contracts` 三端跨进程核心契约与纯函数校验器 | P0 | 冻结三端协议：`(sessionId, leaseEpoch, workerInstanceId, direction)` 从 `0` 起步定向租约帧、`operationId`/`clientRequestId` 关联与 `outcome_unknown` daemon 失联裁决、SDK 原始事件与线上投影 DTO 分层（常规投影帧 ≤64 KiB + 落盘工具帧最终 JSON UTF-8 ≤4 KiB + 通用 `ArtifactRef` 外置）、Worker 四态 + 退出确认/隔离标志、对齐永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 的 **36 顶层（含 JSON 缺省/null 映射）+ 13 增量子事件 + 8 阻塞原语（含按原请求校验授权范围与 `askDialog` `chat`/超时带答案提交）+ 8 单向信号 + 2 同步镜像状态（`ui_state_sync`）**、以及 `omp-botd ↔ UI` 强类型判别联合协议 |
| **F-05** | 受管运行时清单自检与规范化路径分桶守卫纯函数 | P0 | 在 `packages/worker` 提供受管 Bun `>=1.4.4` / `19.6.0` 清单校验纯函数，及接收已规范化 `cwd/home/temp` 与**必填**两套会话根的分桶/防越界纯函数（逐字节对齐 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 9 组黄金向量） |
| **F-06** | 全仓基线与规范文档同步 | P1 | 在全部退出验证通过后，同步更新全量 `spec.md`、`design.md`、`service_context.md`、`coding.md`、`unittest.md`、`AGENTS.md` 与 `README.md` 并归档本变更包 |

### 2.2 用户故事

**US-01**：作为 `omp-bot` 开发者，我希望拉取仓库后通过统一工作区命令执行静态架构守卫、Biome、五宿主严格类型检查与全量契约测试，以便在后续每个里程碑编码前获得确定性架构红线反馈。

**验收标准**：
- [ ] 工作区五包与独立 `runtime/bun-worker/package.json` 结构清晰，**6 套独立生产 `tsconfig`**（均排除测试）与 `tsconfig.test.json` 严格类型检查全绿（含 Preload 即使导入窄 `contextBridge` 桥接声明也无法通过 `Buffer`/`process` 编译或 AST 全局检查）；
- [ ] 守卫对合法工作区夹具返回 `0` 并通过 AST 解析验证；对非 `packages/worker` 导入 `@oh-my-pi/*`、工作区任意 `package.json` 声明 `@oh-my-pi/*`、`runtime/bun-worker/package.json` 浮动版本/漏锁 `.node` 叶子包、Preload 及其传递闭包导入 `node:fs` 或引用 Node 全局自由标识符、或新增超 400 行非测试源码文件均返回非零退出码并精确定位违规文件。

**US-02**：作为 `omp-botd`、受管 Worker 与前端 UI 的实现者，我希望消费唯一权威包 `@omp-bot/contracts` 提供的强类型定义与纯函数校验器，以便 Worker IPC 与 Loopback UI 协议在三端语义 100% 一致并与 `oh-my-pi@v19.6.0` 永久黄金快照精确对齐。

**验收标准**：
- [ ] 单测对照永久快照 [`docs/codespec/specs/v19.6.0-golden-snapshot.json`](../../specs/v19.6.0-golden-snapshot.json) 做双向差集校验：36 种顶层事件、13 种 `message_update` 子事件、8 类阻塞交互原语、8 类单向信号、2 类同步镜像状态与 13 项划出方法零差集对齐，且覆盖 JSON `undefined` 序列化往返、真实 `agent_pause`、`askDialog` `chat`/超时带答案提交、`approve` 按原请求授权范围校验、`queue_update` 与两类回退夹具；
- [ ] 校验器强制执行从 `0` 起步的定向 `seq` 跟踪、`operationId ↔ clientRequestId` 关联、`outcome_unknown` 失联裁决、分级整帧 JSON UTF-8 预算（常规投影帧 ≤64 KiB + 通用 `ArtifactRef` 外置，落盘工具帧 ≤4 KiB 含控制字符转义动态缩减）、`extension_ui_cancel` 撤销与重连待处理快照，以及 `omp-botd ↔ UI` 强类型判别联合命令/投影事件校验。

**US-03**：作为桌面工作台架构守门人，我希望 `packages/worker` 在脚手架阶段就落地逐字节对齐 `v19.6.0` `session-paths.ts` 的规范化分桶与双根防越界纯函数，以便 `S1-M1` 接入真实 `sessionDirForCwd` 与物理 `realpath`/junction 守卫前即具备确定性基线。

**验收标准**：
- [ ] 分桶纯函数逐字节匹配 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 全部 9 组 Windows/POSIX 黄金向量（含扩展前缀 `\\?\`、嵌套 `%TEMP%` 优先于 Home、UNC、中文路径），且在 `guiSessionsRoot` 与必填 `defaultTuiSessionsRoot` 重合或发生 `..` 路径穿越时确定性拒绝。

### 2.3 不在范围内

- 不在 `S1-M0` 执行 `runtime/bun-worker` 的真实 `bun install`、不运行真实 `createAgentSession` 或预打包 Bun Worker 瘦身微探针（归属 `S1-M1` 首项任务，本里程碑明确仅验证离线骨架、黄金快照差集与 DTO/纯函数）；
- 不实现真实 `omp-botd` HTTP/WS 服务端、SQLite 表、非 OMP 独立 OS 锁、`/schedule` 唤醒对账与共享配置兼容性预检（归属 `S1-M1`）；
- 不实现 Electron 窗口业务页面、React 聊天/审查/终端界面、轮次前镜像文件快照采集或 WebGL2 粒子特效（归属 `S1-M2 ～ S1-M4`）；
- 不引入 `electron-builder` NSIS 打包与自动更新逻辑（归属 `S1-M5`）；
- 不引入 S2 数字员工持久化表与飞书/GitHub 连接器（归属 `S2`）。

---

## 3. 影响分析

### 3.1 受影响的规格

| 规格章节 | 变更类型 | 说明 |
|---|---|---|
| `spec.md` §2 已实现能力清单 | 新增（验证通过后合入） | 登记 `S1-M0` 工程底座、静态边界守卫与三端跨进程契约能力 |
| `spec.md` §3 业务基线与规格正文 | 新增（验证通过后合入） | 合入 `delta-spec.md` 中模块边界、三端协议、整帧预算、四态隔离与规范化分桶守卫业务规则 |

### 3.2 受影响的设计

| 设计章节 | 变更类型 | 说明 |
|---|---|---|
| `design.md` §2 架构基线 | 细化（验证通过后合入） | 落实五包单向依赖拓扑、五宿主独立编译配置、`runtime/bun-worker` 双轨隔离与 AST 静态边界守卫 |
| `design.md` §3 模块索引 | 新增（验证通过后合入） | 登记五包、独立 Bun 清单与实际可执行根脚本命令 |
| `service_context.md` / `coding.md` / `unittest.md` / `AGENTS.md` / `README.md` | 更新（验证通过后同步） | 替换「脚手架待定」占位文案，补齐真实命令、测试工具链与包边界 |

### 3.3 破坏性变更

- **是否有破坏性变更**：否（仓库当前为绿地文档阶段，无既有业务源码或存量用户数据）。

### 3.4 依赖关系

- 依赖本机 Node `>=24` 与 `pnpm`（`S1-M0` 步骤 1 实测本机版本并固化至根 `package.json` 的 `packageManager` 字段）；
- 依赖 [ADR-001](../../../adr/0001-core-tech-stack.md)（`D1–D7`）、[步骤 1b 探针报告](../../../research/step-1b-windows-sdk-probe-report.md) 与永久真值快照 [`docs/codespec/specs/v19.6.0-golden-snapshot.json`](../../specs/v19.6.0-golden-snapshot.json)。

---

## 4. DFX 约束（本次新增）

### 4.1 工程可靠性与编译性能

| 约束项 | 指标 | 优先级 |
|---|---|---|
| 全仓门禁 `verify`（边界守卫 + Biome + 六套生产 + 测试 `typecheck` + 全量 Vitest，不含 `pnpm install`） | 预热前首次冷跑总耗时 ≤ 15 秒（退出验证第一步实测记录） | P0 |
| 静态架构边界违例检出 | 5 类红线（SDK 隔离、`"19.6.0"` 精确锁、Preload 闭包与 `contracts`/`web` 零 Node、单向依赖、400 行上限）100% 静态检出且退出码非零 | P0 |

### 4.2 可维护性与合规

| 约束项 | 要求 | 优先级 |
|---|---|---|
| 编码规范对齐 | 严格遵循 `AGENTS.md` §4 与 `docs/codespec/guidelines/coding.md`：非测试/非 `.d.ts` 源码单文件 ≤400 行、工具纯函数独立拆文件、全部接口成员与公开契约字段附中文 TSDoc | P0 |
| 零源码抄袭与零明文凭据 | 不复制任何无 LICENSE / AGPL 外部项目源码；配置与测试夹具严禁出现真实密钥、Token 或个人隐私路径 | P0 |

---

## 5. 里程碑

| 里程碑 | 交付内容 | 完成标志 |
|---|---|---|
| **M0-A 骨架、五宿主编译与 AST 守卫** | 根工作区配置、五宿主独立 `tsconfig`、独立 `runtime/bun-worker/package.json`、五包最小骨架与基于 TS 编译器的 `scripts/check-boundaries.mjs` | 边界守卫对合法拓扑放行、对全部 5 类合成违规夹具（含 Preload 传递导入 `node:fs` 与访问全局 `Buffer`）均精准拦截 |
| **M0-B 三端契约包与分桶守卫** | `@omp-bot/contracts`（Worker IPC + Loopback UI 协议 + 36+13+8 黄金快照对齐 + 纯函数校验器）+ `packages/worker` 清单校验与规范化分桶纯函数 + 全量 Vitest | `verify` 全部退出验证通过且冷跑 ≤15 秒，随后完成全仓基线文档同步与变更归档 |
