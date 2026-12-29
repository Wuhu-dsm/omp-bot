# M3.0 SDK 职责核查

[阶段范围](README.md) · [验收标准](cases.md) · [清单](catalog.md) · [存储与恢复约定](../../proposals/5.0/ownership.md)

## 先分清四种责任

1. **SDK** 决定有效设置、模型与推理档位、指令组装、输入展开、工具声明与执行循环、采纳、分支与压缩。SDK 文件是可续聊内容的唯一依据。优先使用锁定版本的会话级 API。
2. **OMP 交互层** 还做启动编排、内置命令、输入解释、侧问和 UI 回调。检查入口为 `main.ts`、`modes/controllers/input-controller.ts`、`slash-commands/builtin-registry.ts`、`modes/controllers/btw-controller.ts`。TUI 有这个动作不保证顶层 SDK 导出了同名函数。先查 `src/index.ts` 与实际包，再查可独立复用的上游模块。适配包只针对锁定版接入，源码和分发包都要验证。无可用接口时登记能力缺失，给出可见降级，不能在客户端另写一套模型语义。
3. **Server 与 Runner** 保留受理事务、会话串行、持久队列、编辑权、审批时限、隔离、执行租约、回执和不确定结果。Runner 独占执行，通过适配包接 SDK。Server 可从指定只读入口取得投影，禁止导入运行时或借冷读启动会话。预检、回调和终态都需关联原尝试。
4. **Swift** 负责原生控件、快捷键、草稿、焦点、可见 500 ms、预览与用户确认。通过公开双工 IPC 取得当前会话的能力、状态和实际结果。区分「选择」「受理」「交给会话」「模型或工具实际执行」「最终落盘」。

以 `dev5.0` 的 `e020c23` 和本轮 M2 图文改动为准。25 项为静态职责复查，已跑通的范围只看[本轮验收](../../acceptance/m2.md)。上游相对路径默认从锁定版 `packages/coding-agent/src` 起算。**偏离**为产品层或适配器已替代上游语义。**受限**为当前模式明确缩减，进入项目模式需解除或解释。**待证**为切换到完整路径时需要防止的新风险。**保留**标记正确的职责。先处理 B02–B12，再开放工具与侧问，B01 贯穿全部步骤。

## 边界情况的处理

1. **先复现。** 用相同输入、设置和权限对照锁定 SDK 与 TUI。未复现的猜测不进入生产代码。上游已有明确行为且符合产品要求时，沿用该结果，必要时只加回归用例。
2. **先删再补。** 若只有桌面结果不同，追到第一次偏离。优先删掉重复解析、硬编码、额外转换或绕行，修正调用参数和时机。上游能直接返回的结果不再推断。例如用会话事件和实际条目标识核对插话归属，删除按时间戳和条数猜测的分支。
3. **保留必要边界。** IPC、权限、隐私、持久受理、审批与故障恢复有独立产品责任。只在责任层处理一次。冷读不得为复用写接口唤醒 Runner。受限纯对话继续禁止意外展开本地文件与密钥。
4. **上游确实缺失。** 先核实公开入口、上游可独立复用模块及正式包。仍缺能力时明确不可用并登记原号，必交项保持待验。禁止按模型名、版本、错误文案或样例输入拼装替代实现。已确认的产品差异只实现最小边界，写明反例和何时可以删除。

评审时逐个检查新增分支。若删除后公开行为、权限与恢复仍满足原要求，就删除该分支。升级时按新锁定版替换调用并移除过期路径，不长期并存多版本实现。

## 分阶段复核

