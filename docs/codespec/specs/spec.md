# 全量规格文档（Spec）

> `omp-bot` 全量功能规格与数据模型基线。随着 `codespec/changes/` 中特性完成并归档，按修订式方式持续更新本文件。

## 1. 产品定位

- **项目名称**：`omp-bot`
- **产品形态**：TypeScript 桌面端应用
- **当前版本阶段**：绿地设计待确认（S1 产品边界、步骤 1b 探针与步骤 2 原型已定稿，首个 SDD 变更 [`s1-m0-workspace-scaffold`](../changes/s1-m0-workspace-scaffold/proposal.md) 正在复审待开工，尚无已实现应用源码）

## 2. 已实现能力清单

当前仓库尚无已实现的业务功能模块。

## 3. 已确认业务基线索引与待合入规格

已通过前期访谈、探针实测与原型定稿锁定的产品与交互基线如下（待各里程碑代码验收并归档 `docs/codespec/changes/` 后逐批合入本文件正文）：

- **全周期路线图**：[docs/roadmap.md](../../roadmap.md)（`S1-M0 ～ S1-M5` → `S2` → `S3`）
- **S1 核心业务边界与 Q1–Q5 交互/视觉定稿**：[docs/s1-workbench-boundaries.md](../../s1-workbench-boundaries.md)（`S1-01 ～ S1-09`、单主会话 Antigravity 三栏布局、深色粒子+浅色方案 E、π 雕塑、款式 1 环形微仪、`36+13` 全事件与 `8` 阻塞交互原语对齐）
- **能力靠齐与排期清单**：[docs/research/v19.6.0-sdk-parity-and-scope.md](../../research/v19.6.0-sdk-parity-and-scope.md)（锁定 `v19.6.0` 验收基线；`/live` 与 `/collab` 延后至 S1 之后）
- **永久真值契约快照**：[docs/codespec/specs/v19.6.0-golden-snapshot.json](./v19.6.0-golden-snapshot.json)（溯源 `f8e5b80a`，供静态守卫与全量契约测试永久寻址）
- **领域共同语言**：[docs/CONTEXT.md](../../CONTEXT.md)
- **当前进行中的首个变更**：[`docs/codespec/changes/s1-m0-workspace-scaffold/`](../changes/s1-m0-workspace-scaffold/proposal.md)（Monorepo 脚手架、静态边界守卫与跨进程契约）

## 4. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立 `omp-bot` 初始规格基线，确认项目定位为 TypeScript 桌面端应用 |
| 2026-12-14 | S1 原型定稿 & 路线图建立 | 索引已锁定的 S1 业务边界、Q1–Q5 原型定稿与路线图，登记首个 SDD 变更 `s1-m0-workspace-scaffold`（仍无已实现源码） |
