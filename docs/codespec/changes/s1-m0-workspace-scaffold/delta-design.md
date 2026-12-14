# [S1-M0] Design 增量设计

> 本文档描述 `S1-M0` 对 [`docs/codespec/specs/design.md`](../../specs/design.md) 的增量技术设计。
> 待 `S1-M0` 全部退出验证通过并归档后合入全量 `design.md`。

---

## 1. 设计背景

### 1.1 设计目标

一次性搭起 `omp-bot` 的五包 Monorepo 工程底座、五宿主严格编译隔离、受管 Bun 轨唯一权威清单、基于 TypeScript 编译器的静态架构守卫，以及逐字对齐 `oh-my-pi@v19.6.0` 黄金快照的三端纯函数校验契约包 `@omp-bot/contracts`。

### 1.2 设计约束

1. 严格遵循 [ADR-001](../../../adr/0001-core-tech-stack.md)：`pnpm` Workspace + Biome + TypeScript `strict`（**精确锁定 `typescript@6.0.3`**，避免 `typescript@7.0.x` 移除传统 Compiler API 导致静态守卫无法启动）+ Vitest；
2. 严格遵循 `AGENTS.md` §4 与 [编码规范](../../guidelines/coding.md)：非测试/非 `.d.ts` 源码单文件 ≤400 行、纯函数独立拆文件、全部接口成员与公开契约字段附中文 TSDoc；
3. `@oh-my-pi/pi-coding-agent@19.6.0` 及全部 11 个同版本子包与平台 `.node` 叶子包仅唯一声明于独立受管 Bun 目录 `runtime/bun-worker/package.json`，严禁出现在工作区任意 `package.json`；
4. 全部 6 套生产 `tsconfig` 严格排除测试文件（另设 `tsconfig.test.json`）；`apps/desktop/src/preload` 经窄桥接类型封装并与 `packages/contracts` 共同接受 AST Node 全局自由标识符禁令 + 完整可达依赖闭包零 Node 内置校验；
5. 永久真值快照固定于 `docs/codespec/specs/v19.6.0-golden-snapshot.json`，本变更归档后仍可由静态守卫与全量测试稳定寻址；本变更设计中列出的根脚本均为 **待 `S1-M0` 落地的新增脚本**（当前仓库尚无 `package.json`）。

### 1.3 非目标

- 不在 `S1-M0` 执行 `runtime/bun-worker` 的真实 `bun install` 或接入真实 `createAgentSession`（`S1-M0` 明示仅验离线骨架、黄金快照差集与 DTO/纯函数；真实安装、受控 `bun.lock` 与 Worker 真实 SDK 类型门禁作为 `S1-M1` 首项任务落地）；
- 不引入 Turborepo / Nx / ESLint / Prettier / Jest；
- 不实现真实 SQLite 迁移、非 OMP 独立 OS 锁、Electron 窗口业务视图或前端页面（归属 `S1-M1 / S1-M2`）。

---

## 2. 设计决策

### 2.1 Monorepo 五包单向依赖拓扑与独立 Bun 运行轨

**决策**：工作区五包依赖严格收敛至宿主无关的 `@omp-bot/contracts`，另设独立目录 `runtime/bun-worker/` 承载受管 Bun 轨依赖清单与锁文件（物理脱离 `pnpm-workspace.yaml`）。

```mermaid
flowchart BT
  Contracts["@omp-bot/contracts\n(宿主无关 · 零外部依赖 · 纯函数校验器)"]
  Worker["@omp-bot/worker\n(受管 Bun SDK 防腐层 · 仅此包允许导入 @oh-my-pi/*)"]
  Daemon["@omp-bot/daemon\n(Node 24 omp-botd 控制面)"]
  Web["@omp-bot/web\n(React 19 + Vite + Tailwind v4 UI)"]
  Desktop["@omp-bot/desktop\n(Electron 44/45 Main + 零 Node Preload)"]
  BunTrack["runtime/bun-worker/\n(独立受管 Bun 轨 · package.json + M1 生成 bun.lock · 精确锁 19.6.0)"]

  Worker --> Contracts
  Daemon --> Contracts
  Web --> Contracts
  Desktop --> Contracts
  Worker -. "M1 受管 Bun 类型与运行解析" .-> BunTrack
```

