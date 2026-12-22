# 设置、模型与账号的可行性清单

[总方案](README.md) · [RPC 对照](archive/19.8.2/rpc.md) · [桌面交互](interaction.md)

以 [19.8.9 设置宿主](https://github.com/can1357/oh-my-pi/blob/c6884ae630a67e6ab7d59ebdab70db0f51e171da/packages/coding-agent/src/config/settings-ui.ts)的实际返回为准。在隔离配置下读取 `orderedSettings()` 与 `createSettingsHost().entries` 的元数据。前者 721 个设置，后者 548 个不同路径，分布在 10 个页签。其中 66 项有可见性条件，4 项标识为凭据。数量包括受条件限制的行，不能用一张截图枚举。末尾另列 173 个无通用设置行的路径，涵盖其他面板和配置文件使用的项。扩展安装后的插件页按运行时注册处理。

## 交互如何复用

| 操作 | 现有基础 | 要扩展的 OMP 能力 | 桌面必须承担的工作与验收 |
|---|---|---|---|
| 打开设置、查找、按分组浏览 | `config/settings-defs.ts` 的页序、`config/all-settings.ts` 的域序、`config/settings-ui.ts` 的运行条件 | **改**，RPC 未提供完整设置列表。用原宿主列出路径、类型、可选值、来源、有效值、条件和可写范围。条件函数在 OMP 端求值，图形和平台事实由宿主报告 | 按原顺序显示中文标签，搜索、焦点和滚动属桌面。切换父项后子项显隐须与同环境 TUI 相同 |
| 开关、枚举、子菜单、文本、数字、多选、限额 | `ui/overlays/settings/settings.tsx` 的分支和 `provider-limits.tsx` | **改**，按原 `set/unset`、限制校验和层叠配置回读，分别回传保存值和当前有效值。不要序列化回调 | 编辑、校验反馈、撤销预览、确认重置。覆盖清空与恢复默认、被项目覆盖、文件只读、外部更新 |
| 主题、状态栏、输入框形状、图像协议、压缩预览 | `SelectorController.showSettingsSelector`、`listThemes`、`statusLinePreview`、`snapcompact-shape-preview.tsx` | **改**，提供可选主题、解析结果、状态栏事实和预览样例。`RpcExtensionUIContext.getAllThemes` 当前返回空 | **桌**，用实际窗口宽度预览，取消恢复。终端专属项在适用后端生效，不能谎称图形界面支持终端控制符 |
| 运行时选项、立即应用 | `availableThinkingLevels`、`liveDeviceSettingOptions`、`#todoBackendOptions`、`handleSettingChange` | **改**，加载延迟扩展后枚举，变更思考等级、同步 Todo 后端、重新解析能力，保持原生作用域 | 区分当前会话、全局和下次启动。切换后回读并重开验证 |
| 插件、钩子、技能、服务发现 | `createPluginSettingsHost`、`createPluginSettingsPage`，TUI 清缓存并刷新技能及命令 | **改**，沿用插件设置模式、启停、项目与用户范围、变更通知。重新发现后再发新命令表 | 动态菜单，不缓存已卸载的操作。对比启用、卸载、加载失败、无设置四种结果 |
| 涉及密钥或程序请求修改配置 | `setting.isCredential`、`internal-urls/cfg-protocol.ts`、`InteractiveMode.#promptCfgChange` | **改**，对凭据只公开已设置及来源，写入与清除走原存储，禁止从环境回填。`settingsApproval` 在原 CLI 仅交互模式启用 | 受信任的输入控件、差异确认和取消。确认前不写入，拒绝不降级为直接写文件 |

## 模型、认证和额度另有交互

| 功能 | 原生可用部分 | 完整对齐的缺口与测试 |
|---|---|---|
| 临时切模、轮换、思考强度、速度 | **直**，`get_model_picker`、`get_available_models`、`set_model`、`cycle_model`、思考与快慢命令 | **桌**渲染可用范围与实际生效值。**改**，补齐焦点子代理定向切模，遵循 `selector-controller.ts` 的主会话速度限制与延迟维护。换小窗口模型后验证下一轮 |
| 模型中心、浏览器、角色和预设 | **直**，Picker、可携带角色的 `set_model`，部分带参命令见[命令册](archive/19.8.2/commands.md) | **改**，复用 `model-hub-state.ts`、`model-browser-state.ts`、`config/model-roles.ts`。返回启用/隐藏、排序、筛选、能力、上下文、供应商、模型标签、角色绑定、主辅模型、预设、降级链和持久作用域。核对临时选择不改默认、重开角色仍在 |
| 初次登录、选供应商、配置自定义端点、手工密钥、移除 | **直**，可启动的会话内有 `get_login_providers`、`login`、`get_logout_accounts`、`logout`。登录可用的 OAuth 交互取决于提供方 | **改**，无可用模型时 CLI 可能在 ready 前退出。需要允许只进设置的同版原生入口，复用 `ui/setup`、`config/models-config.ts`、发现与验证逻辑。RPC `login` 拒绝 secret 型提供方追问。`logout` 省略动作，按 `slash-commands/helpers/logout.ts:150–170` 默认 `disconnect`，支持时会撤销上游授权。须补 `sign-out-local`，桌面不得混用两种确认。**桌**处理受信任浏览器和密钥表单，验证全新目录、取消、回调丢失、重复账号 |
| 账号选择、会话固定、解绑、刷新、授权重置、余额 | **直**，`get_state.usageLimit`、`get_session_stats` 与部分文本命令各自只覆盖一部分 | **改**，`session-account-selector`、`reset-usage-selector`、`usage-dashboard` 和 `usage-row` 输出去敏账号、周期、订阅、热力图、完整报告、重置资格和操作结果。固定与撤销由 OMP 决定。**桌**显示单位、时区与状态。测同名多账号、被暂停、优先级回落和不可重置 |
| 统计、年度回顾、实时服务、顾问配置 | **直**，部分 `/usage`、`/stats`、`/advisor` 文字输出 | **改**，复用原数据集、筛选、回顾资格与卡片进度、顾问选择和设置更新。**桌**播放、查看、复制、暂停和退出。不能把打开统计网页算成原生面板对齐 |
| 配置来源、实时刷新、恢复 | 配置域原生发现与文件监控，CLI `--profile`、`--config`、`--model` | **改**，向 UI 发脱敏有效快照与失败结果。**桌**只保留未提交编辑。用用户层、项目层、运行时覆盖、恢复默认、跨窗口更改核对读写层级 |

## 十个页签逐项盘点

归入 [M5.3](acceptance.md#m5-模型与运行配置)。M5.4 另查下方 173 个专用路径。粘贴运行效果在 M2 验证，设置变更与重启回读在 M5 验证。

下面每行是一个原生设置路径，列内“直”仅说明局部命令可以直接使用。“改”均指完整的设置发现、写入、重置与回读还需 OMP 提供接口。对于显示项，桌面实现效果并保留 TUI 偏好可往返。对于会影响模型、工具、执行和存储的项，生效由 OMP 决定。列为“协议默认”的项应按 `main.ts:applyProtocolDefaults` 复核，配置来源有明确值时仍要尊重。不要为了追求对齐全局改写用户配置。


### 外观（64 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `theme.dark` | string | — | 改设置读写，桌端呈现 |
| `theme.light` | string | — | 改设置读写，桌端呈现 |
| `symbolPreset` | enum | — | 改设置读写，桌端呈现 |
| `colorBlindMode` | boolean | — | 改设置读写，桌端呈现 |
| `composer.shape` | string | — | 改设置读写，桌端呈现 |
| `composer.tokenRate` | boolean | — | 改设置读写，桌端呈现 |
| `composer.providerIcon` | boolean | — | 改设置读写，桌端呈现 |
| `composer.bar` | array | — | 改设置读写，桌端呈现 |
| `statusLine.preset` | enum | — | 改设置读写，桌端呈现 |
| `statusLine.separator` | enum | — | 改设置读写，桌端呈现 |
| `statusLine.contextLine` | enum | — | 改设置读写，桌端呈现 |
| `statusLine.sessionAccent` | boolean | — | 改设置读写，桌端呈现 |
| `statusLine.transparent` | boolean | — | 改设置读写，桌端呈现 |
| `statusLine.compactThinkingLevel` | boolean | — | 改设置读写，桌端呈现 |
| `statusLine.showHookStatus` | boolean | — | 改设置读写，桌端呈现 |
| `terminal.showImages` | boolean | hasImageProtocol | 改设置读写，桌端呈现 |
| `images.evictionStep` | number | — | 改设置读写，桌端呈现 |
| `images.noAutoResize` | boolean | — | 改设置读写，桌端呈现 |
| `images.blockImages` | boolean | — | 改设置读写，桌端呈现 |
| `tui.resizeScrollback` | enum | — | 改设置读写，桌端呈现 |
| `tui.screen` | enum | — | 改设置读写，桌端呈现 |
| `tui.copyOnSelect` | boolean | — | 改设置读写，桌端呈现 |
| `tui.wheelLines` | number | — | 改设置读写，桌端呈现 |
| `tui.fullscreenMouse` | boolean | — | 改设置读写，桌端呈现 |
| `tui.exitTranscript` | boolean | — | 改设置读写，桌端呈现 |
| `tui.scrollbar` | boolean | — | 改设置读写，桌端呈现 |
| `terminal.showProgress` | boolean | — | 改设置读写，桌端呈现 |
| `terminal.programStatus` | boolean | — | 改设置读写，桌端呈现 |
| `tui.textSizing` | boolean | — | 改设置读写，桌端呈现 |
| `tui.colorfulMarkdown` | boolean | — | 改设置读写，桌端呈现 |
| `tui.renderMermaid` | boolean | — | 改设置读写，桌端呈现 |
| `tui.codeFrame` | boolean | — | 改设置读写，桌端呈现 |
| `tui.renderSvg` | boolean | — | 改设置读写，桌端呈现 |
| `tui.renderEmbeds` | boolean | — | 改设置读写，桌端呈现 |
| `tui.autoGraph` | enum | — | 改设置读写，桌端呈现 |
| `tui.reactions` | boolean | — | 改设置读写，桌端呈现 |
| `tui.codexResetFireworks` | boolean | — | 改设置读写，桌端呈现 |
| `tui.titleState` | boolean | — | 改设置读写，桌端呈现 |
| `tui.titlePrefix` | string | — | 改设置读写，桌端呈现 |
| `tui.titleSpinner` | enum | — | 改设置读写，桌端呈现 |
| `tui.spinnerInterval` | number | — | 改设置读写，桌端呈现 |
| `tui.maxFps` | number | — | 改设置读写，桌端呈现 |
| `tui.showLinkUrl` | boolean | — | 改设置读写，桌端呈现 |
| `tui.hyperlinks` | enum | — | 改设置读写，桌端呈现 |
| `tui.mouse` | boolean | — | 改设置读写，桌端呈现 |
| `tui.tight` | boolean | — | 改设置读写，桌端呈现 |
| `display.shimmer` | enum | — | 改设置读写，桌端呈现 |
| `tui.motion` | enum | — | 改设置读写，桌端呈现 |
| `display.pinnedAgents` | enum | — | 改设置读写，桌端呈现 |
| `display.subagentLivePreview` | boolean | — | 改设置读写，桌端呈现 |
| `display.smoothStreaming` | boolean | — | 改设置读写，桌端呈现 |
| `display.toolActivity` | enum | — | 改设置读写，桌端呈现 |
| `display.usage.enabled` | boolean | — | 改设置读写，桌端呈现 |
| `display.usage.items` | array | usageLinesShown | 改设置读写，桌端呈现 |
| `display.stepSummaries` | boolean | requestUsageShown | 改设置读写，桌端呈现 |
| `display.cacheMissMarker` | boolean | — | 改设置读写，桌端呈现 |
| `display.requestStatusDelaySeconds` | number | — | 无进展时显示请求说明的延迟，默认 60 秒 |
| `display.shellVisualization` | boolean | — | 改设置读写，桌端呈现 |
| `display.advisorCollapsedLines` | number | — | 改设置读写，桌端呈现 |
| `display.collapseCompacted` | boolean | — | 改设置读写，桌端呈现 |
| `showHardwareCursor` | boolean | — | 改设置读写，桌端呈现 |
| `tui.imeSafeCursor` | boolean | — | 改设置读写，桌端呈现 |
| `task.showResolvedModelBadge` | boolean | — | 改设置读写，桌端呈现 |
| `title.icons` | enum | — | 改设置读写，桌端呈现 |

### 模型（70 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `modelRoleStorage` | enum | — | 改设置读写，原生生效 |
| `prewalk.enabled` | boolean | — | 改设置读写，原生生效 |
| `prewalk.from` | string | — | 改设置读写，原生生效 |
| `prewalk.into` | string | — | 改设置读写，原生生效 |
| `prewalk.auto` | enum | — | 改设置读写，原生生效 |
| `prewalk.autoTarget` | string | — | 改设置读写，原生生效 |
| `prewalk.escalateTimeoutMs` | number | — | 改设置读写，原生生效 |
| `images.describeForTextModels` | boolean | — | 改设置读写，原生生效 |
| `defaultThinkingLevel` | enum | — | 直 `set_thinking_level` 控制运行态，改设置读写，原生生效 |
| `hideThinkingBlock` | boolean | — | 改设置读写，桌端呈现 |
| `expandThinkingBlocks` | boolean | nativeRendering | 改设置读写，桌端呈现 |
| `proseOnlyThinking` | boolean | — | 改设置读写，原生生效 |
| `omitThinking` | boolean | — | 改设置读写，原生生效 |
| `thinkingProgressUpdates` | boolean | — | 改设置读写，原生生效 |
| `externalThinking` | boolean | — | 改设置读写，原生生效 |
| `model.loopGuard.enabled` | boolean | — | 改设置读写，原生生效 |
| `model.loopGuard.checkAssistantContent` | boolean | — | 改设置读写，原生生效 |
| `model.loopGuard.toolCallReminder` | boolean | — | 改设置读写，原生生效 |
| `model.toolCallLoopGuard.enabled` | boolean | — | 改设置读写，原生生效 |
| `model.toolCallLoopGuard.threshold` | number | — | 改设置读写，原生生效 |
| `model.toolCallLoopGuard.exemptTools` | array | — | 改设置读写，原生生效 |
| `inlineToolDescriptors` | enum | — | 改设置读写，原生生效 |
| `includeModelInPrompt` | boolean | — | 改设置读写，原生生效 |
| `includeWorkspaceTree` | boolean | — | 改设置读写，原生生效 |
| `skillful` | boolean | — | 改设置读写，原生生效 |
| `personality` | enum | — | 改设置读写，原生生效 |
| `temperature` | number | — | 改设置读写，原生生效 |
| `topP` | number | — | 改设置读写，原生生效 |
| `topK` | number | — | 改设置读写，原生生效 |
| `minP` | number | — | 改设置读写，原生生效 |
| `presencePenalty` | number | — | 改设置读写，原生生效 |
| `repetitionPenalty` | number | — | 改设置读写，原生生效 |
| `textVerbosity` | enum | — | 改设置读写，原生生效 |
| `tier.openai` | enum | — | 改设置读写，原生生效 |
| `tier.anthropic` | enum | — | 改设置读写，原生生效 |
| `tier.google` | enum | — | 改设置读写，原生生效 |
| `tier.devin` | enum | — | 改设置读写，原生生效 |
| `tier.subagent` | enum | — | 改设置读写，原生生效 |
| `tier.advisor` | enum | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `retry.maxRetries` | number | — | 改设置读写，原生生效 |
| `retry.maxDelayMs` | number | — | 改设置读写，原生生效 |
| `retry.waitForUsageReset` | boolean | — | 改设置读写，原生生效 |
| `retry.modelFallback` | boolean | — | 改设置读写，原生生效 |
| `retry.fallbackOn` | enum | — | 改设置读写，原生生效 |
| `retry.rateLimitWalksChain` | boolean | — | 改设置读写，原生生效 |
| `retry.usageAwareFallback` | boolean | — | 改设置读写，原生生效 |
| `retry.usageReservePct` | number | usageAwareFallbackEnabled | 改设置读写，原生生效 |
| `retry.usageReservePolicy` | enum | usageAwareFallbackEnabled | 改设置读写，原生生效 |
| `retry.fallbackChains` | record | — | 改设置读写，原生生效 |
| `retry.fallbackRevertPolicy` | enum | — | 改设置读写，原生生效 |
| `providers.anthropic.serverSideFallback` | boolean | — | 改设置读写，原生生效 |
| `providers.anthropic.cacheKeepalive` | boolean | — | 改设置读写，原生生效 |
| `providers.autoThinkingMaxEffort` | enum | autoThinkingActive | 改设置读写，原生生效 |
| `advisor.enabled` | boolean | — | 改设置读写，原生生效，协议默认 |
| `advisor.syncBacklog` | enum | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `advisor.immuneTurns` | number | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `advisor.continueSeverity` | enum | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `advisor.reviewMode` | enum | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `advisor.reviewInterval` | number | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `advisor.maxNotesPerUpdate` | number | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `advisor.evictStaleResults` | boolean | advisorEnabled | 改设置读写，原生生效，协议默认 |
| `images.urls.enabled` | boolean | — | 改设置读写，原生生效 |
| `images.urls.backends` | array | — | 改设置读写，原生生效 |
| `images.urls.command` | string | — | 改设置读写，原生生效 |
| `images.urls.publicBaseUrl` | string | — | 改设置读写，原生生效 |
| `images.urls.ttlHours` | number | — | 改设置读写，原生生效 |
| `images.urls.bindHost` | string | — | 改设置读写，原生生效 |
| `images.urls.sshTarget` | string | — | 改设置读写，原生生效 |
| `images.urls.sshRemotePort` | number | — | 改设置读写，原生生效 |
| `thinkingTitles` | boolean | — | 改设置读写，原生生效 |

### 交互（76 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `autoResume` | boolean | — | 改设置读写，原生生效 |
| `git.enabled` | boolean | — | 改设置读写，原生生效 |
| `git.childRepoDiscovery` | boolean | — | 改设置读写，原生生效 |
| `steeringMode` | enum | — | 直 `set_steering_mode` 控制运行态，改设置读写，原生生效 |
| `followUpMode` | enum | — | 直 `set_follow_up_mode` 控制运行态，改设置读写，原生生效 |
| `interruptMode` | enum | — | 直 `set_interrupt_mode` 控制运行态，改设置读写，原生生效 |
| `btw.inject` | boolean | — | 改设置读写，原生生效 |
| `steeringTarget` | enum | — | 改设置读写，原生生效 |
| `tui.vimMode` | boolean | — | 改设置读写，桌端呈现 |
| `tui.vimModeDisplay` | enum | vimModeEnabled | 改设置读写，桌端呈现 |
| `tui.vimShowCommand` | boolean | vimModeEnabled | 改设置读写，桌端呈现 |
| `tui.vimYankToClipboard` | boolean | vimModeEnabled | 改设置读写，桌端呈现 |
| `tui.vimStartMode` | enum | vimModeEnabled | 改设置读写，桌端呈现 |
| `loop.mode` | enum | — | 改设置读写，原生生效 |
| `loop.conditionTimeoutMs` | number | — | 改设置读写，原生生效 |
| `composer.recallClearedDrafts` | boolean | — | 改设置读写，桌端呈现 |
| `doubleEscapeAction` | enum | — | 改设置读写，桌端呈现 |
| `input.bareExitOnEmptySession` | boolean | — | 改设置读写，原生生效 |
| `input.confirmExit` | enum | — | 改设置读写，桌端呈现 |
| `input.confirmClear` | enum | — | 改设置读写，桌端呈现 |
| `input.confirmInterrupt` | boolean | — | 改设置读写，桌端呈现 |
| `input.bareSlashCommands` | boolean | — | 改设置读写，原生生效 |
| `input.continueShortcuts` | array | — | 改设置读写，原生生效 |
| `treeFilterMode` | enum | — | 改设置读写，桌端呈现 |
| `autocompleteMaxVisible` | number | — | 改设置读写，桌端呈现 |
| `spelling.typoDetection` | boolean | macOS | 改设置读写，桌端呈现 |
| `spelling.autocomplete` | enum | — | 改设置读写，桌端呈现 |
| `composer.predictions` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `composer.predictionAlternatives` | boolean | composerPredictionsEnabled | 改设置读写，原生生效，桌端配合 |
| `composer.predictionTimeoutMs` | number | composerPredictionsEnabled | 改设置读写，原生生效，桌端配合 |
| `spelling.autocorrect` | boolean | macOS | 改设置读写，桌端呈现 |
| `emojiAutocomplete` | boolean | — | 改设置读写，桌端呈现 |
| `paste.largeMenuThreshold` | number | — | 改设置读写，桌端呈现 |
| `paste.autoFileThreshold` | number | — | 原生判断超长粘贴转文件，0 关闭自动保存 |
| `startup.quiet` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `startup.modelScopeNotice` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `startup.showSplash` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `startup.setupWizard` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `startup.checkUpdate` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `update.channel` | enum | — | 改设置读写，原生生效，桌端配合 |
| `update.auto` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `marketplace.autoUpdate` | enum | — | 改设置读写，原生生效 |
| `startup.changelogMode` | enum | — | 改设置读写，原生生效，桌端配合 |
| `magicKeywords.enabled` | boolean | — | 改设置读写，原生生效 |
| `magicKeywords.ultrathink` | boolean | — | 改设置读写，原生生效 |
| `magicKeywords.chillax` | boolean | — | 改设置读写，原生生效 |
| `magicKeywords.orchestrate` | boolean | — | 改设置读写，原生生效 |
| `magicKeywords.workflow` | boolean | — | 改设置读写，原生生效 |
| `magicKeywords.jevify` | boolean | — | 改设置读写，原生生效 |
| `completion.notify` | enum | — | 改设置读写，原生生效，桌端配合 |
| `error.notify` | enum | — | 改设置读写，原生生效，桌端配合 |
| `ask.timeout` | number | — | 改设置读写，原生生效 |
| `ask.notify` | enum | — | 改设置读写，原生生效，桌端配合 |
| `pty.notify` | enum | — | 改设置读写，原生生效，桌端配合 |
| `recap.enabled` | boolean | — | 改设置读写，原生生效 |
| `recap.idleSeconds` | number | — | 改设置读写，原生生效 |
| `session.worktreeScope` | enum | — | 改设置读写，原生生效 |
| `power.sleepPrevention` | enum | — | 改设置读写，原生生效，桌端配合 |
| `features.unexpectedStopDetection` | enum | — | 改设置读写，原生生效 |
| `tools.approval` | record | — | 改设置读写，原生生效 |
| `tools.approvalMode` | enum | — | 改设置读写，原生生效 |
| `tools.approvalKeys` | enum | — | 改设置读写，原生生效 |
| `tools.restrictedFolders` | array | restrictedFoldersNotProject | 改设置读写，原生生效 |
| `toolInterceptor.enabled` | boolean | — | 改设置读写，原生生效 |
| `skills.registryUrl` | string | — | 改设置读写，原生生效 |
| `stt.enabled` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `stt.submitTrigger` | enum | — | 改设置读写，原生生效，桌端配合 |
| `collab.relayUrl` | string | — | 改设置读写，原生生效 |
| `collab.webUrl` | string | — | 改设置读写，原生生效 |
| `collab.displayName` | string | — | 改设置读写，原生生效 |
| `collab.autoStart` | enum | — | 改设置读写，原生生效 |
| `share.serverUrl` | string | — | 改设置读写，原生生效 |
| `share.store` | enum | — | 改设置读写，原生生效 |
| `share.redactSecrets` | boolean | — | 改设置读写，原生生效 |
| `stream.serverUrl` | string | — | 改设置读写，原生生效 |
| `stream.redactPatterns` | array | — | 改设置读写，原生生效 |

### 上下文（36 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `workspace.additionalDirectories` | array | — | 改设置读写，原生生效 |
| `contextFiles.extra` | array | contextFilesExtraNotProject | 改设置读写，原生生效 |
| `context.applyToolChangesImmediately` | boolean | — | 改设置读写，原生生效 |
| `contextPromotion.enabled` | boolean | — | 改设置读写，原生生效 |
| `extendedContext` | boolean | — | 改设置读写，原生生效 |
| `compaction.enabled` | boolean | — | 直 `set_auto_compaction` 控制运行态，改设置读写，原生生效 |
| `compaction.experimentalContextManagement` | boolean | — | 改设置读写，原生生效 |
| `compaction.midTurnEnabled` | boolean | — | 改设置读写，原生生效 |
| `compaction.methodOrder` | array | — | 改设置读写，原生生效 |
| `compaction.thresholdPercent` | number | — | 改设置读写，原生生效 |
| `compaction.thresholdTokens` | number | — | 改设置读写，原生生效 |
| `compaction.handoffSaveToDisk` | boolean | — | 改设置读写，原生生效 |
| `compaction.handoffTimeoutSeconds` | number | — | 改设置读写，原生生效 |
| `compaction.remoteStreamingV2Enabled` | boolean | — | 改设置读写，原生生效 |
| `compaction.asyncEnabled` | boolean | — | 改设置读写，原生生效 |
| `compaction.idleEnabled` | boolean | — | 改设置读写，原生生效 |
| `compaction.idleMethodOrder` | array | — | 改设置读写，原生生效 |
| `compaction.idleThresholdTokens` | number | — | 改设置读写，原生生效 |
| `compaction.idleTimeoutSeconds` | number | — | 改设置读写，原生生效 |
| `compaction.supersedeReads` | boolean | — | 改设置读写，原生生效 |
| `compaction.dropUseless` | boolean | — | 改设置读写，原生生效 |
| `compaction.spotlightTargetTokens` | number | spotlightEnabled | 改设置读写，原生生效 |
| `snapcompact.systemPrompt` | enum | — | 改设置读写，原生生效 |
| `snapcompact.toolResults` | boolean | — | 改设置读写，原生生效 |
| `tools.textToolCalls` | boolean | — | 改设置读写，原生生效 |
| `tools.format` | enum | — | 改设置读写，原生生效 |
| `snapcompact.shape` | enum | — | 改设置读写，原生生效 |
| `branchSummary.enabled` | boolean | — | 改设置读写，原生生效 |
| `ttsr.enabled` | boolean | — | 改设置读写，原生生效 |
| `ttsr.judge` | enum | — | 改设置读写，原生生效 |
| `ttsr.contextMode` | enum | — | 改设置读写，原生生效 |
| `ttsr.interruptMode` | enum | — | 改设置读写，原生生效 |
| `ttsr.repeatMode` | enum | — | 改设置读写，原生生效 |
| `ttsr.repeatGap` | number | — | 改设置读写，原生生效 |
| `ttsr.builtinRules` | boolean | — | 改设置读写，原生生效 |
| `ttsr.disabledRules` | array | — | 改设置读写，原生生效 |

### 记忆（34 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `memory.backend` | enum | — | 改设置读写，原生生效，协议默认 |
| `sharpshooter.model` | string | — | 改设置读写，原生生效 |
| `autolearn.enabled` | boolean | — | 改设置读写，原生生效 |
| `autolearn.autoContinue` | boolean | autolearnActive | 改设置读写，原生生效 |
| `mnemopi.dbPath` | string | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.bank` | string | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.scoping` | enum | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.embeddingVariant` | enum | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.autoRecall` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.recallRelevance` | enum | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.autoRetain` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.polyphonicRecall` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.enhancedRecall` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.proactiveLinking` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.noEmbeddings` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.embeddingModel` | string | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.embeddingApiUrl` | string | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.embeddingApiKey` | string | mnemopiActive | 改设置读写，原生保管，桌端只写 |
| `mnemopi.embeddingQueryPrefix` | string | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.embeddingInputType` | boolean | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.llmMode` | enum | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.llmBaseUrl` | string | mnemopiActive | 改设置读写，原生生效 |
| `mnemopi.llmApiKey` | string | mnemopiActive | 改设置读写，原生保管，桌端只写 |
| `mnemopi.llmModel` | string | mnemopiActive | 改设置读写，原生生效 |
| `hindsight.apiUrl` | string | hindsightActive | 改设置读写，原生生效 |
| `hindsight.apiToken` | string | hindsightActive | 改设置读写，原生保管，桌端只写 |
| `hindsight.bankId` | string | hindsightActive | 改设置读写，原生生效 |
| `hindsight.scoping` | enum | hindsightActive | 改设置读写，原生生效 |
| `hindsight.globalScope` | boolean | hindsightActive | 改设置读写，原生生效 |
| `hindsight.autoRecall` | boolean | hindsightActive | 改设置读写，原生生效 |
| `hindsight.autoRetain` | boolean | hindsightActive | 改设置读写，原生生效 |
| `hindsight.retainMode` | enum | hindsightActive | 改设置读写，原生生效 |
| `hindsight.mentalModelsEnabled` | boolean | hindsightActive | 改设置读写，原生生效 |
| `hindsight.mentalModelAutoSeed` | boolean | hindsightActive | 改设置读写，原生生效 |

### 文件（32 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `edit.mode` | enum | — | 改设置读写，原生生效 |
| `edit.magic.model` | string | — | 改设置读写，原生生效 |
| `edit.fuzzyMatch` | boolean | — | 改设置读写，原生生效 |
| `edit.fuzzyThreshold` | number | — | 改设置读写，原生生效 |
| `edit.streamingAbort` | boolean | — | 改设置读写，原生生效 |
| `edit.recoverInlineEdits` | boolean | — | 改设置读写，原生生效 |
| `edit.blockAutoGenerated` | boolean | — | 改设置读写，原生生效 |
| `edit.enforceSeenLines` | boolean | — | 改设置读写，原生生效 |
| `edit.blackbox.enabled` | boolean | — | 改设置读写，原生生效 |
| `edit.autoRepair.enabled` | boolean | — | 改设置读写，原生生效 |
| `readLineNumbers` | boolean | — | 改设置读写，原生生效 |
| `read.defaultLimit` | number | — | 改设置读写，原生生效 |
| `read.renderMarkdown` | boolean | — | 改设置读写，桌端呈现 |
| `read.summarize.enabled` | boolean | — | 改设置读写，原生生效 |
| `read.summarize.prose` | boolean | — | 改设置读写，原生生效 |
| `read.summarize.minBodyLines` | number | — | 改设置读写，原生生效 |
| `read.summarize.minCommentLines` | number | — | 改设置读写，原生生效 |
| `read.summarize.minTotalLines` | number | — | 改设置读写，原生生效 |
| `read.summarize.unfoldUntil` | number | — | 改设置读写，原生生效 |
| `read.summarize.unfoldLimit` | number | — | 改设置读写，原生生效 |
| `read.toolResultPreview` | boolean | — | 改设置读写，原生生效 |
| `lsp.enabled` | boolean | — | 改设置读写，原生生效 |
| `lsp.lazy` | boolean | — | 改设置读写，原生生效 |
| `lsp.shared` | boolean | — | 改设置读写，原生生效 |
| `lsp.projectConfig` | boolean | lspProjectConfigNotProject | 改设置读写，原生生效 |
| `lsp.localBinaries` | boolean | lspLocalBinariesNotProject | 改设置读写，原生生效 |
| `lsp.workspaceDiagnostics` | boolean | lspWorkspaceDiagnosticsNotProject | 改设置读写，原生生效 |
| `lsp.formatOnWrite` | boolean | — | 改设置读写，原生生效 |
| `lsp.diagnosticsOnWrite` | boolean | — | 改设置读写，原生生效 |
| `lsp.diagnosticsOnEdit` | boolean | — | 改设置读写，原生生效 |
| `lsp.diagnosticsDeduplicate` | boolean | — | 改设置读写，原生生效 |
| `lsp.requestTimeout` | number | — | 改设置读写，原生生效 |

### 命令行与运行时（17 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `bash.enabled` | boolean | — | 改设置读写，原生生效 |
| `bash.allowCompoundCommands` | boolean | — | 改设置读写，原生生效 |
| `bash.gitGuard` | boolean | — | 改设置读写，原生生效 |
| `bash.patterns` | array | — | 改设置读写，原生生效 |
| `bash.allowedEnvVars` | array | — | 改设置读写，原生生效 |
| `bashInterceptor.enabled` | boolean | — | 改设置读写，原生生效 |
| `bash.direnv` | enum | — | 改设置读写，原生生效 |
| `bash.direnvLoadTimeoutMs` | number | — | 改设置读写，原生生效 |
| `shellMinimizer.enabled` | boolean | — | 改设置读写，原生生效 |
| `shellMinimizer.sourceOutlineLevel` | enum | — | 改设置读写，原生生效 |
| `eval.py` | boolean | — | 改设置读写，原生生效 |
| `eval.js` | boolean | — | 改设置读写，原生生效 |
| `eval.autoProvision` | boolean | — | 改设置读写，原生生效 |
| `eval.tools.enabled` | boolean | — | 改设置读写，原生生效 |
| `eval.workpool.freshAgents` | boolean | — | 改设置读写，原生生效 |
| `python.kernelMode` | enum | — | 改设置读写，原生生效 |
| `python.interpreter` | string | — | 改设置读写，原生生效 |

### 工具（102 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `tools.artifactSpillThreshold` | number | — | 改设置读写，原生生效 |
| `tools.artifactTailBytes` | number | — | 改设置读写，原生生效 |
| `tools.artifactHeadBytes` | number | — | 改设置读写，原生生效 |
| `tools.outputMaxColumns` | number | — | 改设置读写，原生生效 |
| `tools.artifactTailLines` | number | — | 改设置读写，原生生效 |
| `tools.artifactMaxBytes` | number | — | 改设置读写，原生生效 |
| `todo.enabled` | boolean | — | 改设置读写，原生生效 |
| `todo.reminders` | boolean | — | 改设置读写，原生生效 |
| `todo.remindersMax` | number | — | 改设置读写，原生生效 |
| `todo.midRunNudges` | enum | — | 改设置读写，原生生效 |
| `todo.eager` | enum | — | 改设置读写，原生生效 |
| `todo.backend` | string | — | 改设置读写，原生生效 |
| `tasks.todoClearDelay` | number | — | 改设置读写，桌端呈现 |
| `glob.enabled` | boolean | — | 改设置读写，原生生效 |
| `grep.enabled` | boolean | — | 改设置读写，原生生效 |
| `grep.contextBefore` | number | — | 改设置读写，原生生效 |
| `grep.contextAfter` | number | — | 改设置读写，原生生效 |
| `astGrep.enabled` | boolean | — | 改设置读写，原生生效 |
| `astEdit.enabled` | boolean | — | 改设置读写，原生生效 |
| `find.verifyModel` | string | — | 改设置读写，原生生效 |
| `find.enabled` | enum | — | 改设置读写，原生生效 |
| `act.enabled` | enum | — | 改设置读写，原生生效 |
| `find.timeoutMs` | number | — | 改设置读写，原生生效 |
| `debug.enabled` | boolean | — | 改设置读写，原生生效 |
| `launch.enabled` | boolean | — | 改设置读写，原生生效 |
| `speechgen.enabled` | boolean | — | 改设置读写，原生生效 |
| `generate_image.enabled` | boolean | — | 改设置读写，原生生效 |
| `computer.enabled` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `ratchet.enabled` | boolean | — | 改设置读写，原生生效 |
| `archive.enabled` | boolean | — | 改设置读写，原生生效 |
| `commit.enabled` | boolean | — | 改设置读写，原生生效 |
| `computer.display` | string | — | 改设置读写，原生生效，桌端配合 |
| `computer.maxWidth` | number | — | 改设置读写，原生生效，桌端配合 |
| `computer.maxHeight` | number | — | 改设置读写，原生生效，桌端配合 |
| `computer.agentCursor` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `computer.takeover` | enum | — | 改设置读写，原生生效，桌端配合 |
| `images.questionTimeoutMs` | number | — | 改设置读写，原生生效 |
| `images.questionRouting` | enum | — | 改设置读写，原生生效 |
| `checkpoint.enabled` | boolean | — | 改设置读写，原生生效 |
| `fetch.enabled` | boolean | — | 改设置读写，原生生效 |
| `vault.enabled` | boolean | — | 改设置读写，原生生效 |
| `github.enabled` | boolean | — | 改设置读写，原生生效 |
| `gitlab.enabled` | boolean | — | 改设置读写，原生生效 |
| `github.cache.enabled` | boolean | — | 改设置读写，原生生效 |
| `github.cache.softTtlSec` | number | — | 改设置读写，原生生效 |
| `github.cache.hardTtlSec` | number | — | 改设置读写，原生生效 |
| `web_search.enabled` | boolean | — | 改设置读写，原生生效 |
| `security.enabled` | boolean | — | 改设置读写，原生生效 |
| `ask.enabled` | boolean | — | 改设置读写，原生生效 |
| `tools.intentTracing` | boolean | — | 改设置读写，原生生效 |
| `tools.abortOnFabricatedResult` | boolean | — | 改设置读写，原生生效 |
| `tools.maxTimeout` | number | — | 改设置读写，原生生效 |
| `async.printWake` | boolean | — | 改设置读写，原生生效 |
| `async.widgets` | boolean | — | 改设置读写，桌端呈现 |
| `wait.idleTimeout` | string | — | 改设置读写，原生生效 |
| `tools.commands` | boolean | — | 改设置读写，原生生效 |
| `tools.commandDocs` | enum | — | 改设置读写，原生生效 |
| `tools.commandInline` | array | — | 改设置读写，原生生效 |
| `tools.commandNotices` | boolean | — | 改设置读写，原生生效 |
| `dev.autoqa` | boolean | — | 改设置读写，原生生效 |
| `dev.autoqaPush.endpoint` | string | — | 改设置读写，原生生效 |
| `ssh.multiplexing` | boolean | — | 改设置读写，原生生效 |
| `extensionHandlers.toolCallTimeoutMs` | number | — | 改设置读写，原生生效 |
| `extensionHandlers.modeControl` | boolean | — | 改设置读写，原生生效 |
| `extensionRenderers.assistantText` | boolean | — | 改设置读写，桌端呈现 |
| `extensionRenderers.transcriptPresenters` | boolean | — | 改设置读写，桌端呈现 |
| `browser.enabled` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.cdpUrl` | string | — | 改设置读写，原生生效，桌端配合 |
| `browser.relay` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.relayUrl` | string | — | 改设置读写，原生生效，桌端配合 |
| `browser.relayBrowser` | enum | — | 改设置读写，原生生效，桌端配合 |
| `browser.headless` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.cmux` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.tern` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.webkit` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.webkitPath` | string | — | 改设置读写，原生生效，桌端配合 |
| `browser.freezeOnTurnEnd` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `browser.idleCloseSec` | number | — | 改设置读写，原生生效，桌端配合 |
| `browser.screenshotDir` | string | — | 改设置读写，原生生效，桌端配合 |
| `disassembler.backend` | enum | — | 改设置读写，原生生效 |
| `disassembler.maxOpen` | number | — | 改设置读写，原生生效 |
| `disassembler.idleCloseSec` | number | — | 改设置读写，原生生效 |
| `ida.python` | string | — | 改设置读写，原生生效 |
| `ida.installDir` | string | — | 改设置读写，原生生效 |
| `ghidra.installDir` | string | — | 改设置读写，原生生效 |
| `ghidra.python` | string | — | 改设置读写，原生生效 |
| `binja.installDir` | string | — | 改设置读写，原生生效 |
| `binja.python` | string | — | 改设置读写，原生生效 |
| `mcp.enableProjectConfig` | boolean | — | 改设置读写，原生生效 |
| `mcp.startupTimeoutMs` | number | — | 改设置读写，原生生效 |
| `mcp.shared` | boolean | — | 改设置读写，原生生效 |
| `mcp.idleStopMinutes` | number | — | 改设置读写，原生生效 |
| `mcp.evalNamespaces` | boolean | — | 改设置读写，原生生效 |
| `mcp.namespaceThreshold` | number | — | 改设置读写，原生生效 |
| `mcp.builtinTransforms` | boolean | — | 改设置读写，原生生效 |
| `mcp.renderMarkdownResults` | boolean | — | 改设置读写，桌端呈现 |
| `mcp.notifications` | boolean | — | 改设置读写，原生生效 |
| `mcp.notificationDebounceMs` | number | — | 改设置读写，原生生效 |
| `spotlight.experiment.enabled` | boolean | — | 改设置读写，原生生效 |
| `spotlight.model` | string | spotlightEnabled | 改设置读写，原生生效 |
| `dev.perfSampling` | boolean | — | 改设置读写，原生生效 |
| `tools.agentCursorStyle` | enum | — | 改设置读写，原生生效 |

### 任务（50 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `task.isolation.enabled` | boolean | — | 改设置读写，原生生效，协议默认 |
| `isolation.backend` | enum | — | 改设置读写，原生生效，协议默认 |
| `worktree.clone` | boolean | — | 改设置读写，原生生效，协议默认 |
| `worktree.cleanSource` | boolean | — | 改设置读写，原生生效，协议默认 |
| `worktree.onStart` | enum | — | 改设置读写，原生生效，协议默认 |
| `worktree.onExit` | enum | — | 改设置读写，原生生效，协议默认 |
| `task.isolation.apply` | boolean | — | 改设置读写，原生生效，协议默认 |
| `ovnfs.path` | string | — | 改设置读写，原生生效 |
| `task.isolation.merge` | enum | — | 改设置读写，原生生效，协议默认 |
| `task.isolation.commits` | enum | — | 改设置读写，原生生效，协议默认 |
| `worktree.base` | string | — | 改设置读写，原生生效 |
| `task.eager` | enum | — | 改设置读写，原生生效，协议默认 |
| `task.autoParallel` | enum | — | 改设置读写，原生生效，协议默认 |
| `task.batch` | boolean | — | 改设置读写，原生生效，协议默认 |
| `task.steps` | boolean | — | 改设置读写，原生生效，协议默认 |
| `task.structured` | boolean | — | 改设置读写，原生生效 |
| `task.speculativeLaunch` | boolean | — | 改设置读写，原生生效 |
| `task.enableEffort` | boolean | — | 改设置读写，原生生效 |
| `task.perCallModel` | enum | — | 改设置读写，原生生效 |
| `task.perCallModelAllow` | array | perCallModelAllowNotProject | 改设置读写，原生生效 |
| `task.maxConcurrency` | number | — | 改设置读写，原生生效，协议默认 |
| `task.workerThreads` | number | — | 改设置读写，原生生效，协议默认 |
| `task.enableLsp` | boolean | — | 改设置读写，原生生效 |
| `task.crossInstance` | boolean | — | 改设置读写，原生生效 |
| `task.peerMessaging` | boolean | — | 改设置读写，原生生效 |
| `task.maxRecursionDepth` | number | — | 改设置读写，原生生效，协议默认 |
| `task.maxRuntimeMs` | number | — | 改设置读写，原生生效 |
| `task.pendingJobs` | enum | — | 改设置读写，原生生效 |
| `task.completionProbe` | boolean | — | 改设置读写，原生生效 |
| `task.agentIdleTtlMs` | number | — | 改设置读写，原生生效 |
| `task.maxIdleAgents` | number | — | 改设置读写，原生生效 |
| `task.softRequestBudget` | number | — | 改设置读写，原生生效 |
| `task.softRequestBudgetNotice` | boolean | — | 改设置读写，原生生效 |
| `task.maxEffort` | enum | — | 改设置读写，原生生效 |
| `task.promptCacheFanout` | boolean | — | 同时启动的子代理共享提示缓存，默认关闭 |
| `task.prewalk` | boolean | — | 改设置读写，原生生效 |
| `plan.enabled` | boolean | — | 改设置读写，原生生效 |
| `plan.defaultOnStartup` | boolean | planModeEnabled | 改设置读写，原生生效 |
| `plan.autosave` | boolean | planModeEnabled | 改设置读写，原生生效 |
| `plan.autosaveDir` | string | planAutosaveEnabled | 改设置读写，原生生效 |
| `goal.enabled` | boolean | — | 改设置读写，原生生效 |
| `goal.statusInFooter` | boolean | — | 改设置读写，桌端呈现 |
| `goal.continuationModes` | array | — | 改设置读写，原生生效 |
| `title.generator` | enum | — | 改设置读写，原生生效 |
| `title.refreshOnReplan` | boolean | — | 改设置读写，原生生效 |
| `title.refreshAfterPrompts` | number | — | 改设置读写，原生生效 |
| `skills.enableSkillCommands` | boolean | — | 改设置读写，原生生效 |
| `commands.enableClaudeProject` | boolean | — | 改设置读写，原生生效 |
| `commands.enableOpencodeProject` | boolean | — | 改设置读写，原生生效 |
| `task.capEffortAtParent` | boolean | — | 改设置读写，原生生效 |

### 供应商（67 项）

| 设置路径 | 类型 | 原生条件 | 迁移判定 |
|---|---|---|---|
| `auth.unpausedProviders` | array | unpausedProvidersNotProject | 改设置读写，原生生效 |
| `usage.refreshInterval` | enum | — | 改设置读写，原生生效 |
| `providers.maxInFlightRequests` | record | — | 改设置读写，原生生效 |
| `providers.anthropic.dumpRefusals` | boolean | — | 改设置读写，原生生效 |
| `providers.ollama-cloud.maxConcurrency` | number | — | 改设置读写，原生生效 |
| `providers.webSearchTimeoutSeconds` | number | — | 改设置读写，原生生效 |
| `providers.openaiExternalWebAccess` | boolean | — | 改设置读写，原生生效 |
| `providers.fireworksTier` | enum | — | 改设置读写，原生生效 |
| `providers.tinyModelDevice` | enum | — | 改设置读写，原生生效 |
| `providers.tinyModelDtype` | enum | — | 改设置读写，原生生效 |
| `providers.kimiApiFormat` | enum | — | 改设置读写，原生生效 |
| `providers.openaiWebsockets` | enum | — | 改设置读写，原生生效 |
| `providers.openaiResponsesWebsockets` | boolean | — | 改设置读写，原生生效 |
| `providers.deltaTunnel` | boolean | — | 改设置读写，原生生效 |
| `providers.openaiLiveSteering` | boolean | — | 改设置读写，原生生效 |
| `providers.geminiStreamToolArguments` | boolean | — | 改设置读写，原生生效 |
| `providers.muse-code.storeResponses` | boolean | — | 改设置读写，原生生效 |
| `providers.openai-codex.daybreak` | boolean | — | 改设置读写，原生生效 |
| `providers.cacheRetention` | enum | — | 改设置读写，原生生效 |
| `providers.cacheWarming` | enum | — | 直 `set_cache_warming` 控制运行态，改设置读写，原生生效 |
| `providers.cacheWarmingStrategy` | enum | — | 改设置读写，原生生效 |
| `providers.cacheWarmingCompactPercent` | number | — | 改设置读写，原生生效 |
| `providers.cacheWarmingCompactTokens` | number | — | 改设置读写，原生生效 |
| `providers.streamFirstEventTimeoutSeconds` | number | — | 改设置读写，原生生效 |
| `providers.streamIdleTimeoutSeconds` | number | — | 改设置读写，原生生效 |
| `providers.openrouterVariant` | enum | — | 改设置读写，原生生效 |
| `live.provider` | enum | — | 改设置读写，原生生效，桌端配合 |
| `live.voice` | string | — | 改设置读写，原生生效，桌端配合 |
| `live.inputDevice` | string | — | 改设置读写，原生生效，桌端配合 |
| `live.outputDevice` | string | — | 改设置读写，原生生效，桌端配合 |
| `live.echoCancellation` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `live.noiseSuppression` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `live.autoGain` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `live.endpoint` | string | — | 改设置读写，原生生效，桌端配合 |
| `live.apiKey` | string | — | 改设置读写，原生保管，桌端只写 |
| `live.sleepPrevention` | enum | — | 改设置读写，原生生效，桌端配合 |
| `live.idleStopMinutes` | number | — | 实时语音空闲挂断，默认 10 分钟，0 禁用 |
| `tts.localVoice` | enum | — | 改设置读写，原生生效，桌端配合 |
| `tts.localSpeed` | number | — | 改设置读写，原生生效，桌端配合 |
| `speech.enabled` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `speech.cloud` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `speech.mode` | enum | — | 改设置读写，原生生效，桌端配合 |
| `speech.enhanced` | boolean | — | 改设置读写，原生生效，桌端配合 |
| `speech.voice` | enum | — | 改设置读写，原生生效，桌端配合 |
| `speech.speed` | number | — | 改设置读写，原生生效，桌端配合 |
| `providers.fetch` | enum | — | 改设置读写，原生生效 |
| `providers.webSearchProviderChoice` | boolean | — | 改设置读写，原生生效 |
| `providers.webKeyless` | boolean | — | 改设置读写，原生生效 |
| `codexResets.autoRedeem5h` | enum | — | 改设置读写，原生生效 |
| `codexResets.autoRedeemWeekly` | enum | — | 改设置读写，原生生效 |
| `codexResets.minBlockedMinutes` | number | — | 改设置读写，原生生效 |
| `codexResets.keepCredits` | number | — | 改设置读写，原生生效 |
| `codexResets.salvageHorizonHours` | number | — | 改设置读写，原生生效 |
| `codexResets.expirySalvage` | boolean | — | 改设置读写，原生生效 |
| `claudeResets.autoRedeem5h` | enum | — | 改设置读写，原生生效 |
| `claudeResets.autoRedeemWeekly` | enum | — | 改设置读写，原生生效 |
| `claudeResets.autoRedeemFable` | enum | — | 改设置读写，原生生效 |
| `claudeResets.minBlockedMinutes` | number | — | 改设置读写，原生生效 |
| `claudeResets.keepCredits` | number | — | 改设置读写，原生生效 |
| `claudeResets.salvageHorizonHours` | number | — | 改设置读写，原生生效 |
| `telemetry.otlpExportEnabled` | boolean | — | 改设置读写，原生生效 |
| `exa.enabled` | boolean | — | 改设置读写，原生生效 |
| `exa.searchMode` | enum | — | 改设置读写，原生生效 |
| `exa.searchDelayMs` | number | — | 改设置读写，原生生效 |
| `searxng.endpoint` | string | — | 改设置读写，原生生效 |
| `secrets.enabled` | enum | — | 改设置读写，原生生效 |
| `live.model` | enum | — | 改设置读写，原生生效 |

## 另有 173 个不在通用页签内的注册路径

这些路径按域列出。配置文件、专用选择器、启动参数或自动策略可能使用它们，是否可编辑按原入口决定。已有 `set_auto_retry`、`set_slow_mode` 等仅适用于对应运行操作。**直**接沿用 OMP 对文件的读取。专用面板若要在 GUI 中读取和编辑这些值，**改**原生接口，**桌**只暴露原入口允许的动作。禁止因为有注册表就把内部字段全部做成可写表单。

- `auth.broker.url`、`auth.broker.token`（凭据）、`auth.encrypt`、`auth.accountPolicies`、`enabledModels`、`disabledProviders`、`modelRoles`
- `judgment.attemptTimeoutMs`、`modelPresets`、`modelPreset`、`modelTags`、`modelProviderOrder`、`cycleOrder`、`setupVersion`
- `statusLine.leftSegments`、`statusLine.rightSegments`、`statusLine.segmentOptions`、`tui.maxInlineImageColumns`、`tui.maxInlineImageRows`、`tui.maxInlineImages`、`systemPromptTemplates`
- `retry.enabled`、`retry.baseDelayMs`、`providers.anthropic.slowMode`、`providers.antigravity-cli.conversationSweep`、`thinkingBudgets.minimal`、`thinkingBudgets.low`、`thinkingBudgets.medium`
- `thinkingBudgets.high`、`thinkingBudgets.xhigh`、`thinkingBudgets.max`、`session.warnCost`、`session.maxCost`、`compaction.modelThresholds`、`compaction.modelThresholdsEnabled`
- `compaction.reserveTokens`、`compaction.summaryMaxTokens`、`compaction.keepRecentTokens`、`compaction.autoContinue`、`compaction.remoteEndpoint`、`compaction.v2RetainedMessageBudget`、`branchSummary.reserveTokens`
- `memories.enabled`（协议默认）、`memories.maxRolloutsPerStartup`、`memories.maxRolloutAgeDays`、`memories.minRolloutIdleHours`、`memories.threadScanLimit`、`memories.maxRawMemoriesForGlobal`、`memories.stage1Concurrency`
- `memories.stage1LeaseSeconds`、`memories.stage1RetryDelaySeconds`、`memories.phase2LeaseSeconds`、`memories.phase2RetryDelaySeconds`、`memories.phase2HeartbeatSeconds`、`memories.rolloutPayloadPercent`、`memories.phase1InputTokenLimit`
- `memories.fallbackTokenLimit`、`memories.summaryInjectionTokenLimit`、`sharpshooter.minPromptLength`、`sharpshooter.intervalMinutes`、`sharpshooter.injectionTokenLimit`、`autolearn.minToolCalls`、`autolearn.maxTurns`
- `mnemopi.denseMinCosine`、`mnemopi.retainEveryNTurns`、`mnemopi.recallLimit`、`mnemopi.recallContextTurns`、`mnemopi.recallMaxQueryChars`、`mnemopi.injectionTokenLimit`、`mnemopi.debug`
- `hindsight.bankIdPrefix`、`hindsight.bankMission`、`hindsight.retainMission`、`hindsight.retainEveryNTurns`、`hindsight.retainOverlapTurns`、`hindsight.retainContext`、`hindsight.conversationTags`
- `hindsight.recallBudget`、`hindsight.recallMaxTokens`、`hindsight.recallContextTurns`、`hindsight.recallMaxQueryChars`、`hindsight.recallTypes`、`hindsight.debug`、`hindsight.requestTimeoutMs`
- `hindsight.reflectTimeoutMs`、`hindsight.recallTimeoutMs`、`hindsight.retainTimeoutMs`、`hindsight.mentalModelMaxTokens`、`hindsight.mentalModelMaxRenderChars`、`edit.modelVariants`、`toolInterceptor.rules`
- `find.hitThreshold`、`launch.persist`、`launch.ownerNotifications`、`async.maxJobs`（协议默认）、`dev.autoqaPush.token`（凭据）、`dev.autoqaConsent`、`shellPath`
- `shellCommandPrefix`、`bashInterceptor.patterns`、`shellMinimizer.settingsPath`、`shellMinimizer.only`、`shellMinimizer.except`、`shellMinimizer.maxCaptureBytes`、`shellMinimizer.legacyFilters`
- `eval.envPassthrough.names`、`eval.envPassthrough.prefixes`、`task.agentSoftRequestBudget`、`task.maxEffortByModel`、`task.disabledAgents`（协议默认）、`task.agentModelOverrides`（协议默认）、`task.agentServiceTierOverrides`（协议默认）
- `task.agentCompactionThresholdOverrides`（协议默认）、`task.agentCacheRetentionOverrides`（协议默认）、`task.agentAccountPools`（协议默认）、`task.agentPrewalk`（协议默认）、`task.agentMcp`（协议默认）、`task.agentPrewalkAuto`（协议默认）、`task.agentAdvisor`（协议默认）
- `extensions`、`disabledExtensions`、`enabledExtensions`、`skills.enabled`、`skills.enableClaudeProject`、`skills.enablePiUser`、`skills.enablePiProject`
- `skills.enableAgentsUser`、`skills.enableAgentsProject`、`skills.customDirectories`、`skills.ignoredSkills`、`skills.manualSkills`、`skills.includeSkills`、`searxng.token`（凭据）
- `searxng.basicUsername`、`searxng.basicPassword`（凭据）、`searxng.categories`、`searxng.engines`、`searxng.language`、`searxng.safesearch`、`mcp.allowedServers`
- `mcp.acpServers`、`images.urls.options`、`images.urls.credentials`（凭据）、`stt.language`、`commit.mapReduceEnabled`、`commit.mapReduceThreshold`、`commit.mapBatchTokenBudget`
- `commit.cacheEnabled`、`commit.cacheTtlDays`、`commit.changelogMaxDiffChars`、`gc.blobs`、`gc.archive`、`gc.wal`、`gc.coldArchiveAfterDays`
- `gc.retainNewestGlobal`、`gc.retainNewestPerCwd`、`gc.stale`、`gc.staleRetainNewest`、`gc.staleRetainDays`、`gc.compress`、`gc.compressAfterDays`
- `gc.strip`、`gc.stripAfterDays`、`gc.autoCompress`、`spotlight.experiment.holdout`、`spotlight.experiment.scoreFree`、`spotlight.experiment.tools`、`spotlight.url`
- `spotlight.thinking`、`spotlight.timeoutMs`、`models.noJudge`、`models.noSpotlight`、`models.offline`

## 升级核对

38 项声明 RPC 协议默认，其中 26 项有通用设置行。按版本比较 721 个路径的新增、删除、条件、默认、层级和凭据标志。以注册表为准，不从说明文档推断默认值。逐页验证空配置、持久化重启、无权限以及隐藏后重新出现。插件、环境设备、模型和供应商返回的动态选项另按当次运行核对。以上是元数据盘点，并未对 548 行逐个执行写入。
