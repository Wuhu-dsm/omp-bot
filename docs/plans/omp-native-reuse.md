# OMP 原生复用专项：复核与分片执行单

[原始审计（原文留档）](../research/omp-native-reuse-audit-19-7-1.md) · [M3 交付计划](m3-delivery.md) · [升级治理](../specs/omp-upgrade-automation.md)

## 1. 裁决与证据边界

**功能做全，不把终端的实现方式也搬过来。** Plan、Goal、Schedule、审批、改发、多媒体、子代理、PTY、冷读和后续模式均保留。原报告提出的冻结或削减功能，不作为执行选项。本计划开篇是当时复核口径，不把开篇写成现行未修复声明；后续批次结果见 [M3 交付计划](m3-delivery.md)。

当时基线：`dev` 的 `65092b3`，Worker 七个 OMP 包锁定 `19.7.1`；另有工作区在途的抽屉、文件预览和规格调整。原审计 472 个生产文件、69,214 物理行里，桌面端 45,598 行，Worker 16,130 行，其中独立编排目录 1,147 行。**行数不是重复量**。87 个生产文件引用 187 条不同 OMP 包路径；子路径不等于私有 API。当时补丁在 `scripts/verify-s15-upgrade.allowlist.json:9` 为 368 行变动（+298/−70），不是净增。现行补丁变更为 **574** 行 / 35 文件。不要以删掉全部 Worker、替换为 CLI 或承诺固定瘦身比例作为目标。

本次是源码、调用方、测试内容和产品约定交叉复核，未运行程序、未复现用户数据损失。原表第 2 节按行顺序编号 F1–F5，第 6 节编号 D1–D2，A/B/C 沿用原号；各组相互重叠，例如 F2 和 C3 是同一条链，不合计为独立缺陷。**确定**指代码路径和差异明确；**风险**指存在路径，未证实真实发生；**实验**表示禁止直接替换；**保留**是当前裁决，不是未处理。

### 为什么代码越来越难信任

1. **规格改变了谁做决定。** [M2 边界](../specs/m2-s1.5-sdk-capabilities.md) §1.2 让宿主投影、内核决策；[M3 总规](../specs/m3-orchestration-and-pty.md) §1、§3 又让编排层承接多种状态机。禁止直接 import SDK 只防依赖越界，挡不住按 TUI 源码重写算法。解决办法是逐个取消第二个决策者，不是移动文件。
2. **多种“成功”混在一起。** 桌面命令返回、SDK 接纳、用户消息实际交付与最终落盘是不同时间点。定时任务先移除再启动异步操作，插话有在途票据、另一个等待计数，还可能跟原生快照混淆。修复时按事实来源分开，不能把所有状态都塞进一套新状态机。
3. **现有绿色记录证明的范围不足。** `W/workflow-adapter.test.ts:75–83,122–129` 用真会话，但投递只把字符串写进数组；`E/m3-s4.mjs:103–121` 等待旧弹窗，[交付记录](m3-delivery.md) 末尾已记载后半程受阻。旧冷读样例也不是原生合法 Goal。首先恢复能推翻实现的独立证据，不能拿已有测试数证明端到端无误。

### 实现优先级和边界

**完整原生操作 → 可复用的无界面控制器 → 现有原语、事件、结果 → 仅缺入口时独立验证薄接入 → 最后才自建最小差异。** 以当前锁定原版实际可导入、能在 `restrictToolNames:true` 与桌面权限下运行、能随单文件 Worker 发布为准。明确标出原版、项目补丁、仅 TUI/私有实现。找得到相同名字，不代表可以调用；命令有解析器，不代表有完整处理器。

- OMP 负责会话和队列事实、执行、原生目标及用量、持久化和原生作业。Worker adapter 是唯一 SDK 接触点，做必要的权限、录制和事件转换；`orchestrator/` 不直接导入 SDK。Host 只管进程、写者锁、休眠唤醒与只读历史。窗口拥有尚未发送的草稿、交互与展示，不用界面计数反推执行状态。
- 优先保留正在工作的受限路径。确有缺口且薄接入也不合格，才可单独提审自研状态机：必须写明真实调用方、无法复用的行为样例、唯一写者、转移和退出条件、升级代价、替代条件。没有当前调用方则不建能力框架、模式总线、通用调度器或兼容层。不以减少行数放开审批、泄漏原文、启用通用 RPC 或破坏 0 Worker 冷读。
- 在每个改变行为的切片开始时先更新相应 spec；遇到相互冲突的规格先消歧。例如总规 §4.4 与 [S4 规格](../specs/m3-s4-autonomous-modes.md) §3 关于 `.start()` 的分歧，现状以 S4 禁止绕过受管投递为准。现有 `≤430` 软上限与 `<600` 硬门禁不变。拟议定时调度接入点不在 M3 原批准清单，合入前须单列准入，不可用余额替代评审。

