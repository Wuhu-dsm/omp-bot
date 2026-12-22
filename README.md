# omp-bot 2.0

Windows 桌面已锁定 **Rust + Rune**。每个切片的界面与交互均须复刻 `dev`（本轮 `10ffa85`），旧版的业务逻辑、状态、通信、存储和构建链均不复用。Bun 运行 OMP，每个活跃根会话只有一个写入宿主。已挂载控件通过 TSP 调用原回调，独立操作走同宿主 RPC。

**最终目标**是让用户在 omp-bot 中完成 Oh My Pi TUI 的全部操作，获得等价体验。M0 已完成，[M1 单对话](docs/2.0/m1.md)已于 2026-12-20 通过 G0–G5 签收（见 [M1 放行记录](docs/2.0/releases/M1.md)）。当前 M2 进度以[逐期验收表](docs/2.0/native-selection/acceptance.md#m2-完整对话与输入体验)为准。

移动端（Android / iOS）已选定 **Flutter**。详见[移动端选型与 Android 真机对照](docs/2.0/outlook/mobile-flutter.md)。移动客户端与[多网关方案](docs/2.0/outlook/multi-gateway.md)尚未纳入 M0–M9 排期。

[路线图与覆盖图](docs/2.0/README.md#六按什么顺序落地) · [逐项能力清单](docs/2.0/capabilities.md) · [各 M 验收表](docs/2.0/native-selection/acceptance.md) · [放行检查](docs/repository-checks.md)

## 同步 Oh My Pi

在主仓库根目录执行 `git submodule update --init -- vendor/oh-my-pi`。首次克隆支持 `--recurse-submodules`。需保留适配提交历史供回归，避免浅克隆子模块。切换主项目版本后重新同步，日常构建不跟随远端分支头。

当前构建基于 [Oh My Pi v19.8.6](https://github.com/can1357/oh-my-pi/tree/v19.8.6)，锁定 [Fork 提交 6d4201c](https://github.com/Wuhu-dsm/oh-my-pi/tree/6d4201c529fce01c9214e95bf78ad88483ec44e1)。Fork 的 [main](https://github.com/Wuhu-dsm/oh-my-pi/tree/main) 只跟踪上游，桌面适配统一提交到 [omp-bot](https://github.com/Wuhu-dsm/oh-my-pi/tree/omp-bot)。依赖按锁文件安装，未提交的子模块修改不进入构建。更新指针和升级流程见[版本与维护](docs/2.0/README.md#版本与维护)。

## 运行单对话客户端

本机双击 `D:\Codex\outputs\omp-m1-close\启动本机对话.lnk`。启动器从本机已有服务配置取密钥，仅传给本次进程。保持 `127.0.0.1:7863` 的本机服务可用。已配置启动时主窗口先保持隐藏，本地 OMP 就绪且输入框可编辑后再显示。按 Enter 发送，Shift+Enter 换行。生成时可停止，关窗后重开续聊。Ctrl+B 收放侧栏，Ctrl+K 搜索，Esc 关闭弹层。顶栏的概览按钮控制右上角面板。

在没有预设密钥的环境中直接运行 `omp-bot.exe`，可从欢迎页进入供应商设置。使用原有密码框连接已配置的本机模型，本次输入的密钥随进程退出清除。向导中的“自动更新”和“仅通知”只在确认时将更新偏好保存到专属资料的 `omp-bot-updates.yml`。跳过不改设置，锁定构建不会自行联网升级。详见[首启行为](docs/2.0/m1-startup.md)。

桌面构建将锁定的 OMP Fork 编译成含 Bun 运行时和 ESM 字节码的 `omp/omp.exe`，并附带 Windows x64 原生插件。首次构建需要 npm 和 Bun。以后构建复用 `D:\Codex\cache\omp-m1\bundles` 下按输入摘要保存的产物。只改 Rust 或 Rune 不会重编 OMP。启动时核对两个二进制文件的摘要，不安装依赖，不回退到源码。请保留整个客户端目录。 `verification` 只用于复核编译输入。运行目录只需要 `desktop.json`、`omp-bot.exe`、`rune-bin` 和 `omp`。

自行构建时使用下方 Windows 环境和全新的 D 盘输出目录。环境变量仅供桌面入口读取。

| 名称 | 用途 |
| --- | --- |
| `OMP_BOT_API_KEY` | 本机服务密钥。缺少时先显示欢迎页，可连接本机模型或取消退出。不要提交到仓库 |
| `OMP_BOT_HOME` | 独立资料目录，默认 `D:\Codex\work\omp-bot\profile`。首次使用须为空或不存在，历史和附件工作区在此隔离 |
| `OMP_BOT_PORT`、`OMP_BOT_MODEL` | 默认 `7863`、`cn:deepseek-v4-flash` |
| `OMP_BOT_MODELS` | 可选的本机模型 JSON 数组，如 `["fake-model",{"id":"fake-2","input":["text","image"]}]`。未设置且 `OMP_BOT_MODEL` 为空或内置模型时，默认内置 `cn:deepseek-v4-flash`（仅文本）与 `cn:minimax-m4`（`["text","image"]`，多模态）供切换；设为其他自定义 `OMP_BOT_MODEL` 且未设 `OMP_BOT_MODELS` 时仍仅注册该单模型。使用服务实际提供的 ID，须包含当前模型。图片只向声明可接收图片的模型提供 |
| `OMP_BOT_APPROVAL` | 默认无写工具。显式设为 `write` 后，写入需逐次选择 OMP 给出的审批选项 |

输入 `/` 可查看本期允许的命令。补全只插入文字。通过输入器的附件入口选择专用 `workspace` 中支持的文件，正文里的路径不会触发读取。每次执行和切片都须[核对遗留项和 UI 证据](docs/repository-checks.md)，未清零不合入。

```powershell
$rune = 'D:\Codex\work\omp-rune\verified'
$dir = Join-Path 'D:\Codex\outputs' ('omp-client-' + [guid]::NewGuid())
py -3 -B -X utf8 scripts/build_desktop.py $rune $dir
& "$dir\omp-bot.exe"
```

## 运行 Rune 演示

本机早期 M0 阶段验证包保留在 `D:\Codex\outputs\omp-m1\fork-0558c50-e6013b\启动 Rune.lnk`（基于历史提交 `0558c50`，非当前 `3057c1a` 构建）。如需与当前代码一致的演示包，请按下方命令重新构建。

重新构建时，在 Windows x64 仓库根目录使用 PowerShell。需要 [锁定的 Rune 源码和 Rust 环境](docs/2.0/native-selection/overview.md#构建与交互)、已缓存的 Cargo 依赖、Python 3.11 或更新版本、pywin32、Bun 1.4.5、npm 与 Git。输出目录须在 D 盘仓库外且尚不存在。

```powershell
$rune = 'D:\Codex\work\omp-rune\verified'
$dir = Join-Path 'D:\Codex\outputs\omp-m1' ('preview-' + [guid]::NewGuid())
py -3 -B -X utf8 experiments/native-selection/rune/native_package.py --prepare $rune $dir
py -3 -B -X utf8 experiments/native-selection/rune/native_package.py --demo $dir
```

## 开发入口

- [M1 最小底座与遗留问题](docs/2.0/native-selection/overview.md) · [架构与路线图](docs/2.0/README.md)
- [M0 会话与审批](docs/2.0/m0.md) · [Fork 源码读取](scripts/m0/omp_source.py)
- [按改动选择回归检查](docs/2.0/native-selection/testing.md#检查命令与证据) · [功能验收](docs/2.0/native-selection/acceptance.md) · [性能预算](docs/2.0/native-selection/performance.md)
