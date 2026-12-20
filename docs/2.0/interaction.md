# 交互核查 · 快捷键、手势、编辑器与视图

以 [OMP v19.8.2 的 coding-agent/src](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src) 为相对路径根。以下是原生源码静态核查，未运行真实键盘、语音、窗口或第三方扩展。**同名键、同名命令和同名面板都不能证明行为一致。** 应在相同配置、角色、分支及焦点下核对动作结果、历史、取消效果和恢复内容。

- **直** 表示已有 RPC 动作或事件可以直接用。交互场景以 `--mode rpc-ui` 为准，个别能力还需协商或主动订阅。
- **改** 表示为了同等操作还需在 OMP 暴露原流程、元数据或结果。下表给出的缺口均为建议，未新增接口。
- **桌** 表示桌面承担编辑、展示、输入设备、窗口和系统授权。各列可同时成立。省略「桌」的行仍由桌面渲染。
- 常用证据为 [输入分派](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/controllers/input-controller.ts)、[交互宿主](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/interactive-mode.ts)、[RPC 类型](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/rpc-types.ts)和 [RPC 实际分派](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/rpc-mode.ts)。斜杠命令的逐条派发另见[命令表](commands.md)。

## 1. 启动、重连与关闭

| 路径 | 直 | 改 | 桌面职责与验收 |
|---|---|---|---|
| 首屏、启动期输入、欢迎与升级 | `ready` 后协商协议 | `main.ts:runInteractiveMode` 的启动通知、配置/模型降级、WATCHDOG 警告、检查和更新进度，RPC 没有完整等价首屏 | 启动动画、提示、缓存状态、草稿。对照 `modes/startup-composer.ts` 和 `modes/interactive/status-prediction.ts`，首帧键入在就绪后仍在，缓存不决定真实模型。桌面只安装配套发行物 |
| 初次设置 6 个场景 | `get_login_providers`、`login`、`get_model_picker`、`set_model` 为其中部分步骤 | `modes/setup.ts:selectSetupScenes/createSetupHost`、`ui/setup/wizard.tsx:ALL_SCENES` 的登录、模型、字形、输入框形状、主题、更新偏好，含可跳过条件、项目默认角色及完成版本 | 欢迎、退出、预览、撤销。中途离开不能错误标为完成，原生 Tern 可跳过部分外观场景 |
| 新建、继续、指定恢复、导入、项目切换 | `new_session`、`open_session`、`switch_session`、`get_session_lease`，进程也有启动参数 | `main.ts` 的文件接续、启动选择器、跨项目切换提示、外部配置迁移、自动工作树及模型不可用处理按实际缺口桥接。CLI 导入参数与已启动 RPC 命令分开验 | 目录选择、信任、取消、占用提示。历史指向后续文件时对比最终落点、模型和工作目录 |
| 中断后续跑、协作加入、初始任务 | `resume` 可继续当前代理，`goal` 可操作满足条件的目标 | `main.ts` 将 `restoreSession`、加入链接、初始目标及媒体交给交互分支。单独补已中断轮及其子代理恢复、加入/访客权限和首轮投递 | 区分仅打开与主动继续。载入历史不能擅自重发、唤醒或提交 |
| 运行配置 | 两种模式共享设置监听，`rpc-ui` 可挂工具 UI | `main.ts` 的 `buildStartupSessionOptions` 将 `autoTitle`、`allowSessionModelFallback`、`settingsApproval`、`tuiTranscript`、`deferHintCompression` 绑定到 `isInteractive`，后台生命周期用 `externalHost`，且 RPC 交互模式设 `PI_NO_PTY`。逐项核验启用条件及替代入口 | 独立复验标题生成、配置确认、可见消息、后台唤醒和终端能力，不能仅改一个 `hasUI` 开关 |
| 保存并关闭、重启/切换配置、故障退出 | RPC stdin 结束可走原生收尾，`get_session_lease` 可查占用 | 对照 `modes/session-teardown.ts` 和 `modes/interactive-mode.ts` 补保存结果、重试、放弃未写日志提示和可重启状态 | 保存未发草稿，处理确认、进程等待和最后强退。写失败不能假报成功，切换配置后旧回执失效 |

## 2. 快捷键动作全集

核查 [应用键表](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/config/keybindings/app-keybindings.ts) 的 68 个 `app.*` 和 [编辑与选项键表](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/config/keybindings/tui-keybindings.ts) 的 34 个 `tui.*`，共 102 个不同 ID。未绑定项也列入。按行为共用一行，键位是识别示例，实际绑定按 `config/keybindings/{config-file,keybindings,matchers}.ts` 和当前配置决定。

**改** 让 OMP 返回生效键位、冲突、可用性和扩展快捷键，沿用 `KeybindingsManager` 对配置继承、`keybindings.yml` 与旧格式、空数组禁用和冲突让位的解释。**桌** 按焦点派发按下、重复、释放，显示本机键帽和系统占用的替代键。原生 `ui/keys/hotkeys.ts` 仅展示部分动作。注册项、界面显示键、真实消费点分别核对。扩展快捷键与局部手势不在 102 项内。

### M2.1 离屏逐键对照

