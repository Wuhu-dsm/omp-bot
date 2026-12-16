# 桌面端技术架构定型与 v1 迭代路线图

> **文档状态**：项目初期推荐基线（Living Document — 架构与实现方式随实测成本与可维护性灵活演进，非强卡契约）  
> **前置调研依据**：[omp-rpc-ui-vs-tui-research-report.md](../research/omp-rpc-ui-vs-tui-research-report.md)（100% 外部源码实证：`can1357/oh-my-pi@5aef6af1`、`nornzach/oh-my-pi-gui@8797580d`、`the-snowpear/omp-studio@be472b3d`）

---

## 1. 产品目标与已确认的架构决策

### 1.1 核心目标
打造一款**业务能力完全对标满血 `omp tui`（显式剔除纯终端 TUI 专属特性）、且具备长期桌面生态拓展能力**的桌面端 AI 编程工作台。

### 1.2 核心架构选型定型
> **「Electron + 独立控制面 + 自有强类型二进制协议（Named Pipe / UDS）+ 受管编译单文件 SDK Worker（1 活跃会话 = 1 进程）+ 极薄 `bun patch`（零 Rust）」**

- **放弃原生 `--mode rpc-ui`**：78 条命令天花板无法支撑满血能力（缺 Plan/Vibe/Precise/Loop、全量 Settings、模型角色/预设、用量配额、Skills/MCP/Plugins 管理、未压缩历史、`toolCallId` 审批绑定等）。
- **放弃 Fork `modes/rpc/`（`oh-my-pi-gui` 路线）**：规避 6,934 行 `rpc-mode.ts` 长期合并冲突与双端手写 `rpc-types.ts` 漂移。
- **放弃重型软分叉（`omp-studio` 路线）**：绝不碰 Rust 源码（规避 6 平台 Rust/Bazel 交叉编译与 253 文件 Seam Patch 维护重税），同时 100% 原生复用官方预编译 `@oh-my-pi/pi-natives` 与**官方 Computer Use**。

### 1.3 已拍板的 4 项启动决策

| 决策项 | 已确认结论 | 对落地的直接约束 |
|---|---|---|
| **1. 首发目标平台** | **先跑通 Windows x64** | Phase 1 聚焦 Windows x64（Named Pipe SID ACL + Windows Job Object + `bun-windows-x64-baseline` + `pi-natives-win32-x64`）快速闭环，Phase 2/3 再扩展 macOS / Linux 三端 CI |
| **2. `~/.omp/` 数据目录策略** | **默认共享本机 `~/.omp/`，保留隔离目录开关** | 生产默认与命令行 `omp` 会话/配置/凭据完全互通；开发与自动化测试通过独立环境变量目录隔离，避免污染本机真实会话 |
| **3. 交互式 `bash (pty: true)` 终端抽屉** | **需要（纳入 Phase 2 / M3）** | 在 Phase 2（M3）引入 `headlessPtyRunner` 极薄 TS `bun patch`，前端接入 `xterm.js` 抽屉承接交互式命令行（不承载 TUI 界面） |
| **4. 内嵌受管浏览器（WebView 接管）** | **放到 Phase 3（M5）** | Phase 1–2 保持零浏览器内核补丁；Phase 3（M5）再引入 `setHostedRelay` 极薄 TS 补丁，使 Agent 内置 `browser` 工具直控 Electron `WebContentsView` |

### 1.4 区分「研发硬契约」与「可演进架构参考原则」

- **研发硬契约（不可跳过）**：
  - **前端原型与交互先行契约（编码放行硬门禁）**：凡涉及前端 UI 的里程碑（`M2`、`M3` 终端抽屉、`M4`、`M5`、`M6`），进入编码前**必须**以仓库 `prototypes/` 原型稿为基线，主动对用户开展交互式采访，逐项敲定本阶段涉及的**原型图、页面 UI 与具体交互效果**并获明确确认；**未完成原型与交互定稿前，一律不予放行编写前端代码**。