路径简写：`W/` = `packages/worker/src/adapter/`，`O/` = 同级 `orchestrator/`，`T/` = 同级 `__tests__/`，`H/` = `packages/host-core/src/`，`P/` = `packages/protocol/src/`，`M/`、`R/` = `apps/desktop/src/main/`、`apps/desktop/src/renderer/`，`E/` = `apps/desktop/e2e/`。`U/`、`A/` 分别表示 Worker 实际解析的 `@oh-my-pi/pi-coding-agent/src/`、`@oh-my-pi/pi-ai/src/`。行号为本次定位线索，执行时以实际调用为准。

## 2. 执行顺序与首批任务

每个编号是一张可独立指派、验收、撤回的工作单。**先恢复端到端验收，后替换；修错不捆绑补丁实验。** 当时执行顺序：先做 V0、F1、F3、F2a/F2b；F4 与 F5 可分别并行。之后做 A4、A1、A3、A2、A5 和 B2，择收益最高的一条深链 C3 实验。其余按模块派发，无需等所有微小候选完成。触碰同一文件、共享协议或补丁的切片依次合入。各批结果见 [M3 交付计划](m3-delivery.md) §7.3–§7.8；现行补丁变更为 574 行 / 35 文件。

|工作单 / 前置|问题、范围与动作|可观察验收（不满足即不放行）|
|---|---|---|
|V0 验收修复 / 无|`E/m3-s4.mjs:103` 起整段弹窗改为当前右侧「目标全貌」标签。对照 `E/right-drawer.mjs:191–193` 判定选中页签和 `[data-goal-detail-pane]`；校正 `:81` 对固定英文句子的负断言为实际内部提示不进气泡，`:156` 判定 `#planTrigger` 消失。只改测试和记录，不能为旧脚本恢复旧 UI。分清历史通过和当前可执行。|断言目标正文、暂停、预算编辑/取消、继续、关闭、`/goal show`；必须抵达后半段互斥、暂停、取消和 2 秒休眠唤醒，观察实际请求、回包和释放。联用 `E/mode-exclusion-overview.mjs`，不能跳过失败段。|
|F1 取消命令 / 无|**确定。** `R/runtime/submit.ts:29` → `R/composer/actions/routing.ts:199–206` 将缺参变成 `all`，`W/workflow-port.ts:274` 真会清空。按 `U/slash-commands/builtin-session.ts:79` 的目标规则，仅显式 `all` 全撤，兼容 `3` 与 `#3`；原生 `parseScheduleCommand` 只拆词。协议端只允许单一有效目标，明确保留按钮路径。|真实路由下预置两条，缺参、非法号、额外目标、混用 id/all 均零取消、保留草稿且不发模型；单项只撤指定项，显式全撤才清空。仅定时新增允许多行正文，不能让取消命令吞掉多行。覆盖 `R/composer/actions/commands.test.ts`、`T/bridge.test.ts` 及 V0 后的 `E/m3-s4.mjs`。|
|F3 服务输出 / 无|**确定。** `U/daemon/units.ts:768–815` 非跟随读取返回尾窗；`W/project-services.ts:148–173` 空 `terminalOutput` 遮蔽 `text`；`R/terminal/service-view.tsx` 再拼接，绕开 `R/stream/terminal-buffer.ts:74` 既有快照处理。按非空回退、校验响应代次，把完整尾窗含空值直接传 `update`，复制取同一快照；统一 `P/terminal.ts` 和 S3 的游标语义，游标不代表增量。|`W/project-services.test.ts` 的真实服务探针补非 PTY 和 PTY；`E/m3-s3.mjs` 只查日志正文，不能命中命令栏。静默轮询不增长，追加只出现一次，两条真同文行均保留，滑窗、清空、换代、ANSI 和复制一致。不得按行文本去重。|
|F4 粘贴 / 无|**确定，限菜单阈值为 0。** `W/input-clipboard-cli.ts:26` 经主进程到 `R/composer/attachments/layout.ts`；按 `U/modes/controllers/input-controller.ts:3859` 给自动菜单加正阈值条件，不改变折叠或手动操作。|`R/composer/attachments/layout.test.ts` 覆盖 0、默认前一行/临界行、10/11 行、1000/1001 字符及单行长文本。`E/s2-input-attachments.mjs` 确认 0 不自动弹出、默认菜单和取消仍可用、原文无损。|
|F5 冷热历史 / 无|**确定是解析口径差异，不是已证实错误续跑。** `H/cold-transcript.ts:96,154` 宽读旧格式，`W/workflow-history.ts:8` 调 `U/goals/state.ts:23` 要求嵌套且含 `createdAt` 等。区分“历史可显示”和“内核认为可运行”。合法记录对齐；原生不接纳的残缺记录保留可读历史，不伪造活动资格。|`H/__tests__/pool-schedule-and-cold.test.ts:26` 旧例单列，再用同一份真实 SDK JSONL 做冷热差分。覆盖缺时间、扁平旧数据、完成/放弃、多目标、分叉及切叶。合法活跃目标热恢复按 `onThreadResumed()` 暂停是正确差异；不自动续跑、不改源文件、冷读不拉 Worker。与 B10 共用样本。|

### F2：先修投递结果，再讨论删除计时器

