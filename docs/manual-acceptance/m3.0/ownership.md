# M3.0 SDK 职责核查

[阶段范围](README.md) · [验收标准](cases.md) · [清单](catalog.md) · [存储与恢复约定](../../proposals/5.0/ownership.md)

## 先分清四种责任

1. **SDK** 决定有效设置、模型与推理档位、指令组装、输入展开、工具声明与执行循环、采纳、分支与压缩。SDK 文件是可续聊内容的唯一依据。优先使用锁定版本的会话级 API。
2. **OMP 交互层** 还做启动编排、内置命令、输入解释、侧问和 UI 回调。检查入口为 `main.ts`、`modes/controllers/input-controller.ts`、`slash-commands/builtin-registry.ts`、`modes/controllers/btw-controller.ts`。TUI 有这个动作不保证顶层 SDK 导出了同名函数。先查 `src/index.ts` 与实际包，再查可独立复用的上游模块。适配包只针对锁定版接入，源码和分发包都要验证。无可用接口时登记能力缺失，给出可见降级，不能在客户端另写一套模型语义。
3. **Server 与 Runner** 保留受理事务、会话串行、持久队列、编辑权、审批时限、隔离、执行租约、回执和不确定结果。Runner 独占执行，通过适配包接 SDK。Server 可从指定只读入口取得投影，禁止导入运行时或借冷读启动会话。预检、回调和终态都需关联原尝试。
4. **Swift** 负责原生控件、快捷键、草稿、焦点、可见 500 ms、预览与用户确认。通过公开双工 IPC 取得当前会话的能力、状态和实际结果。区分「选择」「受理」「交给会话」「模型或工具实际执行」「最终落盘」。

