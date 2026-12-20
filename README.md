# omp-bot 2.0

Windows 桌面已锁定 **Rust + Rune**。`dev` 的 React 版本（`fe25c09`）仅供参考已验证的界面与交互，旧版的业务逻辑、状态、通信、存储和构建链均不复用。Bun 运行 OMP，每个活跃根会话只有一个写入宿主。已挂载控件通过 TSP 调用原回调，独立操作走同宿主 RPC。

**最终目标**是让用户在 omp-bot 中完成 Oh My Pi TUI 的全部操作，获得等价体验。M0 已完成，[M1 单对话](docs/2.0/m1.md)可试用，整期尚未放行。

[路线图与覆盖图](docs/2.0/README.md#六按什么顺序落地) · [逐项能力清单](docs/2.0/capabilities.md) · [各 M 验收表](docs/2.0/native-selection/acceptance.md) · [放行检查](docs/repository-checks.md)

## 同步 Oh My Pi

在主仓库根目录执行 `git submodule update --init -- vendor/oh-my-pi`。首次克隆支持 `--recurse-submodules`。需保留适配提交历史供回归，避免浅克隆子模块。切换主项目版本后重新同步，日常构建不跟随远端分支头。

上游 [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi/tree/v19.8.4) 锁定 v19.8.4。直接在 [Fork 适配分支](https://github.com/Wuhu-dsm/oh-my-pi/tree/codex/omp-bot-19.8.4) 上审查和修改源码，先提交并推送 Fork，再在主仓库用 `git add vendor/oh-my-pi` 更新指针。依赖按锁文件安装，按提交读取完整源码。未提交的子模块修改不进入构建。升级和移除适配见[版本与维护](docs/2.0/README.md#版本与维护)。

## 运行单对话客户端

本机可双击 `D:\Codex\outputs\omp-prepack\启动本机对话.lnk`。快捷方式读取本机已有服务配置，仅把密钥传给本次进程。服务需在 `127.0.0.1:7863` 运行。可以连续提问，生成时点停止，关窗后重开续聊。当前只接普通文本，工具、命令和扩展未开放。

桌面构建将锁定的 OMP Fork 编译成含 Bun 运行时和 ESM 字节码的 `omp/omp.exe`，并附带 Windows x64 原生插件。首次构建需要 npm 和 Bun。以后构建复用 `D:\Codex\cache\omp-m1\bundles` 下按输入摘要保存的产物。只改 Rust 或 Rune 不会重编 OMP。启动时核对两个二进制文件的摘要，不安装依赖，不回退到源码。请保留整个客户端目录。

重新构建使用下方的 Windows 环境和一个全新的 D 盘目录。在启动进程的环境中设置 `OMP_BOT_API_KEY`，缺少时窗口只读。`OMP_BOT_PORT` 默认 `7863`，`OMP_BOT_MODEL` 默认 `cn:deepseek-v4-flash`。`OMP_BOT_HOME` 默认 `D:\Codex\work\omp-bot\profile`，首次使用须为空或不存在，历史仅保存在该专用目录。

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
