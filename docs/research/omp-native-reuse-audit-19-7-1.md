# omp-bot 瘦身审计：哪些流程已经由 OMP 实现？

**结论：先收回业务决策权，再删代码。** 当前主会话、模型推理、原生工具、计费、目标记账和作业执行大多已经在用 OMP。重复最集中在两个位置：调用原生功能前后又做一遍决定；为了复现终端交互，把终端控制器的行为搬进了桌面 Worker。没有证据支持整体删除 Worker、队列、冷读或直接改成透传 CLI。

## 1. 范围和证据等级

- 基线：本地 `dev` 筛查时的生产源码，`packages/worker/package.json:7` 锁定的 7 个 `@oh-my-pi/*` 包为 `19.7.1`。9 个只读审查分组分别查会话、冷读、供应商、用量、子代理、后台作业、输入命令、Git/工作树、工具审批；主审另查 Plan、Goal、Schedule、补丁和跨域调用链。
- 静态筛查：本项目 471 个生产 TS/TSX 文件（含声明），与 6 个上游包的 3,406 个 TS/TSX 源文件做候选比对；`pi-natives` 按已发布声明和真实调用检查。词法相似只用于定位，以下按职责、调用路径、返回值与依赖边界裁决。不是 3,406 个文件逐行人工走查，也未审计原生二进制内部。
- 补丁：以本机安装版在内存中逆向还原 27 个补丁目标；25 个原有文件的还原内容匹配补丁前 Git blob，另 2 个为补丁新增文件。未改动依赖或工作区。上游行号按安装版列出；补丁新增的能力不算官方原生接口。
- 本次未执行项目、构建、测试、模型调用或真实用户操作。**确定**指源码能证明的路径或规则；**风险**指未动态复现的可能结果；**候选**指还需运行验收才能删除。未给出虚构的可删百分比。

### 规模与维护面

| 范围 | 生产物理行数 | 含义 |
| --- | ---: | --- |
| 桌面主进程、预加载、共享和渲染 | 45,598 | 其中渲染 39,338，含唯一全局样式。UI 体量不等于业务重复。 |
| Worker | 16,130 | 其中 adapter 14,007、orchestrator 1,147。不是整层都在重写 OMP。 |
| host-core | 4,196 | 跨进程生命周期、休眠、历史投影等。 |
| protocol | 3,290 | 帧、数据契约与少量算法；魔法词匹配器在此。 |
| 合计 | 69,214 | 472 个文件，含注释、空行、声明、样式，不含测试、脚本、原型、文档、生成物及上游依赖。 |

87 个生产文件直接引用 OMP，共 187 个不同包路径（含类型、动态加载和 `require`），182 个为子路径，其中 `pi-coding-agent` 子路径 156 个。子路径不等于私有 API；但每增加一个新的深层依赖，都要顾及源码、声明和单文件编译。补丁为 **+298 / −70，共 368 行变动**，不是净增 368 行。按路径，任务、Eval 及任务声明占 208 行，守护进程和服务启动占 61 行，两类合计占 73.1%。这比“有几百行小工具函数”更能说明上游升级成本。

### 路径缩写

- `W/` = `packages/worker/src/adapter/`；`O/` = `packages/worker/src/orchestrator/`；`H/` = `packages/host-core/src/`；`P/` = `packages/protocol/src/`。
- `R/` = `apps/desktop/src/renderer/`；`M/` = `apps/desktop/src/main/`。
- 以下上游路径均在 `packages/worker/node_modules/@oh-my-pi/`。`U/` = `pi-coding-agent/src/`；`A/` = `pi-ai/src/`；`S/` = `omp-stats/src/`；`N` = `pi-natives/native/index.d.ts`。
- `补丁` = `patches/@oh-my-pi%2Fpi-coding-agent@19.7.1.patch`。

## 2. 优先处理：重复已经造成行为差异