25 项职责按当前代码核对。调用点与执行证据分开记录，实际结果分见 [M2](../../acceptance/m2.md)、[M5](../../acceptance/m5.md) 和 [M3.0](../../acceptance/m3.0.md#实现与验证进度)。上游相对路径默认从锁定版 `packages/coding-agent/src` 起算。**偏离**为产品层或适配器已替代上游语义。**受限**为当前模式明确缩减，进入项目模式需解除或解释。**待证**为切换到完整路径时需要防止的新风险。**保留**标记正确的职责。先处理 B02–B12，再开放工具与侧问，B01 贯穿全部步骤。

## 边界情况的处理

1. **先复现。** 用相同输入、设置和权限对照锁定 SDK 与 TUI。未复现的猜测不进入生产代码。上游已有明确行为且符合产品要求时，沿用该结果，必要时只加回归用例。
2. **先删再补。** 若只有桌面结果不同，追到第一次偏离。优先删掉重复解析、硬编码、额外转换或绕行，修正调用参数和时机。上游能直接返回的结果不再推断。例如用会话事件和实际条目标识核对插话归属，删除按时间戳和条数猜测的分支。
3. **保留必要边界。** IPC、权限、隐私、持久受理、审批与故障恢复有独立产品责任。只在责任层处理一次。冷读不得为复用写接口唤醒 Runner。密钥原值不得进入会话、日志或产品数据库。
4. **上游确实缺失。** 先核实公开入口、上游可独立复用模块及正式包。仍缺能力时明确不可用并登记原号，必交项保持待验。禁止按模型名、版本、错误文案或样例输入拼装替代实现。已确认的产品差异只实现最小边界，写明反例和何时可以删除。

评审时逐个检查新增分支。若删除后公开行为、权限与恢复仍满足原要求，就删除该分支。升级时按新锁定版替换调用并移除过期路径，不长期并存多版本实现。

## 分阶段复核

[M5（T24、T25）](../../proposals/5.0/model-runtime.md) 先核 B01–B06、B08、B12、B19 与 B23 涉及的模型、授权和用量。M3.0.3–M3.0.5 用同一会话验证系统提示、输入、采纳与多轮执行，重点回查 B06、B09–B12。M3.0.6–M3.0.8 再验冷读与热会话、发现与重载、正式包和组合任务。最终按[收尾复核](README.md#收尾复核)回查全部 25 项与新增路径。

## 交付风险顺序

以下优先级针对打开用户会话执行能力时的风险。预演、登录和浏览继续保持隔离。

| 优先级 | 先验条件 | 最短复验 |
| --- | --- | --- |
| P0 | B01、B02、B09、B11、B12、B14、B19、B24 涉及根、凭据、采纳、授权与不确定结果 | 两个工作区放同名文件，用户会话按 SDK 处理引用，项目内同路径两次调用只允许一次。工具生效后断开，重连不重做，旧许可失效 |
| P1 | B03–B08、B10、B13、B15–B18、B20–B23、B25 影响完整任务、能力声明或恢复 | 同模型发一轮带技能的图文任务，工具结果回传后追问，核对请求、公开事件、真实文件与重开历史。复测侧问转交和打包 |
| 后续 | 仅完整高级界面、跨平台及产品已定延期项 | 对应阶段验功能，本期先验禁用时无误导和无副作用。不得用延期隐藏前两类缺口 |

## 逐项去向

| 编号 | M3.0 主项 | 判断 | 本仓落点及观察 | 上游依据或归属 | 修正方向与失败信号 |
| --- | --- | --- | --- | --- | --- |
| B01 | M3.0.2-01 | 受限 | [启动 `local`](../../../clients/swift/UI/shell/ServiceLaunch.swift)和[目录选择 `selectingWorkspace`](../../../clients/swift/UI/shell/ServiceLaunch.swift)用同一个服务入口登记规范工作目录及相应私有数据位置。HOME 决定默认数据位置，合成回环只提供本机测试端点。 | `main.ts` 的工作目录及 `sdk.ts` 的创建会话入口读取 cwd、agentDir、additionalDirectories | 分别验证默认启动、显式目录和原生文件夹选择。旧参数、工作目录不符、别名目录与配置串入均失败。 |
| B02 | M3.0.2-02 | 保留 | [配置投影 `settingsView`](../../../runtime/omp-adapter/src/configuration.ts)通过 SDK 的只读合并和授权视图取得有效值与来源。仅允许设定受信键，独立会话接受策略限制。侧问使用相同快照中的 steeringTarget。 | `config/settings.ts` 的 Settings.loadReadOnly、isolated 和 `modes/settings.ts` 的 cfgSteeringTarget | 在授权配置域交由 SDK 合并，统一投影有效值和来源。冷读只用经验证无写入的入口或标明未知。覆盖项撤销后界面与执行一致 |
| B03 | M3.0.2-03 | 受限 | [模型目录 `resolveModels`](../../../runtime/omp-adapter/src/configuration.ts)使用 ModelRegistry 和 SDK 角色、预设、能力声明，按项目授权过滤。[目标核对 `Models`](../../../runtime/v5/server/models.ts)在受理与执行前检查所选模型与附件。个人域直接展示已存凭据对应的 SDK 模型，使用 `formatModelString` 输出。会话角色、桌面默认与预设均交给 SDK 解析和保存。显式单模型诊断入口仍按原配置运行。 | `config/model-registry.ts`、`sdk.ts` 的模型解析与启动后发现 | 授权过滤由宿主保留。可用列表、模型角色、预设、实际选择和失败原因从同一 SDK 会话取得。禁用模型不可被兜底选中 |
| B04 | M3.0.2-04 | 保留 | [隔离授权 `modelAccess`](../../../runtime/omp-adapter/src/accounts.ts)以同一个 AuthStorage 构造模型注册表。[档位 `resolveModels`](../../../runtime/omp-adapter/src/configuration.ts)撤销固定 low，默认交给锁定 SDK。[菜单 `ModelMenu`](../../../clients/swift/UI/completion/ModelSelection.swift)从公开目录读取每个模型的档位和会话默认。[快选 `QuickPicker`](../../../clients/swift/UI/settings/picker/QuickPicker.swift)由点击或键盘确认模型与强度，经过别行不改选。会话与本轮覆盖分别生效 | `packages/catalog/src/compat/rules/classes/kimi.kdl` 的 K3.2 默认 high 与 low/high/max，`thinking/levels.ts`、`AgentSession.setThinkingLevel` | 无覆盖先跑 TUI 默认，再测角色、自动档、会话恢复和本轮覆盖。以最终请求为准。low 仍是一个推理档位，公开摘要缺失不能证明推理关闭 |
| B05 | M3.0.2-08 | 保留 | [服务状态 `serviceInfo`](../../../runtime/v5/server/main.ts)与[目录 `Models`](../../../runtime/v5/server/models.ts)按目标返回视觉能力。[图片 `visionUnknown`](../../../clients/swift/UI/composer/AttachmentShelf.swift)对未知和纯文本保稿。[模型选择 `resolveModels`](../../../runtime/omp-adapter/src/configuration.ts)使用 SDK 的图片输入能力 | SDK 模型输入类型、上下文窗口与工具支持 | 投影区分支持、未知和不支持，受理前及派发前重验。仅文本模型不得先收图再静默丢弃 |
| B06 | M3.0.2-06 | 保留 | [提交 `runs.submit`](../../../runtime/v5/server/main.ts)和[队列 `queueCommand`](../../../runtime/v5/server/delivery.ts)通过[实际选择 `resolve`](../../../runtime/v5/server/models.ts)核对受理目标，[受理摘要与负载 `admission`](../../../runtime/v5/server/delivery.ts)携带模型和档位。窗口[发送 `send`](../../../clients/swift/UI/multi_window/ChatWindow.swift)捕获提交时的选择，[插话 `permitsSteer`](../../../clients/swift/UI/completion/ModelSelection.swift)不覆盖主任务 | `AgentSession.setModel`、`ModelRegistry` 和 `session/model-mentions.ts`，产品持久化已受理意图 | 让有效选择随同一请求持久化并纳入冲突检查，排队时改默认值不能改变已受理消息，执行后恢复下一轮默认 |
| B07 | M3.0.3-01 | 保留 | [会话配置 `planSession`](../../../runtime/omp-adapter/src/session-setup.ts)通过 SDK 加载工作目录、系统指令和提示文件。 | `sdk.ts`、`system-prompt.ts` 和 capability 提供者 | 用同一工作目录、配置和输入对照 TUI 与桌面实收系统分段及顺序。 |
| B08 | M3.0.2-10 | 保留 | 会话沿用 SDK 的默认发现与组装。[关闭 `close`](../../../runtime/omp-adapter/src/index.ts)直接调用 SDK 的 `dispose`。预演与登录仍用隔离会话。 | `sdk.ts` 的 CreateAgentSessionResult 和 `main.ts` 的实际启动顺序 | 用户会话的启动顺序与交互 TUI 一致。预演和登录不得借隔离会话发现扩展或外发。 |
| B09 | M3.0.4-02 | 保留 | [投递 `submitInput`](../../../runtime/omp-adapter/src/submission.ts)把文字、图片、模板、技能与插话交给 SDK 会话入口。所有用户会话共用该入口。见 B18、M74.3-02 | `AgentSession.prompt`、PromptOptions、`session/agent-session.ts` 的输入原子、预检和钩子，以及 `session/magic-keywords.ts`、`modes/turn-budget.ts` | 用户会话统一走会话语义。用有图、无图同文测试指令、模板、权限和历史，并补测 M3.0.2-12、M3.0.2-13 的关键词和当轮预算。禁止只修一条支路 |
| B10 | M3.0.4-15 | 保留 | [投递 `submitInput`](../../../runtime/omp-adapter/src/submission.ts)区分受理、已入队、进入 Agent 和本地消费，显式继续使用会话 resume。[收尾 `execute`](../../../runtime/omp-adapter/src/index.ts)只认新回答与对应回执。见 M74.3-15 | `AgentSession.prompt` 返回布尔值，本地消费返回 false，丢弃需 throwOnDrop，显式继续另有 resume | 按真实结果区分本地消费、已排队、已开始、丢弃和失败。开启命令后不能等待永远不会出现的回答，也不能把上次回答当本次成功 |
| B11 | M3.0.4-09 | 保留 | [`Steering`](../../../runtime/omp-adapter/src/delivery.ts)关联本次 SDK 消息、请求与终态，Server 保留未交付队列。经 [`submitInput`](../../../runtime/omp-adapter/src/submission.ts) 用会话级入口受理会话输入与插话 | `AgentSession.prompt`、`onPromptQueued`、`agent.addBeforeModelCallHook`、`message_end` 及 `SessionManager.getBranch`，见 M74 | 同文、同毫秒、丢弃、取消、接管和重连以实际对象及条目标识为准，缺证冻结。禁用时间及条数推断 |
| B12 | M3.0.5-03 | 保留 | [主轮 `runTurn`](../../../runtime/omp-adapter/src/turn.ts)调用 SDK，会话、模型和请求传输由 SDK 决定。隔离回环重定向从测试夹具注入。 | `AgentSession.prompt` 和 `packages/agent/src/agent-loop.ts` | 在回环比较首轮、工具结果轮、失败和中止，核对原模型请求与凭据边界。 |
| B13 | M3.0.5-01 | 保留 | [会话配置 `planSession`](../../../runtime/omp-adapter/src/session-setup.ts)通过 `createAgentSession` 注册 SDK 工具。 | `tools/builtin-names.ts`、`tools/special-tools.ts` 和 `sdk.ts` | 对照首轮工具名单、挂载说明、工具结果与最终文件。SDK 默认和显式审批分别运行。 |
| B14 | M3.0.5-04 | 受限 | [工具 UI `setToolUIContext`](../../../runtime/omp-adapter/src/session-setup.ts)接收 SDK 依据有效配置判定的审批、调用号与可用应答。[Runner 队列 `ApprovalQueue`](../../../runtime/v5/runner/approvals.ts)保留各自回调，[Server `route`](../../../runtime/v5/server/authority.ts)按焦点和尝试分配令牌，[原生卡片 `DecisionCard`](../../../clients/swift/UI/approval/DecisionCard.swift)独立计时。未接入的表单与提案明确阻止 | `tools/settings.ts`、`tools/approval.ts`、TUI `extension-ui-controller.ts`、`ExtensionUIContext` 及宿主审批租约 | 应答号保留，同时与任务、尝试、工具调用及真实活回调关联。不能用描述或路径猜对应关系。若公开回调缺 ID，先证明可无歧义关联，否则受限并明确拒绝。重连和 500 ms 由宿主保证 |
| B15 | M3.0.5-06 | 受限 | [订阅 `session.subscribe`](../../../runtime/omp-adapter/src/turn.ts)取 SDK 工具流及暂歇、恢复事件。[公开工具状态 `toolEvents`](../../../runtime/omp-adapter/src/tool-events.ts)直接使用 SDK 当前活动工具、调用号和结束事件投影状态，由[客户端 `LiveTools`](../../../clients/swift/Sources/OmpClient/Tools.swift)按调用合并。[冷读 `summarize`](../../../runtime/omp-adapter/src/transcript.ts)保留调用号、附件序号和可读正文 | AgentSessionEvent、AgentEvent、AssistantMessageEvent。agent_pause 尚可能续跑 | 分开参数流、工具开始、进度、结果、重试、压缩、暂歇和结束。按调用与消息 ID 去重、重连校正，思考仅允许提供方明确可公开的摘要。无摘要时只报状态 |
| B16 | M3.0.4-03 | 受限 | [桌面菜单 `DesktopCommand`](../../../clients/swift/UI/completion/CommandMenu.swift)保留 `/usage`、`/btw`、`/prediction` 等原生动作。会话用量由本地面板显示，账号额度走设置入口。[命令目录 `commandList`](../../../runtime/omp-adapter/src/command-list.ts)按 SDK 注册表、实际加载项和授权投影可选项与禁用原因。见 M74.1-03、M74.2-03、M74.3-03。[提交边界 `submitInput`](../../../runtime/omp-adapter/src/submission.ts)按锁定的保留名和别名拒绝同名文件覆盖。 | `slash-commands/builtin-registry.ts` 属交互层，文件命令、扩展、技能和模板另有发现入口 | 保留原生选择、取消与忙态。按会话实际注册的能力取目录，复用参数解释，禁止自动开放未授权指令 |
| B17 | M3.0.4-04 | 受限 | [六类候选 `mentionProvider`](../../../runtime/omp-adapter/src/mentions.ts)使用锁定 SDK 的统一引擎、插入值与补全结果。只提供可访问的目标，授权会话 ID 通过 SDK 内部 URL 补全。Swift 展示原生标签。发送前[复核权限 `verifySelections`](../../../runtime/omp-adapter/src/references.ts)，集成引用绑定当前授权代次 | `autocomplete/mentions`、`InternalUrlRouter`、`typedRichTextRanges`、`SessionAtomRefs`。详见 [M63](../m63.md) | M63.1-01、M63.2-01、05–09 和 M64.1-04、09 与 M74.2-04、M74.3-04 覆盖六类、打包与松散 Git 引用、绑定失效、用户会话模型正文、重开和删除。项目工具另验 |
| B18 | M3.0.4-06 | 保留 | [Swift `composition`](../../../clients/swift/UI/composer/AttachmentShelf.swift)传正文、UTF-16 范围和图序。[适配层 `composeTurn`](../../../runtime/omp-adapter/src/rich-input.ts)保留粘贴来源与编辑历史形状，SDK 绑定原子，编号与图片关联键只作本地展示。见 M74.3-06、M74.3-07、M74.3-19 | `SessionAtomRefs`、`readImageHeaderDimensions`、`richTextToPlainCopy` 和 `session/messages.ts` 的 `richTextToLlmText` | M64.1-08、10，M67.1-06，M68.1-05 分别核对 SDK 用户消息与请求体。保留文档直接展开和来源路径隔离。M3.0 另验嵌套命令、相同字面量与项目引用 |
| B19 | M3.0.4-05 | 保留 | [敏感粘贴 `pasteText`](../../../clients/swift/UI/composer/Paste.swift)使用[构建时 `writePasteRules`](../../../scripts/gate_lib/paste_rules.ts)的 SDK 凭据检测规则，在原生窗口用 SDK 匹配范围遮蔽预览并保护选区 | `input-controller.ts`、`AgentSession.registerNamedSecret` 和 `SessionSecrets` 管理 TUI 密钥。SDK 会话按 `cfgSecretsEnabled` 处理出站遮蔽 | M74.2-05 核对取消、过时选区和明确原文粘贴，M74.3-05 核对两端模型实际收到的 SDK 遮蔽结果 |
| B20 | M3.0.4-12 | 受限 | [侧问 `SideQuestions`](../../../clients/swift/UI/aside/SideQuestions.swift)保留单独会话和便笺。用户会话[临时轮 `ask`](../../../runtime/omp-adapter/src/aside.ts)复用 SDK 话题、流式主线前缀、独立取消和受限只读工具。见 M74.3-12、M74.3-18 | `session/btw-turn.ts` 的 runBtwTurn、BtwHistoryStore 和 `modes/controllers/input-controller.ts` 的单问号识别 | 复验双问号、同主题多轮、停止与重试。接入临时轮前先限定父上下文、只读工具与恢复责任，禁止把未授权主线或便笺带入侧问 |
| B21 | M3.0.4-13 | 保留 | [转交 `transfer.perform`](../../../clients/swift/UI/aside/AsideTransfer.swift)先预览再确认。[候选 `transfer`](../../../runtime/omp-adapter/src/aside.ts)沿用 SDK 解析并核对完成条目。项目[创建 `forkFrom`](../../../runtime/omp-adapter/src/index.ts)在稳定父链上保留 SDK 分叉，未继承时明确为独立会话。见 M74.3-13、M74.3-14 | `session/btw-inject.ts` 的 splitBtwInject、`modes/controllers/btw-controller.ts` 和会话 fork、navigateTree | 对照最后有效闭合块、空块、原文与未闭合块。始终预览并确认，转交按同一意图仅一次。独立话题提升与真实父链分叉分别命名、取证 |
| B22 | M3.0.6-06 | 保留 | [历史 `Pages`](../../../runtime/omp-adapter/src/history.ts)、[全文 `Transcripts`](../../../runtime/omp-adapter/src/transcript.ts)和[内容分类 `category`](../../../runtime/omp-adapter/src/entry.ts)为受限冷读。[切换 `navigateTree`](../../../runtime/omp-adapter/src/turn.ts)沿 SDK 父链导航，由同次执行核实持久回执。[会话操作 `maintain`](../../../runtime/omp-adapter/src/maintenance.ts)调用 SDK 重置、压缩与裁剪，[窗口 `workflow`](../../../clients/swift/UI/multi_window/SessionWorkflows.swift)只提交公开操作 | SessionManager、session-entries 与会话级压缩、分支、续聊 | 允许只读投影、位置索引和渲染分类。核对新增日志类型、当前父链、外置结果与热冷差异，不能用渲染文本或索引重组模型历史 |
| B23 | M3.0.3-07 | 受限 | [用量 `measure`](../../../runtime/omp-adapter/src/usage.ts)复用 SDK 细分与 Token 分配，[分类 `ContextMap`](../../../clients/swift/UI/status_bar/UsagePanel.swift)展示十项、预留和剩余，缺报不填金额。[看板 `dashboard`](../../../runtime/omp-adapter/src/dashboard.ts)复用年度活动和额度窗口，仅统计产品绑定历史。[额度 `oauthQuotas`](../../../runtime/omp-adapter/src/usage-provider.ts)按 SDK 凭据与供应商调用 SDK 使用量报告，缺报不补零。[词预测 `predict`](../../../runtime/v5/runner/prediction.ts)已用 SDK。上游 wordCompletionQuery 选词和上下文，[整句预测 `suggestion`](../../../runtime/omp-adapter/src/suggestion.ts)复用临时轮、模型上限判断、渲染与解析 | computeSessionContextBreakdown、TextPredictor、`wordCompletionQuery` 和 `session/composer-prediction.ts` 的按模型上限 | 验证代码、路径、命令及散文触发，保留 IPC 字数上限、敏感串过滤和 IME 保护。整句继承上游模型预算，独立计量，Kimi 仅在用户主动打开时使用且不入主历史 |
| B24 | M3.0.5-11 | 保留 | [调度 `Coordinator`](../../../runtime/v5/server/coordinator.ts)、[投递 `Delivery`](../../../runtime/v5/server/delivery.ts)、[任务库 `Ledger`](../../../runtime/v5/server/ledger.ts)与[收尾 `store.flush`](../../../runtime/omp-adapter/src/index.ts)处理受理、租约、落盘和回执。按 M75.3-11 分别核对审批前、生效后和已提交未回执 | 产品持久状态与 SDK 会话事实分别负责 | 保留先提交后派发、按尝试核对、等待运行结束和 flush。已产生副作用但失联时不得自动再做。SDK 内部可控恢复与产品层整次重发分开 |
| B25 | M3.0.8-05 | 保留 | [打包 `bundle_service`](../../../scripts/gate_lib/macos.py)将锁定 SDK 入口导出到同一个模块，内置 Bun、原生库、模板及服务。[执行入口 `sdkModules`](../../../runtime/omp-adapter/src/index.ts) 按部署形式加载同一版本的具名导出。源码直读所需模块，正式包直读 `sdk.js`。上游 `autocomplete/mentions/index.ts` 也提供 TUI 的样式、列和历史检索，桌面只导出实际使用的入口。打包测试用本机 Bun 读取最终具名导出，排除在包内服务完全没有引用的名称。运行时不探测单个导出、不重命名 `refreshConfig`，也不生成代转源码。[正式包核对 `application`](../../../scripts/gate_lib/milestone.py)对首次构建和复验使用同一签名包与指纹，包内旅程、外部自检、独立真窗分别执行。 | 上游版本、包内模块单例、模板、原生库、工作目录和资源路径 | 接入新模块要同时核对源码与包内行为、资产和清理。源码目录可用不代表正式包可用。禁止修改上游或依赖开发机路径 |

B17 的混合候选沿用 `autocomplete/mentions/arbiter.ts` 的实际分类。文件靠前时同页仍可列出强匹配的集成。SDK 生成替换原文，桌面复核所选资源和目录代次。M74.3-04 核对相邻正文及原子边界。

## 个人入口复核

逐项对照锁定版 SDK 与 TUI 的已实现职责。源代码所见的限制和本轮实测分别记录，结果以对应执行规格为准。

| 职责 | SDK 和桌面调用 | 对应验证 |
| --- | --- | --- |
| 模型与偏好（B02–B06） | 目录交给 `ModelRegistry.getAvailableForProviders`。选择、档位、角色和预设用 SDK 的模型选择器、`Settings.setModelRole`、`applyModelPreset`。模型中心的报价沿用 TUI 的 `pickerPrice` 和 `previewPrice`。 | 个人默认值、重启、超 64 项目录及实际发送见 M79.3-20、M79.3-22。受理目标、图像能力和恢复见原 B 号。 |
| 供应商（B03、B04、B12、B23） | TUI `selector-controller.ts` 向 `AuthStorage.oauth.login` 交付授权页面、输入、取消和回调。桌面复用 SDK 凭据写入、`credentials.list`、`getApiKeyWithCredentialForProvider` 和 `usage.reports`，按报告的凭据行标识关联用量。普通个人域使用 SDK 的模型配置、Copilot 登录钩子和 Devin 多步传输。 | M79.3-16、M79.3-18 至 M79.3-22、M79.3-24 至 M79.3-27。其他专用导入钩子、系统 URL Scheme 回调及仅配置自动发现的目录仍待各自取证。 |
| 输入和项目能力（B07–B11、B13–B19） | 角色、模型、预设、设置和登录命令使用 SDK `BUILTIN_SLASH_COMMAND_DEFS`。文件命令、技能、系统提示和工具审批交给同一 SDK 会话。 | M79.3-20 验实际命令目录。项目、附件、审批与私密输入继续使用 B 号已有规格。 |
| 会话与运行责任（B20–B25） | 侧问、转交、分叉、历史及用量继续使用 SDK 会话、解析和统计入口。先受理后派发、未知结果不自动重发属于桌面调度和持久化职责。签名包复用源码所用的 SDK 具名导出。 | 本轮针对账号供给、模型选择和会话重开验证。未发生变化的侧问、审批、恢复与签名包保留各自验收记录。 |

## 复核约束

### 统一会话入口复核

| 对应原号 | 锁定 SDK 与 TUI 调用 | 产品边界及删减 | 独立断言 |
| --- | --- | --- | --- |
| M3.0.1-05、M3.0.2-01、M3.0.5-01、M3.0.5-02 | `main.ts` 和 `sdk.ts` 通过 `createAgentSession` 消费 `Settings` 和 SDK 工具注册。交互模式安装 `setToolUIContext`，SDK 根据有效设置判定审批。 | 工作区选择绑定路径和数据，Server 保留受理与结果，Runner 提交原请求并转交原审批。删除旧回环自定义 Bash 和默认审批覆盖。 | 同工作区、输入、SDK 配置和合成供应商下核对 TUI 与离屏桌面首次声明、显式审批、SDK 实收及最终文件。曾经改变会话类别的启动参数直接失败，普通入口无配置仍可读取会话列表。 |
| M3.0.4-02、M3.0.4-09、M3.0.6-01 | 交互输入由 `modes/controllers/input-controller.ts` 调用 `AgentSession.prompt`。图文原子交给 `SessionAtomRefs`，会话条目由 SDK 持久化。 | 桌面维持当前输入范围、受理代次和可见投影。提交沿用会话入口，删除旧格式特例和绕过会话的旧回环提交。 | 逐项核对图文原子、相邻空白、队列去重、冷重开及版本。保留用户的原始 SDK 日志。 |
| M3.0.2-02、M3.0.2-03、M3.0.7-01 | `sdk.ts` 绑定实际工作区和 `agentDir`，通过 `Settings`、`ModelRegistry` 及会话发现 API 组装配置、模型和能力。 | 一个会话路径适用于所有工作区，使用同一 SDK 配置源。回环夹具只提供模型响应和合成数据。 | 不同工作区使用相同 SDK 设置时取得相同审批默认、可用工具与输入结果。SDK 设置改变时两端同步改变。 |

本仓落点的链接标出要核对的源码符号。门禁逐项解析链接，按本轮源码生成位置与文件摘要，避免行号随修改偏移。它只提供静态定位，实际调用和效果另验。

[门禁](../../../scripts/gate_lib/parity.py)限制已登记的高风险写法继续扩散，按文件、具体写法与出现次数检查，报告位置。自动扫描涵盖 B02、B03、B04、B05、B07、B09、B11、B12、B13 的特定写法，B03 拒绝使用模型或供应商字面量分支、按显示名选模和专属型号启动。B09 同时拒绝生产代码手写 IMG、ATT 和侧问包装。其他项仍须按表复核。移除旧路径允许通过，扩大范围或移入新位置须复核。它只能识别指定的源代码形式。改名、动态派发、默认值漂移和行为等价性仍需对照与人工复核。新增绕行先给出不可复用的上游依据、适用模式、禁用边界、替代计划及正反例，不得靠扩大允许次数消除失败。

每个 B 号对应独立的 M3.0 主项。该项 L2.5 规格的行为列同时写明本项 B 号、三段编号、正例和反例。在同一候选上核对调用层与最终效果。B02 的 Server 另读配置、B04 的固定思考档位、B05 的无条件视觉能力和 B11 的时间戳及计数推断仍命中时，M3.0 收尾阻断。受限路径必须说明模式，并实测其无法进入项目执行路径。必要的权限约束继续保留。禁止单纯改名绕过检查。

复核时沿每条路径检查「用户动作 → Swift → IPC → Server → Runner → 适配 → SDK → 模型或工具 → 事件 → 落盘 → 再次使用」。只跨过其中一段的证据不能关闭其余段。先比较同权限的行为。产品额外的确认、只读、权限或恢复约束按单独旅程验收，禁止为了匹配 TUI 降低保护。
