# omp-bot 开发约定

开工核对 `dev4.0`，只在落后远端且可安全快进时执行 `git pull --ff-only`。记录 `$base = git rev-parse HEAD` 与已有改动。并发或高风险任务用独立 worktree，只带回本次差异，保留他人未提交和未跟踪文件。

## 怎么做、何时停

- 按用户目标和最新修正明确交付物、允许范围和停止条件。讨论阶段只交方案。跨阶段或恢复长会话时重核目标，已授权的步骤直接继续。
- 改行为前从原需求和最新修正逐项提取可独立失败的结果，复用或补充[验收规格](docs/manual-acceptance/README.md)，写清动作、预期、验证层和真实断言入口。修缺陷保留修前失败与修后通过，新功能覆盖正常值和反例或边界。跨层用真实 Worker、Supervisor 与回环服务。
- [唯一门禁](scripts/gate.py) 使用 `py -3 -X utf8 scripts/gate.py`。日常 `--fast` 和定向测试，合入 `--pr`，里程碑或上游升级 `--milestone`。同一候选同一出口只跑适用的最高档。`--milestone --skip-bench` 含 PR、L3，缺基准。传 `--base $base` 比对本次改动。改规格自动关联，复用未改的行传 `--cases ID[,ID]`。纯重构及删减说明见[测试规格](docs/testing.md)。
- 失败保留首个失败点，先跑最短复现。同一根因无新假设不重跑，两次同错停该路径并查因，UI 返工最多两轮。继续独立事项。交付时区分已证实、失败、缺证和待用户签收，正式结论只在[验收总表](docs/acceptance.md)记录。
- 提交或合入前对照目标，核对 `git status --short`、`git diff --name-status $base`、`git diff --check $base`、对应候选的 PR 结果和[项目 CR](.agents/skills/omp-bot-cr/SKILL.md)。通过后仅按授权合入本地 `dev4.0`。

## 不可越过的边界

- **原型先行**。未定视觉或交互的功能先完成并确认 HTML + JS 原型，再用 Rust 实现。新增 UI 模块对照[原型矩阵](docs/ui-spec.md)的 `Signed` 或 `TextDecisionOnly`。保持本地 `ui-reference/` 完整，原型不得入库或被产品代码引用。对照 HTML 源码与实时渲染，禁止静态图代替原型、复合组件降级为文字横条。界面简体中文，统一动效。
- **原生架构**。Rust + Rune，优先 `rune-kit` 与现有组件。依[架构](docs/architecture.md)和[决策](docs/decisions.md)保持双平面，Supervisor 纯线程、无 Rune / procwatch / tokio，SQLite 仅限 Supervisor。切会话纯只读、零写入、零改锁、零唤醒，读平面 `< 16 ms`。保留三处 Bot 接缝、审批归属与切回重计 `500 ms`、Worker 代次围栏、冷热释放与重建、LSP 上限。禁引入桌面替代框架或 Rust 网络/异步运行时。仅预览抽屉可按决策使用系统 WebView，零宿主 IPC 和凭据暴露。
- **上游只读**。版本以锁文件和[上游台账](docs/fork-ledger.md)为准。`vendor/oh-my-pi` 必须干净，禁修改、领先上游的提交、补丁、`runRpcMode` 与改 `gen:rpc`。原生插件只用上游 `build:native`，经 `PI_NATIVES_DIR` 加载。双模 Worker 的适配仅限 `runtime/`。
- **隔离**。测试、基准在启动子进程前隔离 `OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、`HOME`、`USERPROFILE`、`TEMP/TMP`，清除环境凭据。Rust 用 `WorkerRuntimeConfig::extra_env` 与 `scrub_ambient_providers`，禁并发 `set_var`。严禁碰真实 `~/.omp/`，仅 L3.5b 可按 [QA Skill](.agents/skills/omp-bot-ui-qa/SKILL.md) 的显式只读凭据例外执行。
- **真窗与发包**。普通开发和 CR 禁开可见窗口。仅[独立 QA](.agents/agents/omp-bot-ui-qa.md)可操作真窗，禁改业务代码。可见 UI 合入前跑 L3.5a，正式包收口跑 L3.5b。`qa-tooling` 仅测试启用，便携包必过内嵌 Loopback 自检。L4 只留真实中文 IME 候选、跨屏 DPI、高刷主观流畅度和托盘物理手感。
- **精简与实测**。每个 crate 最多一个 `tests/suite/main.rs`。全仓 `l3_*` 最多三条，生产源码超 500 行告警、超 800 行阻断。禁止新增顶层脚本、`prove_*` / `check_*` / `verify_*` 脚本和 `experiments/`。Windows 内存由 `scripts/bench_4_0.py` 隔离实测，分列 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`，禁估算、插值或用 GC 瞬时低点代替稳态。

按需查阅[路线图](docs/roadmap.md)、[实测与技术选型](docs/tech-selection.md)和[环境准备](scripts/setup.py)。
