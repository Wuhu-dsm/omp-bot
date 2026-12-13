# OMP Studio 反推分析与常规方案排雷报告

> **裁决建议，非已批准 ADR。** 数字员工优先，A 仍是成本最低的合格候选，但须先通过真实 RPC 大结果和单写者门禁；首发就要原生 GUI 的 Plan Review、MCP、Agent Hub 与结构化审批，**直接验证 B，不绕经 A，也不抄 C**。桶③若成刚需，先提最小上游 PR。依据：[补丁与源码审计][steelman]、[真实故障档案][scars]、[原选型 §2 / §5][baseline]。

证据口径：**U** 是 OMP [`v19.6.0` / `f8e5b80a…`][u]，源码审计另对照 `main` [`ae981562…`][um]；**S** 是 Studio [`11832b6d…`][s]，补丁基于 `a5f826f1…` / **19.5.0-studio.10**，不是 U。故障状态来自 2026-12-13 查询快照，Studio 议题另对应 `main` [`65dac407…`][sm] 和各自发行版；pi-desktop 源码锚定 [`caeaece6…`][p]，它使用 `rpc`，不是 `rpc-ui`。个案数字是报告者所测，本文**未复现、未运行 PoC**。仓库仍是 TypeScript 桌面绿地项目，本文不新增代码、脚本或已批准的依赖。[仓库约束][rules] · [两份审计的核验范围][scars]

## 1. 核心结论：Studio 解决了什么，原选型改哪里