- **初期架构参考原则（非强卡契约，按实测成本与可维护性动态调整）**：
  > 当前处于项目初期，下文中的五层架构、通信协议、打包形态与里程碑拆分为**现阶段性价比最优的推荐基线**，而非锁死不变的强约束。落地过程中如实测发现某项方案的开发/适配成本过高，或上游 OMP 提供了更简洁的原生能力，应以「**真实工程成本 + 长期可维护性**」为第一准则灵活修正。
  1. **尽量不碰 Rust 代码**：优先复用官方预编译 `@oh-my-pi/pi-natives-*` `.node` 二进制（含官方 Computer Use / VCS / 搜索原生加速），规避 6 平台 Rust 交叉编译维护税。
  2. **克制使用 `bun patch`**：优先零补丁；确需补齐底层钩子时控制规模（参考阈值 ≤ 10 个 TS 文件、< 600 行 diff），补丁只开钩子不写业务逻辑，并优先跟踪/推动上游原生能力替代。
  3. **集中隔离上游依赖（`SdkAdapter`）**：尽量将 `@oh-my-pi/*` 导入收拢在单一适配层，降低上游升级波及面。
  4. **按实际需要平衡进程隔离与冷态成本**：活跃多工作区写路径优先保持 OS 进程隔离（规避上游 11 处全局单例与 `process.chdir()` 串台），冷态历史浏览优先走轻量只读路径。

---

## 2. 五层可扩展架构蓝图

```mermaid
flowchart TB
    subgraph L1["Layer 1: 纯渲染表现层 (React + TS, 零 Node/Electron 特权)"]
        UI["桌面工作台 UI (对话流 / 38 工具卡注册表 / Schema 设置 / Plan 审阅 / 会话树 / Agent Hub / xterm 交互抽屉)"]
    end

    subgraph L2["Layer 2: 桌面宿主与控制面 (Transport 抽象与外设解耦)"]
        Facade["HostControlFacade (统一控制面接口，直接对接桌面 IPC / 未来 WebSocket)"]
        Pool["SessionProcessPool (1 活跃会话 = 1 进程 / deferStart / idleSleepMs / 软上限 LRU / F-OWN / F-UI-ORIGIN)"]
        Cold["ColdReadService (两层 sessions 16KiB 头部缓存 + 纯对话文本缓存检索 — 冷态不启 Worker)"]
        Ext["零内核桌面外设 (Git & PR / 文件树 / Time Travel 快照 / 定时调度 / 受管 WebView)"]
        Facade --> Pool
        Facade --> Cold
        Facade --> Ext
    end

    subgraph L3["Layer 3: 自有强类型协议 (@app/protocol 单一真相源)"]
        Proto["Windows Named Pipe / POSIX UDS (0600) + 4B 长度前缀帧 + 192-bit 一次性令牌握手"]
    end

    subgraph L4["Layer 4: 受管编译单文件 Worker (Bun.build --compile, bytecode: true)"]
        Bridge["BridgeServer (双向命令 / 事件 / UI 请求 / HostTools / HostURIs)"]
        Orch["WorkflowOrchestrator (Plan / Vibe / Precise / Goal / Loop / BTW / Tan / OMFG / Cleanse / Pause / Schedule)"]
        Adapter["SdkAdapter 防腐层 (全仓唯一 import @oh-my-pi/* 的边界)"]
        Bridge --> Orch --> Adapter
    end

    subgraph L5["Layer 5: 官方核心 + 极薄零 Rust 接缝"]
        SDK["官方 @oh-my-pi/pi-coding-agent (精确锁版本) + 官方预编译 pi-natives (含官方 Computer Use)"]
        Patch["bun patch 极薄 TS 钩子集 (Phase 1 为 0; Phase 2 约 5–8 文件, 零 Rust)"]
        Adapter --> SDK
        Patch -.->|"仅暴露底层原语钩子"| SDK
    end

    UI -->|"统一门面"| Facade
    Pool <-->|"强类型帧"| Proto
    Proto <--> Bridge
```

### 2.1 目标目录结构与单向依赖边界