**已确认顺序，未确认实际丢失。** `W/workflow-port.ts:97–105` 先 `cancel`、发状态和 `schedule_fired`，然后才派发；`W/sdk-adapter.ts:117–132` 用 `void runPrompt`，因此 `await dispatchTurn` 不能证明接纳。`U/session/agent-session-types.ts:548–567` 与 `U/session/agent-session.ts:12059,12989` 表明空闲接纳早于预检，流中接纳仅指入队。`scheduled-prompts.ts:40` 的 `done` 还可能是拒绝后归还原文。不能改成“等整轮结束再删”，也不能拿布尔返回当回执。

- **F2a 受管投递 / 依赖 V0 的验收，不依赖 C3。** 只收紧 `W/sdk-adapter.ts → session-hosts.ts → workflow-port.ts` 的定时投递合同；复用现有 `runPrompt` 的绑权、预处理、录制、`onPromptAdmitted` 与原生退回通道。到点和立即执行对同会话同项只允许一笔在途操作，沿用现有执行占位，结束即释放，不复制任务列表。接纳与提前结束分开，原生已接纳才允许宣布触发；忙/压缩/暂停保留，不立即空转；确切拒绝时不报成功，按原生规则把原文可恢复地交回原会话，确认退回前不移除，不覆盖草稿。接纳后失败明确结算，状态未知不盲目重播。**不新增第二份持久化队列。**
- **跨层闭环。** `R/runtime/workflow.ts:323` 立即执行不要先覆盖现有轮；用 `R/runtime/session.ts:169` 的真实事件接管，首个可见轮次事件前建立归属。空闲触发只建一轮，流中 `followUp` 不抢主轮。已有订阅发列表时删重复手发。无活动轮时拒绝也必须可见（不能只走 `:189` 后的 notice）；不合成第二次 `agent_end`。`W/sdk-adapter.ts:262–281` 的结算会等待宿主回调，回调不得反等 `primary`；会话宿主挂妥并恢复模式后才允许补发。
- **F2b 休眠交接 / 可与 F2a 分开。** `H/session-pool.ts:69–74,142,254–257,377` 同步所有槽的快照，回调却只唤醒休眠槽；`H/pool-schedule.ts:52–81` 对未变化的到期头再次零延迟排程。**新增静态风险**：暂停、热态忙或唤醒失败的早项可能饿死其他槽。沿用池内现成状态，只让可唤醒的休眠槽参选，睡眠/唤醒/关闭时重算；失败不对同一过期项忙等，保留可恢复记录和其他槽的机会。热态权威空列表不能被旧缓存回填。
- **验收。** `W/workflow-adapter.test.ts` 补穿过真实适配器的隔离回环，`H/__tests__/pool-schedule-and-cold.test.ts` 补双槽，`R/runtime/workflow-and-plan.test.ts`、`R/runtime/session.test.ts`、`E/m3-s4.mjs` 断言真实归属。逐项注入：接纳前模型不可用、接纳后预检拒绝、工具或模型失败、立即双击撞到期、流中排队、暂停中到期再恢复、取消撞投递、销毁重开、热槽逾期且另一休眠槽到期、唤醒失败。逐例对照列表、事件顺序、请求数、历史与 UI：无假成功、无静默丢失、无重复派发/结算；故障后可找到原文。不得承诺未验证的跨崩溃恰好一次。

### F5 的两个隔离回归用例（复核新增，不得直接按假设改行为）

1. **F5a 真实放弃与替换。** `U/goals/runtime.ts:466–479` 先发 dropped，`U/session/agent-session.ts:3568–3572` 写的是无数据的 `none`；冷读测试却直接造了带 dropped 的数据。通过真 `dropGoal`、`replaceGoal`、完成、切模式分别生成记录，对照当前分支及重开历史。旧目标不得继续显示为执行中；有 `goal-completed` 的要保留完成态。不能把所有 `none` 直接判为放弃，不能凭推测改写历史。
2. **F5b 恢复事件重入。** `W/session-hosts.ts:53–55` 先绑定观察者，`O/workflow-modes.ts:83–94,258,343–346` 调恢复后才写 `goalId`，暂停事件有机会先重置轮次。用有效且已有两轮的真实目标重开，核对真实回调、轮次、目标 ID 和互斥槽；加末态为 Plan、Precise 的反例。若命中，先按 SDK 最末模式确定可恢复对象、关联 ID 再让事件回灌，撤掉从过期展示历史重造活目标的分支；保留默认暂停。未命中只保留反例结论，不增兜底。

## 3. 去重复的实施清单

### 3.1 小切片：先用已拿到的结果，拒绝负收益替换

以下每行可单独提交。**换**表示原生实现已经存在，仍要过调用方验收；**局部**仅撤指定部分；**条件**需证明语义与维护成本都合格，否则本轮保留。除特别注明，测试名位于 `W/`。

