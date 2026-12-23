# 维护仓库入口

在仓库根目录用 Python 3.11 及以上版本运行 `py -3 -X utf8 scripts/check_repo.py`。Linux 下运行 `python3 scripts/check_repo.py`。检查只读当前 Git 工作树，包含未忽略的新文件。退出码 0 表示静态检查通过。失败时按输出的文件和位置修正，核对提交清单以免遗漏未跟踪的依赖。

| 变更 | 自动检查 | 仍须实测或判断 |
| --- | --- | --- |
| 改名、删除文档或脚本 | 检查根目录 `AGENTS.md`、`README.md` 和 `docs/` 下 Markdown 的行内本地链接、标题锚点及源码行号范围。根指令中独立标注的源码与文档路径须存在 | 外链、引用含义、命令运行结果 |
| 修改验收入口 | 校对文档中仓库根目录的 Python 脚本，识别 `-B`、直接声明的 argparse 开关、开关所需的固定或多个值、必填位置参数。校对 Bun 脚本路径和根清单中的任务名 | 不执行文档中的命令。参数取值、环境和副作用另验 |
| 忽略文件 | 拦截已被 `.gitignore` 忽略但仍被 Git 跟踪的路径。失败时对该路径执行 `git rm --cached`，文件可留在工作区 | 是否应改忽略规则本身另判 |
| 原生桌面 | 在含 2.0 文档或宿主复验入口的工作树拦截旧桌面渲染目录、Electron、已知 Rust Web 渲染直接依赖、提交到 `prototypes/` 或已跟踪的 `out/prototypes/` 的 Web 原型源码或构建清单，以及 `apps/desktop/` 对原型目录的引用。输入保护复验须同时包含直传对照与受保护路径 | 传递依赖、实际分发物、加载模块、宿主与窗口行为另验 |

## 按里程碑检查覆盖范围

