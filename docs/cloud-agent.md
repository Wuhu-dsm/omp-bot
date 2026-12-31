# macOS Cloud Agent 环境

本说明对应 `.cursor/environment.json`。目标是让 macOS Cloud Agent 准备打包所需工具，完成上游 `build:native`，并用现有的 `scripts/gate_lib/macos.py` 的 `build()` 和 `validate()` 生成并核对 `catboy.app`。输入没变时，重复执行会跳过未变化的编译和打包。配置里不写凭据和模型密钥，也不在启动时打开桌面应用。

## 上次失败

更早的 macOS 试跑没有生成 `catboy.app`：

1. 启动时没有完成过的环境构建，预设没有自动执行。机器上原本没有 Bun。
2. 补跑 `install` 时，`build:native` 编译 `opusic-sys v0.7.7` 失败。CMake 使用 Ninja，机器没有 ninja。错误是 `CMake was unable to find a build program corresponding to "Ninja"`。
3. 安装中断后，仓库根目录依赖没装上。随后 `build()` 失败：找不到 `@omp-bot/omp-adapter` 和 `zod`。

之后的 macOS 复验里，环境构建两次失败，错误是 `environment_json_not_found`，预设没有自动执行。之后手动执行 `install`，`build:native` 的优化编译用了 8 分 13 秒，然后生成了 `catboy.app`。这里不把自动执行写成已经成功。

第一次成功 Build 之前，macOS agent 从空白镜像启动，并且每次启动运行 `install`。所以 Bun 1.5.0、Rust `nightly-2026-12-14`、Ninja，以及构建还需要的 CMake，不能只放在 `baseInstall`。`install` 自己会准备这些工具，不依赖 `baseInstall` 已经跑过。

## 各字段做什么

- `platform`：设为 `macos`，环境使用 macOS。不写 `build`、`image`、`snapshot`。macOS 不允许这三项，基础层改由 `baseInstall` 准备。也不写 `shell`。macOS 用 bash 执行脚本。
- `baseInstall`：完整构建时、在 `install` 之前运行。确保 Bun 1.5.0、Rust `nightly-2026-12-14`、Ninja。缺 CMake 时用 Homebrew 安装。已满足则跳过，不重装。Ninja 和 CMake 用 Homebrew 安装，不用 apt。Homebrew 安装时设置 `HOMEBREW_NO_AUTO_UPDATE=1`，避免不必要的自动更新。Bun 用官方安装方式。结束后检查 `bun --version` 必须是 `1.5.0`。
- `install`：每次启动都会运行，并且可以重复执行。它先做和 `baseInstall` 相同的工具检查。然后初始化锁定子模块 `vendor/oh-my-pi`，核对提交为 `3766207235cff9469925705895436938820722e6`。

SDK 导出目录是仓库上一级的 `omp-bot-v5-sdk`。如果这个目录还在，锁定提交和 Bun、Rust、Ninja、CMake 的版本记录没变，并且已有原生模块 `pi_natives.*.node` 和 `prepare` 生成的 `viewer.generated.json`，就跳过重新导出、导出目录的冻结安装、`build:native` 和 `prepare`。否则先清空这个导出目录，再导出锁定提交，并只在导出目录执行：

```sh
bun --no-env-file install --frozen-lockfile --ignore-scripts
bun --no-env-file run build:native
bun --no-env-file run prepare
```

`build:native` 的 Cargo 产物放在仓库上一级的 `omp-bot-v5-cargo-target`。重新导出 SDK 时不删除这个目录，这样可以复用编译缓存。不直接在 `vendor/oh-my-pi` 里安装或生成文件。

仓库根目录依赖：如果 `bun.lock` 没变，并且已经有 `@omp-bot/omp-adapter` 和 `zod`，就跳过根目录冻结安装。否则执行：

```sh
bun --no-env-file install --frozen-lockfile --ignore-scripts
```

之后设置 `V5_SDK_ROOT` 为导出目录，调用现有的 `scripts/gate_lib/macos.py` 的 `build()` 生成 `catboy.app`，再用 `validate()` 核对。不另写打包流程。输出目录是仓库上一级的 `omp-bot-v5-app`。

打包输入包括 `clients`、`assets/desktop`、`runtime`、`scripts/gate_lib`、`package.json`、`bun.lock`、原生模块，以及 Bun 和 Swift 的版本。如果已有 `catboy.app`，这些输入的记录没变，并且 `validate()` 通过，就跳过删除和重新打包。输入变了、产物缺失，或核对失败时，才删掉上一次的输出目录，重新调用 `build()` 和 `validate()`。`build()` 要求输出目录里还没有 `catboy.app`，所以只有需要重打时才删除旧产物。构建产物、编译缓存和临时目录都在仓库外，不写进工作树。不会打开应用。

导出目录和产物目录的绝对路径会写到 `$HOME/.omp-bot-v5-sdk-env`。后续命令需要时，先执行 `source "$HOME/.omp-bot-v5-sdk-env"`。
- 不写 `start` 和 `terminals`，避免每次启动时自动打开桌面应用。

macOS 上的脚本按 bash 3.2 编写，不使用 bash 4 才有的语法。

## environment.json location

已保存的环境只有在 **environment.json location** 指向 `.cursor/environment.json` 时，才会读取这个文件。新建环境默认把该位置设为 None，需要手动选中这个文件。location 没有指向该文件时，会出现 `environment_json_not_found`，预设不会自动执行。

## 默认分支

构建默认读取环境默认分支上的配置。本仓库的默认分支现在是 `dev5.0`。`.cursor/environment.json` 和本文还没有合入 `dev5.0`，只在 `doubao/cloud-agent-macos-env` 上。因此：

- 在包含 `.cursor/environment.json` 的分支上启动 agent，或
- 把该环境的默认分支设为包含这个文件的分支。

只把文件留在特性分支、却让环境继续从没有该文件的默认分支构建时，构建不会读到这份配置。第一次成功 Build 之前，即使构建没有跑过，每次启动仍会运行 `install`，所以工具准备和 `catboy.app` 构建都放在 `install` 里。