```text
packages/
├── protocol/             # 唯一真相源：二进制帧编解码、命令/事件/UI/能力 Manifest 强类型契约（零运行时依赖）
├── worker/               # 受管编译 Worker（Bun >= 1.4.4 依赖轨，唯一允许接触 @oh-my-pi/*）
│   ├── patches/          # Phase 2 起按需存放极薄 bun patch（<= 10 文件，零 Rust）
│   └── src/
│       ├── adapter/      # SdkAdapter 防腐层（全仓唯一 import "@oh-my-pi/*"）
│       ├── orchestrator/ # WorkflowOrchestrator（Plan/Vibe/Precise/Goal/Loop/BTW/Pause/Schedule）
│       └── bridge/       # Named Pipe / UDS Server、UI 回调桥、HostTools/HostURIs
├── host-core/            # 平台无关控制面：SessionProcessPool、CommandLedger、ColdReadService(FTS5)、ClientFacade
├── desktop/              # Electron 主进程：WindowManager、IPC Transport、JobObject、Git/Files/TimeTravel/WebView/Scheduler
└── renderer/             # React 19 纯表现层（零 Node/Electron 特权，只认 ClientFacade）
scripts/
├── build-worker.ts       # Bun.build --compile 单文件打包 + 官方 pi-natives 装配（Windows x64 首发）
├── upgrade-omp.ts        # 12 包锁步提版 + patch 命中检查 + Settings/Tools Schema Diff
└── arch-guard.ts         # CI 静态依赖 DAG 与 SdkAdapter 边界守卫
```

### 2.2 面向未来拓展的 4 个预留扩展点
1. **Transport 抽象**：渲染层只认 `ClientFacade`，不耦合 `window.electronAPI`；后续拓展局域网 Web / Mobile 或 SSH/WSL 远端工作区时，仅替换传输层即可零改动复用全部 UI。
2. **`HostTools` / `HostURIs` / 工具生命周期 Hook**：Worker 启动时支持宿主动态注册工具、虚拟文件协议与工具执行前后回调，后续叠加 Time Travel 快照、本地知识库、自主多 Bot 协作均为插件式增量开发。
3. **可插拔 Tool Renderer + 动态 Schema Settings**：未适配的新工具走结构化通用卡片，新设置项由 `orderedSettings()` Schema 自动渲染，保证上游新增特性不阻塞升级。
4. **单文件零依赖 Worker 产物**：天然支持后续零环境依赖投放至 WSL 2 或 SSH 远端 Linux/macOS/Windows 宿主机。

---

## 3. OMP 外部资源依赖清单与版本升级 SOP

### 3.1 精确依赖的 4 类 OMP 资源

| 层级 | 具体依赖资源 | 关键约束与注意事项 |
|---|---|---|
| **1. 12 个锁步 `@oh-my-pi/*` npm 源码包** | `@oh-my-pi/pi-coding-agent` + 11 个同源包（`pi-agent-core`、`pi-ai`、`pi-catalog`、`pi-utils`、`pi-natives`、`omp-stats`、`pi-mnemopi`、`snapcompact`、`omptype`、`pi-tui`、`pi-wire`） | 除 `omptype` 外均发布原始 `.ts`/`.tsx` + `.md` 源码；必须精确锁定同一版本号（禁用 `^`/`~`） |
| **2. 平台预编译 Rust 原生叶包** | 首发 `@oh-my-pi/pi-natives-win32-x64`（约 152 MB），后续扩展 `darwin-{arm64,x64}`、`linux-{x64,arm64}` | 含文件/AST/VCS/官方 Computer Use 原生实现；`loader-state.js` 启动强制校验 `.node` 版本哨兵，必须与主包版本 100% 一致 |
| **3. 隐性编译与运行时约束** | ① 构建机 `bun >= 1.4.4`（终端用户免装）；<br>② 必须 `external` 排外 3 项重依赖：`@huggingface/transformers`、`fastembed`、`onnxruntime-node`；<br>③ 注入 `PI_COMPILED="true"`、关闭 `autoloadDotenv/Bunfig/Tsconfig/PackageJson`、启动显式隔离 `PI_NATIVES_DIR`（防 Windows 静默复制 150 MB DLL 到 `~/.omp/natives/`）；<br>④ 按需兼容 `createLegacyPiVirtualModulePlugin`、`export-viewer` 与 `relay-extension` | 源自上游 `compile-binary.ts` 实证；若后期用到内嵌 Puppeteer 路径需核对上游根级 `patchedDependencies` |
| **4. `~/.omp/` 磁盘数据契约** | `~/.omp/agent/sessions/**/*.jsonl(.gz)`、`config.yml`、`models.yml`、`agent.db`、`stats.db` | 配置/模型/MCP/Skills 读写走 Worker 调官方 API，不手写解析器；宿主冷读层仅读会话目录与建 FTS5 索引 |

