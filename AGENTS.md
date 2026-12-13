# AGENTS.md

## 代码库概述

- **项目名称**：`omp-bot`
- **项目定位**：TypeScript 桌面端应用
- **远程仓库**：`https://github.com/Wuhu-dsm/omp-bot`
- **当前阶段**：绿地初始化阶段；仓库仅包含项目导引与 `codespec/` 文档骨架，尚未引入应用源码、`package.json`、`tsconfig.json` 或自动化测试脚本。

## 项目结构

```text
omp-bot/
├── AGENTS.md                        # 项目全局上下文（本文件）
├── README.md                        # 人类可读项目导引
├── .gitignore                       # Git 忽略配置
└── codespec/
    ├── service_context.md           # 周边系统与外部集成边界
    ├── guidelines/
    │   ├── coding.md                # 编码规范
    │   └── unittest.md              # 单元测试规范
    ├── specs/
    │   ├── spec.md                  # 全量功能规格与数据模型
    │   └── design.md                # 全量架构设计与待决策项
    └── changes/
        └── archives/                # 已归档变更（Agent 默认不读取）
```

## 架构与约束

- **已确认约束**：使用 TypeScript 构建桌面端应用。
- **未确定项（严禁假设为已存在）**：桌面端框架（如 Electron / Tauri 等）、包管理器、UI 框架、状态管理、构建与打包工具、测试框架及运行时依赖。
- **文档与代码一致性要求**：
  - 不在文档中编造尚未存在于 `package.json` 或仓库中的脚本命令。
  - 引入脚手架、源码目录或核心模块后，需同步更新 `AGENTS.md` 与 `codespec/` 下对应全量文档。
  - 严禁将密钥、Token 或真实环境凭据写入仓库与文档。

## 开发工作流

- **分支约定**：
  - `main`：稳定主分支。
  - `dev`：日常开发集成分支（当前初始化工作所在分支）。
- **SDD 变更流程**：
  1. 新特性或架构变更在 `codespec/changes/<变更ID>-<特性描述>/` 下维护 `proposal.md`、`delta-spec.md`、`delta-design.md`、`tasks.md`（按变更规模取用）。
  2. 当前分支同一时间建议只推进一个进行中的特性目录。
  3. 变更完成后，将特性目录移至 `codespec/changes/archives/YYYY-MM-DD-<变更ID>-<特性描述>/`，并对 `codespec/specs/spec.md`、`codespec/specs/design.md`、`codespec/service_context.md` 及本文件执行修订式更新。
- **默认忽略路径**：`codespec/changes/archives/` 为历史归档目录，常规开发任务默认不读取。

## 文档索引

| 文档 | 职责 |
|---|---|
| [./README.md](./README.md) | 项目简介与快速导引 |
| [./codespec/service_context.md](./codespec/service_context.md) | 外部依赖、系统边界与集成契约 |
| [./codespec/specs/spec.md](./codespec/specs/spec.md) | 全量功能规格与数据模型 |
| [./codespec/specs/design.md](./codespec/specs/design.md) | 全量架构设计、关键决策与待定选型 |
| [./codespec/guidelines/coding.md](./codespec/guidelines/coding.md) | TypeScript 桌面端编码规范 |
| [./codespec/guidelines/unittest.md](./codespec/guidelines/unittest.md) | 单元测试与验证规范 |
