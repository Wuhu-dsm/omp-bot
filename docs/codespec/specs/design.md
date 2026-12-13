# 全量设计文档（Design）

> 面向 AI Agent 与开发者的精简架构基线。本文件仅描述已落地或已确认的设计约束，不臆测未实现的模块结构。

## 1. 当前架构状态

- **已锁定技术基线**：详见 [ADR-001：核心技术选型锁定记录](../../adr/0001-core-tech-stack.md)（`D1–D7` 已拍板）。
- **当前代码现状**：仓库仍处于绿地阶段，尚无应用源码、`package.json`、`tsconfig.json` 或可执行脚本；以下技术栈为**已批准目标基线，尚未落地代码**。

## 2. 已锁定架构选型基线（ADR-001）

1. **桌面运行框架与进程模型（`D1-1` / `D2-R1` / `D2-M1`）**：
   - Electron 44/45 薄壳（锁定通过门禁的 45 安全补丁版），**Windows x64 安装包先行**，macOS（`arm64`/`x64`）与 Linux 按同门禁后续开放。
   - **纯 Node 24** 本地守护进程 `omp-botd`（零 Bun 依赖），桌面默认作为 Electron UtilityProcess 运行，**关窗留托盘常驻、彻底退出应用即停止**；通过 Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器。
2. **OMP 核心集成方案（`D3-A+`）**：
   - **路线 A+**：调用官方跨平台 `omp` / `omp.exe` 二进制（`--mode rpc-ui`，协商 Protocol v2），配合严格限定 4 项官方 Extension API 职责的小型 `--trusted-extension`（结构化审批归属 / `pi.setActiveTools` 热切 / AsyncJob 查询取消 / `tool_result` 前置工件化），结合 CLI `--fork`、内建 `/mcp` 与 `/jobs`，以及 `node-pty` + `xterm.js` 的**原版 TUI 冷交接**。
   - 严禁 Fork/Patch 上游 OMP；严禁两个写者并发写同一会话 JSONL。
3. **UI 技术栈与状态管理（`D4-1`）**：
   - React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn；Zustand（UI 切片与热帧缓冲）+ TanStack Query（服务端读模型）+ TanStack Virtual + CodeMirror 6 + xterm.js + React Flow。全系统界面简体中文，变更交付真实浏览器截图。
4. **核心领域划分与数据真相源（`D5-1` / `D6-P1` / `D6-C2`）**：
   - **持久化**：OMP 独占会话 JSONL 写权（`omp-botd` 只读 + 可重建 SQLite 索引）；应用与数字员工数据使用 `omp-bot.sqlite`（WAL + Drizzle ORM）纯关系表，禁用 `payload_json` 业务状态双写；应用及外部渠道凭据经 Electron `safeStorage` 隔离存储。
   - **数字员工**：三层模型（心智 / Worktree 工人+完成门 / 表达）+ 四端口（`WakeIngress` / `LeaseScheduler` / `KanbanGovernance` / `ConnectorGateway`）+ 统一人工收件箱，全部独立在 `omp-botd`。
   - **阶段与首期渠道**：先 `S1`（工作台与 OMP 执行基座）→ 再 `S2`（数字员工闭环与渠道）→ `S3`（多端签名分发）；首期外部渠道锁定 **飞书（长连接）+ GitHub**。
5. **工程化、测试与分发（`D7-1`）**：
   - `pnpm` Workspace + Biome + TypeScript `strict` + Vitest（含 Fake RPC / SQLite 契约用例）+ Playwright 实景截图 + `electron-builder`（NSIS 先行）；应用轨与官方 OMP 二进制轨独立校验与回滚。

## 3. 模块索引

暂无已落地代码模块。待路线图启动并引入脚手架与源码后，按实际目录结构补充各模块入口路径与职责说明。

## 4. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立初始架构基线与待决策架构项清单 |
| 2026-12-13 | `ADR-001` 选型拍板 | 锁定 `D1–D7` 全套技术选型（Electron + Node 24 + A+ + React 19 + SQLite/Drizzle + S1→S2 + 飞书/GitHub + pnpm/Biome/Vitest/Playwright/electron-builder） |
