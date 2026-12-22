# 仓库静态检查与覆盖率守卫

在仓库根目录使用 Python 3.11 及以上版本运行 `py -3 -X utf8 scripts/check_repo.py`。检查只读取当前 Git 工作树（含未忽略的新文件），不执行受检业务代码。退出码 `0` 表示静态检查通过。

| 变更类型 | 自动检查项 | 仍须实测或人工判断 |
| --- | --- | --- |
| 文档与脚本增删改 | 核对 `AGENTS.md`、`README.md` 与 `docs/` 下全部 Markdown 的行内本地链接、标题锚点与源码行号范围；核对 `AGENTS.md` 独立标注路径；核对文档中仓库根目录 Python 脚本与 argparse 参数、Bun 脚本路径及根 `package.json` 任务名 | 外链有效性、语义与命令实际运行结果 |
| 忽略文件与一次性原型 | 拦截已被 `.gitignore` 忽略但仍被 Git 跟踪的路径；拦截提交到 `prototypes/` 或 `out/prototypes/` 的原型源码或构建清单；拦截桌面源码对原型目录的引用 | 存在设计分叉时是否准备了 2 至 3 个候选方案 |
| Electron 3.0 架构边界 | 拦截 `.patch` 文件、Rust/Rune/Cargo 残留入口、COM WebView2 标记、`runRpcMode` 导入或调用、放宽 Electron 安全选项（`sandbox: false`、`nodeIntegration: true`、`contextIsolation: false`、`webSecurity: false` 等）、渲染器非法导入、`packages/protocol` 引入 OS/Electron 依赖、桌面端直读 OMP `models.yml`/`config.yml`/`sessions`/`.jsonl`、以及非 `apps/desktop/package.json` `devDependencies` 声明 `electron` | 传递依赖、实际分发产物、运行时权限与跨进程行为 |
| OMP 锁定提交 | 核对文档中声明的锁定 OMP/Fork 提交与 `vendor/oh-my-pi` 子模块索引指针一致 | 运行时行为等价与上游升级影响 |

## 按里程碑检查覆盖范围

[架构与覆盖图](3.0/README.md#能力覆盖图) · [能力索引](3.0/capabilities.md) · [切片验收](3.0/acceptance.md) · [G0 至 G5](3.0/testing-gates.md)

| 时机 | 在仓库根目录运行 | 检查边界 |
| --- | --- | --- |
| 每次日常改动 | `py -3 -X utf8 scripts/check_repo.py` | 自动调用 [scripts/check_coverage.py](../scripts/check_coverage.py) 静态核对阶段、切片、专项编号、重复项、数量、别名与子命令归属、设置页签顺序与视图唯一归属。无需安装 OMP |
| 开始新阶段、升级 OMP 或正式放行 | `py -3 -X utf8 scripts/check_coverage.py --upstream` | 用 [scripts/omp/catalog.mts](../scripts/omp/catalog.mts) 读取隔离安装的锁定原版发行包（`19.8.9`），并与 `vendor/oh-my-pi` 锁定提交逐名对账命令、键位、工具、设置面板、协议与视图。需初始化子模块并安装 Bun、npm 与 Git |
| 展开当期工作清单 | `py -3 -X utf8 scripts/check_coverage.py --list=M1` | 在标准输出生成该阶段及前期累计的 Markdown 放行记录模板（含 G0 至 G5、动态入口、切片、专项与全量标识符）。替换 `M1` 至 `M9` 即可展开对应阶段 |
| 每轮执行结束 | `py -3 -X utf8 scripts/check_coverage.py --round M1.1 M1.2` | 传入本轮涉及的全部切片，强制核对对应证据文件中每个切片的闭环表已清零「遗留技术债」与「剩余问题」且四项证据齐全。不改变切片通过状态 |
| 提交阶段放行 | `py -3 -X utf8 scripts/check_coverage.py --release=M1` | 校验 `docs/3.0/releases/M1.md`：当期与往期切片全部通过并链接有效证据；构建信息有效；`遗留技术债 无` 与 `剩余问题 无` 唯一且无冲突；全部累计条目均为 `通过`、`原生替代` 或 `裁决豁免` 并附有效证据 |

### 切片闭环证据表模板

M1 起，每个涉及开发的切片在[验收表](3.0/acceptance.md)所链本版证据文件中维护如下唯一一行记录。状态改为「通过」或执行 `--round` 时，静态检查核对两栏债均为「无」且后四项不含占位词；无界面改动的切片须写明回归验证的既有界面与交互。

| 切片 | 遗留技术债 | 剩余问题 | 原输入、处置和同路径复验 | 视觉与原型对照 | Windows 实景 | 交互与动效 |
| --- | --- | --- | --- | --- | --- | --- |
| M1.1 | 待验 | 待验 | — | — | — | — |

上游对账默认在系统临时目录基于 `scripts/omp/package-lock.json` 隔离安装。Windows 建议将 `TEMP`、`TMP`、`npm_config_cache`、`BUN_INSTALL_CACHE_DIR` 设在 D 盘；已有隔离安装目录时可将环境变量 `OMP_CATALOG_ROOT` 指向含 `node_modules` 的绝对目录。

## 检查脚本自身

修改检查脚本后必须运行 `py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'`，并为每条新增规则补齐正例与反例单测。收到重复纠正时，优先消除多余状态源，再把约束编入类型、静态守卫或自动测试，最后才保留极简人工判断条款。

## 规则与强制手段

| 规则 | 实际强制手段 | 仍需人工或运行复核的边界 |
| --- | --- | --- |
| 禁 `.patch`、Rust/Rune/Cargo、COM WebView2 与 `runRpcMode` | `scripts/check_repo.py` 扫描文件名、源码（剥离注释）与子模块 `rpc.ts` | 实际构建产物依赖树在 G5 包审计复核 |
| Electron 沙箱、渲染器隔离、`packages/protocol` 纯 TS 隔离与依赖归属 | `scripts/check_repo.py` 校验 `package.json`、安全配置字面量、渲染器与协议包 import 边界 | `WebContentsView` 动态行为由 M2.5 隐藏窗与真机 E2E 复验 |
| 桌面源码禁直读 OMP `models.yml`/`config.yml`/`sessions`/`.jsonl` | `scripts/check_repo.py` 对 `apps/desktop/src/` 与 `packages/protocol/src/` 非测试文件零白名单拦截 | 运行时文件监视与进程隔离在 G1/G5 复验 |
| 禁提交忽略文件、原型源码及桌面引用原型目录 | `scripts/check_repo.py` 核对 `git ls-files -ci`、原型目录与正则引用 | 是否先画 2 至 3 个备选原型按设计分叉人工判断 |
| OMP 子模块锁定、注册表全量对账与四态放行零债 | `scripts/omp/omp_source.py`、`scripts/check_repo.py`、`scripts/check_coverage.py` | G5 人工复核证据真实性与真机体验等价 |

## 受限临时边界台账

3.0 不再保留 2.0 时期的 `sessions` 直读 JSONL、`catalog`/`profile` 直读 `models.yml`、`local_write` 白名单或硬编码命令前缀白名单。唯一允许的受限临时边界如下，**严禁扩写**。

| 路径 | 唯一允许职责 | 退场条件 |
| --- | --- | --- |
| `apps/desktop/src/adapter/attachments/` | 附件导入期间的隔离暂存与 Windows 文件句柄/USN 校验，防止在途替换文件 | 上游 OMP 原生支持受保护附件隔离暂存与句柄校验后立即删除 |
