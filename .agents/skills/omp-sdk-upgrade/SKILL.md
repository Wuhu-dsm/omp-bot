---
name: omp-sdk-upgrade
description: >-
  End-to-end SOP for monitoring, auditing, upgrading, slimming, and verifying the locked
  `@oh-my-pi/*` (OMP) SDK inside `omp-bot`. Use whenever checking whether a newer OMP release
  exists on npm, upgrading `@oh-my-pi/*` across one or more intermediate versions, analyzing
  upstream changelogs (breaking changes, type/API shifts, semantic & security behavior,
  compatibility gaps, and slimming/patch-removal opportunities), running `bun run upgrade:omp`,
  refreshing `verify-s15-upgrade.allowlist.json`, rebuilding the single-file Worker and Electron
  desktop, or executing paired rollback verification—both for interactive engineers and for
  autonomous monitoring/upgrade agents.
---

# OMP SDK 升级与兼容性审计 SOP

本技能封装 `omp-bot` 将底层 `@oh-my-pi/*` SDK 从当前锁定版升至新稳定版的完整可复用流水线。核心原则：**不只修到编译通过，必须穷举全部中间版本做语义、类型、安全边界与瘦身审计，再经全量门禁与成对回滚放行**。

> 当前仓库尚未接入正式安装包/发布流水线，**阶段 6（发布打包）暂为预留扩展位**；阶段 0–5 已可由人工或后台监听 Agent 端到端自动执行。

---

## 环境前置约束（Windows 与多平台通用）

1. **Bun ≥ 1.4.4**：执行任何依赖安装、测试或单文件编译前确认 `bun --version`。在 Windows 本机若 PATH 命中旧版 Bun，先将 `$env:USERPROFILE\.bun\bin` 置顶。
2. **磁盘隔离**：当系统盘余量偏紧时，显式设置 `TEMP`、`TMP`、`TMPDIR` 与 `BUN_INSTALL_CACHE_DIR` 到大容量分区（不要硬编码写入仓库脚本）。
3. **不碰无关进程与改动**：严禁结束其他工作树的 Worker 进程；保持与升版无关的本地改动原样不动；所有端到端验证默认离屏执行。

---

## 阶段 0：版本监听与中间版本枚举

运行技能内置脚本检查新版本并拉取 `(fromVersion, toVersion]` 全部中间版本的发布说明：

```bash
# 1) 监听模式（适合定时/自动化 Agent 轮询）：输出 JSON，判断是否存在更新
bun .agents/skills/omp-sdk-upgrade/scripts/fetch-changelog.ts --check

# 2) 审计模式：枚举所有中间版本并生成结构化审计底稿
bun .agents/skills/omp-sdk-upgrade/scripts/fetch-changelog.ts \
  --from <currentVersion> \
  --to <targetVersion> \
  --out out/upgrade-omp/<from>-to-<to>/changelog-audit.md
```

确认以下事实后再继续：
- 目标版本为精确稳定 semver（禁用 `^`、`~` 及预发布标签，除非用户显式要求）。
- 工作区引用的全部 `@oh-my-pi/*` 包及当前平台 `@oh-my-pi/pi-natives-<platform>-<arch>` 在 npm 均已发布同一精确版本。
- 列表中没有漏掉任何中间版本（例如 `19.6.1 → 19.7.1` 必须包含 `19.7.0` 与 `19.7.1`）。

> 若需保留回滚基线，在改写依赖之前，先把当前已编译的旧版 `dist/worker/omp-bot-worker(.exe)` 备份至隔离临时目录，供阶段 5 做真双二进制成对回滚验证。

---

## 阶段 1：中间版本全面审计（语义、类型、安全与瘦身）

**在真正放行升级前，必须逐版通读 `changelog-audit.md` 并对照已安装（或临时解包）的目标 SDK 源码完成四维审计**。详细核对项见 [references/audit-checklist.md](references/audit-checklist.md)。

按以下 4 个维度输出书面审计表（缺一不可）：

