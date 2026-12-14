# 多会话 Worker 内存消耗、竞品架构调研与闭环规划

- **日期**：2026-12-14
- **背景**：为 `omp-bot` Q4（Worker 进程池与内存治理）提供实证与架构决策依据，回答三个核心问题：
  1. 其他主流桌面端 Coding Agent 应用是否存在同类多会话内存与隔离问题，它们在生产中如何解决？
  2. 为什么原生 `omp` TUI 看似没有冲突也不占内存？
  3. 在遵守 [ADR-001](../adr/0001-core-tech-stack.md)（`D3-B` 无私下 Fork/Patch 上游 OMP）的前提下，能否用组合架构手段**闭环解决**内存消耗问题？
- **证据分级**：本文严格区分「本机 Windows 11 实测数据」「一手公开文档/源码/Issue 证据」与「待执行微探针验证的优化假设」。

---

## 一、为什么 `omp` TUI 看似「没冲突、不占内存」？

答案分两层：**TUI 不是没占内存，而是天然用「人手开关终端」掩盖了内存，并用「一终端一进程」天然规避了冲突。**

### 1. 冲突消失的架构原因
- 每次在终端启动 `omp`，都是一个**独立 OS 进程**、只跑 **1 个 `agentKind === "main"` 主会话**；子代理是同一主会话的下属，而非同进程并列的另一个主会话（[oh-my-pi README §05](https://github.com/can1357/oh-my-pi/blob/main/README.md)）。
- 因此 `AgentLifecycleManager.global()`、`AgentRegistry.global()`、`IrcBus.global()`、`process.chdir()`、`disabledProviders` 全部只属于这一个终端标签页；退出终端杀掉全局生命周期正好就是退出自己。开第二个终端则是第二个进程，天然零串扰。
- OMP 的后台守护进程 `__omp_worker_daemon` 仅用于原生缓存/后台命令/租约协同，**不是多会话宿主**（[Issue #21596](https://github.com/can1357/oh-my-pi/issues/21596)、[CLI Reference](https://github.com/can1357/oh-my-pi/blob/main/docs/cli-reference.md)）。

### 2. 内存幻觉的真相（本机实测 + 上游 Issue）
- **本机 Windows 11 实时采集（2026-12-14，当前运行的官方编译版 `omp.exe`）**：

| 本机进程角色 | `WorkingSet` (RSS) | 真实物理内存 `PrivateWorkingSet` | 虚拟提交 `PrivateBytes` | 共享页估算 |
|---|---:|---:|---:|---:|
| 活跃 TUI 主会话（`omp.exe __omp_supervised`） | **564.1 MiB** | **390.1 MiB** | **966.4 MiB** | ~174.0 MiB |
| 薄包装父进程（`omp.exe`） | 178.5 MiB | 30.0 MiB | 163.3 MiB | ~148.5 MiB |
| 共享守护进程（`omp.exe __omp_worker_daemon`） | 183.9 MiB | 62.0 MiB | 272.2 MiB | ~121.9 MiB |
| 对照：本机 Rust 版 `codex.exe` | 56.3 MiB | **19.6 MiB** | **28.5 MiB** | ~36.7 MiB |

- **事实结论**：
  1. 原生 `omp` TUI **同样单会话吃 `~390–420 MiB` 真实物理内存和 `~966 MiB` 虚拟提交**，甚至上游公开挂着多条长会话内存增长 Issue（[#17538](https://github.com/can1357/oh-my-pi/issues/17538) 报告多 GiB RSS、[#21660](https://github.com/can1357/oh-my-pi/issues/21660) 报告对照会话 `1.04 GiB`、[#21596](https://github.com/can1357/oh-my-pi/issues/21596) 报告约 50 个并发 TUI 会话导致锁死）。
  2. 为什么 TUI 体感轻？因为终端里用户做完一件事就 `Ctrl+C` 关掉标签页释放进程，平时只开 1–2 个；而桌面端左侧栏常年挂着 30–100 条历史会话，如果天真地把「侧栏有会话」等同于「后台挂着 Worker 进程」，才会把内存炸穿。
  3. **一个重要打包差异**：本机官方编译版 `omp.exe` 在多个 `omp.exe` 进程间共享了 **`122–174 MiB`** 映像页，而我们探针里直接 `bun run` 未打包的 TypeScript `node_modules` 时跨进程共享页仅 **`38 MiB`**（另见官方 [bundle-dist.ts](https://github.com/can1357/oh-my-pi/blob/v19.6.0/packages/coding-agent/scripts/bundle-dist.ts#L92-L139) 与 [compile-binary.ts](https://github.com/can1357/oh-my-pi/blob/v19.6.0/packages/coding-agent/scripts/compile-binary.ts#L57-L98)）。这成为后续单 Worker 瘦身的第一优先级实验方向。

---

## 二、主流桌面端 Coding Agent 应用怎么解决同类问题？

经一手官方文档、源码与 Issue 核对，业界全部收束为**两条路线**——选哪条完全取决于**底层 Agent 引擎从第一天起是否按「请求/会话作用域」设计**：

| 产品 | 底层语言/运行时 | 实际采用的多会话拓扑 | 隔离与内存控制机制 | 一手出处 |
|---|---|---|---|---|
| **Claude Code / Claude Desktop (Code)** | JS / Node-Bun 引擎 | **1 活跃会话 = 1 独立子进程 + Supervisor 自动休眠** | `claude daemon` 监管每条独立会话进程；**会话完成或无连接空闲约 1 小时即停掉进程释放内存**（仅留磁盘记录，点开/回复秒恢复，`Ctrl+T` 可钉住）；文件靠 Git Worktree 隔离，子代理在单会话内运行。 | [Agent View](https://code.claude.com/docs/en/agent-view)、[Desktop](https://code.claude.com/docs/en/desktop)、[Worktrees](https://code.claude.com/docs/en/worktrees) |
| **OpenCode (`anomalyco/opencode`)** | Bun / Rust Desktop | **单用户后台共享 Server + `Location` 作用域** | 从底层设计成单服务按 `location[directory]` 隔离目录（不用 `chdir`）；但**单服务常驻仍吃 `~409–494 MiB RSS`**（[#66901](https://github.com/anomalyco/opencode/issues/66901)），且因目录缓存无上限触发过内存膨胀提案（[#66280](https://github.com/anomalyco/opencode/issues/66280) 提议 LRU=16 将峰值 `494 → 386 MiB`），v1→v2 迁移中也踩过 `AsyncLocalStorage` 跨 `async/await` 丢失上下文的坑（[#25457](https://github.com/anomalyco/opencode/issues/25457)）。 | [CLI Docs](https://opencode.ai/docs/cli)、[API](https://opencode.ai/docs/build/api)、[Troubleshooting](https://opencode.ai/docs/troubleshooting) |
| **OpenAI Codex (`codex-rs`)** | **原生 Rust** | **单 `codex app-server` 进程 + 多线程/协议 Thread** | 协议严格区分「读磁盘历史」与「启动/恢复 Thread」（`thread/start` / `thread/resume`）；因是原生 Rust 无 JS VM 基座开销（本机实测 `codex.exe` 仅 `19.6 MiB PWS`），且文件靠 Worktree 隔离（默认留 15 个）。 | [App Server](https://learn.chatgpt.com/docs/app-server)、[codex-rs/app-server](https://github.com/openai/codex/tree/main/codex-rs/app-server)、[Worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees) |
| **Zed ACP** | 原生 Rust 编辑器 + 外部 Agent 子进程 | **编辑器主进程 + 外部 Agent 子进程（ACP）** | 外部 Agent 作为独立子进程运行，各自拥有运行时与内存；目录靠 Git Worktree 隔离，归档线程时清理 Worktree。 | [External Agents](https://zed.dev/docs/ai/external-agents)、[Parallel Agents](https://zed.dev/docs/ai/parallel-agents)、[ACP Spec](https://agentclientprotocol.com/protocol/v1/overview) |
| **Cline Desktop** | Tauri + Bun Sidecar | **单本地共享 Hub（远程 SSH 另起独立 Hub）** | 本地打包单 Bun Hub 服务桌面端，远程环境独立隔离；具体 Hub 内是否按会话拆子进程未公开。 | [Cline Desktop README](https://github.com/cline/cline/blob/main/apps/examples/desktop-app/README.md) |
| **Cursor / Antigravity / Conductor / Orca** | 闭源桌面壳 | 内部进程拓扑未公开一手证实 | 仅作为交互与工作树参照，不作底层进程模型依据。 | — |

### 为什么 `omp-bot` 现阶段不能照搬 OpenCode / Codex 的单进程复用？
1. 实测 `v19.6.0` 单进程 3 会话确实仅需 `307 MiB PWS`（边际 `+5 MiB/会话`），但实测复现了 **R1（`sdk.ts:6618–6634` `session.dispose()` 无条件调 `AgentLifecycleManager.global().dispose()` 误杀兄弟会话子代理）**、**R2（`AgentRegistry.global()` / `IrcBus.global()` 全局串台）**、**R3（`/move` 与删除 Worktree 调 `process.chdir()`）**、**R4（`capability/index.ts` `disabledProviders` 全局单栈）** 与 **R5（崩溃连坐）**。
2. 上游尚未合入的 [**PR #11302**](https://github.com/can1357/oh-my-pi/pull/11302) 也直接印证：`AgentRegistry.global()` 调用点仍遍布全仓，且将 `AgentLifecycleManager` 移出全局单例需要单独大规模改造。
3. 实测 **Bun `Worker` 线程** 虽能隔离全部单例，但每线程重拉完整 JSC VM 与模块图，3 线程高达 **`775.5 MiB PWS`**（比 3 个独立进程 `883.9 MiB` 仅省 `108 MiB` 且丧失崩溃隔离），**OMP 自身源码 [subagent-worker.ts:48–78](https://github.com/can1357/oh-my-pi/blob/v19.6.0/packages/coding-agent/src/thread/subagent-worker.ts#L48-L78) 也写明每个额外 Worker VM 约占 `100–300 MB`**，因此线程方案明确否决。

---

## 三、组合式闭环架构规划（五大正交杠杆，不局限于单一解法）

核心设计原则：**隔离「正在执行的回合」，而不是隔离「侧栏打开的对话」——让常驻 Bun Worker 数量与历史会话数、项目数、未来定时任务数彻底脱钩，并叠加单 Worker 瘦身与面向未来的演进接口。**

```mermaid
flowchart LR
  UI["Electron Renderer (UI)<br/>历史只读 / Diff / 轻量编辑 / PTY"] -->|HTTP + WS| Botd["Node 24 omp-botd (~60 MiB)<br/>只读 JSONL 索引 / 写锁 / /schedule 唤醒器 / 准入控制器"]
  Botd -->|空闲/浏览/定时等待 = 0 Worker| Zero["零 Bun Worker 驻留 (0 MiB)"]
  Botd -->|执行租约 (sessionId + leaseEpoch)| Pool["受管预打包 Bun Worker 池 (1 活跃主会话 = 1 进程)"]
  Pool --> W1["Worker #1 (执行中 / 待审批)"]
  Pool --> W2["Worker #2 (可选 1 个空闲热槽, 30–60s 回收)"]
  Botd -->|S2 独立信任域进程| S2["S2 数字员工隔离 Worker (按需唤醒)"]
```

### 杠杆 A：把「不需要 Worker 的 90% 场景」全部归零（最立竿见影的闭环）
1. **读写彻底分离**：
   - 翻看 200 条历史对话、搜索记录、审查未提交/分支/会话 Diff、手改代码、开普通开发终端 → **`0` 个 Bun Worker（0 MiB）**，全部由 `omp-botd` 只读索引与本地文件系统毫秒响应。
2. **把 `/schedule` 的「等待期」下沉到 `omp-botd`（关键架构发现）**：
   - 核对 `v19.6.0` [scheduled-prompts.ts:77–223](https://github.com/can1357/oh-my-pi/blob/v19.6.0/packages/coding-agent/src/session/scheduled-prompts.ts#L77-L223) 与 [agent-session.ts:2843–2856](https://github.com/can1357/oh-my-pi/blob/v19.6.0/packages/coding-agent/src/session/agent-session.ts#L2843-L2856)：OMP 的 `PromptScheduler` 会把全量 `scheduled_prompts` 快照持久化到会话 JSONL，且**在宿主显式调 `start()` 前保持惰性，启动后自动补发到期任务**。
   - **闭环设计**：Worker 仅负责用原生 API 新增/取消/解析 `/schedule` 并落盘 JSONL；随后若会话空闲即可正常休眠退出；由常驻的轻量 Node `omp-botd` 读取可重建的定时唤醒索引，**仅在 `dueAt` 到达瞬间拉起对应会话 Worker 并触发原生调度投递**（投递前落盘租约与 dispatch intent，若发生崩溃窗口且结果不明则标 `outcome_unknown` 交人工核对，绝不双发）。
   - **收益**：挂 **5 个或 50 个定时提醒会话，等待期 Bun Worker 内存 = `0 MiB`**（而不是 `5 × 297 MiB = 1.5 GiB` 物理内存 + `5 GiB` 虚拟提交）。
3. **四态生命周期 + 激进安全休眠（对标 Claude Code `agent-view` 生产模式）**：
   - 明确四态：`Cold（冷，0 进程）→ Starting（拿锁拉起恢复）→ Hot（执行中/刚活跃）→ Draining（校验无未完成副作用 → flush → dispose → 确认进程退出 → 释锁）`。
   - **绝不休眠钉住条件**：正在流式输出、有排队的 steer/follow-up、有活跃/停靠子代理或异步作业、等待人工审批/`ask`/暂停态、活跃 `/loop` 控制器、或含不可重建的会话级临时状态。
   - **空闲回收策略**：全局默认**仅保留最多 1 个空闲热会话（30–60 秒 TTL）**，或改为在用户点击输入框准备发消息时按需预热 1 个未绑定项目的空白热槽（二选一，不叠加）；内存吃紧时立刻回收空闲热槽。

### 杠杆 B：单 Worker 内存与虚拟提交瘦身（不改 OMP 源码）
步骤 1b 测出的 `297.1 MiB PWS / 1,005.1 MiB Commit` 来自直接运行未打包的 TypeScript `node_modules`（共享页仅 `38 MiB`）。按收益与安全排序的四项无侵入瘦身杠杆（在开工脚手架前做 2 分钟微探针实测量化）：
1. **预打包单文件 ESM / 字节码编译 Worker**（`bun build --target=bun --format=esm --keep-names --external @oh-my-pi/pi-natives`，仅显式命名导入所需引擎子路径，避免根导出拉入全量 TUI 组件，并参照本机 `omp.exe` 实测的 `122–174 MiB` 跨进程映像共享效应）；
2. **评测 `bun --smol` 与空闲边界一次 `Bun.gc(true)`**（Bun 1.4.3+ 同步 GC 在返回前即向 OS 归还空闲页；仅在安全空闲边界触发，不在每帧触发）；
3. **复用 OMP 原生 `mcp.shared=true` 与 `mcp.idleStopMinutes=5`**（[mcp/settings.ts:54–80](https://github.com/can1357/oh-my-pi/blob/v19.6.0/packages/coding-agent/src/mcp/settings.ts#L54-L80)），避免多会话重复拉起无状态 MCP 子进程，且绝不跨个人与 S2 数字员工共享 MCP 授权上下文；
4. **注意 Windows `PrivateBytes`（虚拟提交）与 `PrivateWorkingSet` 的区别**：`1,005 MiB` 虚拟提交不等于吃掉 1 GiB 物理内存，但计入 Windows 系统总提交上限（RAM + Pagefile）；通过微探针定位这 ~708 MiB 差额来自 Bun/JSC 还是模块图，避免在错误层做无效优化。

### 杠杆 C：双指标（物理内存 + Windows 虚拟提交）准入控制器
- 单独在 `omp-botd` 内建立**双维度资源准入控制器**（同时监测系统可用物理内存与 Windows 剩余 Commit Limit，叠加 Bun 1.4 的 `process.on("memoryPressure")` 信号）：
  - 默认并发软上限：**3 个同时执行中的活跃 Worker**（可在设置中按机器内存如 16G / 32G / 64G 调整）；
  - 内存压力触发顺序：**丢弃空白预热槽 → 立即回收安全空闲 Worker → 暂停接纳新并发执行并在界面明确展示「等待可用内核槽位（排队中）」**；绝不为凑数强杀正在运行或待审批的会话；
  - 可选接 Windows Job Objects 做进程树内存计量与超限告警（仅绑定 `omp-bot` 自有 Worker 及其工具子进程，绝不误伤共享 `omp` 守护进程）。

### 杠杆 D：串行进程复用（作为独立带门禁的可选加速，不作为主方案前提）
- 核对 `agent-lifecycle.ts:823–866`：`AgentLifecycleManager.dispose()` 在彻底销毁完后会把静态 `#global` 指针置 `undefined`，因此「会话 A 完全结束并 `dispose()` 后再串行复用同一进程跑会话 B」**理论上不会触发并发 R1**；
- 但因为 `AgentRegistry`、扩展模块缓存、延迟回调等仍可能残留跨会话脏状态，**S1 默认不跨会话串行复用（回收即退出进程归还全部 100% 内存）**，仅在同工作区/同信任域严格跑过 A→B→A 回归测试后，才考虑作为降低冷启耗时（`~489 ms`）的可选开关。

### 杠杆 E：面向未来的「上游干净多路复用」演进接口（零返工预留）
- **今日即按「会话租约（`sessionId + leaseEpoch + workerInstanceId`）」设计 `omp-botd ↔ omp-runtime-worker` IPC 协议**，而不是把协议绑死在 PID 上；Worker 内部维护 `Map<sessionId, SessionRuntime>`，S1 阶段容量恒为 `1`。
- **上游 PR 路径（完全符合 ADR-001 不私自 Fork 原则）**：向 `can1357/oh-my-pi` 提一个向后兼容的 `RootRuntimeScope` 选参 PR（承接上游 [PR #11302](https://github.com/can1357/oh-my-pi/pull/11302) 方向，将 `AgentLifecycleManager`、`AgentRegistry`、`IrcBus`、`VibeSessionRegistry` 与 `capability` 过滤收口到会话作用域、禁用多路模式 `process.chdir()`）。
- 一旦未来升级到支持作用域隔离的官方 OMP 版本，只需调高个人 Worker 池单进程容量配置即可直接切换为 `+5 MiB/会话` 多路复用，**前端、SQLite 与控制面协议零改动**（S2 数字员工仍永久保持独立进程隔离）。

---

## 四、组合方案下的真实内存预算表（仅计 Bun Worker 增量）

> 说明：以下为 Bun Worker 增量；另加常驻 Node `omp-botd`（`~55–85 MiB`）与 Electron 壳（界面渲染进程与常规 Electron 桌面应用同级）。「瘦身目标」为杠杆 B 预打包 + `--smol` 的工程目标（待实测验证，规划按当前未打包实测保守值兜底）。

| 典型用户工作负载 | 驻留 Bun Worker 数 | 保守实测基线（PWS / Commit） | 杠杆 B 瘦身后目标（PWS / Commit） |
|---|---:|---:|---:|
| 侧栏挂 50 条历史会话、看记录 / 审 Diff / 微调代码 / 跑终端 | **0** | **0 / 0 MiB** | **0 / 0 MiB** |
| 后台挂着 5 个未来定时任务（`/schedule` 等待期） | **0**（Node 托管唤醒） | **0 / 0 MiB** | **0 / 0 MiB** |
| 1 个 S2 数字员工等待下一次唤醒 | **0** | **0 / 0 MiB** | **0 / 0 MiB** |
| 日常 1 条会话对话开发 + 50 条历史 | **1** | **297 / 1,005 MiB** | **~220–240 / ≤850 MiB** |
| 3 条会话**同时**跑工具/写代码（并行峰值） | **3** | **884 / 3,013 MiB** | **~660–720 / ≤2,550 MiB** |
| 3 条并行任务跑完、30–60 秒后回归空闲 | **1（或 0）** | **297（或 0）MiB** | **~220（或 0）MiB** |
| 1 条本人会话 + 1 个正在执行的 S2 数字员工（隔离进程） | **2** | **594 / 2,010 MiB** | **~440–480 / ≤1,700 MiB** |

---

## 五、进入脚手架阶段后的 2 分钟配套瘦身微探针（不影响先拍板 Q4）

以下微探针用于把「杠杆 B 瘦身目标」变成实测基线，不需要阻塞当前原型设计：
1. **Commit 跳变定位探针**：分级测 `裸 Bun → 仅 import pi-natives → 仅 import /sdk → import 根导出 → createAgentSession`，定位 `1,005 MiB` 虚拟提交与 `297 MiB` PWS 分别落在哪一层；
2. **`bun build` 预打包 × `--smol` × `Bun.gc(true)` 2×2 对照实验**：验证预打包单文件 Worker（带 metafile）在不丢任何工具/扩展/原生能力的前提下，能把单 Worker 的 PWS、Commit 与跨进程共享页压到多少；
3. **本机干净沙箱 `omp` 交互态对照**：确认打包形态差异本身贡献了多少内存/启动优势。
