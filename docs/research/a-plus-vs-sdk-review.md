# 架构方案关键疑问独立 Reviewer 求证报告

- **文档性质**：针对用户三项核心质疑的独立对抗式技术复核报告（非已批准 ADR，不回写 `codespec/`，不新增应用源码或脚本）。
- **复核对象**：立项前期关于方案 A/B/C 的可行性、对比与取舍草案（已于 [ADR-001](../adr/0001-core-tech-stack.md) 锁定 `D3-A+` 后清理）；原始一手调研见 [OMP 核心与 Studio 调研](./omp-core-and-studio.md)、[Studio 钢人审计](./omp-studio-steelman-and-landmines.md) 与 [RPC/Studio 故障档案](./rpc-and-studio-scars.md)。
- **一手核验基线**：
  - `can1357/oh-my-pi` 起始锚点 `v19.0.0`（`57771ae5`）、目标锚点 `v19.6.0`（`f8e5b80a`）、`main` 查询快照 `ae981562`；
  - `the-snowpear/omp-studio` 锚点 `11832b6d`（底座 `a5f826f1` / `19.5.0-studio.10`）；
  - 全文严格区分 **[一手源码/Git 实测]** 与 **[工程估算/判断]**；静态源码、Git Tree 与 Commits API 核验，未运行模型会话、未读取本机凭据。

---

## 一、核心复核总览：三个问题的直接答案与重大纠偏

| 用户的核心疑问 | 独立 Reviewer 复核结论 | 对此前“直接选 B 为唯一主选”建议的纠偏 |
|---|---|---|
| **Q1：方案 A 中的那几个问题，在原方案基础上真的闭环不了吗？** | **原报告明显低估了方案 A。** 此前只看了 `rpc-mode.ts` 的专用命令枚举，漏掉了原版 `omp.exe` 的三条正式通道：① CLI `--fork`；② RPC 可执行的内建非 TUI slash handler（`/jobs`、`/mcp`）；③ 官方 `--trusted-extension` 扩展 API（简称 **A+**）。补齐后，7 大难题中**多数可在 A0/A+ 上闭环或达成真产品闭环**，只有极少数原生状态机无法原位闭环。 | **必须撤销/下调 6 项对 A 的旧指控**，并将 **A+（原版 `rpc-ui` v2 + 小型受信官方扩展）** 正式拉回主候选，不再把 A 贬低为“只适合做对照探针”。 |
| **Q2：方案 B 能否完整实现 OMP 功能？代码量是否大？** | **不能自动完整实现，且代码量大。** `AgentSession` + `sdk.ts` 只是执行引擎；真正的 TUI 编排横跨 4 组交互路径共 **44,614 行**（不含 `src/ui/` 473 文件 / 4.51 MB），95 个主 slash 命令中有 **44 个仅 `handleTui`**。B 专属运行时/编排建设量 **[估算] 1.1 万～2.9 万行**（相对 A 净增 **0.6 万～2.7 万行**，不含完整 GUI、数字员工与测试）。 | 此前把 B 轻描淡写为“一次确定的基础设施税”**严重低估了第二套交互编排层的建设规模**。B 不是“给 OMP 换层 Electron 皮”，而是“复用引擎、自建另一款客户端宿主”。 |
| **Q3：方案 B 后续拓展是否方便？官方更新能否无缝对齐 TUI？** | **绝对不能无缝对齐 TUI。** 实测 `v19.0.0`→`v19.6.0`（24.1 天）发了 **21 个正式版（约 1.15 天一版）**；同期去重非合并提交：B 依赖面 **390 次** vs 纯 RPC（A0）面 **75 次**（仅作 B 与 A0 对照；A+ 另依赖扩展/审批/CLI/slash 路径，未纳入该分母），TUI 交互层 **502 次**，且 19.x 期内已真实发生子路径移除。拓展数字员工/看板/渠道全在 `omp-botd`，A/A+ 已足够，B 并不天然更方便。 | **推翻“选 B 就能无缝吃满官方 TUI 更新”的乐观预期。** 升级 SDK 只能自动继承引擎底层修补，上游任何新模式（如 `/precise`、`/schedule`）、新弹窗、TUI 重构都必须手写适配与回归。 |