本轮 M2.1 全表与放行状态见 [acceptance.md](native-selection/acceptance.md#m2-完整对话与输入体验)。基准为 `2.0` 的 `9086665`、`dev` 的 `10ffa85` 和 OMP 19.8.6 的 `2447d2b`。`dev` 的 `composer/use-draft-editor.ts` 用 Ctrl+Z 撤销，Ctrl+Y 或 Ctrl+Shift+Z 重做。OMP 的 `config/keybindings/tui-keybindings.ts` 把 Ctrl+Y 设为粘回剪切内容。两端按动作对照，不能把同名按键当作相同行为。

OMP 端由 `tui/src/native/backend.ts` 将授权按键交给 `term/widgets/editor.ts`，`ui/composer/composer.tsx` 持有草稿和历史。只对声明 `undo` 的宿主向当前 `editor` 发该事件。Rune 端用原窗口的 `TextEdit` 和 `editor_key`，离屏驱动只投递按键、读取选区和截图。普通未发文本仍在窗口内，不扩大当前只同步斜杠短前缀的接口。两端用同一离屏包，在不同的临时根和回环服务中分别运行。

| 输入 | 预期 | 禁止副作用 | 验法 |
| --- | --- | --- | --- |
| 中文两行，第二行的甲和乙之间有一个非 BMP 表情，末尾为丙。左移一次，再按两次 Shift+左 | 反向选中表情和乙。Delete 后第二行只剩甲丙，光标在两字之间 | 不拆字符、不删相邻字、不发送 | 逐键对照 TSP 的 UTF-16 光标与 Rune 的 UTF-8 锚点和活动端。普通 TSP 不报告锚点，用删除结果验证选区 |
| 撤销、重做，再经方向键和退格编辑 | 原文、光标及 Rune 反向选区能恢复。重做回到删除结果 | 不切根、不丢焦点、不提前发请求 | 检查每步实值与独立预期。原生走 `undo` 和 Ctrl+^，桌面走 Ctrl+Z 和 Ctrl+Y |
| 最后按一次 Enter，等待回复并退出 | 每端模型只收到一次最终正文，该根历史恰有一问一答 | 不发送中间稿，不留窗口或进程 | 对照回环请求、实际 JSONL 和进程树。两端不能互作唯一判据 |

在 Windows x64 上用[现有构建环境](m1.md#复验)运行，`$dir` 为 D 盘仓库外新目录。此入口不操作系统输入法，不能代替 F06 实机验收。

```powershell
py -3 -B -X utf8 scripts/build_desktop.py $rune "$dir\check" --headless
py -3 -B -X utf8 scripts/prove_editor.py "$dir\check" "$dir\editor"
```

本轮记录只覆盖上面的离屏路径。`dev` 锁定 `10ffa85`，两端对照用同一份 OMP `2447d2b`。证据相对 `D:\Codex\outputs\omp-m2-composer-9086665`。请求里的系统提醒单独核对，不计作用户正文。分词、其他快捷键、输入法和实机放行不在这组结果内。

| 切片 | 遗留技术债 | 剩余问题 | 原输入、处置和同路径复验 | dev 对照 | Rune 实景 | 交互与动效 |
| --- | --- | --- | --- | --- | --- | --- |
| M2.1 | 无 | 无 | `1c97e72` 修复切换只读时编辑器退出残影（`dock.rs` 为 `field` 加 `.child_exit_motion(Anim::INSTANT)`，先在 `parity.rs::readonly_transfer_unmounts_editor_without_exit_ghost` 复现 `Some(([306.79688, 643.0, 614.40625, 29.0], 1.0))` 后转绿），全套实测均退出 `0`：宿主单测 `45/45`、`rune-window` 单测 `72/72`（`--no-default-features --features native` 检查 0 警告）、`prove_editor.py` 默认 `11` / `--extended` `38` / `--conflicts` `16` 步（`omp-m21-1c97e72/editor-{base,ext,cnf}`）、`prove_m21_overlays.py` 步骤 A–F（`omp-m21-1c97e72/overlays/result.json`）、前台 `prove_desktop.py --foreground --source` 全通（`F06`：`omp-m21-1c97e72/foreground/ime.json`，`moved.screen == moved.candidate == 180`、`early == 0`、`requests == 1`、`ime/tree.json` `[]`；`F08`：`switching/idle.json` `shutdown: true`、`switching/cleanup.json` `remaining: []`、`dual/native.jsonl` 全部 `ro=True` 首帧即 `ed=False`）。面板代码自 `4ece922`/`7df031f` 未改动，中文化相对时间（`刚刚`/`分钟前`等）及 `480×560` 150% 缩放回归保持通过；旧 `reject.log` 保留反选负例。 | `10ffa85` 的 `composer.styles.ts` 和 `use-draft-editor.ts`（`omp-m1-close/dev-ref/chat*.png`）；6 项冲突键、独立键帽表与排除 Vim 按 2026-12-20 用户裁决执行（见第 5 节）。 | 真机原生 DX12（150% DPI）：`omp-m21-1c97e72/foreground/native/{input-32,emoji-selected,multiline,ime-sent}.png`、`omp-m21-1c97e72/foreground/dual/{readonly,second}.png`、`omp-m21-4ece922/native-shots-r2/{hotkeys-native-960x760,hotkeys-native-narrow}.png`、`omp-m21-7df031f/native-history-shots/{history-native-960x760,history-native-narrow}.png`（均已目视复核，无裁切重叠）；真实 `omp.exe` 离屏图：`omp-m21-7df031f/overlays/overlays/{hotkeys-live,history-live}.png`；`480×560` 150% 缩放单测图：`omp-m21-4ece922/narrow-checks/{history,hotkeys}-narrow-480.png`；深浅色单测图：`hotkeys-{dark,light}.png`、`history-{dark,light}.png`。 | `composer_interaction_frames`（悬停 `70 ms: 0.776`、`150 ms: 1`、减少动态 `70 ms: 1`）；`/hotkeys` 常规/窄窗 `Esc` 与按钮关闭；`Ctrl+R` 查词、末尾 `Delete`、`Esc` 保稿、`Enter` 仅插入；`overview=true` 不阻塞 `Ctrl+R` 与弹层键鼠；切换只读首帧即卸载编辑框无残影；`s.ui.reduced` 生效。 |

### M2.1 剩余范围与接口决策

对照 `2.0` 与锁定版 OMP `2447d2b`（`v19.8.6-11-g2447d2b`）及 `dev` `10ffa85`，M2.1 剩余项按“本轮可执行、待裁决冲突、待确认界面、待前台授权”四类收口（2026-12-20 用户裁决与确认结果见第 5 节）。

#### 1. 本轮（Wave 2）不冲突编辑动作与 `undo` 协议契约

| 动作 / 契约 | 键位或事件 | OMP `2447d2b` 入口 | 状态归属与实现约束 |
| --- | --- | --- | --- |
| 词级与字符移动 | `Alt+B` / `Alt+F`、`Ctrl+F`、`Ctrl+E`、`Ctrl+Left`/`Alt+Left`、`Ctrl+Right`/`Alt+Right`（带 `Shift` 扩选） | `config/keybindings/tui-keybindings.ts:18-37`、`packages/tui/src/term/widgets/editor.ts:59-110,331-354` | Rune `editor_ops.rs` + `controls.rs`。`word_class` 区分空白、CJK、词、分隔符和其他字符，跨行边界不拆字素或非 BMP 表情。 |
| 多行翻页 | `PageUp` / `PageDown`（带 `Shift` 扩选） | `config/keybindings/tui-keybindings.ts:46-47`、`editor.ts:360-364` | Rune `editor_ops.rs` + `controls.rs`。锁定版 Rune `TextEdit` 在 Windows 忽略翻页键，由窗口层钳制在草稿范围内处理。 |
| 跳字符 | `Ctrl+]`（前跳）、`Ctrl+Alt+]`（后跳） | `config/keybindings/tui-keybindings.ts:38-45`、`ui/composer/composer.tsx:2551-2571,2736-2737` | Rune `editor_ops.rs` 的 `JumpState`。等下一可打印字符，非文本取消；失焦、只读、IME、审批或浮层开启时清空。 |
| 词与行首剪切及粘贴轮换 | `Ctrl+W`、`Super+Alt+Backspace`、`Alt+D`、`Super+Alt+Delete`、`Super+Alt+D`、`Ctrl+U`；`Alt+Y`（仅紧随 `yank` 后） | `config/keybindings/tui-keybindings.ts:56-67,73`、`composer.tsx:416,2747-2779` | Rune `editor_ops.rs` 的 `KillRing`（上限 60，连续前删前插、连续后删后追）。因 `Ctrl+Y` 冲突未裁决，`yank()` 先保留在 `editor_ops.rs` 内测，不劫持 `Ctrl+Y`（2026-12-20 用户已裁决 `Ctrl+Y` 遵循 OMP 默认粘回剪切环，见第 5 节）。 |
| 备选撤销与重做 | `Ctrl+-` / `Ctrl+_`（撤销）、`Ctrl+^` / `Ctrl+Shift+6`（重做） | `config/keybindings/tui-keybindings.ts:74-75`、`composer.tsx:745-770,2664-2667` | Rune `controls.rs` 转发至 `TextEdit` 的 `Ctrl+Z` / `Ctrl+Shift+Z`，保持单一撤销栈。 |
| 拼写建议 | `Ctrl+.` | `config/keybindings/tui-keybindings.ts:76-79`、`ui/composer/spelling.ts:111-126`、`crates/natives/src/spelling.rs:51-53` | Windows 端显式无操作并消费按键，不修改草稿、不发请求（OMP 仅 macOS 启用系统拼写服务）。 |
| TSP `ev: "undo"` 事件 | `{"ev":"undo","sf":"<surface>","id":"<editor>"}`（精确 3 字段） | `packages/wire/src/tsp.ts:1826-1830`、`packages/tui/src/native/apc.ts:288,343`、`packages/tui/src/native/backend.ts:156-157,656-660` | `apps/desktop/src/wire.rs`。`submit_with_files()` 限定 3 字段且拒绝挂起、旧绑定、错表面及任何额外字段；`permitted()` 严格要求 `approval.is_empty()`、`node.data["k"] == "editor"`、`props["sendable"] == true`、`!attached`、`!blocking_panel()` 和 `interactive(node)`。**特性归属**：`"undo"` 由 OMP 在 `q: "hello"`（`DEFAULT_HELLO_FEATURES = ["edit","undo","send"]`）中声明，桌面端 `r: "hello"` 的终端 `features` 保持 `["settle"]`（与 `wire_tests.rs:222` 及 [M1 放行记录](releases/M1.md) 一致）。 |

#### 2. 6 项键位冲突（`dev` `10ffa85` vs OMP `2447d2b`；2026-12-20 已裁决）

在用户裁决前，Rune 保留 `dev` `10ffa85` 现有行为，不擅自改键。2026-12-20 用户已裁决：这 6 项统一遵循 OMP `2447d2b` 默认绑定（不要参考 `dev` `10ffa85`），详见第 5 节。

| 按键 | `dev` `10ffa85` 语义 | OMP `2447d2b` 默认绑定 |
| --- | --- | --- |
| `Ctrl+A` | 全选草稿 | `tui.editor.cursorLineStart`（行首；全选为 `super+a`） |
| `Ctrl+B` | 切换侧栏 | `tui.editor.cursorLeft`（左移） |
| `Ctrl+C` | 复制选区 | `app.clear`（清空草稿，双击退出；`tui.input.copy` 同键冲突） |
| `Ctrl+K` | 打开全局搜索 | `tui.editor.deleteToLineEnd`（删至行尾） |
| `Ctrl+Y` | 重做 | `tui.editor.yank`（粘回剪切环） |
| `Ctrl+Z` | 撤销 | `app.suspend`（挂起；撤销为 `ctrl+-` / `ctrl+_`） |

#### 3. 待用户确认的 3 项新增界面（`dev` `10ffa85` 不存在）

依 `AGENTS.md`，以下新增布局和交互须在用户确认后再写界面代码：

1. `ui/overlays/panels/hotkeys-sheet.tsx`：独立键帽弹层，还是扩展 `dev` 现有“快捷键”设置页。（2026-12-20 用户已确认：采用独立键帽表浮层。）
2. `ui/overlays/pickers/history-search.tsx`：`Ctrl+R` 提示历史搜索弹层（含 `Delete` 末尾删条目与取消恢复草稿）。（已按现有 Rune 浮层样式接入真实 OMP `omp.history` 挂载树，完成端到端离屏验证、相对时间中文化与真机原生 DX12 常规/窄窗截图目视复核。）
3. Vim 模式指示与光标形态（`ui/composer/{vim.ts,vim-editor.ts}` 及状态栏 `vim` 片段；`spellingSuggestions` 在 OMP Windows 端为无操作，仅在决定新增 Windows 弹窗时另行确认）。（**用户裁决排除**：2026-12-20 用户明确裁决不做 Vim 模式，保留本条历史记录，不删原条款。）

#### 4. 待用户前台授权项

- `F06` 真实中文输入法实机验收（[phase-6-live.md](native-selection/phase-6-live.md)）：需前台授权后验证预编辑、候选框跟随、取消、表情、撤销及多行粘贴，期间零误发请求。（2026-12-20 用户已明确授权。）

#### 5. 2026-12-20 用户裁决与确认记录

- 6 项键位遵循 OMP `2447d2b` 默认绑定（不要参考 `dev` `10ffa85`）：`Ctrl+A` 行首（`Super+A` 全选）、`Ctrl+B` 左移、`Ctrl+C` 清空草稿与双按退出、`Ctrl+K` 删至行尾、`Ctrl+Y` 粘回剪切环、`Ctrl+Z` Windows 平台挂起提示无操作（撤销使用 `Ctrl+-`/`Ctrl+_`，重做使用 `Ctrl+^`/`Ctrl+Shift+6`/`Ctrl+Shift+Z`）。
- `hotkeys-sheet.tsx` 采用独立键帽表浮层。
- 用户明确裁决不做 Vim 模式（保留原记录，标注“用户裁决排除”，不删历史条款）。
- `F06` 前台中文输入法实机验证已获用户明确授权。
- `M2.6` 队列确认按逐行编辑、切换、撤回实现（后续进入 `M2.6` 时补带稳定 ID 的最小同宿主操作）。
- 当时签收 R2。M2.2 保留原稿，M2.3 至 M2.7 已由 [R8 最终稿](m2-ui-decisions.md)取代，原生验收单列。

### M2.2 补全与预测

输入框保留本地草稿、光标、选区、预编辑和当前高亮。候选来源、替换范围、参数、预测及反馈归同根 OMP。已挂载的编辑器和候选走 TSP 原回调。切换会话、重绑、刷新、内容或光标改变后，旧查询和旧点击均不得生效。光标按 UTF-16 传输，不能截断代理对。只读、审批、弹层抢焦点和输入法合成期间不采纳。

| 输入 | 原生入口与缺口 | 验证结果要求 |
| --- | --- | --- |
| `/`、别名、子命令、技能、路径、`#` 和转义 | 对照 `autocomplete`、`prompt-actions` 和 `internal-urls/completion`。桌面原有六项前缀不能代表动态注册表。区分可显示、可插入和可执行 | 键鼠选中同一项。单击或 Tab 插入，双击命令或 Enter 仅在该动作可执行且归属有效时执行一次。Esc 不改原稿。`/copy`、`/open` 不新增执行入口 |
| `@`、`^`、中文和带空格路径 | 复用 `autocomplete/mentions` 的解析和范围。桌面原有文件附件菜单不等于 `@` 引用，`localtest` 名单不等于全部可用模型 | Tab 和 Shift+Tab 切域，Shift+左右调档，取消不写入。验证相同文本不同光标、选区、选中项变化与延迟到达 |
| 空稿整句、词尾预测 | 整稿核对 `composer-prediction-controller.ts`。词预测核对 `predict_word`、`predict_word_feedback` 和专用进程退出。不可把独立 RPC 模式的接口当成已挂载控件 | 候选可见时优先处理候选。无候选时 Tab 或行末向右采纳，Esc 拒绝。两者均需验证反馈。宽窄窗对照采纳前后字形位置、换行及高度，误发送为零 |

**桌面接入边界。** `editor` 回传正文和 UTF-16 光标，`omp.autocomplete` 只投影当前挂载的直接子项，`omp.mention-picker` 的分类、选中项和档位均以宿主为准。编辑同步限 64 KiB，不是发送。点击和采纳带上编辑器、正文、光标及当时的灰字，宿主在执行前重新核对。草稿、选区或授权发生变化就丢弃迟到回填。已有附件走原有的显式附件流程。

技能从专用资料目录 `agent/skills` 通过 OMP 的 `--skill` 和 `loadSkillPath` 显式载入。仍关闭默认技能发现、项目扩展和上下文文件。`#` 菜单可执行当前行或全文首尾的光标移动，不借补全写系统剪贴板或撤销其他编辑。无候选和预测时，路径片段可用 Tab 向当前编辑器查询。无匹配时回车不发送。

新资料目录使用 OMP 的本机词预测，不下载权重。整句预测每轮可能产生一次额外计费请求，默认关闭。用户可在专用资料目录的 `agent/config.yml` 将 `composer.predictions` 设为 `true`，重启生效。启动不改写已有配置。`OMP_BOT_MODELS` 的对象项可用布尔字段 `reasoning` 声明模型推理能力，不据此推断具体档位。

**底栏确认。** `2447d2b` 的 `model-picker.tsx` 取消时可能写入当前模型的临时档位，`driver/ownership.ts` 又对每包单独验权。Rune 暂存当前弹层、模型和档位，仅在确认时向已挂载的模型选择器发一次 `confirm-level`，值为 `[模型标识, 档位]` 的 JSON 字符串。宿主和选择器分别核对当前选中项、可选项、可调档位，再调用同一 `onPick`。取消、换行、换根和重绑丢弃预览。普通切换仍走 `activate`。`^` 的单次指定只修改草稿。

**预测反馈与查询。** `2447d2b` 的 `composer.tsx` 没有独立的灰字拒绝事件。`Esc` 只向当前编辑器所属的 `omp.editor` 发 `dismiss-ghost`，按当时的正文、光标和灰字核对，调用同根整句控制器的拒绝入口或 `wordCompletionFeedback(..., false)`。禁止通用 Esc 中断任务。仅在 OMP 明确给出查询失败时显示「重试」，只重查同一位置的候选，不重试插入或提交。空列表不伪造命令。提示历史沿用 OMP 的召回和 `Ctrl+R`，不把搜索或撤回的内容写入新消息。

**引用与召回。** 桌面包用锁定的 `pi-coding-agent` 自带的 `dist/docs-index.generated.txt` 构建 `PI_DOCS_EMBED`。`omp://` 不搜索用户项目的 `docs/`。技能、模型和引用的原子范围取自 `editor.decor`，输入后续正文时保留原负载。按上、下方向键召回时，Rune 只判断可视行边界，空稿或已在历史中时使用 `omp.editor` 提供的历史动作。可用方向和前后草稿归 OMP 的 `#entries`、`#historyIndex` 和 `#recall`，桌面不另存提示历史。取消模型选择返回上一级，悬停只高亮，不覆盖选中模型或未确认的档位。

`Ctrl+F` 与右方向键同属 `tui.editor.cursorRight`。行尾已有可见预测时采纳，不补空格，保留后文。无预测时仍移动一个字素，`Ctrl+Shift+F` 仍扩选。M2.1 的 `--extended` 在两端使用相同的 `spelling.autocomplete: off` 做纯编辑对照，M2.2 在开启预测的真实回环包上单独验证同一行末。

#### M2.2 切片复验

本次只验 M2.2，不替代 M2 整期放行。基准 `791df37`，设计稿 `e9f1ca2`，Fork `660d847`，Rune `295c17c`。本机证据包 `out/m2-2-native/M2.2-660d847-native.zip`，SHA-256 为 `4b1ff68b5ad203a08a5687a2c8eb92bdbc3439b1c7d54a7fc8daf48041b0cd21`。`M2.2.json` 按用例列出预期、实测、原图和判定。`windows/` 只收录运行中客户端的真机窗口，`dev/`、`rune/` 和 `frozen/` 是对照帧。

| 切片 | 遗留技术债 | 剩余问题 | 原输入、处置和同路径复验 | dev 对照 | Rune 实景 | 交互与动效 |
| --- | --- | --- | --- | --- | --- | --- |
| M2.2 | 无 | 无 | `counterexample.log` 记录原生行尾 `ab` 按 `Ctrl+F` 变为 `about`。复用右移绑定，开预测保留后两行，关预测跨行移动。见 `windows/ctrl-before.png`、`windows/ctrl-after.png` 和 `keys3-extended/result.json`。 | `dev-pairs.json` 用 `10ffa85` 对照同尺寸、缩放和主题的 16 个场景、194 个矩形。按 [R2 签收稿](m2-ui-decisions.md) 调整输入区、模型入口、发送按钮及相邻占位，其余差值不超过 0.106 DIP。 | `windows/evidence.json` 记录最终包指纹、键鼠操作、36 张原图和两组字形位移。`commands.png` 与 `commands-light.png` 均显示 13 行。`real-input/ime.json` 记录候选窗与插入点同移 168 像素。 | `window5.log` 覆盖悬停、拖动、过期授权、窄窗及减少动态效果。`fork4.log` 验证两种预测各回传拒绝和采纳。`windows/processes.json` 无残留。 |

复验时在仓库根目录运行下列命令。`$rune` 指向锁定源码，`$env:OMP_DAEMON_SOURCE` 指向本版安装了 `node_modules` 的隔离 OMP 目录，`$out` 为新证据目录。最后一条只在获准前台操作的 Windows 真机上运行。

```powershell
py -3 -X utf8 scripts/build_desktop.py $rune "$out/check" --headless
py -3 -X utf8 scripts/build_desktop.py $rune "$out/release"
py -3 -X utf8 scripts/prove_m22_queries.py "$out/check" "$out/queries"
py -3 -X utf8 scripts/prove_m22_composer.py "$out/check" "$out/composer"
py -3 -X utf8 scripts/prove_editor.py "$out/check" "$out/extended" --extended
py -3 -X utf8 scripts/prove_desktop.py "$out/release" "$out/real" --foreground --source $env:OMP_DAEMON_SOURCE
```

| 用例 | 实测和证据 |
| --- | --- |
| 01、02 命令、引用与路径 | `queries-7/result.json` 加一项隔离技能后显示 97 项，键鼠选择、别名、转义、空格路径、中文、内置文档都未发请求。`composer-6/result.json` 未加技能时为 96 项，七类正反循环和点击一致。让 `local://` 指向普通文件，读取报错后改回目录，点击重试再按 Tab 插入。 |
| 03 模型与档位 | `windows/model-insert.png` 的单次档位不修改会话。`models-preview.png` 预览极高，Esc 后仍为高，`confirmed.png` 确认后变极高。`composer-6.log` 核对重开和跨模型确认。回环未提供 Frontier 数据和 persistent 档位，两者用 `window5.log` 的 Rune 挂载用例验证，不给真实菜单填假数据。 |
| 04、05 预测与召回 | 单词和整句按 Tab 前后位移均为 0 像素，Esc 后原稿不变。`composer-6.log` 两次明确提交、两次显式开启的整句预测。该回环推理模型首次发送时 OMP 另做六次能力探测，不计为用户消息。采纳、拒绝、召回均未追加请求。`keys3-basic`、`keys3-extended`、`keys3-conflicts` 两端各 11、38、16 步，`history2` 搜索取消恢复原稿。 |
| 06 至 08 输入保护、视觉与回归 | `ownership2.log` 对照切换、审批、回执丢失，`real-input/result.json` 复验双窗和输入法。`reference-3.log`、`window5.log` 覆盖缩放、窄窗和逐帧动效。`final-basic`、`final-startup`、`final-recovery`、`frozen3.log` 和 `posix4.log` 覆盖启动、停止后再发、同根恢复、审批及历史。 |

### 2.1 编辑、选项与草稿

| 注册 ID | 处理、差异与验收 |
|---|---|
| `tui.editor.selectAll`、`tui.input.copy` | 桌。全选、复制选区。复制 ID 有声明，不能假设每个焦点都绑定，尤其 Ctrl+C 与清空冲突 |
| `tui.editor.cursorUp`、`tui.editor.cursorDown`、`tui.editor.cursorLeft`、`tui.editor.cursorRight` | 桌。按可视行、字素与原子附件移动，边界上下翻历史，向右方向键可接收预测 |
| `tui.editor.cursorWordLeft`、`tui.editor.cursorWordRight`、`tui.editor.cursorLineStart`、`tui.editor.cursorLineEnd` | 桌。按词、行首行尾，选区扩展，验中英混合、换行和表情 |
| `tui.editor.jumpForward`、`tui.editor.jumpBackward`、`tui.editor.pageUp`、`tui.editor.pageDown` | 桌。跳至指定字符和翻页，区分列表、全文及输入框焦点 |
| `tui.editor.deleteCharBackward`、`tui.editor.deleteCharForward`、`tui.editor.deleteWordBackward`、`tui.editor.deleteWordForward` | 桌。删除字符、词或原子块，Ctrl+D 有草稿时按重合绑定前删 |
| `tui.editor.deleteToLineStart`、`tui.editor.deleteToLineEnd`、`tui.editor.yank`、`tui.editor.yankPop` | 桌。行内剪切、连续剪切合并、插回和轮换，保留富文本结构 |
| `tui.editor.undo`、`tui.editor.redo`、`tui.editor.spellingSuggestions` | 桌。撤销、重做、拼写候选。对照 `ui/composer/spelling.ts` 的平台开关，禁用时不自动替换 |
| `tui.input.newLine`、`tui.input.submit`、`tui.input.tab` | 桌负责换行、反斜线换行、输入法确认、补全和预测优先级。直用 `prompt`。改特殊提交语义见第 3 节 |
| `tui.select.up`、`tui.select.down`、`tui.select.pageUp`、`tui.select.pageDown`、`tui.select.confirm`、`tui.select.cancel` | 桌。列表导航、确认、取消。直用 `extension_ui_response` 回传原问题 ID。普通选择不能误触审批 |
| `app.clipboard.pasteImage`、`app.clipboard.pasteTextRaw` | 桌。图片优先、文本回退，原样粘贴不折叠。直用 `images`，改提供富文本和受保护粘贴路径 |
| `app.clipboard.copyLine`、`app.clipboard.copyPrompt` | 桌。复制行或完整草稿，保留可恢复图文。跨应用回贴另验纯文本降级 |
| `app.editor.external`、`app.local.open` | 桌。系统编辑器与返回焦点。改提供 `local://` 当前会话文件选择、读写和校验，见 `modes/local-file-editor.ts`，取消后原草稿不变 |
| `app.history.search` | 桌。Ctrl+R 搜索提示历史，改提供原生跨会话历史及富文本还原。`get_messages_page` 仅能取当前会话消息 |

### 2.2 运行和模式

| 注册 ID | 处理、差异与验收 |
|---|---|
| `app.interrupt` | 桌处理弹层和手势。直用 `abort`、`abort_retry`、`abort_bash`、`abort_branch_summary`、`abort_and_restore_queue`、`btw_cancel`。改补完整上下文停止，见第 3 节 |
| `app.clear`、`app.exit` | 桌。清空草稿，退出可配置关闭确认、双击或询问。上键召回已清空草稿，退出确认和写失败单验。不能用 `clear_context` 清输入框 |
| `app.suspend`、`app.display.reset` | 桌。Ctrl+Z 的作业控制需终端宿主，隐藏窗口不算进程挂起。Alt+L 对应重探外观并重绘，不修改会话 |
| `app.thinking.cycle`、`app.thinking.toggle` | 直用 `cycle_thinking_level`、`set_thinking_level`。桌控制思考块可见性。Shift+Tab 优先处理打开的补全或待答问题。改补聚焦子代理的目标选择 |
| `app.model.cycleForward`、`app.model.cycleBackward` | 改暴露 `InputController.cycleRoleModel → viewSession.cycleRoleModels` 的配置顺序和方向。直用 `cycle_model` 仅调用 `session.cycleModel()`，不能替代角色轮换 |
| `app.model.select`、`app.model.selectTemporary` | 直用 `get_model_picker`、`get_available_models`、`set_model`。改补角色管理面板和持久化范围，验临时选择不覆盖项目默认 |
| `app.tools.expand`、`app.tools.toggleVisibility` | 桌。展开预览和详细、简洁、隐藏独立。改同步原生显示设置。不可用事件过滤丢弃之后展开所需数据 |
| `app.ask.hide`、`app.ask.note`、`app.approval.approve` | 直用问题、表单、审批选择和响应。桌保留待答卡、备注、严格键位、取消与计时。改补线协议无法表达的逐选项备注、审批动作语义及有效按键策略 |
| `app.message.followUp`、`app.message.dequeue` | 直用 `follow_up`、带 `streamingBehavior` 的 `prompt`、`remove_queued_message`。改补按原顺序弹出最后可恢复项，包括压缩队列。回填附件及 `=>` 语义，重复文本不能误取 |
| `app.retry` | 直用空闲时 `prompt` 发送 `/retry`，见 `slash-commands/builtin-lifecycle.ts`。改接 `requests.live.restart()` 在途重试。保留未提交草稿，禁止用再次发送代替重试 |
| `app.btw.inject` | 直用 `btw` 的 `inject` 请求生成建议，`btw_record` 返回结果。改复用交互宿主的启用、目标及注入判断。生成建议与用户确认送入主线分开验 |
| `app.plan.toggle` | 改让 OMP 沿原生进入和退出计划路径处理模式切换。桌仅显示状态，切换前后验模型、工具和未决审阅 |
| `app.stt.pushToTalk`、`app.stt.toggle`、`app.live.toggle` | 直用 `dictation_start`、`dictation_stop`、`live_start`、`live_connect`、`live_stop`、`live_mute`。桌区分长按、切换、点击麦克风和实时通话。改补 TUI 独有触发提交、播报和设备选择语义，见第 4 节 |

### 2.3 会话、树、全文和链接

| 注册 ID | 处理、差异与验收 |
|---|---|
| `app.session.new`、`app.session.tree`、`app.session.fork`、`app.session.resume` | 直用 `new_session`、`get_tree`、`fork`、`branch`、`switch_session`。改补会话/回退选择器行为。注意默认未绑定的 fork 打开用户消息选择器，resume 打开会话选择器，均非按键后无条件执行同名 RPC |
| `app.session.togglePath`、`app.session.toggleSort`、`app.session.rename`、`app.session.deleteNoninvasive` | 桌。键表有定义，当前 `session-selector.tsx` 未按这四个 ID 绑定，实际改名为 F2。直用 `set_session_name` 仅对当前会话。改补选中非当前会话的原位管理，勿把登记项当已启用操作 |
| `app.session.delete`、`app.session.pin`、`app.session.unpin`、`app.session.family` | 改补选择器的选中记录删除、置顶、取消置顶与家族数据。桌负责折叠、确认，有搜索词时 Backspace 先编辑。直用 `/session delete` 只删当前会话，`/session pin` 是账号固定 |
| `app.tree.previousBranch`、`app.tree.nextBranch`、`app.tree.graph` | 直用 `get_tree`、`navigate_tree`、`set_label`。桌显示图、列表、查找、跳分支和过滤，不能因预览变更活动叶 |
| `app.agents.hub`、`app.session.observe` | 直用 `get_subagents`、`get_subagent_messages`、`set_subagent_subscription`。改补运行时花名册、历史及操作，桌区分优先打开托盘和普通代理中心 |
| `app.transcript.pageUp`、`app.transcript.pageDown`、`app.transcript.halfPageUp`、`app.transcript.halfPageDown` | 桌。全屏整页、半页，行内模式不抢编辑器按键 |
| `app.transcript.previousPrompt`、`app.transcript.nextPrompt`、`app.transcript.lineUp`、`app.transcript.lineDown`、`app.transcript.top`、`app.transcript.bottom` | 桌。跳用户消息、逐行、首尾。上翻时不追尾，回到底部再跟随 |
| `app.transcript.search` | 桌。Enter、Shift+Enter 前后命中，Esc 恢复原位置，Ctrl+Enter 留在命中处，不动草稿 |
| `app.transcript.selectLeft`、`app.transcript.selectRight`、`app.transcript.selectUp`、`app.transcript.selectDown`、`app.transcript.selectLineStart`、`app.transcript.selectLineEnd`、`app.transcript.clearSelection`、`app.transcript.copySelection` | 桌。方向扩选、首尾扩选、清空和主动复制，验禁用自动复制仍可手动复制。真实键位路由在 `modes/interactive/frame.tsx` |
| `app.links.hint` | 桌。Alt+O 分配可视标签，再按或 PageUp 浏览全文，Esc 退出。改让 OMP 解析扩展注册的链接并调用原处理器。`set_host_uri_schemes` 是反向注册宿主能力 |

## 3. 注册表以外的输入、命令和焦点路径

重点对照 `modes/controllers/input-controller.ts` 的 `setupEditorSubmitHandler`、`#onComposerKey`、`#customKeyHandler`、`handleInterrupt`、`handleFollowUp`，与 `modes/rpc/rpc-mode.ts` 的 `dispatchOrderedUserInput`。两者会对同一文本走不同路径。建议仅在存在差异的入口将交互输入交给 OMP 原路径，带上原子块、来源和目标。不能让桌面猜测前缀后分开发多条消息。

| 操作或条件 | 可复用、缺口与验收 |
|---|---|
| 普通 Enter、忙时输入、明确排下一轮 | **直** `prompt`、`streamingBehavior`、`steer`、`follow_up`、`queue_update`。**改** 专门的后台侧问分流、循环捕获、本地命令与压缩后重放，防止走两次扩展输入钩子。RPC 输入来源为 `rpc`，TUI 为 `interactive`，扩展可区别对待 |
| 空输入和继续短语 | **直** `abort_and_deliver_queue` 适用于流中有可送达内容的空提交，`get_state.continueShortcuts` 与 `resume` 可无用户气泡继续。**改** 补 `hasInterruptibleInput`、引导目标访谈、代理焦点等原判定。空闲空提交不产生消息 |
| `->`、`=>`、连续编号、点击编辑、提升或撤回 | **改** 复用 `modes/view-model/prompt/queue-input.ts` 的 `parseQueueShorthand`、`splitQueuedMessages` 与 `handleQueueCommand`。核对数字、字母、罗马数字、续行、缩进和附件归属。**直** 文本可唯一定位时用 `remove_queued_message`、`promote_queued_message`。**桌** 队列标题、编号高亮、恢复草稿 |
| `!`、`!!`、`$ `、`$$ ` | **直** `bash`、`abort_bash`，双叹号先确认 `supportsBashExcludeFromContext`。**改** 暴露原生 Python 共享内核执行、取消、上下文排除和命令判定。单美元后需空白，排除粘贴的 Shell 提示，`$HOME` 保留为文本。以粘贴块开头的内容不得直接执行 |
| `?`、空草稿下的 b/f/c、侧问和岔题 | **直** 单问号开头的侧问用 `btw`，`??` 不匹配。支持记录续问、中止、查询。**桌** 复制。**改** 侧问转分支、聚焦后定向提交、含图跟进、岔题线程及来自文件的侧问命令，验主会话不中断 |
| 空输入框双左、代理地址、焦点 | **桌** 有代理时双左打开中心，已聚焦则回主会话。**改** 原生 `ui/composer/address.ts:draftAddress` 首位本地 `agent://` 地址、仅地址保留、休眠代理唤起、聚焦发送及局部命令。**直** `steer_subagent` 适合运行中单代理文字。验审批占用输入框时消息归属，禁止错投主会话 |
| 空会话退出词、无斜杠命令 | **改** 复用 `#resolveBareSlashCommand`，配置控制空会话的 `exit`、`quit`、`q`，已知命令在非空会话需按条件再次输入确认。**桌** 显示提示。换会话、带媒体或修改词后不能复用上次确认 |
| 取消与退出优先级 | **桌** 先由弹层、补全、Vim 和收件人地址消费。**改** 复用原生当前操作判定，覆盖侧问、岔题、OMFG、Cleanse、报告、压缩、重试、播报、循环暂停、协作访客、未开轮撤回及只结束等待而保留后台作业。聚焦代理时先清稿或退出焦点，不中止该代理。主线双 Esc 按配置进树或回退选择器，允许关闭 |
| 清空、误清恢复与提交中再输入 | **桌** 原生清空回忆默认最多 100 条，随编辑器，区别于 Ctrl+R 持久历史和退出保存。保留空白、图片、折叠粘贴。迟到回显不得清掉新草稿。**改** 从 OMP 获取配置与持久历史 |
| 多行编辑与 Vim | **桌** `ui/composer/{composer.tsx,vim.ts,vim-editor.ts}`。尽量直接使用同版纯编辑逻辑，处理插入、普通、可视、可视行、替换，计数、移动和查找、词和嵌套文本对象、操作符、寄存器和系统剪贴板、撤销重做、重复、缩进、大小写、合并、选区恢复。普通模式 `/`、`?` 搜历史，空稿 `:` 打开命令。以 [Vim 子集明细](https://github.com/can1357/oh-my-pi/blob/v19.8.2/docs/keybindings.md#vim-editing-mode) 为边界 |
| 历史、拼写、幽灵文本 | **直** `predict_word` 和 `predict_word_feedback`，光标为 UTF-16 偏移。**改** 另核对 `modes/controllers/composer-prediction-controller.ts` 整稿预测、候选列表与可见性。**桌** 输入法合成、光标/选区、Tab 与行末向右方向键采纳、拼写纠正、过期候选作废 |
| 斜杠、技能、路径、内部网址、表情 | **直** `get_available_commands`、`available_commands_update`。**改** 复用 `autocomplete/{autocomplete,prompt-actions,tokens,emoji}.ts` 及 `internal-urls/completion.ts`，覆盖命令频率、动态参数、行中技能、技能文件链接、目录继续补全、调用者作用域、表情短码和提交时转换 |
| `@` 统一候选、`^` 指定模型、`#` 引用 | **改** 接 `autocomplete/mentions/{engine,parse,scopes,arbiter}.ts`，覆盖文件、`@m:` 模型、`@chat:` 代理/会话、`@git:` 分支/提交/标签/差异及工单、`@int:` 集成、`@ssh:`、`@s:` 秘密元数据。模型后缀、`#数字` 的 PR/议题按原生解析。**桌** Tab 及 Shift+Tab 切域，Shift+左右调候选思考档，显式选择与直接接受分开 |
| `#` 文本动作、魔法词 | **桌** `autocomplete/prompt-actions.ts` 的 7 个本地动作涵盖复制行/全文、撤销、跳到全稿或当前行首尾。**直** 正常提交让 OMP 判定 `ultrathink`、`chillax`、`orchestrate`、`workflowz`、`jevify`。**改** 暴露生效配置与高亮范围，桌面不能注入第二份提示 |
| 粘贴、拖放、复制、剪贴板恢复 | **桌** 处理系统富文本、HTML、文件 URL、图片、路径、原样文本、终端分段粘贴和跨应用回贴。**改** 对照 `#handleComposerTextPaste` 和 `presentLargePasteMenu`，复用包裹附件、存本地文件、内联折叠和编辑原文的原生操作。桌面按 [R8](m2-ui-decisions.md#m23-粘贴拖放附件与预览)默认分流，满 100 行折为胶囊，满 1000 行转本地文件，不先弹四选菜单。验临界行数、取消回退及粘贴紧跟提交 |
| 附件、音视频与秘密 | **直** 文字加图片数组。**改** 提交 `RichText` 的位置、引用和来源，接音频、视频路径原生解析、粘贴敏感值检测、命名/临时/复用/拒绝与会话隔离。**桌** 持有暂存和授权，加载期间后续输入有序，取消粘贴不丢文本。验多图夹文字、边编辑边回填、跨会话取消、历史与复制无秘密明文 |

## 4. 鼠标、停驻区和菜单活动

以下为 `ui/overlays` 的 `pickers`、`panels`、`settings`、`plugins`、`advisor-config`，以及 `ui/{dock,fleet,shell,transcript,forms,status}` 对照。表中短文件名均在这些目录下。菜单触发和键盘触发必须落在同一项用户操作上。独立 CLI 全屏应用另列。

| 入口与源文件 | 直 | 改 | 桌面职责与验收 |
|---|---|---|---|
| 会话目录、家族与图谱 `session-selector`、`session-graph`、`conversation-graph` | `switch_session`、`get_session_lease` | 提供 TUI 同源目录、跨项目、搜索片段、派生关系和记录操作 | Tab 切本目录/全部，滚动扩页、查找、改名、删除确认、置顶、家族图、退出和取消，操作未选中会话不得改变当前叶 |
| 树、回退与历史气泡 `tree-selector`、`rewind-selector`、`transcript-turns` | `get_tree`、`get_entries`、`set_label`、`navigate_tree`、`abort_branch_summary`、`fork`、`branch` | 接 `SelectorController.runTurnAction` 的改发、按轮重试、回退、分叉、细分到回复片段及未提交内容恢复。对比过去提问重答与摘要 | 图/列表、默认/不含工具/仅用户/仅标签/全部过滤，Shift+L 改标签、搜索、切岔路。点击、悬停和长按同目标，终端按轮与 Tern 按块两种粒度分别验 |
| 全文、复制和诊断 `copy-selector`、`messages/turn-actions`、`messages/request-line` | `get_messages_page`、`get_last_assistant_text`、消息事件和 `prompt_result` | 补未进入历史的诊断、安全的请求详情、原始流查看、重启在途请求及富文本复制目标 | 按轮或块复制用户消息、回答、错误、请求。重试、切模型和查看原始流各自独立，敏感请求内容不直接给页面 |
| 渲染、画廊与链接 `transcript/{messages,figures}`、`atom-hovercard`、`tool-block` | 原生消息、工具及分支事件 | 给出原生结果分组、内部资源及扩展链接的安全可用信息，Spotlight 需额外整形依据 | 思考/文字/工具、连续读取、写入差异、文件悬停、技能、顾问、异步结果、压缩与分支摘要、迟到诊断。代码、ANSI、公式、表格图、图片、SVG、二维码、音视频和嵌入页隔离展示，验流式和历史相同 |
| 工具结果解释 `spotlight-sheet` | 工具事件 | 暴露选取预算、排名、窗口、行原因、整形备注 | 展开参数、折叠行、悬停查看隐藏原因。原终端仅有简版，Tern 面板更丰富 |
| 状态区 `ui/dock`、`ui/status`、`modes/interactive/frame.tsx` | `get_state`、`get_session_stats`、`set_todos`、`queue_update` 等事件 | 补 TUI 原生进度、连接、审查批次、模型轮换、压缩预告及主动取消、待提交 Shell、延期命令输出、主题模板和状态预估 | 模型图标、思考档、队列项、祖先面包屑、停止、代理与作业入口可点击，停止按钮与 Esc 的确认策略不同。核对进度、任务清单、动态提示及工作行 |
| 模型目录/角色 `model-picker`、`model-browser`、`model-hub-state`、`thinking-selector` | `get_model_picker`、`get_available_models`、`set_model`、`get_available_thinking_levels`、`set_fast_mode`、`set_slow_mode` | 暴露角色分配/清除、新建、候选链和排序、供应商回退、轮换表、项目/全局范围、思考档、压缩阈值确认、保存及前后预设切换 | 最近/全部/角色/供应商、类别、搜索、不可用原因和图标。验取消不写入、项目选择不污染其他目录 |
| 账号、限额与用量 `oauth-selector`、`login-dialog`、`logout-account-selector`、`session-account-selector`、`usage-dashboard`、`reset-usage-selector` | `get_login_providers`、`login` 的支持流程、`get_logout_accounts`、`logout`、当前会话账号固定命令 | 登录需要秘密输入时 RPC 原生拒绝。补受控输入、账号选择信息、刷新与多周期明细、重置余额及执行 | 授权链接、切换账号、概览/详细、年度活动、刷新时间。重置额度需两次确认，换行或取消撤回，不能误消费 |
| 设置、快捷键与视觉 `settings/pages`、`provider-limits`、`provider-icon-selector`、`hotkeys-sheet` | 模型、排队、压缩、重试和缓存的部分独立设置 | 补原生设置枚举、条件、校验、范围、保存及刷新结果。会话级 RPC 切换未必持久化 | 外观、模型、交互、上下文、记忆、文件、Shell、工具、任务、供应商十页。含图标、限额、配色、输入框及压缩示例预览、恢复与快捷键冲突 |
| 问题、表单、审批 `ask-dialog`、`approval-dialog`、`ui/forms/html-form` | `set_ask_dialog` 后用 `ask`，`form` 直接可用，`select` 带 `approval` 和可选父子调用 ID，另有 `cancel` | `ask` 回答只有选中标签及自定义输入，逐项备注需核对原生表单或扩展字段。保留批准一次、会话授权、记忆范围及拒绝的原生决策 | 推荐项、单多选、搜索、自由输入、预览、备注、隐藏/恢复、倒计时、分步滑动、媒体与校验。严格模式回车不批准，嵌套和并发按 ID 独立关闭，不运行任意表单脚本 |
| 扩展、钩子、插件与 MCP `extensions-dashboard`、`hook-selector`、`hook-dialogs`、`search-selector`、`plugins`、`mcp-add-wizard-model` | 普通选择、确认、输入、编辑、通知、状态、文本部件、标题、设置编辑内容及打开网址 | 需要动态搜索/翻页/取消、扩展检查与启停、插件设置、MCP 向导的范围及 stdio/HTTP/SSE、凭据和 OAuth 流程。工厂部件、页眉页脚、自定义视图、终端输入监听无完整投影 | 筛选、清空、展开、悬停、后退、关闭，旧查询结果不覆盖新输入。原生自定义代码不进入页面 |
| 代理定义与顾问 `agents-hub`、`advisor-config` | 实时代理事件仅能辅助显示 | 复用 `modes/agents-hub-deps.ts` 的项目/用户/内置定义、开关、模式匹配、模型、预探、顾问配置、辅助生成和保存 | 区分定义与运行实例。预览、编辑、取消、按作用域保存，验下次加载生效 |
| 代理中心、检查器与活动 `agent-hub`、`agent-transcript-viewer`、`fleet`、`dock/tray` | `get_subagents`、`get_subagent_messages`、`steer_subagent`、`cancel_subagent` 与订阅 | 暴露运行/停放/结束的完整花名册、父子及历史、顾问只读、复活、失败重试、停止本轮与杀掉实例的区别、活动与产物。以 `modes/agent-hub-runtime.ts` 为准 | 1/2 切代理与活动，t 切树，/ 过滤，Tab 窄窗检查，r 复活，x 终止，f/s 切活动类别/范围，空格追尾。托盘打开、定向插话、看日志/结果、固定与折叠，顾问禁发消息 |
| 作业与终端 `jobs-panel`、`pty-console`、`dock/jobs` | `prompt` 运行 `/jobs`、`/jobs full` 和取消命令。普通 `bash` 不提供双向 PTY | 补原生作业结构、输出源和步骤、流式追尾、安全终端输入/粘贴/缩放、退出及挂起后的恢复。按真实实例区分作业与交互控制台 | 方向键切作业、x 单停、切源、看步骤、恢复跟随、最小化、重新打开、运行中 Esc 强停。输出预览不能消费正式投递 |
| 计划、批注与回顾 `plan-review-model`、`plan-save`、`annotation-review-model` | 普通问题只能作为子步骤 | 接原生计划审阅、模型及上下文选择、保存、批注版本和执行决策，保留独立审阅的提交/粘贴/放弃 | 目录/正文/操作焦点、行和章批注、删除章节、撤销、复制、外部编辑、滑块、退回。验编辑后锚点重新定位，取消不执行 |
| 侧问、岔题与协作 `btw-history-panel-model`、`btw-panel`、`dock/tangents`、`figures/collab` | `get_btw_history`、`btw_delta`、`btw_record`、`btw_cancel` | 补转分支、提取并注入、定向发送与放弃、岔题状态、协作成员及访客权限 | 切主题、复制、追问、停止、关闭、扫码加入，访客提交只能等主机回显一次，不显示主机私有顾问 |
| 上下文、统计与回顾 `context-viewer`、`session-info`、`stats-notice`、`wrapped`、`codex-reset-fireworks` | `get_state.contextUsage`、`get_session_stats`、消息页 | 用 `session/context-view-model.ts` 提供原生类别、预览、详情和统计卡片。年度回顾、额度重置提示需原生数据 | 概览、分类、明细逐级返回，年度翻页、静音、关闭，尊重无动画偏好和平台音频权限 |
| 任务状态和报告 `pause-screen`、`bordered-loader`、`move-overlay`、`cleanse-panel`、`omfg-panel`、`perf-report`、`report-panel`、`error-banner` | 原生输出、错误、进度事件能显示已传部分 | 补暂停/恢复、目录迁移选择、检查→并行修复→复核、意见生成规则→校验→确认→保存、性能归因及取消 | 展示目录候选、阶段和可取消范围，检查器结果、日志、线程/热点/卡顿报告。运行时取消与完成后收起分开 |
| 听写、实时语音、播报 | `dictation_start`、`dictation_stop`、`dictation_state`、`dictation_transcript`、`dictation_end`，`live_start`、`live_connect`、`live_mute`、`live_stop` | 对照 TUI 的按键提交设置、播报停止、设备列表、语音与录音互斥、会话交接 | 麦克风权限、设备、按住松开、加载取消、录制和转录中防重复提交。点击听写只回填草稿。分别验 OMP 本机录音与 WebRTC 实时通话 |

### 状态栏、终端外观与鼠标

以下是 OMP 事实与入口的对账清单，不是桌面底栏配置项。[M2.4](m2-ui-decisions.md#m24-富内容状态栏与连接提示)底栏左侧只显示模型用量和内存。模型、速率、审批、上下文移入编辑框，会话统计在上下文面板内。

- `config/status-line-schema.ts:STATUS_LINE_SEGMENT_IDS` 的 29 项。**直** 从 `get_state`、调用统计、流和消息获取可见事实。**改** 用 `ui/status/{facts,segments}.ts` 和 `modes/view-model/status-line` 补预设、可选片段、会话累计、缓存及供应商语义，不能把空值补成零。**桌** 负责排布、省略、悬停、时钟、颜色及设备状态。
  - 身份、环境与路由包括 `pi`、`status`、`model`、`mode`、`path`、`git`、`pr`、`session`、`session_name`、`hostname`。
  - 运行与时间包括 `subagents`、`collab`、`stream`、`vim`、`tree`、`time_spent`、`time`。
  - 用量包括 `token_in`、`token_out`、`token_total`、`token_rate`、`cost`、`context_pct`、`context_total`、`cache_read`、`cache_write`、`cache_hit`、`cache`、`usage`。
- **桌** 用系统明暗、缩放、对比度、焦点、未读、通知、标题和输入设备实现等价交互。**改** 若需与 TUI 共享主题，接 `ui/theme/service.ts` 的内建/自定义主题、深浅槽、符号集、色盲模式、预览撤回与变更事件。终端的字形能力、颜色探测、滚屏重绘、OSC 链接和剪贴板、Kitty/SIXEL/iTerm2 图片不适合原样交给浏览器。
- **桌** 区分行内、全屏和原生表面。核对 `ui/shell/shell.ts`、`modes/interactive-mode.ts` 的鼠标捕获、窗口宽度、滚轮步长、按钮、链接、移入移出、拖选、Shift 选择、弹层覆盖与焦点恢复。终端退入滚屏的内容可能已不可点，桌面可保持可访问，但不得让历史按钮控制新实例。验键盘独立可用、缩放后锚点不漂移、后台窗口不夺焦点。

## 5. 现成的 TUI 视图协议能否补齐界面

同版 [pi-tui](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/tui) 已用一棵保留节点树驱动两种渲染。原生 Tern 通过 [TSP](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/wire/src/tsp.ts) 接收主文档、停驻区、浮层及更新，并把选择、动作、输入等送回原处理器。普通终端在进程内绘制行。两者都运行交互宿主。当前 `runRpcMode` 不会启动这棵树。

1. **按入口区分**。采用[原交互宿主与 TSP](tsp.md)时优先走原节点处理器。需要独立于已挂载界面的业务动作时再评估 RPC。在仅有 TUI 的菜单上，先评估直接调用对应 OMP 交互入口，让原回调继续持有业务状态。不要将整个交互分派器翻译到桌面。
2. **如需复用复杂交互视图**，可单独验证 `packages/tui/src/host.ts:startHost`、`native/{connection,backend,reconcile}.ts` 和 `dispatch.ts`。同版 `TSP_KINDS` 有 52 种，需验证握手、支持的节点和特性、更新顺序、流控、二进制资源、输入焦点、关闭及重连。先试模型选择、计划审阅和一个有自定义视图的扩展。不得在同一日志上同时启动另一份会话充当弹窗。
3. **仍有边界**。TSP 是终端表面协议。桌面仍需实现控件、原生事件、辅助功能和主题支持。[原生投影](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/tui/src/native/reconcile.ts#L35) 将 `canvas` 降为按宽度绘制的 `rows`，不传仅终端使用的 `term`。画面仍可能可读，但私有绘制、逐格鼠标语义、原始输入和任意扩展函数无法由 JSON 命令自动还原。兼容性要求若含这些行为，需要原终端执行环境作对照，单独声明其覆盖，不能计作纯 GUI 功能已完成。

## 6. 核对与放行

键表覆盖按定义 ID 去重，另核对 `WIDGET_ACTIONS`、`ui/keys/hotkeys.ts`、`#onComposerKey`、`#onGlobalKey`、选择器及鼠标动作。不能用快捷键表数量代替菜单覆盖。每次升级按此来源复核新增手势、替换入口及停用动作。

后续可用上游 `packages/coding-agent/test` 的 `input-controller-*`、`interactive-mode-*`、`keybindings-*`、`session-selector-search`、`setup-wizard-native`、`tern-interactions` 和 `packages/tui/test/{editor,native,term}` 选取对照场景。对每一行同时验正常、取消、禁用、并发和恢复中适用的路径。对照同版 TUI 的焦点、会话状态、实际调用次数和可恢复记录。动态扩展以装载清单和真实交互另验，不能推断未知扩展全支持。

## 7. 局部按键、鼠标菜单与隐藏操作复核

下列操作取决于焦点、终端能力、回调是否存在及当前对象。按第 4 节同名行继承 RPC 和原生流程。短文件名在 [pickers](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src/ui/overlays/pickers)、[panels](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src/ui/overlays/panels) 或注明的目录。按键示例以默认配置为准。桌面可以把动作放进可发现的菜单，验收须覆盖键盘和指针两条路径，不能只测快捷键注册表。

### 会话、历史和复制

| 来源及动作 | 分工和验收 |
|---|---|
| `session-selector` 的 F2 改名、Tab 切范围、家族图、置顶与删除，Ctrl+C 优先调用退出回调 | **直** 选定后切换。**改** 管理未打开会话。**桌** 搜索非空时退格优先删字，Home/End 走结果，Ctrl+A/E 走查询光标。删除需确认，退出选择器与退出应用分开 |
| `history-search` 的 Delete | **桌** 光标在行内仅编辑查询。**改** 光标在查询末尾可调用数据源删除历史，验证重开后结果，不得删会话文件 |
| `tree-selector` 的 Alt+上下跳轮、左右翻页、分支跳转、图谱、Shift+L 改标签、Ctrl+O 和 Ctrl+Shift+O 正反切过滤 | **直** 读取树、改标签、切换、摘要与取消。**桌** Alt+D/T/U/L/A 依次直达默认、无工具、仅用户、仅标签、全部。Shift+L 限空查询。Enter 普通切换，Shift+Enter 请求摘要，取消不得改变分支 |
| `rewind-selector` 的 f 搜索、a/A 加载更早记录、展开、过滤后跳转、左右在岔路切支或跳轮、重答旧问题 | **改** 暴露原生可选目标、动作及恢复结果。**桌** 保护刚打开弹层时的 Esc 连击，验证切岔路后命中正确轮次及内容块 |
| `copy-selector` 的 a/A 加载更早内容、方向键向右进入块、向左返回、o/O 打开链接、Enter 复制，`link-browser` 的滚轮及点击 | **直** 消息分页。**改** 补非公开内容的可复制目标及内部资源。**桌** 选择、分段、复制、受控打开链接。区分复制全文、选定段落与链接本身 |
| `modes/interactive-mode.ts` 绑定的八种状态栏点击 | **直** 复用已有模型、树和统计调用。**改** 提供细节和 Git 等交互入口。**桌** model 临时选模型，context 查看上下文，git 打开 Git 界面，cost 与 usage 共用用量页，cache 打开会话信息，path 打开工作目录，tree 打开会话树。另验思考档轮换与指定、迁移目录和听写按钮 |

### 模型、账号、设置与代理

| 来源及动作 | 分工和验收 |
|---|---|
| `model-picker` 的 @ 快速角色、Tab/Shift+Tab 切范围、左右调整思考档、再次按临时选模型键切到任务模型 | **直** 会话模型与思考档。**改** 接 `modes/controllers/selector-controller.ts` 的任务模型临时覆盖。**桌** 明示当前作用目标，选任务模型后主模型不变，重启不产生永久角色 |
| `model-hub-state` 的 F5 刷新、F6 访问管理、F7 图标、锁定供应商登录、复制模型 ID、切项目/全局 | **改** 返回可用操作、受限原因和变更结果。**桌** 查询输入优先，锁定行不能误选模型。角色页 Ctrl+左右或 p/P 切预设，x 清除、f 回退、c 轮换、n 新建、t 思考、k 压缩、s 保存、方括号或 Shift+上下调顺序。分别验默认、指定模型及供应商通配回退 |
| `oauth-selector`、`login-dialog`、`session-account-selector`、`logout-account-selector` 的账号检查、复制、输入、切换与断开 | **直** 复用登录、固定账号和注销的可用路径。**改** `logout` 只有供应商和凭据 ID，不能指定全部动作。`rpc-mode.ts:3288` 省略动作，`slash-commands/helpers/logout.ts:162` 默认 `disconnect`，不可用于本机退出。**桌** 支持分离动作的账号，Enter 本地退出、F5 显式断开、F6 打开管理页。验检查中、有效、失效、不可用，未选择远端撤销时不得冒用该选项 |
| `usage-dashboard-model` 的 Tab 换页、d/Enter 明细、r 刷新、q/Esc 退一级再关，`reset-usage-selector` 的两次确认 | **改** 提供按账号/周期数据、刷新及重置。**桌** 关闭撤回读取，换行撤销待确认。另验 `stats-notice` 跳用量页、`wrapped` 稍后/播放、前后翻页、静音和重置成功动画关闭 |
| `ui/setup/wizard.tsx`、`ui/overlays/{settings,plugins}`、`provider-icon-selector` | **改** 场景条件、模型重试、设置作用域和保存校验。**桌** 跳过、退出、数字选项、滚轮、清查询、标签前后切换、多选、限额、内建图标及自选图片路径、预览撤回。核对不同插件来源、开关、枚举、数值范围与秘密输入，已保存秘密不填回 |
| `agents-hub` 和 `ui/overlays/advisor-config` 的定义管理 | **改** 重载、启停、模式匹配、生成/重新生成、范围、应用/保存/删除走原回调。**桌** Ctrl+R、行与范围切换、新建草稿、重生成和确认。顾问另验审查频率与模式、积压同步、指令、思考、模型重置、工具显式空集与默认集 |
| `agent-hub` 与 `agent-transcript-viewer-model` 的实时查看 | **直** 已有子代理消息、控制和订阅。**改** 只读顾问、停放与复活等实例能力。**桌** 无输入草稿时 j/k、Shift+上下跨五行、g/G、翻页、滚轮、展开、追尾、关窗。切回主会话草稿仍在 |
| `ui/dock/{tray,jobs}`、`jobs-panel`、`pty-console` | **改** `cardActs` 按实例返回不同操作。失败时重试/日志，完成时结果，运行时插话、停止本轮、终止实例。**桌** 核对作业打开、显示、取消、强停，原始与分步骤输出、固定和追尾。等待卡开关控制台，最小化不杀进程，运行中 Esc 会强停，粘贴与缩放只送对应终端 |
| `modes/tangents.ts`、`btw-history-panel-model` | **直** 侧问历史、流与取消。**改** 岔题打开、停止、重试、转分支、注入原对话。**桌** 聚焦、失焦、折叠、展开、复制。列表与回答可用 Tab、Ctrl+/ 或方向切换，f/Enter 追问、c 复制、b 转分支、独立面板配置下 Esc 关闭且 x 停止，否则 Esc 先停运行项。按住说话只回填当前追问框 |

### 审批、表单、扩展与审阅

| 来源及动作 | 分工和验收 |
|---|---|
| `ask-dialog`、`approval-dialog` | **直** 问题或带审批信息的选择。**改** 补未携带的备注与策略。**桌** 最后一个问题按 Tab 可交还焦点，Shift+Tab 返回，Esc 可只释放键盘，显式取消单独验证。截断时 Ctrl+O、跳题、n/N 备注、空格多选、Ctrl+J、隐藏恢复与计时。审批另验展开、翻页、方向高亮、严格模式拒绝回车误批、一次/会话/记忆/拒绝 |
| `ui/forms/html-form/{model,swipe-model}.ts` | **直** 使用 `form` 及表单结果。**桌** 核对字段、选项组、动作行、翻页、Vim、粘贴图片。布尔卡右/l/y 同意，左/h/n 否决，s 跳过，上/k 备注，下/j/退格/u 回退，原生表面可拖卡和点进度点。改答保留备注，汇总回车提交，超时按已作答内容交回 |
| `secret-paste-prompt` | **改** 复用 OMP 对临时保护、命名校验、已有名称处理和普通粘贴的决策。**桌** 明示此处 Esc 选择普通文本，既不丢弃也不自动提交，不能替换为全局中止 |
| `hook-selector`、`search-selector`、`hook-dialogs` | **直** 标准确认、选择、编辑及输入。**改** 动态候选、远端翻页、精确命中和中止旧查询。**桌** 滑块、Vim 与 Ctrl+G 外部编辑。切换查询后旧结果不可覆盖新列表 |
| `modes/rpc/rpc-mode.ts` 的扩展编辑器与外观 | **直** `set_editor_text`、字符串数组部件，标题须 `PI_RPC_EMIT_TITLE=1`。**改** 当前 `pasteToEditor` 退化成替换文本，`getEditorText` 总返回空串，`custom` 返回空值，工作提示及自定义页眉页脚没有对应效果。**桌** 若要对齐，验证插入位置、同时编辑、草稿隐私和失焦恢复，不可把替换当作粘贴 |
| `extensions-dashboard-model`、`mcp-add-wizard-model`、`ui/transcript/messages/mcp-auth.tsx` | **改** 分类总开关、单项启停、连接及鉴权、保存资格。**桌** Tab 切范围、分类展开、筛选、悬停/拖选、检查器优先翻页、Esc 先清查询、再关闭。新增服务验传输类型、发现、授权、失败重试、返回和终止。授权卡复制/打开，健康检查失败后是否仍可保存读原生决策 |
| `annotation-review-model` 的文件列、差异、动作列 | **改** 原生按文件/行批注、提交审阅、粘贴改稿、放弃。**桌** 方括号换文件，A 整体、a 随焦点批文件或行，e 编辑、u 撤销、Shift 滚动、外部打开、二次确认丢弃。验粘贴不触发执行 |
| `plan-review-model` 和 `plan-save` | **改** 批注/撤销、删除章节、应用、路径建议和执行选择。**桌** Tab 轮换目录、正文、动作，a 批注、d/Delete 删节、e 编辑、u 撤销、c 复制、左右滑块、拖选和取消批注。空路径采用建议值，保存框 Ctrl+G 取消保存。仅在对应焦点及回调可用时触发 |
| `move-overlay`、`session-info`、`error-banner`、`bordered-loader`、`pause-screen` | **直** 已传会话信息和报错。**改** 迁移、可执行错误动作、取消和继续。**桌** 分开验证接受迁移、确认取消、逐字段复制、展开报错、调用所选动作、停止加载和从暂停中恢复。关闭提示不得暗中重试 |

[返回总方案](README.md) · [逐视图索引](views.md) · [核查证据](evidence.md)