1. **破坏性变更与类型/API 漂移**：移除或改名的导出、设置项、方法签名、子路径（例如 `refreshBaseSystemPrompt → proposeHeadRefresh`、`providerConnectedName → providerDisplayName`、`splitBtwInject` 迁移路径）。
2. **语义与安全边界变化（`tsc` 查不出来的缺陷）**：
   - 权限与敏感确认类别变化（如 `tools/computer/supervisor.ts` 新增 `ComputerConsent` 确认类型、审批弹窗文案与 `allow/deny` 语义）。
   - 工具细节结构与内部协议路由变化（如 `read` 支持新协议 `?q=`、`edit` 部分失败 Diff、`task` 新增 `wake`、Eval 嵌套图片回传）。
   - 提示词前缀缓存与热刷新语义变化（如 `proposeHeadRefresh` 在热缓存下延迟折叠）。
   - 内置 Slash 命令增删改名（对照 `apps/desktop/src/renderer/composer/actions/catalog.ts`）。
3. **过期兼容逻辑与私有补丁瘦身审计**：
   - 逐文件核查 `patches/@oh-my-pi%2Fpi-coding-agent@*.patch` 中每一块改动：凡上游已原生提供等价钩子或已修复缺陷的，**直接删除对应补丁块**。
   - 扫描 `packages/worker/src/adapter/` 中针对旧版 SDK 的绕过/叠层/硬编码表（搜索旧版本号、硬编码回退表、`settings.overlay`、`declare module` 等），凡新版本已原生解决的一律删减。
4. **未来阶段路线图同步**：若新版本原生补齐了后续里程碑计划中的补丁项（如 `19.7.1` `#22870` 原生提供审批 `toolCallId`/`parentToolCallId`），同步更新路线图文档，避免重复造补丁。

---

## 阶段 2：锁步提版与补丁迁移

使用仓库标准升级入口执行预演与提版：

```bash
# 先 dry-run 预览改动范围（零副作用）
bun run upgrade:omp <targetVersion> --dry-run

# 正式锁步提版 + 安装依赖 + 补丁规模审计 + 初步契约与差异报告（不刷新 allowlist）
bun run upgrade:omp <targetVersion> --out-dir out/upgrade-omp/<from>-to-<to>
```

补丁迁移硬约束：
- `patches/@oh-my-pi%2Fpi-coding-agent@<targetVersion>.patch` 统一 LF 换行；若补丁在新版源码上有上下文偏移，在隔离临时目录基于干净新版 tarball 重新生成并验证 `git apply --check`。
- 严守红线：**增删合计 `< 600` 行、零 Rust、仅允许必要 TS 原语/类型/导出边界**，禁止把桌面业务逻辑写进补丁（应迁至 `packages/worker/src/adapter/`）。
- 确保 `@omp-bot/protocol` 的 `LOCKED_OMP_VERSION`、`packages/worker/package.json`、根 `package.json` `patchedDependencies` 与 `bun.lock` 全部精确锁至 `<targetVersion>`。

---

## 阶段 3：Spec 先行与兼容缺口收敛

按照阶段 1 的审计结论与阶段 2 暴露的类型/测试/差异问题，按严格顺序收口：

1. **Spec 先行**：凡涉及协议字段、权限确认边界、工具投影规则或桌面展示行为变化的，先更新对应 `docs/specs/*.md` 再改代码。
2. **集中收敛在 `SdkAdapter` 边界**：尽量把 SDK API 适配收敛在 `packages/worker/src/adapter/` 单一适配层，不把 `@oh-my-pi/*` 导入泄漏至 `protocol`、`host-core` 或 `apps/desktop`。
3. **同步前端契约（若涉及）**：若上游改变了内置 Slash 目录、协议联合类型或展示标签（均须为自然简体中文），同步更新 `apps/desktop/src/` 与对应单测/E2E。若涉及界面视觉结构调整，必须先确认原型并交付离屏真实渲染截图。
4. **执行瘦身**：删除阶段 1 确认为过期的兼容绕过、硬编码表与可被上游替代的补丁块，同时把仍有效兼容项的过时版本号注释更新至最新已核对版本。
5. **补齐定向单测**：为每一项新收敛的兼容缺口和瘦身点补充回归单测（涵盖正例与反例）。