|编号、裁决|交还的动作及可删除项|不动的职责与最小验收|
|---|---|---|
|A4 换，首个 Plan 切片|`O/plan-mode.ts:387` 不拼 `prePlan*` 字段；由 `W/plan-port.ts` 在现有日志写入点调 `U/plan-mode/journal.ts:15` 的 `prePlanJournalData`，与读端配对。|保留计划路径、路由身份、思考档和临时切换；无原模型、同模型只换档、手动覆盖、重开后恢复。跑 `plan-mode-adapter.test.ts`、`T/plan-mode-orchestrator.test.ts`。|
|A1 换|`W/provider-priority.ts:14` 删四字段匹配副本，用 `A/auth/policy.ts:14` 的 `matchesAuthAccountSelector`。|唯一选择、冲突处理、固定账号不交给模糊匹配；`provider-priority.test.ts` 覆盖同邮箱多组织、缺字段和零/多命中。|
|A3 换|`W/provider-usage.ts:16` 用 `A/auth/usage-cache.ts:107` 的 `buildUsageCredential`；删 OAuth/API Key 手拼，补齐 `kiroProfileArn`、`region`、`inferenceRegion`、`activeOrganizationId`。|差异在 `supports` 探测，未证明请求用错账号。`provider-usage.test.ts` 验区域和组织、部分失败、不支持、不输出凭据。|
|A2 局部|`W/session-models.ts:157` 只删切模前重复的 `hasConfiguredAuth`；`U/session/model-controls.ts:284,328` 两种原生切模会核验。|保留目录刷新、模型撤回、同 ID 重绑和传输隔离。普通异常经 `sdk-messages`；`W/plan-port.ts:179,192` 直接调端口，单独验证中文脱敏。`model-switch.test.ts`、Plan 两测验常规、临时、延迟缺凭据均不误切、不多写历史。|
|A5 局部|`W/agent-settings.ts:237–254` 创建和只改角色跳过未消费的首次发现，写后 `hub.loadAgents()` 与额外刷新仅留经验证必需的操作；`U/modes/agents-hub-deps.ts:66,201` 已有发现及暂存刷新。|保留重名、编辑删除身份、原子发布后回读、回退与活动会话刷新。`M/agent-settings.test.ts`、`subagent-definitions.test.ts`、`W/verification/subagent-settings-check.mjs` 真实改名/冲突/写失败；前后统计实际发现次数，不承诺全流程一次。|
|A6 条件|`W/ui-bridge.ts:240` 优先 `runExtensionCompact`，不再手拆压缩参数。|空参、字符串、对象、失败、主子重绑不重发启动事件；`T/bridge.test.ts`、`subagent-ui.test.ts`。若需全量初始化扩展则不换。|
|A7 条件|`W/worktree-create-path.ts:40` 的词法包含检查优先 `pi-utils/dirs` 的 `pathIsWithinLexical`，只删等价词法部分。|`worktree-cli.test.ts` 验根目录、同前缀、`..name`、异盘、大小写、链接逃逸；保留真实路径、`lstat` 和所有权保护。|
|A8 局部 / F3 后|`W/service-leases.ts:19` 和 `W/project-services.ts` 复用 `U/cli/ps-model.ts:30` 的终态表；不得为了格式化再查一次服务。|`restarting` 是 `exitReason`，不能按普通终态丢租约。验终止、重启、断线重连和代次，跑 `project-services.test.ts` 与 `W/verification/lease-probe-ownership.mjs` 对应探针。若引入 CLI 副作用则不换。|
|A9 条件|`W/usage-stats.ts:177,216,239` 的四桶求和可用 `omp-stats` 的 `sumConversationTokens`。先核单文件依赖；不为加法拉入整套显示代码。|`usage-stats.test.ts` 验缓存读写、零值、并列、项目占比、前 30 与明细缺项；保留桌面聚合维度。|
|A10 保留|`W/provider-usage-view.ts:143` 与 `A/usage/shared.ts:22` 的日期解析重叠，单独新增深层依赖省不了维护。|仅同域已有稳定入口且语义相同才顺带改。`provider-usage-view.test.ts` 覆盖无效时间、时区与过期界限。|
|A11 局部|`W/session-edit.ts:94` 已调 `navigateTree`。真实返回 `editorImages`、`editorRichText` 与旧提取一致时删除重复还原；只取原附件尾部，不覆盖改发正文。|保留音频、来源回执、分支前缀、提交前旧叶与失败回滚；同步原子追加不能替异步导航保护。`session-edit-attachments.test.ts:48` 的替身不足，用真实导航加 `session-edit.test.ts`、`E/message-edit.mjs` 验混合媒体、取消与重开。|
|A12 局部|`W/tool-approval.ts:90` 先用原生 `shellCommand`，`W/nested-tools.ts:118` 对已带 `toolCallId` 的 Eval 预加载路径删自造编号。|`U/tools/approval.ts:1239` 无 broker 路径不保证 ID；保留真实参数来源、关联上下文、脱敏和拒绝。`T/sdk-projection.test.ts:192`、`tool-policy-and-grants.test.ts`、`security-boundaries.test.ts` 验同文并发、缺字段、不串授权。不能靠中文提示推断授权。|

### 3.2 不能整体替换的模块

