# 编码规范（Coding Guidelines）

> 面向 `omp-bot`（TypeScript 桌面端应用）的初始编码基线。当前仓库尚未配置具体 Linter、Formatter 或桌面端框架，落地工程脚手架后需将实际配置文件与已验证检查命令同步回本文件。

## 1. TypeScript 基础原则

- 优先开启严格类型检查（`strict: true`），避免使用隐式 `any` 或无约束的类型断言。
- 跨模块边界（如主进程与渲染进程 IPC、核心领域服务与 UI 层）使用显式、可序列化的 TypeScript 类型定义作为契约。
- 优先使用清晰、扁平的模块划分，避免循环依赖与过深抽象。

## 2. 桌面端工程边界（待脚手架落地后细化）

- 将纯业务逻辑/领域状态与桌面运行时 API、UI 框架代码隔离，便于独立测试与演进。
- 所有敏感凭据（API Key、Token 等）不得硬编码或提交至仓库，统一通过运行时配置或系统安全存储注入。
- 处理本地文件路径与子进程命令时，显式考虑跨平台差异（Windows / macOS / Linux，当前开发环境为 Windows）。

## 3. 代码检查工具链

- **类型检查 / Lint / Format**：待定（尚未存在 `package.json`、`tsconfig.json` 或 ESLint/Biome/Prettier 配置）。
- **要求**：引入工具链后，在此登记真实的脚本名称与执行方式，确保与 `package.json` 一致。
