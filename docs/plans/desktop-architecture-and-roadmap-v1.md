# 桌面端技术架构定型与 v1 迭代路线图

> **当前进度**：Phase 1（M0 → M2-S2）与 M2.5 第一波止血已合入 `dev`（[M2-S1.5 A–G 验收](m2-s1.5-delivery.md)、[M2-S2 六项正式验收](m2-s2-delivery.md#windows-x64-正式验收)、[M2.5 止血规格](../specs/m2.5-stability-hardening.md)）。Phase 2 中 **M3-S0 至 M3-S4 已完成**；M3-S5、M3-S6 未做。现行锁定 OMP 19.7.1，补丁变更 574 行 / 35 文件。
> **M3**：[OMP 19.7.1 源码实证](../research/m3-s0-omp-1971-audit.md) · [M3 技术规格](../specs/m3-orchestration-and-pty.md) · [M3 垂直切片计划](m3-delivery.md)
> **M2-S1.5**：[审计依据](../research/m2-s1.5-sdk-capability-audit.md) · [单元 A 实证与裁决](../research/m2-s1.5-unit-a-baseline-and-feasibility.md) · [技术规格](../specs/m2-s1.5-sdk-capabilities.md) · [执行顺序与进度](m2-s1.5-delivery.md)  
> **前置调研依据**：[omp-rpc-ui-vs-tui-research-report.md](../research/omp-rpc-ui-vs-tui-research-report.md)（100% 外部源码实证：`can1357/oh-my-pi@5aef6af1`、`nornzach/oh-my-pi-gui@8797580d`、`the-snowpear/omp-studio@be472b3d`）

---

## 1. 产品目标与已确认的架构决策

### 1.1 核心目标
打造一款**复用 OMP 业务流程、由桌面端负责交互与展示**的桌面端 AI 编程工作台。旧文「满血对标 `omp tui`」是当时目标表述，不构成自行编排授权。

### 1.2 核心架构选型定型
> **「Electron + 独立控制面 + 自有强类型二进制协议（Named Pipe / UDS）+ 受管编译单文件 SDK Worker（1 活跃会话 = 1 进程）+ 极薄 `bun patch`（零 Rust）」**

- **放弃原生 `--mode rpc-ui`**：78 条命令天花板无法支撑满血能力（缺 Plan/Vibe/Precise/Loop、全量 Settings、模型角色/预设、用量配额、Skills/MCP/Plugins 管理、未压缩历史、`toolCallId` 审批绑定等）。
- **放弃 Fork `modes/rpc/`（`oh-my-pi-gui` 路线）**：规避 6,934 行 `rpc-mode.ts` 长期合并冲突与双端手写 `rpc-types.ts` 漂移。
- **放弃重型软分叉（`omp-studio` 路线）**：绝不碰 Rust 源码（规避 6 平台 Rust/Bazel 交叉编译与 253 文件 Seam Patch 维护重税），同时 100% 原生复用官方预编译 `@oh-my-pi/pi-natives` 与**官方 Computer Use**。

### 1.3 已拍板的 4 项启动决策

| 决策项 | 已确认结论 | 对落地的直接约束 |
|---|---|---|
| **1. 首发目标平台** | **先跑通 Windows x64** | Phase 1 沿用 [M1 实测方案](../specs/m1-host-control-plane.md)：Named Pipe 一次性令牌、进程树回收、`bun-windows-x64-baseline` 与 `pi-natives-win32-x64`；Phase 2/3 再扩展 macOS / Linux 三端 CI |
| **2. `~/.omp/` 数据目录策略** | **默认共享本机 `~/.omp/`，保留隔离目录开关** | 生产默认与命令行 `omp` 会话/配置/凭据完全互通；开发与自动化测试通过独立环境变量目录隔离，避免污染本机真实会话 |
| **3. 交互式 `bash (pty: true)` 终端抽屉** | **需要（纳入 Phase 2 / M3）** | 在 Phase 2（M3）引入 `headlessPtyRunner` 极薄 TS `bun patch`，前端接入 `xterm.js` 抽屉承接交互式命令行（不承载 TUI 界面） |
| **4. 内嵌受管浏览器（WebView 接管）** | **放到 Phase 3（M5）** | Phase 1–2 保持零浏览器内核补丁；Phase 3（M5）再引入 `setHostedRelay` 极薄 TS 补丁，使 Agent 内置 `browser` 工具直控 Electron `WebContentsView` |

### 1.4 区分「研发硬契约」与「可演进架构参考原则」

- **研发硬契约（不可跳过）**：
  - **前端原型与交互先行**：只在即将进入涉及界面的切片时，以 `prototypes/` 为基线逐项确认当期原型、视觉与交互；未经明确确认不得编写对应前端代码。M2-S1.5 是纯底座切片，不提前采访 M2-S2，也不借用 M2-S1 的放行范围。

- **初期架构参考原则（非强卡契约，按实测成本与可维护性动态调整）**：
  > 当前处于项目初期，下文中的五层架构、通信协议、打包形态与里程碑拆分为**现阶段性价比最优的推荐基线**，而非锁死不变的强约束。落地过程中如实测发现某项方案的开发/适配成本过高，或上游 OMP 提供了更简洁的原生能力，应以「**真实工程成本 + 长期可维护性**」为第一准则灵活修正。
  1. **尽量不碰 Rust 代码**：优先复用官方预编译 `@oh-my-pi/pi-natives-*` `.node` 二进制（含官方 Computer Use / VCS / 搜索原生加速），规避 6 平台 Rust 交叉编译维护税。
  2. **克制使用 `bun patch`**：优先零补丁；确需补齐桌面宿主专属底层钩子时在本仓受控维护极薄 TS 补丁（参考阈值 ≤ 10 个 TS 文件、< 600 行 diff，零 Rust），补丁只开原语钩子与修宿主文案边界、不写业务逻辑，且不因桌面专属问题向上游强推 TUI 无关 PR。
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
        Pool["SessionProcessPool (1 活跃会话 = 1 进程 / 懒启动 / 作业感知休眠与 LRU / 写者锁 / UI 回源)"]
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
        Adapter["SdkAdapter (SDK 原生发现 / 桌面准入 / 审批与结果投影 / 后台作业)"]
        Bridge --> Orch --> Adapter
    end

    subgraph L5["Layer 5: 官方核心 + 极薄零 Rust 接缝"]
        SDK["官方 @oh-my-pi/pi-coding-agent (精确锁版本) + 官方预编译 pi-natives (含官方 Computer Use)"]
        Patch["bun patch 极薄 TS 钩子集 (M0–M2-S1 为 0; M2-S1.5 起 ~5 文件 <100 行; Phase 2 累计 ≤8–10 文件, 零 Rust)"]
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
└── host-core/            # 平台无关控制面：进程池、作业感知休眠、冷读、HostControlFacade
apps/desktop/src/
├── main/                 # Electron 主进程：窗口、具名 IPC、资源授权与桌面外设
├── preload/              # 隔离预加载桥，只暴露定型操作
└── renderer/             # React 19 纯表现层（零 Node/Electron 特权）
scripts/
├── build-worker.ts       # Bun.build --compile 单文件打包 + 官方 pi-natives 装配（Windows x64 首发）
├── upgrade-omp.ts        # 12 包锁步提版 + patch 命中检查 + Settings/Tools Schema Diff
└── arch-guard.ts         # CI 静态依赖 DAG 与 SdkAdapter 边界守卫
```

### 2.2 面向未来拓展的 4 个预留扩展点
1. **Transport 抽象**：渲染层只认 `ClientFacade`，不耦合 `window.electronAPI`；后续拓展局域网 Web / Mobile 或 SSH/WSL 远端工作区时，仅替换传输层即可零改动复用全部 UI。
2. **`HostTools` / `HostURIs` / 工具生命周期 Hook**：Worker 启动时支持宿主动态注册工具、虚拟文件协议与工具执行前后回调，后续叠加 Time Travel 快照、本地知识库、自主多 Bot 协作均为插件式增量开发。
3. **工具准入与呈现分离**：SDK 决定原生候选和运行条件，Worker 决定桌面能否承接。只有已通过权限、执行和回看验收的工具才能用通用卡片；上游新增工具默认不开放。新设置项在 M4 按 `orderedSettings()` 分类接入。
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

### 3.2 标准化 5 步 OMP 版本升级 SOP

以下流程已落地为 [`scripts/upgrade-omp.ts`](../../scripts/upgrade-omp.ts) 与 [`scripts/verify-omp-rollback.mjs`](../../scripts/verify-omp-rollback.mjs)（详见[升级自动化规格](../specs/omp-upgrade-automation.md)），并完成 `19.6.1 → 19.7.1` 真实小版本升级与成对回滚演练。

1. **锁步提版与补丁收敛（5–10 分钟）**：运行 `scripts/upgrade-omp.ts` 批量将 12 个 `@oh-my-pi/*` 包及目标平台 `pi-natives` 升级至新稳定 Release 并执行 `bun install`；核查 `bun patch` 命中状态，**凡上游已原生合入的钩子直接删除对应补丁**。
2. **`SdkAdapter` 单点类型与契约门禁（5 分钟）**：运行 `tsc --noEmit` + `SdkAdapter` 契约单测（覆盖会话/分支/压缩、Settings Schema、ModelRegistry、Plan/Vibe/Loop 原语、Approval/Ask/Form、Computer Use、MCP/Skills），所有上游签名变化收敛在单一目录修复。
3. **Schema 与能力差异（5 分钟）**：比对 `orderedSettings()`、`SessionEntry` 和 [M2-S1.5 能力基线](m2-s1.5-delivery.md)：工具来源、顶层声明、Bash 挂载、Eval 桥与扩展、内部进程入口。新增项先分类，越权暴露或既有能力消失阻断升级。
4. **零 Rust 单文件编译与 Windows 实机冒烟（10–15 分钟，CI 自动）**：拉取新版官方预编译 `pi-natives`，执行 `Bun.build --compile`，实跑冒烟校验（握手 → `.node` 版本哨兵通过 → 内部线程首帧 → `createAgentSession` → 真实流式输出 → 审批回调 → `PI_NATIVES_DIR` 隔离 → 后台作业交付与进程树退出零残留）。
5. **版本校验与回滚**：握手校验协议版本、必需的命令能力及交付清单中的 SDK 版本。仅在协议兼容时单独回退 Worker；否则成对回退宿主和 Worker，不回写配置或历史。

---

## 4. 分阶段迭代路线图（Phase 1 → Phase 3）

```mermaid
flowchart LR
    subgraph P1["Phase 1: Windows x64 核心闭环（极薄 TS Patch 零 Rust）"]
        M0["M0<br/>单文件 Worker 与握手"] --> M1["M1<br/>进程池与冷读"]
        M1 --> S1["M2-S1<br/>核心对话工作台"]
        S1 --> S15["M2-S1.5<br/>SDK 能力对齐与准入"]
        S15 --> S2["M2-S2<br/>子代理、后台作业管理与专项交互"]
    end

    subgraph P2["Phase 2: 当时目标「满血业务能力对标」(6–8 周)"]
        M3["M3 (3–4周)<br/>OMP 工作流编排 + 极薄 TS Patch<br/>+ xterm 交互 Bash PTY"] --> M4["M4 (3–4周)<br/>全量管理中心 + 38 工具卡<br/>+ macOS/Linux 三端补齐"]
    end

    subgraph P3["Phase 3: 高阶外设与生态拓展 (持续迭代)"]
        M5["M5 (4–6周)<br/>Git/文件/TimeTravel<br/>+ WebView 浏览器接管"] --> M6["M6 (持续)<br/>定时调度 / SSH·WSL<br/>/ 局域网 Web 多端"]
    end

    S2 -->|"门禁: Windows x64 桌面联调通过，极薄 TS 补丁、零 Rust"| M3
    M4 -->|"门禁: 当时「满血 1:1 对标」+ Patch<=10文件零Rust"| M5
```

### Phase 1：Windows x64 骨架闭环（M0–M2）

新增 M2-S1.5 后取消原「第 6 周结束 M2」的假设。M0–M2-S1 保持 0 补丁；M2-S1.5 经单元 A 实测裁决，批准在本仓引入极薄私有 TS `bun patch`（仅限 3 项已定型原语钩子与内部导出补齐，≤ 5 文件 / < 100 行，零 Rust，不向上游提 PR）。后续工期从各自前置门禁通过起算，不把技术验证或原型通过计作功能交付。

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

#### M2：核心桌面工作台闭环（Alpha 版 · 极薄 TS Patch 零 Rust）

| 切片 | 当前状态与排期 | 交付边界 | 转序条件 |
|---|---|---|---|
| M2-S1 工作台 | 九项交互已确认，正式端按原契约收口 | 主会话、基础工具、队列与审批、冷重开 | 可复现真实桌面基线，既有回归与本次增量分账 |
| **M2-S1.5 SDK 能力对齐** | **已验收（7/7）** | 协议、Worker、宿主控制面，含后台执行、等待、命名服务保活、受控 Eval 扩展和作业管理接口；不新增前端 | [实施计划](m2-s1.5-delivery.md) A–G 全部通过，工具与权限差异可解释 |
| **M2-S2 专项交互** | **已验收（6/6）** | 子代理及模型角色、魔法关键词与彩虹流光、后台作业管理、Computer、专项卡、输入与工作树 | [正式验收](m2-s2-delivery.md#windows-x64-正式验收) 84/84 通过，Phase 1 出口门禁达成 |

##### M2-S1 已确认范围

- [工作台规格](../specs/m2-s1-desktop-workbench.md)与[九项评审](../specs/m2-s1-review/README.md)定义界面；[正式接线与增量回归](../specs/m1-s1-desktop-delivery.md)沿用 M1-S1 / M1-S1.1 交付编号，不另算一个里程碑。
- 按[双主题规范](../specs/ui-design-tokens.md)复用 shadcn/ui、Streamdown、32 ms 批处理与虚拟滚动。保留主会话模型与思考等级、插话/队列/停止、[审批与提问](../specs/m2-s1-review/dock.md)、读取与差异预览、Bash 只读输出、Eval 文本结果和图片生成。
- M2-S1 的 Python/JS Eval 已有执行路径；`todo` 已在工具策略内。二者不在后续阶段重复计为首次接入。

##### M2-S1.5 SDK 原生能力对齐与工具准入

- **P0 · 放开前**：建立同版本、同配置基线；收拢工具来源、Eval 内部委派与会话准入，补编译态派发、并发审批及脱敏回看。不能仅把 `restrictToolNames` 改成 `false`。
- **P0 · [后台作业](../specs/m2-s1.5-sdk-capabilities.md#5-后台作业与休眠)**：独立接入 `wait` 与受控 `proc://`，不开放 `task`。保留 `externalHost`，验证长 Bash / Eval、有限期限与仅观察派生作业的暂停、恢复、结果消费和停止。普通作业与 [Bash 命名服务](../specs/m2-s1.5-sdk-capabilities.md#51-bash-命名服务的独立保活条件p0)分别验收休眠、LRU 和退出；作业数为零不代表可以回收进程。
- **P1 · 有条件开放**：交付宿主作业列表、详情和单项取消，验证 `notify`、终态回看及关闭模型生成组件后的请求计数。目录用 `read`、文件名用 `glob`、语义用 `find`；按 SDK 设置接入只读 LSP、AST 与联网搜索。验证受控 Eval 扩展、工具选择提示和版本差异检查。执行成功与专项卡片分开验收。
- **P1 · [魔法关键词](../specs/m2-s1.5-sdk-capabilities.md#34-魔法关键词p1)**：核对原生开关、匹配、工具依赖、隐藏提示与实际思考档位。先验会话行为，不改输入器，不提前开放子代理。
- 以[技术规格](../specs/m2-s1.5-sdk-capabilities.md)和[实施计划](m2-s1.5-delivery.md)为准。需要新交互的能力只做底座验证，禁止提前对用户开放；单元 A 实证缺失的 3 项原语控制点及内部导出已拍板采用本仓极薄 TS `bun patch`（≤ 5 文件 / < 100 行，零 Rust，不向上游提 PR）。

##### M2-S2 专项交互与集成顺序

**[正式交付与验收](m2-s2-delivery.md#windows-x64-正式验收)**：六项已通过 Windows x64 桌面门禁，真实请求、零请求反例、交互评分、截图与遗留项分列记录。

1. **[子代理协作与设置](../specs/m2-s2-subagents.md)**：每批子代理独立成组，不与其他工具合并。一起交付 `task`、Eval 委派、父子消息与审批、任务卡、角色设置及自定义代理。复用 M2-S1.5 的 `wait`，新增父子等待、阻塞及作业移交验收；对照实际派发模型，见下节。
2. **[魔法关键词与彩虹流光](#m2-s2-魔法关键词与彩虹流光)（P1）**：紧接子代理接入，优先于后台作业面板。复用 1.5 的匹配与行为基线，补齐依赖 `task` 的两个关键词正例。
3. **后台作业管理**：基于宿主接口评审运行数量、名称、耗时、进度和完成提示，运行中与最近结束列表、实时输出与退出码、单独取消、命名服务状态和受控停止。按归属展示普通作业与子代理任务树，验证移交后由新所有者接收和取消，不能因可见就获得控制权。模型生成组件及说明的费用和数据范围另行确认。
4. **官方 Computer Use 与工具卡**：接入 Eval `computer` 的用户授权、可停止执行、截图与状态回看，不假设存在同名顶层工具。补齐连续读取分组、跨文件审阅、`apply_patch` 结果及 `grep`、`glob`、`ast_grep`、`lsp`、`todo`、`web_search` 等专项展示；保留通用行。
5. **输入与账号**：KaTeX、Mermaid、图片粘贴、大文本折叠、冷态 `@` 文件补全、`!`/`!!` 本地 Bash、Slash 路由（原调研 95 条，其中 44 条 TUI-only，按锁定版复核，禁止不支持的命令透传模型）、OAuth 和 `secret: true` 掩码。
6. **本地工作树**：新建和安全清理，完整 Git 面板仍在 M5。各项只在即将实施时评审本项交互。

**Phase 1 出口门禁**：M2-S2 各项通过 Windows x64 真实桌面联调并提交关键状态实景截图；本仓 TS `bun patch` 控制在极薄原语边界内（零 Rust）。[升级自动化与长期稳定性验收](#后续规划升级自动化与长期稳定性)不作为 M2 收口或进入 M3 的前置条件。

##### M2-S2 子代理与模型配置

桌面端接入 `task` 时，同步交付子代理模型配置和任务卡片。M2-S1 的会话模型选择范围不变；新增界面与交互在 M2-S2 编码前单独评审。`task` 与 Eval `agent()` / `workpool()` 共用派发策略，子代理工具依角色和授权收窄，不能因入口不同扩大权限。

- **模型角色**：可为 `@smol`、`@slow`、`@task` 等子代理使用的角色指定模型。修改角色时，引用它的子代理随之更新，直接指定模型的子代理不受影响。
- **按子代理配置**：`scout`、`reviewer`、`task`、`security-reviewer` 等可分别引用角色（如 `scout → @smol`、`reviewer → @slow`）或直接指定模型，并按模型能力设置思考等级。恢复默认只清除该子代理的覆盖项，沿用 OMP 原生选择规则。
- **[子代理运行与提醒](../specs/m2-s2-subagents.md#3-增量范围与原生能力)**：本项支持按实例单独停止、失败与原生重试展示、多层代理树及静默完成提醒，不等待后台作业面板。沿用原生递归深度与角色授权。
- **配置归属**：Worker 通过 OMP SDK 发现项目和全局代理，保存和重置配置，与命令行共用，不另存桌面副本。内置定义只读；本期支持自定义代理新建、编辑与删除。对齐 `/agents` 的描述生成、复核和范围选择。锁定版 `saveAgent` 不覆盖旧文件，改删由 Worker 受控操作原文件，沿用 SDK 校验、刷新和回读。变更从下次派发起生效，不切换运行中的子任务或主会话模型。
- **验收**：同一会话并发派发探索与审查任务，核对实际请求的模型和思考等级。覆盖角色改绑、单个子代理直接指定、恢复默认及重启后与命令行配置一致。

##### M2-S2 新建与清理本地工作树

让并行会话各用一个工作目录，不必等到 M5 的完整 Git 面板。M2-S1 只支持选择已有工作树；下列交互在 M2-S2 编码前单独评审。

- **新建**：按[菜单评审与 TUI 对照](../specs/m2-s2-worktrees.md)，欢迎页选择起点并勾选「使用新工作树」，首发自动命名、创建，不另填表。当前分支沿用 `/wt` 的改动携带与清源设置，其他本地分支从所选快照起步。不切换原目录分支。
- **会话归属**：成功后刷新列表并以新目录创建会话、启动内核。取消或创建失败时保留原目标和草稿；遇到分支重名或目录冲突，不覆盖已有内容。
- **清理**：仅允许移除由应用创建、未被会话使用且无本地改动的工作树。确认前列出分支和完整路径；不强制移除，不删除分支或会话历史。
- **验收**：用含未提交改动的临时仓库，分别从当前提交和指定分支创建工作树。核对起点、首发及重开后的实际目录，验证两会话写入同名文件互不影响，原目录分支和改动不变。覆盖取消、重名、目录冲突、拒绝清理占用中或有改动的工作树，以及确认移除后分支仍在。

---

##### M2-S2 魔法关键词与彩虹流光

**[原词流光原型和交互已确认](../specs/m2-s2-magic.md)。** 在欢迎页和对话共用的输入器里，独立关键词输入完整即出现流光，改成普通词立即消退；发送后在用户消息原位保留。只装饰命中的字形，不染整段、输入框或助手回复，不把词替换为标签。

- **视觉基线**：参考 OMP `ui/composer/magic-keywords.ts` 与 `ui/styles/messages/user.ts`。`ultrathink` 使用全彩虹，`chillax` 青至深蓝，`orchestrate` 绿至紫，`workflowz` 橙至绿，`jevify` 紫红经红至金。按词横向流动，以原生 14 色阶、1.8 秒一轮为原型起点；深浅主题分别校准对比度，减少动态效果时保留静态渐变，选中时优先保证文字可读。
- **着色不等于触发**：与原生一样，草稿按开关与正文范围预览；发送时由 SDK 按[当前工具和模型能力](../specs/m2-s1.5-sdk-capabilities.md#34-魔法关键词p1)裁决。渲染器只做装饰，不导入 SDK、不生成提示、不改思考档位。首发前、切换项目或冷读历史不能为着色启动 Worker。禁用词不着色，不渲染隐藏提示。
- **验收**：五词逐一核对预览、已发气泡与模型实际收到的提示，验证 `orchestrate`、`workflowz` 在 `task` 准入前后的差异。覆盖中文组字、混排换行、粘贴、撤销、选区复制、草稿切换、插话、排队及冷重开。装饰不得移动光标、改变原文或影响滚动；离屏消息停止动画。编码前仅评审本项原型，交付深浅主题、减少动态效果的实景截图及流光不同相位的对照。

---

### Phase 2：当时目标「满血 `omp tui` 业务能力对标」（6–8 周，M3–M4）

现行定位仍是 OMP 负责业务流程、桌面端负责交互与展示；「满血对标」不构成自行编排授权。

#### M3：Worker 工作流编排与交互 Bash PTY（M3-S0 至 M3-S4 已完成；S5、S6 未做）
- 详见 [M3-S0 源码实证](../research/m3-s0-omp-1971-audit.md)、[M3 技术规格](../specs/m3-orchestration-and-pty.md)与 [M3 垂直切片计划（S0–S6）](m3-delivery.md)。沿用 M2-S1.5 准入和作业所有权，分模式启停 `propose`、`goal`、`vibe_*` 等能力；区分交互 PTY 与只读终端。当时规划曾写命名服务输入、接管、收编、重启与持久化；M3-S3 最终只交付只读输出、确认停止与退出即停。运行策略默认保持关闭模型/服务端静默回退、Worker 永久保留 `PI_NOTIFICATIONS=off`（桌面通知统一由 Electron 主进程驱动），评估放开 `cacheWarming: "streaming"`（严禁 `"idle"`）。
- **前置放行门禁（硬契约）**：M3-S1 ～ M3-S6 严禁跨切片提前采访；每进入一个切片前，仅针对本切片触碰的 UI 承接面（并发审批卡、计划审阅视图、`xterm.js` 抽屉、非阻塞 Dock 槽位、7 域 Mention 弹层等）完成原型与交互确认并获放行。
- **`WorkflowOrchestrator`（`packages/worker/src/orchestrator/`，禁止直接导入 `@oh-my-pi/*`）**：经 `adapter/` 窄原语端口补齐 Plan Mode 全闭环（审阅/批注/批准压缩执行/打回/`@plan` 切模）、Vibe / Precise / Goal & Guided Goal / Loop、BTW / Tan / OMFG / Cleanse、Pause 全局暂停闸门、Schedule 跨休眠定时提示、Python Eval 快捷输入 (`$`/`$$`)、热态 7 域 `@` Mention 与 Slash 动态参数补全；
- **工作流专用模型**：复用 M2-S2 已动态加载全部可见角色的冷配置（`86d1177` 已原生覆盖 `@plan`），在运行时优先打通 Plan 的 `@plan` 临时切换与还原，验收规划、批准压缩执行和退出还原时的实际用模，确认规划模型不覆盖主会话与子代理默认配置；
- **极薄 TS `bun patch`（统一口径：增删合计 < 600 行、零 Rust；M3 软上限 ≤ 430 行是当时规划。当时 `19.7.1` 基线 311 行；现行补丁变更 574 行 / 35 文件）**：
  - **已实证零补丁（移除原路线图旧假设）**：并发 `toolCallId` 审批与结果观察（`19.7.1` 原生 `presentApproval` + `ApprovalBroker` + `ApprovalScope` ALS）、嵌套子工具透视（`ApprovalScope` + `preloadedPreparedExtensions` + `getEvalPreludes()`）、非破坏性 `cloneBranch` / 队列 UUID / 限额确认 / `backgroundLifecycle: "desktop"`、Chat 截断与 `renderBlocks`。
  - **经 M3-S0 批准的 3 类极薄补丁（合计预估 +77 ~ +109 行）**：
    1. `tools/bash-interactive.ts` + `tools/bash.ts`（~32–40 行）：注入 `interactivePtyRunners` WeakMap，保留 `PI_NO_PTY=1` 隔离非交互与子代理，前端落地 **`xterm.js` 统一多标签终端抽屉**（同步纳入零内核本机多标签终端与极简只读/停止后台服务输出，免除原计划的守护进程补丁）；
    2. `sdk.ts` + `tools/registry.ts` + `task/executor.ts` + `package.json`（~26–37 行，按切片分批引入）：受限模式白名单放行 `propose` / `goal`、调整 Vibe `keepAlive`、补齐 `./{goals,vibe,cleanse}/*` 导出；
    3. 当时批准的 `daemon/{protocol,server,units}.ts` 补丁（16–30 行）未按该清单落地；M3-S3 为 0 行守护进程补丁。
- 同步关注上游 `can1357/oh-my-pi` 新版原生能力，持续瘦身补丁（已标记 21 行机械冗余按需回收）。

#### M4：全量管理中心、38 工具精修与跨平台补齐（预计 3–4 周 · v1.0 RC）
- **前置放行门禁（硬契约）**：进入 M4 前必须基于 `prototypes/` 完成用户采访，逐项定稿 Settings 中心、Model Hub、Usage/Context 看板、Session Tree/Fork/Rewind、Agent Hub、扩展管理中心及新增工具精修卡片的**原型图、UI 与交互规范**并获放行；
- 动态 Schema Settings 中心（消费官方 `orderedSettings()`，剔除 `tuiOnly` 噪音，提供简体中文覆盖）。供应商、模型目录、电脑操作与用量统计已在正式桌面设置中交付，不把它们再写成尚未开始的未来项；
- **Model Hub**：统一管理 M2-S2 的子代理配置与 M3 的工作流模型，保留已有绑定和思考等级，无需重新配置。补齐全量模型角色、模型预设、采样覆盖、供应商与 API Key 管理、Secrets 隐码与粘贴密钥拦截；
- Usage 限流配额/重置积分/Context 构成看板。底栏用量与用量统计页已交付，完整 Context 构成看板仍属后续；
- 可视化 Session Tree / Fork / Rewind / Handoff / 外源会话导入（Claude/Codex/AGY）/ HTML 导出；
- Agent Hub（主/子 Agent 树与 DAG、定向 Steer/Cancel/Revive）+ Skills / Hooks / MCP / Plugins / Marketplace / Memory / Security 管理中心；按来源授权与撤销动态工具、自动学习、`cfg://` 配置写入，验证旧会话不能沿用已撤销权限；
- 补齐 38 个内置工具精修卡片（ShellViz 管道轨迹、PR/Issue 卡片、Memory/Debug/Autoresearch 等）；
- 扩展 macOS（arm64/x64）与 Linux（x64）单文件 Worker 构建与实机冒烟 CI；
- **Phase 2 出口门禁（当时表述）**：非 TUI 满血业务 100% 对标；`bun patch` 增删合计 < 600 行、零 Rust；常规升级耗时 ≤ 2 小时。现行仍以复用 OMP 业务流程为准。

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

### 后续规划：升级自动化与长期稳定性

- **升级自动化（已完成，2026-12-17）**：已按第 3.2 节交付 [`scripts/upgrade-omp.ts`](../../scripts/upgrade-omp.ts)、[`scripts/upgrade-omp-lib.ts`](../../scripts/upgrade-omp-lib.ts) 与 [`scripts/verify-omp-rollback.mjs`](../../scripts/verify-omp-rollback.mjs)（规格与验收见 [omp-upgrade-automation.md](../specs/omp-upgrade-automation.md)）；当时记录：同步将私有 TS `bun patch` 从 `19.6.1` 的 **487 行 / 25 文件** 瘦身至 `19.7.1` 初升的 **311 行 / 23 文件（零 Rust，距 600 行红线余量 289 行）**。现行补丁变更为 **574** 行 / 35 文件。实测完成 `@oh-my-pi/*` `19.6.1 → 19.7.1` 真实升版演练（冷安装 438.7 s + 审计/契约/差异/编译/M0 冒烟 292.0 s，自动化全链路合计 **约 12.2 分钟 ≤ 30 分钟**）及 `19.6.1 ↔ 19.7.1` 双二进制成对回滚验证（错配报 `VERSION_MISMATCH`、跨版本冷读 0 Worker、会话文件零改动、后台作业零重放）。
- **长期稳定性（未完成）**：在 Windows x64 连续 3 天真实编码，记录崩溃、资源占用、空闲回收、唤醒续写和退出残留。短时压力测试不抵扣连续运行时间。

## 5. 关键工程 SLO 与验收指标

| 指标 | 目标值 | 验证方式 |
|---|---|---|
| OMP 常规升级闭环耗时 | Phase 2+ ≤ 2 小时；小版本自动化演练目标 ≤ 30 分钟（`19.6.1 → 19.7.1` 实测约 12.2 分钟） | `upgrade-omp.ts` + `SdkAdapter` 契约单测 + 实机冒烟 |
| `bun patch` 规模红线 | 增删合计 < 600 行、零 Rust（现行补丁变更 574 行 / 35 文件；311 行 / 23 文件是 19.7.1 初升当时记录）；暂不以文件数量阻断 | [逐路径锁定](../specs/m2-s1.5-sdk-capabilities.md#m2-s2-同版升级门禁)必要 TS 原语、对应类型与入口；版本或未经审核的差异阻断 |
| 冷态历史首屏与资源 | 0 活跃 Worker 进程，侧边栏 < 100 ms | `ColdReadService` + `deferStart` 压测 |
| 活跃会话冷启速度 | 冷启握手 **~210 ms** + 离线 `session.init` **~300 ms**（全冷启 **~500 ms**，无需 `WarmSpare`） | Windows x64 实机基准 |
| 多工作区并发隔离 | 0 跨项目 `skill://`/`rule://`/`cwd`/环境变量泄漏 | 双 `cwd` 并发集成测试 |
| 崩溃与退出清理 | 强杀 Worker 后 0 残留子进程，主进程与其他 Tab 零受影响 | 跨平台进程树清理 + 故障注入测试 |