**五包 + 六套编译环境边界**：

| 包 / 编译目标 | 独立 `tsconfig` | `lib` / `types` / `moduleResolution` | 允许内部依赖 | 禁止导入红线 |
|---|---|---|---|---|
| `packages/contracts` | `packages/contracts/tsconfig.json` | `ES2024`、`types: []`、`Bundler` | 无 | `@oh-my-pi/*`、`electron`、`react`、全部 Node 内置模块 |
| `packages/daemon` | `packages/daemon/tsconfig.json` | `ES2024`、`types: ["node"]`、`NodeNext` | `@omp-bot/contracts` | `@oh-my-pi/*`、`electron`、`react`、`@omp-bot/worker` |
| `packages/worker` | `packages/worker/tsconfig.json` | `ES2024`、`types: ["bun"]`（M0 先用 `types: []` 或 `@types/bun` 离线声明，M1 对齐 `runtime/bun-worker`）、`Bundler`（对齐上游 `oh-my-pi@v19.6.0`） | `@omp-bot/contracts` | `electron`、`react`、`@omp-bot/daemon`、`@omp-bot/web` |
| `apps/web` | `apps/web/tsconfig.json` | `ES2024, DOM, DOM.Iterable`、`types: []`、`Bundler` | `@omp-bot/contracts` | `@oh-my-pi/*`、`electron`、全部 Node 内置模块、`@omp-bot/daemon`、`@omp-bot/worker` |
| `apps/desktop` (Main) | `apps/desktop/tsconfig.main.json` | `ES2024`、`types: ["node"]`、`NodeNext` | `@omp-bot/contracts` | `@oh-my-pi/*` |
| `apps/desktop` (Preload) | `apps/desktop/tsconfig.preload.json` | `ES2024, DOM`、`types: []`（排除测试；引入窄 `contextBridge` 桥接声明，不直接 `import "electron"` 污染 Node 全局类型）、`Bundler` | `@omp-bot/contracts` | `@oh-my-pi/*`、全部 Node 内置模块（含可达依赖闭包）、Node 全局自由标识符（`Buffer`/`process` 等）及非静态 `import(expr)` |

**理由**：
- Main 与 Preload 彻底分离 `tsconfig`，从编译期杜绝 Preload 隐式使用 `Buffer`/`process`；
- `runtime/bun-worker/` 独立于 `pnpm-workspace.yaml`，彻底消除 `pnpm` 与 Bun 专属 `engines.bun` 包在 Windows 上的安装冲突，同时为 `S1-M1` 提供真实的 `bun install --frozen-lockfile` + `bun.lock` 落地点与 `packages/worker` 真实类型解析目录。

### 2.2 纯函数校验器选型

**决策**：`@omp-bot/contracts` 采用 TypeScript 严格判别联合 + 零外部依赖的纯函数校验器（返回 `{ ok: true, value: T } | { ok: false, error: ContractValidationError }`，错误码与简体中文诊断文案可控、三端零额外体积）。

### 2.3 基于 TypeScript 6.0.3 Compiler API 的静态架构守卫

**决策**：根 `package.json` 精确锁定 **`typescript: "6.0.3"`**（防止安装 `typescript@7.0.x` 失去传统 Compiler API），`scripts/check-boundaries.mjs` 直接调用 `ts.createSourceFile` + `ts.parseJsonConfigFileContent` + `ts.resolveModuleName` 执行确定性 AST 与模块解析，统一守门 **5 类架构红线**：

