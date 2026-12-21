# omp-bot

**每次开始开发前，先在基准分支执行 `git pull --ff-only`，同步成功后再创建开发 worktree 并记录起点提交。**

桌面端使用 **Rust + Rune**，主工作台不引入 Web 渲染（禁止 Electron、wry、CEF 及 Web 前端依赖）；仅允许在用户明确批准的 M2.5 右侧外链抽屉内按需动态加载系统隔离的 Microsoft Edge WebView2（零宿主 IPC、凭据与本地文件暴露）。界面用简体中文，技术标识符保留原文。

## 界面还原与验收

开工前锁定本轮 `dev` 提交，核对实景和样式源码。视觉以已签收的设计稿为准，未覆盖处对照锁定版 `dev`。交互语义和键位冲突以锁定版 OMP 和 2.0 规格为准。

- 布局、层级、尺寸、间距严格对照设计稿。字体、颜色、材质、图标尽可能一致。控件、交互、响应式和各项状态须完整实现。
- 同条件逐项核对，不得用整体相似掩盖局部缺失或明显偏差。仅由渲染引擎造成且不影响观感和操作的微小差异，记录后即可通过该项，不再反复微调。无需逐像素 RGBA 相同。

未经用户明确同意不得简化或替换原设计。旧版仅限界面素材和交互参考，不得复用业务逻辑、状态管理、会话流程、通信、存储、依赖或构建链。

## 桌面与 OMP 的边界

- Rust 管窗口、输入、绘制和受限通信。Bun 中的 OMP 管会话、历史、队列、审批和后台任务。每个活跃根会话只有一个[写入宿主](docs/2.0/README.md)，同根多窗共享。
- 已挂载控件通过 TSP 调用原回调。独立查询和定向操作走同宿主 RPC。没有当期调用方不扩协议。
- 接入或修改能力先查锁定版源码，在规格中写明原生入口和缺口。仅有 TUI 入口时先评估最小桥接，不复制控制器。可自行决定升级 OMP，须验证现有功能无损。
- OMP 适配在 `vendor/oh-my-pi` 的 Fork 直接改源码，主仓库锁定已推送提交，不维护补丁文件。更新前按[逐项清单](docs/2.0/capabilities.md)核对增删和语义变化。
- 自研编排或状态机须先说明原生方案的限制、替代方案、状态归属、维护成本和移除条件，取得用户明确同意。
- 宿主在执行前核验[输入归属](docs/2.0/native-selection/phase-2-ownership.md)。切换会话、刷新或移交窗口后旧授权失效，即使切回原会话也一样。审批绑定原请求。写入结果未知时查宿主记录，不自动重发。

底座阶段不做界面采访。进入界面切片时，`dev` 已有的界面沿用其视觉与布局；`dev` 没有且存在设计分叉的新界面，先在已忽略的 `out/prototypes/<slice>/index.html` 用零构建静态 HTML/CSS/JS 画一次性 Web 原型，沿用 `dev` 设计 Token，不改根依赖，不进入 `apps/desktop/`，并在同一页面内置 2 至 3 个备选方案及默认、悬停、按下、禁用、焦点、空态、错误态、窄窗、深浅色和减少动态效果切换。原型确认后，把选定方案、状态矩阵、交互约束和禁止副作用写入对应规格，再写 Rune 代码。无设计分叉的逻辑修复或复用既有控件免画原型。

## AI 合入前验收

**每项用户要求和适用检查都须有通过证据。任一项失败或待验，AI 不得合入或宣称完成。**

