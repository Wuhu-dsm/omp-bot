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
| B01 | M3.0.2-01 | 受限 | [启动 `local`](../../../clients/swift/UI/shell/ServiceLaunch.swift)无参数启动进入个人 OAuth 数据域。HOME 决定私有目录。显式打开外部工作区仍进入该工作区的数据域。显式合成回环允许[选择项目 `selectingProject`](../../../clients/swift/UI/shell/ServiceLaunch.swift)，绑定真实子目录与独立服务域。[执行进程 `offline`](../../../runtime/v5/server/coordinator.ts)在个人域使用隔离 HOME 作进程目录，SDK 工作目录为独立 workspace。回环直接在 workspace 启动 | `main.ts` 和 `sdk.ts` 中的 cwd、agentDir、additionalDirectories | 新项目域显式绑定授权根。核对项目文件、子进程实际目录、SDK 根和回环输入，不能靠窗口标题推断。禁止把真实个人配置引入外部项目 |
| B02 | M3.0.2-02 | 保留 | [配置投影 `settingsView`](../../../runtime/omp-adapter/src/configuration.ts)通过 SDK 的只读合并和授权视图取得有效值与来源。仅允许设定受信键，独立会话接受策略限制。侧问使用相同快照中的 steeringTarget。 | `config/settings.ts` 的 Settings.loadReadOnly、isolated 和 `modes/settings.ts` 的 cfgSteeringTarget | 在授权配置域交由 SDK 合并，统一投影有效值和来源。冷读只用经验证无写入的入口或标明未知。覆盖项撤销后界面与执行一致 |
| B03 | M3.0.2-03 | 受限 | [模型目录 `resolveModels`](../../../runtime/omp-adapter/src/configuration.ts)使用 ModelRegistry 和 SDK 角色、预设、能力声明，按项目授权过滤。[目标核对 `Models`](../../../runtime/v5/server/models.ts)在受理与执行前检查所选模型与附件。个人域直接展示已存凭据对应的 SDK 模型，使用 `formatModelString` 输出。会话角色、桌面默认与预设均交给 SDK 解析和保存。显式单模型诊断入口仍按原配置运行。 | `config/model-registry.ts`、`sdk.ts` 的模型解析与启动后发现 | 授权过滤由宿主保留。可用列表、模型角色、预设、实际选择和失败原因从同一 SDK 会话取得。禁用模型不可被兜底选中 |
| B04 | M3.0.2-04 | 保留 | [隔离授权 `modelAccess`](../../../runtime/omp-adapter/src/accounts.ts)以同一个 AuthStorage 构造模型注册表。[档位 `resolveModels`](../../../runtime/omp-adapter/src/configuration.ts)撤销固定 low，默认交给锁定 SDK。[菜单 `ModelMenu`](../../../clients/swift/UI/completion/ModelSelection.swift)从公开目录读取每个模型的档位和会话默认。[快选 `QuickPicker`](../../../clients/swift/UI/settings/picker/QuickPicker.swift)由点击或键盘确认模型与强度，经过别行不改选。会话与本轮覆盖分别生效 | `packages/catalog/src/compat/rules/classes/kimi.kdl` 的 K3.2 默认 high 与 low/high/max，`thinking/levels.ts`、`AgentSession.setThinkingLevel` | 无覆盖先跑 TUI 默认，再测角色、自动档、会话恢复和本轮覆盖。以最终请求为准。low 仍是一个推理档位，公开摘要缺失不能证明推理关闭 |
| B05 | M3.0.2-08 | 保留 | [服务状态 `serviceInfo`](../../../runtime/v5/server/main.ts)与[目录 `Models`](../../../runtime/v5/server/models.ts)按目标返回视觉能力。[图片 `visionUnknown`](../../../clients/swift/UI/composer/AttachmentShelf.swift)对未知和纯文本保稿。[派发 `expected_vision_model`](../../../runtime/omp-adapter/src/model.ts)再查 input | SDK 模型输入类型、上下文窗口与工具支持 | 投影区分支持、未知和不支持，受理前及派发前重验。仅文本模型不得先收图再静默丢弃 |
| B06 | M3.0.2-06 | 保留 | [提交 `runs.submit`](../../../runtime/v5/server/main.ts)和[队列 `queueCommand`](../../../runtime/v5/server/delivery.ts)通过[实际选择 `resolve`](../../../runtime/v5/server/models.ts)核对受理目标，[受理摘要与负载 `admission`](../../../runtime/v5/server/delivery.ts)携带模型和档位。窗口[发送 `send`](../../../clients/swift/UI/multi_window/ChatWindow.swift)捕获提交时的选择，[插话 `permitsSteer`](../../../clients/swift/UI/completion/ModelSelection.swift)不覆盖主任务 | `AgentSession.setModel`、`ModelRegistry` 和 `session/model-mentions.ts`，产品持久化已受理意图 | 让有效选择随同一请求持久化并纳入冲突检查，排队时改默认值不能改变已受理消息，执行后恢复下一轮默认 |
| B07 | M3.0.3-01 | 保留 | [会话配置 `planSession`](../../../runtime/omp-adapter/src/session-setup.ts)在日常个人启动和项目授权后接入 SDK 的工作目录、发现、系统指令及自定义提示文件。模型预演与登录继续用 `isolatedSessionOptions` 限制扩展与自动发现。 | `sdk.ts` 系统构造、`system-prompt.ts`、各 capability 提供者 | 用户会话沿用 SDK 默认系统提示。区分省略、空集合和指定覆盖，核对最终分段、顺序、AGENTS、规则及工作树。不能据空数组断言所有提供方最终报文必为空 |
| B08 | M3.0.2-10 | 保留 | 日常个人启动和项目启动按锁定 SDK 默认发现扩展并组装会话。[启动 `projectStartup`](../../../runtime/omp-adapter/src/project-startup.ts)不再给用户会话预置空扩展列表。[就绪 `finishProjectStartup`](../../../runtime/omp-adapter/src/project-startup.ts)不再拦截 SDK 的默认启动。预演与登录仍用隔离会话。 | `sdk.ts` 的 CreateAgentSessionResult 和 `main.ts` 的实际启动顺序 | 用户会话的启动顺序与交互 TUI 一致。预演和登录不得借隔离会话发现扩展或外发。 |
| B09 | M3.0.4-02 | 保留 | [项目投递 `submitProject`](../../../runtime/omp-adapter/src/submission.ts)把文字、图片、模板、技能与插话交给 SDK 会话入口。日常个人启动与项目启动共用该入口。见 B18、M74.3-02 | `AgentSession.prompt`、PromptOptions、`session/agent-session.ts` 的输入原子、预检和钩子，以及 `session/magic-keywords.ts`、`modes/turn-budget.ts` | 用户会话统一走会话语义。用有图、无图同文测试指令、模板、权限和历史，并补测 M3.0.2-12、M3.0.2-13 的关键词和当轮预算。禁止只修一条支路 |
| B10 | M3.0.4-15 | 保留 | [投递 `submitProject`](../../../runtime/omp-adapter/src/submission.ts)区分受理、已入队、进入 Agent 和本地消费，显式继续使用会话 resume。[收尾 `execute`](../../../runtime/omp-adapter/src/index.ts)只认新回答与对应回执。见 M74.3-15 | `AgentSession.prompt` 返回布尔值，本地消费返回 false，丢弃需 throwOnDrop，显式继续另有 resume | 按真实结果区分本地消费、已排队、已开始、丢弃和失败。开启命令后不能等待永远不会出现的回答，也不能把上次回答当本次成功 |
| B11 | M3.0.4-09 | 保留 | [`Steering`](../../../runtime/omp-adapter/src/delivery.ts)关联本次 SDK 消息、请求与终态，Server 保留未交付队列。经 [`submitProject`](../../../runtime/omp-adapter/src/submission.ts) 用会话级入口受理日常个人会话和项目插话 | `AgentSession.prompt`、`onPromptQueued`、`agent.addBeforeModelCallHook`、`message_end` 及 `SessionManager.getBranch`，见 M74 | 同文、同毫秒、丢弃、取消、接管和重连以实际对象及条目标识为准，缺证冻结。禁用时间及条数推断 |
| B12 | M3.0.5-03 | 受限 | [项目传输 `projectTransport`](../../../runtime/omp-adapter/src/model.ts)保留纯对话单轮授权与独立整句建议。项目按 SDK 发起的每一轮分别核验模型、配置版本、路径与目标端口，单轮只接受一次 POST，剥离凭据、拒绝重定向和提供方重试 | `AgentSession.prompt` 用 registry.getApiKey 预检，`packages/agent/src/agent-loop.ts` 负责工具轮与续跑 | 保留域、凭据、重定向、预算、重试和中止边界。用无外发的 Kimi 协议截获首轮、工具结果轮及失败分支。验证内存凭据在预检也可用。见[多轮与拒绝用例](../m75.md) |
| B13 | M3.0.5-01 | 保留 | [会话配置 `planSession`](../../../runtime/omp-adapter/src/session-setup.ts)在日常个人启动和项目启动把工具注册交给锁定 SDK 默认集合。预演与登录继续用 `isolatedSessionOptions` 的 `restrictToolNames`。旧回环受控哨兵仍由[执行入口 `controlledBash`](../../../runtime/omp-adapter/src/index.ts)留给非用户会话。[工具选择 `projectToolOptions`](../../../runtime/omp-adapter/src/project-tools.ts)不再改写用户会话的首轮声明。 | `tools/builtin-names.ts`、`tools/special-tools.ts`、`sdk.ts`。restrictToolNames 还影响 MCP、记忆等 | 用户会话的工具名单、MCP 挂载说明和服务参数必须与交互 TUI 首轮实收一致。禁止再按授权表裁剪 SDK 默认工具。 |
| B14 | M3.0.5-04 | 受限 | [工具 UI `setToolUIContext`](../../../runtime/omp-adapter/src/session-setup.ts)取 SDK 提供的调用号与授权选项。[Runner 队列 `ApprovalQueue`](../../../runtime/v5/runner/approvals.ts)保留各自回调，[Server `route`](../../../runtime/v5/server/authority.ts)按焦点和尝试分配令牌，[原生卡片 `DecisionCard`](../../../clients/swift/UI/approval/DecisionCard.swift)独立计时。未接入的表单与提案明确阻止 | `ExtensionUIContext`、SDK 工具事件中的 toolCallId、宿主审批租约 | 应答号保留，同时与任务、尝试、工具调用及真实活回调关联。不能用描述或路径猜对应关系。若公开回调缺 ID，先证明可无歧义关联，否则受限并明确拒绝。重连和 500 ms 由宿主保证 |
| B15 | M3.0.5-06 | 受限 | [订阅 `session.subscribe`](../../../runtime/omp-adapter/src/turn.ts)取 SDK 工具流及暂歇、恢复事件。[公开工具状态 `toolEvents`](../../../runtime/omp-adapter/src/tool-events.ts)限制摘要，由[客户端 `LiveTools`](../../../clients/swift/Sources/OmpClient/Tools.swift)按调用合并。[冷读 `summarize`](../../../runtime/omp-adapter/src/transcript.ts)保留调用号、附件序号和可读正文 | AgentSessionEvent、AgentEvent、AssistantMessageEvent。agent_pause 尚可能续跑 | 分开参数流、工具开始、进度、结果、重试、压缩、暂歇和结束。按调用与消息 ID 去重、重连校正，思考仅允许提供方明确可公开的摘要。无摘要时只报状态 |
| B16 | M3.0.4-03 | 受限 | [桌面菜单 `DesktopCommand`](../../../clients/swift/UI/completion/CommandMenu.swift)纯聊按用户决策保留 `/usage`、`/btw`、`/prediction`。会话用量由本地面板显示，账号额度走设置入口。[项目目录 `commandList`](../../../runtime/omp-adapter/src/command-list.ts)按 SDK 注册表、实际加载项和授权投影可选项与禁用原因。见 M74.1-03、M74.2-03、M74.3-03。[提交边界 `submitProject`](../../../runtime/omp-adapter/src/submission.ts)按锁定的保留名和别名拒绝同名文件覆盖。 | `slash-commands/builtin-registry.ts` 属交互层，文件命令、扩展、技能和模板另有发现入口 | 保留原生选择、取消与忙态。项目模式按会话实际注册的能力取白名单交集，复用参数解释，禁止自动开放未授权指令 |
| B17 | M3.0.4-04 | 受限 | [七类候选 `mentionProvider`](../../../runtime/omp-adapter/src/mentions.ts)使用锁定 SDK 的统一引擎、插入值与补全结果。只提供可访问的目标，授权会话 ID 通过 SDK 内部 URL 补全。Swift 展示原生标签。项目发送前[复核权限 `verifySelections`](../../../runtime/omp-adapter/src/references.ts)，集成与保护引用绑定当前授权代次 | `autocomplete/mentions`、`InternalUrlRouter`、`typedRichTextRanges`、`SessionAtomRefs`。详见 [M63](../m63.md) | M63.1-01、M63.2-01、05–09 和 M64.1-04、09 与 M74.2-04、M74.3-04 覆盖七类、打包与松散 Git 引用、绑定失效、纯对话模型正文、重开和删除。项目工具和实际秘密另验 |
| B18 | M3.0.4-06 | 保留 | [Swift `composition`](../../../clients/swift/UI/composer/AttachmentShelf.swift)传正文、UTF-16 范围和图序。[适配层 `composeTurn`](../../../runtime/omp-adapter/src/rich-input.ts)保留粘贴来源与编辑历史形状，SDK 绑定原子，编号与图片关联键只作本地展示。见 M74.3-06、M74.3-07、M74.3-19 | `SessionAtomRefs`、`readImageHeaderDimensions`、`richTextToPlainCopy` 和 `session/messages.ts` 的 `richTextToLlmText` | M64.1-08、10，M67.1-06，M68.1-05 分别核对 SDK 用户消息与请求体。保留文档直接展开和来源路径隔离。M3.0 另验嵌套命令、相同字面量与项目引用 |
| B19 | M3.0.4-05 | 受限 | [敏感粘贴 `pasteText`](../../../clients/swift/UI/composer/Paste.swift)复用[构建时 `writePasteRules`](../../../scripts/gate_lib/paste_rules.ts)的 SDK 凭据和密码规则，未引入分词器的熵检测。纯聊通过 SDK SecretsMentionSource 只保留名称。隔离项目显式授权后[保护交付 `bindProtected`](../../../runtime/omp-adapter/src/protected-input.ts)在独立轮次登记 SDK 临时原子，供应商凭据不参与。见 M74.2-05、M74.3-05 | `AgentSession.registerNamedSecret` 等上游秘密管理能力，需独立授权 | 纯对话保留当前保护语义，不宣称别名已可用。授权合成夹具验证失效、隔离、掩码与撤销。禁止误解析到别的同名引用，禁止把供应商密钥当作用户可选秘密 |
| B20 | M3.0.4-12 | 受限 | [侧问 `SideQuestions`](../../../clients/swift/UI/aside/SideQuestions.swift)保留单独会话和便笺。项目[临时轮 `ask`](../../../runtime/omp-adapter/src/aside.ts)复用 SDK 话题、流式主线前缀、独立取消和受限只读工具，纯聊复用既有字面隔离。见 M74.3-12、M74.3-18 | `session/btw-turn.ts` 的 runBtwTurn、BtwHistoryStore 和 `modes/controllers/input-controller.ts` 的单问号识别 | 复验双问号、同主题多轮、停止与重试。接入临时轮前先限定父上下文、只读工具与恢复责任，禁止把未授权主线或便笺带入侧问 |
| B21 | M3.0.4-13 | 保留 | [转交 `transfer.perform`](../../../clients/swift/UI/aside/AsideTransfer.swift)先预览再确认。[候选 `transfer`](../../../runtime/omp-adapter/src/aside.ts)沿用 SDK 解析并核对完成条目。项目[创建 `forkFrom`](../../../runtime/omp-adapter/src/index.ts)在稳定父链上保留 SDK 分叉，未继承时明确为独立会话。见 M74.3-13、M74.3-14 | `session/btw-inject.ts` 的 splitBtwInject、`modes/controllers/btw-controller.ts` 和会话 fork、navigateTree | 对照最后有效闭合块、空块、原文与未闭合块。始终预览并确认，转交按同一意图仅一次。独立话题提升与真实父链分叉分别命名、取证 |
| B22 | M3.0.6-06 | 保留 | [历史 `Pages`](../../../runtime/omp-adapter/src/history.ts)、[全文 `Transcripts`](../../../runtime/omp-adapter/src/transcript.ts)和[内容分类 `category`](../../../runtime/omp-adapter/src/entry.ts)为受限冷读。[切换 `navigateTree`](../../../runtime/omp-adapter/src/turn.ts)沿 SDK 父链导航，由同次执行核实持久回执。[会话操作 `maintain`](../../../runtime/omp-adapter/src/maintenance.ts)调用 SDK 重置、压缩与裁剪，[辅助请求 `summaryPermit`](../../../runtime/omp-adapter/src/project-network.ts)限定获准的本机模型和单次 SDK 事件，[窗口 `workflow`](../../../clients/swift/UI/multi_window/SessionWorkflows.swift)只提交公开操作 | SessionManager、session-entries 与会话级压缩、分支、续聊 | 允许只读投影、位置索引和渲染分类。核对新增日志类型、当前父链、外置结果与热冷差异，不能用渲染文本或索引重组模型历史 |
| B23 | M3.0.3-07 | 受限 | [用量 `measure`](../../../runtime/omp-adapter/src/usage.ts)复用 SDK 细分与 Token 分配，[分类 `ContextMap`](../../../clients/swift/UI/status_bar/UsagePanel.swift)展示十项、预留和剩余，缺报不填金额。[看板 `dashboard`](../../../runtime/omp-adapter/src/dashboard.ts)复用年度活动和额度窗口，仅统计产品绑定历史。[额度 `quotas`](../../../runtime/omp-adapter/src/usage-provider.ts)按授权目标调用 SDK，只接受对应供应商报告，缺报不补零。[词预测 `predict`](../../../runtime/v5/runner/prediction.ts)已用 SDK。上游 wordCompletionQuery 选词和上下文，[整句预测 `suggestion`](../../../runtime/omp-adapter/src/suggestion.ts)复用临时轮、模型上限判断、渲染与解析 | computeSessionContextBreakdown、TextPredictor、`wordCompletionQuery` 和 `session/composer-prediction.ts` 的按模型上限 | 验证代码、路径、命令及散文触发，保留 IPC 字数上限、敏感串过滤和 IME 保护。整句继承上游模型预算，独立计量，Kimi 仅在用户主动打开时使用且不入主历史 |
| B24 | M3.0.5-11 | 保留 | [调度 `Coordinator`](../../../runtime/v5/server/coordinator.ts)、[投递 `Delivery`](../../../runtime/v5/server/delivery.ts)、[任务库 `Ledger`](../../../runtime/v5/server/ledger.ts)与[收尾 `store.flush`](../../../runtime/omp-adapter/src/index.ts)处理受理、租约、落盘和回执。按 M75.3-11 分别核对审批前、生效后和已提交未回执 | 产品持久状态与 SDK 会话事实分别负责 | 保留先提交后派发、按尝试核对、等待运行结束和 flush。已产生副作用但失联时不得自动再做。SDK 内部可控恢复与产品层整次重发分开 |
| B25 | M3.0.8-05 | 保留 | [打包 `bundle_service`](../../../scripts/gate_lib/macos.py)将锁定 SDK 入口导出到同一个模块，内置 Bun、原生库、模板及服务。[执行入口 `sdkModules`](../../../runtime/omp-adapter/src/index.ts) 按部署形式加载同一版本的具名导出。源码直读所需模块，正式包直读 `sdk.js`。上游 `autocomplete/mentions/index.ts` 也提供 TUI 的样式、列和历史检索，桌面只导出实际使用的入口。打包测试用本机 Bun 读取最终具名导出，排除在包内服务完全没有引用的名称。运行时不探测单个导出、不重命名 `refreshConfig`，也不生成代转源码。[正式包核对 `application`](../../../scripts/gate_lib/milestone.py)对首次构建和复验使用同一签名包与指纹，包内旅程、外部自检、独立真窗分别执行。 | 上游版本、包内模块单例、模板、原生库、工作目录和资源路径 | 接入新模块要同时核对源码与包内行为、资产和清理。源码目录可用不代表正式包可用。禁止修改上游或依赖开发机路径 |

