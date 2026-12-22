# M0 至 M9 放行门禁与复验规程

日常改动只复验受影响的路径并运行仓库静态守卫；每个切片收口与里程碑放行必须按本页 G0 至 G5 逐项闭环。静态检查通过不能替代真实运行与真机证据。

## 检查命令与证据

在仓库根目录执行下列入口，跨模块变更取并集。

| 变更范围 | 复验入口 | 必须核对的结果 |
| --- | --- | --- |
| 任意文档、脚本、子模块或边界代码 | `py -3 -X utf8 scripts/check_repo.py` 与 `py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'` | 零断链、零未声明参数、零非法导入、零 Rust/Rune/`.patch`、零直读 OMP 磁盘文件、覆盖静态一致且全部单元测试通过 |
| 变更 OMP 版本、能力清单或阶段开工 | `py -3 -X utf8 scripts/check_coverage.py --upstream` | 使用锁定 `scripts/omp/package-lock.json`（`19.8.9`）与 `vendor/oh-my-pi` 逐名比对命令、别名、子命令、键位、状态栏、工具、扩展 UI、TSP、RPC、视图与设置面板，零漂移 |
| 切片收口与阶段放行核对 | `py -3 -X utf8 scripts/check_coverage.py --round M1.1` 与 `py -3 -X utf8 scripts/check_coverage.py --release=M1` | 本轮涉及切片的两栏债清零、四项证据齐全；阶段放行表中全部当期与累计条目均为受控终态且无待验或阻塞项 |
| 桌面与 OMP 运行时打包 E2E（M0.1/M0.2 起建立） | M0.1 已落地 `py -3 -X utf8 scripts/omp/runtime_bundle.py pack --out <dir>`、`py -3 -X utf8 scripts/omp/runtime_bundle.py verify --dir <dir>` 与 `py -3 -X utf8 scripts/omp/probe_conpty_tsp.py --omp <omp.exe> --out <report.json>`；M0.2 已落地 `pnpm -r typecheck`、`pnpm -r test`、`pnpm --filter @omp-bot/desktop pack:dir` 与 `pnpm --filter @omp-bot/desktop test:e2e`（Playwright 打包隐藏窗 E2E） | 独立运行时逐文件 SHA-256（含官方 `conpty.dll`/`OpenConsole.exe`）、零改动 ConPTY + TSP 全链路、协议回放、未保护直传对照 + 保护路径双验、多会话并发、休眠唤醒与干净目录解包运行全部通过 |

## 正式放行门禁（G0 至 G5）

开工先用 `py -3 -X utf8 scripts/check_coverage.py --list=M1`（按阶段替换）展开当期全量清单，同时列出动态发现入口、状态归属、输入、预期与禁止副作用。