[M5（T24、T25）](../../proposals/5.0/model-runtime.md) 先核 B01–B06、B08、B12、B19 与 B23 涉及的模型、授权和用量。M3.0.3–M3.0.5 用同一会话验证系统提示、输入、采纳与多轮执行，重点回查 B06、B09–B12。M3.0.6–M3.0.8 再验冷读与热会话、发现与重载、正式包和组合任务。最终按[收尾复核](README.md#收尾复核)回查全部 25 项与新增路径。

## 交付风险顺序

以下优先级针对打开项目执行能力时的风险，当前纯对话的安全限制继续保留。

| 优先级 | 先验条件 | 最短复验 |
| --- | --- | --- |
| P0 | B01、B02、B09、B11、B12、B14、B19、B24 涉及根、凭据、采纳、授权与不确定结果 | 两个工作区放同名文件，纯对话发字面引用，项目内同路径两次调用只允许一次。工具生效后断开，重连不重做，旧许可失效 |
| P1 | B03–B08、B10、B13、B15–B18、B20–B23、B25 影响完整任务、能力声明或恢复 | 同模型发一轮带技能的图文任务，工具结果回传后追问，核对请求、公开事件、真实文件与重开历史。复测侧问转交和打包 |
| 后续 | 仅完整高级界面、跨平台及产品已定延期项 | 对应阶段验功能，本期先验禁用时无误导和无副作用。不得用延期隐藏前两类缺口 |

## 逐项去向

| 编号 | M3.0 主项 | 判断 | 本仓落点及观察 | 上游依据或归属 | 修正方向与失败信号 |
| --- | --- | --- | --- | --- | --- |
| B01 | M3.0.2-01 | 受限 | [启动](../../../clients/swift/UI/shell/ServiceLaunch.swift#L37)默认 Kimi 独立工作区，外部项目进入浏览。[执行进程](../../../runtime/v5/server/coordinator.ts#L148)的进程目录还可能不同于 SDK 根 | `main.ts` 和 `sdk.ts` 中的 cwd、agentDir、additionalDirectories | 新项目域显式绑定授权根。核对项目文件、子进程实际目录、SDK 根和回环输入，不能靠窗口标题推断。禁止把真实个人配置引入外部项目 |
| B02 | M3.0.2-02 | 偏离 | [适配器](../../../runtime/omp-adapter/src/index.ts#L309)使用内存 Settings.isolated。[Server](../../../runtime/v5/server/asides.ts#L7)另读首份 YAML 推导侧问分流 | `config/settings.ts` 的 Settings.loadReadOnly、isolated 和 `modes/settings.ts` 的 cfgSteeringTarget | 在授权配置域交由 SDK 合并，统一投影有效值和来源。冷读只用经验证无写入的入口或标明未知。覆盖项撤销后界面与执行一致 |
| B03 | M3.0.2-03 | 受限 | [模型](../../../runtime/omp-adapter/src/model.ts#L27)确实使用 ModelRegistry，但固定两条路径，Kimi 忽略本地模型文件。[服务](../../../runtime/v5/profile.ts#L92)给出单个名称 | `config/model-registry.ts`、`sdk.ts` 的模型解析与启动后发现 | 授权过滤由宿主保留。可用列表、模型角色、预设、实际选择和失败原因从同一 SDK 会话取得。禁用模型不可被兜底选中 |
| B04 | M3.0.2-04 | 偏离 | [模型](../../../runtime/omp-adapter/src/model.ts)固定 low。[菜单](../../../clients/swift/UI/completion/Completions.swift)只展示启动模型与当前档位，桌面命令不提供 /thinking | `packages/catalog/src/compat/rules/classes/kimi.kdl` 的 K3.2 默认 high 与 low/high/max，`thinking/levels.ts`、`AgentSession.setThinkingLevel` | 无覆盖先跑 TUI 默认，再测角色、自动档、会话恢复和本轮覆盖。以最终请求为准。low 仍是一个推理档位，公开摘要缺失不能证明推理关闭 |
| B05 | M3.0.2-08 | 偏离 | [服务状态](../../../runtime/v5/server/main.ts#L132)有模型即报视觉可用。[模型检查](../../../runtime/omp-adapter/src/model.ts#L74)在 Kimi 发送时才看 input | SDK 模型输入类型、上下文窗口与工具支持 | 投影区分支持、未知和不支持，受理前及派发前重验。仅文本模型不得先收图再静默丢弃 |
| B06 | M3.0.2-06 | 待证 | [提交](../../../runtime/v5/server/main.ts#L275)和[队列](../../../runtime/v5/server/delivery.ts#L159)校验固定模型，[受理摘要与负载](../../../runtime/v5/server/delivery.ts#L17)未携带本轮模型或档位 | `AgentSession.setModel`、`ModelRegistry` 和 `session/model-mentions.ts`，产品持久化已受理意图 | 当前单模型不能证明切换。让有效选择随同一请求持久化并纳入冲突检查，排队时改默认值不能改变已受理消息，执行后恢复下一轮默认 |
| B07 | M3.0.3-01 | 受限 | [Kimi 覆盖](../../../runtime/omp-adapter/src/model.ts#L104)显式传空 systemPrompt。[初始化](../../../runtime/omp-adapter/src/index.ts#L315)清空上下文文件、技能、模板、命令并关扩展发现等 | `sdk.ts` 系统构造、`system-prompt.ts`、各 capability 提供者 | 纯对话保留字面输入。项目模式区分省略、空集合和指定覆盖，核对最终分段、顺序、AGENTS、规则及工作树。不能据空数组断言所有提供方最终报文必为空 |
| B08 | M3.0.2-10 | 受限 | [启动](../../../runtime/omp-adapter/src/index.ts#L299)创建会话并初始化扩展，未见接回延迟交互工作、模型缓存补全与后台发现的调用 | `sdk.ts` 的 CreateAgentSessionResult 和 `main.ts` 的实际启动顺序 | 逐项明确启动、延后或禁用。不能盲调全部回调。对照启动前后注册表、首次提交竞态、卸载和取消，零未授权流量 |
| B09 | M3.0.4-02 | 偏离 | [适配投递](../../../runtime/omp-adapter/src/delivery.ts)在 Kimi、带标签或图片、指定队列模式和侧问走底层 Agent，普通无图回环走受限的 session.prompt。图文转换已复用 SDK，见 B18 | `AgentSession.prompt`、PromptOptions、`session/agent-session.ts` 的输入原子、预检和钩子，以及 `session/magic-keywords.ts`、`modes/turn-budget.ts` | 项目入口统一走会话语义。纯对话仍须防止 @ 文件、密钥和命令意外展开。用有图、无图同文测试指令、模板、权限和历史，并补测 M3.0.2-12、M3.0.2-13 的关键词和当轮预算。禁止只修一条支路 |
| B10 | M3.0.4-15 | 待证 | [适配投递](../../../runtime/omp-adapter/src/delivery.ts)将 session.prompt 声明为 Promise&lt;void&gt;。[收尾](../../../runtime/omp-adapter/src/index.ts)统一等运行结束和终止回答 | `AgentSession.prompt` 返回布尔值，本地消费返回 false，丢弃需 throwOnDrop，显式继续另有 resume | 按真实结果区分本地消费、已排队、已开始、丢弃和失败。开启命令后不能等待永远不会出现的回答，也不能把上次回答当本次成功 |
| B11 | M3.0.4-09 | 偏离 | [Steering](../../../runtime/omp-adapter/src/delivery.ts#L51)自造 User 消息、递增时间戳，用末条时间和用户条数推断采纳 | `AgentSession.steer/followUp`、`getQueuedMessages`、queue_update 与 onPromptQueued、onPromptReachedAgent 等 | Server 持有未交付队列，SDK 持有运行中采纳事实。按实际可得回调与条目标识关联，缺证冻结。测试同文、同毫秒、丢弃、撤回、插话被接管和重连 |
| B12 | M3.0.5-03 | 受限 | [传输包装](../../../runtime/omp-adapter/src/model.ts)统一接入 SDK 消息转换后的路径过滤。Kimi 消耗一次授权，只有显式插话可续，提供方重试触发中止 | `AgentSession.prompt` 用 registry.getApiKey 预检，`packages/agent/src/agent-loop.ts` 负责工具轮与续跑 | 保留域、凭据、重定向、预算、重试和中止边界。用无外发的 Kimi 协议截获首轮、工具结果轮及失败分支。验证内存凭据在预检也可用。仅打开工具可能卡在后续请求，尚未实跑 |
| B13 | M3.0.5-01 | 受限 | [工具选择](../../../runtime/omp-adapter/src/index.ts#L321)对话无工具，回环仅开放 read 与[验证用 bash](../../../runtime/omp-adapter/src/index.ts#L58)，后者是指定哨兵 | `tools/builtin-names.ts`、`tools/special-tools.ts`、`sdk.ts`。restrictToolNames 还影响 MCP、记忆等 | 保留窄验证场景。完整项目使用真实 SDK 工具注册与策略，核对延迟发现、模型声明、命令挂载、执行结果及拒绝零副作用。不可简单放开全部 |
| B14 | M3.0.5-04 | 受限 | [工具 UI](../../../runtime/omp-adapter/src/index.ts#L347)只有简化 approve 和空 notify。[Runner](../../../runtime/v5/runner/main.ts#L172)生成随机应答号，同一任务已有等待时直接拒绝第二个 | `ExtensionUIContext`、SDK 工具事件中的 toolCallId、宿主审批租约 | 应答号保留，同时与任务、尝试、工具调用及真实活回调关联。不能用描述或路径猜对应关系。若公开回调缺 ID，先证明可无歧义关联，否则受限并明确拒绝。重连和 500 ms 由宿主保证 |
| B15 | M3.0.5-06 | 受限 | [订阅](../../../runtime/omp-adapter/src/index.ts#L413)检测 agent_end，仅向上转 text_delta。[公开摘要](../../../runtime/omp-adapter/src/entry.ts#L79)在历史投影中处理 | AgentSessionEvent、AgentEvent、AssistantMessageEvent。agent_pause 尚可能续跑 | 分开参数流、工具开始、进度、结果、重试、压缩、暂歇和结束。按调用与消息 ID 去重、重连校正，思考仅允许提供方明确可公开的摘要。无摘要时只报状态 |
| B16 | M3.0.4-03 | 受限 | [桌面菜单](../../../clients/swift/UI/completion/CommandMenu.swift)按用户决策保留三个一级项，不加载终端指令。不可由此推断上游命令能力 | `slash-commands/builtin-registry.ts` 属交互层，文件命令、扩展、技能和模板另有发现入口 | 保留原生选择、取消与忙态。项目模式按会话实际注册的能力取白名单交集，复用参数解释，禁止自动开放未授权指令 |
| B17 | M3.0.4-04 | 偏离 | [文件候选](../../../runtime/v5/server/completion.ts#L7)手扫有限目录和 .git/refs。[七类页签](../../../clients/swift/UI/completion/Completions.swift)依赖当前模型、会话和别名，集成及 SSH 空态。会话使用经服务校验的 SDK 标识与 mentionAtomRanges，标题只在本地投影 | `autocomplete/mentions`、`modes/controllers/input-controller.ts` 与 SDK 会话引用解析。复用前限制网络来源与目录边界 | 候选检索可用只读索引。有效引用、权限、解析及最终模型内容回到上游能力，不能把文件名扫描当作解析。显式测试 worktree、打包引用、中文空格路径与未配置来源 |
| B18 | M3.0.4-06 | 保留 | [Swift](../../../clients/swift/UI/composer/AttachmentShelf.swift)传正文、UTF-16 范围和图序。[适配层](../../../runtime/omp-adapter/src/rich-input.ts)把对应区间交给 SDK，中文编号仅本地展示 | `SessionAtomRefs`、`readImageHeaderDimensions`、`richTextToPlainCopy` 和 `session/messages.ts` 的 `richTextToLlmText` | M64.1-08、10，M67.1-06，M68.1-05 分别核对 SDK 用户消息与请求体。保留文档直接展开和来源路径隔离。M3.0 另验嵌套命令、相同字面量与项目引用 |
| B19 | M3.0.4-05 | 受限 | [敏感粘贴](../../../clients/swift/UI/composer/Paste.swift)在[构建时](../../../scripts/gate_lib/paste_rules.ts)读取锁定 SDK 的凭据和连接密码规则。未引入分词器的熵检测。保护只生成 @s: 别名，不保留原值。[模型路径](../../../runtime/omp-adapter/src/model.ts#L76)注册的是供应商凭据 | `AgentSession.registerNamedSecret` 等上游秘密管理能力，需独立授权 | 纯对话保留当前保护语义，不宣称别名已可用。授权合成夹具验证失效、隔离、掩码与撤销。禁止误解析到别的同名引用，禁止把供应商密钥当作用户可选秘密 |
| B20 | M3.0.4-12 | 偏离 | [侧问](../../../clients/swift/UI/aside/SideQuestions.swift)保留单独会话、便笺和重试图文，已用 `btwPromptMessage` 投影问题。按服务绑定以 buildSessionContext 只读主线当前分支可见文本。双问号也会分流，仍未接入上游主题历史 | `session/btw-turn.ts` 的 runBtwTurn、BtwHistoryStore 和 `modes/controllers/input-controller.ts` 的单问号识别 | 复验双问号、同主题多轮、停止与重试。接入临时轮前先限定父上下文、只读工具与恢复责任，禁止把未授权主线或便笺带入侧问 |
| B21 | M3.0.4-13 | 偏离 | [转交](../../../clients/swift/UI/aside/AsideDetail.swift#L93)默认拼接整段回答。[提升](../../../runtime/v5/server/asides.ts#L21)更新话题标记 | `session/btw-inject.ts` 的 splitBtwInject、`modes/controllers/btw-controller.ts` 和会话 fork、navigateTree | 对照最后有效闭合块、空块、原文与未闭合块。始终预览并确认，转交按同一意图仅一次。独立话题提升与真实父链分叉分别命名、取证 |
| B22 | M3.0.6-06 | 保留 | [历史](../../../runtime/omp-adapter/src/history.ts)、[全文](../../../runtime/omp-adapter/src/transcript.ts)和[内容分类](../../../runtime/omp-adapter/src/entry.ts#L86)为受限冷读。[切换](../../../runtime/omp-adapter/src/index.ts#L421)使用 navigateTree | SessionManager、session-entries 与会话级压缩、分支、续聊 | 允许只读投影、位置索引和渲染分类。核对新增日志类型、当前父链、外置结果与热冷差异，不能用渲染文本或索引重组模型历史 |
| B23 | M3.0.3-07 | 受限 | [用量](../../../runtime/omp-adapter/src/usage.ts)复用 SDK 细分与 Token 分配，[看板](../../../runtime/omp-adapter/src/dashboard.ts)复用年度活动和额度窗口，仅统计产品绑定历史和当前获授权的 Kimi。[词预测](../../../runtime/v5/runner/prediction.ts)已用 SDK。上游 wordCompletionQuery 选词和上下文，[整句预测](../../../runtime/omp-adapter/src/suggestion.ts)复用临时轮、模型上限判断、渲染与解析 | computeSessionContextBreakdown、TextPredictor、`wordCompletionQuery` 和 `session/composer-prediction.ts` 的按模型上限 | 验证代码、路径、命令及散文触发，保留 IPC 字数上限、敏感串过滤和 IME 保护。整句继承上游模型预算，独立计量，Kimi 仅在用户主动打开时使用且不入主历史 |
| B24 | M3.0.5-11 | 保留 | [调度](../../../runtime/v5/server/coordinator.ts)、[投递](../../../runtime/v5/server/delivery.ts)、[任务库](../../../runtime/v5/server/ledger.ts)与[收尾](../../../runtime/omp-adapter/src/index.ts#L428)处理受理、租约、落盘和回执 | 产品持久状态与 SDK 会话事实分别负责 | 保留先提交后派发、按尝试核对、等待运行结束和 flush。已产生副作用但失联时不得自动再做。SDK 内部可控恢复与产品层整次重发分开 |
| B25 | M3.0.8-05 | 待证 | [打包](../../../scripts/gate_lib/macos.py)共享单一 SDK 模块，显式导出图文、侧问、工作区提醒、预测、扩展初始化和用量入口 | 上游版本、包内模块单例、模板、原生库、工作目录和资源路径 | 接入新模块要同时核对源码与包内行为、资产和清理。源码目录可用不代表正式包可用。禁止修改上游或依赖开发机路径 |

## 复核约束

[门禁](../../../scripts/gate_lib/parity.py)限制已登记的高风险写法继续扩散，按文件、具体写法与出现次数检查，报告位置。自动扫描涵盖 B02、B04、B05、B07、B09、B11、B12、B13 的特定写法，B09 同时拒绝生产代码手写 IMG、ATT 和侧问包装。其他项仍须按表复核。移除旧路径允许通过，扩大范围或移入新位置须复核。它只能识别指定的源代码形式。改名、动态派发、默认值漂移和行为等价性仍需对照与人工复核。新增绕行先给出不可复用的上游依据、适用模式、禁用边界、替代计划及正反例，不得靠扩大允许次数消除失败。

每个 B 号对应独立的 M3.0 主项。该项 L2.5 规格的行为列同时写明本项 B 号、三段编号、正例和反例。在同一候选上核对调用层与最终效果。B02 的 Server 另读配置、B04 的固定思考档位、B05 的无条件视觉能力和 B11 的时间戳及计数推断仍命中时，M3.0 收尾阻断。受限路径必须说明模式，并实测其无法进入项目执行路径。必要的权限约束继续保留。禁止单纯改名绕过检查。

复核时沿每条路径检查「用户动作 → Swift → IPC → Server → Runner → 适配 → SDK → 模型或工具 → 事件 → 落盘 → 再次使用」。只跨过其中一段的证据不能关闭其余段。先比较同权限的行为。产品额外的确认、只读、权限或恢复约束按单独旅程验收，禁止为了匹配 TUI 降低保护。
