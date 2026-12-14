# AGENTS.md

## 1. 代码库概述

- **项目名称**：`omp-bot`
- **项目定位**：TypeScript 桌面端应用
- **远程仓库**：`https://github.com/Wuhu-dsm/omp-bot`
- **当前阶段**：`S1-M2` 主工作台已验收归档。Electron 45.7.0、React 工作台、受管桌面会话、锁定交互与主助手/子任务轮次存证已落地。下一节点是 `S1-M2.5` 指令中心、上下文、账户额度与基础会话控制，见[开发路线图](docs/roadmap.md)与[指令决策表](docs/codespec/specs/omp-command-parity.md)。
- **受管基线**：`dev` 精确锁 `19.6.1`，本次按用户裁决例外放行，非双审通过。恢复歧义 [#2](https://github.com/Wuhu-dsm/omp-bot/issues/2)、[#3](https://github.com/Wuhu-dsm/omp-bot/issues/3) 尚未解决，见[联验记录](docs/codespec/changes/issue-1-sdk-1961/tasks.md)。

## 2. 项目结构

```text
omp-bot/
├── AGENTS.md                        # 项目全局上下文（本文件）
├── README.md                        # 人类可读项目导引
├── package.json                     # 根 workspace 配置与验证脚本（pnpm@11.13.1）
├── pnpm-workspace.yaml              # packages/*, apps/*（不含 runtime/bun-worker）
├── tsconfig.base.json               # TypeScript 6.0.3 严格编译基线
├── tsconfig.test.json               # 测试文件专用编译配置
├── biome.json                       # Biome 2.6.11 格式与静态规则
├── vitest.config.ts                 # Vitest 5.1.2 配置（覆盖 packages/apps/scripts）
├── runtime/
│   └── bun-worker/
│       ├── package.json             # 独立受管 Bun 轨唯一清单（精确锁 @oh-my-pi/*@19.6.1）
│       ├── bun.lock                 # 受管依赖树，使用独立 Bun 冻结安装
│       ├── bunfig.toml              # 运行配置
│       └── tsconfig.json            # 受管解析配置
├── scripts/
│   ├── check-boundaries.mjs         # TS 6.0.3 Compiler API 5 类架构红线守卫
│   ├── boundary-ast.mjs             # AST/模块闭包与中文 TSDoc 解析辅助
│   ├── probe-runtime.mjs            # 升级差集与 Windows 内存探针
│   ├── build-desktop.mjs            # 构建 Main、沙箱桥和 UtilityProcess 入口
│   ├── start-desktop.mjs            # 从启动工作目录运行 Electron
│   ├── test-desktop.mjs             # 隔离 Electron、真实 SDK 与离线模型流
│   ├── desktop-scenario.mjs         # 工作台实景、故障注入及退出验收
│   └── __tests__/                   # 边界反例、TS2591 与跨宿主表单安全测试
├── packages/
│   ├── contracts/                   # @omp-bot/contracts：宿主无关三端跨进程契约与纯函数校验器
│   ├── worker/                      # @omp-bot/worker：受管 SDK、交互、投影、文件许可与存证
│   └── daemon/                      # @omp-bot/daemon：回环服务、租约、调度、SQLite 与桌面读模型
├── apps/
│   ├── web/                         # @omp-bot/web：React 19、Vite、会话流、锁定卡与双主题
│   └── desktop/                     # @omp-bot/desktop：Electron Main、托盘、零 Node Preload
├── attachments/                     # Coding Agent 中间产物目录（已加入 .gitignore）
└── docs/
    ├── CONTEXT.md                   # 领域共同语言（单上下文术语表）
    ├── architecture.md              # 当前技术分层、进程协议、存储与恢复路径
    ├── assets/runtime-layers.svg    # README 与实现文档共用的技术分层图
    ├── roadmap.md                   # 全周期开发路线图（S1-M0✅ → S1-M1..M5 → S2 → S3）
    ├── s1-workbench-boundaries.md   # S1 OMP 桌面工作台九项决策、边界与 Q1–Q5 原型定稿
    ├── adr/
    │   └── 0001-core-tech-stack.md  # ADR-001：核心技术选型锁定记录（D1–D7）
    ├── codespec/
    │   ├── service_context.md       # 周边系统与外部集成边界
    │   ├── guidelines/
    │   │   ├── coding.md            # 编码规范（已同步实际工具链）
    │   │   └── unittest.md          # 单元测试规范（已同步 Vitest）
    │   ├── specs/
    │   │   ├── spec.md              # 全量功能规格与数据模型
    │   │   ├── omp-command-parity.md # 95 个内置指令的范围、桌面交互与验收归属
    │   │   ├── design.md            # 全量架构设计与已落地模块索引
    │   │   ├── v19.6.0-golden-snapshot.json  # 首版验收快照 (f8e5b80a)
    │   │   └── v19.6.1-golden-snapshot.json  # 当前受管快照 (5ab17fa1)
    │   └── changes/
    │       └── archives/            # 已归档变更（Agent 默认不读取）
    └── research/                    # 底层机制、故障档案与生态调研资料
```

## 3. 架构与约束

- **已落地工具链与验证命令**（根目录执行）：
  - `pnpm check:boundaries`：TS 6.0.3 AST 架构边界、`"19.6.1"` 精确锁、Preload 闭包与零 Node 全局、单向依赖、400 行上限与契约中文 TSDoc 检查；
  - `pnpm lint`：Biome 格式与代码质量检查；
  - `pnpm typecheck`：6 套生产 `tsconfig`（排除测试）+ `tsconfig.test.json` 全量类型检查；
  - `pnpm test`：Vitest 全量单测（覆盖 `packages/**`、`apps/**`、`scripts/**`）；
  - `pnpm verify`：顺序执行上述 4 项完整门禁。
  - `pnpm desktop`：构建并启动桌面；`pnpm test:desktop`：隔离 Electron 实景验收；加 `--native` 后需在测试窗口选择「保留未知」。首次安装 Electron 二进制见 README。
  - 首次运行前按 [README](README.md#快速开始) 分别冻结安装两条依赖轨。验证和启动须设置 `OMP_BOT_BUN` 为受管 Bun（`>=1.4.4`）绝对路径；不以系统 PATH 替代。`pnpm probe:upgrade`、`pnpm probe:memory` 为单独探针。
- **严格包依赖边界**：`packages/contracts` 零内部/宿主依赖；`worker`/`daemon`/`web`/`desktop` 仅单向依赖 `@omp-bot/contracts`；全部 `@oh-my-pi/*` 仅在 `runtime/bun-worker/package.json` 精确锁 `"19.6.1"` 且源码仅限 `packages/worker/src/**` 导入。
- **运行时红线**：Worker 在共享配置预检通过后才加载 SDK，独占 GUI 会话 JSONL 写入；控制面持独立锁、保存意图并独占定时唤醒，禁止原生自动计时、未知结果重投、写者退出未确认时重授及 UI 直接对账。真实 SDK 验证用隔离目录和离线模型流，禁止使用个人配置与真实密钥。
- **工作台红线**：沙箱仅用 `window.ompDesktop.request/subscribe`；不向渲染端暴露回环凭据、原始 IPC、任意文件访问或核对裁决权。写删和委托不能携带已展开密钥。文件改动必须先绑定已持久化用户轮次，再逐次人工批准、独立文件许可、物理路径与前后像取证；无原生保护拒写，落笔后不确定则记未知。队列回执不代表落笔成功。
- **文档与代码一致性要求**：
  - 不在文档中编造尚未存在于 `package.json` 或仓库中的脚本命令。
  - 引入脚手架、源码目录或核心模块后，需同步更新 `AGENTS.md` 与 `docs/codespec/` 下对应全量文档。
  - 严禁将密钥、Token 或真实环境凭据写入仓库与文档。

## 4. 编码规范

- **模块划分与单向依赖**：单文件只承担单一职责，严格遵守分层与模块单向依赖边界（入口/UI、业务编排、桌面运行时/原生桥接、持久化、类型定义分离；具体包边界待脚手架落地后同步补充），禁止循环依赖与混写。
- **工具函数独立拆文件**：无状态、纯函数及通用辅助逻辑（脱敏、解析、校验、路径/时间/格式转换等）必须放入独立工具文件（如同域独立文件或 `utils/`），严禁揉在业务文件中；业务文件内累计超过 ~50 行或出现复用的私有 helper 应立即外提（避免把仅用一次的 3–5 行平凡语句过度拆碎）。
- **单文件上限 400 行**：新建或重构的业务/工具/UI 文件不超过 **400 行**（推荐 150–300 行）；修改已超限旧文件时执行**只减不增**，新逻辑拆入独立子模块（测试文件与纯静态声明可适当放宽，过长测试按场景拆分）。
- **函数粒度与复用**：单函数建议不超过 **50 行**、嵌套 **≤ 3 层**（优先 early return）；写新逻辑前优先复用既有模块，重复 2 次以上的非平凡逻辑抽为共享函数，其余通用约束见 [编码规范](docs/codespec/guidelines/coding.md)。
- **中文注释**：模块、导出的类/函数/方法及有意义的实现边界使用简洁的中文注释，说明用途、约束或设计原因。所有 TypeScript 接口（含内部接口）的字段与成员，以及公开契约中的对象类型字段（含内联与嵌套字段），使用中文 TSDoc（`/** 中文说明 */`），便于 IDE 展示。保留既有有效说明，避免逐行复述代码。
- **全系统中文界面展示**：所有面向用户的界面文案（桌面端主界面及后续前端模块的导航、按钮、标签页、标题、占位符、状态徽标、空态提示、弹窗、筛选器与错误提示）一律使用简洁自然的**简体中文**，禁止在界面展示英文文案；仅保留技术专有标识符（项目/品牌名 `omp-bot`、模型 ID、文件路径/文件名、数据库表名/列名、API 路径、`INSERT`/`UPDATE`/`DELETE` 等 SQL 操作词、工具名 `Read`/`Write`/`Edit`/`Bash` 与 `[REDACTED]`）。
- **前端实景渲染截图交付**：凡涉及前端或界面视觉变更的需求，在原型定稿、PR 交付与收口验收阶段均须附带关键页面与核心状态的真实浏览器（如无头 Chrome）实景渲染截图。

## 5. 开发工作流

- **分支约定**：
  - `main`：稳定主分支。
  - `dev`：日常开发集成分支（当前初始化工作所在分支）。
- **推进单位**：里程碑（M）定范围与退出条件，垂直切片（Slice）交付可运行、可独立验收的行为，任务（Task）分配具体工作。收到「推进 M」时，优先打通最小端到端场景，再按依赖自动推进其余切片，直至该 M 收口；不以分层代码写完代替场景跑通。

### 5.1 里程碑设计与开工

- **一条主线**：当前分支只推进一个 `docs/codespec/changes/<变更ID>-<特性描述>/`。新特性或架构变更按需维护 `proposal.md`、`delta-spec.md`、`delta-design.md`、`tasks.md`、`validation.md` 与 `state.json`。永久真值快照留在 `docs/codespec/specs/`。
- **独立需求隔离**：每个独立需求必须使用独立分支和 Git Worktree，开发、验证、归档与提交均在对应工作树内完成。即使改动文件不重叠，也不得共用工作树并行推进不同需求。同一需求内的切片可按 §5.2 并行。
- **先定验收，再拆任务**：对照[路线图](docs/roadmap.md)，在 `tasks.md` 按切片列出可观察结果、前置依赖、负责人及验证方式，覆盖全部退出条件。公共契约只写一次；写入、授权、隔离、跨进程副作用须写清失败与恢复判例。纯视觉调整沿用定稿与截图验收，不另写整套设计。
- **编码前复审**：SDD 设计完成后，派发独立异构模型只读对抗复审，核验上游源码真值、协议语义、架构红线、异常裁决与验收可判定性。修订并复审至无 P0/P1 且明确放行，方可按约定契约编码。若公共契约或安全边界改变，先补设计并复审受影响部分。

### 5.2 切片开发与交付

- **按依赖并行**：主 Agent 负责公共契约、共享文件和集成；将边界清晰、互不阻塞的任务并行派发，自己推进关键路径。同一文件同时只由一人修改，不为凑并发拆任务。安全前置条件未通过，不开放依赖它的能力。
- **高风险切片即时预审**：涉及写入、授权、密钥、隔离或跨进程副作用的切片，一经集成即派发独立只读专项预审，核对实际调用链、失败与恢复判例及测试证据。发现 P0/P1 时，先修复并复核通过，再开放依赖该切片的能力；无关切片继续推进。预审结论记入 `tasks.md`，不计入也不替代里程碑正式双审。
- **验收即反馈**：切片集成后，验证实际场景、受影响模块及调用方，覆盖约定的异常路径；UI 变更附真实渲染截图。更新 `tasks.md`，记录验证证据，简报「已交付 / 如何体验 / 下一步 / 阻塞」。长任务以每 15 分钟一次为反馈目标，不等整个 M 结束才汇报。
- **默认继续**：切片通过后无需逐次请示，不重复建档、正式双审或归档。遇需用户裁决的范围、架构冲突或未授权的不可逆操作，暂停相关任务并说明选项，其余独立工作继续。切片验收不等于提交授权；提交代码前仍须按[测试规范](docs/codespec/guidelines/unittest.md)跑通受影响测试与 `pnpm verify`。

### 5.3 里程碑验收与归档

- **正式双审（含首轮最多 3 轮）**：全部切片集成后，按真实场景逐项核销退出条件并跑通 `pnpm verify`，再并行派发独立只读双审。首轮覆盖整个里程碑。Astra 查需求、实现、边界、测试与架构；Grok 从用户场景查遗漏、过度防御、过度实现、权限与维护成本。
- **定向复审与放行**：P0/P1 修复后，重验受影响的真实场景、重跑 `pnpm verify`，再派发双方复审。第 2、3 轮只核对上轮问题、对应修复及其直接影响面，按原触发路径和回归证据逐项裁决，不重复全量审查。双方均无 P0/P1 方可放行；第 3 轮仍有 P0/P1 则交用户裁决，不放行。
- **只归档一次**：全部退出门禁与双审通过后，将变更目录移至 `docs/codespec/changes/archives/YYYY-MM-DD-<变更ID>-<特性描述>/`，同步修订 `spec.md`、`design.md`、`service_context.md`、编码/测试规范及本文件。归档后复跑 `pnpm verify`，确认永久夹具可寻址。

- **Agent 中间产物目录**：`attachments/` 专门用于存放 coding agent 产生的中间产物（如临时草稿、截图、脚本输出、中间分析文件等），已加入 `.gitignore`。所有不需纳入版本控制的中间落盘文件统一写入 `attachments/`，避免散落在仓库根目录或已跟踪目录中。
- **默认忽略路径**：`docs/codespec/changes/archives/` 为历史归档目录，常规开发任务默认不读取；`attachments/` 为本地中间产物目录，默认不纳入 Git 追踪。

## 6. 文档索引

|文档|职责|
|---|---|
|[./README.md](./README.md)|项目简介与快速导引|
|[./docs/architecture.md](./docs/architecture.md)|当前实现、分层图、关键流程、源码与验证入口|
|[./docs/CONTEXT.md](./docs/CONTEXT.md)|领域共同语言（单上下文术语表）|
|[./docs/roadmap.md](./docs/roadmap.md)|全周期开发路线图（`S1-M0 ～ S1-M5` → `S2` → `S3`）|
|[./docs/adr/0001-core-tech-stack.md](./docs/adr/0001-core-tech-stack.md)|ADR-001：核心技术选型锁定记录（D1–D7，锁定 D3-B 独立受管 Bun SDK）|
|[./docs/s1-workbench-boundaries.md](./docs/s1-workbench-boundaries.md)|S1 OMP 桌面工作台九项决策、边界与 Q1–Q5 原型定稿|
|[./docs/codespec/service_context.md](./docs/codespec/service_context.md)|外部依赖、系统边界与集成契约|
|[./docs/codespec/specs/spec.md](./docs/codespec/specs/spec.md)|全量功能规格与数据模型|
|[./docs/codespec/specs/design.md](./docs/codespec/specs/design.md)|全量架构设计与已锁定基线|
|[./docs/codespec/specs/omp-command-parity.md](./docs/codespec/specs/omp-command-parity.md)|内置指令逐项取舍、入口与验收归属|
|[./docs/codespec/guidelines/coding.md](./docs/codespec/guidelines/coding.md)|TypeScript 桌面端编码规范|
|[./docs/codespec/guidelines/unittest.md](./docs/codespec/guidelines/unittest.md)|单元测试与验证规范|
