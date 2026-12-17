# 中间版本深度语义、安全与瘦身审计核对清单

执行阶段 1（中间版本审计）时，除关注 `tsc --noEmit` 报错外，**逐项核对以下 8 个高风险区域**，并对照目标版本安装后的 `packages/worker/node_modules/@oh-my-pi/pi-coding-agent/src/` 源码确认真实行为（禁止仅凭 Changelog 摘要猜测）。

---

## 1. Computer Use 权限与敏感确认边界
- **查看上游文件**：`src/tools/computer/supervisor.ts`、`src/tools/computer/protocol.ts`、`src/tools/computer/call.ts`。
- **对照本仓文件**：`packages/worker/src/adapter/computer-approval.ts`、`computer-policy.ts`、`computer-trace.ts`、`packages/protocol/src/computer.ts`、`apps/desktop/src/renderer/stream/computer-record.tsx`。
- **必查项**：
  1. `ComputerConsent` 联合类型与 `confirmationTitles` 是否新增或改名？每一项是否都有准确的简体中文确认标题与防泄密范围说明（不得把录屏、录音、粘贴误标为前台接管，也不得把原始剪贴板或窗口标题直接暴露到弹窗）？
  2. `supervisor.ts` 的 `consentPolicy` 是否仍拒绝 `allow` 跳过本地确认？若上游行为变更，立即复核桌面端兜底。
  3. `call.ts` 的 `DESKTOP_METHODS` / `DISPLAY_METHODS` / `WINDOW_METHODS` 是否新增截图类、画布类、音频类方法？确保 `computer-trace.ts` 归属正确且截图不被误判为 `unattributed`。

## 2. 审批通道与嵌套调用身份
- **查看上游文件**：`src/extensibility/extensions/types.ts`、`src/extensibility/extensions/wrapper.ts`、`src/tools/approval.ts`。
- **对照本仓文件**：`packages/worker/src/adapter/ui-bridge.ts`、`tool-approval.ts`、`approval-scope.ts`、`approval-grant.ts`。
- **必查项**：
  1. `ExtensionUIContext` 是否新增或变更交互方法（如 `approve`、`select`、`confirm`、`formDialog`、`searchSelect`）及 `ExtensionUIDialogOptions` 字段（如 `toolCallId`、`parentToolCallId`、`approval`）？
  2. `ApprovalBroker` 与 `always-ask-cached` 缓存作用域是否有变化？子代理是否仍禁止读写持久授权？

## 3. 前缀缓存、系统提示词与热刷新策略
- **查看上游文件**：`src/session/session-tools.ts`、`src/session/agent-session.ts`（检索 `proposeHeadRefresh`、`#headFoldAllowed`、`WireTools`）。
- **对照本仓文件**：`packages/worker/src/adapter/session-tools.ts`、`computer-policy.ts`、`session-models.ts`。
- **必查项**：
  1. 切换模型、开关 Eval 前奏或修改工具白名单时，是立即折叠前缀还是延迟附带隐藏通知？是否符合预期且不造成越权执行？
  2. `reconcileBuiltinTools()` 与 `Agent` 线协议工具声明 API 是否有签名变动？

## 4. `read`、`edit`、`apply_patch`、`task`、`eval` 与专项工具投影
- **查看上游文件**：`src/tools/read.ts`、`src/tools/details/*.ts`、`src/task/index.ts`、`src/task/executor.ts`、`src/task/structured-subagent.ts`、`src/eval/*.ts`。
- **对照本仓文件**：`packages/worker/src/adapter/read-routes.ts`、`read-result.ts`、`specialized-results.ts`、`specialized-changes.ts`、`session-events.ts`、`subagent-dispatch.ts`、`subagent-runs.ts`。
- **必查项**：
  1. `read` 是否新增协议、选择器（如 `?q=`、PDF 截图、`git://show`）或 `ReadToolDetails` 字段？核对 `read-routes.ts` 与 `read-routes.test.ts`。
  2. `edit` / `apply_patch` 部分失败或模糊匹配时的 `details` 与 `isError` 是否符合「失败不伪装成功」规则？
  3. `task` / `workpool` 是否新增参数（如 `wake: "all"`）、生命周期事件或 `AgentRegistry` 行为？检查 `subagent-stop.ts` 与 `subagent-runs.ts`。
  4. Eval 嵌套工具调用返回图片或抛错时，`session-events.ts` 与 `computer-trace.ts` 的受保护帧拦截是否仍然严密？