| 优先 | 触发条件与桌面结果 | 原生契约和源码证据 | 建议及验收 |
| --- | --- | --- | --- |
| P0 | 有定时任务时只输入 `/schedule cancel`，桌面把缺参当 `all` 传递；`#3` 写法又不接受。 | `R/runtime/submit.ts:29` → `R/composer/actions/routing.ts:204` → `R/runtime/workflow.ts:305` → `W/workflow-port.ts:274`；`U/slash-commands/builtin-session.ts:79` 缺目标提示用法，显式 `all` 才清空，接受 `#编号`。 | 缺参不执行取消。两项并存时试缺参、`3`、`#3`、`all`、非法目标；也验多行添加。`parseScheduleCommand` 只拆词，不自动保证取消安全。 |
| P0 | 到点或立即触发先从已存列表移除，再发事件并请求发送；适配器启动异步请求没有等待 SDK 接纳。**风险**：接纳前失败时任务已经移除，不能由列表自动重试。 | `W/workflow-port.ts:97,122,279`、`W/sdk-adapter.ts:117`。`U/session/scheduled-prompts.ts:197` 对 `busy` 保留重试；`U/session/agent-session.ts:5192` 区分忙、接纳和其他结束，`U/session/agent-session-types.ts:548` 公开 `onPromptAdmitted`。 | 先明确“接纳、暂忙、明确拒绝退回”三种结果；不得把函数已调用等同接纳。接纳不代表推理成功，已接纳后不重发。验暂停、忙、失败、手动与到期竞争、跨休眠、关闭和重开。 |
| P0 | 服务只读日志把每轮尾窗追加到已有内容；非 PTY 的 `terminalOutput` 是空串，`??` 不会取 `text`。可导致静默轮询重复累积或日志空白。 | `P/terminal.ts:76`、`W/project-services.ts:148,170`、`R/terminal/service-view.tsx:87`。`U/daemon/units.ts:768` 只在 `follow` 时用 cursor 等待；返回的是尾窗。`U/ui/apps/ps-top/model.ts:200` 用非空回退、整窗替换。 | 以快照为契约，同步更正协议、读取和显示，保留脱敏与代次核验。验静默轮询、非 PTY、清屏重绘、超过 400 行滑窗、服务重启。 |
| P1 | 多行大粘贴在菜单阈值为 0 时仍可弹菜单。 | `W/input-clipboard-cli.ts:26` → `M/input-clipboard-actions.ts:66` → `R/composer/attachments/layout.ts:23`、`index.tsx:138`。`U/ui/composer/attachments.ts:81` 定义折叠阈值；`U/modes/controllers/input-controller.ts:3857` 明确菜单要求阈值大于 0。 | 将“折叠”与“弹菜单”分开。经过现有剪贴板链路一次确定展示类型，不为此新增进程；验 10/11 行、1000/1001 字、CRLF、阈值 0。 |
| P1 | 同一条不完整的旧 Goal 记录，冷读可显示为有效，热态原生解析却可能不接受。 | `H/cold-transcript.ts:96,154`、`W/workflow-history.ts:8`、`U/goals/state.ts:23`；`packages/host-core/src/__tests__/pool-schedule-and-cold.test.ts:26` 已有缺 `createdAt` 的冷读样本。 | 区分“可历史展示”和“可恢复运行”。比较同一分支、恢复前的投影；`U/goals/runtime.ts:271` 重开默认暂停是设计，不能改成自动跑。 |

## 3. 12 项局部替换候选

这些都有原生函数、字段或已存在的原生路径，不需另建状态机。**只删除列出的职责**，不代表整个文件可删。可导入不等于值得增加一个依赖；优先已有调用结果、已有导入路径和能消除偏差的项。

