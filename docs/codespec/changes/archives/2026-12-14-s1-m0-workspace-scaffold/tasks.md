# [S1-M0] 任务清单

> 本清单为 `S1-M0` 可执行文件级工作单元与验收门禁。
> 注：以下验证命令均为 **`S1-M0` 完成后才会存在的根脚本**，当前仓库尚未引入 `package.json`。
> **顺序红线**：必须先完成步骤 6（全链路退出验证通过并实测冷跑 ≤ 15 秒），**再**执行步骤 7（文档同步、合入与归档）。

---

## 1. 工作区根配置、五宿主编译与独立 Bun 轨清单（依赖：无）

- [ ] 实测本机 `node -v`（要求 `>=24`）与 `pnpm -v`，创建根 `package.json`（`private: true`、`type: "module"`、`packageManager`、精确锁定 `devDependencies.typescript = "6.0.3"` 及 `typecheck`/`lint`/`check:boundaries`/`test`/`verify` 脚本）
- [ ] 创建 `pnpm-workspace.yaml`（仅包含 `packages/*`、`apps/*`，不包含 `runtime/bun-worker`）
- [ ] 创建 `tsconfig.base.json`（严格模式 `strict: true`、`noUncheckedIndexedAccess: true`、`exactOptionalPropertyTypes: true`、`isolatedModules: true`）与 `tsconfig.test.json`（专供测试文件编译，全部 6 套生产 `tsconfig` 均排除测试目录）
- [ ] 创建 `biome.json`（对齐 `docs/codespec/guidelines/coding.md` 缩进、引号、未使用变量与导入整理规则）
- [ ] 创建 `vitest.config.ts`（显式覆盖 `packages/**`、`apps/**` 与 `scripts/**` 测试发现）
- [ ] 创建独立受管 Bun 轨唯一权威清单 `runtime/bun-worker/package.json`（精确锁死 `@oh-my-pi/pi-coding-agent`、11 个同版本子包及全部平台 `.node` 叶子包为 `"19.6.0"`，含主首发平台 `@oh-my-pi/pi-natives-win32-x64`）
- [ ] 更新 `.gitignore`（补充 `node_modules/`、`dist/`、`.vite/`、`coverage/`、`runtime/bun-worker/node_modules/`，保留既有 `attachments/` 规则）

## 2. 基于 TS 编译器 AST 的静态架构边界守卫（依赖：步骤 1）

- [ ] 创建 `scripts/check-boundaries.mjs`，基于锁定的 `typescript@6.0.3` Compiler API 与 `builtinModules` 实现全部 5 类确定性静态检查并输出中文错误定位：
  - 检查 1（SDK 隔离与精确锁）：根及所有工作区 `package.json` 全依赖段严禁出现 `@oh-my-pi/*`；`runtime/bun-worker/package.json` 对照永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 校验主包 + 11 子包 + 平台 `.node` 叶子包全部精确等于 `"19.6.0"`；非 `packages/worker/src/**` 源码 AST 严禁任何形式导入 `@oh-my-pi/*`；
  - 检查 2（Preload 可达闭包与零 Node 全局自由标识符）：禁止 `packages/contracts/src/**`、`apps/web/src/**`、`apps/desktop/src/preload/**` 导入任何 Node 内置模块；递归追踪 `apps/desktop/src/preload/**` 完整可达静态依赖闭包拒绝 Node 内置、非字面量 `import(expr)` 与 `@oh-my-pi/*`；并在 `preload/**` 与 `contracts/src/**` AST 中禁止引用 Node 全局自由标识符（`Buffer`/`process`/`global`/`setImmediate`/`__dirname`/`__filename`/`require`/`module`/`exports`）；
  - 检查 3（单向依赖与防逃逸）：校验包依赖有向无环图与 `ts.resolveModuleName` 解析结果（禁止 `tsconfig.paths` 或 `../../` 绕过包边界）；
  - 检查 4（单文件 400 行上限）：扫描 `packages/*/src/**/*.{ts,tsx,mts,cts}` 与 `apps/*/src/**/*.{ts,tsx,mts,cts}`，排除 `*.test.ts`、`*.test.tsx`、`**/__tests__/**` 与 `*.d.ts`；
  - 检查 5（中文 TSDoc）：校验 `packages/contracts/src/**/*.ts` 导出的接口成员与公开契约对象字段均含中文 TSDoc。
