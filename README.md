# omp-bot 2.0

Windows 桌面已锁定 **Rust + Rune**。每个切片的界面与交互均须复刻 `dev`（本轮 `c2fe659`），旧版的业务逻辑、状态、通信、存储和构建链均不复用。Bun 运行 OMP，每个活跃根会话只有一个写入宿主。已挂载控件通过 TSP 调用原回调，独立操作走同宿主 RPC。

**最终目标**是让用户在 omp-bot 中完成 Oh My Pi TUI 的全部操作，获得等价体验。M0 已完成，[M1 单对话](docs/2.0/m1.md)可试用，整期尚未放行。

[路线图与覆盖图](docs/2.0/README.md#六按什么顺序落地) · [逐项能力清单](docs/2.0/capabilities.md) · [各 M 验收表](docs/2.0/native-selection/acceptance.md) · [放行检查](docs/repository-checks.md)

## 同步 Oh My Pi

在主仓库根目录执行 `git submodule update --init -- vendor/oh-my-pi`。首次克隆支持 `--recurse-submodules`。需保留适配提交历史供回归，避免浅克隆子模块。切换主项目版本后重新同步，日常构建不跟随远端分支头。

上游 [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi/tree/v19.8.4) 锁定 v19.8.4。直接在 [Fork 适配分支](https://github.com/Wuhu-dsm/oh-my-pi/tree/codex/omp-bot-19.8.4) 上审查和修改源码，先提交并推送 Fork，再在主仓库用 `git add vendor/oh-my-pi` 更新指针。依赖按锁文件安装，按提交读取完整源码。未提交的子模块修改不进入构建。升级和移除适配见[版本与维护](docs/2.0/README.md#版本与维护)。

## 运行单对话客户端

本机双击 `D:\Codex\outputs\omp-m1-ui\启动本机对话.lnk`。启动器从本机已有服务配置取密钥，仅传给本次进程。保持 `127.0.0.1:7863` 的本机服务可用。首次启动需等待输入框变为可编辑。按 Enter 发送，Shift+Enter 换行。生成时可停止，关窗后重开续聊。Ctrl+B 收放侧栏，Ctrl+K 搜索，Esc 关闭弹层。顶栏的概览按钮控制右上角面板。

自行构建时使用下方 Windows 环境和全新的 D 盘输出目录。环境变量仅供桌面入口读取。

| 名称 | 用途 |
| --- | --- |
| `OMP_BOT_API_KEY` | 本机服务密钥。缺少时显示只读引导，可直接关窗。不要提交到仓库 |
| `OMP_BOT_HOME` | 独立资料目录，默认 `D:\Codex\work\omp-bot\profile`。首次使用须为空或不存在，历史和附件工作区在此隔离 |
| `OMP_BOT_PORT`、`OMP_BOT_MODEL` | 默认 `7863`、`cn:deepseek-v4-flash` |
| `OMP_BOT_MODELS` | 可选的本机模型 JSON 数组，如 `["fake-model",{"id":"fake-2","input":["text","image"]}]`。使用服务实际提供的 ID，须包含当前模型。图片只向声明可接收图片的模型提供 |
| `OMP_BOT_APPROVAL` | 默认无写工具。显式设为 `write` 后，写入需逐次选择 OMP 给出的审批选项 |

输入 `/` 可查看本期允许的命令。补全只插入文字。通过输入器的附件入口选择专用 `workspace` 中支持的文件，正文里的路径不会触发读取。每次执行和切片都须[核对遗留项和 UI 证据](docs/repository-checks.md)，未清零不合入。

```powershell
$rune = 'D:\Codex\work\omp-rune\verified'
$dir = Join-Path 'D:\Codex\outputs' ('omp-client-' + [guid]::NewGuid())
py -3 -B -X utf8 scripts/build_desktop.py $rune $dir
& "$dir\omp-bot.exe"
```

## 运行 Rune 演示

本机已构建的验证包可双击 `D:\Codex\outputs\omp-m1\fork-0558c50-e6013b\启动 Rune.lnk`。它使用隔离的 OMP 和本地回环回复，支持发送和审批，关闭窗口后结束临时会话。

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