B17、B19 的混合候选复核沿用 `autocomplete/mentions/arbiter.ts` 的实际分类。文件靠前时同页仍可列出强匹配的集成和命名引用。`engine.ts` 的 `applyCompletion` 与 TUI `#accept` 提供选中行的替换原文。选择后的权限和当前资源代次由本机复核，与页签显示分开。M74.3-04、05 核对相邻正文及原子边界。

## 个人入口复核

逐项对照锁定版 SDK 与 TUI 的已实现职责。源代码所见的限制和本轮实测分别记录，结果以对应执行规格为准。

| 职责 | SDK 和桌面调用 | 对应验证 |
| --- | --- | --- |
| 模型与偏好（B02–B06） | 目录交给 `ModelRegistry.getAvailableForProviders`。选择、档位、角色和预设用 SDK 的模型选择器、`Settings.setModelRole`、`applyModelPreset`。模型中心的报价沿用 TUI 的 `pickerPrice` 和 `previewPrice`。 | 个人默认值、重启、超 64 项目录及实际发送见 M79.3-20、M79.3-22。受理目标、图像能力和恢复见原 B 号。 |
| 供应商（B03、B04、B12、B23） | TUI `selector-controller.ts` 向 `AuthStorage.oauth.login` 交付授权页面、输入、取消和回调。桌面复用 SDK 凭据写入、`credentials.list`、`getApiKeyWithCredentialForProvider` 和 `usage.reports`，按报告的凭据行标识关联用量。普通个人域使用 SDK 的模型配置、Copilot 登录钩子和 Devin 多步传输。 | M79.3-16、M79.3-18 至 M79.3-22、M79.3-24 至 M79.3-27。其他专用导入钩子、系统 URL Scheme 回调及仅配置自动发现的目录仍待各自取证。 |
| 输入和项目能力（B07–B11、B13–B19） | 角色、模型、预设、设置和登录命令使用 SDK `BUILTIN_SLASH_COMMAND_DEFS`。日常个人启动与项目启动都把文件命令、技能、系统提示和工具审批交给 SDK。 | M79.3-20 验实际命令目录。项目、附件、审批与私密输入继续使用 B 号已有规格。 |
| 会话与运行责任（B20–B25） | 侧问、转交、分叉、历史及用量继续使用 SDK 会话、解析和统计入口。先受理后派发、未知结果不自动重发属于桌面调度和持久化职责。签名包复用源码所用的 SDK 具名导出。 | 本轮针对账号供给、模型选择和会话重开验证。未发生变化的侧问、审批、恢复与签名包保留各自验收记录。 |

