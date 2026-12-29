# M3.0 锁定版能力清单

[阶段入口](README.md) · [验收标准](cases.md) · [职责核查](ownership.md) · [上游台账](../../fork-ledger.md)

基线为 OMP `19.8.14`，提交 `3766207235cff9469925705895436938820722e6`。本表列出 30 类共 1,559 个声明项。按类别分别计数，同名选项可能承担不同职责。每行给出当前复验编号与完整交付落点。落点在后续阶段的，M3.0 先验已开放子集和未开放边界。排除项遵循[产品取舍](../../decisions.md)。表中每个名称均须核对，不能任选其一代表整行。命令省略开头的斜杠，箭头右边是目标。

[门禁提取器](../../../scripts/gate_lib/omp_inventory.py)只读以下声明。升级需重新检查声明形状、条件分支与本表的去向，改版本号不足以放行。

- 在 `packages/coding-agent/src` 下读 `tools/{builtin-names,special-tools,vibe}.ts` 及特殊命令常量、`capability/*.ts`、`config/all-settings.ts`。[设置键](#正文关键词与设置键)按 44 个注册域枚举，包括 718 个直接声明和两组各 5 个动态注册键。另列 5 条正文关键词及其依赖。工具兼容名称是映射关系。
- 从 `slash-commands/builtin-registry.ts` 进入全部八个命令组，提取 97 个主名与 11 个别名和 168 条显式子命令路径，含由选项表映射的子命令。点号分隔父命令和参数词，如 `memory.mm.list` 对应 `/memory mm list`。实际可选档位与条件补全依赖会话，另行复验。按 `config/keybindings` 提取 69 个应用动作与 34 个编辑选择动作。桌面沿用原生键位，验等效操作、焦点与实际结果。
- `sdk.ts` 的创建参数与返回值分别为 140、11 项，`session/agent-session-types.ts` 的 PromptOptions 为 19 项，`extensibility/extensions/types.ts` 的 ExtensionUIContext 为 35 项。检查选项缺省、显式空值、条件启用和撤销。另列 SteerOptions、FollowUpOptions、QueueSnapshot、EphemeralTurnOptions、EphemeralTurnResult、WakeSources、CompactOptions 和 BuildSystemPromptOptions 的 53 个字段。无需将所有参数公开给客户端。
- 从 `session/agent-session-events.ts`、`packages/{agent,ai}/src/types.ts` 分别读 26、11、13 个事件判别值。从 `session/session-entries.ts` 读 20 个记录标识，含头和标题槽。界面只接收可公开的必要投影。

静态声明不证明工具可执行。运行时另存每种合成配置下的发现、注册、启用、实际声明和调用结果。逐项核对条件子命令和参数、配置键和有效值、技能正文、模板与规则、模型能力、工具 schema 和线上的名称、插件与 MCP 动态成员、交互回调及错误路径。对照中新增条目必须补来源、权限、消费者、反例和去向。真实用户的配置、文件及凭据不参与盘点。

## 工具、发现与设置

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| tool | M3.0.5-02 | M3.0 | read grep glob edit write bash | 逐轮核对检索、读取、写入、修改、本地测试及工具结果 |
| tool | M3.0.5-09 | M3.0 | ast_grep ast_edit find lsp | 按本机依赖、策略和可用服务验证真结果或明确不可用 |
| tool | M3.0.5-12 | M3.1 | debug eval github gitlab web_search | 区分能力缺失、未授权、原生工具与命令挂载，禁止绕过审批 |
| tool | M3.0.5-08 | M3.4 | ask | 接入结构化问答或显式拒绝，完整表单另验 |
| tool | M3.0.6-02 | M4.3 | checkpoint rewind | 检查点的分支归属与回退 |
| tool | M3.0.6-05 | M4.5 | context_notes new_context | 上下文笔记与新上下文不可改写历史 |
| tool | M3.0.7-05 | M6.4 | security_scan | 未授权的扫描入口不出现 |
| tool | M3.0.7-05 | M6.1 | task | 未启用委派时不伪造子任务 |
| tool | M3.0.7-05 | M6.2 | wait todo | 等待与任务清单不能冒充已完成 |
| tool | M3.0.7-03 | M4.6 | memory_edit retain recall reflect | 按后端、根和授权分别核对，动态注入单验 |
| tool | M3.0.7-01 | M7.3 | learn manage_skill | 发现不等于允许变更或学习 |
| hidden | M3.0.7-05 | M6.3 | yield goal | 内部工具受当前角色约束 |
| hidden | M3.0.5-01 | M3.0 | think | 工具与模型原生推理分开判断 |
| hidden | M3.0.7-06 | M8.6 | video_read | 无媒体能力不报成功 |
| vibe | M3.0.7-05 | M6.3 | vibe_spawn vibe_send vibe_wait vibe_kill vibe_list | 保持同团队身份与权限，禁用时不能借工具名调用 |
| special | M3.0.5-12 | M3.0 | resolve reject | 依可延迟工具与挂载模式检查可见性 |
| special | M3.0.5-13 | M3.5 | propose | 计划提案单独确认 |
| special | M3.0.5-12 | M3.1 | report_issue | 禁止未授权外发 |
| dialect | M3.0.5-01 | M3.0 | task→task agent→task bash→bash read→read notebookread→read ls→read webfetch→read skill→read write→write edit→edit multiedit→edit notebookedit→edit glob→glob grep→grep websearch→web_search todowrite→todo todoread→todo askuserquestion→ask | 兼容名称只供 SDK 解析，不据此增加已授权工具 |
| capability | M3.0.2-02 | M3.0 | settings | 读取隔离根中的来源与有效值 |
| capability | M3.0.3-02 | M3.0 | instructions context-files | 项目指令按层级发现 |
| capability | M3.0.3-01 | M3.0 | system-prompt model-instructions | 模板、覆盖与模型专属内容分开 |
| capability | M3.0.3-05 | M3.0 | rules | 区分常驻和按条件生效的规则 |
| capability | M3.0.7-01 | M3.0 | skills | 发现描述与读取正文分开 |
| capability | M3.0.7-02 | M3.0 | prompts slash-commands hooks | 授权后加载、冲突与热重载 |
| capability | M3.0.7-06 | M7.5 | extension-modules tools | 动态工具和可执行扩展单独授权 |
| capability | M3.0.7-04 | M3.0 | mcps | 仅在隔离夹具检验发现、撤权与重连 |
| capability | M3.0.7-07 | M8.1 | ssh | 主机存在不代表允许连接 |
| domain | M3.0.2-02 | M3.0 | modesSettings sessionSettings | 配置层、会话来源和启动生效时点 |
| domain | M3.0.2-03 | M3.0 | configModelSettings auxiliaryModelPolicy | 注册表、角色与辅助请求的边界 |
| domain | M3.0.2-07 | M3.0 | streamSettings | 流式选项与模型支持范围 |
| domain | M3.0.6-03 | M3.0 | sessionContextSettings | 有效上下文和阈值 |
| domain | M3.0.7-03 | M4.6 | memoryBackendSettings memoriesSettings mnemopiSettings hindsightSettings exportTtsrSettings | 分后端禁用、重开与来源核验 |
| domain | M3.0.7-01 | M7.3 | autolearnSettings | 自动学习不得默认开启 |
| domain | M3.0.7-05 | M5.2 | advisorSettings | 辅助模型不能静默接管主会话 |
| domain | M3.0.7-05 | M6.3 | sharpshooterSettings taskSettings goalsSettings | 监督、任务与目标限于已授权模式 |
| domain | M3.0.5-13 | M3.5 | planModeSettings | 提案与执行分离 |
| domain | M3.0.5-01 | M3.0 | editSettings toolsSettings execSettings evalSettings | 真实注册、工具变体与执行条件 |
| domain | M3.0.5-09 | M3.0 | lspSettings | 缺依赖不可暗中安装 |
| domain | M3.0.5-12 | M3.1 | disasmSettings idaSettings ghidraSettings binjaSettings webSettings toolsBrowserSettings | 按权限和本机依赖过滤高权限工具与网络能力 |
| domain | M3.0.5-07 | M3.2 | blobBrokerSettings | 结果外置与越权边界 |
| domain | M3.0.7-02 | M7.2 | extensibilitySettings commandsSettings | 文件命令和扩展必须受信任范围约束 |
| domain | M3.0.7-04 | M7.4 | mcpSettings | 禁止继承真实服务 |
| domain | M3.0.4-05 | M5.4 | secretsSettings | 合成值与投影隔离 |
| domain | M3.0.6-01 | M4.2 | titleSettings | 标题变更与正文独立 |
| domain | M3.0.7-06 | M6.5 | collabSettings | 未授权时不建立协作连接 |
| domain | M3.0.7-07 | M8.1 | sshSettings | 禁用真实远端 |
| domain | M3.0.7-07 | M8.3 | sttSettings ttsSettings liveSettings | 未授权设备不采集输入或播放 |
| domain | M3.0.7-07 | M8.5 | telemetrySettings spotlightSettings perfSettings cliGcSettings | 不自动上报、常驻或发起性能测试 |
| domain | M3.0.5-12 | M7.1 | commitSettings | 禁止隐式提交 |

## 内置命令及别名

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| command | M3.0.4-03 | M7.1 | changelog hotkeys force | 识别帮助、内联命令和忙态，防止误投模型 |
| command | M3.0.2-03 | M3.0 | model switch | 模型与角色选择影响实际会话 |
| command | M3.0.2-04 | M3.0 | effort | 档位影响实际请求 |
| command | M3.0.2-07 | M5.2 | fast ultrafast slow modelpreset sampling dose advisor | 速度、预设、顾问与采样须受模型能力约束 |
| command | M3.0.3-07 | M3.0 | usage context | 上下文与用量有不同来源 |
| command | M3.0.3-06 | M3.0 | reload | 重载只影响适用部分 |
| command | M3.0.4-09 | M3.0 | queue | 加入后续消息，区分插话 |
| command | M3.0.4-11 | M3.0 | retry | 失败后明确重试 |
| command | M3.0.4-12 | M3.0 | btw | 侧问与侧问历史不能污染主线程 |
| command | M3.0.4-03 | 排除 | copy open | 不提供复制选择器和打开命令，保留原生复制与链接抽屉 |
| command | M3.0.5-01 | M3.0 | tools text-tools | 授权工具集与声明形式 |
| command | M3.0.5-05 | M3.3 | forget-approvals | 清理已记住的决定 |
| command | M3.0.5-13 | M3.5 | plan plan-review | 计划状态与重开计划 |
| command | M3.0.6-01 | M3.0 | resume | 恢复选中的会话 |
| command | M3.0.6-02 | M4.3 | branch fork tree | 分支、回退与分叉 |
| command | M3.0.6-03 | M3.0 | compact | 压缩前后和下轮输入 |
| command | M3.0.6-04 | M4.5 | handoff extended-context | 交接与扩展上下文 |
| command | M3.0.6-05 | M4.5 | shake | 裁剪重内容 |
| command | M3.0.6-08 | M3.0 | new fresh clear | 新建、清空与重置提供方连接 |
| command | M3.0.6-01 | M4.2 | session delete pin unpin rename | 元数据和生命周期 |
| command | M3.0.2-01 | M4.1 | git move wt add-dir remove-dir dirs | 仓库、附加目录与工作树隔离 |
| command | M3.0.7-03 | M4.6 | memory export share | 记忆、导出、分享需要核对边界 |
| command | M3.0.2-09 | M5.1 | setup login logout | M5.1 核对登录、取消、切换与退出 |
| command | M3.0.2-02 | M5.3 | settings | M5.3 完成设置面板，M3.0.2 复核生效值 |
| command | M3.0.4-05 | M5.4 | secrets | 管理权限独立于保护粘贴 |
| command | M3.0.7-05 | M6.1 | agents hub tan | 代理、聚合与后台委派 |
| command | M3.0.7-05 | M6.2 | jobs todo | 作业与清单 |
| command | M3.0.7-05 | M6.3 | vibe precise goal guided-goal loop ratchet prewalk pause schedule | 区分代理暂停和已排除的队列暂停按钮 |
| command | M3.0.7-05 | M6.4 | security omfg cleanse | 审阅、规则和清理 |
| command | M3.0.7-06 | M6.5 | collab join leave | 邀请、加入、断开与退出 |
| command | M3.0.5-12 | M7.1 | commit | 提交需独立授权 |
| command | M3.0.7-01 | M7.3 | skills skillful | 技能管理与可见性 |
| command | M3.0.7-06 | M7.3 | marketplace plugins extensions | 市场安装、插件生命周期与扩展管理 |
| command | M3.0.7-04 | M7.4 | mcp | 服务器管理界面另验 |
| command | M3.0.7-07 | M8.1 | computer browser ssh | 设备控制、浏览器与远程主机 |
| command | M3.0.7-07 | M8.2 | local | 本地文件入口 |
| command | M3.0.7-07 | M8.3 | live | 实时对话 |
| command | M3.0.7-07 | M8.4 | record | 录制 |
| command | M3.0.7-07 | M8.5 | trace dump stats perf debug | 遥测、统计和调试 |
| command | M3.0.8-07 | M3.0 | exit restart quit | 退出与重启须遵循桌面关窗约定 |
| alias | M3.0.4-03 | M7.1 | providers→setup models→model status→extensions subagents→hub rewind→branch refresh→reload cd→move worktree→wt plugin→plugins force:→force q→quit | 独立核对每个别名的目标、权限和可用性 |

## 会话创建、返回值与每轮参数

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| session | M3.0.2-01 | M3.0 | cwd additionalDirectories agentDir | 绑定项目根和配置目录 |
| session | M3.0.2-02 | M3.0 | settings settingsManager bindProcessState | 配置与进程状态分开，隔离多个根 |
| session | M3.0.2-03 | M3.0 | modelRegistry model modelRole modelPreset rebindModelAfterDiscovery modelPattern modelPatternParentFallback modelPatternFallbackRole modelPatternDefaultFallbackChain scopedModels scopedModelsFromSettings modelFromSettings | 角色、注册表、预设、发现与重绑定 |
| session | M3.0.2-04 | M3.0 | thinkingLevel thinkingLevelCeiling thinkingLevelFromSettings | 期望档位、上限与来源 |
| session | M3.0.2-07 | M3.0 | openAIServiceTier modelSpeed cacheWarming resolveServiceTierByFamily deadline costGate deferUsageReserveConfirmation | 速度、服务层级、缓存和预算 |
| session | M3.0.2-09 | M3.0 | authStorage getApiKey credentialSourceSessionId oauthAccountPools assertDispatchModel disableModelFallback disableServerSideFallback allowSessionModelFallback deferRetryFallbackValidation | 凭据、供应商与回退边界 |
| session | M3.0.2-10 | M3.0 | hydrateStartupModelCaches deferStartupModelCacheHydration deferInteractiveStartupWork backgroundLifecycle printMode onFirstChatDispatch | 明确延迟初始化、首轮信号和进程生命周期 |
| session | M3.0.3-01 | M3.0 | systemPrompt systemPromptTemplate customSystemPrompt appendSystemPrompt promptFiles | 原生系统模板、追加、全量覆盖与文件层级 |
| session | M3.0.3-02 | M3.0 | contextFiles noContextFiles excludeAgentsMd | 项目文件及排除开关 |
| session | M3.0.3-03 | M3.0 | workspaceTree | 文件树随执行根改变 |
| session | M3.0.3-05 | M3.0 | rules | 规则来源 |
| session | M3.0.4-05 | M5.4 | inheritedNamedSecrets inheritedSecretKeyDir | 凭据不跨会话继承 |
| session | M3.0.5-01 | M3.0 | customTools toolNames mountedToolNames restrictToolNames allowRestrictedCustomTools allowRestrictedExtensionTools skipPythonPreflight hasEditTool | 区分白名单、挂载、限制与自定义工具 |
| session | M3.0.5-04 | M3.0 | hasUI interactivePrompts settingsApproval autoApprove | UI 回调、授权模式和设置变更 |
| session | M3.0.5-07 | M3.2 | localProtocolOptions | 资源协议 |
| session | M3.0.5-13 | M3.5 | planYolo advertiseHeadlessAsk | 不隐式代答或批准计划 |
| session | M3.0.5-09 | M3.0 | enableLsp lspReadOnly | 语言服务启用与只读 |
| session | M3.0.6-01 | M3.0 | sessionManager providerSessionId providerPromptCacheKey persistentThinkingSource taskPromptCacheKey providerPromptCacheKeySource promptCacheMember | 恢复来源、会话身份、缓存隔离与思考记录 |
| session | M3.0.6-01 | M4.2 | titleSystemPrompt autoTitle showsTitle | 标题不触发额外未授权请求 |
| session | M3.0.6-03 | M4.5 | deferHintCompression | 延迟提示压缩 |
| session | M3.0.7-01 | M3.0 | skills initialSkillVisibility skillPaths | 技能发现和初始可见性 |
| session | M3.0.7-02 | M3.0 | extensions topLevelExtensions additionalExtensionPaths disableExtensionDiscovery extensionRoots preloadedExtensions deferredExtensionPaths preloadedExtensionPaths preloadedPreparedExtensions preloadedCustomToolPaths eventBus promptTemplates slashCommands | 模板、命令、扩展来源和加载时点 |
| session | M3.0.7-03 | M4.6 | parentHindsightSessionState parentMnemopiSessionState | 父级记忆边界 |
| session | M3.0.7-04 | M3.0 | enableMCP mcpManager mcpServers mcpTools mcpToolScope syncMCPTools | MCP 开关、授权域与同步 |
| session | M3.0.7-05 | M6.1 | spawns inheritedSessionAgents awaitingAssignment workPoolWorker subagentEventBus taskDepth tanFork agentId agentDisplayName agentName agentRegistry expectedAgentRef parentTaskPrefix parentAgentId parentSessionKey rootSessionId | 代理身份、委派、深度、父子会话与事件归属 |
| session | M3.0.7-05 | M6.2 | asyncJobManager jobWidgetAuthor jobCaptionWriter waitShellJobs strictJobScope timedPromotion | 作业的归属、等待和释放 |
| session | M3.0.7-05 | M6.3 | prewalk deferredPrewalk onPrewalkWarning suppressAutoPrewalk advertiseVibeTools outputSchema outputSchemaMode requireYieldTool | 预走、工作模式与产出约束 |
| session | M3.0.7-06 | M6.5 | enableIrc | 远端通信默认关闭 |
| session | M3.0.7-07 | M8.5 | telemetry | 禁止隐式上报 |
| result | M3.0.2-10 | M3.0 | session extensionsResult mcpManager modelFallbackMessage lspServers startBackgroundModelDiscovery hydrateDeferredModelCaches startDeferredInteractiveWork eventBus subagentEventBus | 每个返回对象和启动回调必须被处理或明确禁用 |
| result | M3.0.5-04 | M3.0 | setToolUIContext | 接上实际 UI 上下文 |
| prompt | M3.0.4-02 | M3.0 | richText submittedAt typedText expandPromptTemplates runCommands synthetic userInitiated attribution | 保留输入来源与语义边界 |
| prompt | M3.0.4-07 | M3.0 | images | 图片和文本分段 |
| prompt | M3.0.7-07 | M8.3 | audios | 禁用音频时拒绝 |
| prompt | M3.0.4-09 | M3.0 | streamingBehavior onPromptAdmitted onPromptReachedAgent onPromptQueued followUps | 区分插话、后续和已采纳的输入 |
| prompt | M3.0.4-15 | M3.0 | throwOnDrop toolChoice solutionSpace | 丢弃、工具选择与本轮约束 |
| prompt | M3.0.6-03 | M3.0 | skipCompactionCheck | 不擅自跳过压缩判断 |
| session | M3.0.3-08 | M3.0 | tuiTranscript | 依实际图表及媒体渲染能力声明，核对系统提示差异 |

## 子命令

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| subcommand | M3.0.4-03 | M7.1 | changelog.full changelog.last | 识别帮助、内联命令和忙态，防止误投模型 |
| subcommand | M3.0.2-04 | M3.0 | effort.off effort.auto effort.minimal effort.low effort.medium effort.high effort.xhigh effort.max effort.persistent | 档位影响实际请求 |
| subcommand | M3.0.2-07 | M5.2 | modelpreset.list modelpreset.save modelpreset.switch modelpreset.clear modelpreset.delete sampling.temperature sampling.top_p sampling.top_k advisor.on advisor.off advisor.status advisor.dump advisor.configure | 速度、预设、顾问与采样须受模型能力约束 |
| subcommand | M3.0.3-07 | M3.0 | usage.show usage.reset | 上下文与用量有不同来源 |
| subcommand | M3.0.3-06 | M3.0 | reload.tree reload.keep | 重载只影响适用部分 |
| subcommand | M3.0.5-01 | M3.0 | text-tools.on text-tools.off text-tools.reset text-tools.status | 授权工具集与声明形式 |
| subcommand | M3.0.6-02 | M4.3 | fork.pane fork.window fork.tab | 分支、回退与分叉 |
| subcommand | M3.0.6-03 | M3.0 | compact.remote compact.snapcompact compact.handoff compact.spotlight compact.shake compact.smolscan compact.soft | 压缩前后和下轮输入 |
| subcommand | M3.0.6-04 | M4.5 | extended-context.on extended-context.off extended-context.status | 交接与扩展上下文 |
| subcommand | M3.0.6-05 | M4.5 | shake.elide shake.images shake.thinking | 裁剪重内容 |
| subcommand | M3.0.6-01 | M4.2 | session.info session.delete session.pin session.unpin | 元数据和生命周期 |
| subcommand | M3.0.7-03 | M4.6 | memory.view memory.stats memory.diagnose memory.queue memory.sync memory.clear memory.reset memory.enqueue memory.rebuild memory.mm.list memory.mm.show memory.mm.refresh memory.mm.history memory.mm.seed memory.mm.delete memory.mm.reload | 记忆、导出、分享需要核对边界 |
| subcommand | M3.0.2-09 | M5.1 | setup.providers | M5.1 核对有效供应商和端点 |
| subcommand | M3.0.4-05 | M5.4 | secrets.list secrets.add secrets.rm | 管理权限独立于保护粘贴 |
| subcommand | M3.0.7-05 | M6.2 | todo.edit todo.copy todo.expand todo.collapse todo.export todo.import todo.append todo.start todo.done todo.drop todo.rm jobs.full jobs.kill | 作业与清单 |
| subcommand | M3.0.7-05 | M6.3 | goal.set goal.show goal.pause goal.resume goal.drop goal.budget prewalk.restart prewalk.off schedule.list schedule.cancel | 区分代理暂停和已排除的队列暂停按钮 |
| subcommand | M3.0.7-05 | M6.4 | security.plan security.scan security.status security.cancel security.scans security.show security.import security.export security.validate security.compare security.disposition | 审阅、规则和清理 |
| subcommand | M3.0.7-06 | M6.5 | collab.view collab.list collab.status collab.stop | 邀请、加入、断开与退出 |
| subcommand | M3.0.7-01 | M7.3 | skillful.on skillful.off skillful.status skills.search skills.install skills.installed skills.update skills.learned skills.forget | 技能管理与可见性 |
| subcommand | M3.0.7-06 | M7.3 | marketplace.add marketplace.remove marketplace.update marketplace.list marketplace.discover marketplace.install marketplace.uninstall marketplace.installed marketplace.upgrade marketplace.help plugins.list plugins.enable plugins.disable | 市场安装、插件生命周期与扩展管理 |
| subcommand | M3.0.7-04 | M7.4 | mcp.add mcp.list mcp.remove mcp.test mcp.reauth mcp.unauth mcp.enable mcp.disable mcp.reconnect mcp.reload mcp.resources mcp.prompts mcp.notifications mcp.help | 服务器管理界面另验 |
| subcommand | M3.0.7-07 | M8.1 | browser.headless browser.visible ssh.add ssh.list ssh.remove ssh.help | 设备控制、浏览器与远程主机 |
| subcommand | M3.0.7-07 | M8.5 | dump.all dump.anon debug.open-artifacts debug.performance debug.work debug.dump debug.memory debug.logs debug.system debug.terminal debug.protocols debug.request debug.raw-sse debug.remote-debugger debug.transcript debug.clear-cache | 遥测、统计和调试 |

## 其他会话接口

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| SteerOptions | M3.0.4-09 | M3.0 | richText audios attribution onPromptQueued | 保留富文本、归属和入队回调，图片另走位置参数 |
| FollowUpOptions | M3.0.4-09 | M3.0 | richText audios synthetic expandPromptTemplates attribution onPromptQueued | 后续消息合成标识和模板展开与插话分开 |
| QueueSnapshot | M3.0.4-10 | M3.0 | steering followUp liveSteered richText | 区分已取走和仍可撤回的队列项 |
| EphemeralTurnOptions | M3.0.4-12 | M3.0 | promptText promptImages history conversationKey tools readTools maxTokens minimizeEffort maxContextBytes onTextDelta onUsage purpose signal dedupeReply replyMaxBytes | 核对主题隔离、只读工具、预算、取消、用量及结果限制 |
| EphemeralTurnResult | M3.0.4-13 | M3.0 | replyText assistantMessage messages | 用于回放的消息与允许对用户展示或转交的文本分开 |
| WakeSources | M3.0.5-10 | M3.0 | jobs agents queued | 存在唤醒源时不能提前结束 |
| CompactOptions | M3.0.6-04 | M3.0 | onComplete onError mode signal internalGuidance suppressContinuation readerModel | 手动压缩、交接、取消和失败后续行为 |
| BuildSystemPromptOptions | M3.0.3-01 | M3.0 | tools skills contextFiles cwd customPrompt systemPromptTemplate appendPrompt inlineToolDescriptors includeWorkspaceTree securityEnabled evalPreludes | 对照系统构造的输入，实际会话路径仍由 SDK 组装 |

## 交互回调、事件与日志

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| ui | M3.0.5-04 | M3.0 | timeoutStartsOnPresentation approve notify | 可见后计时，按原调用答复 |
| ui | M3.0.5-08 | M3.4 | select searchSelect confirm input askDialog formDialog declinableFormDialog | 区分取消、拒绝、空答和结构化结果 |
| ui | M3.0.7-07 | M8.1 | openTerminal onTerminalInput | 终端与原始输入独立授权 |
| ui | M3.0.7-06 | M7.5 | supportsEditor rerenderMessage refreshTranscript getLinkClicksAvailable setStatus setWorkingMessage setWidget setFooter setHeader setTitle custom setEditorText pasteToEditor getEditorText editor addAutocompleteProvider composer theme getAllThemes getTheme setTheme getToolsExpanded setToolsExpanded | 编辑器能力、主题、自定义控件和重绘需有实际消费者 |
| sessionEvent | M3.0.5-10 | M3.0 | agent_pause | 暂停不关闭运行 |
| sessionEvent | M3.0.6-03 | M3.0 | auto_compaction_start auto_compaction_end manual_compaction_start manual_compaction_end | 压缩开始、结束与取消 |
| sessionEvent | M3.0.4-11 | M3.0 | auto_retry_start auto_retry_end retry_fallback_applied retry_fallback_succeeded | SDK 重试与 Server 人工重试分开 |
| sessionEvent | M3.0.2-07 | M3.0 | cache_warming_start cache_warming_end | 缓存请求不计作用户回合 |
| sessionEvent | M3.0.2-05 | M3.0 | model_changed thinking_level_changed config_warnings_changed | 模型、有效档位与配置告警同步 |
| sessionEvent | M3.0.3-05 | M3.0 | ttsr_triggered | 规则真实触发 |
| sessionEvent | M3.0.4-10 | M3.0 | queue_update | 排队状态与采纳边界 |
| sessionEvent | M3.0.5-06 | M3.0 | notice | 通知不充当模型正文 |
| sessionEvent | M3.0.7-05 | M5.2 | advisor_cost_changed advisor_yielded advisor_catchup_start advisor_catchup_end | 顾问事件与主会话分开 |
| sessionEvent | M3.0.7-05 | M6.2 | todo_reminder todo_auto_clear todo_updated | 清单更新有归属 |
| sessionEvent | M3.0.7-05 | M6.3 | goal_updated | 目标按当前会话呈现 |
| sessionEvent | M3.0.7-06 | M6.5 | irc_message | 禁用远程时不接入 |
| agentEvent | M3.0.5-10 | M3.0 | agent_start agent_end turn_start turn_end | 运行与回合分开 |
| agentEvent | M3.0.8-02 | M3.0 | message_start message_update message_end | 按消息更新及终稿合并 |
| agentEvent | M3.0.5-06 | M3.0 | tool_execution_start tool_execution_update tool_stream_update tool_execution_end | 按工具调用关联进度与完成 |
| messageEvent | M3.0.8-02 | M3.0 | start text_start text_delta text_end thinking_start thinking_delta thinking_end image_end | 只允许可公开内容到达 UI |
| messageEvent | M3.0.5-06 | M3.0 | toolcall_start toolcall_delta toolcall_end | 不把未闭合参数当作授权事实 |
| messageEvent | M3.0.5-10 | M3.0 | done error | 消息终态与任务终态分开 |
| entry | M3.0.6-01 | M3.0 | session session_init message custom custom_message title title_change mode_change | 冷读不丢类型，消息正文与会话元数据分开 |
| entry | M3.0.3-07 | M3.0 | model_usage | 用量按来源核对 |
| entry | M3.0.2-05 | M3.0 | thinking_level_change model_change sampling_change service_tier_change model_preset | 恢复有效的模型与推理设置 |
| entry | M3.0.2-09 | M3.0 | credential_pin | 凭据引用不得暴露秘密 |
| entry | M3.0.6-03 | M3.0 | compaction | 压缩节点 |
| entry | M3.0.6-02 | M3.0 | branch_summary label | 分支路径、标签、摘要 |
| entry | M3.0.6-08 | M3.0 | reset_boundary | 重置边界 |
| entry | M3.0.3-05 | M3.0 | ttsr_injection | 规则注入记录 |

## 交互动作

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| app | M3.0.4-11 | M3.0 | app.interrupt app.retry | 停止与重试 |
| app | M3.0.8-07 | M3.0 | app.clear app.exit app.suspend app.display.reset | 区分清除草稿、退出、挂起和重绘 |
| app | M3.0.2-06 | M3.0 | app.thinking.cycle app.model.cycleForward app.model.cycleBackward app.model.select app.model.selectTemporary | 模型轮换、临时选择与档位调整 |
| app | M3.0.8-02 | M3.0 | app.thinking.toggle | 折展不改变模型参数 |
| app | M3.0.5-06 | M3.1 | app.tools.expand app.tools.toggleVisibility | 工具折展与隐藏 |
| app | M3.0.5-08 | M3.4 | app.ask.hide app.ask.note | 提问隐藏与补充 |
| app | M3.0.5-04 | M3.0 | app.approval.approve | 快捷键同样受可见计时和焦点限制 |
| app | M3.0.7-07 | M8.2 | app.editor.external app.local.open | 外部编辑器与文件处理 |
| app | M3.0.4-09 | M3.0 | app.message.followUp app.message.dequeue | 后续消息与取回 |
| app | M3.0.4-13 | M3.0 | app.btw.inject app.btw.fold | 确认注入与折展 |
| app | M3.0.4-07 | M3.0 | app.clipboard.pasteImage | 图片粘贴 |
| app | M3.0.4-05 | M3.0 | app.clipboard.pasteTextRaw | 仅明确选择原文才可明文粘贴 |
| app | M3.0.4-01 | M3.0 | app.clipboard.copyLine app.clipboard.copyPrompt app.history.search | 编辑器复制与历史 |
| app | M3.0.6-01 | M3.0 | app.session.new app.session.resume | 新建和恢复 |
| app | M3.0.6-02 | M4.3 | app.session.tree app.session.fork app.session.family app.tree.previousBranch app.tree.nextBranch app.tree.graph | 分支和图谱 |
| app | M3.0.7-05 | M6.1 | app.agents.hub | 代理中心 |
| app | M3.0.6-07 | M4.4 | app.session.observe | 窗口观测权限 |
| app | M3.0.6-01 | M4.2 | app.session.togglePath app.session.toggleSort app.session.rename app.session.delete app.session.deleteNoninvasive app.session.pin app.session.unpin | 会话管理及非侵入式删除 |
| app | M3.0.5-13 | M3.5 | app.plan.toggle | 计划模式切换 |
| app | M3.0.8-04 | M3.0 | app.links.hint | 链接提示与安全预览 |
| app | M3.0.7-07 | M8.3 | app.stt.pushToTalk app.stt.toggle app.live.toggle | 语音与实时对话 |
| app | M3.0.8-03 | M3.0 | app.transcript.pageUp app.transcript.pageDown app.transcript.halfPageUp app.transcript.halfPageDown app.transcript.previousPrompt app.transcript.nextPrompt app.transcript.search app.transcript.selectLeft app.transcript.selectRight app.transcript.selectUp app.transcript.selectDown app.transcript.selectLineStart app.transcript.selectLineEnd app.transcript.clearSelection app.transcript.copySelection app.transcript.lineUp app.transcript.lineDown app.transcript.top app.transcript.bottom | 原生滚动、跳转、查找、选择与复制 |
| tui | M3.0.4-01 | M3.0 | tui.editor.selectAll tui.editor.cursorUp tui.editor.cursorDown tui.editor.cursorLeft tui.editor.cursorRight tui.editor.cursorWordLeft tui.editor.cursorWordRight tui.editor.cursorLineStart tui.editor.cursorLineEnd tui.editor.jumpForward tui.editor.jumpBackward tui.editor.pageUp tui.editor.pageDown tui.editor.deleteCharBackward tui.editor.deleteCharForward tui.editor.deleteWordBackward tui.editor.deleteWordForward tui.editor.deleteToLineStart tui.editor.deleteToLineEnd tui.editor.yank tui.editor.yankPop tui.editor.undo tui.editor.redo tui.editor.spellingSuggestions tui.input.newLine tui.input.submit tui.input.tab tui.input.copy | 编辑、移动、删除、撤销、重做、换行和提交 |
| tui | M3.0.4-03 | M3.0 | tui.select.up tui.select.down tui.select.pageUp tui.select.pageDown tui.select.confirm tui.select.cancel | 列表选择、翻页、确认与取消 |

## 正文关键词与设置键

以下按上游注册的键名回查。`keyword` 的箭头左边为触发词，右边为设置后缀，`@` 后列出所需工具。工作流触发词和设置名拼法不同。按 `modes/magic-keywords.ts`、`session/magic-keywords.ts`、`session/agent-session.ts` 查正文边界、依赖工具和采纳时机。关键词与本轮 `+Nk` 预算分别测试。

M5 交付时按原号核对设置与实际消费者。M3.0.2-14 再逐个核对 `setting` 的来源和不同模式的有效性。表中只记录键名。后续功能在本阶段验授权和禁用边界，完整界面按落点排期。只读盘点不加载用户配置或未受信任的扩展。

| 类别 | M3.0 复验 | 落点 | 上游名称 | 观察或限制 |
| --- | --- | --- | --- | --- |
| keyword | M3.0.2-12 | M3.0 | ultrathink→ultrathink chillax→chillax | 正文命中、自动档、插话和本轮结束复原 |
| keyword | M3.0.2-12 | M6.1 | orchestrate→orchestrate@task workflowz→workflow@task+eval jevify→jevify@eval | 依赖缺失时不追加指示，不自动启用代理或工具 |
| setting | M3.0.2-14 | M5.3 | setupVersion autoResume | 首启状态及恢复入口 |
| setting | M3.0.3-03 | M3.0 | git.enabled git.childRepoDiscovery | 项目边界与子仓发现 |
| setting | M3.0.8-07 | M3.0 | theme.dark theme.light symbolPreset colorBlindMode composer.shape composer.tokenRate composer.providerIcon composer.bar | 沿用原生外观与输入栏层级 |
| setting | M3.0.3-07 | M5.3 | statusLine.preset statusLine.separator statusLine.contextLine statusLine.sessionAccent statusLine.transparent statusLine.compactThinkingLevel statusLine.showHookStatus statusLine.leftSegments statusLine.rightSegments | 还原有效模型和用量来源，区分终端布局 |
| setting | M3.0.3-07 | M5.3 | statusLine.segmentOptions | 还原有效模型和用量来源，区分终端布局 |
| setting | M3.0.4-07 | M3.0 | terminal.showImages images.evictionStep images.noAutoResize images.blockImages tui.maxInlineImageColumns tui.maxInlineImageRows tui.maxInlineImages | 图片呈现与能否发送分别判断 |
| setting | M3.0.8-03 | M3.0 | tui.resizeScrollback tui.screen tui.copyOnSelect tui.wheelLines tui.fullscreenMouse tui.exitTranscript tui.scrollbar terminal.showProgress terminal.programStatus | 按原生滚动与选择行为验收 |
| setting | M3.0.3-08 | M3.0 | tui.textSizing tui.colorfulMarkdown tui.renderMermaid tui.codeFrame tui.renderSvg tui.renderEmbeds tui.autoGraph | 绘制能力与实际提示协同 |
| setting | M3.0.8-07 | M5.3 | tui.reactions tui.codexResetFireworks tui.titleState tui.titlePrefix tui.titleSpinner tui.spinnerInterval tui.maxFps | 终端状态按原生反馈核对，性能另期验证 |
| setting | M3.0.8-03 | M3.0 | tui.showLinkUrl tui.hyperlinks tui.mouse tui.tight display.shimmer tui.motion | 链接、鼠标、动效和密度 |
| setting | M3.0.7-05 | M6.1 | display.pinnedAgents display.subagentLivePreview | 子代理未启用时不虚报活动 |
| setting | M3.0.8-02 | M3.0 | display.smoothStreaming display.toolActivity display.usage.enabled display.usage.items display.stepSummaries display.cacheMissMarker display.requestStatusDelaySeconds display.shellVisualization display.advisorCollapsedLines | 流式消息、折展、用量和进度 |
| setting | M3.0.8-02 | M3.0 | display.collapseCompacted | 流式消息、折展、用量和进度 |
| setting | M3.0.4-01 | M3.0 | showHardwareCursor tui.imeSafeCursor | 原生光标与输入法，真人候选仍单列 |
| setting | M3.0.4-18 | M3.0 | steeringMode followUpMode interruptMode btw.inject steeringTarget aside.holdLatest | 插话和侧问路由按实际会话状态投影 |
| setting | M3.0.4-01 | 排除 | tui.vimMode tui.vimModeDisplay tui.vimShowCommand tui.vimYankToClipboard tui.vimStartMode | 已排除 |
| setting | M3.0.7-05 | M6.3 | loop.mode loop.conditionTimeoutMs | 循环按授权，禁止后台自启动 |
| setting | M3.0.4-15 | M3.0 | composer.recallClearedDrafts doubleEscapeAction input.bareExitOnEmptySession input.confirmExit input.confirmClear input.confirmInterrupt input.bareSlashCommands input.continueShortcuts | 草稿、退出、中断、裸命令和继续动作 |
| setting | M3.0.6-02 | M4.3 | treeFilterMode | 树过滤不改变分支 |
| setting | M3.0.4-08 | M3.0 | autocompleteMaxVisible spelling.typoDetection spelling.autocomplete composer.predictions composer.predictionAlternatives composer.predictionTimeoutMs spelling.autocorrect emojiAutocomplete | 补全、纠错与预测同草稿绑定 |
| setting | M3.0.4-06 | M3.0 | paste.largeMenuThreshold paste.autoFileThreshold | 长粘贴按产品阈值验证 |
| setting | M3.0.2-14 | M5.1 | startup.quiet startup.modelScopeNotice startup.showSplash startup.setupWizard | 首启专用配置不改变工作区授权 |
| setting | M3.0.2-10 | M9.3 | startup.checkUpdate update.channel update.auto marketplace.autoUpdate startup.changelogMode | 未获授权不更新或下载 |
| setting | M3.0.2-12 | M3.0 | magicKeywords.enabled | 正文触发总开关 |
| setting | M3.0.5-08 | M8.2 | completion.notify error.notify ask.timeout ask.notify pty.notify | 通知、提问时限和外部终端受权限限制 |
| setting | M3.0.2-10 | M5.3 | recap.enabled recap.idleSeconds | 空闲时不擅自请求摘要 |
| setting | M3.0.2-12 | M3.0 | magicKeywords.ultrathink magicKeywords.chillax magicKeywords.orchestrate magicKeywords.workflow magicKeywords.jevify | 单项关闭及依赖工具缺失 |
| setting | M3.0.2-01 | M4.1 | session.worktreeScope | 工作树与会话归属 |
| setting | M3.0.5-10 | M8.1 | power.sleepPrevention | 保活不等同于整机电源控制 |
| setting | M3.0.7-05 | M6.3 | prewalk.enabled prewalk.from prewalk.into prewalk.auto prewalk.autoTarget prewalk.escalateTimeoutMs | 未启用预处理时无附加模型请求 |
| setting | M3.0.2-08 | M5.2 | providers.maxInFlightRequests images.describeForTextModels | 并发上限与纯文本模型的图片处理 |
| setting | M3.0.2-04 | M3.0 | defaultThinkingLevel | 区分未设、模型默认与用户选择 |
| setting | M3.0.8-02 | M3.0 | hideThinkingBlock expandThinkingBlocks proseOnlyThinking omitThinking thinkingProgressUpdates thinkingTitles externalThinking | 实际请求和可公开显示分开核对 |
| setting | M3.0.5-10 | M3.0 | model.loopGuard.enabled model.loopGuard.checkAssistantContent model.loopGuard.toolCallReminder model.toolCallLoopGuard.enabled model.toolCallLoopGuard.threshold model.toolCallLoopGuard.exemptTools | 防止重复执行和模型空转 |
| setting | M3.0.3-01 | M3.0 | inlineToolDescriptors includeModelInPrompt systemPromptTemplates includeWorkspaceTree skillful personality | 核对工具描述、系统模板和目录树 |
| setting | M3.0.2-07 | M5.2 | temperature topP topK minP presencePenalty repetitionPenalty textVerbosity tier.openai tier.anthropic | 采样和各角色使用的服务档位 |
| setting | M3.0.2-07 | M5.2 | tier.google tier.devin tier.subagent tier.advisor | 采样和各角色使用的服务档位 |
| setting | M3.0.2-11 | M3.0 | retry.enabled retry.maxRetries retry.baseDelayMs retry.maxDelayMs retry.waitForUsageReset retry.modelFallback retry.fallbackOn retry.rateLimitWalksChain retry.usageAwareFallback | 提供方重试和自动回退受当前授权限制 |
| setting | M3.0.2-11 | M3.0 | retry.usageReservePct retry.usageReservePolicy retry.fallbackChains retry.fallbackRevertPolicy providers.anthropic.serverSideFallback | 提供方重试和自动回退受当前授权限制 |
| setting | M3.0.2-10 | M5.2 | providers.anthropic.dumpRefusals providers.anthropic.cacheKeepalive providers.anthropic.slowMode providers.ollama-cloud.maxConcurrency providers.webSearchTimeoutSeconds providers.openaiExternalWebAccess providers.fireworksTier providers.tinyModelDevice providers.tinyModelDtype | 缓存、外部访问和设备占用单列 |
| setting | M3.0.2-05 | M3.0 | providers.autoThinkingMaxEffort | 自动推理档位上限 |
| setting | M3.0.2-11 | M5.2 | features.unexpectedStopDetection providers.kimiApiFormat providers.openaiWebsockets providers.openaiResponsesWebsockets providers.deltaTunnel providers.openaiLiveSteering providers.geminiStreamToolArguments providers.muse-code.storeResponses providers.antigravity-cli.conversationSweep | 协议、停止条件和流式能力 |
| setting | M3.0.2-11 | M5.2 | providers.openai-codex.daybreak | 协议、停止条件和流式能力 |
| setting | M3.0.2-10 | M5.2 | providers.cacheRetention providers.cacheWarming providers.cacheWarmingStrategy providers.cacheWarmingCompactPercent providers.cacheWarmingCompactTokens | 缓存保留与预热不得隐式外发 |
| setting | M3.0.2-11 | M5.2 | providers.streamFirstEventTimeoutSeconds providers.streamIdleTimeoutSeconds providers.openrouterVariant providers.fetch providers.webSearchProviderChoice providers.webKeyless | 超时、提供方选择和无凭据请求边界 |
| setting | M3.0.2-09 | M5.5 | codexResets.minBlockedMinutes codexResets.keepCredits codexResets.salvageHorizonHours codexResets.expirySalvage claudeResets.minBlockedMinutes claudeResets.keepCredits claudeResets.salvageHorizonHours | 额度和恢复动作仅在合成环境模拟 |
| setting | M3.0.2-05 | M3.0 | thinkingBudgets.minimal thinkingBudgets.low thinkingBudgets.medium thinkingBudgets.high thinkingBudgets.xhigh thinkingBudgets.max | 各档预算与提供方能力 |
| setting | M3.0.2-07 | M5.5 | session.warnCost session.maxCost | 会话用量提示和限额 |
| setting | M3.0.2-09 | M5.5 | codexResets.autoRedeem5h codexResets.autoRedeemWeekly claudeResets.autoRedeem5h claudeResets.autoRedeemWeekly claudeResets.autoRedeemFable | 不触发真实额度兑换 |
| setting | M3.0.7-05 | M5.2 | advisor.enabled advisor.syncBacklog advisor.immuneTurns advisor.continueSeverity advisor.reviewMode advisor.reviewInterval advisor.maxNotesPerUpdate advisor.evictStaleResults | 顾问模型的单独授权和作用域 |
| setting | M3.0.2-09 | M5.1 | auth.broker.url auth.broker.token auth.broker.extensions auth.gateway.extensions auth.encrypt auth.accountPolicies auth.unpausedProviders | 账号范围、凭据保护和插件边界 |
| setting | M3.0.2-03 | M5.2 | usage.refreshInterval enabledModels disabledProviders modelRoleStorage modelRoles judgment.attemptTimeoutMs modelPresets modelPreset modelTags | 模型过滤、轮换、角色和刷新 |
| setting | M3.0.2-03 | M5.2 | modelProviderOrder cycleOrder | 模型过滤、轮换、角色和刷新 |
| setting | M3.0.3-02 | M3.0 | workspace.additionalDirectories contextFiles.extra | 附加根与上下文文件分别授权 |
| setting | M3.0.3-04 | M3.0 | context.applyToolChangesImmediately contextPromotion.enabled | 变更生效轮次 |
| setting | M3.0.6-03 | M3.0 | extendedContext compaction.enabled compaction.experimentalContextManagement compaction.midTurnEnabled compaction.methodOrder compaction.thresholdPercent compaction.thresholdTokens compaction.modelThresholds compaction.modelThresholdsEnabled | 触发阈值、模型能力及轮中压缩 |
| setting | M3.0.6-04 | M4.5 | compaction.handoffSaveToDisk compaction.handoffTimeoutSeconds compaction.remoteStreamingV2Enabled compaction.asyncEnabled compaction.reserveTokens compaction.summaryMaxTokens compaction.keepRecentTokens compaction.autoContinue compaction.remoteEndpoint | 交接、远端压缩、输出保留与恢复 |
| setting | M3.0.6-04 | M4.5 | compaction.v2RetainedMessageBudget | 交接、远端压缩、输出保留与恢复 |
| setting | M3.0.6-05 | M4.5 | compaction.idleEnabled compaction.idleMethodOrder compaction.idleThresholdTokens compaction.idleTimeoutSeconds compaction.supersedeReads compaction.dropUseless compaction.spotlightTargetTokens snapcompact.systemPrompt snapcompact.toolResults | 闲置、裁剪及工具结果保留 |
| setting | M3.0.5-01 | M3.0 | tools.textToolCallModels tools.textToolCalls tools.format | 声明格式与工具方言 |
| setting | M3.0.6-05 | M4.5 | snapcompact.shape | 上下文裁剪方式 |
| setting | M3.0.6-02 | M4.3 | branchSummary.enabled branchSummary.reserveTokens | 分支摘要与预算 |
| setting | M3.0.7-03 | M4.6 | memory.backend | 实际使用的记忆后端 |
| setting | M3.0.7-03 | M4.6 | memories.enabled memories.maxRolloutsPerStartup memories.maxRolloutAgeDays memories.minRolloutIdleHours memories.threadScanLimit memories.maxRawMemoriesForGlobal memories.stage1Concurrency memories.stage1LeaseSeconds memories.stage1RetryDelaySeconds | 记忆学习、过期、租约与注入上限 |
| setting | M3.0.7-03 | M4.6 | memories.phase2LeaseSeconds memories.phase2RetryDelaySeconds memories.phase2HeartbeatSeconds memories.rolloutPayloadPercent memories.phase1InputTokenLimit memories.fallbackTokenLimit memories.summaryInjectionTokenLimit | 记忆学习、过期、租约与注入上限 |
| setting | M3.0.7-05 | M6.3 | sharpshooter.model sharpshooter.minPromptLength sharpshooter.intervalMinutes sharpshooter.injectionTokenLimit | 监督任务不得另起越权请求 |
| setting | M3.0.7-01 | M7.3 | autolearn.enabled autolearn.autoContinue autolearn.minToolCalls autolearn.maxTurns | 未经授权不自动学习 |
| setting | M3.0.7-03 | M4.6 | mnemopi.dbPath mnemopi.bank mnemopi.scoping mnemopi.embeddingVariant mnemopi.autoRecall mnemopi.recallRelevance mnemopi.autoRetain mnemopi.polyphonicRecall mnemopi.enhancedRecall | 本地记忆的存储、召回和模型权限 |
| setting | M3.0.7-03 | M4.6 | mnemopi.proactiveLinking mnemopi.noEmbeddings mnemopi.embeddingModel mnemopi.embeddingApiUrl mnemopi.embeddingApiKey mnemopi.embeddingQueryPrefix mnemopi.embeddingInputType mnemopi.denseMinCosine mnemopi.llmMode | 本地记忆的存储、召回和模型权限 |
| setting | M3.0.7-03 | M4.6 | mnemopi.llmBaseUrl mnemopi.llmApiKey mnemopi.llmModel mnemopi.retainEveryNTurns mnemopi.recallLimit mnemopi.recallContextTurns mnemopi.recallMaxQueryChars mnemopi.injectionTokenLimit mnemopi.debug | 本地记忆的存储、召回和模型权限 |
| setting | M3.0.7-03 | M4.6 | hindsight.apiUrl hindsight.apiToken hindsight.bankId hindsight.bankIdPrefix hindsight.scoping hindsight.globalScope hindsight.bankMission hindsight.retainMission hindsight.autoRecall | 外部记忆仅用受控回环 |
| setting | M3.0.7-03 | M4.6 | hindsight.autoRetain hindsight.retainMode hindsight.retainEveryNTurns hindsight.retainOverlapTurns hindsight.retainContext hindsight.conversationTags hindsight.recallBudget hindsight.recallMaxTokens hindsight.recallContextTurns | 外部记忆仅用受控回环 |
| setting | M3.0.7-03 | M4.6 | hindsight.recallMaxQueryChars hindsight.recallTypes hindsight.debug hindsight.requestTimeoutMs hindsight.reflectTimeoutMs hindsight.recallTimeoutMs hindsight.retainTimeoutMs hindsight.mentalModelsEnabled hindsight.mentalModelAutoSeed | 外部记忆仅用受控回环 |
| setting | M3.0.7-03 | M4.6 | hindsight.mentalModelMaxTokens hindsight.mentalModelMaxRenderChars | 外部记忆仅用受控回环 |
| setting | M3.0.3-05 | M4.6 | ttsr.enabled ttsr.judge ttsr.contextMode ttsr.interruptMode ttsr.repeatMode ttsr.repeatGap ttsr.builtinRules ttsr.disabledRules | 规则开关、触发方式、重复间隔与禁用 |
| setting | M3.0.5-02 | M3.0 | edit.mode edit.magic.model edit.modelVariants edit.fuzzyMatch edit.fuzzyThreshold edit.streamingAbort edit.recoverInlineEdits edit.blockAutoGenerated edit.enforceSeenLines | 编辑方式、冲突、失败修复及读取先决条件 |
| setting | M3.0.5-02 | M3.0 | edit.blackbox.enabled edit.autoRepair.enabled | 编辑方式、冲突、失败修复及读取先决条件 |
| setting | M3.0.5-07 | M3.2 | tools.artifactSpillThreshold tools.artifactTailBytes tools.artifactHeadBytes tools.outputMaxColumns tools.artifactTailLines tools.artifactMaxBytes | 过长输出与外置资源 |
| setting | M3.0.5-02 | M3.0 | readLineNumbers read.defaultLimit read.renderMarkdown read.summarize.enabled read.summarize.prose read.summarize.minBodyLines read.summarize.minCommentLines read.summarize.minTotalLines read.summarize.unfoldUntil | 实际读取段、摘要及展开 |
| setting | M3.0.5-02 | M3.0 | read.summarize.unfoldLimit read.toolResultPreview | 实际读取段、摘要及展开 |
| setting | M3.0.5-05 | M3.3 | tools.approval tools.approvalMode tools.approvalKeys tools.restrictedFolders toolInterceptor.enabled toolInterceptor.rules | 工具审批、目录限制与拦截器 |
| setting | M3.0.7-05 | M6.2 | todo.enabled todo.reminders todo.remindersMax todo.midRunNudges todo.eager todo.backend tasks.todoClearDelay | 任务提醒与待办状态 |
| setting | M3.0.5-09 | M3.0 | glob.enabled grep.enabled grep.contextBefore grep.contextAfter astGrep.enabled astEdit.enabled find.verifyModel find.enabled act.enabled | 搜索、上下文行与命中校验 |
| setting | M3.0.5-09 | M3.0 | find.hitThreshold find.timeoutMs | 搜索、上下文行与命中校验 |
| setting | M3.0.7-05 | M6.2 | debug.enabled launch.enabled launch.persist launch.ownerNotifications | 服务启动、持有与进度通知 |
| setting | M3.0.7-07 | M8.1 | speechgen.enabled generate_image.enabled computer.enabled ratchet.enabled archive.enabled commit.enabled computer.display computer.maxWidth computer.maxHeight | 媒体和本机控制能力禁用时零副作用 |
| setting | M3.0.7-07 | M8.1 | tools.agentCursorStyle computer.agentCursor computer.takeover | 媒体和本机控制能力禁用时零副作用 |
| setting | M3.0.2-08 | M5.2 | images.questionTimeoutMs images.questionRouting | 图像问题路由和超时 |
| setting | M3.0.6-02 | M4.3 | checkpoint.enabled | 检查点是否可用 |
| setting | M3.0.5-12 | M3.1 | fetch.enabled vault.enabled github.enabled gitlab.enabled github.cache.enabled github.cache.softTtlSec github.cache.hardTtlSec web_search.enabled security.enabled | 外部工具、凭据和缓存均受域限制 |
| setting | M3.0.5-08 | M3.4 | ask.enabled | 结构化提问可用性 |
| setting | M3.0.5-10 | M3.0 | tools.intentTracing tools.abortOnFabricatedResult tools.maxTimeout | 伪造结果、超时与执行终态 |
| setting | M3.0.7-05 | M6.2 | async.maxJobs async.printWake async.widgets wait.idleTimeout | 后台等待、唤醒与任务数 |
| setting | M3.0.5-12 | M3.0 | tools.commands tools.commandDocs tools.commandInline tools.commandNotices | 工具命令挂载、内联和通知 |
| setting | M3.0.7-07 | M8.5 | dev.autoqa dev.autoqaPush.endpoint dev.autoqaPush.token dev.autoqaConsent | 禁止自动采集或外发诊断 |
| setting | M3.0.7-07 | M8.1 | ssh.multiplexing | 不启用真实远程连接 |
| setting | M3.0.5-09 | M3.0 | lsp.enabled lsp.lazy lsp.shared lsp.projectConfig lsp.localBinaries lsp.workspaceDiagnostics lsp.formatOnWrite lsp.diagnosticsOnWrite lsp.diagnosticsOnEdit | 语言服务依赖、延迟发现、诊断与退出 |
| setting | M3.0.5-09 | M3.0 | lsp.diagnosticsDeduplicate lsp.requestTimeout | 语言服务依赖、延迟发现、诊断与退出 |
| setting | M3.0.5-05 | M3.3 | shellPath shellCommandPrefix bash.enabled bash.allowCompoundCommands bash.gitGuard bash.patterns bash.allowedEnvVars bashInterceptor.enabled bashInterceptor.patterns | 环境、命令解释、审批与输出边界 |
| setting | M3.0.5-05 | M3.3 | bash.direnv bash.direnvLoadTimeoutMs shellMinimizer.enabled shellMinimizer.settingsPath shellMinimizer.only shellMinimizer.except shellMinimizer.maxCaptureBytes shellMinimizer.sourceOutlineLevel shellMinimizer.legacyFilters | 环境、命令解释、审批与输出边界 |
| setting | M3.0.5-12 | M3.1 | eval.py eval.js eval.autoProvision eval.tools.enabled eval.workpool.freshAgents eval.envPassthrough.names eval.envPassthrough.prefixes python.kernelMode python.interpreter | 脚本工具不可隐式安装或继承环境 |
| setting | M3.0.7-05 | M6.1 | task.isolation.enabled isolation.backend worktree.clone worktree.cleanSource worktree.onStart worktree.onExit task.isolation.apply ovnfs.path task.isolation.merge | 隔离、并发、委派、预算与收尾归属 |
| setting | M3.0.7-05 | M6.1 | task.isolation.commits worktree.base task.eager task.autoParallel task.batch task.steps task.structured task.speculativeLaunch task.enableEffort | 隔离、并发、委派、预算与收尾归属 |
| setting | M3.0.7-05 | M6.1 | task.perCallModel task.perCallModelAllow task.maxConcurrency task.workerThreads task.enableLsp task.crossInstance task.peerMessaging task.maxRecursionDepth task.maxRuntimeMs | 隔离、并发、委派、预算与收尾归属 |
| setting | M3.0.7-05 | M6.1 | task.pendingJobs task.completionProbe task.agentIdleTtlMs task.maxIdleAgents task.softRequestBudget task.agentSoftRequestBudget task.softRequestBudgetNotice task.maxEffort task.capEffortAtParent | 隔离、并发、委派、预算与收尾归属 |
| setting | M3.0.7-05 | M6.1 | task.maxEffortByModel task.disabledAgents task.agentModelOverrides task.agentServiceTierOverrides task.agentCompactionThresholdOverrides task.agentCacheRetentionOverrides task.agentSpotlightOverrides task.promptCacheFanout task.agentAccountPools | 隔离、并发、委派、预算与收尾归属 |
| setting | M3.0.7-05 | M6.1 | task.agentPrewalk task.agentMcp task.agentPrewalkAuto task.agentAdvisor task.prewalk task.showResolvedModelBadge | 隔离、并发、委派、预算与收尾归属 |
| setting | M3.0.5-13 | M3.5 | plan.enabled plan.defaultOnStartup plan.autosave plan.autosaveDir | 计划持久化与执行授权分离 |
| setting | M3.0.7-05 | M6.3 | goal.enabled goal.statusInFooter goal.continuationModes | 目标及自动继续限于已授权范围 |
| setting | M3.0.2-10 | M4.2 | title.icons title.generator title.refreshOnReplan title.refreshAfterPrompts | 标题生成时机与请求计数 |
| setting | M3.0.7-02 | M7.3 | extensions disabledExtensions enabledExtensions skills.registryUrl skills.enabled skills.enableSkillCommands skills.enableClaudeProject skills.enablePiUser skills.enablePiProject | 发现来源、隔离、钩子和插件生效 |
| setting | M3.0.7-02 | M7.3 | skills.enableAgentsUser skills.enableAgentsProject skills.customDirectories skills.ignoredSkills skills.manualSkills skills.includeSkills commands.enableClaudeProject commands.enableOpencodeProject extensionHandlers.toolCallTimeoutMs | 发现来源、隔离、钩子和插件生效 |
| setting | M3.0.7-02 | M7.3 | extensionHandlers.modeControl extensionRenderers.assistantText extensionRenderers.transcriptPresenters plugins.doctor.loadExtensions | 发现来源、隔离、钩子和插件生效 |
| setting | M3.0.5-12 | M3.1 | exa.enabled exa.searchMode exa.searchDelayMs searxng.endpoint searxng.token searxng.basicUsername searxng.basicPassword searxng.categories searxng.engines | 搜索提供方只使用隔离夹具 |
| setting | M3.0.5-12 | M3.1 | searxng.language searxng.safesearch | 搜索提供方只使用隔离夹具 |
| setting | M3.0.7-07 | M8.1 | browser.enabled browser.cdpUrl browser.relay browser.relayUrl browser.relayBrowser browser.headless browser.cmux browser.tern browser.webkit | 不连接外部浏览器或共享用户数据 |
| setting | M3.0.7-07 | M8.1 | browser.webkitPath browser.freezeOnTurnEnd browser.idleCloseSec browser.screenshotDir | 不连接外部浏览器或共享用户数据 |
| setting | M3.0.5-12 | M3.1 | disassembler.backend disassembler.maxOpen disassembler.idleCloseSec | 未开放的本地分析工具不加载 |
| setting | M3.0.5-12 | M3.1 | ida.python ida.installDir | 未开放的本地分析工具不加载 |
| setting | M3.0.5-12 | M3.1 | ghidra.installDir ghidra.python | 未开放的本地分析工具不加载 |
| setting | M3.0.5-12 | M3.1 | binja.installDir binja.python | 未开放的本地分析工具不加载 |
| setting | M3.0.7-04 | M7.4 | mcp.enableProjectConfig mcp.allowedServers mcp.acpServers mcp.startupTimeoutMs mcp.shared mcp.idleStopMinutes mcp.evalNamespaces mcp.namespaceThreshold mcp.builtinTransforms | 受权发现、别名、回调、通知与释放 |
| setting | M3.0.7-04 | M7.4 | mcp.renderMarkdownResults mcp.notifications mcp.notificationDebounceMs | 受权发现、别名、回调、通知与释放 |
| setting | M3.0.5-07 | M3.2 | images.urls.enabled images.urls.backends images.urls.options images.urls.credentials images.urls.command images.urls.publicBaseUrl images.urls.ttlHours images.urls.bindHost images.urls.sshTarget | 资源外置不自动上传或公开共享 |
| setting | M3.0.5-07 | M3.2 | images.urls.sshRemotePort | 资源外置不自动上传或公开共享 |
| setting | M3.0.4-05 | M5.4 | secrets.enabled | 合成别名的绑定与有效期 |
| setting | M3.0.7-07 | M8.3 | tts.localVoice tts.localSpeed speech.enabled speech.cloud speech.mode speech.enhanced speech.voice speech.speed | 合成语音不得随会话自动启用 |
| setting | M3.0.7-07 | M8.3 | stt.enabled stt.language stt.submitTrigger | 未获授权不监听麦克风 |
| setting | M3.0.7-07 | M8.3 | live.provider live.model live.voice live.inputDevice live.outputDevice live.echoCancellation live.noiseSuppression live.autoGain live.endpoint | 实时对话独立于文本凭据和设备许可 |
| setting | M3.0.7-07 | M8.3 | live.apiKey live.sleepPrevention live.idleStopMinutes | 实时对话独立于文本凭据和设备许可 |
| setting | M3.0.7-06 | M6.5 | collab.relayUrl collab.webUrl collab.displayName collab.autoStart | 禁止自动加入或建立连接 |
| setting | M3.0.7-07 | M4.6 | share.serverUrl share.store share.redactSecrets | 禁用分享时不得外发 |
| setting | M3.0.7-07 | M8.4 | stream.serverUrl stream.redactPatterns | 直播和录制不默认运行 |
| setting | M3.0.5-12 | M7.1 | commit.mapReduceEnabled commit.mapReduceThreshold commit.mapBatchTokenBudget commit.cacheEnabled commit.cacheTtlDays commit.changelogMaxDiffChars | 无授权不执行提交 |
| setting | M3.0.6-06 | M4.6 | gc.blobs gc.archive gc.wal gc.coldArchiveAfterDays gc.retainNewestGlobal gc.retainNewestPerCwd gc.stale gc.staleRetainNewest gc.staleRetainDays | 冷读与回收分离，不修改历史 |
| setting | M3.0.6-06 | M4.6 | gc.compress gc.compressAfterDays gc.strip gc.stripAfterDays gc.autoCompress | 冷读与回收分离，不修改历史 |
| setting | M3.0.7-07 | M8.5 | telemetry.otlpExportEnabled | 统计禁用不产生外发 |
| setting | M3.0.2-10 | M8.5 | spotlight.experiment.enabled spotlight.experiment.find spotlight.experiment.holdout spotlight.experiment.scoreFree spotlight.experiment.tools spotlight.url spotlight.model spotlight.thinking spotlight.timeoutMs | 额外模型与实验分流不默认启用 |
| setting | M3.0.7-07 | M8.5 | dev.perfSampling | 不启动性能采样 |
| setting | M3.0.2-10 | M5.2 | models.noJudge models.noSpotlight models.offline | 离线与辅助模型策略 |