- [ ] 编写 `scripts/__tests__/check-boundaries.test.ts`：先断言守卫能真实解析并通过一份完整合法工作区夹具（输出已解析文件数 > 0 且退出码 `0`，防启动崩溃误判），再逐项覆盖全部 5 类违规合成夹具（必含：Preload 经同包 helper 或 `@omp-bot/contracts` 传递导入 `node:fs`、Preload 引用全局 `Buffer`/`process`、`runtime/bun-worker/package.json` 浮动版本/缺 `.node` 叶子包、`packages/worker/package.json` 误写 `@oh-my-pi/*`、超 400 行 `.mts` 源文件 vs 超 400 行 `.test.tsx` 豁免、缺中文 TSDoc）。

## 3. 核心契约包 `@omp-bot/contracts`（依赖：步骤 1）

- [ ] 初始化 `packages/contracts/package.json` 与宿主无关 `packages/contracts/tsconfig.json`（`types: []`）
- [ ] 实现 `packages/contracts/src/validators.ts`（`ValidationResult<T>`、`ContractValidationError`、`measureJsonUtf8Bytes` 与防拆代理对的 JSON 字节预算截断纯函数）
- [ ] 实现 `packages/contracts/src/lease.ts`（从 `0` 起步且断连必须递增新租约的定向 `SessionLeaseHeader`、`SequenceTracker` 四元组单调/首帧非 `0`/过期租约/重复/缺口校验、双向 `WorkerToDaemonFrame` 与 `DaemonToWorkerFrame` 含 `deliver_scheduled_prompt` 与 `ui_state_sync`）
- [ ] 实现 `packages/contracts/src/events.ts`（逐字对齐 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 的 36 顶层 + 13 增量子事件，区分 SDK 原始载荷与线上投影 DTO、支持 JSON 缺省/`null` 字段、真实 `agent_pause`、`queue_update`、`retry_fallback_applied/succeeded`、`cache_warming_start/end`、`tool_execution_end` 等校验器）
- [ ] 实现 `packages/contracts/src/extension-ui.ts`（8 类阻塞原语逐原语响应联合——含无载荷 `askDialog` `{ kind: "chat" }` 与超时带答案、`formDialog` / `declinableFormDialog` 强类型 `OptionNoteDto[]` 与字段图片引用 `images` + 超时带答案、按原请求核验授权范围与单次消费的 `approve` 校验器、`extension_ui_cancel`、重连待处理快照，以及 8 类单向 `extension_ui_signal`、2 类同步镜像状态 `ui_state_sync`、1 项 S1 省略 `openTerminal` 与 13 项划出表）
- [ ] 实现 `packages/contracts/src/artifacts.ts`（`ARTIFACT_SPILL_THRESHOLD_BYTES = 262144`、`IPC_MAX_TOOL_SPILLED_FRAME_BYTES = 4096`、`IPC_MAX_CONTROL_FRAME_BYTES = 65536`、通用 6 通道 `ArtifactRef`、按最终 `JSON.stringify` UTF-8 字节动态缩减预览纯函数与帧预算校验器）
- [ ] 实现 `packages/contracts/src/outcomes.ts`（`OperationIdentity`、`OperationLedgerRecord`、`outcome_unknown` 强制 `autoRetryForbidden: true` 与目标说明校验、`adjudicateDisconnectOutcomes` 失联裁决与 `reconcileLateOutcome` 迟到回执对账纯函数）
- [ ] 实现 `packages/contracts/src/worker-lifecycle.ts`（四态 `cold | starting | hot | draining`、完整 10 项钉住原因含 `parked_subagent` 与 `paused_session`、独立 `exitConfirmed` 与 `isolationState` 不变量校验纯函数）
- [ ] 实现 `packages/contracts/src/session-meta.ts`（GUI 会话元数据、终端导入与历史分叉 `inheritedSchedulesPolicy: "disabled_until_reconfirmed"` 判定及撤回文件还原资格判定纯函数）
- [ ] 实现 `packages/contracts/src/ui-protocol.ts`（`omp-botd ↔ UI` 强类型判别联合 `UiCommandEnvelope`、`UiEventEnvelope`（`payload: UiProjectedEvent`）、`UiErrorEnvelope` 与 `UiReconnectSnapshot` 载荷级校验纯函数）
- [ ] 实现 `packages/contracts/src/index.ts`（统一公开出口）