| 编号 | 重复位置 | 可消费的上游实现 | 删除边界 / 关键验收 |
| --- | --- | --- | --- |
| A1 | `W/provider-priority.ts:14` 四字段匹配 | `A/auth/policy.ts:14` `matchesAuthAccountSelector` | 删除本地 `matchesSelector`；保留最小唯一选择器构造、全局策略、显式固定账号和并列展示。验同邮箱不同组织。 |
| A2 | `W/session-models.ts:157` 切模预检 | `U/session/model-controls.ts:284,328` 两种切模都先检查 `hasConfiguredAuth`；`W/sdk-messages.ts:10` 已翻译同错 | 删切换分支重复条件；不碰首次选模、撤权重绑、旧连接隔离。验普通及计划临时切换缺凭据，中文报错且模型不变。 |
| A3 | `W/provider-usage.ts:16` 手拼用量凭据 | `A/auth/usage-cache.ts:107` `buildUsageCredential` | 官方还传 `kiroProfileArn`、`region`、`inferenceRegion`、`activeOrganizationId`。只换结构转换，保留 `supports`、端点和单供应商失败判定。 |
| A4 | `O/plan-mode.ts:387` 手写进入计划前的模型、思考档位 | `U/plan-mode/journal.ts:15` `prePlanJournalData`；`W/plan-port.ts:10,280` 已用配对读取函数 | 在适配器完成写入转换，保留计划路径、有效档位归一和历史恢复；不让编排器直接依赖 SDK。 |
| A5 | `W/agent-settings.ts:237` 写后先刷新、后再次发现 | `U/modes/agents-hub-deps.ts:66` `loadAgents` 自行发现；`U/task/index.ts:675` 刷新主要额外发布进程内 TaskTool 快照 | 单次 CLI 可去写后刷新，新建可跳过未消费的第一次发现。保留定义冲突检查、写后回读及 `W/subagent-dispatch.ts:35` 常驻刷新。验同名回退、继承、下一轮热更新。 |
| A6 | `W/ui-bridge.ts:240` 将压缩参数手拆成两个位置参数 | `U/extensibility/extensions/compact-handler.ts:15` `runExtensionCompact` | 只换压缩适配。字符串、对象、空参数及主子会话重绑都验；不要调用全量 `initializeExtensions` 重发启动事件。 |
| A7 | `W/worktree-create-path.ts:40` 词法路径包含 | `pi-utils/src/dirs.ts:261` `pathIsWithinLexical` | 保留真实路径、失效链接和建分支前目标校验。验自身、跨盘、`..name`、已有工作树。 |
| A8 | `W/service-leases.ts:19`、`W/project-services.ts:81,144,170` 多处手写终态 | `U/cli/ps-model.ts:30` `TERMINAL_STATES` | 可共用终态表；保留 `restarting` 持租例外。命令格式化只有已取得 `ProcSpec` 时才使用 `formatCommand`，不要为省正则无条件新增远程查询。 |
| A9 | `W/usage-stats.ts:177,216,239` 三次相同四桶求和 | `S/client/data/view-models.ts:28` `sumConversationTokens` | 原生输入已具四字段。保留占比、排序、前 30 名和明细缺字段回退。验全缓存、全零、并列。子路径会带入显示工具，先衡量构建成本。 |
| A10 | `W/provider-usage-view.ts:143` 独立过期日期解析 | `A/usage/shared.ts:22` `parseIsoTimestamp` | 同为非空字符串经 `Date.parse` 后只接受有限值。只在相关模块本就变更时处理，不值得单独扩大依赖面。 |
| A11 | `W/session-edit.ts:22,94,154` 导航前自行过滤图片、读取富文本 | `U/session/agent-session.ts:18317,18448,18565` 已返回 `editorImages`、`editorRichText`；`U/session/user-turn-rewind.ts:34` 同时附回媒体来源 | 导航成功后复用返回值。保留音频、原分支回执、换模降级、正文替换、落盘确认与回滚。验首条和插话改发、混合媒体、旧来源与取消。 |
| A12 | `W/tool-approval.ts:90` 从参数或中文文案反取 Bash 命令；`W/nested-tools.ts:118` 兜底造编号 | `U/tools/approval.ts:950,976` 已提供 `shellCommand` 和调用 ID；`U/eval/js/tool-bridge.ts:284` 已生成 prelude ID | 优先使用结构化脱敏字段；只删已确认入口必传 ID 的分支。保留实际调用归属、二次脱敏、取消失效和逐次授权。验长命令及并发父子请求。 |

## 4. 12 项有复用空间、但不是直接删除

