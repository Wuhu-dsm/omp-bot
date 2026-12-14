# omp-bot

TypeScript 桌面端应用。

## 当前状态

仓库处于绿地设计就绪阶段（`dev` 分支），已完成 [ADR-001](./docs/adr/0001-core-tech-stack.md)（`D3-B` + `v19.6.0` 基线 + 方案二配置共用与会话隔离）、[S1 边界与 Q1–Q5 原型定稿](./docs/s1-workbench-boundaries.md)、[步骤 1b Windows 强制探针实测（P1–P5 全通过）](./docs/research/step-1b-windows-sdk-probe-report.md) 以及 [全周期开发路线图](./docs/roadmap.md)；当前已建立首个 SDD 变更 [`s1-m0-workspace-scaffold`](./docs/codespec/changes/s1-m0-workspace-scaffold/proposal.md)，应用源码与 `package.json` 尚未引入。

## 目录结构

```text
omp-bot/
├── AGENTS.md                        # AI Agent 项目全局导航
├── README.md                        # 项目导引
├── .gitignore                       # Git 忽略规则
└── docs/
    ├── CONTEXT.md                   # 领域共同语言（单上下文术语表）
    ├── roadmap.md                   # 全周期开发路线图（S1-M0..M5 → S2 → S3）
    ├── s1-workbench-boundaries.md   # S1 OMP 桌面工作台九项决策、边界与 Q1–Q5 原型定稿
    ├── adr/
    │   └── 0001-core-tech-stack.md  # ADR-001：核心技术选型锁定记录（D1–D7，锁定 D3-B 与 v19.6.0）
    ├── codespec/                    # SDD 规格与设计文档目录
    │   ├── service_context.md       # 系统边界与外部依赖上下文
    │   ├── guidelines/
    │   │   ├── coding.md            # 编码规范（基线）
    │   │   └── unittest.md          # 单元测试规范（基线）
    │   ├── specs/
    │   │   ├── spec.md              # 全量规格文档（基线）
    │   │   └── design.md            # 全量设计文档（基线）
    │   └── changes/
    │       ├── s1-m0-workspace-scaffold/  # 当前进行中变更（S1-M0 脚手架与契约）
    │       └── archives/            # 已完成变更归档（默认占位）
    └── research/                    # 底层机制、故障档案与生态调研资料
```

## 快速开始

> 当前仓库尚未初始化 `package.json` 或桌面端脚手架，暂无可执行的安装、启动、构建或测试命令。引入脚手架后，请同步更新本节与 [AGENTS.md](./AGENTS.md)。

## 相关文档

- [AGENTS.md](./AGENTS.md)：项目上下文、约束与文档索引
- [领域共同语言（CONTEXT）](./docs/CONTEXT.md)
- [全周期开发路线图（Roadmap）](./docs/roadmap.md)
- [ADR-001：核心技术选型锁定记录（D3-B）](./docs/adr/0001-core-tech-stack.md)
- [S1 OMP 桌面工作台九项决策、边界与原型定稿](./docs/s1-workbench-boundaries.md)
- [全量规格](./docs/codespec/specs/spec.md)
- [全量设计](./docs/codespec/specs/design.md)
- [系统上下文](./docs/codespec/service_context.md)
- [编码规范](./docs/codespec/guidelines/coding.md)
- [单元测试规范](./docs/codespec/guidelines/unittest.md)
