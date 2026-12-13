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
└── codespec/                        # SDD 规格与设计文档目录
    ├── service_context.md           # 系统边界与外部依赖上下文
    ├── guidelines/
    │   ├── coding.md                # 编码规范（基线）
    │   └── unittest.md              # 单元测试规范（基线）
    ├── specs/
    │   ├── spec.md                  # 全量规格文档（基线）
    │   └── design.md                # 全量设计文档（基线）
    └── changes/
        └── archives/                # 已完成变更归档（默认占位）
```

## 快速开始

> 当前仓库尚未初始化 `package.json` 或桌面端脚手架，暂无可执行的安装、启动、构建或测试命令。引入脚手架后，请同步更新本节与 [AGENTS.md](./AGENTS.md)。

## 相关文档

- [AGENTS.md](./AGENTS.md)：项目上下文、约束与文档索引
- [全量规格](./codespec/specs/spec.md)
- [全量设计](./codespec/specs/design.md)
- [系统上下文](./codespec/service_context.md)
- [编码规范](./codespec/guidelines/coding.md)
- [单元测试规范](./codespec/guidelines/unittest.md)