| 编号 | 项目 ↔ OMP | 可交还与应保留的职责 |
| --- | --- | --- |
| B1 本轮插话 | `R/runtime/session.ts:91`、`W/sdk-adapter.ts:164,232` ↔ `U/session/agent-session.ts:12746` `joinActiveTurn` | 普通插话的活跃轮判定交回 SDK。它会等待请求真正启动，结束或中止可拒收。先让 `M/ipc-handlers.ts:273` 传回拒收，拒收仍保稿。核对关键词、音频、富文本差异后再扩展。 |
| B2 插话计数 | `R/runtime/session.ts:103,207`、`W/session-events.ts:123,273` ↔ `U/session/agent-session.ts:13997` | 用 `queue_update` / `getQueuedMessages` 表达已接纳数量；保留 IPC 在途、回执和实际消息定位。不可按文本去重或把 `liveSteered` 再加到已含它的 `steering`。 |
| B3 模型发现和缓存 | `M/custom-providers.ts:85,337`、`M/custom-provider-discovery.ts:136,304` ↔ `U/config/model-discovery.ts:1154,1230`、`model-registry.ts:2891,5519,5578` | 优先把已保存配置的目录交回现有 Worker 的 `ModelRegistry` 离线快照，避免主进程按前缀取最新 SQL。标准 `/models` 才考虑 `discoverOpenAIModelsList`；草稿、非标准包裹、独特请求头、404 回退和明确值/推断值区分必须保留。`getProviderModels` 是完整目录，不等于纯缓存行。 |
| B4 魔法词 | `P/magic-ranges.ts:29,197,249` ↔ `U/session/magic-keywords.ts:56`、`U/modes/view-model/prompt/markdown-prose.ts:166` | 270 行文件重写词边界、围栏、标签和 UTF-16 区间；实际注入已经由 OMP 做。只有能同步复用轻量纯入口时才整删；上游模块拉入提示模板，协议和 Renderer 不能直接导入。不要逐键起 Worker。已有 `W/magic-ranges.test.ts:1` 对照测试。 |
| B5 斜杠目录 | `R/composer/actions/catalog.ts:2`、`routing.ts:14,193` ↔ `U/slash-commands/builtin-registry.ts:63`、`helpers/parse.ts:23`、`U/session/scheduled-prompts.ts:240` | 名称、别名、仅终端标志和定时参数以原生为准。保留中文搜索、启动前路由、桌面白名单。若仅为几行解析要建新生成体系，优先现有对照测试。 |
| B6 Read 路由 | `W/read-source.ts:48,58,114`、`read-routes.ts:23,213,236` ↔ `U/internal-urls/router.ts:217,274`、`U/tools/read-json.ts:102,114` | 注册协议复用 `InternalUrlRouter.normalize/split`；通用 JSON 查询复用 `splitJsonQueryTarget/parseJsonSelector`。保留 HTTP 修复、SSH 端口、Git 特有参数、MCP、字面文件证据、SQL/图片分类和脱敏。不要为展示实际执行一次 Read。 |
| B7 作业提升 | `W/job-history.ts:70` 覆写 `backgroundJob` ↔ `U/async/job-manager.ts:699,1070` | 原生提升后同步通知，优先复用 `W/session-runtime.ts:49` 的订阅。按真实对象确认首次可见，避免每次事件全量重扫；验前台快速退出、先结算后提升、同名复用及关闭解绑。 |
| B8 Shell 退出 | `W/native-jobs.ts:75` ↔ `U/exec/shell-job-controller.ts:462` | 可按当前树的 owner 使用 `terminate` 取消并等待；仍须等待已取消但未退出的作业。不能把 `externalHost` 的 `dispose` 当成终止进程。 |
| B9 工作树分支 | `W/worktree-create.ts:23,74` ↔ `N:1241,1247` `resolveRef/listBranches` | 可替代 `for-each-ref` 和部分 `show-ref` 查询。先验本地精确引用、同名标签、游离 HEAD、Windows 大小写与层级冲突。保留 `gitWorktree.create` 前后身份核验。 |
| B10 历史父链和快照 | `H/session-path.ts:37,68`、`H/cold-transcript.ts:96,115` ↔ `U/session/session-entries.ts:603`、`session-manager.ts:730,963,989`、`scheduled-prompts.ts:82` | 冷读确实再现活动叶、悬空回退与父链算法；热态已走原生。零 Worker 约束下先保留纯投影，用相同 JSONL 做差异验收。Goal 取活动分支，定时取全文件最新快照；不能混为同一遍历口径。 |
| B11 用量视图 | `W/provider-usage-view.ts:90`、`usage-stats.ts:94,183,278` ↔ `A/usage.ts:186`、`S/db.ts:1523`、`S/rollup.ts:821` | 常规已用比例、时间序列可更多复用；百分数非 100 上限、独立剩余值、未知态和每天四桶、失败数、主力模型不能被原生基础聚合抹掉。不能把已汇总的最紧额度换成窗口总和。 |
| B12 派发策略 | `W/subagent-role.ts:11`、`subagent-dispatch.ts:64` ↔ `U/task/structured-subagent.ts:509`、`executor.ts:5579,5622` | 原生已经负责选角色、模型和最终深度条件，减少重复补 `task`。保留父工具、桌面准入、后代白名单交集及 `exec` 展开后过滤。验禁用 Eval、空声明、深度上限。 |