|编号、裁决|单次任务与解决的问题|交付证据 / 保留条件|
|---|---|---|
|B2 先做|`R/runtime/session.ts:103–113,207–213` 用本轮在途 `steerInputs` 票据派生等待数，删除独立加减。快照无桌面票据，且内核可先缩队再发用户事件，`liveSteered` 不是额外一队。|`R/runtime/session.test.ts`、`R/stream/__tests__/steer-feedback.test.tsx` 验连续同文、附件、回执前送达、拒收、跨会话、主轮结束。只有同轮后续用户消息标送达，不能把 `queue_update` 直接当送达。|
|B1 保留原生 prompt，依赖 B2|`U/session/agent-session.ts:11338,12746` 的 `joinActiveTurn` 仅认特定活动轮，缺音频、富文本和相同预处理；不整换。用 `onPromptQueued` 区分入队，不能作为原子拒绝闸门。核 `W/sdk-adapter.ts:241–242` 与 `M/ipc-handlers.ts:273–277`，布尔结果被丢弃，不能反推拒收。|真实拒收需在错误通道回滚录制票据、保留附件和暂停队列；已入队不可重发。验预处理中止、结束边界、魔法词、附件重试、改发、换模；`input-delivery-and-fallback.test.ts`、`R/runtime/session.test.ts`、`E/s2-dispatch.mjs`。下一轮独立草稿不改成 SDK `followUp`。|
|B3 实验，不直换|`M/custom-providers.ts:85–106,337` 前缀取最新 SQL 可能混命名空间，但它是设置页原始目录，非第二个执行路由。`ModelRegistry` 完整目录已叠加覆盖；`pi-catalog` 常规读取可能清坏行。只验证可否拿到原有 Worker 配置域内、覆盖前的只读来源；标准 `/models` 单独对照原生发现。|`M/custom-providers.test.ts`、`custom-provider-metadata.test.ts`、`E/providers.mjs` 验同供应商不同端点、清覆还原、草稿、特殊请求头、404 回退、包装响应。离线零写零出站、旧库摘要不变、不得唤醒会话；不能等价则保留只读路径，不另造缓存。|
|B4 保留|`P/magic-ranges.ts` 负责即时着色，`U/session/magic-keywords.ts` 已负责真实注入。以 `magic-ranges.test.ts` 差分测试防漂移。|围栏、标签、词边界、UTF-16 与开关。仅有可同步、轻量且符合分层的原生纯入口才删匹配器；禁止每个按键走 IPC。|
|B5 局部 / F1 后|`R/composer/actions/catalog.ts`、`routing.ts` 对照 `U/slash-commands/builtin-registry.ts` 和原生解析。目录与别名用现有一致性校验；仅移除能直接消费的重复词法，不接入 TUI 路由。|`R/composer/actions/commands.test.ts`、`E/s2-input.mjs` 验别名、未知、缺参、中文原因、留稿、零误发；保留桌面准入和中文展示。|
|B6 条件|`W/read-source.ts`、`read-routes.ts` 仅对等价的通用 URL 和 JSON 片段用原生 router、`parseJsonSelector`、`splitJsonQueryTarget`，避免两套语法。|`T/read-routes.test.ts`、`T/read-snapshot.test.ts`、`bun run verify:desktop:read` 验 SSH 端口、Git 引用、选择器、MCP、SQL、敏感路径。保留回看授权、物理锚点和脱敏。|
|B7 实验|`W/job-history.ts:70` 覆写 `backgroundJob` 可望撤下。对可提升的前台对象用 `U/async/job-manager.ts:699,1082` 的 `onJobsChanged(listener,[id])`，核对同一对象和代次；提升、淘汰、关闭解绑。不依赖声明外回调参数，不扫全表。|`job-history-and-delivery.test.ts`、`job-history.test.ts`、`H/__tests__/recorded-jobs.test.ts` 验先结束后提升、从未提升、同名换代、父子晚到、仅结算一次。订阅无法安全释放或开销更高则保留；不能顺删承载父关系和 Eval 归属的其他钩子。|
|B8 保留|`W/native-jobs.ts:75` 等物理进程退出，`U/exec/shell-job-controller.ts:462` 只等运行中作业；不能把已取消视为已退出。|`native-jobs.test.ts`、`session-runtime-close.test.ts` 验取消后进程尚在、整树退出与无关会话存活。|
|B9 条件 / 与 A7 分交付|`W/worktree-create.ts` 对照 `pi-natives.resolveRef/listBranches`，只撤精确本地分支查询对应的 Git 子进程。|`worktree-cli.test.ts`、`E/s2-worktrees.mjs` 验同名标签、游离 HEAD、大小写、层级冲突和分支竞态；保留创建前后身份、清源、搬迁和补偿。|
|B10 保留 / 与 F5 合样本|`H/session-path.ts` 的零进程冷读不是第二个执行器。用 SDK `getBranch`、`buildSessionContext`、`readScheduledPrompts` 生成预期，不向 Host 引入 SDK。|`H/__tests__/cold-read.test.ts`、`pool-schedule-and-cold.test.ts`、`bun run verify:desktop:history` 验 Goal 随当前叶，定时取全文件最新快照，搜索、中文、锚点、文件哈希和 0 Worker。|
|B11 局部|`W/provider-usage-view.ts` 常规窗口比对 `A/usage.ts:186` 的 `resolveUsedFraction`；`W/usage-stats.ts` 只替原生 rollup 能完整表达的维度。|`provider-usage-view.test.ts`、`usage-stats.test.ts` 验非 100 上限、独立剩余值、未知、最紧额度、每日四桶、失败及主力模型；不同含义不合并。|
|B12 保留安全边界|`W/subagent-role.ts`、`subagent-dispatch.ts:64` 仅尝试删 SDK 已完成的重复角色、深度推导或补 `task`。|`subagent-native-policy.test.ts`、`subagent-policy.test.ts`、`subagent-dispatch.test.ts` 验深度、空声明、禁 Eval、`exec` 展开、父工具与后代白名单交集。只要权限扩大就否决。|

