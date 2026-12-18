# OMP 版本升级自动化与补丁瘦身规格

> 对应 [桌面端技术架构与路线图](../plans/desktop-architecture-and-roadmap-v1.md#32-标准化-5-步-omp-版本升级-sop) 与 [M2-S1.5 升级门禁](m2-s1.5-sdk-capabilities.md#m2-s2-同版升级门禁)。

## 1. 目标与边界

将 `@oh-my-pi/*` 锁步升级、补丁命中审计、能力/Schema 差异检查、单文件编译冒烟和计时收口收敛为可重复执行的仓库工具 `scripts/upgrade-omp.ts`，同时收减私有 TS 补丁规模，使补丁层仅保留极薄原语钩子与子路径导出，桌面业务逻辑统一收拢至 `packages/worker/src/adapter/`。

- **单一版本真相源**：`@omp-bot/protocol` 导出 `LOCKED_OMP_VERSION`，由 `packages/host-core/src/pipe-client.ts` 与验收脚本共用；`packages/worker/package.json` 精确锁定全部 `@oh-my-pi/*` 依赖（禁用 `^`/`~`）；根 `package.json` 的 `patchedDependencies` 与 `patches/@oh-my-pi%2Fpi-coding-agent@<version>.patch` 同步版本。
- **零自动越权放行**：差异检查默认只报告并阻断，不静默覆写 `scripts/verify-s15-upgrade.allowlist.json`；仅在人工复核差异后显式传入 `--refresh-allowlist`，且满足补丁 `< 600` 行、零 Rust、全部内部选择器均有正式 `selectorDisposition` 时才允许刷新清单。
- **跨平台隔离与磁盘安全**：不硬编码 `D:/tmp`；读取系统临时目录或环境变量 `TEMP`/`TMP`/`TMPDIR`，支持 `BUN_INSTALL_CACHE_DIR` 避免写满系统盘；校验 Bun ≥ 1.4.4。

## 2. CLI 契约与 5 步流水线

入口：`bun scripts/upgrade-omp.ts <targetVersion> [选项]`（亦通过 `bun run upgrade:omp` 暴露）。

| 选项 | 语义 |
| --- | --- |
| `--dry-run` | 仅计算将改动的清单、补丁路径与版本真相源，不写入任何文件，不执行 `bun install` |
| `--skip-registry` | 跳过远端 npm 注册表存在性核对（用于离线或本地缓存演练） |
| `--skip-install` | 跳过 `bun install`（用于手工调整补丁后的复检或已安装态校验） |
| `--refresh-allowlist` | 审核差异后，按当前已安装 SDK 重建 `scripts/verify-s15-upgrade.allowlist.json`（仍执行 600 行与选择器分类门禁） |
| `--verify` | 追加运行 `verify:s15:upgrade`、`build:worker` 与编译态实机冒烟（`verify:m0`） |
| `--out-dir <path>` | 指定升级演练报告目录，默认 `out/upgrade-omp/<from>-to-<to>` |

流水线 5 个阶段按顺序计时并输出结构化 JSON 报告 `report.json`：

1. **锁步提版与补丁迁移**：校验 `targetVersion` 为精确 semver；核对所有锁步 `@oh-my-pi/*` 包及当前平台 `@oh-my-pi/pi-natives-<platform>-<arch>` 在注册表均已发布同版本；同步改写工作区 `@oh-my-pi/*` 依赖、根 `patchedDependencies`、补丁文件名（统一 LF）与 `LOCKED_OMP_VERSION`，并运行 `bun install`。
2. **补丁命中与规模审计**：解析补丁中每个文件分块的增删行数、文件类型与路径合规性（仅允许 TS 源码、`.d.ts`、`package.json` 导出或既有提示边界，禁止 Rust、删除、换名与二进制），严格校验增删合计 `< 600` 行；统计各文件改动量，标记超过阈值的膨胀文件便于持续瘦身。
3. **`SdkAdapter` 契约与类型门禁**：依次运行 `bun run arch:guard`、`bun run typecheck`、协议/Worker/宿主单测及 Slash 目录一致性校验。
4. **能力与 Schema 差异检查**：通过 `verify-s15-upgrade-static.mjs` 与隔离的 `verify-s15-upgrade-runtime.mjs` 采集实际静态与运行时事实（含补丁摘要、选择器、`BUILTIN_TOOL_NAMES`、`HIDDEN_TOOL_NAMES`、受限/关闭/白名单/挂载工具目录、核心设置 Schema、魔法关键词与线程阈值），与当前 `allowlist.json` 做逐路径比对并写入报告。未传 `--refresh-allowlist` 时，任意未审核差异均以非零退出码阻断。
   - 桌面线协议按首次供应商请求时已经挂载的能力验收。`PI_NO_PTY=1` 禁用原生 TUI 终端，不撤销桌面显式注册的执行器；禁用服务的探针中，Bash 相比无宿主时仅多可选布尔参数 `pty` 和对应说明。变更这两项指纹须用两个新会话分别在首请求前挂载和不挂载，对照完整声明，不能复用已缓存声明的会话或跳过哈希检查。
5. **单文件编译与实机冒烟**（`--verify`）：执行 `bun run verify:s15:upgrade`、`bun run build:worker` 与编译态冒烟，记录总耗时对照 **≤ 30 分钟** SLO。

## 3. 补丁瘦身设计（`19.6.1` 487 行 → `19.7.1` 实测 311 行）

遵循「补丁只开极薄 TS 原语钩子与子路径导出，不写桌面业务逻辑」原则，将 4 处膨胀或业务逻辑迁回 `packages/worker/src/adapter/`：

| 改动项 | 原补丁规模 | 瘦身方案 | 业务行为不变约束 |
| --- | --- | --- | --- |
| 移除 `src/async/job-control.ts` 及 `.d.ts` | 46 行（2 文件） | 受控单停直接迁入 `packages/worker/src/adapter/subagent-stop.ts`，调用上游公开的 `AgentRegistry`、`AgentLifecycleManager.release(id, ref, { tombstone: true })`、`agentRunOf` 与 `AsyncJobManager.cancel` | 保持代次、所有者、WorkPool 批作业并行取消及已离开运行识别完全一致 |
| 瘦身 `src/launch/services.ts` | 87 行 | 将 `SessionServiceLeases` 状态机迁回 `packages/worker/src/adapter/service-leases.ts`；补丁仅暴露 `serviceLeaseHooks` WeakMap 与 3 处单行钩子（`onReconnect`、`open`、`startService`），传出 `subscribe` 回调 | 保持 `snapshot`、`refresh`、断连续租、`stopCapability`、冻结与仅释本会话租约一致，移除 `session-runtime.ts` 中的手写 `declare module` |
| 瘦身 `src/task/structured-subagent.ts` | 91 行 | 在 `SubagentHostPolicy` 增补可选 `run` / `outcome` 钩子；`task:subagent:outcome` 帧组装与 `try/catch` 结算迁入 `packages/worker/src/adapter/subagent-dispatch.ts`，`structured-subagent.ts` 仅保留薄委托 | 保持 `outcomeId`、`batchKey`、未获许可即中止及 WorkPool 续轮结算一致 |
| 瘦身 `src/discovery/helpers.ts` | 26 行 | 不重写上游 19 行 `spawns` 解析，仅在 `spawns === undefined && Object.hasOwn(frontmatter, "spawns")` 时收窄为 `[]` 并修剪空项 | 显式空值或无效 `spawns` 仍禁派，缺省 `spawns` 且含 `task` 仍保留原兼容逻辑 |

### 3.1 同版补丁回收与接入实验（19.7.1）

- 原版、项目基线和每张候选在独立安装目录验证。逐项审阅安装来源、导出、类型、选择器、运行时差异和单文件首帧；所有门槛沿用正式升级流程，禁止在项目安装目录手改 SDK。失败候选不带回补丁、锁或指纹。
- 单文件首帧探针不依赖源码目录；锁定版本从 Worker 清单静态导入。候选路径、实际版本、首帧协议和根目录隔离仍逐项核验。
- 导出映射只在源码、声明及运行时均由原生通配路径等价提供时移除，生产和验证入口同查。桌面 WorkPool 每项新建，首轮必须保留所属 Eval 调用、批次、取消与唯一结算；不注册桌面宿主时仍可续轮，不能影响别处的共享任务内容。
- 热调度只在隔离副本验证同一实例能否接入受管投递，不改原生策略。若需变更原生移除、重试语义或扩大权限，撤候选；不以回收额度批准新补丁。批准切换前须保全未确认退回、跨会话唤醒与桌面记录。

## 4. 验收与回滚标准

1. **脚本单测**：`bun test scripts/upgrade-omp.test.ts` 全绿，覆盖锁步发现、非法版本阻断、`--dry-run` 零副作用、补丁迁移与 LF 归一化、600 行红线阻断、未分类选择器阻断与清单刷新守卫。
2. **真实升版演练（`19.6.1 → 19.7.1`）**：
   - 全流程演练计时 **≤ 30 分钟**，留存 `out/upgrade-omp/19.6.1-to-19.7.1/report.json`；
   - 补丁增删合计显著低于 487 行且 `< 600` 行，零 Rust；
   - `arch:guard`、`typecheck`、`verify:s15:upgrade`、`verify-s15-upgrade.test.mjs`、`build:worker`、`build:desktop`、全量单元与契约测试及编译态冒烟全部通过。
3. **成对回滚验证**：
   - 使用实际编译的 `19.6.1` 与 `19.7.1` 两个单文件 Worker：验证新版宿主（锁定 `19.7.1`）拒绝旧版 `19.6.1` Worker（报 `VERSION_MISMATCH`）；验证成对切换时跨版本冷读新旧会话 JSONL 均为 0 Worker、文件 SHA-256 不变、无操作重放。

## 5. 收口与验收记录（`19.6.1 → 19.7.0 → 19.7.1`，2026-12-17）

### 5.1 实测结果与耗时

- **完整中间版本语义/安全/瘦身审计（`19.7.0` + `19.7.1`）**：
  - 经 npm 全版本枚举确认 `(19.6.1, 19.7.1]` 含 `19.7.0` 与 `19.7.1` 两版（完整抓取与信号清单见 `out/upgrade-omp/19.6.1-to-19.7.1/changelog-audit.md`）。
  - **已收敛兼容缺口**：
    1. `computer` 敏感确认分类（`19.7.0`）：[computer-approval.ts](../../packages/worker/src/adapter/computer-approval.ts) 补齐 `supervisor.ts` 全部 7 类 `ComputerConsent`（`control`、`captureScoped`、`frames`、`gesture`、`paste`、`viewer`、`systemAudio`）及未知确认安全兜底的简体中文标题与脱敏说明，杜绝系统录音/连续截屏/粘贴误标为前台接管；[computer-trace.ts](../../packages/worker/src/adapter/computer-trace.ts)、[computer.ts](../../packages/protocol/src/computer.ts) 与 [computer-record.tsx](../../apps/desktop/src/renderer/stream/computer-record.tsx) 补齐 `captureScoped`/`frames`/`viewerScreenshot` 截图归属及 `canvas`/`audio` 活动与确认文案。
    2. `read` 内部 URL JSON 选择器（`19.7.1` `#23187`）：[read-routes.ts](../../packages/worker/src/adapter/read-routes.ts) 补齐 `git://show` 及可定位文件型内部协议（`skill://`、`rule://`、`memory://` 等）的 `?q=` 归类，并按上游规则过滤 `#fragment` 与非选择器查询键。
    3. 审批调用身份透传（`19.7.1` `#22870`）：[types.ts](../../packages/protocol/src/types.ts)、[ui-bridge.ts](../../packages/worker/src/adapter/ui-bridge.ts) 与 [tool-approval.ts](../../packages/worker/src/adapter/tool-approval.ts) 透传原生 `toolCallId` 与 `parentToolCallId`。
  - **已执行过期兼容逻辑瘦身**：
    1. 移除 [computer-approval.ts](../../packages/worker/src/adapter/computer-approval.ts) 中 `computer.control: "allow" → "prompt"` 的配置叠层绕过与强转（`19.7.1` `supervisor.ts` 已原生强制所有确认不因 `allow` 跳过）。
    2. 移除 [provider-usage-view.ts](../../packages/worker/src/adapter/provider-usage-view.ts) 中硬编码 `litellm`/`openai-codex` 名称覆盖表（`19.7.0` `providerDisplayName` 已原生提供）。
    3. 核实并更新 4 处仍有效兼容项的过时 `19.6.1` 注释；路线图 M3 同步注明 `#22870` 与 `#22962` 已由上游原生满足。
- **复用 Skill 沉淀**：已将完整 6 阶段升级 SOP（含自动化 Agent 监听脚本、多通道防限流 Changelog 抓取、四维审计清单、门禁与转人工闸门，以及预留的发布打包扩展位）沉淀为仓库级技能 [`.agents/skills/omp-sdk-upgrade/SKILL.md`](../../.agents/skills/omp-sdk-upgrade/SKILL.md)。

- **补丁瘦身实绩**：`patches/@oh-my-pi%2Fpi-coding-agent@19.7.1.patch` 合计 **311 行（+257 / -54，23 文件，零 Rust，0 个文件 ≥ 40 行）**，较 `19.6.1`（487 行 / 25 文件）减少 **176 行（-36.1%）**，距 600 行红线余量 **289 行**。
- **上游 `19.7.1` 实际变化适配**：
  - `SdkAdapter` 单点适配 3 处 API 变更：`refreshBaseSystemPrompt` → `proposeHeadRefresh`（`computer-policy.ts`、`session-tools.ts`）；`providerConnectedName` → `authPolicyFor(id) ? providerDisplayName(id) : ...`（`provider-directory.ts`、`provider-usage-view.ts`）；移除失效调用 `session.agent.appendOnlyContext?.invalidateForModelChange()`（`session-models.ts`）。
  - 桌面内置 Slash 目录同步 3 处上游变更：`+wrapped`（`tuiOnly`）、`+reload`（别名 `refresh`）、`-reload-plugins`（总计 96 条命令、45 条 `tuiOnly`、11 条别名）。
  - 运行时能力与 Schema 差异仅 4 项（`sdkVersion` 及 `eval`/`glob`/`todo` 的 `descriptionSha256` 文本更新）；20 处内部选择器、全部工具参数 Schema、38 项审计设置默认值及魔法关键词均零漂移。
- **端到端升级演练耗时（目标 ≤ 30 分钟）**：
  - 冷缓存 `bun install`（含 166.65 MiB `pi-natives-win32-x64`）：`438.7 s`（约 7.3 分钟）。
  - `upgrade:omp 19.7.1 --skip-install --skip-registry --refresh-allowlist --verify`（补丁审计 + 架构/类型/234 项核心契约单测 + 能力差异复核与清单刷新 + `verify:s15:upgrade` + `build:worker` 336.42 MiB 单文件编译 + `verify:m0` 真实流式/工具冒烟）：`292.0 s`（约 4.9 分钟，证据见 `out/upgrade-omp/19.6.1-to-19.7.1/report.json`）。
  - 自动化全链路合计约 **12.2 分钟**，满足 ≤ 30 分钟 SLO。
- **全量验证通过清单**：
  - `bun install --frozen-lockfile`：通过（453 installs / 497 packages 无漂移）。
  - `bun run arch:guard`：通过（427 个 TS/TSX 文件，0 项违规）。
  - `bun run typecheck`：通过（0 错误）。
  - `bun run test`：**499 pass / 0 fail**（110 文件，2596 次断言，覆盖协议/Worker/宿主/桌面渲染层含 `read-row.test.tsx`、`computer-policy.test.ts`、`computer-record.test.tsx`、`read-routes.test.ts`）。
  - `bun test scripts/upgrade-omp.test.ts`：**5 pass / 0 fail**（26 次断言）。
  - `bun --no-env-file test scripts/verify-s15-upgrade.test.mjs`：**8 pass / 0 fail**（23 次断言）。
  - `bun run verify:s15:upgrade`：`SDK 19.7.1：补丁、入口、运行时目录及供应商线协议无未审核差异`。
  - `bun run verify:m0`、`bun run verify:m1`（5 场景）、`bun run build:desktop` 与 `bun run verify:desktop:read`（`19.7.1` 单文件 Worker + 离屏 Electron）：全部通过，退出后 0 残留 Worker 进程。
  - `bun scripts/verify-omp-rollback.mjs`（实测 `19.6.1 ↔ 19.7.1` 双二进制成对回滚）：通过（`VERSION_MISMATCH` 准确拦截、跨版本冷读 0 Worker、历史文件 SHA-256 不变、后台脚本仅执行 1 次无重放，证据见 `out/upgrade-omp/19.6.1-to-19.7.1/rollback.json`）。

### 5.2 遗留技术债

| 编号 | 遗留项 | 影响 | 是否阻塞放行 | 后续处理安排 |
| --- | --- | --- | --- | --- |
| TD-1 | 现有 311 行 / 23 文件私有 TS 补丁仍依赖 `19.7.1` 内部实现接缝（以 `src/task/*`、`src/daemon/units.ts` 与 `src/sdk.ts` 为主） | 后续 OMP 大版本重构内部文件时需手工变基部分补丁分块 | 否（当前 311 < 600 行，余量 289 行） | M3 引入编排与 PTY 钩子时持续严守 < 600 行红线，并将通用原语向官方仓库上游收敛 |
| TD-2 | 部分 M2-S1.5 历史独立探针脚本（如 `packages/worker/src/adapter/verification/{entries,eval-isolation,magic-runtime,notify-widgets,search-gate}.mjs` 与 `scripts/verify-s15-{expiry,jobs-runtime,notify,notify-widgets}.mjs`）仍保留字面量 `'19.6.1'` | 常规回归与 `upgrade:omp` 不受影响；若直接重跑旧 M2-S1.5 独立验收脚本会因版本字面量报错 | 否 | 后续需要复用某条历史独立探针时一并改为读取 `@omp-bot/protocol` 的 `LOCKED_OMP_VERSION` |
| TD-3 | `packages/worker/src/adapter/service-leases.ts` 含 4 行局部 `declare module "@oh-my-pi/pi-coding-agent/launch/services"` 声明补齐 `serviceLeaseHooks` | 仅限单一适配文件，无跨模块扩散 | 否 | 若后续为 `dist/types/launch/services.d.ts` 补齐类型或上游原生合入钩子后即可删除 |

### 5.3 剩余问题

- **本期剩余问题**：无阻塞项。
  - 说明：`bun run verify:desktop:visual` 中 96/96 对照均正常渲染且 0 页面错误、3/3 Worker 已回收，本次改动的 `05-tools-read-rows` 四视口（宽/窄 × 深/浅）及 `read-preview` 实景截图已人工复核通过；`visual.mjs` 报告的其余差异属于 M2-S2 既定交互演进（模型选择器、气泡宽度与右栏概览等）与冻结 M2-S1 原型的历史基线差异，不属本次读取行或升版回归。
- **原定后续工作（非本期遗留）**：Windows x64 连续 3 天真实编码长期稳定性验证（单独排期）；Phase 2（M3）编排层与交互 Bash PTY（编码前按前端原型与交互先行契约开展当期采访）。