[阶段目标和覆盖图](2.0/README.md#能力覆盖图) · [逐项清单](2.0/capabilities.md) · [切片验收](2.0/native-selection/acceptance.md) · [G0 至 G5](2.0/native-selection/testing.md)

| 时机 | 在仓库根目录运行 | 检查边界 |
| --- | --- | --- |
| 日常改动 | `py -3 -X utf8 scripts/check_repo.py` | 包含 [静态覆盖检查](../scripts/check_coverage.py)。检查阶段、切片、功能与性能编号、重复项、数量、别名和子命令归属。无须安装 OMP |
| 开始 M、变更依赖或正式放行 | `py -3 -X utf8 scripts/check_coverage.py --upstream` | 用 [Bun 枚举器](../scripts/m0/catalog.mts)读取锁定的原版发行包，从子模块读取同版源码，按名称、设置页签、类型、可见条件、凭据和 RPC 协议默认标记对账。需先初始化子模块，安装 Bun、npm 与 Git |
| 展开工作清单 | `py -3 -X utf8 scripts/check_coverage.py --list=M1` | 在标准输出生成本期及前期累计的 Markdown 验收表，包含单项标识符、专项、动态入口和 G0–G5。替换阶段号即可查 M1 至 M9 |
| 切片收口和 M 收口 | `py -3 -X utf8 scripts/check_coverage.py --round M1.1 M1.2` | 传入本次收口涉及的全部切片。逐个核对证据文件，收口时必须清零。切片开发中只在证据文件登记未完成项，不要求此时清零。此命令本身仍要求所列切片的闭环记录齐备，开发中运行失败只表示尚未收口，不改变验收状态 |
| 提交阶段验收 | `py -3 -X utf8 scripts/check_coverage.py --release=M1` | 读取 `docs/2.0/releases/M1.md`。当期和往期切片须通过并链接证据，表内须逐项通过、附本版证据，并注明构建。`遗留技术债 无` 和 `剩余问题 无` 各限一行，缺失、重复或未清零均阻止放行 |

M1 起，每次执行按[放行门禁](2.0/native-selection/testing.md)清点、修复和复验。把下表放在验收表链接的本版证据文件内，每个切片一行。状态改为通过时，静态检查核对本切片记录唯一、两栏均为“无”、四项证据齐全。G5 仍须核实证据内容。没有改动界面的切片，写明所回归的现有界面和交互。

| 切片 | 遗留技术债 | 剩余问题 | 原输入、处置和同路径复验 | dev 对照 | Rune 实景 | 交互与动效 |
| --- | --- | --- | --- | --- | --- | --- |
| M1.1 | 待验 | 待验 | — | — | — | — |

首次使用时把模板保存到对应阶段文件，已有记录按差异增量更新。条目标识不改，逐行填入判定和可追溯的结果位置。多条可以共用一份日志，注明具体用例或行号。切片通过后将[验收表](2.0/native-selection/acceptance.md)中的状态和证据链接一起更新。自动化结果可按同一格式生成。真实设备、身份权限、动态清单、行为等价及证据真实性由独立复核人检查。以上任一命令通过都不能单独证明用户体验等价。

上游对账默认在系统临时目录用 `scripts/m0/package-lock.json` 隔离安装。Windows 将 `TEMP`、`TMP`、`npm_config_cache`、`BUN_INSTALL_CACHE_DIR` 设在 D 盘。已有原版隔离安装时可将 `M0_ROOT` 指向含 `node_modules` 的绝对目录。对账失败先检查新增、移除、改名或移动的条目，更新清单、切片和测试后再调整计数。升级时另查含义、默认值、权限和历史格式，保留旧版差异直至验收。

## 检查脚本自身

修改检查时运行 `py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'`。用同一反例证明违规时会失败，合法相邻场景仍能通过。例如，提交 `056e655` 移除了旧桌面，根指令仍要求修改已删除的样式入口。提交 `fe25c09` 删除了升级技能，升级文档仍引用原路径。单独检查空白字符无法发现这些问题。

收到重复纠正时，先找对应的提交、回滚或验收反例。优先消除多余状态源和错误入口，其次用类型、静态检查或行为测试约束。检查报错应指出修复入口。删去已被验证覆盖的重复说明，保留审批、操作授权和需要判断的取舍。历史结论注明适用版本，当前命令只在对应验收文档维护。

## 规则与强制手段

| 规则 | 实际强制手段 | 缺口与演进方向 |
| --- | --- | --- |
| 禁旧 `renderer/`、Electron、Web crate 及补丁文件 | `scripts/check_repo.py`（含 `dev/build-dependencies`、`peerDependencies`、`overrides`、大小写与 `.patch`）、`scripts/desktop/native_build.py` | 仅靠人工审查识别“变相复用旧逻辑” |
| M2.5 WebView2 隔离（零宿主 IPC/主机对象） | `scripts/check_repo.py`（跨扩展扫描、注释剥离、`concat!` 折叠、禁用 API 及 COM 槽位 `34/35/36/37/49/50`）、`experiments/native-selection/rune/live_demo.py` 调用 `runtime()` | COM 实现仍需真机实测与独立代码复核 |
| 不提交忽略文件与原型源码、不从桌面引用原型 | `scripts/check_repo.py`（`check_ignored_tracked()`、`PROTOTYPE_REF`） | 原型阶段是否先做 2 至 3 个备选方案仍为人工裁量 |
| Fork 锁定已推送提交、README 声明不漂移 | `scripts/desktop/omp_source.py`、`scripts/check_repo.py`（`LOCKED_FORK_RE` 核对子模块 SHA） | 语义等价仍靠 `--upstream` 与行为测试 |
| 文档链接、命令与参数、必选输入保护命令 | `scripts/check_repo.py`（`check_link`、`commands`、`nargs` 解析、剥离 HTML 注释） | 非 Python/Bun 命令（如 `cargo`、`git`）不执行静态检查 |
| 切片闭环与放行零债、设置页签顺序 | `scripts/check_coverage.py`（严格占位词拦截、表格冲突检查、页签标题核对） | 无法核实截图是否真是本版真机窗口 |
| 输入归属与防串发 | `ownership.ts`、`wire.rs`、`omp-protocol::commands`、`experiments/native-selection/prove.py --switch-control --ownership` | 无自动 CI，须按验收矩阵手跑 |
| 禁桌面端引入网络/数据库/异步运行时 crate | `scripts/check_repo.py`（`FORBIDDEN_DESKTOP_CRATES` 扫 `apps/desktop/` 下 `Cargo.toml`、`Cargo.lock`、`snapshot.lock`） | 仅按依赖名拦截，仍需人工审查变相自建协议 |
| Rust 直读 OMP 磁盘存储白名单 | `scripts/check_repo.py`（剥离注释与 `#[cfg(test)]`/`#[cfg(all(test, ...))]` 后锁 `models.yml`/`config.yml`、`sessions` 与 `.jsonl` 白名单） | 动态拼路径仍靠人工复核 |
| `rune-window` 禁分散解析命令前缀 | `scripts/check_repo.py`（禁 `apps/desktop/rune/window/src/` 非测试代码直接用 `strip_prefix`/`starts_with`/`==`/`matches!`/`match` 解析命令字面量，统一走 `omp_protocol::commands`） | 字符串数组间接遍历仍靠人工复核 |
| 离线构建与性能证据防篡改 | `scripts/prove_m2_perf.py`（`display.raw` 标识、累计漂移、尾段上界、`--resume` 文件重验与阈值重算、诊断退出码 `3`） | 仍须实体显示器与 G5 人工复核 |

先同步基线、真机截图、简体中文、密钥不入库当前无自动强制，依赖人工复核。若重复违规再评估 Git Hook 或 CI 扫描。

## 过渡期护栏退场台账

以下过渡期护栏仅保留当前列出的唯一职责，**禁止扩写**；到达退场节点须删除或替换为 OMP 原生入口。

| 路径 | 唯一允许职责 | 退场里程碑 |
| --- | --- | --- |
| `apps/desktop/src/wire.rs`、`apps/desktop/protocol/src/commands.rs` | 命令放行与前缀判定单一来源 | M7.1 / M7.2 |
| `apps/desktop/src/bridge.rs` | `local_write`、500 ms 审批延迟与单 `write` 白名单 | M3.3 |
| `apps/desktop/src/sessions.rs` | 直读 JSONL 供列表、`usageToday` 与 `Checkpoint`（在线路径退场后仅保留离线只读） | M4.2 |
| `apps/desktop/src/host.rs`、`apps/desktop/src/catalog.rs` | `localtest`、`models.yml`、`config.yml` 与 `--tools write`/`--no-tools` | M5.1 / M5.2 |
| `apps/desktop/src/attachments.rs`、`apps/desktop/protocol/src/policy.rs` | `omp-import-*` 隔离暂存与句柄/USN 校验 | OMP 原生支持隔离暂存与句柄校验前保留 |