### 3.2 标准化 5 步 OMP 版本升级 SOP（目标：双周/月度跟稳定 Release，单次 ≤ 30m–2h）

1. **锁步提版与补丁收敛（5–10 分钟）**：运行 `scripts/upgrade-omp.ts` 批量将 12 个 `@oh-my-pi/*` 包及目标平台 `pi-natives` 升级至新稳定 Release 并执行 `bun install`；核查 `bun patch` 命中状态，**凡上游已原生合入的钩子直接删除对应补丁**。
2. **`SdkAdapter` 单点类型与契约门禁（5 分钟）**：运行 `tsc --noEmit` + `SdkAdapter` 契约单测（覆盖会话/分支/压缩、Settings Schema、ModelRegistry、Plan/Vibe/Loop 原语、Approval/Ask/Form、Computer Use、MCP/Skills），所有上游签名变化收敛在单一目录修复。
3. **Schema 与工具增量 Diff（5 分钟）**：自动比对新旧 `orderedSettings()`、内置工具列表与 `SessionEntry` 类型；前端由通用卡片 + Schema 表单自动兜底，仅按需同步冷态索引字段。
4. **零 Rust 单文件编译与 Windows 实机冒烟（10–15 分钟，CI 自动）**：拉取新版官方预编译 `pi-natives`，执行 `Bun.build --compile`，实跑冒烟校验（握手 → `.node` 版本哨兵通过 → `createAgentSession` → 真实流式输出 → 审批回调 → `PI_NATIVES_DIR` 隔离 → Job Object 退出零孤儿）。
5. **版本解耦与秒级回滚**：宿主与 Worker 握手校验 `protocolVersion` / `ompVersion`；若新内核出现严重回退，回滚锁定上一版本重出单文件 Worker 即可止血。

---

## 4. 分阶段迭代路线图（Phase 1 → Phase 3）

```mermaid
flowchart LR
    subgraph P1["Phase 1: Windows x64 零补丁骨架闭环 (4–6 周)"]
        M0["M0 (1周)<br/>Win x64 单文件编译 Worker<br/>+ Named Pipe 握手"] --> M1["M1 (1.5–2周)<br/>多会话进程池 + CommandLedger<br/>+ 冷态 FTS5 只读层"]
        M1 --> M2["M2 (2–3周)<br/>核心工作台 Alpha<br/>+ 官方 Computer Use"]
    end

    subgraph P2["Phase 2: 满血业务能力对标 (6–8 周)"]
        M3["M3 (3–4周)<br/>满血编排层 + 5–8 TS Patch<br/>+ xterm 交互 Bash PTY"] --> M4["M4 (3–4周)<br/>全量管理中心 + 38 工具卡<br/>+ macOS/Linux 三端补齐"]
    end

    subgraph P3["Phase 3: 高阶外设与生态拓展 (持续迭代)"]
        M5["M5 (4–6周)<br/>Git/文件/TimeTravel<br/>+ WebView 浏览器接管"] --> M6["M6 (持续)<br/>定时调度 / SSH·WSL<br/>/ 局域网 Web 多端"]
    end

    M2 -->|"门禁: Win x64 零补丁稳定 + <=30m 模拟升版"| M3
    M4 -->|"门禁: 满血业务 1:1 对标 + Patch<=8文件零Rust"| M5
```

### Phase 1：Windows x64 零补丁骨架闭环（4–6 周，M0–M2）