## 4. `packages/worker` 骨架与其余三包五宿主编译骨架（依赖：步骤 3）

- [ ] 初始化 `packages/worker/package.json`（零 `@oh-my-pi/*` 声明，仅依赖 `@omp-bot/contracts`）与 `packages/worker/tsconfig.json`（`ES2024` + `Bundler`）
- [ ] 实现 `packages/worker/src/runtime-manifest.ts`（对照 `v19.6.0` 清单与受管 Bun `>=1.4.4` 的纯函数校验器与中文诊断）
- [ ] 实现 `packages/worker/src/session-dir-guard.ts`（规范化输入分桶编码纯函数 `computeSessionBucketName` 与**必填双根**隔离守卫 `resolveGuardedGuiSessionDir`）
- [ ] 实现 `packages/worker/src/index.ts`
- [ ] 初始化 `packages/daemon`（`tsconfig.json` Node 24 / `NodeNext`）、`apps/web`（`tsconfig.json` DOM / `Bundler`）、`apps/desktop`（分离 `tsconfig.main.json` Node 24 与 `tsconfig.preload.json` DOM + `types: []`，含 `src/main/index.ts` 与零 Node 依赖 `src/preload/index.ts`）最小可编译骨架

## 5. 全量单元测试与黄金快照回归（依赖：步骤 2–4）

- [ ] `packages/contracts/src/__tests__/golden-alignment.test.ts`：读取永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 对 36 顶层、13 子事件、8 阻塞原语、8 单向信号、2 同步镜像、1 项 S1 省略与 13 划出项做双向精确差集断言；覆盖 `JSON.parse(JSON.stringify(evt))` 往返（`auto_compaction_end.result` / `thinking_level_changed.thinkingLevel` 缺省与 `null`）、`agent_pause` 4 组回归、`queue_update`、`retry_fallback_*`、`message_update` 增量无 `partial`、无载荷 `askDialog` `{ kind: "chat" }` 正例与超时带答案提交、`formDialog`/`declinableFormDialog` 带字段图片引用 `images` 与 `OptionNoteDto` 往返、`approve` 按原请求授权范围越权反例与单次消费拦截
- [ ] `packages/contracts/src/__tests__/lease-artifacts-outcomes.test.ts`：覆盖从 `0` 起步定向 `seq`（含首帧为 `1` 报错、断连后以新租约归 `0` 恢复、旧租约迟到拒收、单调度源 `deliver_scheduled_prompt` 派发命令）、双 30 MiB + `40,037 B` 残余正文 + **1536 个控制字符 JSON 转义动态缩减**（整帧 JSON ≤ 4096 B）+ **5 KiB 排队文本 / 长回复 / 图片 / 审批详情通用外置**（整帧 JSON ≤ 65536 B 且无 `seq_gap`）、写后回执前崩溃 `adjudicateDisconnectOutcomes` + `reconcileLateOutcome`、四态机全矩阵、终端导入前禁用文件还原与导入/分叉继承定时任务默认停用判定
- [ ] `packages/contracts/src/__tests__/ui-protocol.test.ts`：覆盖 `omp-botd ↔ UI` 强类型判别联合 `UiCommand`（含 `switch_branch`、`sync_ui_state`、`respond_ui`）与 `UiProjectedEvent` 载荷级正反例、缺令牌/坏 `Origin`/重复 `clientRequestId` 错误码与断线重连待处理快照
- [ ] `packages/worker/src/__tests__/session-dir-guard.test.ts`：逐字节比对 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 全部 9 组 Windows/POSIX 黄金向量，覆盖必填双根重合/包含、Windows 大小写、尾斜杠与 `..` 路径穿越拒绝
- [ ] `packages/worker/src/__tests__/runtime-manifest.test.ts`：覆盖受管 Bun 低于 `1.4.4`、OMP 偏离 `19.6.0` 与缺少必需子包/叶子包的中文诊断
- [ ] `scripts/__tests__/tsconfig-isolation.test.ts`：在导入了窄 `contextBridge` 桥接声明的 Preload 夹具与 `contracts` 夹具中调用锁定版 `typescript@6.0.3` `tsc --noEmit`，断言引用 `Buffer`/`process` 命中 **`TS2591`** 诊断且精确定位目标标识符与文件位置，同时验证生产 `tsconfig` 排除测试文件