| 门禁 | 3.0 当期必做项 | 生效与累计节奏 |
| --- | --- | --- |
| **G0 宿主与上游对齐** | 核对 `vendor/oh-my-pi` 锁定已推送提交、`check_coverage.py --upstream` 零漂移、独立 `resources/omp` 逐文件 SHA-256 校验；M0.1 实证零改动原版 `v19.8.9` ConPTY + TSP 可行性（若实证需最小补丁，须附反例日志并通过严格类型检查与可撤销性审查） | M0 起建立，每期必跑，升级 OMP 必跑 |
| **G1 输入归属与安全隔离** | 同轮执行「未保护直传对照复现串发」与「受保护路径拒绝 100% 跨根、切回、刷新、移交、重放审批，失回执只查不重发」；`check_repo.py` 校验 Electron 沙箱、渲染器零特权、`packages/protocol` 纯 TS 隔离、无 preload `WebContentsView` 与零 OMP 磁盘直读 | M0 起建立底层驱动，M1 起每期回归并按切片叠加产品入口 |
| **G2 界面还原、交互与真机实景** | 对照[已签收定稿](ui/m2-ui-decisions.md)（M2/M3/M4）与 `dev`（`10ffa85`），核对布局、尺寸、深浅主题、窄窗、100%/150% 缩放、悬停/按下/禁用/焦点、减动效与简体中文；涉及界面变更必须附目标 Windows 真机前台窗口截图与交互记录 | M1 起每期执行；M2 起加入 F04 与 F05 全量 |
| **G3 原生功能对标与回归** | 按切片逐项对标同版 TUI，覆盖 Vitest 协议/组件单测、Playwright 打包隐藏窗回环精确计数、真实模型关键流程（隔离配置、无密钥落盘）与动态发现清单；重跑全部前期已放行切片 | M1 起累计回归，禁止跳测、放宽断言或借用历史 2.0 结论 |
| **G4 性能与资源回收** | 按[Electron 性能预算](performance.md)在目标机当前显示模式下执行非 ETW 前台实测，分列 Electron 进程组、`omp.exe` 宿主池与 `__omp_worker_daemon` 账目；硬门槛必过，基线项防退化超过 10% | M1 建 W0 基线，M2 建 W2/W4 基线，M4 补多根，M9 全表复测 |
| **G5 干净发包、零债清零与人工复核** | 用同一 `electron-builder` 产物在干净 D 盘隔离目录启动、验证核心操作、退出并核对零残留进程/管道、重开续聊；通过 `check_coverage.py --round` 与 `--release` 校验零债与零剩余问题；独立人工复核 G0 至 G4 证据内容并签收 | M1 起每期交付增量包；M9 增验 NSIS 安装、升级与回退 |

## 四态验收口径

阶段放行文件位于 `docs/3.0/releases/M<n>.md`，每条清单项只允许填写以下受控状态。

| 状态 | 准入条件与脚本判定 |
| --- | --- |
| `通过` | 已在本版自动报告或真机记录中验证，证据列须写明可复核的日志/报告/截图位置与具体用例名，禁止使用「待验」「—」「TBD」「OK」等占位词 |
| `原生替代` | 原版列表中的旧 RPC 命令或旧视图已由更优的挂载 TSP 控件或原生多路通道完整覆盖，证据列须明确写出「替代路径 + 本版验证证据」，不得无据替代 |
| `裁决豁免` | 属于[裁决豁免清单](acceptance.md#裁决豁免清单)中经用户明确排除的条目，证据列须注明裁决日期与依据位置 |
| `待验` / `阻塞` | 任一当期或累计条目为 `待验` 或 `阻塞` 时，`check_coverage.py --release` 返回非零并阻止放行 |

## 原型与设计签收

- M2.2 至 M2.7、M3.1 至 M3.5、M4.1 至 M4.6 共 17 个切片已完成设计签收（见 `docs/3.0/ui/`），直接对照开发，不再重复画原型。
- M5 至 M8 中，`dev`（`10ffa85`）未覆盖且存在设计分叉的新界面，须先在已忽略的 `out/prototypes/<slice>/index.html` 用零构建静态 HTML/CSS/JS 完成一次性原型，沿用设计 Token，不改根依赖，不进入 `apps/desktop/` 或版本库。
- 原型须内置 2 至 3 个候选方案，以及默认、悬停、按下、禁用、焦点、空态、错误态、窄窗、深浅色与减动效切换。经用户签收后，将选定方案、状态矩阵、交互约束、禁止副作用与原件 SHA-256 写入 `docs/3.0/ui/` 对应规格再写正式代码。无分叉的逻辑修复或复用既有控件免画原型。

## 零债闭环规则

每次执行、切片和里程碑收口均单列「遗留技术债」与「剩余问题」。开工先盘点已有问题，执行中持续补齐；每项记录原输入、修复、同路径复验与清理证据。放行前两栏必须均为「无」。能自行闭环的问题先直接修完并复验，只有需要用户裁决的取舍才列出原因、已试方案、选项、影响与建议；裁决落地并复验前禁止放行。