**附：仓内重复，不计 OMP 重写。** `R/runtime/session.ts:284`、`plan.ts:101`、`workflow.ts:101` 仅合并相同的注册、初始化及快照投影；复用现有 `initWorkflowPatch`，不造全局“会话就绪管理器”。普通发送保留 `localOnly`、迁移和热模型复核，Plan 保留乐观态回退，工作流保留首建行为。仅在三条真实调用可用同一语义且净减少时做，验欢迎页、睡眠恢复、分支、失败重试、切会话迟到结果。与 B1、B2 分开提交。

## 4. 三条主流程：删什么、凭什么删

### C3 定时调度：优先做的整段替代实验（依赖 F2a、F2b）

目标是**删除一套热计时、忙重试和串行循环**，不是删除 Schedule。`U/session/scheduled-prompts.ts:100–224` 已有排序、超长等待、重入保护、换代、忙重试和持久化。`U/session/agent-session.ts:2885,5184` 却将会话实例的投递绑定到内部 `this.prompt`，裸 `.start()` 会绕过桌面录制与绑权；`PromptSchedulerHost.deliver` 可传给新构造器，不等于可替换现有实例。禁止再造一个 scheduler 或同时启动两套时钟。

1. **C3.1 只做对照。** 在隔离根分别运行现行桌面路径和同版原生对象，两边用同一组输入但各自独立的文件与回环端点。对照列表顺序、原文退回、实际请求、首帧、落盘和暂停/恢复。先确认是否已有等价注入入口；有就直接用，不打补丁。
2. **C3.2 薄接入实验。** 若仍缺入口，只在同一 `session.scheduledPrompts` 上验证可选受管投递回调，例如 `start(deliver?)`，不传时维持原版；若可更窄地只注入受管发送并保留原生接纳判断，优先后者。上游只暴露调用点和必要类型，业务回调留在 `W/`。自动投递沿用原生 `busy/done` 和原生移除逻辑，立即执行共用同一在途约束，二者不得重复删除、发状态或执行。`stop()` 不会截断已开始的循环，每项均须复核暂停、换代、销毁；无回调时 RPC/TUI 行为不变。
3. **C3.3 通过才切换。** 复跑 F2 全部场景，加同毫秒两项、第一项后暂停、长延迟、重载、`reset/limit` 宽限、审批、流中入队、收尾未释放。若可等价，移除 `W/workflow-port.ts:85–157` 中 `armScheduleTimer`、`pumpDueSchedules`、本地忙重试和相应触发点，保留列表投影、手动命令及 Host 跨休眠闹钟。若无法去掉旧循环、需要改上游策略或破坏录制，放弃补丁，保留已修正的 F2。禁止留双路径开关。

### C1 计划模式：保全闭环，逐个消除本地判断（依赖 A4、V0）

**不砍 Plan，也不拿 `setPlanModeState` 冒充完整流程。** `U/modes/interactive-mode.ts:4855,5270,5533` 和 `U/modes/acp/acp-agent.ts:2776,2924` 是不同宿主的私有操作。当前已复用 `preparePlanForReview`、`setPlanProposalHandler`、模型转换、计划引用、自动保存、压缩与 `resetSessionContext`。先让原生读写模型日志对称；核对模型路由身份的精确还原、`@plan` 生效与手动覆盖，删仍在重复计算的字段或判断，不再做一层同形包装。

- **保留** `O/plan-mode.ts` 中尚无等价入口的审阅协同、审批与只读工具策略、延迟切模与失败恢复；`W/plan-port.ts` 对接原生操作，前端保留草稿、批注、保存、抽屉、窄窗与历史预览。只有无界面、受限会话可消费的完整操作出现且对照通过，才整体撤掉对应协调段；为了复用而导出整个 TUI 控制器不合格。
- **逐动作验收**：保存后审阅不关；打回携带最新编辑与反馈；压缩成功后按序切回，取消/失败不误执行；清上下文执行保持原会话文件与 ID；保留上下文执行遵守容量判定。重复确认只触发一次；计划外写入被拒，结束后权限、模型、思考档按合同恢复；审阅不可休眠；历史点击显示对应编辑当次内容，不扩大路径授权。
- 跑 `T/plan-mode-orchestrator.test.ts`、`W/plan-mode-adapter.test.ts`、`H/__tests__/plan-pool.test.ts`、`R/runtime/plan-model.test.ts`、`R/runtime/workflow-and-plan.test.ts`、`E/m3-s2.mjs`、`E/mode-exclusion-overview.mjs`。计划预览相关在途改动按落地版本另验，不能借此改写用户文件。

