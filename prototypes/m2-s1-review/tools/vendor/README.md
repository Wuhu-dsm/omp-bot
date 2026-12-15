# Bash 只读输出的离线依赖

[xterm.js](https://github.com/xtermjs/xterm.js) 的 `@xterm/headless@6.0.0` 负责解析输出，许可证见 [LICENSE.txt](LICENSE.txt)。评审页直接加载本地包，无需联网。此处只读取缓冲区，不包含 PTY 或终端输入。

## 更新方式

在仓库的 `.cache/m2-s1-bash/deps` 下用 npm 安装上述精确版本，禁用安装脚本。入口 `bundle.js` 放在该目录，内容如下。

```js
import { Terminal } from "./node_modules/@xterm/headless/lib-headless/xterm-headless.mjs";
window.OutputTerminal = Terminal;
```

从仓库根目录运行以下命令，并从包中 `commit` 对应的官方源码同步 LICENSE。升级后验证分块转义、光标覆盖、静态回看和中文行宽。缓冲区接口依赖 `allowProposedApi`。

```sh
bun build .cache/m2-s1-bash/deps/bundle.js --target=browser --format=iife --minify --outfile prototypes/m2-s1-review/tools/vendor/xterm-headless.min.js
```
