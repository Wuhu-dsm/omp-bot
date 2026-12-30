# omp-bot 5.0 开发约定

[当前交付范围](docs/decisions.md#当前交付范围)优先于旧的双端计划。M0、M1 仅开发、验收 macOS。Windows 延期，保留需求与已有样例。每个 M 收尾时合并重复夹具，删除本轮临时产物，按同一候选逐项核对实际执行与反例。

开工核对 `dev5.0`、上游跟踪关系、`git status --short`，记录 `base = git rev-parse HEAD`。仅在当前分支落后其远端、无本地冲突且能安全快进时执行 `git pull --ff-only`。并发或高风险任务用独立 worktree，只带回本次差异。保留他人的暂存、未提交与未跟踪文件。旧工程留在 `dev4.0`，不跨分支回写。

## 实施与复核

- 以最新确认的目标、允许范围和停止条件为准。讨论只交方案。先读[架构核查](docs/architecture.md)、[技术方案](docs/proposals/5.0/architecture.md)、[任务表](docs/proposals/5.0/backlog.md)。需求沿用[原编号](docs/proposals/5.0/reuse.md)，原程序通过记录不得挪用。
- **每个功能点先判断 SDK 能否复用，再开发。** 新增、修改或修复功能时，逐点查[锁定版本](docs/fork-ledger.md)的 SDK 入口和实现，涉及 TUI 行为时核对其实际调用。在对应任务或验收规格中简记复用入口和范围，已有[职责核查](docs/manual-acceptance/m3.0/ownership.md)可直接引用。部分可复用时只补缺口，无法复用时先写明依据和原因。未完成判断前不得开始实现。
- **所有功能一律禁止手写映射。** SDK 已定义的对象、标识、协议值、候选、插入原文与转换规则，必须直接使用锁定 SDK 的接口和输出。不得在客户端、服务或适配层另列对应表、拼接替代值或复制算法。缺少入口先记录证据和限制，不得自行补造。必要的权限、隐私校验和原生展示不改变 SDK 语义。用真实输入、SDK 输出和下游实收建立回归。
- **目标是让门禁自动拦住同类问题。** 先判断能否把预期行为写成自动执行、自动判定结果的回归测试。能自动化的，优先复用或补齐测试夹具和断言，接入现有门禁。文档可补充说明约束和仍需人工判断的部分，不能代替可执行检查。
- 改行为前建立或复用[可执行规格](docs/manual-acceptance/README.md)，写清动作、预期、层级和可独立失败的断言。修缺陷保留修前失败与修后通过。跨层用真实 IPC、Server、Runner、锁定 SDK 与隔离回环。失败保留首错，同因两次失败停该路径并查因，继续独立事项。
- [唯一门禁](scripts/gate.py) 用 Python 3.9+。日常 `--dev` 自动选测，`--fast` 只做静态核查。未知风险全量回归。冻结后合入用 `--pr`，交付直接用对应 `--milestone`，不预跑相同完整门禁。传 `--base`，复用未改规格用 `--cases`。删减与纯重构分别说明。命令与里程碑缺项见[测试规格](docs/testing.md)。性能延期到 T30，未授权前不启动。不得把单平台或静态结果记为双端通过。
- **集中验收**　探索性 QA 与 CR 先行。按计划跑完全部可执行场景，仅阻断受影响的后续步骤。按根因集中登记首错、批修和定向复验。冻结后只修阻断项，其他改进登记到下一批。完整功能结果只按[复用条件](docs/testing.md#选测与失效条件)取证。补录报告不重复全量，真窗、签名包、独立复验和新挑战仍按同一候选核对。
- 交付前检查 `git status --short`、`git diff --name-status <base>`、`git diff --check <base>`、未跟踪文件、对应候选结果与[项目 CR](.agents/skills/omp-bot-cr/SKILL.md)。正式结论只记入[验收总表](docs/acceptance.md)。仅按明确授权提交、合入或推送。

## 边界

- **分层**　Swift 原生桌面仅用公开双工 IPC。TypeScript Server 使用 Bun、Zod 和产品 SQLite，独占业务写。独立 Runner 经 `runtime/omp-adapter` 调用 OMP SDK。冷读只用适配包的只读入口，不改业务状态、锁或执行租约，不唤醒 Runner。按[存储与恢复约定](docs/proposals/5.0/ownership.md)保持受理先提交、同会话串行、执行代次隔离、未知结果禁止自动重发。审批归原尝试与调用，切回重新计满 500 ms。首版不接 Bot 或外部网关。
- **SDK 职责**　能直调就直调。解析、编号、转换和模型语义沿用锁定上游，适配层只做必要的类型、权限与隐私边界转换。[边界情况](docs/manual-acceptance/m3.0/ownership.md#边界情况的处理)先复现并核对上游，优先删掉重复逻辑或纠正调用。禁止为猜测、单个样例或旧版本堆叠特例和兼容路径。用实际输入和下游结果验证。
- **上游只读**　版本与构建以[上游台账](docs/fork-ledger.md)为准。禁改 `vendor/oh-my-pi`、做补丁或私有上游提交、使用 `runRpcMode` 或改 `gen:rpc`。在独立导出目录用上游 `build:native`，通过 `PI_NATIVES_DIR` 加载。
- **环境**　新增或下载软件先列名称与来源并等批准。进程启动前使用环境白名单，隔离 `OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP/TMP` 和缓存。不得触碰真实 `~/.omp/`，不得自动加载环境文件。仅按[本轮授权](docs/decisions.md#当前交付范围)在本机独立验收域配置 Kimi 和调试合成问答。只交给 Runner 指定的单个凭据，禁止整份导入、记录、提交或打包。门禁和真窗 QA 使用无认证回环。
- **可见界面**　当前只交付 macOS。先看[现行 UI 规格](docs/ui-spec.md#macos-校对顺序)、[组件](docs/macos-components.md)和最近验收真窗，优先复用已签收的 SwiftUI 组件与原生交互。新增卡片、面板、抽屉、标题组、候选与选中态统一复用 GlassKit 的清透液态玻璃，沿用纯色与辅助功能回退。对照同层组件核查正常、空态、切换主题和收起状态，补齐反例。新反馈更新规格和对应反例。逐区核对 ui-reference 对应定稿及最新补图，未签收的旧 HTML 只补充场景与行为，不能覆盖现行组件。仍按[矩阵](docs/ui-spec.md)核对 `Signed` 或 `TextDecisionOnly`。复核明暗、透色、景深、弧边、焦点、悬停移出、选中平移、输入光标、折展中段和快速反向。按[复验流程](docs/testing.md#macos-应用与真窗复验)把同批 WebP 附到验收总表。保全既有 `ui-reference/`，禁止将新增草稿入库或由产品引用原型。简体中文、统一动效，复合组件不降级为文字。仅隔离预览抽屉可用系统 WebView，禁止宿主桥与凭据暴露。
- **真窗**　常规开发和评审不开可见窗口。独立 [QA](.agents/agents/omp-bot-ui-qa.md) 只在对应阶段按授权操作，不改业务代码。L3.5a 真实窗口，L3.5b 正式包。L4 仅保留中文 IME 候选、跨屏 DPI、高刷主观流畅度和托盘物理手感。
- **精简与实测**　生产源码超 500 行告警、超 800 行阻断。禁新增顶层脚本、`prove_*` / `check_*` / `verify_*` 或 `experiments/`。L3 产品冒烟最多三条。Windows 内存按 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet` 分列，禁估算、插值或用 GC 低点代替稳态。