1. **SDK 依赖唯一归属与精确版本锁定**：
   - 扫描根 `package.json` 及全部 `packages/*/package.json`、`apps/*/package.json` 的所有依赖段（`dependencies`、`devDependencies`、`peerDependencies`、`optionalDependencies`），出现任意 `@oh-my-pi/*` 即报错；
   - 校验 `runtime/bun-worker/package.json` 必须包含主包 `@oh-my-pi/pi-coding-agent`、全部 11 个同版本子包与主平台叶子包 `@oh-my-pi/pi-natives-win32-x64`（以及其他平台原生叶子包表），且全部 `@oh-my-pi/*` 版本号严格等于 `"19.6.0"`（对照永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 核对）；
   - 遍历全仓非 `packages/worker/src/**` 源码 AST，凡静态 `import`、`export ... from`、动态 `import("...")`、`require("...")` 或解析后落入 `@oh-my-pi/*` 的导入一律报错。
2. **Preload 完整可达依赖闭包与零 Node 全局自由标识符守卫**：
   - 使用 `builtinModules`（同时匹配 `node:xxx` 与裸 `xxx`）扫描 `packages/contracts/src/**`、`apps/web/src/**` 与 `apps/desktop/src/preload/**`；
   - 从 `apps/desktop/src/preload/**` 全部入口出发，借助 `ts.resolveModuleName` 递归遍历**所有同包辅助模块与跨包工作区模块（如 `@omp-bot/contracts`）的完整依赖闭包**：闭包内任一节点导入 Node 内置模块、导入 `@oh-my-pi/*`、或出现不可静态解析的非字面量 `import(expr)` 即报错并打印完整导入链；
   - 在 `apps/desktop/src/preload/**` 与 `packages/contracts/src/**` 的 AST 中额外禁止未绑定的 Node 全局自由标识符（`Buffer`、`process`、`global`、`setImmediate`、`__dirname`、`__filename`、`require`、`module`、`exports`），即使未来 Electron 声明间接引入 `@types/node` 仍可静态拦死。
3. **单向包依赖与防相对路径/别名逃逸**：
   - 核对五包 `package.json` 与 `ts.resolveModuleName` 真实解析结果（覆盖 `tsconfig.paths` 与相对路径 `../../`），确保只允许经公开包名按既定有向无环图单向导入。
4. **单文件 400 行上限守卫**：
   - 扫描 `packages/*/src/**/*.{ts,tsx,mts,cts}` 与 `apps/*/src/**/*.{ts,tsx,mts,cts}`，排除 `*.test.ts`、`*.test.tsx`、`**/__tests__/**` 与 `*.d.ts`，单文件超过 **400 行**即报错。
5. **`@omp-bot/contracts` 公开契约中文 TSDoc 守卫**：
   - 借助 TS AST 检查 `packages/contracts/src/**/*.ts`（排除测试与 `index.ts` 重导出）中 `export interface` 成员与导出类型字面量字段均附带含中文字符的 `/** ... */` JSDoc 注释。

---

## 3. 模块与文件布局设计

