# [S1-M0] 一致性验证报告（第 4 轮跨模型复审放行）

## 1. 验证概览

| 验证维度 | 状态 | 未关闭问题数 | 说明 |
|---|---|---:|---|
| Proposal ↔ Delta-Spec | ✅ | 0 | F-01～F-06 全部在 `delta-spec.md` 具备可判定正/反例验收条件 |
| Delta-Spec ↔ Delta-Design | ✅ | 0 | 统一永久快照路径、`typescript@6.0.3`、6 套生产 + 1 套测试 `tsconfig`、分级整帧 JSON UTF-8 预算、四分类 `ExtensionUIContext` 与强类型 `UiCommand`/`UiProjectedEvent` 判别联合 |
| Delta-Design ↔ Tasks | ✅ | 0 | 预热前首次计时执行 `pnpm verify`；归档后再跑 `pnpm verify` 验证永久快照可寻址 |
| 与基线文档兼容性（`ADR-001` / `S1 边界` / `v19.6.0` 真值 / `CONTEXT.md`） | ⚠️ | 1（非阻塞待实测项） | 第 1 轮（6 P0 + 8 P1）与第 2 轮（2 P0 + 9 P1 + 4 P2）跨模型对抗审查问题全部闭环；唯一待开工步骤 1 实测项为本机 `pnpm` 精确版本号固化 |

**总体结论**：**通过（放行，可启动 `S1-M0` 编码）**。外部复审模型 `openai-codex/gpt-6.3-astra:high` 已在第 4 轮复审中明确给出**放行判定（无残余 P0/P1）**；唯一非阻塞项为开工步骤 1 实测固化本机 `pnpm` 精确版本号。

---

## 2. 第 2 轮复审（`openai-codex/gpt-6.3-astra:high`）闭环核销表