## 5. 最容易长成第二套引擎的六处

**先看架构合同。** `docs/specs/m2-s1.5-sdk-capabilities.md:33` 原本要求宿主投影、内核决策。`docs/specs/m3-orchestration-and-pty.md:10` 又以补齐 TUI 为目标，明确让无 SDK 编排层承接多种状态机。`docs/specs/m3-s4-autonomous-modes.md:38` 把模式互斥同时交给编排层和前端。`scripts/arch-guard.ts:188,230` 的依赖限制能防上游对象泄漏，但不能阻止人用原创代码把上游流程再写一遍。

### C1. Plan：有原生零件，没有可直接替换的完整入口

- 项目：`O/plan-mode.ts:31,194,298`、`W/plan-port.ts:90,244`。上游：`U/modes/interactive-mode.ts:4855,5270,5533` 与 `U/modes/acp/acp-agent.ts:2776,2924`。两套宿主各写了进入、工具/模型切换、提审、批准后恢复与执行；桌面又写了一套。
- 已复用 `preparePlanForReview`、`setPlanProposalHandler`、模型转换、计划引用及自动保存。上游完整动作是私有方法，TUI 进入还检查受限工具。保留中文审阅、编辑批注、压缩/清会话确认和只读权限。先消除 A4，之后只在获得无界面、受限会话可用的控制器时撤掉对应流程。不能靠调用 `setPlanModeState` 一个方法替代全闭环。

### C2. Goal：原生记账，桌面又决定何时续跑

- 项目：`O/workflow-modes.ts:145,279,325,384`、`W/workflow-port.ts:169,310`。上游：`U/modes/rpc/rpc-goal.ts:55,210,295,318,375`。创建、暂停、继续、放弃、预算记账已交给 `goalRuntime`；重复的是工具启停、结束清理、停止标记、等待空闲、无进度抑制与重连决策。
- 明确差异：原生 RPC 针对续跑轮检查空活动或重复，并复核运行、已接纳输入和队列。桌面按活跃轮比较上次摘要，另有约 350ms 延迟。两套规则不完全等价。不能把等待时间当成没在处理请求的证明。
- `RpcGoalController` 有源码、声明和导出，但 `rpc-goal.ts:240,359` 拒绝 `restrictToolNames`；桌面 `W/session-bootstrap.ts:128` 明确开启。RPC 操作集也不含引导访谈和调整预算，续跑有开关且不是桌面受管发送。**不允许伪造未受限会话、关掉白名单或并挂两个控制器。** 先让桌面只保留特殊交互；若上游无法承接普通流程，冻结扩展，明确保留已有差异。
- `O/goal-history.ts:8` 维护全部目标及引导态，不等于当前 Goal 对象。保留历史展示，但不能让账本反向决定模型是否继续。`R/runtime/workflow.ts:161` 的起草即退出旧模式是现有产品约定；若要简化成原生“冲突则拒绝”，属于产品行为变更，需先批准。

### C3. 定时任务：最应优先收回的一套计时器