## 复核约束

本仓落点的链接标出要核对的源码符号。门禁逐项解析链接，按本轮源码生成位置与文件摘要，避免行号随修改偏移。它只提供静态定位，实际调用和效果另验。

[门禁](../../../scripts/gate_lib/parity.py)限制已登记的高风险写法继续扩散，按文件、具体写法与出现次数检查，报告位置。自动扫描涵盖 B02、B03、B04、B05、B07、B09、B11、B12、B13 的特定写法，B03 拒绝使用模型或供应商字面量分支、按显示名选模和专属型号启动。B09 同时拒绝生产代码手写 IMG、ATT 和侧问包装。其他项仍须按表复核。移除旧路径允许通过，扩大范围或移入新位置须复核。它只能识别指定的源代码形式。改名、动态派发、默认值漂移和行为等价性仍需对照与人工复核。新增绕行先给出不可复用的上游依据、适用模式、禁用边界、替代计划及正反例，不得靠扩大允许次数消除失败。

每个 B 号对应独立的 M3.0 主项。该项 L2.5 规格的行为列同时写明本项 B 号、三段编号、正例和反例。在同一候选上核对调用层与最终效果。B02 的 Server 另读配置、B04 的固定思考档位、B05 的无条件视觉能力和 B11 的时间戳及计数推断仍命中时，M3.0 收尾阻断。受限路径必须说明模式，并实测其无法进入项目执行路径。必要的权限约束继续保留。禁止单纯改名绕过检查。

复核时沿每条路径检查「用户动作 → Swift → IPC → Server → Runner → 适配 → SDK → 模型或工具 → 事件 → 落盘 → 再次使用」。只跨过其中一段的证据不能关闭其余段。先比较同权限的行为。产品额外的确认、只读、权限或恢复约束按单独旅程验收，禁止为了匹配 TUI 降低保护。
