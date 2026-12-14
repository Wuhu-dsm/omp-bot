# omp-bot 全周期开发路线图（Roadmap）

- **状态**：原基线于 2026-12-14 复核；2026-12-15 逐项确认桌面指令范围，并调整后续里程碑。新增范围尚未实现验收。
- **适用范围**：`omp-bot` 全生命周期阶段切分（`S1-M0 ～ S1-M5` → `S2` → `S3`）、里程碑依赖、范围边界与退出验收门禁
- **上位基线**：
  - [ADR-001：核心技术选型锁定记录（D1–D7）](./adr/0001-core-tech-stack.md)（`D3-B` 无补丁官方 Bun SDK + `v19.6.0` 首个验收基线、[19.6.1 受管升级](https://github.com/Wuhu-dsm/omp-bot/issues/1) + 方案二配置共用与会话隔离）
  - [S1：OMP 桌面工作台九项决策与边界确认](./s1-workbench-boundaries.md)（含 Q1–Q5 交互与视觉定稿）
  - [OMP 内置指令与桌面交互决策表](./codespec/specs/omp-command-parity.md)（指令范围、入口与验收归属以本表为准）
  - [OMP v19.6.0 能力调研与工程边界](./research/v19.6.0-sdk-parity-and-scope.md)（原分批建议已由逐项决策取代）
  - [步骤 1b：Windows 受管 Bun 1.4.5 与 OMP v19.6.0 SDK 强制探针实测报告（P1–P5）](./research/step-1b-windows-sdk-probe-report.md)
  - [多会话 Worker 内存消耗、竞品架构调研与闭环规划](./research/multi-session-worker-memory-and-architecture.md)
- **当前进度**：
  - ✅ 步骤 0：架构选型与 S1 产品边界锁定（`ADR-001`、`S1-01 ～ S1-09`、`CONTEXT.md`）
  - ✅ 步骤 1b：Windows 受管 Bun `1.4.5` + `v19.6.0` SDK 强制探针 `P1–P5` 全通过
  - ✅ 步骤 2：S1 交互细节拷打（Q1–Q5）与高保真可交互原型定稿（本地设计参考 `attachments/s1-prototype/`）
  - ✅ **`S1-M0` 已完成并归档**：Monorepo 五包骨架、6+1 套 `typescript@6.0.3` 严格编译配置、`runtime/bun-worker/package.json` 精确锁清单、AST 静态边界守卫、`@omp-bot/contracts` 三端契约与 `packages/worker` 清单/路径守卫均已落地并通过 `pnpm verify`。
  - **放行记录**：`S1-M0` 三轮代码双审结束，末轮修复经用户裁决接受，未追加复审。
  - **`S1-M1` 双层运行时已归档**：第 2 轮 Astra、Grok 均无残余 P0/P1，见[验收记录](./codespec/changes/archives/2026-12-14-s1-m1-managed-runtime/validation.md)。
  - **当前节点**：`S1-M2` 主工作台已归档。Windows x64 真连桌面验收通过，第 3 轮 Astra、Grok 均无 P0/P1，明确放行；见[验收记录与六态实景](./codespec/changes/archives/2026-12-15-s1-m2-workbench/validation.md)。下一节点为 `S1-M2.5` 指令中心、上下文、账户额度与基础会话控制。

---

## 一、阶段拓扑与关键依赖

```mermaid
flowchart LR
  S1M0["S1-M0\nMonorepo 脚手架\n与核心契约"] --> S1M1["S1-M1\n双层运行时\n与内存/锁闭环"]
  S1M1 --> S1M2["S1-M2\n主工作台 MVP\n对话 + 36+13 事件 + 快照采集"]
  S1M2 --> S1M25["S1-M2.5\n指令中心、上下文与账户额度\n基础会话控制"]
  S1M25 --> S1M3["S1-M3\n右侧工程工作流\n审查 + 微调 + 终端 + 撤回 UI"]
  S1M3 --> S1M4A["S1-M4A\n模型、配置、能力中心与导入"]
  S1M4A --> S1M4B["S1-M4B\n计划、旁路与高级编排"]
  S1M4B --> S1M4C["S1-M4C\n逐项验收与覆盖核销"]
  S1M4C --> S1M5["S1-M5\nWindows 打包\n压测与 S1 收口"]
  S1M5 --> S2["S2\n数字员工三层模型\n+ 飞书/GitHub 渠道"]
  S2 --> S3["S3\nmacOS / Linux 适配\n签名与双轨更新"]
```

### 全局不可违背红线（贯穿所有里程碑）

1. **单一防腐层与精确锁版本**：`@oh-my-pi/pi-coding-agent@19.6.1`、11 个同版本子包及平台 `.node` 叶子包严格封闭在受管 Bun 运行时目录（`runtime/bun-worker/`）与 `packages/worker` 单一防腐层内，禁止进入 Electron Main、Preload、Node 控制面 `omp-botd` 或前端包；严禁 Fork/Patch 上游 OMP。
2. **会话独立隔离、应用锁与写者存活分离**：共用 `~/.omp/agent/` 配置，GUI 会话严格写入 `<guiSessionsRoot>/<encodedDirName>`（禁用 `createEmptySessionFile`，显式绑定 `/move`/`/wt` 目标目录，写入前执行物理路径 + `realpath`/junction 校验），保证外部 TUI 默认目录零写入；`omp-botd` 使用独立、非 OMP 的 OS 锁机制并将应用锁与 Worker 写者存活证明分离——锁后端异常或旧 Worker 退出未经确认时必须 fail-closed 降级只读，绝不重授写权。
3. **未知不盲重放与分级整帧预算防 OOM**：`omp-botd` 派发副作用命令前持久化操作意图（`operationId` + `clientRequestId`），Worker 异常断连时由 `omp-botd` 裁定未确认操作为 `outcome_unknown`（`autoRetryForbidden: true`）并交人工核对，迟到回执走对账；SDK 原始事件与线上投影 DTO 严格分层（`message_update` 线上仅发增量不重复传完整 `partial`），所有通道均支持通用 `ArtifactRef` 外置：常规控制/投影帧最终序列化 JSON UTF-8 上限 ≤ `64 KiB`（超限自动外置），工具大结果落盘后的事件帧按最终 JSON UTF-8 字节动态裁剪预览并严格 ≤ `4 KiB`。
4. **全简体中文与实景截图门禁**：所有面向用户的界面文案采用简洁自然的简体中文（仅保留 `AGENTS.md` 允许的技术专有标识符）；凡涉及 UI 视觉与交互的里程碑均须附真实浏览器实景截图验收。
5. **SDD 单主线推进与明确划界**：`dev` 分支同一时间只推进一个 `docs/codespec/changes/<变更ID>/` 目录；里程碑须先通过全部退出验证，再归档至 `docs/codespec/changes/archives/YYYY-MM-DD-<变更ID>/` 并修订更新 `spec.md`、`design.md`、`service_context.md`、编码/测试规范及 `AGENTS.md`。
6. **按用户能力而非命令数量验收**：锁定版 95 个主指令、10 个别名；S1 做 85 项（71 项只用原生控件，14 项由 `/` 面板唤起）。下文沿用上游主名标识能力，**不表示每个名字都可在输入框执行**。已支持的原生操作不另留同名命令。范围和每项操作结果见[逐项决策表](./codespec/specs/omp-command-parity.md)。
   - **延后 4 项**：`/live`（含听写）、`/collab`、`/join`、`/leave`。
   - **不做 6 项**：`/perf`、`/force`（含 `/force:`）、`/changelog`、`/debug`、`/record`、`/restart`。受管内核的生命周期管理不等于实现 TUI 原位重启。
   - **其他边界不变**：第三方扩展 `ctx.ui.custom()` 纯终端组件及 `setFooter`/`setHeader`/`onTerminalInput`/`composer`/TUI `theme` 等终端专用方法不计入 GUI 验收；无补丁不可达的原生 `ChangeJournal` 逐轮回退按 S1-07 独立实现。

---

## 二、S1：OMP 开发工作台（Windows x64 先行，dev 受管基线 `v19.6.1`）

`19.6.1` 经用户裁决例外合入，保留两项冷恢复风险：[来源替换](https://github.com/Wuhu-dsm/omp-bot/issues/2)、[嵌套等级后缀](https://github.com/Wuhu-dsm/omp-bot/issues/3)。见[联验记录](codespec/changes/issue-1-sdk-1961/tasks.md)。

### S1-M0：Monorepo 脚手架、工具链与核心契约（✅ 已完成并归档）

- **状态**：✅ 已完成验收并归档至 `docs/codespec/changes/archives/2026-12-14-s1-m0-workspace-scaffold/`，规格与设计已合入全量 [`spec.md`](./codespec/specs/spec.md) / [`design.md`](./codespec/specs/design.md) · **永久真值快照**：[`docs/codespec/specs/v19.6.0-golden-snapshot.json`](./codespec/specs/v19.6.0-golden-snapshot.json)
- **核心交付**：
  1. `pnpm` Workspace 五包骨架：`packages/contracts`、`packages/worker`、`packages/daemon`、`apps/web`、`apps/desktop`（Electron Main 与 Preload 拆分为两套独立编译配置）；外加独立受管 Bun 轨清单 `runtime/bun-worker/package.json`（精确锁死 `"19.6.0"` 主包、11 子包与平台 `.node` 叶子包，避免与根 `pnpm` Node 依赖树冲突）；
  2. 锁定支持 Compiler API 的 **`typescript@6.0.3`** + **6 套独立生产 `tsconfig`**（1 套宿主无关 `contracts` + 5 套实际宿主，生产配置均排除测试，另配 `tsconfig.test.json`）、Biome 与 Vitest（覆盖 `packages/**`、`apps/**`、`scripts/**`）；
  3. 基于 TypeScript 6.0.3 Compiler API 的静态边界守卫 `scripts/check-boundaries.mjs`（校验 SDK 隔离与 `"19.6.0"` 精确锁、Preload 可达闭包零 Node 内置与零 Node 全局自由标识符、`contracts`/`web` 零 `node:*`、单向包依赖、单文件 ≤400 行与中文 TSDoc）；
  4. `@omp-bot/contracts` 冻结三端跨进程契约与纯函数校验器：
     - `omp-botd ↔ omp-runtime-worker` 租约与定向序号帧协议（`(sessionId, leaseEpoch, workerInstanceId, direction)` 从 `0` 起步递增 `seq`、`operationId` + `clientRequestId` 关联、`outcome_unknown` 失联裁决与迟到回执对账、常规投影帧 ≤64 KiB + 落盘工具帧 JSON UTF-8 ≤4 KiB 通用外置预算、Worker 四态 + 退出确认/隔离态）；
     - 逐字对齐永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 的 **36 顶层 `AgentSessionEvent`（区分 SDK `undefined` 与 JSON 线上表示、含真实 `agent_pause` 与 `WakeSources`）+ 13 增量 `AssistantMessageEvent` 子事件 + 8 类 `ExtensionUIContext` 阻塞交互原语（含按原请求校验授权范围、`askDialog` `chat`/超时带答案提交与 `declinableFormDialog` 拒绝/取消）+ 8 单向信号 + 2 同步镜像状态（`ui_state_sync`）**；
     - `omp-botd ↔ UI` Loopback HTTP/WS 判别联合契约（强类型命令联合、投影事件联合与游标 `eventCursor`、错误码、断线重连待处理快照恢复）；
  5. `packages/worker` 离线受管清单校验与规范化路径分桶纯函数（必填双根校验 + 逐字节对齐 `session-paths.ts:96–175` 9 组黄金向量）。
- **明确边界**：M0 仅验证离线骨架、黄金快照差集与 DTO/纯函数，不执行 `runtime/bun-worker` 的真实 SDK 安装。
- **退出验收门禁**：
  - 全仓 `check:boundaries`、Biome `lint`、五宿主 `typecheck` 与全量 Vitest（含 `scripts/__tests__` 边界反例与黄金快照差集）全绿，冷跑总耗时 ≤15 秒；
  - 按 [代码双审规则](../AGENTS.md#5-开发工作流) 放行后，同步全量 `spec.md`、`design.md`、`service_context.md`、`coding.md`、`unittest.md`、`AGENTS.md`、`README.md` 并归档变更。

### S1-M1：双层运行时、会话隔离与内存闭环（已完成并归档）

- **依赖**：`S1-M0`
- **核心交付**：
  1. **受管 Bun 轨初始化、冻结安装与类型门禁（首项前置任务）**：先在独立目录 `runtime/bun-worker/` 执行首次 `bun install` 生成并提交受版本控制的 `runtime/bun-worker/bun.lock`，再在干净目录验证 `bun install --frozen-lockfile`；通过 `packages/worker/tsconfig.json` 显式路径/模块解析映射（`paths` / `typeRoots`）及 Bun 打包/解析配置对接兄弟目录 `runtime/bun-worker/node_modules`（不依赖切换 cwd），在禁用 `any` 兜底前提下完成受管 Bun `>=1.4.4` 真实 SDK 导入、类型检查与启动验证；
  2. **共享配置兼容性预检（S1-09 红线）**：在 SDK 首次访问真实 `~/.omp/agent/` 之前执行版本/格式兼容性预检（防上游自动迁移改写不兼容新版配置）；
  3. **Node 24 `omp-botd` 控制面**：
     - Loopback HTTP + WS/SSE 服务（严格 `Host`/`Origin`/本地令牌校验、重复 `clientRequestId` 幂等、事件游标断线恢复）；
     - `omp-bot.sqlite`（WAL + Drizzle ORM）关系表：只读会话索引、操作意图与对账账本（终态与 `@omp-bot/contracts` 严格一致：`dispatched | completed | failed | cancelled | outcome_unknown`）、定时唤醒与逐次投递意图账本（`(sessionId, scheduledPromptId, deliveryEpoch)`）、轮次差异索引；严禁 `payload_json` 业务状态双写；
     - **非 OMP 独立 OS 锁 + Worker 写者存活证明**：进程级互斥锁独立于 `@oh-my-pi/*`，区分「应用锁」与「Worker 进程存活/退出确认」；支持 Worker 强杀回收、daemon 强杀而旧 Worker 存活时的自围栏与退让验证、锁后端异常 fail-closed 只读；
     - 双维度资源准入控制器（系统可用物理内存 + Windows 剩余 Commit Limit，默认 `maxActiveWorkers=3` 可配置）与四态 Worker 生命周期机（`cold → starting → hot → draining`，安全空闲 30–60 秒回收、至多 1 个空闲热槽、钉住态禁止回收、未确认退出绝不回 `cold` 重授写权）；
     - `/schedule` 单调度源下沉与导入隔离：**`omp-botd` 独占定时调度触发权，受管 Worker 严禁调用原生 `scheduledPrompts.start()` 自动定时器（避免双调度源与连续 `#fire()` 崩溃窗口）**；Worker 仅通过原生 `scheduledPrompts.add`/`cancel` 将定时定义持久化至 JSONL 并同步给 `omp-botd` 索引；等待期保持 `0` 活跃 Bun Worker；无论冷唤醒还是热会话中，每次到点均由 `omp-botd` 先持久化 `(sessionId, scheduledPromptId, deliveryEpoch)` 意图后再发送 `deliver_scheduled_prompt` 命令，收执成功再移除该条定时快照，途中崩溃一律标 `outcome_unknown`；导入与历史分叉会话默认不激活继承的 `scheduled_prompts`（不纳入 `omp-botd` 唤醒索引，需用户显式重新确认方生效）；
  4. **独立受管 Bun `omp-runtime-worker` 防腐层**：
     - 封装 `v19.6.0` SDK 单一适配器；调用真实 `sessionDirForCwd(cwd, guiRoot)` 并在每次写入前独立执行物理文件系统隔离守卫（`realpathSync`、不存在目标的最近已存在祖先、junction、Windows 8.3/大小写/UNC/扩展前缀/尾斜杠/嵌套 `%TEMP%`），禁用 `createEmptySessionFile`；
     - 双通道（`content` + `details`）前置工件化与 **整帧 UTF-8 ≤4 KiB** 预算执行（含 ≥256 KiB 落盘与 `40,037 B` 残余正文外置）；
     - 完成 Q4 杠杆 B 配套瘦身微探针（`bun build` 预打包单文件 Worker × `--smol` × 空闲 `Bun.gc(true)` 2×2 实测并固化最优启动参数）；
     - `omp-botd` 派发前持久化意图、Worker 失联时由 `omp-botd` 裁定在途副作用为 `outcome_unknown` 且迟到回执经对账。
- **退出验收门禁**：
  - P1–P5 自动化回归测试全绿：外部 `~/.omp/agent/sessions/` SHA-256 树级零写入；三组锁场景（Worker 强杀、daemon 强杀且旧 Worker 存活、锁后端异常）全通过；双 30 MiB、控制字符转义与 `40,037 B` 残余工具载荷落盘后整帧 JSON UTF-8 ≤4 KiB；定时任务覆盖冷恢复崩溃、热会话新增与多条同时到期第 2 条投递后崩溃、及原会话与导入副本同时到期零重复执行；共享配置不兼容预检阻断生效；
  - 历史浏览、审 Diff、定时等待期实测活跃 Bun Worker = `0`。

### S1-M2：主工作台 MVP（对话流、`36+13` 事件、锁定交互与轮次前镜像采集，已完成并归档）

- **依赖**：`S1-M1`
- **核心交付**：
  1. **Electron 44/45（锁定通过 Windows 安装门禁的 45 安全补丁版）薄壳与托盘骨架**：`sandbox: true` + 零 Node 依赖 Preload 桥接、UtilityProcess 托管 `omp-botd`、关窗留托盘常驻、彻底退出干净停止全部子进程、`render-process-gone` 自动恢复重载；
  2. **轮次身份与文件前镜像采集底座（提前至首次允许写工具前，保障 S1-07 不断档）**：在工作台首次放开真实写文件工具之前，落地轮次 ID 追踪、编辑前文件基线采集与主助手/子任务写入归属记录（不混入未证明归属的外部写入），为 M3 审查与撤回还原提供完整无缺口的数据底座；
  3. **定稿视觉与布局框架（对应 Q1 / Q2 / Q5 与定稿原型）**：
     - 单主会话 Antigravity 三栏结构（左栏置顶/项目直达会话/状态光点/内核胶囊，中区主舞台，右侧可折叠停靠栏与悬浮「概览」浮卡，无底部面板）；
     - 双主题完整色盘：深色曜石黑 + `omp.sh` 全工作台 GPU WebGL2 粒子弧浪（含 2D 回退）；浅色采用 **方案 E · 纯静光晕无颗粒**；
     - 新建会话欢迎页：赛博粒子 + 湿镜反射立体 **π 雕塑 Logo**、项目/分支/工作树入口、`S1-04` 共享目录并行提示；
  4. **编辑框与流式消息流**：
     - 编辑框已具备命令菜单、发送模式胶囊和 **款式 1 · 环形微仪（Orbital Ring）**（上下文 % + 本会话累计 `$`，悬停/点击浮现窗口/缓存/累计输入输出 Token 明细）。这只覆盖会话摘要，不等于已交付 `/context` 的分类浏览或 `/usage` 的供应商额度；
     - TanStack Virtual 虚拟列表 + 热帧节流渲染全量 **36 顶层 + 13 `message_update` 子事件**（含真实 `agent_pause` 多原因语义、`queue_update` 不可删已采纳前缀、两类回退事件、双通道 `ArtifactRef` 分页查看、`outcome_unknown` 人工核对卡）；
     - **8 类 `ExtensionUIContext` 阻塞交互卡**（含 `declinableFormDialog` 区分拒绝与取消）独立于聊天滚动区锁定在编辑框正上方，支持 Worker 主动撤销（`extension_ui_cancel`）与重连待处理快照恢复；不抢占其他会话焦点，配合侧栏「待处理会话」状态与系统原生通知（S1-06）；同步承接非阻塞 UI 信号（`notify`/`setStatus`/`setWorkingMessage` 等）。
- **退出验收门禁**：
  - 端到端真连 `omp-botd` + Bun Worker 跑通新建会话、流式输出、打断/插话、审批放行/拒绝/撤销、`outcome_unknown` 核对与单轮文件前镜像采集；
  - 交付深/浅双主题、欢迎页、流式对话、锁定问题/审批卡的真实 Chromium / Playwright 实景截图。

### S1-M2.5：指令中心、上下文、账户额度与基础会话控制

- **依赖**：`S1-M2`。验收[逐项决策表](./codespec/specs/omp-command-parity.md)标为 M2.5 的 29 项，包含对 M2 已有入口的核销。
- **先打通最小场景**：不发送消息，直接从编辑框环形微仪进入「上下文详情」或「账户额度」。前者回答“哪些内容占了窗口”，后者回答“哪个账户还有多少额度、何时重置”。二者都只做原生入口。
- **核心交付**：
  1. **输入框与指令面板**：区分原生入口、指令入口、延期和不做。按中文与主名搜索，支持参数、键盘、输入法与取消；本阶段可执行 `/shake`、`/handoff`、`/trace`。原生项只提示路径；未交付、排除项和别名都不自动当提示词发送。不得全量打开 SDK 字符串命令透传。
  2. **上下文与额度**：`/context` 可下钻六类内容、压缩预留、剩余量及节省估算，联动压缩、精简和交接；`/usage` 分账户展示额度窗口、刷新与重置权益。查看与消耗严格分离。会话详情、历史统计和执行轨迹不混用数据口径。
  3. **基础控制**：新建、恢复、重命名、置顶、清空、删除、刷新供应商连接和明确失败后的重试。桌面设置可指定运行中默认「插话」或「排队追问」，单次发送可临时切换，不改变终端偏好。
  4. **任务与工具**：从概览查看工具可见性、任务清单、作业和子代理。工具详情折叠另设控件；补齐本地导出、诊断包、复制、链接、快捷键和彻底退出。
- **退出验收门禁**：
  - 跑通决策表中的跨入口判例，特别是缺少额度数据、重置确认后失联、两种默认发送方式与临时切换、空闲边界、已采纳项不可撤回、已知指令零误发、工具可见性与消息折叠互不混淆。
  - 逐项记录成功与失败路径；提供环形微仪两种详情、指令面板、运行中发送偏好、队列与任务状态的真实渲染截图。后续阶段的指令不能提前显示为可用。

### S1-M3：右侧工程工作流、分支保护与撤回/分叉 UI

- **依赖**：`S1-M2.5`。验收决策表标为 M3 的 11 项。
- **核心交付**：
  1. **右侧全高停靠栏与悬浮「概览」浮卡**：
     - `变更审查`：严格区分「未提交（Git 工作区，唯一开放暂存/取消暂存/丢弃/提交写操作）」「分支（只读）」「会话改动（基于 M2 采集的轮次净变更，按轮次过滤，只读，不依赖 Git）」三视角，支持按轮次跳转与清除过滤；
     - `文件微调`：CodeMirror 6 轻量文件编辑（不丢未保存缓冲区、单文件保存后即时同步审查差异）；
     - `开发终端`：`node-pty` + `xterm.js` 普通开发 Shell（跑测试/构建/Git，与会话执行解耦，不设 GUI→TUI 切换）；
  2. **`S1-04` 分支与工作树治理**：新建会话按需选分支或创建独立 Git 工作树（失败严禁静默回退原目录）；共享目录运行期禁止工作台直接切分支，引导新建工作树；
  3. **`S1-07` 撤回到消息前与历史分叉 UI 与执行闭环**：
     - 消费 M2 采集的轮次前镜像快照，实现「撤回到消息前」单次确认弹窗（列明受影响文件与覆盖风险，可选「同时还原文件」；不重写 Git 历史、不撤销外部命令副作用；恢复冲突绝不截断对话或覆盖草稿）；
     - 「从此处分叉」支持原目录分叉与新建工作树复制当前代码分叉，并明确提示代码基线语义。
- **退出验收门禁**：
  - 自动化集成测试 + 真机演练闭合 S1-01/S1-04/S1-07 全部验收判例（修改 6 文件 → 按轮次审查 → 微调 2 行 → 终端跑测 → 提交；共享目录 A/B 撤回与单次确认还原；第 5 轮从第 2 轮分叉提示）。
  - 覆盖附加目录增删、迁移会话与携改动移入新工作树、历史树只读浏览和分支切换、会话文件编辑。验证「仅提交本会话改动」不夹带其他人的改动，迁移与清理部分失败分别呈现。

### S1-M4A：模型、配置、能力中心与终端导入

- **依赖**：`S1-M3`。验收决策表标为 M4A 的 31 项。
- **核心交付**：
  1. **模型与推理**：统一模型选择、仅本会话切换、推理强度、预设、速度、采样、扩展上下文、一次性交接、顾问与技能清单；区分可用性、保存范围及生效值。
  2. **能力与授权**：代理配置、插件市场与重载、记忆维护、远程主机、浏览器显示方式、操作电脑权限、清除已记住的批准和加密分享。启用能力不等于授权某次操作。
  3. **原生能力中心与设置弹窗（对应 Q3 与 S1-08）**：
     - 定时任务页（`/schedule` 增删改查 + 0 核下沉唤醒与对账状态展示）；
     - 扩展与能力页（`/mcp` 增删/启停/测试/重连/OAuth、技能、扩展、插件）；
     - 统一设置弹窗：外观、模型与 `/login`（通过 `authStorage.oauth.login` + `getOAuthProviders()` 动态驱动全部内置登录供应商，`v19.6.0` 共 104 项内置登录入口，覆盖全部 OAuth 交互流与 API-Key/静态令牌登录流）、`/secrets`（含 `@s:` Keychain 与 `#<n>` 临时脱敏，禁明文回填）、**生效配置与覆盖来源展示（S1-08：覆盖来源文件以 `getConfigFiles()` 实际发现为准，当前生效值以运行时 `Settings` 为准，遵循 `CONTEXT.md` 生效配置不必等于最近保存值）**、内核基线与并发上限设置；
  4. **从终端导入（S1-02 / S1-09）**：通过 `SessionManager.forkFrom` 只读拷贝外部 TUI 会话至 GUI 独立目录并生成新 ID；**继承的 `scheduled_prompts` 默认保持停用（Worker 不调用原生 `start()`，且 `omp-botd` 不将其纳入定时唤醒索引），需用户在界面显式确认后才重新激活**；导入前历史轮次强制禁用「同时还原文件」并标注原因；不兼容新格式会话明确阻断只读，不伪造空会话。
- **退出验收门禁**：
  - 验证普通选择与临时切换、全局保存被项目覆盖、登录取消与密钥不回填、外发确认及未知不重发、扩展重载失败、定时等待与继承定义停用。归档定时页、能力中心、设置弹窗、终端导入撤回拦截等实景截图。

### S1-M4B：计划、旁路与高级编排

- **依赖**：`S1-M4A`。验收决策表标为 M4B 的 14 项。
- **核心交付**：
  1. `/plan` 进入带逐段批注的主区计划卡，底部锁定「实施此计划？」确认；从计划卡重新审阅，不另开 `/plan-review` 指令。`/btw` 在右栏独立问答、浏览历史并跳回发起位置，不污染主上下文。
  2. `/goal`、`/guided-goal`、`/vibe`、`/precise`、`/loop`、`/tan`、`/omfg`、`/cleanse`、`/ratchet` 由指令面板唤起；模式状态与互斥提示在底栏可见。运行区原生暂停与恢复覆盖当前会话主助手、子代理和顾问。项目菜单提供安全报告。
- **退出验收门禁**：
  - 验证批注退回与明确实施、模式冲突、预算停止、条件执行失败、暂停与恢复、旁路不回灌、主子任务审批与异常中断。归档计划、旁路、子代理及模式切换实景截图。

### S1-M4C：逐项验收与覆盖核销

- **依赖**：`S1-M4B`。本阶段不另分配指令，也不把前面缺失的实现视为已验收。
- **退出验收门禁**：
  - 逐名核对锁定版注册表、别名、参数与子操作；将 85 项纳入能力逐行关联成功、失败及适用的恢复证据和真实截图。确认其余 10 项无执行入口、无误发，不能把桌面本地快捷操作计作上游指令。
  - 对照 `S1-01 ～ S1-09` 全部验收判例；发现缺项回到对应能力修复复验，不以命令面板、文本转发或可在终端运行代替图形化交付。

### S1-M5：Windows x64 打包分发、长稳压测与 S1 收口

- **依赖**：`S1-M4C`
- **核心交付**：
  1. `electron-builder` Windows x64 NSIS 安装包构建，实现应用轨与受管运行时资源轨（Bun `>=1.4.4` + `runtime/bun-worker` 锁版本 `19.6.1` + `pi-natives-win32-x64`）独立校验与回滚机制；
  2. 干净 Windows x64 环境冷装冒烟：安装 → 首次启动 → 关窗留托盘后台继续执行 → 彻底退出零僵尸子进程与零文件句柄锁；
  3. 长会话与并发内存压测：50 条历史会话切换、3 活跃 Worker 并行 + 空闲回落验证、大历史滚动 Renderer 堆稳定与 `render-process-gone` 恢复演练；
  4. 归档 S1 全部变更目录至 `docs/codespec/changes/archives/`，修订更新全量 `spec.md`、`design.md`、`service_context.md` 与 `AGENTS.md`。
- **退出验收门禁**：
  - Windows x64 安装包干净机器冷装一次通过；全部单测、契约测试、Playwright 视觉回归与压测报告通过并归档，**S1 正式发布**。

---

## 三、S2：数字员工闭环与外部渠道（飞书 + GitHub）

- **准入前提**：S1 稳定发布；重启 S2 访谈并明确 [s1-workbench-boundaries.md 附录 §附-4](./s1-workbench-boundaries.md) 中的 3 项未决业务边界（自主派单授权生效范围、委托附带材料裁剪与工作区移交规则、独立 CLI 派工边界）。
- **核心交付**：
  1. 在 `omp-botd` 落地数字员工三层模型（心智 Executive / Worktree 工人+完成门 / 表达 Expression）与四端口（`WakeIngress` / `LeaseScheduler` / `KanbanGovernance` / `ConnectorGateway`）+ 统一人工收件箱；
  2. 严格落实「个人授权 ≠ 员工授权」隔离，数字员工永远运行在独立受管 Bun Worker 进程（不共享个人 MCP/密钥上下文），空闲等待期 `0` Worker 驻留；
  3. 接入首期双外部渠道：**飞书（长连接事件 + OpenAPI 消息/卡片）**与 **GitHub（Issue / PR 监听与受控回写）**；凭据经 Electron `safeStorage` 隔离加密；所有外发经 Outbox `idempotency_key` 对账，断连标 `outcome_unknown`；外部消息正文严格作为不可信输入处理；
  4. 按需评估 S1 延后项：`/live`（实时语音与听写）及 `/collab`、`/join`、`/leave`（多人实时中继协作），不预设已排期。
- **退出验收门禁**：
  - 外部飞书/GitHub 唤醒 → `WakeIngress` 建任务 → 独立 Worktree 工人执行 → 完成门验真 → 人工收件箱放行 → Outbox 幂等回传全闭环实测通过；跨授权隔离与防提示注入用例全绿。

---

## 四、S3：多端签名分发与双轨更新

- **准入前提**：S1/S2 Windows 稳定运行且双轨打包机制经生产验证。
- **核心交付**：
  1. 开放 macOS（`arm64` / `x64`，含代码签名、公证、受管 Bun 与 `.node` `+x` 可执行权限校验及 Keychain `safeStorage` 验证）与 Linux 安装包；
  2. 补齐三端应用轨与受管运行时资源轨的在线增量更新、签名校验、离线失败自动回滚与崩溃遥测（本地可审计）。
- **退出验收门禁**：
  - macOS / Linux / Windows 三端干净环境冷装启动、升级与回滚全链路自动化验证通过。