- **为什么打补丁？** 不是为让 Electron 收到 token，而是让 GUI 和原生 TUI 操作**同一个 `AgentSession`**，交接一张尚未应答的卡；进程或连接变化时能明确谁有执行权、请求到底完成了没有；同时让 GUI 的分支、文件回退和任务状态关联到原生事实。四组 Seam **251 个文件差异段、20,423 行原始 patch**，也包含平台、构建和工作台适配；不是 20,423 行不可替代的逻辑。[早期 P0][p0] · [Studio Bridge 架构][bridge] · [逐文件账单][patch-ledger]
- **什么确实无解？** 原版 RPC 与无补丁 SDK 都不能通过现有公开接口，原样交付 **同一活会话的 GUI/TUI 审批换手、活跃 manager 指定叶克隆且父不动、内建 journal 精确写入归因及带冲突检查的 rewind/undo、原生嵌套工具身份和外部审批完成通知**。自己做近似功能或自有调度可行，但不是这些原生事务保证。消息流、Plan、MCP、基本审批和 Agent Hub 并不在这个集合。[源码审计 §3–4][steelman]
- **先排什么雷？** 在途写操作因大结果而中途失联（[#22690][o22690]）、将未知写者当成空闲（[#16944][o16944]）、把冷交接卖成热接管、并行审批错绑（[#22135][o22135]）；其次才是平台安装和功能覆盖。**未证实无旧写者，不启第二个写者；未证实执行结果，不自动重放。**[原选型 §4.3–4.4][b-arch]

| 对原建议的 3 项修正 | 新裁决 |
|---|---|
| **1 · 显著上调 B** | U 的 `preparePlanForReview` / `setPlanProposalHandler` / `setPlanModeState`、MCP 生命周期及 OAuth handler、Agent Hub/Job 原语、`ui.approve`、`SessionManager.forkFrom` **无需补丁**。`forkFrom` 是从**仍在流式运行的父会话读取已落盘历史**，不复制活跃叶与在途工具。B 直接消费 SDK 事件而不走 RPC 序列化/spool，可绕开 **#22690 的这一条崩溃路径**，不等于消灭回压或 OOM。首发若追求完整的原生 GUI 工作流，B 应与 A 并行立项验证，不能仍把它当遥远备选。[U 公开 SDK 证据][u-sdk] · [源码审计 §3a–g][steelman] |
| **2 · A 的 PTY 降格为冷交接** | 先冻结新写入，处理或取消待决交互，等 `session_settled` 与本地在途归零，**再确认原进程退出、写锁释放**，最后以同版本、同 profile、同一会话恢复 TUI；无法自然收尾则经用户明确选择终止，未确认的操作保留未知。队列、在途审批、流式回合及后台 job 不迁移。`session_settled` 单独不等于可以启第二个 writer。[源码审计 §3h–i][steelman] · [原选型 §4.3][b-arch] |
| **3 · 继续否决整套 C，承认小撮硬缺口** | 桶③确实存在，优先拆成可独立验收的最小 PR；不为其中一个契约接手四组 Seam、私有 Bridge 和下游发行。**“约 5%”只能表达范围小，不能当审计比例**：两份档案未定义功能分母，也没有把 251 段按业务必要性逐项计量。真正的判据是桶③条目是否是产品硬验收项。[源码审计 §2、§4–5及附录][steelman] · [原选型 §2 的 C 重开条件][b-compare] |

## 2. 钢人视角：为什么从第一版 Runtime 就没选原版 RPC

[`ac0c4cea`][s-init] 是初始提交；最早可确认的 [`15de64a6` P0][p0] 已经有 `studio-host`、共享 session、认证握手、权威快照和仲裁；之后 [`641a0542`][s-ui] 才接桌面和 Renderer。P0 上游 [`45e12e5b…` 的 `docs/rpc.md`][p0-rpc] 当时已支持 v2 分块、历史分页、子代理事件。**没有证据显示 Studio 因“旧 RPC 不能流式/分页”而从 RPC 迁走，也没有证据证明团队穷尽并否决过所有 SDK 方案。** 已知设计红线是禁止第二个 `AgentSession`、RPC/TUI 模式热切、自动打 slash 和解析 PTY 文本。具体的非破坏性分支后来才在 [`ca8b275e`][s-fork-commit] 重构落地，不倒推为 P0 已交付的功能。[P0 README L39–75][p0] · [源码审计 §1][steelman]

| 真正买到的 6 项能力 | Studio 实现与不能误读的边界 |
|---|---|
| **1. 单执行权威与可仲裁的 UI** | Host、Runtime、Renderer 分工；同一 session 服务 GUI 和原生 TUI，`tui.transfer` 校验 epoch/interaction、换 owner 和 generation，仍应答原 promise。不是两个进程之间传走会话；headless 没有终端就不能凭空换手。[P1 L1250–1304][p1-tui] · [`bridge-dispatcher.ts` L623–643][s-transfer] |
| **2. 审批与原生活动绑定** | 按 tool call、父调用、风险、实际授权范围和 owner 关联卡片；过期响应拒绝，外部裁决可以通知 GUI。这里买的是归因和围栏，不是通用结构化 tool diff。[`remote-extension-ui.ts` L339–370][s-approval] · [P4 L2376–2953][p4] |
| **3. 重连、收据与未知结果** | 私有认证连接，runtime identity/epoch、事件序号、快照和账本对账；accepted 不等于终态，丢失回执不盲重放。长期存活的 stdio broker 也能做产品层重连，优势不是 Named Pipe 编码本身。[Bridge 架构 L48–78][bridge] · [Studio PR #103][s103] |
| **4. 实时与冷历史按持久身份收敛** | Runtime 内投影掌握 nested tool、原生 entry ID、compaction 和最终落盘身份；慢消费者丢增量时回快照。外置投影能覆盖大部分展示，不可从黑盒事件猜精确持久身份。[`03-runtime-live-events.md` L42–82][s-live] · [源码审计 §3g–h][steelman] |
| **5. 原生分支和文件事务** | 活会话选叶 `cloneBranch`，子分支单独发布并隔离回滚数据；journal 写入 `turnEntryId`，rewind 核对文件冲突，再处理历史和撤销。不是把两次 `git diff` 相减，也不能撤销所有外部副作用。[`fork-service.ts` L44–140][s-fork] · [P3 L882–910 / P4 L3750–3783，源码审计 §3e][steelman] |
| **6. 原生 worker、job 与工具生命周期协同** | 活/冷子代理读面、park/revive 后身份绑定、job 日志和步骤、队列和 TUI pause 协同。基本 Agent/Job、Plan 和 MCP 原语不独占；有价值的是接缝把状态接进同一权威。[源码审计 §2、§3c–f][steelman] |

**四组 Seam 的升级账单**（原始 patch 行数，含上下文和测试；[逐文件索引][patch-ledger]）：

| 补丁 | 差异段 / 行 | 主要维护面 |
|---|---:|---|
| `0001-studio-cli-entry` | 13 / 1,403 | CLI 启动和 TUI 组合根、worker 再建、配置镜像。 |
| `0002-studio-session-runtime` | 85 / 6,937 | Session/Manager、原生 queue 与 entry 身份、clone/rewind、后台生命周期。 |
| `0003-studio-modes-and-pause` | 31 / 2,832 | InteractiveMode/pause、job 镜像、原生 ChangeJournal 与 selective commit。 |
| `0004-studio-extensibility` | 122 / 9,251 | 逐工具 UI 工厂和审批 observer；同时背浏览器/原生工具、PTY、eval 与发布适配。 |

**生产反证：补丁移走了部分风险，也新增了故障面。**

| 故障面 | 一手个案与裁决 |
|---|---|
| **安装 / 自检** | Studio [#87][s87]：Windows 探针成功却在清理 `finally` 遇 `EBUSY`，失败候选反复解压隔离，报告累计 11 份、约 **2.9 GB**。`.13` 宣称修复原清理问题；后续 `.17` 候选再次隔离，**没有复现同一 EBUSY，根因不同**。另有 [#18][s18] macOS 包缺 `+x`、[#50][s50] Windows `app.asar` 漏 peer 依赖，及 [#8][s8] / [#9][s9] 沙箱 preload 误引 `node:child_process` 导致白屏。 |
| **假在线 / 原生生命周期** | Studio [#100][s100]：Windows `icacls` 失败使 respawn 未就绪，缓存的会话仍像在线；发出命令是 `OUTCOME_UNKNOWN`，用户无法从历史找回未写入的消息。跟进 [#103][s103] 核验握手、身份与快照；写后丢回执仍故意保持未知。 |
| **审批重签与渲染** | Studio [#32][s32]：`once/session` 被绑成 `true`，凭据校验拒绝；[#76][s76]：用户只能看到提交失败，后改为保留输入、显示错误和重同步。[#99][s99] 报告 Renderer 堆到 **3.76 GB** 后空白，Runtime 仍活；[#105][s105] 修的是晚到的工具终态，不是对 OOM 已解决的证明。 |
| **升级与发布** | [#52][s52] 合并迁移到 OMP 19.0.1；[#86][s86] **未合并**，其 PR 正文仍记录 19.2.1 上四组 Seam 与 Overlay 重生成/重放的工序，不把 `studio.3` 当发布事实。[#9][s9] 报告 Release #33 的 macOS Intel 远程 Runtime 编译约 **46 分钟**，约 36 分钟 Rust；不是所有目标的统一耗时。 |

## 3. 四桶：常规方案到底能不能做

按**同一个业务语义**归桶：API 可组合不等于功能已交付；npm 可导入子路径不等于根 SDK 的稳定承诺；②可含宿主独立实现，③只针对复用同一原生权威的保证。[能力矩阵与包导出核验][steelman]

| 桶 | 可核对的接口与边界 | 业务影响 |
|---|---|---|
| **① U RPC 已有** | `prompt` / `steer` / `resume` / 队列 / `session_settled`、`get_entries/get_tree`、`get_messages_page`、`get_session_lease`；`set_subagent_subscription/get_subagents` 等只覆盖已有子代理实时与查询面；`fork` 是带忙碌检查的切换。普通 `rpc-ui` 有文字审批 `select + approval:true`、HTML `form`、模型选择与部分供应商登录。核对 [U `docs/rpc.md`][u-rpc]、[U RPC `fork` L2543–2594][u-fork-wire]、[U `formDialog` L1875–1889][u-form]、源码审计 §3。 | 数字员工与基础 GUI 不必引入 SDK；结构化授权关联、强租约、原生 Plan review、MCP 生命周期、完整 Agent Hub 不能从同名按钮或已有事件推出来。 |
| **② RPC 无面，B 可解** | 根 `AgentSession` 的 Plan 回调与状态方法（[`agent-session.ts` L2625、4216、9823][u-plan]）；`ExtensionUIContext.approve` / `setToolUIContext`；`mcpManager` 与 `mountServer/unmountServer/restartServer` / `setAuthHandler`；`AgentRegistry`、executor、`AgentLifecycleManager`、`AsyncJobManager`；静态 `SessionManager.forkFrom`、`Settings` / `ModelRegistry` / `AuthStorage`。B 可自建命令收据与 bounded 投影、编排调度和安全边界停止，不能冒充 TUI 原生模式完全同义。[U `sdk.ts` L1223–1279][u-sdk] · [来源与子路径：源码审计 §3b–g][steelman] | GUI 原生 Plan review、MCP 控制、结构化审批和 Agent/Job 面无需为此改 OMP；仍需实现 UI、取消、隔离、工件边界及对账。 |
| **③ RPC 与公开 SDK 都无等价入口** | 原生 GUI→TUI 同一待决 promise/租约；同活跃 manager 指定叶、原子发布子会话、隔离 fork 回滚资源；内建 `ChangeJournal` `turnEntryId`、原生历史和磁盘冲突检查下的 rewind/undo；原生 per-call UI 工厂、嵌套 ID/审批终态 observer，及需同原生 worker/队列所有权的 park/rebind。接点见 [P1][p1-tui]、[P3][p3]、[P4][p4]、源码审计 §3a/e/i。 | 硬需求单列 PR 合同，证明公开接口做不到，再评估上游接点；粗粒度快照/自建 UI 不得宣称等价。 |
| **④ Studio 自己也没解，或反向退步** | `custom()` TUI factory 不能直接成 GUI；远程 widget/header/footer/editor 注入多处不支持，其中原版 RPC 反而能发部分文字 widget/status/editor。私有桥超预算会丢事件后靠快照收敛；工具审批无通用结构化 diff；`outcome_unknown`、未入账外部副作用和 Renderer OOM 仍存在。[S `remote-extension-ui.ts` L394–449][s-custom] · [S `bridge-server.ts` L259–283][s-budget] · [#99][s99] / [#100][s100] | C 也不能给出“任意原生扩展 GUI 化”“全量无损回放”“所有副作用恰好一次”的承诺。 |

## 4. 方案 A 的 8 颗暗雷（先查阻断项）

等级：**P0**＝命中该业务路径即阻断（进程死亡、权限或数据损坏）；**P1**＝硬需求触发时阻断，否则可明确降级。编号与排雷台账对应。下表的“B 可消”指绕过该具体机制，不是已有验收结果。

| 编号 / 等级 | 真实证据与触发 | 坚持 A：规避 / 失败兜底 | B 能否消雷 |
|---|---|---|---|
| **雷 1 · P0：健康 Reader 也会被误杀** | OMP [#22690][o22690] **Open**：报告在 19.5.1 / 19.4.9、v2 观察到约 **20 MB 通过、21 MB `exit 1`**。大工具结果在五种帧中重复，base64 再放大约 1.334×；生产端突发、spool 的泵没来得及写管道，**宿主全速读仍可击穿 128 MiB**。U 仍有这条上限与分块机制，不把旧版数字冒充 U 复现。[U `rpc-output.ts` L101–296][u-output] | 抽出持续 drain 与解析，隔离 Renderer/SQLite；用 `set_event_filter` 分别试 `messageUpdates:"delta"` 和去掉 `turn_end`，保留实际需要的终态；可控工具/MCP 才能前置限长或改工件引用。个案过滤把边界推至约 **25 MB**，不当安全承诺。死于在途时记未知、检查 transcript/工件；仅确认可继续时走 `resume`，不重发原写操作。 | **能消具体 RPC spool 路径**，前提是不再走 RPC 编码和发帧；仍要试原始结果的内存与自有传输上限。 |
| **雷 2 · P0（若承诺热交接）：PTY 不会接管活会话** | U `rpc-ui` 有自己的 stdin/stdout，`PI_NO_PTY=1`；pending 审批、流式请求、队列和 job 在原进程。S 的 `tui.transfer` 是同 Runtime 内一张卡，不是跨进程接管。[源码审计 §3i][steelman] · [S transfer][s-transfer] | 只提供 §1 的冷交接；仍有待决任务则等待、拒绝换手或由用户明确终止。PTY 发生 fork/switch 且现有绑定不可证实，回 GUI 先只读核对；不靠 ANSI 或按键宏找状态。用 PoC 4 验证两方向唯一写者。 | **不能**。B 可原地用 SDK UI 完成人审，避免切换；真要原生 TUI 接管仍是桶③。 |
| **雷 3 · P1：业务模式没有 RPC 控制面** | [#5380][o5380] Plan、[#17371][o17371] 全会话 Pause、[#22464][o22464] `/schedule` 和 MCP 运行期挂载/认证是实缺；`goal pause` 与 `abort` 不等于保留在途工作的 Pause。[#18719][o18719] 不扩展 Vibe/Loop 到 RPC；[#18079][o18079] Collab 归 interactive，后续 [#22726][o22726] 查询时未合入。**纠偏：** [#20156][o20156] 是 18.22.2 的 `formDialog` 伤疤，U 已实现 form；历史 option notes/字段语义必须用目标版 fixture 单验，不能以 open 推定 form 仍缺。[U `formDialog`][u-form] · [U RPC 文档][u-rpc] | 以实际能力表显示不可用；用户愿意时冷交接进 TUI。不把 slash 当 `prompt` 偷发；产品自己的 Cron/停止派发可以做，但不叫原生 `/schedule`/Pause；用受限字段白名单渲染 form。 | Plan、MCP 与自有调度 **可消**；精确原生 TUI Pause/Loop/Collab 生命周期 **不保证**，要逐项公开接点或 PR。 |
| **雷 4 · P0：并行审批身份错绑** | [#22406][o22406] 合并 `approval:true`，[#22135][o22135] 的 `toolCallId` 查询时未合并。`id` 是 UI 请求 id，不是工具调用 id；并行时按时序猜会误绑。`rpc-ui --no-ui` 仍会发 Ask 表单，却对需审批的工具 fail closed，不弹卡。原版选项有一次/会话/目标/目录/始终，不是布尔值。[U RPC/UI 文档][u-rpc] · [源审计 §3b][steelman] | 审批型会话禁用 `--no-ui`；逐字保留目标、正文和各 scope，按 `(会话,epoch,UI 请求 id,generation)` 答复，不推测 `toolCallId`。业务强制工具级可归因时，必须能强制串行或拒绝暴露该操作；禁止自动批准和降格成通用确认。 | **基本结构化审批可消**。SDK 能处理 typed prompt/answer；必须精确绑原生嵌套 call/外部完成通知时仍需桶③。 |
| **雷 5 · P1（越权风险升 P0）：权限切换与 fork 不是无损切换** | pi-desktop [#123][p123]/[#127][p127] 用 `--tools` 重启，有丢回合和 UI 已切但进程仍只读两类故障。U `fork` 流式/忙碌时拒绝；idle 成功换活跃文件/ID，不是删源文件，也不是保留源运行的副本。[U RPC L974–979、2543–2594][u-fork-wire] | profile 固定，合格的安全边界再切；切之前阻断新派发，旧 worker 退出后核验新策略，没核实不显示生效。原版 fork 明示“分叉并切换”；要并行保父的冷副本时用独立受控流程，不并写同一 JSONL。 | **部分**。B 可直接控制自己拥有的运行期策略与工具生命周期，须验证真实拒绝；`forkFrom` 能克隆已落盘历史，精确选活跃叶与原生事务仍属③。 |
| **雷 6 · P0：把未取得的写租约当成已取得** | OMP [#16944][o16944] **Open** 报告旧 `session-storage.ts` 捕获租约错误后给空 release，可能静默双写。**U 已换代码路径**：`claimSession` 交给 `claimLease`，后者仍可先给无 daemon 确认的本地句柄、离线待登记，拒绝登记会再围栏；不能说旧 catch 在 U 原样存在，也不能把 U 定为已消雷。probe 不是原子 acquire。[U `session-storage.ts` L1049–1088][u-storage] · [U `lease-client.ts` L166–268][u-lease] | 应用内排他并绑定进程身份；外部 OMP 还要依赖经挂测的上游租约行为。daemon 不可达、授权/归属未知或无法排除竞争时只读；不靠 TTL、空 release 或 `get_session_lease` 的瞬时结果接管。对 daemon 异常、双开和强制结束做故障注入。 | **不能自动消**。B 默认仍使用相同存储/租约核心；自有保护只覆盖自家进程，不能锁住外部 CLI。 |
| **雷 7 · P1（不能收尾/隔离时升 P0）：Windows 宿主故障** | [#20722][o20722]/[#20723][o20723]：Job 杀共享 daemon，修复尝试 breakaway，平台策略仍可禁止；[#22618][o22618] 的 POSIX 改动不能当 Windows 证明。pi-desktop [#58][p58]/[#98][p98] 之后采用 **120 s 硬启动预算**，不是每次冷启动都沉默 120 s；其 `caeaece6` 使用独立 TEMP 防 EPERM、`taskkill /T` 与退出后等句柄。另有 [#70][p70] 约 1,015 文件时 `git diff` 撞 1 MB `maxBuffer`，[#132][p132] 非英文 locale 的错误正则失效。[pi-desktop 代码与报告定位][p] | readiness 分阶段、沉默不报死；所有 profile/temp 独立、真进程退出和句柄释放后再清理；只收我方受管进程，**别按树扫掉共享 daemon**；diff 分页/流式，优先结构化状态/退出码，做中文 locale 和真实 Windows 安装包门禁。 | **不能**。B 少一层 RPC 子进程但仍有 Bun/native/子代理/工具进程和相同 OS 约束。 |
| **雷 8 · P1（自动确认时升 P0）：OAuth 普通输入伪装不了风险确认** | [#19523][o19523] / [#19527][o19527] 后 `login-warning` 能过，但发送的是普通 `input`，没有 `riskAcknowledgement` 字段。[#21554][o21554] / [#21556][o21556] 改善错误传播；U `login` 仍拒绝 `prompt.secret`。这不是“所有 `input` 都不能遮蔽”，而是供应商登录这一条 wire 路径不允许。[U `rpc-mode.ts` L3214–3266][u-login] | 不匹配 placeholder 后自动填 `yes`；无法明确展示风险或必须 secret 的 provider 走其受支持登录 / 用户原生终端。敏感输入不进日志、草稿或收据；不给未知路径伪造认证成功。 | **可绕开 RPC 丢标识与 secret 这一层**：B 直接接 OAuth prompt 对象与 UI 控制，仍须按 provider 验证，不把 MCP OAuth 和供应商登录混为一谈。 |

## 5. B 与 C 各自的 5 颗暗雷

| # | B · 无补丁不等于无运维 | C · 有补丁不等于原生全覆盖 |
|---|---|---|
| **1** | **运行时与产物。**U 包声明 Bun `>=1.4.4`；每个平台的 Bun/SDK/`.node` 原生加载、Windows 句柄释放、升级回滚均需验证。在仓库已记录的测量中系统 Bun 低于要求，不能凭 PATH 认为可用。独立受管 Bun，不装进 Electron 主进程。[U `package.json` L607][u-bun] · [原 PoC 5][poc-base] | **候选自检隔离会反复出现。**[#87][s87] 首次 2.9 GB，后续仍出现候选被隔离，但不是证明 2.9 GB 同根因复发。维护成本包括有界隔离、安装失败原因和更新回滚。 |
| **2** | **`bindProcessState` 争权。**顶层 session 默认把最新 settings holder 带到进程级 effects/供应商开关；`false` 适合不参与绑定的 helper，不是安全隔离。不同 profile、工作区或信任域默认分进程，验错误路径与 `dispose()` 后状态。[U `sdk.ts` L1032–1038、2084–2099][u-bind] | **私有 Bridge 认证与可用性新增故障面。**[#100][s100] `icacls` 失败 + 缓存假在线；[#103][s103] 只能把“连接真活/绑定有效”验清，不能承诺找回丢掉的回执。 |
| **3** | **可导入不等于稳定。**`AgentSession` 是根导出；lifecycle 和 job 等有子路径，但导出表和内部调用条件可能变。集中封装，pin 版本，锁接口行为；私有 registry 不自动获得全局生命周期。[U NPM 导出 L53–69][u-exports] · [源码审计 §3d][steelman] | **私有传输不治 Renderer OOM。**[#99][s99] 的 3.76 GB、白屏卡托盘、Runtime 继续；[#105][s105] 是工具终态修正。仍要限制热投影和历史，记录 crash reason，独立恢复渲染。 |
| **4** | **仍少桶③。**不能用 SDK 直接取代同一次原生审批的 TUI 租约、精确 live leaf 和内建 rewind 归因。只要这类语义纳入验收，锁定最小上游 PR；不要用“有 AgentSession”代替验证。[源码审计 §3a/e/i][steelman] | **升级与发行是长期责任。**251 段、20,423 行 + Overlay 重放；[#52][s52]/[#86][s86] 是重生契约的账单；[#9][s9] 的一次原生构建约 46 分钟，另有 [#18][s18]/[#50][s50]/[#8][s8] 的发行装配事故。 |
| **5** | **省 RPC spool，自己背通信与渲染。**B 要实现私有本地端点、身份/版本、事件预算、慢订阅者、快照、收据和崩溃恢复；必须在序列化及送入 Renderer **之前**限量或工件化，不让相同大结果在几层被复制。仍按 `outcome_unknown` 处理副作用。[原选型 §4.1、4.3–4.4][b-arch] · [#22690][o22690] / [#99][s99] | **任意 `custom()` TUI 仍不能变 GUI。**Studio 明确不支持 remote custom，部分文字 widget 能力反而落后于 U；桶④不是再承担下一次升级就能自动消失。[S remote UI][s-custom] · [U RPC 文档][u-rpc] |

## 6. 决策矩阵：A / B / A→B / C

```mermaid
flowchart TD
    S[冻结首发用例与验收承诺] --> N{必须复用同一 OMP 原生事务语义？}
    N -- 是 --> P[验证桶③并提最小上游 PR；没有接点就显式收缩承诺]
    P --> C{是否另立 ADR 并承担下游发行责任？}
    C -- 否 --> X[不选整套 C]
    C -- 是 --> Y[才允许重新评估 C；仍验桶④]
    N -- 否 --> G{首发必须在 GUI 闭环 Plan / MCP / Agent Hub / 结构化审批？}
    G -- 是 --> B{PoC 5 与隔离、审批、重启门禁通过？}
    B -- 是 --> BB[直接 B：独立受管 Bun 控制面]
    B -- 否 --> R[暂停受影响能力；若为硬需求则 No-Go]
    G -- 否 --> A{PoC 1 与单写者、冷交接门禁通过？}
    A -- 是 --> L{高保真缺口是否仅为局部或后续需求？}
    L -- 是 --> AB[A→B：保留端口，先局部 Helper；同会话不并写]
    L -- 否 --> AA[A：原版 RPC + 冷交接]
    A -- 否 --> F{B 通过同一失败用例与 PoC 5？}
    F -- 是 --> BB
    F -- 否 --> R
```

**量化权重（建议值，不是测量）**：1–5 分，越高越合适；权重分别按两种产品目标给定。先过硬门禁再计分；桶③、合规或安全是一票否决项，不做平均。A→B 按**首发仍是 A**评估，迁移并不提高首发能力；C 的能力分不包含 `custom()` 的幻想。[原选型 §2、§5][b-compare] · [本文 §3–5 的证据矩阵](#3-四桶常规方案到底能不能做)

| 维度 | 数字员工优先 | 原生桌面优先 | A | B | A→B | C |
|---|---:|---:|---:|---:|---:|---:|
| 首发 GUI 闭环能力（D3） | 15% | 45% | 2 | 5 | 2 | 5 |
| 大结果、失联与收尾风险可控性（D2/D3/D5） | 25% | 25% | 2 | 4 | 2 | 3 |
| Windows 发布 / 原生依赖成本（D1/D2/D7） | 25% | 10% | 5 | 3 | 5 | 1 |
| 升级与长期维护（D3/D7） | 20% | 10% | 5 | 3 | 4 | 1 |
| 首发范围与集成负担（D3/D4/D6） | 15% | 10% | 5 | 3 | 4 | 1 |
| **加权分 / 5 · 数字员工优先** | **100%** | — | **3.80** | **3.55** | **3.45** | **2.10** |
| **加权分 / 5 · 原生桌面优先** | — | **100%** | **2.90** | **4.15** | **2.70** | **3.30** |

- **A**：数字员工优先，近期不承担 Bun/SDK 的打包风险，接受有名称、有流程的冷交接与 RPC 边界。A 仍有 `node-pty` / Electron 原生发布成本，不能表述为“零原生风险”。[原选型 §2][b-compare]
- **B**：首发就要完整的原生 GUI 工作流，或 A 在**必须支持**的结果规模上触发 #22690 且不能通过兼容的前置限量/工件化规避；两者都要求对照 PoC 5 通过。D2 选受管 Bun worker 不自动要求把 Electron 或所有 Node 业务移到 Bun。[原选型 §2][b-compare] · [#22690][o22690]
- **A→B**：仅一个局部能力缺失或需求尚未冻结，沿用 `OmpControlPlane` 和业务 DTO，先独立 Helper、后按同一合同替换；Helper 如需写当前会话必须独占，不允许“RPC 跑回合、SDK 并写同 JSONL”。迁移保留账本/索引，不做两个真相源。[原选型 §4.2–4.3][b-arch]
- **C**：不是 A 或 B 失败后的默认兜底。仅在桶③是不可降级硬要求、最小上游接点不能满足且团队另行批准下游发行责任后重开；否则只借权威快照、世代围栏与有界投影。[原选型 §2][b-compare] · [Studio 升级账单][patch-ledger]

### 立项前 3 天：并行 PoC 1 和 PoC 5，一次拍板 D2/D3

是对[原 PoC 1 / 5][poc-base]的加测提案，不是仓库现有脚本。两路共用冻结的 OMP 版本、Windows x64 和**隔离的测试 profile/工作区**；不使用真实模型账号或敏感凭据。两路同时开展，不能拿 Fake RPC 替代真实 OMP/Bun 原生门禁。

| 时间 | PoC 1 · A：验证 #22690 与可承诺上限 | PoC 5 · B：验证无补丁 SDK 与 Windows 原生 |
|---|---|---|
| **第 1 天：跑通基线** | 固定官方 U、协商 v2，用可控工具输出和本地测试链路验证 `>1 MiB`、`<64 MiB` 的分片，消费与渲染解耦；记录 ready、收据和退出。 | 独立 pin Bun `>=1.4.4`、U SDK 和目标 `.node`；验证真实 `createAgentSession`、natives 加载、状态读写与 `dispose()`。不依赖系统 Bun，不在 Electron 里 import。 |
| **第 2 天：打到失败边界** | stdout 全速读下，用合成非敏感工具结果测 **20 / 21 / 25 MB**，同时记录实际 JSON 字节、帧数、spool/RSS、退出码与终态；对照默认、delta、去 `turn_end` 后的上限。另按原 PoC 独立测暂停读 2 秒和恢复，区分真正慢读与 producer 突发。 | 让本地受控流程实际进入 Plan、触发 `setPlanProposalHandler` 并审核/取消，不只检查符号存在；通过 `mcpManager` 挂载/重启/卸载本地测试服务，验证挑战回调和无凭据取消。用同一 25 MB 输出核对直订阅与有界转发，不声称消灭 OOM。 |
| **第 3 天：验收与裁决** | 必做用例有真实终态，失败时无假完成、无自动重放、进程退出/锁释放可核查。若超预算结果只能靠幸运过滤、或外部工具无法前置控量却属于产品必做，A 的该路径 **No-Go**。 | 运行结束与取消后，临时资源/工作目录可释放或替换，受管进程收尾；不同 workspace 的设置/权限不得相串，核验审批拒绝与重启续接。目标 Windows 安装形态不过，B **No-Go**，不把开发机有 Bun 当发布成功。 |

**按结果拍板：** A 过、首发接受 RPC 边界 → **A**；A 过、仅局部高保真且 Helper 能独占 → **A→B**；B 过、首发高保真必做或 A 对必做负载失败且 B 通过同例 → **B**。两路均不满足硬要求 → 暂停受影响的写能力或缩减产品承诺，不降 v1、不自动升级到整套 C。**PoC 2–4 仍按 [原门禁][poc-base] 验收**：Host Tools/URI 权限、并发/回收、真实 PTY 单写者往返；三天只为 D2/D3 主路提供证据，不代表其它门禁通过。

| 与现有 D1–D7 的衔接 | 需更新与不变项 |
|---|---|
| **D2 / D3：本报告的决策变更** | D2 让隔离 Bun 与 Node 方案同步取证；D3 写清 A 冷交接、扩大 B 的首发适用条件，并将不可控的 RPC 大结果退出纳入主路线 No-Go。C 仍需独立 ADR。 |
| **D1 / D4 / D7：不因集成路线自动翻案** | 壳、渲染栈及工程工具仍是待拍板的原推荐；补上真实 Windows 原生加载、安装/退出、快照恢复和大结果后的渲染门禁。换壳不补 OMP 业务 wire。 |
| **D5 / D6：保持单写者与治理权威** | OMP 持有 transcript 写权，产品只读索引可重建；员工、看板、外发和审批收据由本地业务层治理。禁止第二个写者、未知副作用盲重放、将隐式工具执行冒充人工授权。拍板后才按 [AGENTS.md][rules] 与 [原 D1–D7][b-decisions] 回填 SDD。 |

[rules]: ../AGENTS.md
[steelman]: research/omp-studio-steelman-and-landmines.md
[scars]: research/rpc-and-studio-scars.md
[baseline]: 技术方案对比和推荐.md
[b-compare]: 技术方案对比和推荐.md#2-整机架构路线终极对比a--b--c--d
[b-arch]: 技术方案对比和推荐.md#43-ompadapter托管生命周期与故障语义
[b-decisions]: 技术方案对比和推荐.md#5-adr-decision-checklistd1d7
[poc-base]: 技术可行性报告.md#8-立项前-5-项必过-pocgo--no-go
[patch-ledger]: research/omp-studio-steelman-and-landmines.md#附录-a四组-seam-的逐文件原文索引
[u]: https://github.com/can1357/oh-my-pi/tree/f8e5b80af1229795be26731e0904864a0090f3de
[um]: https://github.com/can1357/oh-my-pi/tree/ae9815625f6bf6db8259618b88b2966dde5d6036
[s]: https://github.com/the-snowpear/omp-studio/tree/11832b6d4b632b5b75b7228cfa3804551ac63ffe
[sm]: https://github.com/the-snowpear/omp-studio/tree/65dac4078bd74ae7da4e9d10d37c7da09892af12
[p]: https://github.com/FaqFirebase/pi-desktop/tree/caeaece60e89d0876c427f701f055a38f7aeefcd/src/main
[p0]: https://github.com/the-snowpear/omp-studio/blob/15de64a6ecdf2370e9f8d421e9b38dfa7d6a80d1/omp-patch/README.md#L39-L75
[p0-rpc]: https://github.com/can1357/oh-my-pi/blob/45e12e5bb758198a920c6070e7e64cb33b21beac/docs/rpc.md
[s-init]: https://github.com/the-snowpear/omp-studio/commit/ac0c4cea7dd609ce123f502c98145cee2e2b863a
[s-ui]: https://github.com/the-snowpear/omp-studio/commit/641a0542e1b5ff54419a60ae218548be7a09ef6a
[s-fork-commit]: https://github.com/the-snowpear/omp-studio/commit/ca8b275ed98a6794d935379eaf8e80b4380f6456
[bridge]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/docs/architecture/runtime-bridge-and-host.md#L48-L91
[p1-tui]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/patches/0001-studio-cli-entry.patch#L1250-L1304
[p3]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/patches/0003-studio-modes-and-pause.patch#L882-L910
[p4]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/patches/0004-studio-extensibility.patch#L2376-L2953
[s-transfer]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/bridge-dispatcher.ts#L623-L643
[s-approval]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/remote-extension-ui.ts#L339-L370
[s-live]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/doc/real-conversation/03-runtime-live-events.md#L42-L82
[s-fork]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/services/fork-service.ts#L44-L140
[s-custom]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/remote-extension-ui.ts#L394-L449
[s-budget]: https://github.com/the-snowpear/omp-studio/blob/11832b6d4b632b5b75b7228cfa3804551ac63ffe/omp-patch/overlay/packages/coding-agent/src/studio/bridge-server.ts#L259-L283
[u-rpc]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/docs/rpc.md
[u-sdk]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/sdk.ts#L1223-L1279
[u-plan]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/session/agent-session.ts#L4198-L4223
[u-fork-wire]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/modes/rpc/rpc-mode.ts#L2543-L2594
[u-form]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/modes/rpc/rpc-mode.ts#L1875-L1889
[u-output]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/modes/rpc/rpc-output.ts#L101-L296
[u-storage]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/session/session-storage.ts#L1049-L1088
[u-lease]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/session/lease-client.ts#L166-L268
[u-login]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/modes/rpc/rpc-mode.ts#L3214-L3266
[u-bun]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/package.json#L607
[u-bind]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/sdk.ts#L2084-L2099
[u-exports]: https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/package.json#L53-L69
[o22690]: https://github.com/can1357/oh-my-pi/issues/22690
[o16944]: https://github.com/can1357/oh-my-pi/issues/16944
[o5380]: https://github.com/can1357/oh-my-pi/issues/5380
[o17371]: https://github.com/can1357/oh-my-pi/issues/17371
[o20156]: https://github.com/can1357/oh-my-pi/issues/20156
[o22464]: https://github.com/can1357/oh-my-pi/issues/22464
[o18719]: https://github.com/can1357/oh-my-pi/issues/18719
[o18079]: https://github.com/can1357/oh-my-pi/issues/18079
[o22726]: https://github.com/can1357/oh-my-pi/pull/22726
[o22406]: https://github.com/can1357/oh-my-pi/pull/22406
[o22135]: https://github.com/can1357/oh-my-pi/pull/22135
[o20722]: https://github.com/can1357/oh-my-pi/issues/20722
[o20723]: https://github.com/can1357/oh-my-pi/pull/20723
[o22618]: https://github.com/can1357/oh-my-pi/issues/22618
[o19523]: https://github.com/can1357/oh-my-pi/issues/19523
[o19527]: https://github.com/can1357/oh-my-pi/pull/19527
[o21554]: https://github.com/can1357/oh-my-pi/issues/21554
[o21556]: https://github.com/can1357/oh-my-pi/pull/21556
[p123]: https://github.com/FaqFirebase/pi-desktop/issues/123
[p127]: https://github.com/FaqFirebase/pi-desktop/issues/127
[p58]: https://github.com/FaqFirebase/pi-desktop/issues/58
[p98]: https://github.com/FaqFirebase/pi-desktop/issues/98
[p70]: https://github.com/FaqFirebase/pi-desktop/issues/70
[p132]: https://github.com/FaqFirebase/pi-desktop/issues/132
[s87]: https://github.com/the-snowpear/omp-studio/issues/87
[s100]: https://github.com/the-snowpear/omp-studio/issues/100
[s103]: https://github.com/the-snowpear/omp-studio/pull/103
[s32]: https://github.com/the-snowpear/omp-studio/issues/32
[s76]: https://github.com/the-snowpear/omp-studio/issues/76
[s99]: https://github.com/the-snowpear/omp-studio/issues/99
[s105]: https://github.com/the-snowpear/omp-studio/pull/105
[s52]: https://github.com/the-snowpear/omp-studio/pull/52
[s86]: https://github.com/the-snowpear/omp-studio/pull/86
[s8]: https://github.com/the-snowpear/omp-studio/issues/8
[s9]: https://github.com/the-snowpear/omp-studio/pull/9
[s18]: https://github.com/the-snowpear/omp-studio/issues/18
[s50]: https://github.com/the-snowpear/omp-studio/issues/50