```text
omp-bot/
├── package.json                          # 根 workspace 配置与统一脚本（待 M0 新增）
├── pnpm-workspace.yaml                   # packages/*, apps/*（不含 runtime/bun-worker）
├── tsconfig.base.json                    # 共享 TypeScript 6.0.3 strict 编译基线
├── tsconfig.test.json                    # 统一测试文件编译配置（生产 tsconfig 均排除测试）
├── biome.json                            # Biome 格式化与静态规则
├── vitest.config.ts                      # 覆盖 packages/**, apps/**, scripts/**
├── runtime/
│   └── bun-worker/
│       └── package.json                  # 独立受管 Bun 轨唯一权威清单（锁 19.6.0；M1 生成 bun.lock）
├── scripts/
│   ├── check-boundaries.mjs              # 基于 TS 编译器 AST 的 5 类红线静态守卫
│   └── __tests__/
│       └── check-boundaries.test.ts      # 正例 + 全部违规夹具（含 Preload 传递闭包反例）
├── packages/
│   ├── contracts/                        # @omp-bot/contracts（宿主无关，types: []）
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts                  # 统一公开出口
│   │       ├── validators.ts             # ValidationResult、错误码与 UTF-8 字节计数纯函数
│   │       ├── lease.ts                  # 定向 SessionLeaseHeader、SequenceTracker 与双向 Worker 帧
│   │       ├── events.ts                 # 36 顶层 + 13 子事件常量、真实载荷类型（含 agent_pause）与校验器
│   │       ├── extension-ui.ts           # 8 类阻塞原语、extension_ui_cancel、待处理快照与非阻塞信号
│   │       ├── artifacts.ts              # 256 KiB 阈值、4 KiB 整帧预算、双通道 ArtifactRef 与检验器
│   │       ├── outcomes.ts               # OperationIdentity、派发意图、outcome_unknown 失联裁决与对账
│   │       ├── worker-lifecycle.ts       # 四态机、完整 10 项钉住原因与 exitConfirmed/只读隔离不变量
│   │       ├── session-meta.ts           # GUI 会话元数据、终端导入边界与撤回文件还原资格判定
│   │       └── ui-protocol.ts            # omp-botd ↔ UI Loopback HTTP/WS 命令、投影事件、游标、错误与重连快照
│   ├── worker/                           # @omp-bot/worker（受管 Bun 轨防腐层骨架）
│   │   ├── package.json                  # 仅依赖 @omp-bot/contracts（零 @oh-my-pi/* 声明）
│   │   ├── tsconfig.json                 # ES2024 + Bundler（M1 接入 runtime/bun-worker 类型解析）
│   │   └── src/
│   │       ├── index.ts                  # Worker 公开出口骨架
│   │       ├── runtime-manifest.ts       # 受管 Bun ≥1.4.4 & 19.6.0 清单校验纯函数
│   │       └── session-dir-guard.ts      # 规范化输入分桶编码 + 必填双根隔离守卫纯函数
│   └── daemon/                           # @omp-bot/daemon（Node 24 omp-botd 骨架）
│       ├── package.json
│       ├── tsconfig.json                 # Node 24 + NodeNext
│       └── src/
│           └── index.ts
└── apps/
    ├── web/                              # @omp-bot/web（DOM + Vite 骨架）
    │   ├── package.json
    │   ├── tsconfig.json                 # ES2024 + DOM + Bundler
    │   └── src/
    │       └── index.ts
    └── desktop/                          # @omp-bot/desktop（Main 与 Preload 编译分离）
        ├── package.json
        ├── tsconfig.main.json            # Node 24 + Electron Main
        ├── tsconfig.preload.json         # ES2024 + DOM + types: []（严禁 Node 全局）
        └── src/
            ├── main/
            │   └── index.ts
            └── preload/
                └── index.ts
```

### 待 `S1-M0` 新增的根脚本契约（当前仓库尚未引入 `package.json`）

| 脚本名 | 对应职责 |
|---|---|
| `typecheck` | 逐一校验全部 6 套生产 `tsconfig`（均排除测试：`contracts`、`daemon`、`worker`、`web`、`desktop:main`、`desktop:preload`）+ `tsconfig.test.json` |
| `lint` | 执行 `biome check .` |
| `check:boundaries` | 执行 `node scripts/check-boundaries.mjs` 校验全部 5 类架构与规范红线 |
| `test` | 执行 `vitest run`（覆盖 `packages/**`、`apps/**`、`scripts/**`） |
| `verify` | 顺序执行 `check:boundaries` + `lint` + `typecheck` + `test`（并作为退出门禁实测冷跑 ≤15s） |

---

## 4. 核心接口契约设计（`@omp-bot/contracts`）

### 4.1 定向租约、状态化序号跟踪与双向 Worker 帧（`lease.ts`）

