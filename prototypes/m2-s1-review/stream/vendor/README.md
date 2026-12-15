# 对话流的离线依赖

双击评审页即可运行，无需安装依赖。浏览器加载 `markdown.min.js`，许可见 [LICENSES.txt](LICENSES.txt)。

- [markdown-it 15.1.0](https://github.com/markdown-it/markdown-it) 负责 Markdown 解析和围栏分发。
- [Highlight.js 11.13.0](https://github.com/highlightjs/highlight.js) 包含全部 194 种内置语法。使用完整包方便离线审阅，页面不请求第三方脚本或语法文件。

## 更新方式

在仓库的 `.cache/m2-s1-review-04/deps` 目录用 npm 安装上述精确版本，关闭安装脚本。入口 `bundle.js` 放在该目录，内容如下。

```js
import markdownit from "markdown-it";
import hljs from "highlight.js";
window.streamVendors = { markdownit, hljs };
```

从仓库根目录运行以下命令。更新时同步汇总依赖及其间接依赖的许可证，确认离线打开页面后代码高亮与复制正常。

```sh
bun build .cache/m2-s1-review-04/deps/bundle.js --target=browser --format=iife --minify --outfile prototypes/m2-s1-review/stream/vendor/markdown.min.js
```

打包后检查 PHP 高亮规则中的空白字符类。若构建器把制表符与换行写成实际字符，在普通模板字符串中将这三处字符类等价写为 `[ \t\n]`，避免编辑器清理行尾空白时改变匹配结果。用空格、制表符和换行分隔 `new` 与类名，核对转换前后的高亮输出一致。