#### M0：工程骨架与 Windows x64 编译 Worker（第 1 周 · 0 补丁）
- 搭建 Monorepo 包边界与 `scripts/arch-guard.ts` 依赖守卫；
- 完成 `@app/protocol` 长度前缀二进制帧、`hello` 握手与核心命令/事件 Schema；
- 完成 `@app/worker`（`SdkAdapter` + Windows Named Pipe SID 独占 ACL 通信 + `createAgentSession` 基础闭环）；
- 完成 `scripts/build-worker.ts`（`Bun.build --compile` + `bytecode: true` + 嵌入/装载官方 `pi-natives-win32-x64` + `PI_NATIVES_DIR` 隔离 + 3 项重依赖 `external`）；
- **验收**：无本机 Bun 环境的 Windows x64 实机跑通单文件 Worker 握手、`.node` 哨兵校验与真实模型流式响应。

#### M1：精简多会话控制面与冷态只读层（第 2–3 周 · 0 补丁）
- `SessionProcessPool`：1 活跃会话 = 1 Worker OS 进程、`deferStart` 懒启动、`idleSleepMs` 空闲自动休眠、`maxActiveWorkers` 软上限 LRU、内置 `F-OWN` 写者独占锁与 `F-UI-ORIGIN` 弹窗回源路由、跨平台进程树清理（`taskkill /t /f` / POSIX 进程组 + Worker 20s 初始握手超时）；
- 故障隔离与结构化错误：保留 `runtimeEpoch` + `accepted` 标记，断连/崩溃以 `WORKER_CRASHED_UNKNOWN_OUTCOME` / `WORKER_DISCONNECTED` reject 并推 `tab_crashed` 事件（砍掉冗余独立账本表）；
- `ColdReadService`：默认共享 `~/.omp/agent/`（支持隔离 `agentDir`），两层扫描 `sessions/<bucket>/*.jsonl` + 16 KiB 头部缓存 + 提取纯对话文本缓存精准检索（0 Worker 启动，砍掉中文 2 字 0 命中的 FTS5 与无用 `.jsonl.gz`）；
- `HostControlFacade`：本身即传输边界，直接暴露给后续 Electron IPC 与 WebSocket；
- **验收**：双工作区并发流式运行零 `skill://`/`rule://`/`cwd` 串台；冷态浏览/搜索 50 会话时 Worker 数为 0；强杀 Worker 后零孤儿进程且正确抛出 `WORKER_CRASHED_UNKNOWN_OUTCOME`；离线 `session.init` 显著提速。

#### M2：核心桌面工作台闭环（Alpha 版，第 4–6 周 · 0 补丁）
- **原型与交互评审**　2026-12-16，[M2-S1 工作台](../specs/m2-s1-desktop-workbench.md)九项原型与交互全部通过，可按已确认范围实现。后续切片按需单独评审，确认当期视觉与交互后再编写对应前端代码。
- 通用组件采用 shadcn/ui（Radix UI 版），按[双主题规范](../specs/ui-design-tokens.md)封装 Tooltip、轻消息（Sonner）、菜单和弹窗。
- 虚拟滚动对话流、32ms 事件批处理、[Streamdown 增量 Markdown](../specs/m2-s1-review/stream.md)、Diff、Thinking 计时折叠、单轮耗时/Token/费用。KaTeX 和 Mermaid 留待 M2-S2。
- 多行原子 Composer（图片粘贴、大文本折叠芯片、冷态 `@` 文件补全）、Steer/Follow-up/队列撤回与中断、`!`/`!!` 本地 Bash 快捷执行、前端 95 条 Slash 路由拦截表（44 条 TUI-only 命令防透传 LLM）；
- Top 12 工具卡片（`read` 连续分组/`write`/`edit`/`apply_patch`/`bash`/`grep`/`glob`/`ast_grep`/`lsp`/`task`/`todo`/`ask`/`web_search` + **官方 `computer` 截图与状态卡**）+ 通用兜底卡；
- [审批与提问](../specs/m2-s1-review/dock.md)在输入器上方逐项停驻，授权范围与答题方式由请求来源提供。支持表单、模型与思考档位切换。OAuth 登录与 `secret: true` 掩码留待 M2-S2。
- **Phase 1 出口门禁**：Windows x64 日常连续 3 天真实编码稳定运行；实测模拟升级一次 `@oh-my-pi/*` 小版本总耗时 **≤ 30 分钟**。