| 编号 | 级别 | 第 2 轮审查暴露的问题 | 第 3 轮修订落点与核销证据 | 状态 |
|---|---|---|---|---|
| **R2-01** | P0 | 全事件硬限 4 KiB 会在 `message_update.partial` / 5 KiB `queue_update` / `agent_end` 触发合法帧拒收与 `seq_gap`；1536 控制字符 JSON 转义可达 9216 B | 明确 SDK 原始事件与线上投影 DTO 分层（`message_update` 线上仅发增量无 `partial`）；`ArtifactRef` 扩为 6 通道通用外置；分离 64 KiB 常规投影帧上限与 4 KiB 落盘工具帧最终 `JSON.stringify` UTF-8 上限，预览按最终 JSON 字节动态缩减 | ✅ 已闭环 |
| **R2-02** | P0 | npm `typescript@latest` 为 7.0.2，不再导出旧 Compiler API，导致 `check-boundaries.mjs` 无法启动 | 根 `package.json` 精确锁定 `typescript@6.0.3`；`check-boundaries.test.ts` 先断言对合法工作区夹具真实解析通过（解析文件数 > 0 且退出 `0`） | ✅ 已闭环 |
| **R2-03** | P1 | `getEditorText`/`getToolsExpanded` 为同步读、`openTerminal` 返回 `Promise`，不能塞进单向 `extension_ui_signal` | 拆为 8 类阻塞原语 + 8 类单向信号 + 2 类 `ui_state_sync` 同步镜像状态 + S1 明确省略可选 `openTerminal` + 13 项划出表 | ✅ 已闭环 |
| **R2-04** | P1 | `approve` 响应未校验原 `ExtensionApprovalPrompt` 的可选授权范围与单次消费 | `validateExtensionUIResponse(activeRequest, response, consumedIds)` 校验租约、请求 ID、`session`/`grants` 允许范围与单次消费，非明确批准按 `"deny"` | ✅ 已闭环 |
| **R2-05** | P1 | `askDialog` 漏 `kind: "chat"` 分支；`askDialog`/`formDialog` 超时会带答案提交 | `extension-ui.ts` 逐原语精确建模，保留 `askDialog.chat` 与带答案的 `timedOut: true` 提交并补夹具 | ✅ 已闭环 |
| **R2-06** | P1 | `forkFrom` 终端导入与历史分叉复制 `scheduled_prompts`，会与原会话重复执行定时任务 | `docs/roadmap.md`（M1/M4）与 `session-meta.ts` 明确 `inheritedSchedulesPolicy: "disabled_until_reconfirmed"`，默认停用继承定时任务并排除唤醒索引，增加零重复执行验收 | ✅ 已闭环 |
| **R2-07** | P1 | 原生调度器在热 Worker 内一次 `#fire()` 连续多条到期时存在先投递后落盘移除窗口 | `docs/roadmap.md` `S1-M1` 将持久化 `(sessionId, scheduledPromptId, deliveryEpoch)` 投递围栏覆盖到冷恢复及热会话每一次实际投递前，并覆盖多条到期第 2 条崩溃测试 | ✅ 已闭环 |
| **R2-08** | P1 | UI 投影字段 `event` vs `kind+payload`、账本 `settled` 未定义、`payload: unknown` 无载荷校验 | 统一 `UiCommandEnvelope { command: UiCommand }` 与 `UiEventEnvelope { payload: UiProjectedEvent }` 强类型判别联合；移除 `settled`，全仓统一 5 态账本枚举 | ✅ 已闭环 |
| **R2-09** | P1 | `auto_compaction_end.result` 与 `thinking_level_changed.thinkingLevel` 经 JSON 序列化 `undefined` 会被删键 | 永久快照标注 `wireNullableOrOmittedFields`，线上校验器接受 `null` 或缺省，补 `JSON.parse(JSON.stringify(evt))` 往返夹具 | ✅ 已闭环 |
| **R2-10** | P1 | `electron.d.ts:6` 显式引入 `@types/node` 会使 `types: []` 在导入 `electron` 后失效，且生产 `tsconfig` 需排除测试 | 全部 6 套生产 `tsconfig` 排除测试（另建 `tsconfig.test.json`）；Preload 走窄桥接声明 + AST 禁止 Node 全局自由标识符，并在含窄桥接导入的夹具中校验具体诊断码 | ✅ 已闭环 |
| **R2-11** | P1 | 黄金快照放在变更目录内，归档后导致守卫与测试失联 | 迁移至永久基线路径 `docs/codespec/specs/v19.6.0-golden-snapshot.json`（删除变更目录临时副本），步骤 7 归档后再执行一次 `pnpm verify` 验证归档后可寻址 | ✅ 已闭环 |
| **R2-12** | P2 | 6 套 `tsconfig` 口径、Bun 锁初始化顺序、`seq` 起点 `0`、冷跑先执行 `verify` 测量顺序 | 全部统一：6 套生产 + 1 套测试；M1 先生成提交 `bun.lock` 再在干净目录 `--frozen-lockfile` 并以 `paths`/`typeRoots` 解析兄弟目录 SDK；`seq` 严格从 `0` 起步；步骤 6 在 `pnpm install` 后预热前首次计时跑 `pnpm verify` | ✅ 已闭环 |
| **R3-01** | P1 | 第 3 轮残余 5 项 P1：`TS2591`（TS 6.0.3）、无载荷 `askDialog { kind: "chat" }`、表单 `images` 与强类型 `OptionNoteDto`、`omp-botd` 单调度源独占定时投递（Worker 禁调 `start()`）、断连仅新租约归 `0` 恢复 + 2 处文本同步 | 全部闭环并同步至永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json`、`docs/roadmap.md`、`delta-spec.md`、`delta-design.md` 与 `tasks.md` | ✅ 已闭环 |

---

## 3. 遗留未决项与里程碑边界

| 项 | 级别 | 说明与处理时机 |
|---|---|---|
| 本机 `pnpm` 精确版本号固化 | 待实测（非设计阻塞） | 开工步骤 1 实测 `node -v` 与 `pnpm -v` 后写入根 `package.json` 的 `packageManager` 字段 |
| 真实受管 Bun `1.4.5` + `v19.6.0` SDK 安装、类型门禁与物理 FS 测试 | 里程碑边界（已排入 `S1-M1` 首项） | `S1-M0` 明示仅验离线骨架与永久黄金快照；真实安装与物理隔离守卫在 `S1-M1` 首项闭环 |

---

## 4. 附录

- **验证日期**：2026-12-14（第 3 轮修订）
- **永久真值快照**：[`docs/codespec/specs/v19.6.0-golden-snapshot.json`](../../specs/v19.6.0-golden-snapshot.json)（溯源 `can1357/oh-my-pi@v19.6.0` `f8e5b80af1229795be26731e0904864a0090f3de`）