- `W/workflow-port.ts:85–157` 在 SDK 的存储之外再实现定时器、最大延迟、重试、串行触发。`U/session/scheduled-prompts.ts:54,100,187` 已有 `PromptScheduler` 和 `PromptSchedulerHost.deliver`。但 `U/session/agent-session.ts:2885,5184` 在会话内部固定了投递函数，仅提供已构造的实例。
- 不能直接开启 `.start()` 绕过桌面录制、审批与暂停，也不能在原实例旁再建第二条写入链。先让受管发送返回原生接纳事实；只有证明同一调度器能走受管投递时，才删除本地热计时器。`H/pool-schedule.ts:7` 负责 Worker 不在时唤醒，不是重复定时器。
- 规格冲突：`docs/specs/m3-orchestration-and-pty.md:105` 要求启动 SDK 调度器，`docs/specs/m3-s4-autonomous-modes.md:44` 明确不启动。后者与当前实现一致。改造前先统一投递合同，避免按旧规格引入双发。

### C4. 交互 PTY：重复输出组合，不能替换终端宿主

`W/interactive-pty.ts:158,220,294` 与 `U/tools/bash-interactive.ts:102,120,210` 都串联图像解码、换行归一、`OutputSink`、启动和收尾。底层已共用，上游 runner 强依赖 `ui.custom`、终端尺寸和浮层。等待无界面管线才考虑删除组合逻辑；保留 xterm 输入、调整尺寸、IPC 合批、单停与进程树回收。`interactivePtyRunners` 是项目补丁，不是上游原生扩展点。

### C5. 内部 Worker 启动：复写了 CLI 分派与 IPC

`W/worker-host.ts:29,85`、`W/worker-ipc.ts:6` 对应 `U/cli.ts:238,300,392`。官方分派和子进程传输函数是模块私有；`cli.ts:97,723` 在线程或编译态有入口副作用。已复用选择器、收件箱、父进程看护和 JS 求值器。保留最小白名单与同步首帧，不导入整个 CLI；若上游提供独立 bootstrap，再删除本地重复段。

### C6. UI 工具中的纯算法与目录

`W/context-snapshot.ts:9` 的最大余数分配对应 `U/ui/overlays/panels/context-viewer.tsx:231`；`W/provider-icons.ts:9` 的通用图标集合对应 `U/ui/overlays/pickers/provider-icon-selector.tsx:35` 私有 `ICONS`。原生 `buildSessionContextView`、品牌目录和图片转换已经在用。为了小算法或常量引入 `.tsx` UI 运行时不划算。`M/git-review.ts:13` 与 `U/cli/git-tui/state.ts:246` 也有共同 Git 原语，但必须保留桌面“相互抵消后的净差异”和零会话 Worker 读取。

## 6. 两组应优先验证的补丁回收

1. **8 条显式包导出。** 补丁:58–65 添加 `daemon`、`launch`、`judgment`、`subprocess`、`thread`、`tools/computer`、`tools/browser`、`goals`。还原后的 `pi-coding-agent/package.json:60,532` 已有 `./*` 与 `./tools/*`。按通配映射展开本项目实际使用的 14 条子路径，10 条命中前者、4 条命中后者，源码和类型目标逐一相同且文件均存在。这不是 Bun 编译成功的证据。仅在隔离副本撤这 8 行，验类型、源码 Worker、单文件 Worker、对应选择器首帧和升级校验；全部通过才删除。不要连带撤工具准入补丁。
2. **桌面 WorkPool 续轮分支。** `W/subagent-dispatch.ts:30` 注册宿主；补丁:978 强制已注册宿主 `freshAgents`。上游 `U/task/workpool.ts:272,303,512` 在此模式每项新建、结束移除，未进入复用续轮。优先验证补丁:1004–1053 的跨调用拆队、续轮 observation/outcome 及仅供续轮的透传是否可撤。保留首轮 `parentToolCallId`、批次、失败取消及非桌面原生复用。验并发上限 1、跨 Eval 连推、取消、同名代次、每项只结算一次。不要按整段行数估算可删量。

## 7. 不要误删的能力

