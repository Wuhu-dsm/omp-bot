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
| `--milestone` | 运行 PR，列出仍缺的产品 L3、两端正式分发、真窗和 T30 证据 | 当前保留 `incomplete`，退出码 2。`--skip-bench` 也不会给出里程碑通过。性能另期安排 |

失败退出码 1。每轮独立输出 `out/gate/<运行号>/result.json`，PR 另有 `run.log` 和 `bun.xml`。可用 `OMP_GATE_OUTPUT` 指向本轮独立目录。记录首个失败阶段、平台、版本、源码与规格指纹、对应执行断言。运行前后核对候选。合入前核对未跟踪、暂存与未暂存差异。自动结果不改写验收总表。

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

4. 运行前限制测试网络到本机回环，禁止访问真实用户目录。门禁检查本机上游提交、导出目录的两个锁文件、SDK 清单、两个源码入口与原生模块指纹。检查范围不等于对导出目录每个文件做了完整性证明。门禁进程对子进程使用[环境白名单](../scripts/gate_lib/__init__.py)。真实 SDK 仅在测试域内运行，模型由[回环服务](../runtime/v5/tests/loopback.ts)提供。
5. 独立运行 `python3 -B -X utf8 scripts/test_gate.py` 可复核门禁本身。定向复现使用 `bun --no-env-file run check:types` 或 `bun --no-env-file run test ./tests/ledger.test.ts`。这些命令也要在隔离域中执行。结束后核对本轮进程和私有目录，保存脱敏证据，清理本次导出和缓存。

普通启动入口是 [host/main.ts](../runtime/v5/host/main.ts)。入口确认版本、工作区、身份和就绪回执后退出，由本机后台服务继续处理。默认只浏览。显式传 `--loopback` 才使用隔离域的本机模型端口。验证进程使用[临时目录与启动参数](../runtime/v5/tests/host.ts)。Swift 共享客户端与无界面消费者分别独立编译，只共享本轮系统模块缓存。

## 验证层与失败处理

- L1 对照事务、协议、日志、静态规则和反例。L2 使用 `*.ui.test.ts` 编译并驱动 Swift 状态、输入和离屏组件。L2.5 运行进程级旅程，涉及执行时经过真实 Server、Runner、锁定 SDK 与隔离回环。只有外部推理被替代。检查任务号、数据库、SDK 父链、实际模型端请求和工具作用，不能只看命令退出。
- L3 产品冒烟最多三条，待正式服务与应用入口。L3.5a 与 L3.5b 分别由[独立 QA](../.agents/agents/omp-bot-ui-qa.md)检查两端真窗和正式包。L4 仅限[四类人工体验](manual-acceptance/README.md)。旧平台截图与测试无法替代新候选。
- 失败优先复现最短用例。相同根因无新假设不重跑。两次同错暂停该路径查因，独立事项继续。可见 UI 返工不超过两轮。真实模型只允许[用户本人通过现有 OMP 自验](proposals/5.0/validation.md#真实模型只由用户手动验证)。
- T30 才复测性能。分别报告 macOS 与 Windows 的首屏、切换、保活、接管和稳态内存。单列 P95、最慢样本与超过 16 ms 的次数。Windows 分列 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet`，严禁估算、外推、用 GC 低点代替稳态。
