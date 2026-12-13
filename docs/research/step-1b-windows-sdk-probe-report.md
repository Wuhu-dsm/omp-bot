# 步骤 1b：Windows 受管 Bun 1.4.5 与 OMP v19.6.0 SDK 强制探针实测报告（P1–P5）

- **执行日期**：2026-12-14
- **执行平台**：Windows 11 x64（`win32 10.0.22621`）
- **被测运行轨**：独立受管 Bun **`1.4.5`**（从 npm `@oven/bun-windows-x64@1.4.5` 拉取至隔离目录，未修改本机全局 PATH 上的 `bun 1.3.14`）+ Node **`v24.16.0`**（控制面父进程）+ Git `2.45.2.windows.1`
- **被测 SDK 版本**：精确锁定 `@oh-my-pi/pi-coding-agent@19.6.0`（主基线）与 `@oh-my-pi/pi-coding-agent@19.0.0`（P4 跨版本升级演习对照）
- **隔离声明**：全部探针在 `.gitignore` 隔离沙箱内运行（隔离 `HOME`、`USERPROFILE`、`LOCALAPPDATA`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`TEMP`），使用确定性离线 `streamFn`，**零接触用户真实 `~/.omp/agent/`、零外部模型调用**。
- **门禁总结论**：**P1–P5 全部实测通过（5/5 PASS）**；无阻塞级翻转条件触发，**`D3-B + v19.6.0 + 方案二` 放行进入步骤 2（S1 原型稿与实景浏览器截图定稿）**。

---

## 一、门禁结论总览

| 探针 | 核验目标（承接 [ADR-001](../adr/0001-core-tech-stack.md) §三） | 结论 | 关键实测指标 |
|---|---|---|---|
| **P1** | 受管 Bun `>=1.4.4` + `19.6.0` + `pi-natives-win32-x64` 加载、真实流式与工具执行、中途取消、Windows 句柄释放 | **PASS** | 冷加载 `2,620 ms`、`createAgentSession` `489 ms`、`abort` `99 ms`、`dispose` `20 ms`；原生 Rust `grep` 与 `FileLock` 正常执行；退出后 **0 ms 延迟 `rmtree` 零 `EBUSY`**（含 `.omp/natives/19.6.0/*.node` 缓存目录） |
| **P2** | 双工作区独立进程隔离（防 `bindProcessState`）+ 应用级单会话互斥锁 + fail-closed 只读降级 + 强杀恢复 | **PASS** | 实证**同进程双会话确实发生 `Settings` 串扰**（`ws-b` 错用 `ws-a` 项目配置）；双 Bun Worker 进程 100% 隔离；实证无 daemon 时 OMP `claimSession` 对双进程均放行；OS 级 `FileLock`（`.acquired`）严格互斥、异常 fail-closed 只读、`TerminateProcess` 强杀后内核自动释放并干净续写 JSONL |
| **P3** | 原生高保真接点（`/schedule`、`/secrets`、OAuth、MCP、Plan/Approve）+ ≥25 MB 大结果前置工件化（Node 24 ↔ Bun 1.4.5 IPC） | **PASS** | `scheduledPrompts` 落盘 JSONL 验证通过；`userSecretStore` / `registerNamedSecret` / `obfuscator` 脱敏实证通过；104 条 OAuth 供应商条目、`mcpManager` 35 个运行期方法、Plan/Approve 原语全可达；**30 MiB（`31,457,280 B`）未截断 `details` 载荷 `45 ms` 工件化，最大 IPC 帧 `1,045 B`，SHA-256 与终态 `agent_end` 完整无损，零 stderr** |
| **P4** | `v19.0.0 → v19.6.0` 跨版本升级演习与单一防腐层隔离度量 | **PASS** | 同一个防腐层脚本**零改代码**在 `19.0.0`（`760 ms`）与 `19.6.0`（`776 ms`）双版本均启动/流式/退出通过；实测根导出移除 `233` 项（主要为 TUI 组件）、`exports` 子路径移除 `4` 项，而 `SessionManager` 移除 `0` 项、`AgentSession` 仅移除 `4` 项 |
| **P5** | 独立 `sessionDir` 根目录零越界（`/new`、`/resume`、`moveTo`、`/wt`、`forkFrom` 导入）+ Windows `worktreeSessionDirs` + 共用 `agentDir` 并发 | **PASS** | 实证未守卫扁平目录 `moveTo` 会越界写回 `agent/sessions/`；按 `<guiSessionsRoot>/<encodedDirName>` 守卫后全链路对默认 TUI 目录 **SHA-256 树级零写入（`True`）**；**Windows 11 实测 `worktreeSessionDirs` 准确发现工作树分桶且全部留在 `guiRoot` 内**；`forkFrom` 生成新 ID 并复制 artifacts 且原 TUI 文件字节未动；双 Worker 并发共用 `agentDir` 退出码均为 `0`、无 SQLite 锁冲突 |

---

## 二、打包体积与进程资源实测基线

