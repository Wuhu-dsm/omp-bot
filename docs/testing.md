# 5.0 测试与门禁

> [当前交付范围](decisions.md#当前交付范围)优先。M0、M1 仅交付 macOS，Windows 相关任务与实测延期。

[架构核查](architecture.md) · [验收规格](manual-acceptance/README.md) · [正式结果](acceptance.md) · [上游台账](fork-ledger.md)

## 日常用法

从仓库根目录运行 [scripts/gate.py](../scripts/gate.py)。需要 Python 3.9+ 和 Git。门禁不安装软件、不注册服务、不启动可见窗口、不运行性能脚本。日常选择对应出口即可，PR 包含静态检查。

```sh
base=$(git rev-parse HEAD)
python3 -B -X utf8 scripts/gate.py --fast --base "$base"
python3 -B -X utf8 scripts/gate.py --pr --base "$base"
```

Windows 用 `$base = git rev-parse HEAD` 和 `py -3 -B -X utf8 scripts/gate.py --fast --base $base`。开始工作时记录基线，贯穿当前候选。变更规格自动关联，复用未改规格传 `--cases M50.1-01,M50.1-02`。纯重构用 `--no-behavior "原因"`，删除执行入口或降低层级用 `--case-reason "原因"`。参数只解释范围，PR 仍核对所有现行入口。

跨越旧工程移除的基线时，门禁按[迁移说明](proposals/5.0/reuse.md#旧版行为规格逐组对应)核对基线提交、全部 82 条原自动项的编号和目标层级，单列为 `migrated`。只有完整匹配时才沿用该说明。任何现行规格的删减仍须单独说明，已迁移的需求不计入通过数。

| 出口 | 实际检查 | 可以声称的范围 |
| --- | --- | --- |
| `--fast` | 上游锁、工作区和版本、模块边界、原型、断链、功能清单、任务依赖、协议对照、规格和静态断言绑定、差异检查 | `static-only`。不代表行为已执行 |
| `--pr` | 上述检查、Python 门禁自测、TypeScript、Swift 6 编译、真实进程和 Bun 功能用例。按文件分至三个隔离进程，逐一核对 JUnit 与本次 Python 成功项 | `pr-passed` 只属于当前 macOS 候选，离屏通过不替代真窗 |
| `--milestone` | 默认 M1，指定 `--target m2` 时采用对话复验计划，附加 `--m3-0` 时先检查 M3.0 前置条件。运行 PR，构建并核查 macOS 包，在外部目录执行一次 L3 | 首轮待独立复验，`incomplete` 退出 2。带 `--review` 复用受检包并重跑 PR 和 L3。证据一致才给出对应的 `macos-m1-engineering-passed`、`macos-m2-engineering-passed` 或 `macos-m3.0-engineering-passed`。`--target` 与 `--m3-0` 互斥 |

失败退出码 1。每轮独立输出 `out/gate/<运行号>/result.json`，PR 另有 `run.log` 和 `bun.xml`。可用 `OMP_GATE_OUTPUT` 指向本轮独立目录。记录首个失败阶段、平台、版本、源码与规格指纹、对应执行断言。按[总表](acceptance.md#检查记录)逐项勾记，未跑、失败或缺证保持 ❌。门禁拒绝删掉原号状态或把不适用的层标为通过。运行前后核对候选。合入前核对未跟踪、暂存与未暂存差异。自动结果不改写验收总表。

## M3.0 对齐门禁

[M3.0 复盘与验收顺序](manual-acceptance/m3.0/README.md) · [M69 门禁自测与桌面回查](manual-acceptance/m69.md) · [职责核查](manual-acceptance/m3.0/ownership.md)

[M5 统一交付](proposals/5.0/model-runtime.md#交付与验收)按原号独立验收。当前 `--milestone` 只支持 M1、M2、M3.0。T24、T25 实施时在同一门禁补齐 M5.1–M5.5 与 F15 的自动绑定、执行核对和同候选真窗及包复验计划。不得用默认目标或 M3.0 的结果代签 M5。

后续集成沿用 M3.0 原用例和以下入口。修复时先让原错在对应行为断言上失败，再以相同动作复测。新增绕行检查同时补一条应拦截的反例和一条允许的 SDK 路径，防止误伤。按[收尾复核](manual-acceptance/m3.0/README.md#收尾复核)区分自动阻断与逐项评审，后续升级继续复用这些断言。

- 日常仍跑 `--fast --base "$base"`。结果的 `m3_0` 分列声明清单、历史缺层、受限入口位置、待建层、绑定、已执行、已比较、独立复验。上游未初始化会明确显示未对照，不得签收。`handoffs` 显示每个 B 号对应的 L2.5 绑定，`overrides` 标出命中位置。原需求检查 M2 等显式引用，M1 复用既有映射。不得删除原号、改成人工或用不相关测试填层。
- 按[验收表](manual-acceptance/m3.0/cases.md)每个自动层分别建立两段执行编号，在行为列引用准确的三段编号，修前序缺口同时列原号。绑定列按空格列出执行编号。可以分批绑定，剩余层自动保留。一个执行入口只认领一个 M3.0 要求的一个层级。[职责表](manual-acceptance/m3.0/ownership.md)所列各主项的 L2.5 行还需写明相应 B 号并验证该项。门禁自测只认领五项守卫。M69.2 的 4 条 L2.5 测试独立回查 M2.6-06，不能替代 M3.0.4-09 的 TUI 对照。
- `--pr` 对照当次 Python 和 Bun 结果。用隔离导出的 `orderedSettings()` 枚举注册键，与静态清单逐名核对。`registered_settings` 只保留数量与键名集合摘要。已绑定的双路径 L2.5 项还须有本轮成对观测。双路径本身尚待建设，清单中的「待建」不当作跳过通过。普通 PR 可以在开发期间提交不完整的阶段结果，不能据此签收 M3.0。
- 单独执行 `python3 -B -X utf8 scripts/gate.py --milestone --m3-0 --base "$base"`。缺少任一自动层、M2 自动缺层尚在、缺上游或命中职责表规定的阻断项时，在构建前报错。满足前置后按下方流程跑 PR、签名包、自检和独立复验。沿用 `--m3-0` 再带 `--review`。M1 入口保持原样，跨阶段复用旧包或复验计划失败。
- M3.0 的 `review_plan` 分别合并 M2 与 M3.0 各自所需的 L3.5a 与 L3.5b，当前共 38 项 L3.5a 与 4 项 L3.5b。原 L4 仍分列。同一次操作可提供多个独立观察。附录在 [M3.0 验收页](acceptance/m3.0.md)使用二级标题「macOS M3.0 界面校对」，目录为 `docs/acceptance-assets/macos/m3-0/`。按下方五张 WebP 规范，原型和动效归 M3.0.8-07，宽窗归 M3.0.8-08，窄窗归 M3.0.4-03，包图归 M3.0.8-08 的 L3.5b。保持 M1 原附录。通过后结果为 `macos-m3.0-engineering-passed`，另核对实际断言与全部差异后才在总表登记。
- 门禁只核对可机检结构、受限写法与观测一致性。实际调用了哪个入口、断言能否独立失败、权限是否正确与交互手感由[项目复核](../.agents/skills/omp-bot-cr/SKILL.md)和独立 QA 逐项确认。

### 配对观测格式

[比较器](../scripts/gate_lib/observations.py)只接收本轮测试生成的脱敏数据。存在已绑定对照项时，门禁仅给测试进程设置空目录 `OMP_M30_DIR`、本轮号 `OMP_M30_RUN` 与随机挑战 `OMP_M30_NONCE`。不要转发到模型、产品进程、截图或真实配置。测试驱动器在两侧嵌入当次随机合成输入并独立核验。原始观测仅在隔离域内处理，用完清理。

每条绑定对照在该目录写 `<三段编号>.tui.json` 和 `<三段编号>.desktop.json` 各一份，禁止链接。字段如下。

| 字段 | 约束 |
| --- | --- |
| `case run nonce revision lane pid` | 本项编号、当次运行号与挑战、上游完整提交、tui 或 desktop、各自入口进程号。两个真实进程互异 |
| `fixture input` | 合成配置及应答脚本摘要、规范化输入摘要。两侧同一夹具、同一输入 |
| `requests` | 非空有序数组。每轮有 provider、model、effort、parameters 四个值的各自摘要，另有 system、tools、context、attachments、calls、results 六个有序摘要数组。空集合保留，context 非空。calls 为该轮返回的调用，results 为本轮请求携带的工具结果，包含规范化调用标识 |
| `events effects history terminal` | 公开语义事件摘要数组、实际副作用摘要数组、SDK 可见历史摘要及终态。每组包含完成的正例，拒绝和中止的反例由对应测试独立断言。工具组合任务必须跨轮且观察到副作用 |
| `delivery` | 仅 M3.0.4-09 的桌面记录必填。四个独立任务 beforeDelta、afterDelta、advance、followUp。每项有后一次请求下标 at（从 0 起，前一项为主请求）、动作时已收到首条文字增量的布尔值 delta、后一次请求到达时的主任务状态 parent、完成后主任务和投递项的回执摘要 original 与 receipt。四对请求不得重叠 |

对照前先跑各自的正反例。两端相同的错误也要拦住。比较器额外检查以下正例形态。

- M3.0.2-04 固定同一候选和模型，按默认、low、high、max、恢复默认各发一条。三档实际 effort 摘要不同，前后默认与 high 一致。用例还须逐项核对具体档位，不能只报三个不同的值。
- M3.0.3-01 改变系统块，M3.0.3-04、M3.0.5-01 改变工具声明。M3.0.4-02、M3.0.4-07、M3.0.8-06 必须观察到附件。M3.0.7-01、M3.0.8-06 同轮具备系统块与工具。M3.0.5-02、M3.0.8-06 要有实际副作用，每个调用轮有工具声明，紧接的请求有返回。调用 ID、数量、真实内容与效果仍由用例分别验证。
- M3.0.4-09 的首条增量前后插话及提前发送均要求主任务仍在运行且最终同回执。普通续发要求主任务已结束且回执不同。四个主任务不得复用回执，提前发送和续发在首条增量后触发。TUI 侧只取上游可观察的采纳事件与实际请求，产品回执留在桌面侧。

摘要为按[比较规则](manual-acceptance/m3.0/README.md#两条路径如何比较)规范化后，以 UTF-8、递归排序对象键、数组保序和紧凑 JSON 计算的 SHA-256 小写十六进制。字段缺失、同路自比、错候选或首个不一致均阻断。报告仅保留差异位置、数量与两份观测文件摘要，不能从两份相同的合成回执推断执行真实性。

## 准备 PR

已有环境可直接复用，缺软件先说明名称、来源并等待授权。不要将授权、模型数据或 SDK 构建产物写入工作树。按[台账](fork-ledger.md)准备干净的锁定子模块、独立工作树、Bun 1.5.0、支持 Swift 6 的本机编译器。上游本机原生模块的构建依赖由其锁文件和工具链配置决定。生产桌面不依赖本仓的 Rust 工程。

1. 使用白名单启动隔离 shell。将 `HOME`、`USERPROFILE`、`TEMP`、`TMP`、`TMPDIR`、`OMP_BOT_HOME`、`PI_CODING_AGENT_DIR`、`OMP_DAEMON_DIR`、缓存及全局 Git 配置指向本次私有目录。不要继承真实授权、预加载、代理凭据、用户设置或自动安装选项。始终禁用 Bun 环境文件。目录路径尽量短，macOS 套接字有长度上限。
2. 由本机锁定子模块导出源码到仓库外空目录，设置 `V5_SDK_ROOT` 为该目录绝对路径。不要直接在 `vendor/oh-my-pi` 内安装或生成文件。构建不需要旧桌面工程。
3. 仅在下载和构建已获批准后，在导出目录与候选根目录分别使用各自的冻结锁。示例使用已完成隔离的 macOS shell。导出目录必须为空，构建完成后保留至 PR 结束。

```sh
set -eu
: "${V5_SDK_ROOT:?use a new private SDK export directory}"
git -C vendor/oh-my-pi archive 3766207235cff9469925705895436938820722e6 | tar -xf - -C "$V5_SDK_ROOT"
(
  cd "$V5_SDK_ROOT"
  bun --no-env-file install --frozen-lockfile --ignore-scripts
  bun --no-env-file run build:native
  bun --no-env-file run prepare
)
bun --no-env-file install --frozen-lockfile --ignore-scripts
```

4. 运行前限制测试网络到本机回环，禁止访问真实用户目录。门禁检查本机上游提交、导出目录的两个锁文件、SDK 清单、两个源码入口、启动必需的 `viewer.generated.json`、匹配的前端资产和原生模块指纹。检查范围不等于对导出目录每个文件做了完整性证明。门禁进程对子进程使用[环境白名单](../scripts/gate_lib/__init__.py)。真实 SDK 仅在测试域内运行，模型由[回环服务](../runtime/v5/tests/loopback.ts)提供。
5. 独立运行 `python3 -B -X utf8 scripts/test_gate.py` 可复核门禁本身。定向复现使用 `bun --no-env-file run check:types` 或 `bun --no-env-file run test ./tests/ledger.test.ts`。这些命令也要在隔离域中执行。结束后核对本轮进程和私有目录，保存脱敏证据，清理本次导出和缓存。

后台服务启动入口是 [host/main.ts](../runtime/v5/host/main.ts)。入口确认版本、工作区、身份和就绪回执后退出，由本机后台服务继续处理。普通服务默认只浏览。显式传 `--loopback` 使用隔离域的本机模型端口。`--kimi` 仅供本机验收域。门禁以合成凭据和隔离回环验证 Kimi 协议，阻断公网，另查成功、取消、失败和重试实际请求次数。验证进程使用[临时目录与启动参数](../runtime/v5/tests/host.ts)。Swift 共享客户端与无界面消费者分别独立编译，只共享本轮系统模块缓存。

## macOS 应用与真窗复验

在上述隔离环境中运行。要求本机有 Swift 6、Metal、`codesign` 和打包所需的系统工具。分发包支持 macOS 13 起的本机架构，使用本机 ad hoc 签名，不包含开发者公证、安装器或个人授权。

**M2 使用 `--target m2`，两轮参数一致。** 省略时沿用 M1。两份需求都检查自动化覆盖。以下第二步和第五步的 M1 数量、图片规则只用于 M1。M2 采用[对话需求](manual-acceptance/m2.md)的 44 项，逐条核对实际层级，按本次 `review_plan` 跑 21 项 L3.5a 和 1 项 L3.5b，另列三项 L4。M2 的工程门禁通过后还须按本次交付要求检查可见正式包与真实模型，单独列出结果。

本机用户已授权以后为验收或原位更新正常退出旧版 catboy，无需再询问草稿。先辨认路径与进程，仅向目标应用请求正常退出。若出现保存提示或无法正常退出，保留原进程、暂缓替换。不影响其他应用、服务或用户数据。

```sh
python3 -B -X utf8 scripts/gate.py --milestone --base "$base"
```

1. 检查 `out/gate/<运行号>/result.json`。先确认 PR 全部用例和 [M59](manual-acceptance/m59.md) 成功，再核对待验项。L3 从隔离的外部工作目录执行 `catboy.app/Contents/MacOS/catboy --self-test`，校验随机读取结果、两次请求、断开重连、进程身份和清理。此时退出 2 表示仍缺真窗复验。`--skip-bench` 只生成部分记录，不可用于签收。
2. [独立 QA](../.agents/agents/omp-bot-ui-qa.md) 串行检查同一候选的原生窗口和本轮 `catboy.app`。按[原需求](manual-acceptance/m1.md#macos-证据对照)与 `review_plan` 核对 20 项 L3.5a、5 项 L3.5b。一次操作可覆盖多个观察，逐项写实际结果。审批必须有真实窗口焦点与可见性。合成问答核对回环收到的原文、实际工具效果和数据库终态。结束后先核对进程与私有目录，避免对已退出应用再发可能重启它的界面查询。
3. 在原运行目录写 `review.json`。从本次记录引用 `run_id`、`bundle_sha256` 和 `self_test.challenge`（填入 `challenge`），另填 `reviewer`、`cleanup`、`defects`。`L3.5a`、`L3.5b` 按各自原编号索引。每项含 `status`、具体且独立的 `observation`（至少 12 个非空白字符） 及非空附件名数组 `evidence`。有失败、待验、未清理或遗留缺陷，保留原状，不能填 `passed`。
4. 顶层 `evidence` 将引用的文件名映射到 SHA-256。附件放在原运行目录的 `evidence/`，只留脱敏记录及必要的 WebP 真窗截图。截图随对应的观察绑定。登记 `attestation.json`，含与报告一致的 `run_id`、`bundle_sha256` 和 `challenge`。每行须有实测记录或截图。门禁核对完整性，现场判读由独立 QA 负责。
5. 开发者按[现行 Mac 标准](ui-spec.md#macos-校对顺序)核验真窗。下表的旧稿只供辨认场景与说明差异。复制五个原始 WebP 到 `docs/acceptance-assets/macos/`。在 [M1 验收页](acceptance/m1.md)加入二级标题 `## macOS 界面校对`。单独写一行 `` 受检构建 `原运行号` ``，把占位词换成本次受检的运行号。每张图用 `![非空说明]` 紧接括号内的相对路径，如 `(../acceptance-assets/macos/motion.webp)`。运行号与各图顶格独占一段，段间留空行。场景、尺寸、Mac 调整与未覆盖项另起段落。总表用纯 Markdown，避免原始 HTML。注释、代码和转义文本不计。门禁核对原运行号、附件归属与五张不同图片的摘要。只留当前组，历史组随提交留档。

| 独立 QA 观察 | 文件 | 必须能看到 |
| --- | --- | --- |
| L3.5a M1.1-06b | `prototype.webp`、`wide.webp` | 历史原型与同场景宽窗。取景可参考原稿，透色、阴影、控件和弧边按当前组件检查 |
| L3.5a M1.1-07 | `motion.webp` | 真实折展中间帧。起止帧及中途反向结果随观察留档 |
| L3.5a M1.1-08 | `narrow.webp` | 640 × 480 的折叠外壳与输入区域 |
| L3.5b M1.1-06b | `package.webp` | 实际分发包，覆盖另一种明暗背景与抽屉 |

在该 M 的验收页另起二级标题附本轮交互证据。核对悬停移入与移出、禁用反例、相邻选中底色平移、标题在收放和窄窗时的位置。输入光标记录实际呈现位置与选区，至少覆盖键入、删除和中途反向。动效用真实过渡或采样说明，不能用终态截图替代。

6. 两轮之间只补该 M 的验收页和截图，原 HEAD 不变。报告有独立摘要，每轮内校验不变。在同一候选与同一输出根目录运行以下命令。替换原运行号，沿用相同基线和用例参数。门禁比对两轮 `case_scope`，包括基线提交、变更的产品文件、自动关联与 `--cases` 合并后的编号，以及删减和重构说明。核对新一轮随机值、包指纹及报告摘要。改源码、规格、提交或包之后，从第一步重做。

```sh
python3 -B -X utf8 scripts/gate.py --milestone --base "$base" \
  --review "out/gate/<原运行号>/review.json"
```

### M2 对话复验

1. 从用户发现问题的原始形态出发，先保留失败。流式内容、落定内容和重开后的历史逐个看。至少覆盖含中文注释、渐变和本地静态投影的猫图、带上下标与分数的整块和行内公式、中文表格、代码紧接下一问、主框与侧问、空结果与有结果。检查实际排版边界、像素、点击命中、焦点和复制原文。
2. 同一可见窗口核对深浅风景与深浅无景。测量候选和输入托盘的左右边及垂直间距，验证用户消息复制前后和链接、侧问抽屉切换。遮挡项目行、黑色硬底、空白预览、隐藏控件截获点击及原文未渲染均记为失败。交付前由开发者逐张复核独立 QA 结果，偏差保留首错与复测。
3. 将同批图放到 `docs/acceptance-assets/macos/m2/`，在 [M2 验收页](acceptance/m2.md)的 `## M2 真窗复验` 下写受检构建号和独立图片段落。最少包含 `tabs`、`commands`、`command-tag`、`usage`、`context`、`document-clipboard-tags`、`equations`、`diagram`、`rich`、`bubble`、`reference-4`、`drawer-narrow`、`web`、`aside`、`aside-motion`、`rollover`、`package` 各一张 WebP。每张图对应原编号的本次观察，禁止旧图、重复图、注释内图片或只放外链。动态效果另记录起止过程与中途反向。
4. 获授权的开发者在独立域直接启动上一步核验的签名包。从窗口实际输入并发送合成问题，检查真实模型返回、等待和流式、渲染、切换、附件选择、队列、侧问、重开与退出。只选择合成文件。默认入口走 K3.2 Flash，K3.1 Pro 用同一个包在另一独立 HOME 加 `--kimi-pro` 启动。运行中的域拒绝错预设的接管。核对包指纹、投递与回执，记录实测边界，清理临时凭据和数据。实模图片单列，不得与无认证回环混用。仅有离屏窗口、IPC 代发或模型返回文本时，保留可见正式包待验。

在同一轮生成中记录一段已显示的正文，切到新会话，确认空白草稿没有旧内容。结束前切回，逐字核对原前缀，再观察新文字追加。另查图片、终态和重开记录。若回复太快，只看到完成状态，换长回复重做。缺号、重试和断线的反例见 [M55](manual-acceptance/m55.md)。

图文按 M64.1-08、10、M67.1-06、M68.1-05 分别查真实 SDK 日志和模型回环请求，不得只从 UI 反推。正式包在同一无认证隔离域由真窗提交混排多图、纯图、长粘贴、待发编辑与侧问，核对收发和重开，逐项关联签名指纹。对纯图等零正文场景同时核对可见气泡、原生标签和缩略图，不能仅凭缩略图或正确的请求判定界面通过。交互 TUI 同输入独立采集，路径只在隔离基准侧可见。保留差异，不能将整项 M3.0 提前签收。

队列至少走两种顺序。先插话再续发，另从四轮对话且第四轮有大于 1 MiB 图片的状态出发，生成中先续发再插话。后者在主会话第 14 条消息落定时，图片刚好位于最近 8 条的首位。此时先截 `rollover` 全窗，再发下一轮。逐项检查两份回执、插话所属的主任务、侧栏当前行、待发区、正文顺序、附件与全程错误。切走、重开或发送下一条都可能掩盖错误，不能替代原地检查。

## 验证层与失败处理

- L1 对照事务、协议、日志、静态规则和反例。L2 使用 `*.ui.test.ts` 编译并驱动 Swift 状态、输入和离屏组件。L2.5 运行进程级旅程，涉及执行时经过真实 Server、Runner、锁定 SDK 与隔离回环。只有外部推理被替代。检查任务号、数据库、SDK 父链、实际模型端请求和工具作用，不能只看命令退出。
- L3 产品冒烟最多三条，M1 合并为一条。L3.5a 和 L3.5b 分别检验 macOS 真窗和实际分发包。L4 仅限[四类人工体验](manual-acceptance/README.md)。旧平台截图与测试无法替代新候选。
- 失败优先复现最短用例。相同根因无新假设不重跑。两次同错暂停该路径查因，独立事项继续。可见 UI 返工不超过两轮。按[本轮决策](decisions.md#当前交付范围)单独进行的真实模型调试不计入门禁，自动用例与 QA 禁用个人密钥。
- T30 才复测性能。分别报告 macOS 与 Windows 的首屏、切换、保活、接管和稳态内存。单列 P95、最慢样本与超过 16 ms 的次数。Windows 分列 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`，严禁估算、外推、用 GC 低点代替稳态。