### C2 目标模式：收紧恢复和续跑，不接管第二个控制器（依赖 F5、V0）

- 原生 `goalRuntime` 已负责创建、替换、暂停、恢复、预算、放弃和记账。保留它为唯一当前目标来源。`O/goal-history.ts` 只做历史读模型；互斥槽与前端撰写意图不是第二份运行态。先完成 F5a/F5b，再清理能由内核读取的重复活动标志。保留 Guided 访谈、工具准入、用户主动停止、临时授权恢复和受管录制。
- `U/modes/rpc/rpc-goal.ts:240,359,391` 有 `RpcGoalController`，但拒绝受限工具会话，缺引导和预算操作，续跑还有 RPC 开关；`W/session-bootstrap.ts:128` 必须保留受限模式。**不关限制、不伪造会话、不并挂控制器。** 这不是只缺一个公开回调，当前不打补丁强接。真正出现同合同入口后，先用标准目标对照，合格才删 `O/workflow-modes.ts` 中对应续跑计时和抑制逻辑。
- **当期可做**：`O/workflow-modes.ts:300–315` 比较相邻摘要，RPC 在续跑轮才看空活动或相同摘要。先在 S4 明确普通首轮、续跑轮及用户介入的区别，再按内核语义测空首轮可续一次、首次续跑为空即停、工具后空轮、相同/变化摘要、用户主动停止、排队、暂停与预算变化，不按全会话重算。用原生 `goalContinuationActivity`，不要另写摘要算法。验模式两两切换含暂停目标、无残留工具与胶囊。跑 `T/workflow-modes.test.ts`、`T/goal-history-and-guard.test.ts`、`W/workflow-adapter.test.ts`、`R/runtime/workflow-and-plan.test.ts`、V0 两个离屏验收。

## 5. 两张补丁回收单：各自独立，不抵扣新补丁

基线 `patches/@oh-my-pi%2Fpi-coding-agent@19.7.1.patch`。原报告给的是静态候选，不是可直接删除的代码量。原版、当前补丁版和候选版必须有独立安装根；不得修改正常开发环境的 `node_modules` 来证明结论。

|工作单|限定范围和收益|额外放行条件|
|---|---|---|
|D1 显式导出|只撤补丁 `:58–65` 的 8 条映射，验证原版 `./*`、`./tools/*` 仍指向相同源码和声明。原审计按生产只计 14 条，另含 `W/verification/entries-protocols.mjs:5–7`、`eval-isolation-probe.mjs:10` 的 4 条验证入口，至少核这 18 条。|逐条对照类型与 Bun 解析，运行源码、单文件和验证探针首帧。升级门禁核摘要，非硬性要求 8 条导出；任何一条解析不一致就保留对应必需映射。不得顺带删 `propose`、`goal`、服务或授权补丁。|
|D2 WorkPool 续轮|`W/subagent-dispatch.ts:30` 注册宿主后补丁强制 `freshAgents`，`U/task/workpool.ts:146,272,307,512` 桌面每项新建。只尝试恢复原生拆队与首轮判断，撤不可达的续轮 `observation`、`outcome` 和专用透传。|不能整段删；保留首轮 `parentToolCallId`、批次、取消及共享 `assignment`，后者还供 `U/task/restore.ts:203`、`U/vibe/runtime.ts:1465`。验并发 1、连跨两次 Eval、同名换代、成功/失败/取消、每项恰好一次结算；另验无桌面宿主时原生可复用。跑 `W/subagent-dispatch.test.ts`、`W/subagent-runs.test.ts`、`bun run verify:s15:jobs` 和针对性真实 WorkPool 探针。|

**补丁专用验收**（D1、D2、C3.2 各自都做）：按 `scripts/upgrade-omp.ts:192–314` 用隔离副本执行 `bun run upgrade:omp 19.7.1 --skip-registry`。首轮预期在差异阶段报告未经核准的变化；安装、类型、运行时或其他阶段失败不能当作预期差异。审阅报告的路径、补丁增删、安装摘要、选择器、运行时与默认行为，确认只有批准项后才可在该副本 `bun run upgrade:omp 19.7.1 --skip-registry --skip-install --refresh-allowlist --verify`。此命令含 `verify:s15:upgrade`、`verify-s15-upgrade.test.mjs`、`build:worker` 与 `verify:m0`。再用 Bun 1.4.5 按 `W/verification/entries.mjs:1,15` 传入新 Worker 绝对路径和编译清单验真实首帧，`bun run build:desktop`、`bun run verify:desktop:entries` 验桌面组合。任何失败撤回该候选的补丁、锁和指纹改动，恢复成对产物，不放宽门槛。以实测净变化结算，不预报已回收行数。

## 6. 当前明确保留的模块与后续功能

