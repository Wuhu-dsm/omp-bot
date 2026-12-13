# omp-bot

TypeScript 桌面端应用。

## 当前状态

仓库处于初始化阶段（`dev` 分支），已完成项目导航与 `codespec/` 文档骨架初始化；应用源码、桌面端运行框架、包管理器配置及测试脚本尚未引入。

## 目录结构

```text
omp-bot/
├── AGENTS.md                        # AI Agent 项目全局导航
├── README.md                        # 项目导引
├── .gitignore                       # Git 忽略规则
└── docs/
    ├── CONTEXT.md                   # 领域共同语言（单上下文术语表）
    ├── s1-workbench-boundaries.md   # S1 OMP 桌面工作台九项决策与边界
    ├── adr/
    │   └── 0001-core-tech-stack.md  # ADR-001：核心技术选型锁定记录（D1–D7）
    ├── codespec/                    # SDD 规格与设计文档目录
    │   ├── service_context.md       # 系统边界与外部依赖上下文
    │   ├── guidelines/
    │   │   ├── coding.md            # 编码规范（基线）
    │   │   └── unittest.md          # 单元测试规范（基线）
    │   ├── specs/
    │   │   ├── spec.md              # 全量规格文档（基线）
    │   │   └── design.md            # 全量设计文档（基线）
    │   └── changes/
    │       └── archives/            # 已完成变更归档（默认占位）
    └── research/                    # 底层机制、故障档案与生态调研资料
```

## 快速开始

> 当前仓库尚未初始化 `package.json` 或桌面端脚手架，暂无可执行的安装、启动、构建或测试命令。引入脚手架后，请同步更新本节与 [AGENTS.md](./AGENTS.md)。

## 相关文档

- [AGENTS.md](./AGENTS.md)：项目上下文、约束与文档索引
- [领域共同语言（CONTEXT）](./docs/CONTEXT.md)
- [ADR-001：核心技术选型锁定记录](./docs/adr/0001-core-tech-stack.md)
- [S1 OMP 桌面工作台九项决策与边界](./docs/s1-workbench-boundaries.md)
- [全量规格](./docs/codespec/specs/spec.md)
- [全量设计](./docs/codespec/specs/design.md)
- [系统上下文](./docs/codespec/service_context.md)
- [编码规范](./docs/codespec/guidelines/coding.md)
- [单元测试规范](./docs/codespec/guidelines/unittest.md)