##### M2-S2 子代理与模型配置

桌面端接入 `task` 时，同步交付子代理模型配置和任务卡片。M2-S1 的会话模型选择范围不变；新增界面与交互在 M2-S2 编码前单独评审。

- **模型角色**：可为 `@smol`、`@slow`、`@task` 等子代理使用的角色指定模型。修改角色时，引用它的子代理随之更新，直接指定模型的子代理不受影响。
- **按子代理配置**：`scout`、`reviewer`、`task`、`security-reviewer` 等可分别引用角色（如 `scout → @smol`、`reviewer → @slow`）或直接指定模型，并按模型能力设置思考等级。恢复默认只清除该子代理的覆盖项，沿用 OMP 原生选择规则。
- **配置归属**：Worker 通过 OMP SDK 读取、保存和重置配置，与命令行共用，不另存桌面副本。变更从下次派发起生效，不切换运行中的子任务或主会话模型。
- **验收**：同一会话并发派发探索与审查任务，核对实际请求的模型和思考等级。覆盖角色改绑、单个子代理直接指定、恢复默认及重启后与命令行配置一致。

---

### Phase 2：满血 `omp tui` 业务能力对标版（6–8 周，M3–M4）

#### M3：Worker 满血编排层 + 5–8 个极薄 TS `bun patch` + 交互 Bash PTY（第 7–10 周）
- **前置放行门禁（硬契约）**：涉及前端 `xterm.js` 交互终端抽屉与并发 `toolCallId` 工具气泡内嵌审批卡的部分，编码前必须完成原型与交互采访并获放行；
- **`WorkflowOrchestrator`（零内核修改）**：补齐 Plan Mode 全闭环（审阅/批注/批准压缩执行/打回/切换模型）、Vibe / Precise / Goal & Guided Goal / Loop、BTW / Tan / OMFG / Cleanse、Pause 全局暂停闸门、Schedule 定时提示、Python Eval (`$`/`$$`)、热态 7 域 `@` Mention 与 Slash 动态参数补全；
- **工作流专用模型**：复用 M2-S2 的角色配置，随工作流接入对应角色，优先支持 Plan 的 `@plan`。验收规划、批准执行和退出时的实际用模，确认规划模型不覆盖主会话与子代理的默认配置；
- **极薄 TS `bun patch`（≤ 8 文件 / < 500 行 / 零 Rust）**：
  1. `tools/context.ts` + `extensions/wrapper.ts` + `extensions/runner.ts`：`ToolUiFactory`、审批附 `toolCallId`、审批结果观察钩子；
  2. `extensions/wrapper.ts`：`observeNestedToolCalls` 嵌套子工具透视；
  3. `tools/bash-interactive.ts` + `tools/bash.ts`：注入 `headlessPtyRunner`，前端落地 **`xterm.js` 交互式命令行抽屉**（已确认需求）；
  4. `session/session-manager.ts` + `session/agent-session.ts` + `exec/background-lifecycle.ts`：非破坏性 `cloneBranch`、队列稳定 UUID、限额确认钩子、`backgroundLifecycle: "desktop"`；
  5. `sdk.ts`：单独放开 `renderBlocks` 与按需 Chat 会话截断；
- 同步将通用钩子向上游 `can1357/oh-my-pi` 提交正交 PR，持续瘦身补丁。