- `FrameDirection = "daemon_to_worker" | "worker_to_daemon"`
- `SessionLeaseHeader`：`{ sessionId: string; leaseEpoch: number; workerInstanceId: string; direction: FrameDirection; seq: number }`（`seq` **严格从 `0` 起步**；任意 Worker IPC 断连后禁止同租约续传，必须以新 `leaseEpoch` + 新 `workerInstanceId` 建立新租约且 `seq` 重新归 `0`）；
- `SequenceTracker`（纯函数 / 不可变状态）：按 `(sessionId, leaseEpoch, workerInstanceId, direction)` 分别记录期望的 `nextExpectedSeq`（初始为 `0`），严格校验新帧：
  - 过期 `leaseEpoch` 或不匹配 `workerInstanceId` → `{ ok: false, code: "stale_lease" }`；
  - `seq < nextExpectedSeq` → `{ ok: false, code: "duplicate_seq" }`；
  - `seq > nextExpectedSeq`（含首帧为 `1`）→ `{ ok: false, code: "seq_gap" }`；
- `WorkerToDaemonFrame`：覆盖 `session_event`、`extension_ui_request`、`extension_ui_cancel`、`extension_ui_signal`（仅 8 类单向信号）、`operation_outcome`、`worker_state`；
- `DaemonToWorkerFrame`：覆盖 `session_command`（携带 `operationId` + `clientRequestId`，含单调度源命令 `deliver_scheduled_prompt`，由 `omp-botd` 持久化意图后独占派发，Worker 禁止调用原生 `scheduledPrompts.start()` 自动定时器）、`extension_ui_response`、`ui_state_sync`（UI 镜像 `editorText` 与 `toolsExpanded` 给 Worker 本地同步 getter）、`drain_request`、`heartbeat`。

### 4.2 真实 `v19.6.0` 事件与四分类 `ExtensionUIContext`（`events.ts` & `extension-ui.ts`）

- `AGENT_EVENT_TYPES`（11）、`AGENT_SESSION_EXTRA_EVENT_TYPES`（25）、`ALL_SESSION_EVENT_TYPES`（36）、`ASSISTANT_MESSAGE_SUBEVENT_TYPES`（13）、`EXTENSION_UI_BLOCKING_PRIMITIVES`（8）、`EXTENSION_UI_ONE_WAY_SIGNALS`（8）、`EXTENSION_UI_SYNC_MIRRORED_GETTERS`（2：`getEditorText`/`getToolsExpanded`）、`EXTENSION_UI_OPTIONAL_OMITTED_S1`（1：`openTerminal`）与 `EXTENSION_UI_TUI_OUT_OF_SCOPE`（13）全部与 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 零差集对齐；
- 线上投影事件显式处理 JSON `undefined` 省略：`auto_compaction_end.result?: CompactionResultSummary | null`、`thinking_level_changed.thinkingLevel?: string | null`；`message_update` 线上仅传增量子事件与消息 ID，禁止附带完整 `partial`；
- `AgentPauseEvent`：`{ type: "agent_pause"; messages?: readonly ProjectedMessage[]; messagesRef?: ArtifactRef; yielded: boolean; awaiting: boolean; wakeSources?: WakeSources }`；
- `RetryFallbackAppliedEvent` 与 `RetryFallbackSucceededEvent` 严格拆分；`QueueUpdateEvent` 要求 `0 <= liveSteered <= steering.length`（超限支持 `payloadRef`）；
- `ExtensionUIResponse` 逐原语精确建模：
  - `select` / `input` / `editor`：`{ kind: "submit"; value: string } | { kind: "cancelled" }`；
  - `confirm`：`{ kind: "submit"; confirmed: boolean } | { kind: "cancelled" }`；
  - `askDialog`：`{ kind: "submit"; answers: readonly AskDialogAnswerItem[]; timedOut?: boolean } | { kind: "chat" } | { kind: "cancelled" }`（`chat` 无载荷，后续用户输入独立走 `send_prompt`）；
  - `formDialog`：`{ kind: "submit"; data: Record<string, unknown>; notes?: readonly OptionNoteDto[]; images?: Readonly<Record<string, readonly ArtifactRef[]>>; timedOut?: boolean } | { kind: "cancelled" }`（Worker 侧还原 SDK `HtmlFormResult.images` `Map`）；
  - `declinableFormDialog`：`{ kind: "submit"; data: Record<string, unknown>; notes?: readonly OptionNoteDto[]; images?: Readonly<Record<string, readonly ArtifactRef[]>>; timedOut?: boolean } | { kind: "declined" } | { kind: "cancelled" }`；
  - `approve`：`{ kind: "submit"; answer: ExtensionApprovalAnswer } | { kind: "cancelled" }`，且 **`validateExtensionUIResponse(activeRequest, response, consumedIds)`** 强制校验单次消费、租约/请求匹配及 `activeRequest.prompt` 实际授权范围（未给 `session` 禁返 `"session"`，未列于 `grants` 禁返对应 `grant`）。