---

## 阶段 4：差异人工/规则复核与全量门禁验证

1. **逐项复核能力与 Schema 差异**：检查 `out/upgrade-omp/<from>-to-<to>/report.json` 中的 `staticDifferences` 与 `runtimeDifferences`，确认：
   - 无未分类的内部进程选择器（`selectorDisposition` 必须全覆盖）；
   - 无越权开放的顶层工具、Bash 挂载、Eval 前奏或核心设置默认值漂移；
   - 无破坏性的工具参数 Schema 变更。
2. **显式刷新清单并跑编译态冒烟**：仅在全部差异确认合理后执行：
   ```bash
   bun run upgrade:omp <targetVersion> \
     --skip-install --skip-registry --refresh-allowlist --verify \
     --out-dir out/upgrade-omp/<from>-to-<to>
   ```
3. **全量仓库验证（必须全绿）**：
   - `bun install --frozen-lockfile`（锁文件可复现）
   - `bun run arch:guard`（依赖 DAG、边界与单文件 ≤ 400 行守卫）
   - `bun run typecheck`
   - `bun run test`（全工作区含桌面端单测）
   - `bun test scripts/upgrade-omp.test.ts`
   - `bun --no-env-file test scripts/verify-s15-upgrade.test.mjs`
   - `bun run verify:s15:upgrade`
   - `bun run verify:m1`（多会话进程池与冷读 5 场景，0 残留进程）
   - `bun run build:desktop`（以及涉及 UI/读取行/输入器时的对应离屏 E2E，如 `bun run verify:desktop:read`）

---

## 阶段 5：成对回滚验证与收口记录

1. **实机双二进制成对回滚**：使用阶段 0 备份的旧版单文件 Worker 与新版 `dist/worker/omp-bot-worker(.exe)` 执行：
   ```bash
   bun scripts/verify-omp-rollback.mjs \
     <backupOldWorkerPath> \
     dist/worker/omp-bot-worker.exe \
     out/upgrade-omp/<from>-to-<to>/rollback.json
   ```
   确认：新版宿主拒绝旧版 Worker（`VERSION_MISMATCH`）、跨版本冷读 0 Worker、历史 JSONL SHA-256 不变、后台作业 0 重放。
2. **耗时与收口文档**：对照 **≤ 30 分钟**小版本演练 SLO，在 `docs/specs/omp-upgrade-automation.md` 与 `docs/plans/desktop-architecture-and-roadmap-v1.md` 更新实测数据、补丁行数变化、中间版本审计摘要，以及明确的**「遗留技术债」**与**「剩余问题」**（无也要写「无」）。
3. **清理临时文件**：移除本次演练在系统临时目录创建的解包/备份文件夹。

---

## 阶段 6：自动发布打包（预留扩展位 · 当前跳过）

正式桌面安装包签名、GitHub Release 创建与自动发布流水线尚未定型，当前执行完阶段 5 即收口交付。面向未来自动监听/升级/发包 Agent 的输入输出契约、退出码与人工介入闸门，见 [references/automation-contract.md](references/automation-contract.md)。

---

## 自动化 Agent 强制暂停 / 转人工闸门

当本技能运行在无人值守自动化 Agent 中时，遇到以下任一情况**必须立即中止自动升级并输出结构化阻断报告，禁止强行刷新 allowlist 或合入**：

- 补丁增删合计 `≥ 600` 行，或需要修改任何 Rust / 非白名单文件。
- 发现未分类的内部 CLI 选择器（`unclassified`）或工具准入面扩大（新增默认开放工具/前奏）。
- 上游新增面向用户的安全敏感确认（如新硬件/音频/截屏/接管权限）或破坏性 UI 交互变化，需要产品文案或原型确认。
- 任何全量门禁（`arch:guard`、`typecheck`、`test`、`verify:s15:upgrade`、`verify:m0`、`verify:m1`、`verify-omp-rollback.mjs`）失败且无法在合规边界内修复。