#### M4：全量管理中心、38 工具精修与跨平台补齐（第 11–14 周 · v1.0 RC）
- **前置放行门禁（硬契约）**：进入 M4 前必须基于 `prototypes/` 完成用户采访，逐项定稿 Settings 中心、Model Hub、Usage/Context 看板、Session Tree/Fork/Rewind、Agent Hub、扩展管理中心及新增工具精修卡片的**原型图、UI 与交互规范**并获放行；
- 动态 Schema Settings 中心（消费官方 `orderedSettings()`，剔除 `tuiOnly` 噪音，提供简体中文覆盖）；
- **Model Hub**：统一管理 M2-S2 的子代理配置与 M3 的工作流模型，保留已有绑定和思考等级，无需重新配置。补齐全量模型角色、模型预设、采样覆盖、供应商与 API Key 管理、Secrets 隐码与粘贴密钥拦截；
- Usage 限流配额/重置积分/Context 构成看板；
- 可视化 Session Tree / Fork / Rewind / Handoff / 外源会话导入（Claude/Codex/AGY）/ HTML 导出；
- Agent Hub（主/子 Agent 树与 DAG、定向 Steer/Cancel/Revive）+ Skills / Hooks / MCP / Plugins / Marketplace / Memory / Security 管理中心；
- 补齐 38 个内置工具精修卡片（ShellViz 管道轨迹、PR/Issue 卡片、Memory/Debug/Autoresearch 等）；
- 扩展 macOS（arm64/x64）与 Linux（x64）单文件 Worker 构建与实机冒烟 CI；
- **Phase 2 出口门禁**：非 TUI 满血业务 100% 对标；`bun patch` ≤ 8 文件零 Rust；常规升级耗时 ≤ 2 小时。

---

### Phase 3：高阶桌面外设与生态拓展（持续迭代，M5–M6）

#### M5：IDE 级工作台外设 + 内嵌受管浏览器（4–6 周）
- **前置放行门禁（硬契约）**：进入 M5 前必须完成 Git/PR 面板、文件浏览器与预览、Time Travel 快照、多窗口/分屏及内嵌受管 WebView 面板的**原型图、UI 与交互确认**并获放行；
- **零内核外设**：Git/Diff/GitHub/GitLab 面板（Desktop 直调 CLI）、工作区文件树与多格式预览（CodeMirror 6 / PDF / 图片 / 表格）、Time Travel 工作区快照（Worker 工具前后钩子回调宿主）、多窗口/分屏布局（注：因 M0/M1 实测冷启+离线初始化已达 ~500ms，已彻底移除 `WarmSpare` 热备池）；
- **内嵌受管浏览器（已确认放到 Phase 3）**：追加 1 个极薄 TS patch（`tools/browser/relay/kind.ts` `setHostedRelay`），让 Agent 内置 `browser` 工具直控 Electron `WebContentsView` + CDP 调试桥接。

#### M6：自动化调度、远端部署与多端生态（持续演进）
- **前置放行门禁（硬契约）**：涉及定时任务管理界面、SSH/WSL 远端配置界面、Web/Mobile 适配界面与 Bot 面板的部分，均须先完成原型与交互采访并获放行；
- SQLite Cron 定时任务调度器（独立受限策略无头 Worker）；
- SSH / WSL 2 远端工作区（直接零依赖投放单文件编译 Worker）；
- 局域网 Web / Mobile 接入（基于 M1 `Transport` 抽象新增 HTTPS/WebSocket，前端 UI 零重写）；
- 多 Agent 协作与自定义企业级 `HostTools`/`HostURIs` 插件生态。

---

## 5. 关键工程 SLO 与验收指标

| 指标 | 目标值 | 验证方式 |
|---|---|---|
| OMP 常规升级闭环耗时 | Phase 1 ≤ 30 分钟；Phase 2+ ≤ 2 小时 | `upgrade-omp.ts` + `SdkAdapter` 契约单测 + 实机冒烟 |
| `bun patch` 规模红线 | ≤ 10 个 TS 文件 / < 600 行 diff / 0 行 Rust | CI 静态校验 |
| 冷态历史首屏与资源 | 0 活跃 Worker 进程，侧边栏 < 100 ms | `ColdReadService` + `deferStart` 压测 |
| 活跃会话冷启速度 | 冷启握手 **~210 ms** + 离线 `session.init` **~300 ms**（全冷启 **~500 ms**，无需 `WarmSpare`） | Windows x64 实机基准 |
| 多工作区并发隔离 | 0 跨项目 `skill://`/`rule://`/`cwd`/环境变量泄漏 | 双 `cwd` 并发集成测试 |
| 崩溃与退出清理 | 强杀 Worker 后 0 残留子进程，主进程与其他 Tab 零受影响 | 跨平台进程树清理 + 故障注入测试 |