| 容易被当成重复的部分 | 保留依据 |
| --- | --- |
| 下一轮待发草稿、待发撤回和切模 | `R/runtime/session.ts:72` 按独立轮次重新选模、权限和结算。`pi-agent-core/src/agent-loop.ts:2133` 的 `followUp` 可在同一次运行结束前消费，不同语义。原生 abort 和重试已经在用。 |
| 活会话分支、改发提交保护 | `W/desktop-history.ts:252` 已用原生克隆及分支写入。`U/session/agent-session.ts:15367` 的指定节点 fork 要求空闲并切换实例。`W/session-edit.ts:229` 暂时包裹 8 个追加方法是升级高风险点，但 `U/session/session-manager.ts:3797` 的原子批只接受同步回调，不能直接覆盖异步导航与首次写入。 |
| 进程隔离、休眠唤醒、历史搜索与隐私 | `H/cold-read.ts:165,200` 要零 Worker、活动分支、中文子串、标题与物理锚点。`U/session/transcript-index.ts:354` 的搜索口径不同。`W/context-preview.ts:64` 要求先脱敏再分页，不把原始思考传给前端。 |
| 审批、Ask 与工具卡 | `W/ask-form.ts:19,57` 已用原生 HTML 表单解析、取值、校验。中文交互、密码拦截、隐藏值不出 Worker、授权对象和取消时效必须保留。`W/native-job-widget.ts:8` 投影的是已算好的视图，不是重写图表引擎。 |
| 作业、代理和服务的归属 | `W/subagent-stop.ts:34` 处理所有者、代次、池作业。`U/async/job-control.ts:714` 的停止范围与顺序不同。保留 `W/service-leases.ts:67` 租约及原子停止，不能按服务名或 PID 粗暴替换。 |
| Git 清源、搬迁与单轮归因 | `W/worktree-create-clean.ts:87`、`worktree-move.ts:133`、`turn-journal-diff.ts:56` 已用原生操作；确认期间变更、工作树占用、跨卷回滚、子代理迟到写入和净差异是额外合同。 |
| 模型登录、扩展信任、额度降级、精准模式和暂停 | 已用原生登录、用量探测、定价、`UsageFallbackConfirmer`、`setPreciseModeState` 与 `agentPauseGate`。逐文件扩展授权、降级确认、中文展示和休眠阻断不是重写原生引擎。 |

## 8. 推荐实施顺序与结束条件

1. **先处理会让用户丢任务或看错结果的差异。** 取消命令、定时接纳、日志快照分别交付；不借机改整个调度层。现有入口：`R/runtime/workflow-and-plan.test.ts`、`W/project-services.test.ts`、`packages/host-core/src/__tests__/pool-schedule-and-cold.test.ts`。现有测试不能替代缺参、真实接纳前失败、静默轮询的针对性验收。
2. **收回已在手里的原生结果。** A2、A4、A5、A11、A12 优先；A1、A3 解决易漂移字段。A6–A10 衡量新子路径的成本，别做删除两行增加一层的改造。现有入口：`W/model-switch.test.ts`、`plan-mode-adapter.test.ts`、`session-edit.test.ts`、`provider-priority.test.ts`、`provider-usage.test.ts`、`usage-stats.test.ts`。
3. **选一个真正拿掉状态所有者的切片。** 先 B2，再 B1；或先让 B3 的已保存目录只由 `ModelRegistry` 决定。不是同一批同时改队列、模型与历史。B7 验证后去掉运行时覆写。仓内还可合并 `R/runtime/session.ts:284`、`plan.ts:101`、`workflow.ts:101` 的会话就绪准备；这是项目内部重复，不算 OMP 重写。
4. **单独收补丁。** 每次只撤一类，测 `scripts/verify-s15-upgrade.test.mjs`、单文件 Worker 和对应真实入口。对主任务、Eval 和服务的补丁分别核对，不能以撤声明代替减少运行时分歧。
5. **冻结新增自研工作流。** `docs/plans/m3-delivery.md:29` 后续内容是计划，不计入已实现重复。若继续侧问，先用 `U/session/agent-session.ts:17062` 的 `runEphemeralTurn`，不另造会话、历史快照或流式请求。Plan / Goal / Schedule 若无可消费的完整入口，在“保持现有功能但不再扩张、推动上游导出无界面控制器、经用户确认削减定制能力”中明确选择。不能把第二个控制器改名为 adapter 就算复用。

每次交付只问六件事：原生真实入口是什么；哪段旧逻辑和对应维护代码删掉了；生产代码净增减；跨几个模块；某项状态改由谁唯一决定；新增或撤销了哪些子路径、补丁和运行时覆写。**本次生产代码净变化 0，仓库文件变更 0，新增状态所有者 0，新增兼容负担 0。** 本报告仅作为会话附件交付。