| 观测对象 | 实测数值 | 对架构与打包的直接含义 |
|---|---|---|
| 独立受管 `bun.exe`（`1.4.5` win32-x64） | **`110.0 MiB`**（`115,378,776 B`） | 属于 D7-2 独立受管运行时资源轨，与 Electron 应用轨分离校验/回滚 |
| `@oh-my-pi/pi-coding-agent@19.6.0` `node_modules`（61 包） | **`335.0 MiB`**（`bun install` 耗时 `21.58 s`） | 其中核心大头为 `pi-natives-win32-x64`（`pi_natives.win32-x64.node` 占 **`157.8 MiB`**） |
| 首次加载自动解压原生缓存（`.omp/natives/19.6.0/*.node`） | **`157.8 MiB`** | 由 `@oh-my-pi/pi-natives` 自动复制到用户目录缓存，退出后 Windows 句柄立即释放 |
| 单 Bun Worker 常驻 RSS / JS 堆（空闲流式 / 30 MiB 峰值） | **`362–434 MiB` RSS** / **`48–78 MiB` Heap** | RSS 主要来自 `157.8 MiB` 原生 `.node` 映射；**多工作区常驻 Worker 池必须设并发上限与空闲 LRU 回收策略**（避免同时挂起十余个空闲工作区吃掉数 GB 内存） |
| Node 24 控制面父进程 RSS（接收 30 MiB 工件引用 + 验签） | **`54–84 MiB` RSS** | 序列化前置工件化使控制面与 Renderer 彻底免受大工具载荷内存放大冲击 |

---

## 三、逐项探针实测发现与强制带入 S1 的工程约束

### P1：运行时、原生扩展与 Windows 句柄释放
- **原生 N-API 实测**：`@oh-my-pi/pi-natives@19.6.0` 共导出 201 项符号；`grep` 在 Windows 准确命中测试文件（`totalMatches: 1`），`FileLock.tryAcquire` 正常工作；真实 `AgentSession` 通过内置 `read` 工具读出磁盘文件并完成两步回合。
- **句柄与清理验证**：两次独立测试中，Worker `dispose()`（`20 ms`）退出后 **0 ms 延迟立即递归删除整个沙箱（含 `.omp/natives/19.6.0/pi_natives.win32-x64.node` 与 JSONL）均一次成功**（`571.9 ms` / `602.5 ms`），未复现 `#87` 类 `EBUSY`。

### P2：进程隔离与单会话互斥锁（两项关键实证）
1. **实证同进程 `bindProcessState` 串扰**：同一 Bun 进程内先后对 `ws-a`（`hideThinkingBlock: true, steeringMode: "all"`）与 `ws-b`（`hideThinkingBlock: false, steeringMode: "one-at-a-time"`）调用 `createAgentSession`，全局 `settings` 单例停留在 `ws-a`，**导致 `ws-b` 错用 `ws-a` 项目配置**。改为两个并发 Bun Worker 子进程后，各自 `globalCwd` 与 `projectSettings` 100% 隔离。
2. **实证 OMP 离线租约缺口 + Windows 内核互斥锁方案**：
   - 未启动外部 OMP daemon 时，两个进程同时调用 `FileSessionStorage.claimSession()` 均返回非空 release 函数（`ompClaimWithoutDaemonGranted: true, ompProbeOwnedElsewhere: false`），**印证不能单靠上游 `claimSession` 防跨进程双写**。
   - **API 陷阱记录**：`@oh-my-pi/pi-natives` 的 `FileLock.tryAcquire(path)` **始终返回一个 `FileLock` 实例，必须检查 `lock.acquired === true`**（不可仅判断对象真值）。其 Windows 实现基于 `\BaseNamedObjects` 内核对象：持锁期间竞争者立即返回 `acquired: false` 降级只读；模拟锁后端异常时 fail-closed 降级只读；持锁进程被 `TerminateProcess` 强杀后，Windows 内核立即自动释放锁，继任进程无缝接管并追加写入合法 JSONL。

### P3：原生接点细节与 30 MiB 大结果双通道工件化
1. **三个实测发现的 SDK 接口细节（避免 S1 踩坑）**：
   - `session.scheduledPrompts.add(text, dueAt)` 为**位置参数**（非对象参数），传错形态会触发 `TimeoutNaNWarning`；按正确签名调用后已实证写入 JSONL `scheduled_prompts` 条目，且 `resolveRateLimitResetAt`、`cancel`、`subscribe` 均可用。
   - `session.userSecretStore` 是**异步 getter（返回 `Promise`）**，必须 `await`；`await session.registerNamedSecret(...)` 注册后才会惰性初始化 `session.obfuscator`，随后实证 `obfuscator.obfuscate(...)` 成功脱敏（`secretRedacted: true`）。
   - `getOAuthProviders()` 返回 104 个供应商条目，`authStorage.oauth.login`、`mcpManager`（含 `mountServer`/`unmountServer`/`restartServer`/`setAuthHandler` 等 35 个方法）、`preparePlanForReview` / `setPlanProposalHandler` / `getPlanModeState` / `setPlanModeState` 及 `ExtensionUIContext.approve` 全部实测可达。