## 5. 内置 Slash 命令与输入器契约
- **查看上游文件**：`src/slash-commands/builtin-slash-commands.ts`。
- **对照本仓文件**：`apps/desktop/src/renderer/composer/actions/catalog.ts`、`apps/desktop/e2e/s2-input-actions.mjs`、`packages/worker/src/adapter/verification/input-slash.test.ts`。
- **必查项**：运行 `bun test packages/worker/src/adapter/verification/input-slash.test.ts`，逐项核对新增/改名/移除命令的 `tuiOnly` 标记、别名与中文说明，禁止把未支持的 TUI 命令静默透传给模型。

## 6. 供应商目录、登录与用量投影
- **查看上游文件**：`@oh-my-pi/pi-catalog/src/compat/auth.ts`、`@oh-my-pi/pi-ai/src/oauth/`、`src/session/usage-display.ts`。
- **对照本仓文件**：`packages/worker/src/adapter/provider-directory.ts`、`provider-usage-view.ts`、`provider-login.ts`、`model-options.ts`。
- **必查项**：检查 `providerDisplayName`、OAuth 流程（如设备码/短期 token）、用量报告字段及模型预设隔离是否有变化；移除已被上游原生覆盖的硬编码名称或兼容表。

## 7. Daemon、命名服务租约与后台作业退出码
- **查看上游文件**：`src/daemon/units.ts`、`src/daemon/protocol.ts`、`src/launch/services.ts`、`src/exec/shell-job-controller.ts`。
- **对照本仓文件**：`packages/worker/src/adapter/service-leases.ts`、`project-services.ts`、`job-history.ts`。
- **必查项**：
  1. 原生 `daemon` 的 `stop` 是否已支持按连接租约 + 共享租约数原子停止？若已支持，考虑删除 `stop-leased-proc` 补丁。
  2. `shell-job-controller.ts` 是否已通过结构化字段返回非零退出码？若已支持，瘦身 `job-history.ts` 的首行正则解析。
  3. `agent-session.ts` 在 `expandPromptTemplates: false` 时是否仍自动读取 `@filepath`？若已修复，瘦身 `session-edit.ts` 的 `literalInput` 代理转义。

## 8. 私有 `bun patch` 消除与瘦身矩阵
每次升版都逐一核查当前 `patches/@oh-my-pi%2Fpi-coding-agent@*.patch` 里的每一类补丁，能删则删：

| 补丁区域 | 保留原因（当前 `19.7.1` 基线） | 何时可删除 |
| --- | --- | --- |
| `package.json` 子路径导出 | Worker 需要导入内部子路径 | 上游官方 `exports` 覆盖对应子路径 |
| `src/daemon/*` + `src/launch/services.ts` | 原子租约停服与会话级租约钩子 | 上游原生支持租约围栏停服与钩子 |
| `src/discovery/helpers.ts` + `src/task/discovery-cache.ts` | 区分显式空 `spawns: []` 与缺省 `spawns` | 上游修复 `spawns: []` 解析与缓存版本 |
| `src/sdk.ts` (`allowedEvalPreludes`) | 受限会话按白名单开放内置 Eval 前奏 | 上游原生提供 `allowedEvalPreludes` 选项 |
| `src/task/*` + `src/eval/*` + `src/extensibility/extensions/wrapper.ts` | `SubagentHostPolicy`、`agentDir` 隔离、子代理禁读写持久批准 | 上游原生暴露同级宿主策略与 `agentDir` 参数 |
| `src/exec/shell-job-controller.ts` + `src/prompts/tools/wait.md` | 外部宿主保活提示文案校正 | 上游区分保活子进程与 `observeOnly` 提示 |