|裁决|必须留下的原因|何时能再删|
|---|---|---|
|C4 交互 PTY|`W/interactive-pty.ts` 已共用原生解码、换行与 `OutputSink`；`U/tools/bash-interactive.ts:102` 绑定 `ui.custom`。`interactivePtyRunners` 是本项目补丁。桌面独有输入、尺寸、合批、单停、整树退出、子代理隔离和本机终端。|出现无终端依赖的公共管线后再替换输出组合；`W/interactive-pty.test.ts`、`W/local-pty-cli.test.ts`、`E/m3-s3.mjs` 验单停不中断整轮、退出零残留。|
|C5 内部 Worker 启动|`W/worker-host.ts`、`worker-ipc.ts` 保留编译态白名单、同步分派、首帧和看护。`U/cli.ts:97,238,392,723` 有入口副作用与私有函数。|只接受独立、无副作用的原生启动入口；所有启用和排除选择器、源码与编译首帧通过后删。|
|C6 显示与冷 Git|`W/context-snapshot.ts`、`provider-icons.ts` 的小算法和图标位于 TUI 私有模块；`M/git-review.ts` 还要合并抵消后的净差异。|有无 UI 纯导出、分层允许且不增加运行时成本再换；验 `T/context-preview.test.ts`、`W/provider-icons.test.ts`、`E/git-branch-review.mjs`、冷态 0 Worker。|

原审计第 7 节的七类能力全部在保护范围：独立下一轮草稿；活分支与改发提交保护；进程隔离、锁、休眠、搜索和隐私；审批、Ask、秘密与工具卡；作业/子代理/服务的所有者与代次；Git 清源、搬迁和单轮归因；登录、扩展信任、额度降级确认、Precise 和 Pause。已有 OMP 原语继续直接调用，不得以“保留”为理由再造执行逻辑。

**后续功能照做，开发到该片再验证。** 不把规划中的能力计为现存重复，也不提前搭抽象。BTW 首先验证 `U/modes/rpc/rpc-btw.ts:43` 的 `RpcBtwController`，其 `ask` 已处理单飞、主题和落盘，比直接用 `runEphemeralTurn` 再造流程更合适；验取消、切会话、历史、主会话不污染和在途写阻睡。Tan 核现成控制器能否注入受限分叉与审批，OMFG 先用原生规则解析/回放，Vibe 先验运行时与持久子任务，Cleanse 先验运行时的目录及权限注入，Loop 在原定时点先查限制/条件与续跑互斥。S6 输入、补全和通知只做已有能力的桌面呈现。不得为接入这些流程关闭 `restrictToolNames` 或提前复制终端状态机。

## 7. 如何判定一次交付值得信任

1. **开工条件。** 一张工作单一个行为边界。先记录当前提交与在途变更，核对当时的精确包版本、原版与补丁，列出真实入口、调用方、原生操作和不能直用的具体反例。先更新对应 spec 的规则、唯一写者、接口、失败行为和验收。新前端交互只在该片启动时确认，未放行不编写；不提前采访后续切片。
2. **独立证据。** 不把现有实现当成真值。相同输入分别走锁定 OMP 与桌面受限会话；用户约定的交互差异以 spec 为准。比对事件先后、实际到达的消息、工具权限、JSONL、冷重开、取消和失败。旧新仅在隔离环境对照，生产无双写双发。证据只保留去敏事件类型、计数、代次、摘要和必要截图，不存提示、令牌或身份凭据。替身只能证明本层，不能证明真实投递、权限、重开或进程退出。
3. **执行方法。** 从仓库根按路径简写展开，跑所改模块与调用方对应的文件。例：`bun --no-env-file test packages/worker/src/adapter/plan-mode-adapter.test.ts packages/worker/src/__tests__/plan-mode-orchestrator.test.ts`；离屏脚本例 `node apps/desktop/e2e/m3-s4.mjs`。构建所需产物与候选一致；桌面创建即隐藏、配置隔离，涉及界面须交双主题关键状态截图。涉及跨层或依赖时加 `bun run arch:guard`、`bun run typecheck`；授权变更加 `bun run verify:desktop:permissions`；补丁走 §5。基础环境已有的失败与新增回归分列，不把未跑或未走到的步骤标绿。
4. **逐单结算。** 给出生产代码新增/删除/净增（测试、文档、生成物和补丁分列，移动不算删除），受影响包与文件数、协议字段/调用方、状态写者迁移前后、增删上游子路径与覆写、补丁 `+/-` 及合计、实际删除的旧逻辑和剩余原因，附验证指令与结果。收口单列“遗留技术债”“剩余问题”，无则写无；有则说明影响、是否阻断与处理条件。原定后续功能不列债务。
5. **停止与回退。** 修错单允许有依据的净增；瘦身单至少实际去掉一个重复规则、独立写者、运行时覆写或补丁负担。仅移动代码、增加深层依赖却没有可删项、扩大权限或改变已承诺语义均拒绝。失败时只撤本片变更，不影响其他切片和用户改动；不迁移旧日志，不留下双实现或永久实验开关。通过的切片再单独合入本地 `dev`。

**建议第一次派发：** V0 恢复有效验收，同时独立修 F1 和 F3；随后完成 F2a、F2b。第一张纯瘦身单选 A4，以保全 Plan 五个动作证明“功能不删、实现可减”；第一张移除整套热调度逻辑的候选是 C3，只在 F2 已可靠且补丁实验通过后切换。
