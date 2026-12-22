# Windows 桌面键位与输入契约

[返回总方案](README.md) · [能力覆盖清单](capabilities.md) · [M2 定稿](ui/m2-ui-decisions.md) · [逐视图索引](views.md)

OMP `v19.8.9` 全部 103 个注册键位 ID（69 个 `app.*` 加 34 个 `tui.*`，其中 `19.8.9` 新增 `app.btw.fold`）及输入分派语义以锁定子模块 `vendor/oh-my-pi` 源码为准（重点对照 `packages/coding-agent/src/config/keybindings/`、`modes/controllers/input-controller.ts` 与 `ui/composer/`），本页仅锁定 Windows 桌面端已裁决的覆盖规则与交互契约。

## 已裁决的 Windows 桌面键位与编辑器契约

以下用户裁决在 3.0 中继续有效，由 Electron 快捷键分发层与 CodeMirror 6 编辑器严格落实。

1. **6 项 `dev` 与 OMP 键位冲突裁决（2026-12-20 与 2026-12-22 裁决）**。
   - `Ctrl+A`：覆盖为全选草稿（兼容 `Super+A`，规避 Windows 系统抢占 `Win+A`）；行首移动保留 `Home`（`Shift+Home` 扩选）。
   - `Ctrl+C`：覆盖为复制选区（`tui.input.copy`）。输入框有选区时复制输入框选区；无输入框选区且未被弹窗或审批遮挡时复制正文选区；两者皆无选区时为空操作，**不清空草稿、不触发退出**。清空草稿用 `Ctrl+A` + `Backspace`/`Delete` 或 `Ctrl+U`/`Ctrl+K`；退出保留窗口关闭、`Alt+F4`、`/exit`、`/quit` 与空稿 `Ctrl+D`。
   - 其余 4 项遵循 OMP 默认：`Ctrl+B` 左移（`tui.editor.cursorLeft`）、`Ctrl+K` 删至行尾（`tui.editor.deleteToLineEnd`）、`Ctrl+Y` 粘回剪切环（`tui.editor.yank`）、`Ctrl+Z` 挂起无操作（撤销用 `Ctrl+-` / `Ctrl+_`，重做用 `Ctrl+^` / `Ctrl+Shift+6` / `Ctrl+Shift+Z`）。

2. **输入、粘贴与断点裁决**。
   - 快捷键帮助 `hotkeys-sheet.tsx` 采用独立键帽浮层。
   - Vim 编辑模式、`/copy` 选择器、`/open` 命令、待发队列暂停/继续按钮及 `omp predict` 对比页已裁决豁免，见[裁决豁免清单](acceptance.md#裁决豁免清单)。
   - 拼写建议 `Ctrl+.` 在 Windows 端显式无操作并消费按键（OMP 仅 macOS 启用系统拼写）。
   - 主输入框与侧问输入框均按实际折行自适应伸缩（单行 26 px，续行 22 px，封顶 12 行 264 px，超出在框内滚动）。
   - 长文本粘贴边界：不足 100 行且不超过 1000 字符直接插入；100 至 999 行或超过 1000 字符默认折为胶囊；满 1000 行转为 `local://` 引用（末尾单个 `\n` 不多计一行）；`Ctrl+Shift+V` 原样粘贴。
   - 窄窗断点以窗口宽度判定：窗宽 `<= 600 px` 切窄窗标题栏，跨过 `850 / 851 px` 切常驻/覆盖式左栏；宽窗右阅读抽屉为非模态停靠，挤压中间会话区而不锁死正文操作。
   - 详细组件尺寸、配色、柔显参数与状态矩阵以 [M2 定稿](ui/m2-ui-decisions.md)、[M3 定稿](ui/m3-ui-decisions.md) 与 [M4 定稿](ui/m4-ui-decisions.md) 为准。

## 输入法、焦点与动作归属约束

- **输入法组合期优先**。中文 IME 组合态下的 `Enter`、`Esc`、`Tab`、`Backspace` 与方向键仅用于选词或取消候选，绝不触发消息发送、面板关闭、审批确认或补全采纳；实机回归条目见[实机与多窗验收](phase-live.md)。
- **弹层与快捷键优先级**。模态弹窗、审批卡、问答表单与打开的补全浮层优先消费 `Esc`、方向键、`Tab` 与确认键；普通编辑器焦点下 `Ctrl+K` 等编辑键优先于全局快捷打开（见 [M4.2](ui/m4-ui-decisions.md#m42-会话查找与恢复)）。
- **单通道提交与反竞态**。已挂载控件的按键和确认统一经 TSP 回到同根 OMP 原处理器，由 OMP 决定命令解析、前缀分流（`!`、`$`、`?`、`/`、`->`/`=>`）、审批结算与取消边界；桌面端不猜测前缀拆发多条请求，并在切会话、切回、刷新或移交窗口时按[输入归属契约](ownership.md)作废旧授权。
