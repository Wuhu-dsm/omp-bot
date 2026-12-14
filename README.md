# omp-bot

TypeScript 桌面端应用。

## 当前状态

仓库已完成 **`S1-M0`（Monorepo 工程底座、TS 6.0.3 AST 边界守卫与 `@omp-bot/contracts` 三端契约）** 并通过全量验证归档（`dev` 分支），准备进入 **`S1-M1`（双层运行时、会话隔离与内存闭环）**。全周期进度见 [开发路线图](./docs/roadmap.md)。

## 目录结构

```text
omp-bot/
├── AGENTS.md                        # AI Agent 项目全局导航
├── README.md                        # 项目导引
├── package.json                     # 根 workspace 配置与脚本（pnpm@11.13.1）
├── pnpm-workspace.yaml              # packages/*, apps/*
├── tsconfig.base.json               # TypeScript 6.0.3 严格编译基线
├── tsconfig.test.json               # 测试编译配置
├── biome.json                       # Biome 2.6.11 规则配置
├── vitest.config.ts                 # Vitest 5.1.2 测试配置
├── runtime/bun-worker/package.json  # 独立受管 Bun 轨精确锁定清单（19.6.0）
├── scripts/                         # 静态架构边界守卫与隔离测试
├── packages/
│   ├── contracts/                   # @omp-bot/contracts（三端跨进程契约与纯函数校验器）
│   ├── worker/                      # @omp-bot/worker（受管 Bun SDK 防腐层与路径守卫）
│   └── daemon/                      # @omp-bot/daemon（Node 24 omp-botd 控制面骨架）
├── apps/
│   ├── web/                         # @omp-bot/web（前端工作台渲染层骨架）
│   └── desktop/                     # @omp-bot/desktop（Electron Main 与 Preload 分离骨架）
└── docs/                            # 架构、规格、路线图与调研文档
```

## 快速开始

前置环境：Node `>=24.0.0`、`pnpm@11.13.1`。

```bash
pnpm install            # 安装工作区依赖
pnpm verify             # 全链路门禁：边界守卫 + Biome + 6+1 类型检查 + Vitest 全量单测
pnpm check:boundaries   # 仅运行 TS 6.0.3 AST 架构边界守卫
pnpm lint               # 仅运行 Biome 检查
pnpm typecheck          # 仅运行全仓 6 套生产 + 测试 TypeScript 严格检查
pnpm test               # 仅运行 Vitest 全量单元测试
```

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