1. 在独立 worktree 记录 `$base = git rev-parse HEAD`。动手前逐项列出输入、预期、禁止的副作用和验证方法。行为变更先更新对应规格，写明场景、状态归属和接口。
2. 修复先复现并保留反例。修复和迁移用同一输入对照前后结果。重复问题优先消除错误入口或补可执行检查，修改检查须验证应通过和应拦截的场景。
3. 在根目录用 `git status --short` 查漏。暂存本次新增文件后执行 `git diff --name-status $base` 和 `git diff --check $base`。运行 `py -3 -X utf8 scripts/check_repo.py`（规则覆盖范围见[仓库检查](docs/repository-checks.md)）和 `py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'`。
4. 按最终差异和受影响行为取[验收矩阵](docs/2.0/native-selection/testing.md#检查命令与证据)的并集。脚本未覆盖的要求补回归或可重复的实测步骤与结果。改动后重跑相关检查，禁止跳过用例、放宽断言或删功能。单跑直传对照不能证明输入保护有效。

测试隔离用户配置与会话，默认使用回环模型。窗口从创建起隐藏，不得抢占焦点，前台操作须明确授权。**涉及前端或界面变更时，验收证据必须附目标真机上实际运行原生窗口的真机截图。** 离屏截图、原型图、合成画面或仅日志均不能替代真机截图。缺少前台授权、真机或环境时记为待验，写明缺项、影响和复验条件，不得合入或宣称完成。输入法、真实双窗和显示性能按[实机方案](docs/2.0/native-selection/phase-6-live.md)另验。

## 判定与交付

**每个切片和每轮执行都要闭环。** 开工先清点本轮范围内已有的技术债、遗留技术栈和剩余问题，连同本轮新发现的问题逐项修复、清理、复验。交付时两栏均须为“无”，附关闭证据。用 `py -3 -X utf8 scripts/check_coverage.py --round M1.1 M1.2` 核对本轮涉及的全部切片，按实际编号替换示例。不得靠改名、删除记录、改列后期、放宽验收或保留双轨实现清零。能自行处理的先自行处理。确需用户裁决时说明原因、已尝试方案、选项、影响和建议，请用户兜底决策。决定落实并复验前保持未通过，不合入，不宣称完成。

逐项报告要求或用例编号、复验命令或操作、预期、实测、本版脱敏证据位置和判定。密钥不入库、不写入日志。不得用历史结果或测试总数代替本次证据。

- **通过**须符合预期且证据可复查。**失败**保留证据，修复后沿原路径复验。未运行、缺授权、缺环境或证据不足记**待验**，说明缺项、影响和复验条件。
- 全部通过后仅将本次改动合入本地 `2.0`，核对合入提交和文件清单。保留无关改动，冲突无法安全解决时报告阻塞。M1 至 M9 各期按[验收表](docs/2.0/native-selection/acceptance.md)对标本期全量、回归历史能力并交付可运行版本。逐期按[放行门禁](docs/2.0/native-selection/testing.md)通过 G0 至 G4，完成 G5 独立复测与人工复核。
- 列出生产代码增删及净行数、模块影响、新增状态归属、上游兼容成本和清理结果，空项写「0」或「无」。清理被替代的路径，保留项说明原因和移除条件。切片和里程碑在验收文档中分列遗留技术债与剩余问题。

## 规则与强制手段

| 规则 | 实际强制手段 | 缺口与演进方向 |
| --- | --- | --- |
| 禁旧 `renderer/`、Electron、Web crate 及补丁文件 | `scripts/check_repo.py`（含 `dev/build-dependencies`、`peerDependencies`、`overrides`、大小写与 `.patch`）、`experiments/native-selection/rune/native_build.py` | 仅靠人工审查识别“变相复用旧逻辑” |
| M2.5 WebView2 隔离（零宿主 IPC/主机对象） | `scripts/check_repo.py`（跨扩展扫描、注释剥离、`concat!` 折叠、禁用 API 及 COM 槽位 `34/35/36/37/49/50`）、`live_demo.py` 调用 `runtime()` | COM 实现仍需真机实测与独立代码复核 |
| 不提交忽略文件与原型源码、不从桌面引用原型 | `scripts/check_repo.py`（`check_ignored_tracked()`、`PROTOTYPE_REF`） | 原型阶段是否先做 2–3 备选方案仍为人工裁量 |
| Fork 锁定已推送提交、README 声明不漂移 | `scripts/m0/omp_source.py`、`scripts/check_repo.py`（`LOCKED_FORK_RE` 核对子模块 SHA） | 语义等价仍靠 `--upstream` 与行为测试 |
| 文档链接、命令与参数、必选输入保护命令 | `scripts/check_repo.py`（`check_link`、`commands`、`nargs` 解析、剥离 HTML 注释） | 非 Python/Bun 命令（如 `cargo`、`git`）不执行静态检查 |
| 切片闭环与放行零债、设置页签顺序 | `scripts/check_coverage.py`（严格占位词拦截、表格冲突检查、页签标题核对） | 无法核实截图是否真是本版真机窗口 |
| 输入归属与防串发 | `ownership.ts`、`wire.rs`、`omp-protocol::commands`、`experiments/native-selection/prove.py --switch-control --ownership` | 无自动 CI，须按验收矩阵手跑 |
| 禁桌面端引入网络/数据库/异步运行时 crate | `scripts/check_repo.py`（`FORBIDDEN_DESKTOP_CRATES` 扫 `apps/desktop/` 下 `Cargo.toml`、`Cargo.lock`、`snapshot.lock`） | 仅按依赖名拦截，仍需人工审查变相自建协议 |
| Rust 直读 OMP 磁盘存储白名单 | `scripts/check_repo.py`（剥离注释与 `#[cfg(test)]`/`#[cfg(all(test, ...))]` 后锁 `models.yml`/`config.yml`、`sessions` 与 `.jsonl` 白名单） | 动态拼路径仍靠人工复核 |
| `rune-window` 禁分散解析命令前缀 | `scripts/check_repo.py`（禁 `apps/desktop/rune/window/src/` 非测试代码直接用 `strip_prefix`/`starts_with`/`==`/`matches!`/`match` 解析命令字面量，统一走 `omp_protocol::commands`） | 字符串数组间接遍历仍靠人工复核 |
| 离线构建与性能证据防篡改 | `scripts/prove_m2_perf.py`（`display.raw` 标识、累计漂移、尾段上界、`--resume` 文件重验与阈值重算、诊断退出码 `3`） | 仍须实体显示器与 G5 人工复核 |
| 先同步基线、真机截图、简体中文、密钥不入库 | 无自动强制（仅文档规则 / 人工复核） | 如重复违规再评估 Git Hook 或 CI 扫描 |

### 过渡期护栏退场台账

以下过渡期护栏仅保留当前列出的唯一职责，**禁止扩写**；到达退场节点须删除或替换为 OMP 原生入口。

| 路径 | 唯一允许职责 | 退场里程碑 |
| --- | --- | --- |
| `apps/desktop/src/wire.rs`、`apps/desktop/protocol/src/commands.rs` | 命令放行与前缀判定单一来源 | M7.1 / M7.2 |
| `apps/desktop/src/bridge.rs` | `local_write`、500 ms 审批延迟与单 `write` 白名单 | M3.3 |
| `apps/desktop/src/sessions.rs` | 直读 JSONL 供列表、`usageToday` 与 `Checkpoint`（在线路径退场后仅保留离线只读） | M4.2 |
| `apps/desktop/src/host.rs`、`apps/desktop/src/catalog.rs` | `localtest`、`models.yml`、`config.yml` 与 `--tools write`/`--no-tools` | M5.1 / M5.2 |
| `apps/desktop/src/attachments.rs`、`apps/desktop/protocol/src/policy.rs` | `omp-import-*` 隔离暂存与句柄/USN 校验 | OMP 原生支持隔离暂存与句柄校验前保留 |