### 4.3 分级整帧 JSON UTF-8 预算与通用工件外置（`artifacts.ts`）

- 常量：`ARTIFACT_SPILL_THRESHOLD_BYTES = 262_144`（256 KiB 工具原始触发落盘阈值）、`IPC_MAX_TOOL_SPILLED_FRAME_BYTES = 4_096`（4 KiB 落盘工具帧最终 JSON UTF-8 硬上限）、`IPC_MAX_CONTROL_FRAME_BYTES = 65_536`（64 KiB 常规控制/非工具投影帧最终 JSON UTF-8 上限）；
- 通用 `ArtifactRef` 覆盖 `channel: "content" | "details" | "message_payload" | "queue_payload" | "ui_prompt" | "image_payload"`；
- 提供纯函数 `measureJsonUtf8Bytes(value: unknown): number`、`trimPreviewToJsonFrameBudget(buildFrame, rawPreview, maxFrameBytes)`（按**最终 `JSON.stringify` UTF-8 字节长度**二分/安全缩减预览，彻底防御控制字符 `\u00xx` 转义膨胀且不拆破 UTF-16 代理对）、`validateArtifactRef(ref)` 与 `validateWireFrameBudget(frame)`。

### 4.4 操作意图与 `outcome_unknown` 失联裁决（`outcomes.ts`）

- `adjudicateDisconnectOutcomes(inFlight: readonly OperationLedgerRecord[], reason: string): readonly OperationLedgerRecord[]`：纯函数——将全部 `status === "dispatched" && hasSideEffect === true` 的未决操作转为 `status: "outcome_unknown"`、`autoRetryForbidden: true`、`reason`，非副作用只读操作标 `cancelled`；
- `reconcileLateOutcome(existing: OperationLedgerRecord, lateReceipt: OperationOutcomePayload)`：当 `existing.status === "outcome_unknown"` 时绝不静默覆盖为 `completed`，返回需人工确认的 `ReconciliationCandidate`。

### 4.5 控制面 ↔ 界面 Loopback HTTP/WS 判别联合协议（`ui-protocol.ts`）

- `UiCommandEnvelope`：`{ clientRequestId: string; sessionId: string; command: UiCommand }`，其中 `UiCommand` 为严格判别联合（禁 `payload: unknown`），覆盖 `send_prompt`、`steer`、`follow_up`、`abort`、`respond_ui`（携带 `requestId` + `ExtensionUIResponse`）、`sync_ui_state`（携带 `editorText` / `toolsExpanded`）、`reconcile_outcome`（携带 `operationId` + 核对决定）、`switch_branch`、`rewind`、`fork`；
- `UiEventEnvelope`：`{ eventCursor: number; sessionId: string; emittedAt: string; payload: UiProjectedEvent }`，其中 `UiProjectedEvent` 为严格判别联合（`session_event`、`ui_request`、`ui_cancel`、`ui_signal`、`operation_ledger`、`worker_state`），所有子分支均提供独立载荷校验器；
- `UiErrorEnvelope`：`{ ok: false; code: UiErrorCode; message: string; clientRequestId?: string; retryable: boolean }`（`UiErrorCode` 覆盖 `unauthorized_token`、`invalid_origin`、`duplicate_client_request`、`lease_conflict`、`invalid_payload`、`outcome_unknown_blocked`、`session_readonly_quarantined`）；
- `UiReconnectSnapshot`：`{ sessionId: string; latestCursor: number; isolationState: WorkerIsolationState; pendingUiRequests: readonly ExtensionUIRequest[]; pendingOutcomeUnknown: readonly OperationLedgerRecord[] }`。