---

## 二、问题 1 求证：方案 A（含 A+）到底哪些能闭环、哪些真死局？

为避免混淆，区分两个形态：
- **A0**：Node 24 `omp-botd` + 原版 `omp.exe --mode rpc-ui`（v2）+ 原版 TUI 冷交接。
- **A+**：在 A0 基础上，通过上游正式契约 `--trusted-extension <absolute-file>`（[docs/extension-loading.md L134–145](https://github.com/can1357/oh-my-pi/blob/v19.6.0/docs/extension-loading.md#L134-L145)）让原版 `omp.exe` 加载我们自己的**小型受信官方扩展**。**不改 OMP 源码，不捆绑独立 Bun SDK，不自建会话引擎。**

### 2.1 七大疑难逐项复核分级

分级口径：① A 上可干净闭环；② A 可做成真产品闭环（非 OMP 原生状态机等价）；③ A 彻底闭环不了（必须上游改 RPC 或换 B/C）。

| 疑难项 | 复核分级 | A0 / A+ 真实可达闭环路径（一手源码实证） | 真正闭环不了的硬边界 |
|---|---|---|---|
| **1. `#22690` 大结果触发 128 MiB spool `exit 1`** | **②**（极限全帧实时无损为 **③**） | • 上游已复现并提交 [PR #22692](https://github.com/can1357/oh-my-pi/pull/22692)（Open，改为 30s 无进展才失败，未合并）；<br>• **A0**：`set_event_filter` 是任意事件白名单（`rpc-session-events.ts:94-114`），且不阻断 `prompt_result` / `session_settled`（`rpc-mode.ts:2158-2165`），可瘦流规避 5 帧重复放大，结束后按历史对账；内建 `read`/`bash` 已有截断与 artifact spill；<br>• **A+**：官方 `tool_result` 钩子（`wrapper.ts:652-703`）可在结果进入事件流前落工件并返回摘要引用。 | 若要求保留任意第三方 MCP/扩展超大结果的全部实时帧且保证不积压退出，当前仍属 **③**；`tool_result` 改写也会改变模型所见上下文。 |
| **2. Plan 审阅、批注与批准** | **②**（原生 `/plan` 状态机为 **③**） | • **A0**：用只读工具集 + `set_host_tools` 的 `submit_plan` + Host 提案版本管理 + GUI 批注/退回/批准闸门，批准当前版本后再切换执行策略，可做真业务审批闭环；<br>• TUI 冷交接侧还可通过 `extension-ui-controller.ts:417-420` 辅助控制。 | RPC 无原生 Plan wire，`ctx.sessionModes` 在 RPC 中明确为 `undefined`（`types.ts:1070-1075`）。原生 Plan 工具白名单守卫、Plan 模型角色与模式恢复属于 **③**。 |
| **3. 并行工具审批缺 `toolCallId` + 权限热切** | **②** | • **A0**：RPC `select + approval:true` 按 `parsed.id` 路由，并行/逆序均可准确应答，缺的是与时间线工具卡的精确关联；配置 watcher（`main.ts:2678-2682`）已热监听 `tools.approval.<tool>: deny/prompt/allow`；严格冷切档可用 `--no-tools --tools <白名单>`；<br>• **A+**：官方 `ApprovalBroker`（`approval.ts:1152-1192`）已向扩展提供 **`tool_approval_requested` / `tool_approval_resolved`**（含 `approvalId`、`toolCallId`、结构化 prompt）及 **`resolveToolApproval`**；且官方 **`pi.setActiveTools`**（`runtime-init.ts:128-132`）可直接热切工具集！ | `answerable: false` 的特殊审批（供应商安全检查、受限目录、无 UI）不可由扩展代答；`parentToolCallId` 被刻意剥离；`--no-tools` 与显式扩展互斥；热切仍不能撤销在途写入。 |
| **4. MCP 增删、启停、重启与 OAuth** | **①**（配置 CRUD、冷应用、主动 OAuth）<br>**③**（单 Server 热重启与自动 challenge） | • **此前最明显漏审**：RPC 的 prompt 分发会走真实非 TUI builtin dispatcher（`rpc-mode.ts:2294-2358` → `helpers/mcp.ts:396-450`），原生支持 **`/mcp add / remove / enable / disable / list / test / reauth`**；<br>• **`/mcp reauth`** 调用与 TUI 共享的真实 OAuth 引擎（`helpers/mcp.ts:306-377`），条件满足时自动重连并刷新工具；配置路径明确（`.omp/mcp.json`、`~/.omp/agent/mcp.json`）。 | `/mcp reconnect` / `unauth` 仍 TUI-only；`/mcp reload` 在 RPC 下只刷新命令列表，不等于服务器重载；运行中被动 `WWW-Authenticate` challenge 仍需 handler（RPC 未装），属 **③**。 |
| **5. Agent Hub / Subagent / AsyncJob** | **②**（跨 park / revive 为 **③**） | • **A0**：专用 RPC 已有 `get_subagents`、`set_subagent_subscription`、`get_subagent_messages`、`steer_subagent`、`cancel_subagent`；且内建 **`/jobs`、`/jobs full`、`/jobs kill <id/all>`** 在 RPC 下有真实 handler（`builtin-session.ts:551-578`）；<br>• **A+**：`ctx.getAsyncJobSnapshot()` / `ctx.cancelAsyncJob(id)`（`types.ts:994-1000`）已提供结构化查询与取消。 | 已 park agent 原位 `revive` / `rebind`、跨进程恢复活 job 句柄、深度 `inspectAsyncJob` 属 **③**。 |
| **6. 非破坏 Fork（父继续跑）+ 文件回退** | **①**（已落盘并行 Fork）<br>**②**（独立文件回退） | • **此前最大翻案**：官方 CLI 已有 **`omp --mode rpc-ui --fork <父会话.jsonl>`**（`main.ts:1349-1366`），底层直接调用**与 B 完全相同的 `SessionManager.forkFrom`**，允许父会话继续运行、自动处理 `repairInterruptedTail` 与 artifacts，根本无需手改 JSONL；<br>• 文件回退/Undo 可在 `omp-botd` 侧用独立 Git 临时 index / 内容寻址快照 + 冲突校验实现。 | 精确活叶克隆、原生 `ChangeJournal` `turnEntryId` 逐轮归因属 **③**——**但无补丁 B 也同样拿不到！** |
| **7. GUI⇄TUI 交接、特殊模式与 `custom()` UI** | **①**（冷交接）<br>**③**（热换手与原生模式全覆盖） | • 冷交接（停写→退进程释锁→原版 TUI 接管）在 A/B 上等价成立；`/vibe`、`/loop` 维护者明拒扩到 RPC（`#18719`）；`/collab` RPC 适配 [PR #22726](https://github.com/can1357/oh-my-pi/pull/22726) 仍 Open。 | 同活会话审批热换手（桶③）、任意扩展 `custom()` TUI 组件转 GUI（桶④），**A 与无补丁 B 均做不到**（`custom()` 连 C 也抛错拒绝）。 |

### 2.2 此前报告必须撤销或下调的 6 项判断

1. **撤销**“A 不能在父会话运行时另开历史分叉” → CLI `--fork` 已调用 `SessionManager.forkFrom`。
2. **撤销**“A 没有后台 AsyncJob 查询与取消能力” → `/jobs`、`/jobs kill` 及扩展 `getAsyncJobSnapshot`/`cancelAsyncJob` 已存在。
3. **撤销**“MCP OAuth 基本只能切 TUI” → `/mcp reauth` 在 RPC 下已接共享 OAuth 引擎。
4. **下调**“原版必须重启才能切权限” → `settings` 热监听 `tools.approval` 与扩展 `pi.setActiveTools` 均已存在（重启是最保守策略）。
5. **下调**“外部审批完成通知只能靠 Studio 补丁” → `ApprovalBroker` 已对扩展提供 `tool_approval_requested/resolved` 与 `resolveToolApproval`（受 `answerable` 与剥离 `parentToolCallId` 约束）。
6. **下调**“第三方大结果在 A 上完全无治” → 除任意事件白名单瘦流与上游 PR `#22692` 外，A+ 的 `tool_result` 可前置改写落工件。

---

## 三、问题 2 求证：方案 B 能否完整实现 OMP？代码量有多大？

### 3.1 一手实测上游源码规模（锚点：`v19.6.0` & `omp-studio@11832b6d`）

| 源码路径（实测 Git Tree `truncated: false`） | 文件数 | 字节数 | 实测物理行数 | 架构含义 |
|---|---:|---:|---:|---|
| OMP `packages/coding-agent/src/sdk.ts` | 1 | 328,478 | **7,118** | SDK 工厂与装配层 |
| OMP `packages/coding-agent/src/session/agent-session.ts` | 1 | 835,935 | **19,367** | 会话引擎核心（B 可复用） |
| OMP `packages/coding-agent/src/modes/rpc/` | 29 | 676,775 | **22,387** | 仅把 SDK 包装成 RPC 服务/客户端的体量（剔除生成 wire/client 后仍 **26 文件 / 10,537 行**） |
| OMP `src/modes/interactive/` | 11 | 190,381 | **4,734** | **仅是外框/状态栏，不是完整 TUI** |
| OMP `src/modes/interactive-mode.ts` | 1 | 335,253 | **8,452** | TUI 总控（含 Plan/Vibe/Loop/Schedule 编排） |
| OMP `src/modes/controllers/` | 25 | 942,446 | **23,232** | Input/Event/Command/Selector/ExtensionUI 等 8 大控制器 |
| OMP `src/slash-commands/` | 35 | 334,436 | **8,196** | 95 个主命令注册与分发 |
| **上述 4 组交互编排路径合计（不含 RPC 与 `src/ui/`）** | **72** | **1,802,516** | **44,614** | **完整交互层真实重量**（另 `src/ui/` 还有 473 文件 / 4.51 MB，`packages/tui/` 173 文件 / 1.74 MB） |
| Studio `overlay/.../src/studio/` | 326 | 2,527,136 | **71,077** | 剔除 `generated/` 后仍 **239 文件 / 57,564 行**（仅 14 个核心桥接与业务服务文件即 **10,924 行**） |

### 3.2 为什么说“方案 B 不能自动完整实现 OMP”？

把 OMP 能力拆成三层：
1. **住在引擎里（B 直接复用）**：模型循环、工具执行、流式推理、会话树、`SessionManager`、Skill/扩展发现、`AgentSession.scheduledPrompts` 等——B 确实不需要重写第二个 Agent Loop。
2. **住在 TUI 编排层（B 必须照着重写）**：
   - **Slash 命令**：`v19.6.0` 八组内建注册表共 **95 个主命令**（不含别名/Skill/扩展），其中 **44 个仅 `handleTui`**、39 个双 handler、仅 12 个纯通用 `handle`。SDK 不自动执行交互命令。
   - **Plan 编排**：`preparePlanForReview()` 仅检查状态与计划文件（`agent-session.ts:2625-2642`）；真正复杂的工具白名单守卫（防扩展同名 `write` 混入）、模型角色切换、异步审批防阻塞事件链（`event-controller.ts:3227-3251`）、退回/执行/恢复回滚全部写在 `interactive-mode.ts` 数百行里。
   - **`/vibe`、`/loop`、`/collab`、`/schedule`、`/precise`、`/model`、`/settings`、`/login`、补全、快捷键与扩展初始化**：SDK 只给部分原语（如 `scheduledPrompts` 需宿主显式 `start()`），完整产品流都要自己编排。
3. **无补丁 SDK 也无法等价实现**：同活会话审批热换手（桶③）、活叶克隆（桶③）、原生 `ChangeJournal` `turnEntryId` 逐轮回退（桶③）、任意扩展 `custom()` TUI 组件转 GUI（桶④）。

### 3.3 方案 B 相比方案 A 的代码量账单 **[工程估算]**

> 范围限定：实现此前推荐的 Plan / 结构化审批 / MCP / Agent Hub / 持久 Fork + 多工作区隔离/背压/恢复/Windows 原生分发；**不含完整前端 GUI、数字员工业务、测试与完整 TUI 复刻**。

| B 专属必须自建的模块 | 估算手写代码量 | 参照依据 |
|---|---:|---|
| Bun worker 启动、SDK 接线、本机 IPC 协议、命令分发与取消旁路 | 2,000–4,000 行 | 官方 `rpc-mode.ts` 3,427 行；Studio bridge 核心数千行 |
| Worker epoch、状态快照、断线恢复、命令收据对账 | 1,000–3,000 行 | Studio projector 1,565 行 + dispatcher 1,106 行 |
| 有界事件、背压、流合并、大结果工件引用 | 1,000–3,000 行 | 官方 RPC output/frame 层 + Studio 回压投影 |
| Tool/Extension UI、审批生命周期、表单适配 | 1,000–3,000 行 | Studio remote UI 542 行 + interaction-port 1,005 行 |
| Plan / MCP / Agent Hub / Job / Fork 编排服务 | 4,000–10,000 行 | Studio 对应 6 类核心 service 已约 4,260 行 |
| 多工作区 Bun 进程池隔离、退出与异常恢复 | 1,000–3,000 行 | `bindProcessState`、lifecycle 与进程归属隔离 |
| Windows 独立 Bun、SDK、`.node` 装配、自检与回滚 | 1,000–3,000 行 | 官方 native loader 约束与发布流水线 |
| **B 专属建设量合计** | **11,000–29,000 行** | — |
| 减去：A 专属 RPC 客户端/分片/过滤/状态机 | −(2,000–5,000 行) | — |
| **B 相对 A 的净增工程量** | **约 6,000–27,000 行** | **若要追平完整原版 TUI，属于数万行长期客户端工程** |

---

## 四、问题 3 求证：方案 B 拓展方便吗？官方更新能无缝对齐 TUI 吗？

### 4.1 实测上游迭代速度：`v19.0.0` → `v19.6.0`（24.1 天）

- **发版密度**：2026-11-19 至 2026-12-13 共 **24.1 天**，新增 **21 个正式 Release**（平均 **1.15 天一个正式版**）。
- **分路径提交频次（Commits API 按 SHA 去重，不含合并提交）**：

| 依赖面 | 覆盖路径 | 去重提交数 | 去重非合并提交 | 相对 A0 纯 RPC 面倍数 |
|---|---|---:|---:|---:|
| **A0 纯 RPC 面** | `modes/rpc/` + `docs/rpc.md` | 93 | **75** | 1.0× |
| **B 依赖面** | `sdk.ts`(135) + `agent-session.ts`(236) + `registry/`(42) + `async/`(34) + `mcp/manager.ts`(30) + `session-storage.ts`(12) | 494 | **390** | **5.2×**（仅对 A0） |
| **TUI 交互面** | `modes/controllers/`(306) + `interactive-mode.ts`(190) + `modes/interactive/`(97) + `slash-commands/`(93) | 617 | **502** | **6.7×**（仅对 A0） |

> 口径说明：“5.2 倍”仅衡量 B 的 6 路径样本相对 **A0 纯 RPC（2 路径）** 的源码触达面，不等于“会坏 5.2 倍”，**更不能直接当作 B 相对 A+ 的维护倍数**（A+ 还额外触达 `extensibility/extensions/`、`tools/approval.ts`、CLI `--fork` 与部分内建 slash handler，这些路径未纳入 75 次分母）。对 A+ 与 B 的维护对比仅作定性判断：B 额外暴露在内部子路径变更、自有运行时控制面与独立 Bun/`.node` 分发上。

### 4.2 戳破“无缝对齐 TUI”的 5 个真实上游案例（均发生在 19.x 内）

1. **新模式不会自动出现在 GUI**：上游新增 `/precise`（`965c20f9`），只给引擎加了状态接口，互斥与交互逻辑全写在 `InteractiveMode` 且仅 `handleTui`；升级 SDK 后 GUI 里不会自动多出任何开关或互斥逻辑。
2. **新能力默认休眠**：上游新增 `/schedule`（`f35dec6e`），`AgentSession.scheduledPrompts` 在宿主显式调 `start()` 前完全不工作。
3. **同一流程反复迭代**：Plan 在 24 天内就有移除 paused 状态（`461a95d3`）、协作镜像（`c19a0ed6`）、压缩后模型层级修复（`c8cbbdb7`）、持久化编码统一（`a2ddd2f7`）等变更；B 自建的编排状态机不会自动修复这些逻辑。
4. **TUI 整体推倒重构**：`77848964` 将整个终端 UI 重建为 reactive `pi-tui`——B 相比 C 省掉了重放 TUI 补丁，但 B 的 React GUI 也不会自动继承任何新交互设计。
5. **子路径删除与行为漂移已真实发生**：对比 `v19.0.0` 与 `v19.6.0` 的 `package.json`，`./mcp/transports`、`./modes/components`、`./web/scrapers` 已被移除出 `exports`；同时发生过 MCP 缓存工具撤回修复（`ba5df456`）又被回退（`a32aaadc`）等“类型没变但行为变了”的改动。

### 4.3 三层拆解：升级与拓展的真实分界

| 维度 | A / A+（官方二进制 + 扩展） | B（独立受管 Bun SDK Worker） |
|---|---|---|
| **引擎底层更新**（新模型、工具修复、默认 Prompt、Skill） | 换官方 `omp.exe` 即可获得，分发升级路径最短 | 升 SDK + 关联包 + 平台 `.node` + 重测子路径与回滚 |
| **TUI 新功能更新**（新 `/xxx`、新模式、新弹窗） | GUI 不会自动获得；但内嵌原版 TUI 终端随 `omp.exe` **天然同步最新完整 TUI** | GUI **同样不会自动获得**，必须手写适配；仅接入底层原语比 A 更顺手 |
| **桌面自有拓展**（数字员工、看板、Cron、飞书、Worktree） | 全在 `omp-botd` + Host Tools/URI，**完全够用且最轻** | 同样全在 `omp-botd`，**不因为选了 B 就更方便** |
| **深度 OMP 运行时拓展**（原生 Plan 审阅状态、被动 MCP OAuth challenge、深层 Job/Registry 操控） | 受限于 RPC 与官方扩展 API 边界 | **明显更强**，可直调引擎与子路径原语 |

> **对 Bun 与 `.node` 避免过度恐吓**：`v19.0.0` 与 `v19.6.0` 的 `engines.bun` 均为 `>=1.4.4`，采样期内未上调；且上游提供预编译平台 `.node` leaf 包与 Windows 版本缓存 staging，B 通常只需装配与回归验证，不必每次自己编译 Rust。

---

## 五、纠偏后的终极选型格局：把 **A+** 放回桌面，二选一拍板

经两位独立 Reviewer 交叉核验，之前的决策二分从“残血 A vs 满血 B”修正为更真实、更公平的**两强对决**：

| 对比维度 | **路线 A+（新浮现的高性价比强候选）**<br>Node 24 `omp-botd` + 官方 `omp --mode rpc-ui` v2 + 小型 `--trusted-extension` + 原版 TUI 冷交接 | **路线 B（重投入、高原生控制权）**<br>Node 24 `omp-botd` + 独立受管 Bun `>=1.4.4` SDK Worker + 原版 TUI 冷交接 |
|---|---|---|
| **定位本质** | 用官方执行器 + 官方协议 + 4 个精简扩展接点，专注打造数字员工与实用编码桌面 | 复用官方引擎，**自建一套长期维护的 OMP 桌面运行时与交互编排层** |
| **可交付能力** | 编码聊天 + 大结果瘦流/前置工件化 + **应用层 Plan 审批闭环** + **结构化审批（含 `approvalId`/`toolCallId`）与工具集热切** + **MCP 配置/测试/主动 OAuth** + **子代理与 AsyncJob 面板** + **`--fork` 父不停分叉** + 独立文件回退 + **完整数字员工** + 原版 TUI 兜底 | 除 A+ 全部能力外，**多拿到**：原生 Plan 状态机闭环（含原生工具守卫/角色切换）、运行期 MCP 热挂载与被动 OAuth challenge、更深 Agent/Job 检查、源码级大结果源头治理 |
| **依然拿不到** | 原生 Plan 状态机、MCP 被动 challenge、跨 park revive、桶③原位事务、桶④ `custom()` UI | 桶③原位事务（热换手/活叶/原生 `turnEntryId` rewind）、桶④ `custom()` UI、自动同步上游 TUI 新功能 |
| **净代码量与运维税** | **轻**：不捆 Bun、不打包 OMP `.node`、不重写 RPC 服务端；仅维护小型受信扩展及所触达官方接口的回归 | **重**：运行时/编排净增 **[估算] 0.6 万～2.7 万行** + 独立 Bun/SDK/`.node` 打包回滚 + 面对更宽核心引擎/子路径变动面（19.x 已实测子路径删除）的持续对齐 |
| **适合哪种团队决策** | **追求快速落地、轻维护、以数字员工和实用桌面为核心，接受“应用层 Plan + 少数高阶原生交互切原版 TUI”** | **明确有长期人力投入，且把“在 GUI 里 100% 接管 OMP 原生 Plan / MCP challenge / 深层运行态”当成核心竞争力** |

### 给您的最终拍板建议（二选一 + 跨版本升级演习）

1. **如果您看重“稳、快、轻维护、不被 1.15 天发一版的上游拖着跑”** → **选 A+**（Node 24 `omp-botd` + 官方 `omp.exe --mode rpc-ui` v2 + 严格限定 4 项职责的 `--trusted-extension` + 原版 TUI 冷交接）。这是两位 Reviewer 纠偏后**风险收益比最高**的路线。
2. **如果您明确愿意投入数万行客户端运行时工程与持续追更人力，非要在 GUI 里接管 OMP 原生 Plan 状态机与完整 MCP 运行期生命周期** → **选 B**，并在 3 天技术 PoC 之外**加做一次跨版本升级演习**（例如把同一套 Worker 适配器从 `v19.0.0` 升到 `v19.6.0`），亲眼量化一次升级的真实修补成本再拍板。
3. **无论选 A+ 还是选 B，D1（Electron 44/45 + Windows x64 先行）、D4（React 19 栈）、D5（OMP JSONL 单写 + `omp-bot.sqlite` WAL/Drizzle）、D6（数字员工全放 `omp-botd`）、D7（pnpm/Biome/Vitest/Playwright/electron-builder）全部不变，且依然坚决否决 C（Studio Fork/Patch）。**