2. **大结果工件化的关键发现**：
   - 自定义工具同时返回 `30 MiB` `content[0].text` 与 `30 MiB` `details.rawPayload` 时，**OMP 仅对 `content` 文本执行截断/溢出（`31,457,280 → 40,037 B`），但 `result.details` 以 `31,457,280 B` 完整透传**（复现了上游 `#22690` 历史根因）。
   - 因此 **`omp-runtime-worker` 的序列化前置工件化必须同时检查 `result.content` 与 `result.details`**。实测将 30 MiB `details` 落盘并计算 SHA-256 仅耗时 `45 ms`，全链路最大 IPC 帧 `1,045 B`，Node 24 控制面完整收到 `agent_end` 且磁盘按需校验 SHA-256 完全一致。

### P4：跨版本升级成本量化（`v19.0.0 → v19.6.0`）
- **实测破坏面集中在非引擎再导出**：`package.json` `exports` 移除 4 条子路径（`./mcp/transports`、`./mcp/transports/*`、`./modes/components`、`./web/scrapers`），包根导出移除 `233` 项（主要为 TUI `*Component` 组件再导出）；
- **核心引擎面高度收敛**：`SessionManager` 静态/原型移除 **`0`** 项，`AgentSession.prototype` 仅移除 `4` 项（`getMountedXdevToolNames`、`isFastModeConfiguredFor`、`runModeExitTeardown`、`setObfuscator`），新增 `63` 项（含 `scheduledPrompts`、`userSecretStore`、`registerNamedSecret` 等正是锁定 `v19.6.0` 才具备的高保真接点）。
- **结论**：只要单一防腐层只消费核心引擎接口并远离 TUI 组件再导出，跨小版本升级适配成本可控。

### P5：方案二会话根隔离、Windows Worktree 与共用 `agentDir` 实测
1. **对照实验实证越界陷阱**：未按分桶命名（扁平目录 `flat-gui/`）且调用 `moveTo(ws2)` 不传 `targetSessionDir` 时，会话**确实越界迁入 `agent/sessions/-ws-2`**（`escapedIntoDefaultAgentSessions: true`）。
2. **守卫链路 100% 零越界**：按 `sessionDirForCwd(cwd, guiRoot)` 构造 `<guiSessionsRoot>/<encodedDirName>` 后，`resolveManagedSessionRoot` 准确识别 `guiRoot`；`/new`、`/resume`、`moveTo`（隐式与显式 `targetSessionDir`）、真实 Git 工作树 `/wt`、`SessionManager.forkFrom` 从外部 TUI 导入全链路执行后，**外部默认 TUI 目录 `agent/sessions/` 的递归 SHA-256 快照 100% 零变化**，且 `forkFrom` 生成新 `sessionId`、完整复制 artifacts、保留历史消息并正常续写新轮次。
3. **Windows 11 `worktreeSessionDirs` 补齐上游盲区**：上游单测跳过 Windows；本次在真实 Windows Git 仓库 + `git worktree add` 环境下实测，`worktreeSessionDirs(wsMain, mainBucket)` 准确发现工作树分桶且返回路径全部落在 `guiRoot` 内。
4. **共用 `agentDir` 并发探测与 `custom-session-files` 发现**：
   - GUI Worker 与模拟外部 TUI Worker 并发打开并共用同一 `agentDir`，两者均以退出码 `0` 正常完成，无 SQLite 锁错误或 `EBUSY`。
   - 实测共享 `agentDir` 内新增/改动的文件清单为：`agent.db`、`models.db`、`config.yml`、`settings.json.bak`、`codex-client-version.json` 与 `custom-session-files/*`。
   - 复核 `session-paths.ts:562–605` 与 `gc-cli.ts:653,1831,2523` 确认：OMP 为非默认根会话写入 `<agentDir>/custom-session-files/<hash>` 指针，**`omp gc --archive` 仅扫描 `agent/sessions/` 不会归档或移动 GUI 会话**，该指针用于让 `omp gc --blobs` 保护 GUI 会话在 `<agentDir>/blobs/` 中引用的媒体文件不被误删（同时 `omp mv` 也会读取该注册表，后续需在文档/引导中告知用户该联动行为）。
   - 另外发现 OMP 会将旧版 `settings.json` 自动迁移为 `config.yml` 并留下 `settings.json.bak`，S1-08 配置读写与展示需以 OMP `Settings` 实际生效来源（`config.yml` / `getConfigFiles()`）为准，不可硬编码仅读 `settings.json`。

---

## 四、下一步准入结论

1. **步骤 1b 强制探针门禁（P1–P5）**：**全部通过**，满足 [ADR-001](../adr/0001-core-tech-stack.md) §三开工前硬条件。
2. **下一阶段**：立即进入 **步骤 2（S1 原型稿设计与真实浏览器实景截图定稿）**，确定桌面端工作台视觉布局、信息架构与核心状态后再启动仓库脚手架与 S1 首批研发。