### 4.6 规范化分桶编码与双根隔离守卫（`packages/worker/src/session-dir-guard.ts`）

- `computeSessionBucketName(input: CanonicalBucketInput): { scope: "tmp" | "home" | "abs"; encodedDirName: string }`：接收已规范化的 `canonicalCwd`、`canonicalHomeDir`、`canonicalTempDir` 与 `platform: "win32" | "posix"`，严格按 `v19.6.0` `session-paths.ts:96–175` 算法实现；
- `resolveGuardedGuiSessionDir(input: GuardedGuiSessionDirInput): string`：`guiSessionsRoot` 与 `defaultTuiSessionsRoot` **均必填**，构造 `<guiSessionsRoot>/<encodedDirName>` 并断言：
  1. 两套会话根不相等、互不为父子目录（Windows 大小写不敏感、统一剥离 `\\?\` 与尾斜杠）；
  2. 生成的目录是 `guiSessionsRoot` 的单层直接子目录（防御 `..` 穿越与非法分隔符注入）。

---

## 5. 风险与缓解

| 风险 | 可能性 | 影响 | 缓解措施 |
|---|---|---|---|
| `S1-M0` 离线不安装真实 SDK，可能与 `S1-M1` 真实 `runtime/bun-worker` 类型存在细微偏差 | 中 | 中 | `S1-M0` 通过永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 逐字锁死真值；`S1-M1` 首项任务先在 `runtime/bun-worker/` 生成并提交 `bun.lock`，再在干净目录执行 `bun install --frozen-lockfile`，并通过 `packages/worker/tsconfig.json` `paths`/`typeRoots` 映射解析兄弟目录 SDK（不依赖切换 cwd）执行严格 `typecheck`（禁 `any`） |
| 静态 AST 守卫在 Windows 路径分隔符或符号链接下漏报 | 中 | 高 | 全部路径比较统一经 `path.resolve` + 小写归一化（win32），且在 `scripts/__tests__/check-boundaries.test.ts` 中用临时真实夹具覆盖 5 类红线与 Preload 传递闭包 |
| 双通道工具载荷在多字节中文截断时拆坏 UTF-8 代理对或超 4 KiB 整帧 | 低 | 中 | 提供按 UTF-8 字节预算安全截断且不破代理对的纯函数，并在 `artifacts.test.ts` 中覆盖中文/emoji + 双 30 MiB + `40,037 B` 残余正文 |

---

## 6. 待解决问题

- [ ] **本机 `pnpm` 实际版本固化**：`S1-M0` 开工步骤 1 实测本机 `node -v` 与 `pnpm -v`，按实测值写入根 `package.json` 的 `packageManager` 字段，不提前猜测版本号。

---

## 合并检查清单

- [ ] `S1-M0` 全量 `verify` 退出验证通过且冷跑 ≤ 15 秒
- [ ] 五包拓扑、六套编译配置、双轨清单与真实脚本合入 `docs/codespec/specs/design.md`、`service_context.md`、`coding.md`、`unittest.md`、`AGENTS.md` 与 `README.md`
- [ ] `S1-M0` 变更目录已归档至 `docs/codespec/changes/archives/`