## 6. 全链路退出验证（必须先于步骤 7 执行！依赖：步骤 1–5）

- [ ] 执行 `pnpm install`（确认锁文件干净、零 `@oh-my-pi/*` 污染 Node 依赖树，且安装的 `typescript` 版本严格为 `6.0.3`）
- [ ] **预热前首次计时执行** `pnpm verify`（顺序运行 `check:boundaries` + `lint` + `typecheck` + `test`，不含 `pnpm install` 耗时），实测记录冷跑总耗时（要求 ≤ 15 秒）并确认全部绿灯

## 7. 文档同步与变更归档（仅在步骤 6 全部通过后执行）

- [ ] 同步更新 `AGENTS.md`（实际包目录树、包边界与真实可用脚本命令）与 `README.md`（快速开始与目录结构）
- [ ] 同步更新 `docs/codespec/service_context.md`、`docs/codespec/guidelines/coding.md` 与 `docs/codespec/guidelines/unittest.md`（替换待定占位，登记真实工具链与校验命令）
- [ ] 按目标小节标题将 `delta-spec.md` 与 `delta-design.md` 合入全量 `docs/codespec/specs/spec.md` 与 `docs/codespec/specs/design.md`
- [ ] 将本变更目录归档至 `docs/codespec/changes/archives/YYYY-MM-DD-s1-m0-workspace-scaffold/`，并在归档完成后再次执行 `pnpm verify` 确认永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 与全部守卫/测试依然 100% 绿灯

---

## 任务依赖关系

```text
1. 根配置 / 6 套 tsconfig / runtime/bun-worker 清单
   ├──→ 2. AST 静态架构守卫 + 反例测试 ────────────────┐
   └──→ 3. @omp-bot/contracts 契约包（含 ui-protocol） │
          ↓                                            │
        4. worker / daemon / web / desktop 骨架        │
          ↓                                            │
        5. 全量契约 / 黄金向量 / 编译隔离单测 ←────────┘
          ↓
        6. 全链路退出验证 (pnpm verify ≤ 15s)
          ↓
        7. 文档同步、全量合入与变更归档
```

---

## AI Agent 执行指引

1. **严守范围**：本里程碑仅验证离线骨架、黄金快照差集与纯函数契约，不执行 `runtime/bun-worker` 真实 `bun install`，不混入 `S1-M1` 的 SQLite/HTTP/真实 SDK 代码。
2. **严守规范**：非测试/非 `.d.ts` 源码单文件 ≤ 400 行，导出接口与公开对象字段全量中文 TSDoc，纯函数独立拆文件。
3. **验证先于归档**：严禁在 `pnpm verify` 通过前合入全量 `spec.md`/`design.md` 或移动变更目录至 `archives/`。
