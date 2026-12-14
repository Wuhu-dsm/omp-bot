# 单元测试规范（Unit Test Guidelines）

> 已同步 `S1-M1` 的测试框架、受管环境与验证命令。

## 1. 测试工具链与运行命令（已验证可用）

- **测试框架**：`vitest@5.1.2`（配置文件 `vitest.config.ts`，类型检查配置 `tsconfig.test.json`）。
- **测试文件发现范围**：`packages/**/__tests__/**/*.test.{ts,tsx}`、`packages/**/*.test.{ts,tsx}`、`apps/**/__tests__/**/*.test.{ts,tsx}`、`apps/**/*.test.{ts,tsx}`、`scripts/__tests__/**/*.test.{ts,tsx}`。
- **运行命令**：
  - 运行全仓测试：`pnpm test`
  - 运行单文件/单模块测试：`pnpm exec vitest run <路径>`
  - 运行全链路验证门禁：`pnpm verify`（`check:boundaries` + `lint` + `typecheck` + `test`）

按 [README](../../../README.md#快速开始) 分别冻结安装 pnpm 和 Bun 依赖，设置受管 Bun 绝对路径 `OMP_BOT_BUN`。`pnpm probe:upgrade` 与 `pnpm probe:memory` 独立于 `verify`；SDK 升级或启动方式变化时分别比较版本差集、真实离线回合及 Windows 私有工作集和提交量，不能用 RSS 代替准入指标。

## 2. 编写原则

- **行为与不变量导向**：测试应验证对调用方可见的行为、状态迁移矩阵、边界失败路径与黄金快照差集（如 36+13+8 真值对齐、越权审批拦截、4 KiB/64 KiB JSON 字节预算、路径穿越与双根重合、`TS2591` 隔离诊断），不写无意义恒等断言或源码文本回声测试。
- **确定性与隔离性**：单元测试不得依赖真实外部网络、真实 `~/.omp/agent/` 目录或共享全局状态；涉及临时夹具时在 `.gitignore` 目录（如 `attachments/.tmp/`）创建并在 `afterEach`/`finally` 中彻底清理。
- **桌面端分层测试**：纯契约、路径守卫与静态边界校验使用 Node 单元测试；运行时验证使用真实 Node、受管 Bun、SDK 与 SQLite，仅替换模型流，隔离用户主目录、项目、临时目录和配置。前端从 `S1-M2` 起叠加 Playwright 实景浏览器截图验证。
- **故障验收**：分别覆盖强杀 Worker、强杀控制面而旧写者仍活、锁后端错误。验证旧游标重连、并列定时逐条裁决、插话与投递的两种顺序、未知结果禁止重发、外部会话树哈希不变、工件原文回读与最终整帧预算。
- **测试文件独立编译**：6 套生产 `tsconfig` 均排除测试目录，测试文件统一由 `tsconfig.test.json` 严格类型检查，避免测试依赖的 `@types/node` 污染生产宿主类型环境。

## 3. 验收要求

- 任何代码变更完成后须先跑通受影响测试与 `pnpm verify`，全绿后再提交或执行 SDD 归档；归档变更目录后须复跑一次 `pnpm verify` 确认永久契约夹具（`docs/codespec/specs/v19.6.0-golden-snapshot.json`）依然可正常寻址。
- 若存在与当前改动无关的既有失败用例，须明确指出，不得掩盖。
