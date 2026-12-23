# 交互核查 · 快捷键、手势、编辑器与视图

以 [OMP v19.8.2 的 coding-agent/src](https://github.com/can1357/oh-my-pi/tree/v19.8.2/packages/coding-agent/src) 为相对路径根。以下是原生源码静态核查，未运行真实键盘、语音、窗口或第三方扩展。**同名键、同名命令和同名面板都不能证明行为一致。** 应在相同配置、角色、分支及焦点下核对动作结果、历史、取消效果和恢复内容。

- **直** 表示已有 RPC 动作或事件可以直接用。交互场景以 `--mode rpc-ui` 为准，个别能力还需协商或主动订阅。
- **改** 表示为了同等操作还需在 OMP 暴露原流程、元数据或结果。下表给出的缺口均为建议，未新增接口。
- **桌** 表示桌面承担编辑、展示、输入设备、窗口和系统授权。各列可同时成立。省略「桌」的行仍由桌面渲染。
- 常用证据为 [输入分派](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/controllers/input-controller.ts)、[交互宿主](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/interactive-mode.ts)、[RPC 类型](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/rpc-types.ts)和 [RPC 实际分派](https://github.com/can1357/oh-my-pi/blob/v19.8.2/packages/coding-agent/src/modes/rpc/rpc-mode.ts)。斜杠命令的逐条派发另见[命令表](archive/19.8.2/commands.md)。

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

在用户裁决前，Rune 保留 `dev` `10ffa85` 现有行为，不擅自改键。2026-12-20 用户已裁决：这 6 项统一遵循 OMP `2447d2b` 默认绑定（不要参考 `dev` `10ffa85`），详见第 5 节；2026-12-22 用户裁决因 Windows 系统快速设置抢占 `Win+A`，将桌面端 `Ctrl+A` 覆盖为全选（保留 `Home` 行首），并将桌面端 `Ctrl+C` 覆盖为复制选区（不再清空草稿或双击退出），详见第 6 节。

| 按键 | `dev` `10ffa85` 语义 | OMP `2447d2b` 默认绑定 |
| --- | --- | --- |
| `Ctrl+A` | 全选草稿 | `tui.editor.cursorLineStart`（行首；全选为 `super+a`；2026-12-22 裁决桌面端覆盖为全选，`Home` 行首） |
| `Ctrl+B` | 切换侧栏 | `tui.editor.cursorLeft`（左移） |
| `Ctrl+C` | 复制选区 | `app.clear`（清空草稿，双击退出；`tui.input.copy` 同键冲突；2026-12-22 裁决桌面端覆盖为复制选区，不清空草稿、不退出） |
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

- 6 项键位遵循 OMP `2447d2b` 默认绑定（不要参考 `dev` `10ffa85`）：`Ctrl+A` 行首（`Super+A` 全选；2026-12-22 已改为桌面端 `Ctrl+A` 全选、`Home` 行首，见第 6 节）、`Ctrl+B` 左移、`Ctrl+C` 清空草稿与双按退出（2026-12-22 已改为桌面端 `Ctrl+C` 复制选区、不清空草稿也不退出，见第 6 节）、`Ctrl+K` 删至行尾、`Ctrl+Y` 粘回剪切环、`Ctrl+Z` Windows 平台挂起提示无操作（撤销使用 `Ctrl+-`/`Ctrl+_`，重做使用 `Ctrl+^`/`Ctrl+Shift+6`/`Ctrl+Shift+Z`）。
- `hotkeys-sheet.tsx` 采用独立键帽表浮层。
- 用户明确裁决不做 Vim 模式（保留原记录，标注“用户裁决排除”，不删历史条款）。
- `F06` 前台中文输入法实机验证已获用户明确授权。
- `M2.6` 队列确认按逐行编辑、切换、撤回实现（后续进入 `M2.6` 时补带稳定 ID 的最小同宿主操作）。
- 当时签收 R2。M2.2 保留原稿，M2.3 至 M2.7 已由 [R8 最终稿](m2-ui-decisions.md)取代，原生验收单列。

#### 6. 2026-12-22 用户裁决更新（Windows 桌面端 `Ctrl+A` 与 `Ctrl+C`）

- Windows 系统快速设置会抢占 `Win+A`（`Super+A`），故桌面端编辑器覆盖 `Ctrl+A` 为全选草稿（同时保留 `Super+A` 全选兼容），行首移动保留 `Home`（`Shift+Home` 反向扩选），`Shift+Ctrl+A` 不再触发行首移动。
- M2 验收问题：桌面端 `Ctrl+C` 原先遵循 `app.clear` 清空草稿并在 500 ms 内双击空稿发送 `/exit`，导致复制操作误清草稿并退出应用。桌面端现覆盖 `Ctrl+C` 为复制（`tui.input.copy`）：输入框有非空选区时复制输入框选区（保留草稿与选区，不发请求）；无输入框选区且未被弹窗/审批/菜单遮挡时，若会话正文存在非空选区则复制正文选区；两者皆无选区时为空操作（不清空草稿、不覆写剪贴板、不显示退出提示、不发送 `/exit`）。清空草稿使用 `Ctrl+A` + `Backspace`/`Delete`（或 `Ctrl+U`/`Ctrl+K`）；退出保留窗口关闭、`Alt+F4`、`/exit`、`/quit` 及空稿 `Ctrl+D`。其余 4 项原冲突键位（`Ctrl+B`、`Ctrl+K`、`Ctrl+Y`、`Ctrl+Z`）不变。
- OMP `2447d2b` / `6d4201c` 原生仍为 `Ctrl+A` 行首 / `Super+A` 全选与 `Ctrl+C` 清空草稿/双击退出；`scripts/prove_editor.py --conflicts` 已如实分别标注并验证两端行为差异。

### M2.2 补全与预测

桌面只替换内置命令及其别名的候选标题和说明。注册名、筛选、顺序、参数、插入和执行仍由 OMP 决定。技能入口保留数量，未知扩展保留原文。输入 `/q` 后等候选挂载再取图，`/dump` 须说明复制记录和写临时 JSON 两种副作用。Esc 后保留 `/q`，不执行命令、不写剪贴板，也不发起请求。

输入框保留本地草稿、光标、选区、预编辑和当前高亮。候选来源、替换范围、参数、预测及反馈归同根 OMP。已挂载的编辑器和候选走 TSP 原回调。切换会话、重绑、刷新、内容或光标改变后，旧查询和旧点击均不得生效。光标按 UTF-16 传输，不能截断代理对。只读、审批、弹层抢焦点和输入法合成期间不采纳。

| 输入 | 原生入口与缺口 | 验证结果要求 |
| --- | --- | --- |
| `/`、别名、子命令、技能、路径、`#` 和转义 | 对照 `autocomplete`、`prompt-actions` 和 `internal-urls/completion`。桌面原有六项前缀不能代表动态注册表。区分可显示、可插入和可执行 | 键鼠选中同一项。单击或 Tab 插入，双击命令或 Enter 仅在该动作可执行且归属有效时执行一次。Esc 不改原稿。`/copy`、`/open` 不新增执行入口 |
| `@`、`^`、中文和带空格路径 | 复用 `autocomplete/mentions` 的解析和范围。桌面原有文件附件菜单不等于 `@` 引用，`localtest` 名单不等于全部可用模型 | Tab 和 Shift+Tab 切域，Shift+左右调档，取消不写入。验证相同文本不同光标、选区、选中项变化与延迟到达 |
| 空稿整句、词尾预测 | 整稿核对 `composer-prediction-controller.ts`。词预测核对 `predict_word`、`predict_word_feedback` 和专用进程退出。不可把独立 RPC 模式的接口当成已挂载控件 | 候选可见时优先处理候选。无候选时 Tab 或行末向右采纳，Esc 拒绝。两者均需验证反馈。宽窄窗对照采纳前后字形位置、换行及高度，误发送为零 |

**桌面接入边界。** `editor` 回传正文和 UTF-16 光标，`omp.autocomplete` 只投影当前挂载的直接子项，`omp.mention-picker` 的分类、选中项和档位均以宿主为准。编辑同步限 64 KiB，不是发送。点击和采纳带上编辑器、正文、光标及当时的灰字，宿主在执行前重新核对。草稿、选区或授权发生变化就丢弃迟到回填。已有附件走原有的显式附件流程。

**引用空态。** `@` 后没有输入筛选词时保留可切换的分类。输入 `请查看 @zzz_missing` 后，若 OMP 返回非空 `query` 和空 `items`，只显示一行 43 px 的「没有匹配的结果」。查询失败也只占一行，只有宿主提供可用的 `retry-completion` 时才显示「重试」。按 `Enter` 不发送、不添加附件。`Esc` 关闭提示并保留原稿和光标。分类、查询和重试仍由同一个挂载选择器处理。

**引用文件列表。** 弹层与实际编辑框左右对齐，底边距编辑框 7 px。裸 `@` 的文件候选按 `autocomplete/mentions/arbiter.ts` 的顺序展示。宿主未分组时，用 `sources/files.ts` 给出的 `dirty`、`recent` 和普通目录项区分「已修改」「最近打开」「项目目录」。只显示有内容的组。无最近记录不得补示例。分组标题不能成为候选，也不能改变行号和回填目标。未锁定分类时，当前显示的纯文件列表点亮文件图标。第一次 `Tab` 仍由宿主锁定文件分类，第二次转到模型。混排、非空查询与宿主给出的组名不重分组。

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

M2.2 的实际绘制以输入法预编辑、只读或卸载编辑权限的第一帧为界。该帧不得残留可见候选或灰字，普通关闭保留既有过渡。复验同时检查点击目标、绘制矩形和草稿。

### M2.3 至 M2.7 原生输入与阅读契约

- R8 的麦克风入口只说明语音输入状态，点击不请求权限、录音、改草稿或发消息。主输入和侧问各自显示提示，退出焦点后关闭。输入内宽不超过 335 px 时隐藏。锁定版 `modes/interactive/frame.tsx` 在启用听写时挂载 `omp.composer.dictation`，`dictation.toggle` 会真正启动或停止录音，M2 不发送该动作。设备和音频验收属于 M8.3。
- 阅读页签从窗口顶边开始，为原生系统按钮留出宽度，覆盖时正文不重排。打开外链前完整显示目标地址和确认操作，确认层不透出背后的页面。切换键鼠入口不能改变同一目标的确认内容。
- 普通消息使用 14 px 字号和 1.46 倍行高。行滚动与翻页重叠量按同一行高计算。表格占满当前正文列，块级公式居中。欢迎目标行高 42 px，输入框顶边紧接目标行底边。

视觉与尺寸按 [R8 定稿](m2-ui-decisions.md)。下表是复验条件，不是验收结论。M2.2 与其余切片有冲突时以 R8 为准。R2 的引用、预测等未冲突要求继续适用。灰字与实字共用字形、宽度、行高和滚动容器，采纳只改字色。

输入 `/` 时，面板在输入框上方 4 px 水平居中，宽度不超过输入框和 680 px。面板上下各留 6 px，左留 6 px、右留 7 px，均含边框。候选每行 32 px，最多 10 行。单行草稿与充足候选下，1440 × 880 的面板为 680 × 332，500 × 620 为 480 × 332。实际空间不足时在面板内滚动，不能盖住输入框或抢走焦点。键盘移到第 11 条时显示完整选中行，滚轮不改选择。`Tab` 只插入，`Esc` 取消保留草稿。清单、可用性与动作来自 OMP 的挂载控件，Rune 只负责排版、焦点和本窗滚动。旧稿的 28 px 行高与宽窗 13 条不再作为通过条件。

指令面板深色外边使用主题边线，浅色使用 15% 黑色。选中行遇到指针时用 5% 前景色替换选中底色，内描边为 22% 前景色。按下时恢复选中底色。移出后按当前选中行绘制。图标随挂载的命令标识，不随行号。`goal` 显示图钉，`plan-review` 显示清单。分别对照指针在面板外、悬停选中行和移出后的画面。不能为对齐示例改变宿主清单、执行顺序、禁用状态或草稿。

主输入和侧问输入共享 R8 的 24 px 圆角、光边和两层投影。正文使用 Geist，中文回退到 Microsoft YaHei UI，等宽文本使用 Ioskeley Mono。光标沿用主题强调色，键盘焦点用中性的内描边。按下不改变布局或命中范围。减少动态效果时直接呈现终态。焦点、草稿、附件、投递状态和审批归属不变。不为匹配画面填充虚构的模型、用量、会话或未接通的操作。

主输入和侧问的发送与停止按钮直径 32 px，图标为 15 px。停止图标用圆角方形描边。悬停时整个按钮亮度为 108%，按下缩至 96%，两者均按 `ease` 过渡 120 ms。减动效时，悬停、按下、移出和释放后的第一帧必须同时呈现最终亮度与尺寸。键盘焦点为 1.5 px 中性内描边。禁用时透明度为 74%，饱和度为 76%，不响应悬停、按下或提交。移出再释放不得触发动作。保留输入法合成、停止目标与原有焦点归属。

Windows 主窗、副窗和同输入回放使用相同的 DirectWrite 字形栅格。对照 100% 和 150% 缩放下的中文标题、正文、数字和输入光标。玻璃外框宽 1 px，反光线紧贴外框内侧，不能覆盖外框，不占布局空间，不参与点击或焦点遍历。主题和背景切换不得改变这些边界。

新会话显示工作位置时，工作位置栏和输入框共用半径 26 px 的外层玻璃。玻璃从位置栏顶边开始，比输入框的左、右、下边各多出 5 px，窄窗为 4 px。随原生布局伸缩，不接收点击，不挤占输入区。进入候选列表后，位置栏和外层玻璃一起隐藏。

**模型入口。** 主输入框只在宿主 `pictures` 明确为真时显示 12 px 的图片能力图标。它位于模型名与下拉箭头之间，输入区内宽不超过 390 px 时随箭头隐藏。切换模型后同步更新，不从附件、文件名或上一个模型推断。思考档位只读当前挂载的 `omp.composer.model.effort`，图标为 15 px。最大档显示火焰，持续档显示循环，其他已知档位显示思考图标。内宽不超过 335 px 时隐藏档位。没有速度读数时不留额外间距。上下文用量按实际比例在半径 7.7 px 的圆环上显示。缩窄和还原不选模型、不提交草稿。

**图片与粘贴提示。** 草稿从上到下依次显示附件、正文、图片兼容性提示、操作栏。图片提示在正文下方留出 4 px 间距，换行不能遮挡操作栏。已有两张图和一个文件时切到不支持图片的模型，弹窗默认聚焦「保留草稿」。关闭弹窗后正文和附件顺序不变，移除最后一张图片后撤下提示，不能提前发送。宽窄窗分别核对附件、输入区、提示和按钮。

文件卡按「编号 · 行数 · 大小」显示文本附件。工作区只在明确选择后读取该项，系统导入复用已校验的字节。`files-result` 仅为文本附加 `lines` 数值，不回传正文。空文件为 0 行，末尾换行不虚增一行。图片仍显示尺寸。系统选文件返回时，若正文与插入点未变，继续输入应落在最后一个编号后。用户另选了位置或文字时不得抢回光标，切根后旧回执失效。

打开、取消和确认 Windows 文件选择框不能在安装目录或工作区新建文件或空目录。启动器给窗口单独设置临时写入位置，供输入法和驱动展开系统路径，不向窗口传递宿主凭据。用中文输入法聚焦编辑框，再取消一次文件框、混选两张图片、损坏的图片和文本文件。退出后比对两个目录的完整条目和文件摘要。

按 `Ctrl+-` 撤销尾文时保留编号和卡片。再撤销编号、清空草稿或删掉含编号的区间时，同次编辑即移除对应卡片和选择授权，不等待下一次键入。其他附件保持原编号。重做只能恢复已撤销的编号文字，不能恢复附件权限或显示可用的文件图标。重新选择同一文件产生新编号。上述编辑不触发发送。

附件行可水平滚动，单个文件、图片或文本胶囊不拉伸填满整行。侧问的移除按钮只覆盖附件本身，不占用右侧空白。`Ctrl+C` 只复制选区，不再清空正文附件或触发退出；通过 `Ctrl+A` + `Backspace` / `Ctrl+K` / `Ctrl+U` 移除最后一枚正文附件时不触发退出。

保护卡的 1 px 边框计入布局。是否弹卡以及显示哪些首尾字符，均由锁定 OMP 的 `detectPastedSecrets` 和 `secretEnds` 决定。R8 冻结 HTML 演示串（`sampleSecret`）的第二段不符合 `secrets/patterns.ts` 的 JWT 规则，记为夹具缺陷。M2.3 验收以系统 `Ctrl+V` 粘贴首尾相同、等长且符合该格式的合成 JWT 对照为通过判据，验证临时保护、命名和按原文粘贴；原演示串仅记录夹具差异，不放宽真实检测正则，也不作为阻塞项。两组都不得提交消息，且不能以键入代替粘贴。

标题栏山形按钮单击切换本窗的风景和纯底，右键打开探索。设置里的「潮汐大道」也可用键盘进入探索。退出探索恢复切换前的背景。默认保留 `dev` 动态场景，风景上方使用 R8 全窗遮罩，普通会话和欢迎页不另加局部遮罩。关闭风景后海港不响应指针，欢迎页保留 π。切换背景、主题与抽屉均不改变草稿，不向 OMP 发送消息。窄窗以窗口宽度不超过 600 px 判定，不随抽屉挤压后的正文宽度变化。

宽窗展开左栏时，左栏背景从窗顶连续铺到窗底。顶部 44 px 放导航，底部 30 px 留给用量与内存。主标题从左栏右缘开始。打开并排侧问后，主标题到侧问左缘结束，侧问页签占右侧标题区。收起左栏后导航回到主标题左端。窄窗左栏仍覆盖正文，不挤动输入框。底栏宽度随实际用量和内存文字变化，不占用右侧空白。拖动分隔线、用键盘调宽、收放和还原均保留当前会话与草稿，不发送消息。

**窄窗标题栏。** 窗宽不超过 600 px 时，欢迎页和对话左侧 78 px 只放首页和搜索，右侧保留概览、抽屉和主题。最大化或还原与关闭各占 32 px。标题不再与第二个搜索按钮、链接提示或风景开关争空间。侧问覆盖时让出左侧给页签。窗口超过 600 px 后恢复常规按钮。条件只看窗宽，不看正文宽度。

窄窗用左上角搜索里的「切换左侧栏」「切换风景背景」「最小化窗口」操作本窗，探索背景仍保留独立窗控。在对话中可选「搜索当前对话」，有链接时还可选「查看链接」。复用 `Alt+/` 和 `Alt+O` 的原生处理器，退出时恢复编辑器和原选区。保留 `Ctrl+B` 和 `Ctrl+K` 的输入框优先级。分别用 600、601 px 和侧问覆盖复测，不能换会话、改草稿、丢选区或发消息。

覆盖式左栏打开时由左栏持有键盘焦点，不能继续向被遮挡的编辑器输入。没有子菜单时，按一次 `Esc` 或点击遮罩收回左栏。仍可编辑时回到原草稿，保留选区。行菜单打开时先关闭行菜单。沿用 `dev` 的窄窗显隐规则，关闭后的第一帧就看不到左栏和遮罩，指针可直接操作原位置。宽窗仍按原有宽度过渡。

缩窗跨过 850 px 时，第一帧按新宽度隐藏常驻栏，不打开覆盖栏。标题、窗控、正文和输入区使用同一个客户区尺寸。放宽至 851 px 及以上时恢复常驻栏。窗口在同一侧调整大小不能重置手动开关或拖动选定的栏宽。分别在 100% 和 150% 下从 1440 × 880 缩到 450 × 620，再跨 850/851 和 600/601 px，核对第一帧的显示与点击区域。不得改变草稿、选区、队列或触发投递。

**视觉还原按 AGENTS.md 逐项核对，不设主观百分比目标。** 按切片和状态分别对照布局、层级、尺寸、间距、控件、文字、材质和交互。保留可复查的原图和逐项结论，说明实际核对的范围和未覆盖项。无需逐像素 RGBA 相同；仅由渲染引擎造成且不影响观感和操作的微小差异（如正常缩放下的字形栅格、亚像素取整和渐变色差），记录后即可通过该项，不再反复微调。不能用大块空白、不同状态的均值或几何命中率代替还原度。缺少控件、叠字、遮挡正文、键鼠误触和失焦须单独修复。内容来源不同只能核对可比区域。未核对的状态记待验。离屏结果不能代替真机窗口和动态交互证据。

逐像素诊断保留独立结果。以相同数据、主题、动效状态、客户区尺寸和缩放的原图为一组。用 `py -3 -X utf8 scripts/prove_m2_pixels.py 设计.png 原生.png 新证据目录` 比较全部 RGBA 通道，该工具默认仅作诊断（同尺寸退出码 `0`，尺寸不同退出码 `2`；显式加 `--strict-identical` 时有像素差退出码 `1`）。`result.json` 保存原图路径、摘要和差异范围，`diff.png` 的亮度是该像素的最大通道差，仅用于定位差异，不作为 RGBA 零差异门禁。

- 粘贴保护弹窗打开时，在原插入点以锁图标和「待保护的密钥」展示待处理片段，只显示前后文，不展示未确认的原文。标记高 20 px，锁图标 15 px，间隔 4 px，文字 13 px，两侧各有 3 px 内边距和 1 px 外边距。标记整体换行，点击回到密钥名称。标记不写入草稿、撤销栈、历史或模型。确认与 `Esc` 仍由原挂载操作处理。切到不支持图片的模型时，默认焦点位于「保留草稿」，焦点边框清楚可辨，不能提交或移除附件。
- 离开末尾超过 5 px 时，正文右下角显示 28 px 圆形向下箭头，右边距 20 px，底边距 3 px。悬停上移 1 px，按下缩至 94%，过渡 140 ms。减动效直接到终态。键盘和读屏名称保留「回到底部」。点击后恢复跟随末尾，不能清除草稿或发请求。正文代码卡保留原宽度和底色，卡内横向视口避开箭头及外扩 4 px 的焦点框。用 Rune `Markdown::code_frame` 保留原生语法、选择、复制和横向滚动。预留宽度只取决于列边距，显隐箭头时不改变换行、列宽或水平位置。
- 用量面板的「刷新」在概览、明细两页都可用。重读当前宿主的本地记录，成功后注明读取时间，不是供应商额度的更新时间。窄窗把读取状态移到下一行。只读、审批或读取中不可提交。复用 `binding` 的 `desktop: true` 查询和 `desktop-status.ts` 的 `statusSnapshot`，只取 `status`。不联网，不重挂表面，不写会话，不改变草稿、焦点、当前页或排队次序。查询失败保留上次数据，明确提示。失效的绑定和已关闭面板的回执不能更新新面板。
- 侧问问题右下角，复制按钮左侧显示本轮创建时间，11 px 等宽数字，两侧各留 4 px，与按钮间隔 2 px。`BtwController.desktopSnapshot()` 的 `turns[].createdAt` 是 Unix 毫秒，按该时刻的系统时区显示 `HH:mm`。重开不取当前时间，缺值不显示。回答、复制的正文和注入内容不带时间。
- 历史链接区按实际高度排在标题和正文之间，仍用 74% 的标题底色。`Alt+O` 打开时先给可见链接分配字母，历史列表也显示键帽。视口缩小或滚动时，键帽随原链接移动，不重排字母。按键和点击都要核对原会话、所在行和链接内容。链接替换后旧字母不能打开新地址。关闭后还原滚动位置、焦点和选区。阅读抽屉仍覆盖正文，不改正文宽度。
- 打开会话搜索或链接提示时，搜索和链接入口从标题栏移到「会话记录」栏。栏高 44 px，内容宽度最多 868 px。工作区不超过 450 px 时隐藏消息数和键帽，保留两个文字按钮。消息数取已加载的用户消息与助手回复，工具、状态和同一次回复的分段不另计。新回复由 OMP 推送，不提供离线稿中模拟来信的按钮。点击历史链接区上方的「搜索」要收起链接提示，取消搜索仍回到原入口。
- 搜索结果仅加粗摘录中的命中文字。正文命中和同名资料、会话、快捷操作分别列出。进入正文后，原栏原位换成命中导航，不覆盖第一条消息。计数和前后跳转只使用当前组的可定位结果，按键和鼠标一致。一个命中和一个同名链接显示 `1 / 1`，不能打开链接或发请求。`Ctrl+Enter` 留在命中处，重新搜索再取消仍停在这里。点「回到底部」退出命中导航并恢复跟随，不能还原搜索前的旧位置。所有位置及命中范围由当前窗口保存，草稿、选区和历史不变。
- 搜索的「操作」范围内，有可访问的会话链接时可查看历史链接；有仍属于当前窗口和会话的已读页签时可重新打开文档预览。复用 `Alt+O` 和阅读抽屉的原有检查与回调，不请求外部地址，不借用其他会话的页签。
- 并排侧问时按主栏剩余宽度安排项目名、标题和工具。空间不足时优先显示会话标题，不得出现半个字或孤立的分隔符。除去导航后，主栏不超过 355 px 时把模型角色、代理和风景操作留在全局搜索中。详情与阅读抽屉互斥，不摆放失效的链接按钮。
- 侧问编辑区按自身宽度显示 `BtwController` 提供的独立侧问模型（或跟随主会话模型）和独立权限（`只读工具` / `无工具`），以及当前会话上下文。显示真实会话速率时注明来源。没有用量就只画底环。侧问只读工具与主线审批分开。OMP `2b3d554` 已补齐独立模型/权限（`settings.prefs`，非 `.json`）与删除历史主题（含 `.json`/`.title`/`.aside` 及 CAS 校验，运行中拒绝删除）；均不修改主会话模型、权限或历史。

| 输入 | 原生入口、状态归属与缺口 | 预期与禁止副作用 | 验证方法 |
| --- | --- | --- | --- |
| 主对话、欢迎页和侧问输入 1、2、12、13 行，拖窄窗口后删字、发送 | Rune 的 `TextEdit` 和 `auto_grow` 各自持有选区和滚动。原来的 7 行上限和固定短窗高度不符合定稿 | 单行 26 px，续行 22 px，最高 264 px，短窗先留操作区。上翻保留顶部，贴底跟随，框内滚动不翻正文 | 手动换行和自然折行分别量编辑框和末行位置，交替编辑两个草稿，再核对提交原文 |
| M2.3 粘贴、原样粘贴、拖入及移除 | 锁定版 `InputController`、`composer.tsx` 与 `secret-paste-prompt.tsx` 处理粘贴、原子及保护。文件选择须经桌面核验，挂载编辑器走绑定的 TSP，不能只把路径拼到正文尾部 | 加号菜单的粘贴与普通快捷键走同一保护，原样粘贴仅按明确快捷键触发。回调须仍属当前草稿及选区。文件和文本胶囊共用序号，保留前后文和附件顺序。不足 100 行且不超过 `PASTE_MAX_CHARS = 1000` 字符时保留原文；100 至 999 行或超过 1000 字符时折为胶囊；满 1000 行转为 `local://`。末尾换行不额外计行（与 `attachments.rs` 一致）。密钥确认前不写历史。单图上限 20 MiB。非视觉模型不丢图、不发出。挂载编辑器以桥接核验后的原始发送内容确定文件，不能从胶囊展开结果取得文件权限。`InputController` 在直接提交、显式排队和忙时追加前按原位装入图文快照。由 OMP 原生消息、队列与历史持有。桥接只在核验至宿主接纳期间锁住源文件，完成接纳、拒绝或失权即解除。已入队的文件可改名、替换，草稿重建或重排不得二次读取。结果未知时不得将文件名当作可重发草稿 | 逐项比较插入、回填、移除、重建和实际请求的内容摘要；测试改名替换、解码失败、取消和失权 |
| M2.4 追加、回写、思考、诊断、图文、用量及连接详情 | TSP 挂载树提供原始块，Rune 负责排版。`request-line.tsx` 与 `display.requestStatusDelaySeconds` 决定显示时机。用量归 OMP，内存取桌面进程样本 | 不重复追加、不裁切原文，不用估计值补齐缺失数据。`Ctrl+T` 只切换思考，`Alt+L` 只重绘。未确认不联网 | 对照最终历史、重挂前后摘要、默认 59 和 60 秒与自定义延迟、空用量和错误详情 |
| M2.3、M2.4 入队后改原件、编辑待发消息，再对照已发气泡与诊断 | OMP 接纳时保存 `richText`、图片和文本，输入框与 `UserMessage` 共用桌面符号。`RequestLine` 只本地化桌面可见报告 | 气泡显示「图片 #1」「粘贴 #1」，不显示终端私用字形。编号以类型为界。等待行和回复结算后的连接记录都用简体中文，保留模型名、请求标识、耗时与错误原文。不得改写 TUI、重读原件、在等待超时后自行重试 | 保留原窗口反例。替换两份文件后就地编辑，比较模型和历史的字节。对照真机气泡、诊断复制内容、默认和定制阈值前后一秒的帧 |
| M2.3 Windows 加号的「选择文件」和「添加文件」 | 前者用 `App::on_window` 提供的原窗打开 `GetOpenFileNameW` 多选，不向当前前台索取句柄，后者列出工作区项。锁定版 Rune 的整套 `native-file-dialog` 还会启用发布禁止的 `memory-inspect`，单启子模块则缺少运行时钩子。两入口复用 Rune 原生文件接纳路径 | 取消不改草稿、队列或历史。结果交回原窗时检查仍是同一原生窗口、未隐藏或最小化、编辑器、表面和输入授权，文件仍须逐个核验。选择器遮挡原窗不算隐藏。不加到最近使用，不修改工作目录 | 从实际发行包点开文件框，先取消再选指定图片，复验混排发送。分别审查缺少、具备系统文件框的 PE。Rune 支持单独启用后收回 Win32 适配 |
| M2.5 翻页、选择、`Alt+/`、`Alt+O` 和阅读抽屉 | Rune 保留消息定位、选区和阅读位置。`get_messages_page` 是未挂载历史的查询入口。原有首个字符串匹配不能表示全部命中 | 输入框有草稿时，翻页和 Ctrl+Home、Ctrl+End 只移动编辑光标。空稿或正文焦点才导航消息。旧查询不可覆盖新结果，Esc 还原，Ctrl+Enter 保留位置。抽屉不改变正文宽度。无 `/open` 和 `/copy` 选择器，不向外链传入本地能力 | 万条消息流式更新时核对锚点、命中、剪贴板摘要、回底与外链取消零访问 |
| M2.6 忙时提交、引导、切换、编辑、撤回、停止、重试和用量 | `AgentSession` 持有队列、附件和投递顺序。原 `remove_queued_message` 和 `promote_queued_message` 不能以同文区分目标。同宿主按稳定 ID 操作原队列。`requests.live.restart()` 处理在途重试 | 两条同文只改指定项。生成中可选图、拖图、粘贴图片。核验中、图片不可发送或粘贴待确认时不能提交半份草稿。停止仍是单独操作。重建不丢图。`F5` 和 `Alt+R` 一次生效。`/usage` 不排队、不打断，禁止用新一轮发送模拟重试。调度到真正发起间失权时保留失败轮，后续仅按新授权显式重试 | 挂起回环，发两条同文及图片，变更顺序、重建再放行。对照原队列、请求、自动重试和取消后的历史 |
| M2.7 `/btw`、`?`、旁支、便笺、追问、注入、转分支 | 复用 `BtwController` 和 `btw-history`。同根宿主拥有主题、回答和注入记录。Rune 仅按主题保存未提交草稿、选区、弹层与阅读位置 | 详情与概览互斥。宿主逐一核对动作、主题和轮次。停止、重试、转分支都不得注入主线。侧问抽屉只读取桌面已核验的附件，沿用 `generateFileMentionMessages`，正文和图片快照仅随该轮侧问保存、追问和重试。侧问输入框经 `op: "side"` 的 `paste` 动作和隔离的 `DesktopPaste`（与主输入共享 `dock::paste`）复用同样的文本胶囊、`local://` 与密钥保护规则，编号、悬停与草稿状态均不与主输入串扰。用户手写的同名引用不能授权读取。停止侧问不打断主回复。重试替换原失败轮次，保留创建时间、附件与较早轮次，不保留旧错误。重试后概览与重开仍可访问同一主题。取消注入主历史不变，确认及重开后只增加一次 | 同时运行主侧请求，交替切换主题，比较取消、确认和重开前后的根、主题、请求及日志 |

**定向操作。** 当前挂载控件仍由 TSP 调用原回调。独立查询和队列、侧问的定向操作走同一 `rpc.ts` 私有管道。窗口捕获输入时的根、窗口、宿主、授权代次、审批和表面。Rust 只转发具体操作，OMP 在真正调用前按 `accepts` 复核，异步准备后再核对。不可把审批中的输入改投定向操作。仅原授权的成功回执可以消费对应原稿。超时或断线保留新稿，重读宿主记录，不自动重发。

### M2 R8 本版复验

[OMP 3057c1a6](https://github.com/Wuhu-dsm/oh-my-pi/commit/3057c1a60c0e5e4b3c41f4fbb4dbc1629cc5ae26) 已从 `2447d2b9` 快进到 Fork 的 `omp-bot` 分支，当前 `2.0`（`8873e8c`）进一步锁定已推送的 [OMP 6cdb7ad](https://github.com/Wuhu-dsm/oh-my-pi/commit/6cdb7ad5c6f1e2ddc15e94874391abae945fcbd5)（`dead2c8` 合入桌面架构重构并对齐 `p.omp` 与多路复用 RPC）。下方第 18 版所列仅本地、未发布问题已由 `3057c1a6` 解决。证据在 `D:/Codex/outputs/omp-m2-pixel/logs` 的 `push-before.ref`、`push-confirmed.ref`、`published19.log`、`posix19.log`。发布不代表整窗像素一致或 M2 放行。

**纯底与风景。** 玻璃层在纯底只做模糊，在风景开启时再应用 112% 饱和度。输入框、待发卡片、侧问、命令面板、附件和正文图表均随本窗切换。风景开关不改变草稿、焦点、滚动位置、会话或模型。用相同问答、相同待发原文对照 1440 × 880 与 500 × 620 的两套主题。分别核对纯底和风景，不用一种结果代替另一种。

**M2.6 待发卡片。** 标题栏高 28 px，标题、数量和投递说明的行盒分别高 18、16、19 px，垂直居中。用 100% 和 150% 缩放分别核对说明文字的实际基线。卡片宽度不超过 430 px 时说明行盒高 16 px。收起后整卡高 40 px。首图按原比例覆盖 27 × 27 px，圆角 5 px，水平居中，竖向溢出部分的 36% 从上方裁掉，上述裁剪和圆角行为以目视核对为准，不要求跨引擎亚像素光栅逐像素一致。`AgentSession` 持有接纳时的图片和投递顺序。Rune 只绘制同宿主 `queueSnapshot` 随稳定 ID 提供的预览，不重读原件。当前 `desktopQueuePreview` 最长边为 24 px，放大清晰度与实际投递字节分开判断，不能据此要求与原图逐像素采样一致。

用鼠标或 `Shift+Tab` 聚焦待发标题。宽或高只改 1 px、跨过侧栏断点、缩至 500 × 620 再还原时，仍挂载的控件保持键盘焦点。标题上按空格或 `Enter` 只切换一次收起状态，按住不重复。不得打开用量面板、移走草稿选区、改队列顺序或提前发送。焦点由 Rune 维护，不在窗口重排后重新指定。

挂起首轮回环，依次提交两条同文和定稿第三条图文。收起、展开、重挂窗口并改名原图，请求数须保持 1，草稿和附件栏为空。放行后按顺序逐条投递，共 4 次请求和 4 条用户历史。仅末条带图。按历史引用取回的字节、末次模型收到的字节和定稿原图须相同。逐项对照两套主题、两种背景、宽窄窗的标题、图片、正文和整卡。缩略图清晰度与实际投递的文件字节分开判断。

#### 第 58 版候选（`cbb94cd`，当前唯一闭环表）

**未放行（草稿见 [M2 放行记录](releases/M2.md)）。** 本轮在 `c7c56ed` 上合入 `cf7f5d4`（M2.7 删除历史主题、独立侧问模型/权限与 OMP `2b3d554`；独立 `--harness` 前台测试窗口构建，保持生产 `--features native` 洁净）与 `cbb94cd`（`Menu::Attach` 宽至 `244 px`、`Popup::External` 补 `plain_enter` 回车触发、`prove_desktop.py` `foreground_input` 补 `sys.path`）；合入提交 `753e9cd` 同时保留无关文档提交 `c177bd6`（`docs/2.0/outlook/multi-gateway.md` 等）。以下路径相对 `D:/Codex/outputs/omp-m2-final-r5/`（G5 缺损弹窗与主前台截图位于 `omp-m2-final-r4/foreground-native/`，最终 `cbb94cd` 的 `extras/` 与 `foreground-f06-f08/` 位于 `r5`），另附 `omp-room-proof/`。`M2.1` 与 `M2.2` 的唯一 7 列闭环记录分别见上文「M2.1 离屏逐键对照」与「M2.2 切片复验」。下表为 `M2.3` 至 `M2.7` 当前唯一 7 列记录。

| 切片 | 遗留技术债 | 剩余问题 | 原输入、处置和同路径复验 | dev 对照 | Rune 实景 | 交互与动效 |
| --- | --- | --- | --- | --- | --- | --- |
| M2.3 | 冻结 R8 HTML 样例 `sampleSecret` 第二段不符合 JWT 规则（夹具缺陷） | 真实 OS 拖入、合法合成 JWT `Ctrl+V`、真实模型及悬停/减动效全态待复核 | `cbb94cd` 修复附件菜单宽 `244 px`；`logs/m2-combined.log`、`logs/m2-attachments.log`、`logs/prove_messages.log` 通过；`foreground-native/extras/fg-m23-os-file-dialog.png` 实测 `#32770` 打开于隔离 `workspace/` | `dev` 输入区与 R8 上方附件、原位标签 | `r5/foreground-native/extras/fg-m23-attach-menu.png`、`fg-m23-os-file-dialog.png`（真机 DX12，无溢出） | 离屏撤销/清空/非视觉拦截与真机 `#32770` 已验 |
| M2.4 | `m2-perf-v2` 尚无提权自动采集器；本机万条消息 `settle_15s` UI 私有工作集中位数 `629.98 MiB`（高于 G4 `P06` `200 MiB` 预算） | 正式物理显示器提权 ETW（P04/P05/P06/P08）、`P06` 内存排查与真实模型待处理 | `cbb94cd` 通过 `logs/m2-rich.log`、`logs/prove_messages_rich_wait.log`；`local-perf/report.json` 记录非 ETW 诊断 | `dev` 消息、底栏与 R8 上下文面板 | `r4/foreground-native/prod/fg-m24-rich-dark.png`、`r5/foreground-native/extras/fg-chat-light.png`（真机 DX12） | 深浅主题、表格/代码/公式/诊断已验；`P06` 待优化 |
| M2.5 | `shell.rs:877-879` 保留 `Anim::INSTANT` 修复；`cbb94cd` 为 `Popup::External` 补齐 `plain_enter` | 非手势弹窗与跨站点外链真机全态待人工复核 | `cbb94cd` 通过 `m2-cases/reading/reading/verified.json`（`m2-reading.log` 无 stdout，底层 `calls=3`/`messages=6`/14 PNG）、`logs/rune-unit-{native,snapshot}.log`（`38/38`、`140/140` 另 `7 ignored`）、`logs/verify-replay.log`、`logs/window-test.log`；`logs/foreground-extras.log` 实证 `after_enter=True`、退出 `wv_leftover_procs=0`、`wv_leftover_dirs=[]`、`ws_ok=True` | `dev` 阅读区与 R8 居中查找、右侧覆盖抽屉 | `r4/foreground-native/prod/{fg-m25-search-dark,fg-m25-link-hints,fg-m25-external-confirm}.png`、`r5/foreground-native/extras/fg-m25-webview2-composite.png`（真机渲染 `example.com`） | 确认前不加载 DLL；确认后按需加载且退出零残留 |
| M2.6 | `desktopQueuePreview` 按用户裁决维持 `24 px` 原始 RGBA hex（展示框 `27×27 px`） | 跨窗口全套冲突顺序、标题焦点保持与设计动效真机全态待人工复核 | `cbb94cd` 通过 `logs/m2-combined.log`、`logs/m2-delivery.log` | `dev` 消息输入与 R8 队列行 | `r4/foreground-native/prod/fg-m26-queue-streaming.png`、`r5/foreground-native/extras/fg-m26-usage-streaming.png`（真机 DX12） | 流式期间排队卡与 `/usage` 面板不打断输出 |
| M2.7 | 无（原缺口已按用户指令在 `M2.7` / OMP `2b3d554` 补齐：删除历史主题 + 独立模型/权限） | 真实模型抽检、全部折行与动效逐态及 G5 人工签收待完成 | `cbb94cd` 通过 `logs/m2-side.log`（17/17，含 `side-alt` 独立模型、`none` 无工具与详情/概览双入口删除）；`BtwHistoryStore` 单测与 `logs/g0.log`/`logs/g1.log` 通过 | `dev` 对话区与 R8 侧问概览和详情 | `r4/foreground-native/prod/{fg-m27-side-drawer,fg-narrow-dark}.png`（真机 DX12）；`r4/m2-side/side/window/{side-independent-settings,side-after-delete}.png`（离屏） | 独立模型/权限不改主线；删除取消零写入、确认不伤相邻主题与主历史 |

**`cbb94cd` 门禁实测摘要。** G0（WSL2 `logs/g0.log` 退出码 `0`；另跑 `check_coverage.py --upstream` `2b3d554` 一致）与 G1（`logs/g1.log`，`omp-room-proof/windows-dp93cb4n`）通过；`logs/desktop-cargo-test.log`、`logs/rune-unit-{native,snapshot}.log`（38/38 与 140/140 另 `7 ignored`）、`logs/prove-editor.log`、`logs/m22-m21-m1.log`、`logs/verify-replay.log`、`logs/window-test.log`、`logs/prove_messages{,_rich_wait}.log` 全通；前台 `F06/F08`（`logs/foreground-f06-f08.log`，独立 `native,test-harness` 窗口）通过，应用侧 240 Hz QPC（`<200 ms` / `<100 ms` 窗口过滤，不含全量长尾）：`present_interval`（`n=457`）p50 `4.17 ms` / p95 `12.50 ms` / p99 `29.17 ms` / max `95.83 ms`、`key_to_present`（`n=24`）p50 `7.96 ms` / p95 `20.21 ms` / p99 `184.73 ms` / max `184.73 ms`、`key_to_draw`（`n=27`）p50 `5.81 ms` / p95 `177.39 ms` / max `187.46 ms`（注：放宽至 `<500 ms` 时 `key_to_present n=27, p95=361.19 ms, max=483.46 ms`）。G5 候选包 `M2-cbb94cd-Windows-x64-candidate.zip`（SHA-256 `36c3964ca33c1af9e607bd61d6b6824b44d6538eba0859a8d1919d530e260b53`，`198,382,433` B，10/10 条目匹配）通过 `g5-clean/negative-check.json`（4/4 `exit=0`、`profile_writes={}`、`os_gpu_cache_files=6`、`app_changed=false`）及真机中文 `BundleError` 截图（`r4/foreground-native/g5/*.png`）、`g5-clean/runtime-dll-check.json`（`10/78` 模块零禁用前缀）。本机非 ETW W2 万条诊断（全量加载期 `n=511`：`omp-bot` `129.39–347.41 MiB`、`rune-window` `127.73–347.96 MiB`；`settle_15s` 中位数 `629.98 MiB` ≈ `omp-bot 320.02 + rune-window 309.96 MiB`，`t>=65s` 段 `omp-bot` 中位数 `328.93 MiB`）高于 `P06` `200 MiB` 预算；`PresentMon` 仍因非提权令牌退出码 `6`。

#### 第 57 版候选（`07cc614`，历史归档）

#### 第 30 版候选（历史归档）

**未放行。** 以下路径相对 `D:/Codex/outputs/omp-m2-pixel/`。`clean30/proof/` 来自解压后的 Windows 原生窗口，125% 缩放。`draw30` 和 `flat30` 是同一源码的离屏诊断，不是真机证据。各 `--case` 接在 `py -3 -X utf8 scripts/prove_m2.py <证据根目录>/check30 <空输出目录>` 后。

| 切片 | 操作与结果 | 遗留技术债 | 剩余问题 | 本版证据 |
| --- | --- | --- | --- | --- |
| M2.2 | 键鼠补全、七类引用、预测、切换档位通过。实际增减本地技能后重开，候选数依次为 1、2、1。未发请求或消息。 | 无 | 模型与动效尚未逐态匹配 R2 | `logs/composer30.log`、`logs/queries30.log`、`clean30/dynamic/actual.json`、`clean30/proof/slash-narrow.png` |
| M2.3 | `--case combined` 和 `--case attachments` 验证 99、100、999、1000 行边界。系统选择框同时选文本和截图，非视觉模型拒绝图片。取消后保留文本，退格同时移除正文标记和卡片。 | 适配已发布，无未发布改动 | 系统拖入、掩码和错误态尚未逐态匹配 | `logs/combined30.log`、`logs/attachments30.log`、`clean30/proof/add-local-pair.png`、`clean30/proof/remove-atom.png` |
| M2.4 | `--case rich` 验证 21,251 字节回复、流中两次重挂、表格、公式、图像、诊断和历史恢复。没有嵌入网页请求。 | 适配已发布，无未发布改动 | 资源、缩放和动效的同态对照不全 | `rich30/rich/verified.json`、`clean30/proof/context.png`、`clean30/proof/usage.png` |
| M2.5 | `--case reading` 验证预览、取消及恢复。万条消息整段复制 81,299 字节，正反向局部各 71,185 字节。均与冻结原文摘要相同。 | 历史状态：当时 WebView2 例外尚未统一（`9ca0410` 已接入并同步边界） | 历史状态：当时实时外链抽屉未接入 | `history30/reading.json`、`reading30/reading/verified.json`、`clean30/proof/search-result.png` |
| M2.6 | `--case delivery` 验证重试、暂停及恢复。生成中排队，折叠不提前发送。首轮结束只投递一次。 | 纯底饱和度已修正，反光边和字形仍有差异 | 同文案待发卡片存在跨引擎像素差（历史诊断记录，不要求零差异） | `logs/queue30.log`、`clean30/cards/delivery.json`、`clean30/proof/queue-closed.png` |
| M2.7 | `--case side` 及实机侧问、追问均未改变主线四条消息。500 px 时覆盖，1440 px 时恢复双栏。 | 适配已发布，无未发布改动 | 尚缺全部折行、动效和真实模型的逐态复验 | `logs/side30.log`、`clean30/narrow/verified.json`、`clean30/proof/narrow.png`、`clean30/proof/wide-side.png` |

**同文案历史诊断。** 第 27 版纯底浅色待发卡片内部为 `#f8eede`，R8 为 `#f8eedf`。第 30 版相同位置恢复为 `#f8eedf`。宽窄两种尺寸下各验单条、三条与折叠。六张纯底浅色卡片的差异像素从 303,369 降至 98,203，纯底深色从 73,067 降至 73,063。风景浅色保持 272,265，深色保持 221,724。四组各含 313,728 个像素。按现行 `AGENTS.md` 不要求跨引擎 RGBA 零差异，24 对差异仅保留作定位诊断。见 `material-27b/cards.csv`、`material-30/cards.csv` 和同目录的原图裁片与差异图。

**实机操作。** 一次排队期间连续切换两种宽度、两种主题和风景开关，八张原生截图见 `clean30/narrow/verified.json`。在 1440 × 880 欢迎页把鼠标从编辑区移到附件按钮。深浅色分别有 1,178 和 1,156 个像素发生变化。移出后均与原热区逐像素一致。按下另有变化，松开才打开菜单，Esc 关闭，零模型请求。见 `clean30/hover/verified.json` 和 `clean30/proof/direct-*.png`。减少动效的运行时检查见 `logs/rune-30.log`，不能代替真机逐态复核。

**G2 仍有差异。** 风景和纯底各比了 58 对同尺寸窗口。R8 的 88 对主输入框、编辑视口、操作栏、附件、权限、上下文、麦克风、发送按钮的位置和尺寸一致。8 对侧问抽屉的位置和尺寸一致。整窗 116 对都存在差异。`dev` 的欢迎页是动态旅馆镜头，R8 是静态港口。模型、目录、会话和实时用量也不同。`draw30-vs-locked/` 和 `flat30-vs-plain/` 保留原图摘要、逐像素差异图、`frames.csv` 与 `geometry.csv`。异源内容不作为同输入验收。

**G3、G4 待验。** 第 21 版的三次真实算术请求含重开通过，见 `logs/live21.log`。未追加真实请求。第 30 版 `demo-livediag30/outcome.json` 记录候选窗与光标同移 140 px、提前交付为零、双窗拦截 16 次失效输入。当时唯一活动输出是 GameViewer 虚拟适配器（144 Hz），`logs/foreground30.log` 的前置检查拒绝计入正式结果；`display-initial/windows-panel.png` 和 `clean30/dxgi.json` 记录显示路径及采集权限，Windows 拒绝开启跟踪。注：240 Hz、固定 60 Hz 锁定、关闭 VRR 与同步光学实拍要求已于 `d4806bd` / `ca7f70c` 移除；当前正式 G4 仍需实体显示器与 `m2-perf-v2` 证据（虚拟显示仅允许 `--allow-virtual-diagnostic` 诊断，不可作为正式 G4 放行依据）。两项 `quick` 不计分。

**G5 待验。** `M2-R8-30-Windows-x64-candidate.zip` 的 SHA-256 为 `d95e60fb8dabdf89cc77dd8d3d65fd1731f29e4b6ac09219017ccc8de47dd8c3`。本机解压后逐一核对十个文件。空工作目录首次发送、退出和重开续谈通过。宿主与插件各自缺失或损坏时只读，不写用户资料。见 `clean30/bundle.json`。本机自测不能代替独立复测和人工复核。

#### 第 18 版复验记录（历史归档，5 列）

本轮从 `2.0` 的 `3166b6f0` 开始。对照 `dev` 的 `10ffa857`、M2.2 的 R2 和 M2.3 至 M2.7 的 R8。定稿文件 SHA-256 为 `0a86dfbb5269625b94f868ed1a088aa7b331951250be17165aef2fc7098777d5`。历史记录提到的 `out/r8-baseline` 本机已清理，仅供追溯。

证据根目录为 `D:/Codex/outputs/omp-m2-r8`。`native18/omp-bot.exe` 是 Rune `295c17c7`、本地 OMP `3057c1a6` 的隔离候选包。`check18` 仅替换窗口程序供离屏复验。两个包各核对 9 项 SHA-256，25 份变更后的宿主源码逐字节匹配。`glass18` 是本版发行窗口的真实截图。与 `native17` 相比，窗口以外八个运行文件的摘要都没变。后缀 17 的宿主日志仅用于同一宿主，见 `evidence18/scope.txt`。所有会话只用隔离资料和回环模型。`evidence18/matrix.md` 标出每个编号的判定，`evidence18/cases.tsv` 列出命令、预期和结果。

下表的 `--case` 均接在 `py -3 -X utf8 scripts/prove_m2.py <证据根目录>/check18 <空输出目录>` 后。M2.2 按 R2 重跑 `scripts/prove_m22_queries.py` 和 `scripts/prove_m22_composer.py`。中文空格路径、候选过期和七类引用分别见 `queries18/result.json` 与 `composer18/result.json`。查询不发送，不增加用户历史。`glass18/commands.png` 记录 `/q` 的四条候选，`command-cancel.png` 记录 Esc 保留草稿。上一版的 `glass17/draft.png` 有英文 `/dump` 说明，首次取图时菜单还没出现。等候选出现后复核 95 条锁定命令、技能入口与 `init` 的中文说明。`/dump` 提示剪贴板和临时文件副作用，未执行。见 `evidence18/command-menu.json`。预测反馈另验宿主。未用这些结果代替所有缩放和减少动效的对照。

| 切片 | 历史遗留技术债 | 历史剩余问题 | 原输入、处置与复验 | 对照、实景与动效（历史归档） |
| --- | --- | --- | --- | --- |
| M2.3 | OMP 粘贴和文件接纳改动仅在本地 Fork（后续已发布于 `3057c1a6`） | 系统拖入、掩码和非视觉模型仍缺完整真机逐态对照 | `--case combined` 验 99、100、999、1000 行，依次为原文、两个胶囊和一份本地文件。`--case attachments` 验原样粘贴、混排、无效项、预览、模型限制及带图重建。胶囊中的引用原样发送，未读未选文件，见 `scope-capsule18/verified.json` | `dev` 输入区与 R8 上方附件、原位标签；`glass18/cancelled.png`、`busy-mixed.png`、`delivered.png`；离屏见 `surface18/window/paste-*.png`、`desk-attachments18/attachments/verified.json`。系统框取消保留草稿，多选不提交；悬停和减少动效待对照 |
| M2.4 | OMP 富内容和连接记录适配尚未发布（后续已发布于 `3057c1a6`） | 还缺全部资源与主题、缩放、动效的同态实测 | `--case rich` 处理 21,251 字节，流中两次重挂，只有一个请求，无 iframe 取数。`scripts/prove_messages.mts --rich-wait` 复核 59/60 秒、4/5 秒、恢复后消失、结算与图文标签，见 `evidence18/headers.tsv` | `dev` 消息、底栏与 R8 上下文面板；`glass18/no-data.png`、`diagnostic-open.png`、`usage.png`；离屏见 `desk-rich18/rich/verified.json`。请求详情可展开，`Ctrl+T` 与 `Alt+L` 的折叠序列另验 |
| M2.5 | 历史状态：[定稿](m2-ui-decisions.md)要求外链抽屉内嵌系统 WebView（后续已于 `9ca0410` 统一例外并接入） | 历史记录：当时未接入网页内嵌。当前仍待本版真机复验与多缩放/动效对照 | `--case reading` 预览、取消外部打开，不启动新进程。3 轮问答仍为 6 条记录，焦点、选区和草稿还原。见 `desk-read18/reading/verified.json`。万条历史另见 F04 | `dev` 阅读区与 R8 居中查找、右侧覆盖抽屉；`glass18/links.png`、`drawer.png`、`back.png`（本地来源预览，非网页）。取消未触发外部打开 |
| M2.6 | OMP 按行寻址和重试归属改动尚未发布（后续已发布于 `3057c1a6`） | 跨窗口全套冲突顺序与设计动效待同态复核 | `--case delivery` 前三次请求只含原问题，第四次才含后续，历史仅两个用户回合。原历史单测 `scripts/prove_m26_queue.test.mts`（依赖未安装的 `@oh-my-pi/omptype`，已移除）曾验同文异 ID 与重试逻辑，现行回归走 `prove_m26_delivery.py` | `dev` 消息输入与 R8 队列行；`glass18/queue.png`、`mode.png`、`row-edit.png`、`follow.png`、`delivered.png`。逐行切换和编辑不提前投递，独立重建另见 F07 |
| M2.7 | 侧问历史和重试的原生改动尚未发布（后续已发布于 `3057c1a6`） | 还缺完整窄窗、折行、动效和真实模型复核 | `--case side` 的 15 个场景覆盖独立草稿、只停侧问、取消、确认一次、历史重开、附件原件、重试保留主题、转分支与窄窗互斥。见 `desk-side18/side/result.json` | `dev` 对话区与 R8 侧问概览和详情；`glass18/side-result.png`、`side-draft.png`、`side-closed.png`；离屏行数边界见 `surface18/window/side-*.png`。关闭侧问后主历史四条未变 |

**系统文件框反例与复验。** 生成期间输入「下一项」，点击加号中的「选择文件」。`native13` 没有可用的系统入口。`native16` 能选中文件，但文件框挡住原窗时丢掉了有效回执。保持同一租约、原窗和文件重放，诊断副本记录返回两项，见 `evidence18/picker-before.log`。本版按原窗实际隐藏和最小化状态处理，不放宽换窗、失权和输入位置检查。取消后再选 `diagram.png` 和 `memo.txt`，编辑入队项并替换磁盘文件，放行前后请求从 1 变成 2，替换内容命中 0 次。`evidence18/win32-dialog18.log` 同时保留旧包被拒与新包通过的结果。

**专项复验。** 以下使用同一发行窗口程序和 3200 × 1440、144 Hz 显示。`glass18` 是完整客户端。`chat-screen18`、`demo-liveeighteen`、`queue-live18` 是独立桌面上的原生测试入口。`evidence18/W2-W3-content.json` 是原文摘要，`evidence18/window-replay.json` 是另行回放的画面摘要。两者均不替代真机操作。

| 编号 | 复验操作和预期 | 本版实测与证据 | 判定 |
| --- | --- | --- | --- |
| F04 | 用 `live_history.check_reading` 点击与回车查第 5000 条。跨屏选取，摘要须与原文一致 | 两次命中 y=250.825。整段 81,299 字节，正反向局部各 71,185 字节，三次摘要匹配。见 `chat-screen18/result.json`、`native/reading-search.png` | 本组通过 |
| F05 | 回到底部，按 W2 流式写入 1,800 次，核对末段和跟随，另验 W3 大资源 | 60 秒后第 1,901 帧跟随，末段 20,302 字节。原文对照另含 1,048,576 字节代码和 97,793 字节差异。见 `chat-screen18/native/tail-1800.png`、`desk-rich18/rich/verified.json`、`evidence18/W2-W3-content.json` | 本组通过，完整真机资源对照待验 |
| F06 | `live_native.edit` 取消与提交中文合成，选择表情、跨行，双窗移交后拒绝旧输入 | 候选框与光标均移动 140 像素。合成期间 0 请求，双窗拒绝 16 个失效输入。见 `demo-liveeighteen/outcome.json`、`native/input-32.png`、`dual/readonly.png`。历史记录：当时 `--foreground` 要求 240 Hz（已于 `ca7f70c` 移除），见 `evidence18/real-18.log` | 144 Hz 补充观测通过，正式入口待验 |
| F07 | `workflow_live.verify` 带图入队，生成中重建表面再放行 | 放行前 0 次。挂载路径改变，模型与历史各收到一份 138 字节图像。见 `queue-live18/workflows.json`、`native/queued.png`、`native/rebuilt.png`、`native/delivered.png` | 本组通过 |

**门禁与清理。** G0 的 `python3 scripts/m0/run.py --control` 在 POSIX 复现两项原版反例，六文件类型和八组运行通过。另验 Windows 29 项严格类型，见 `evidence18/posix17.log`、`types-17.log`。G1 分跑 `experiments/native-selection/prove.py --switch-control` 和 `--ownership`。三轮直传均误入新根。保护路径三轮分别验证丢回执、换窗与审批，另验预测反馈。见 `evidence18/ctrl17.log`、`owner-17.log`。M1 跑 `scripts/prove_desktop.py` 默认、`--startup` 和 `--recovery`，拒绝零写入，批准一次，失联不补发。M2.1 两端重放 11、38、16 步，最终各发一次，与用户记录一致。证据见 `desktop18`、`startup18`、`recovery18`、`editor18`、`extended18`、`conflict18`、`overlay18` 下的 `result.json`。

本轮遗留技术债是 25 个 OMP 文件的改动当时仍只在本地 Fork（后续已发布于 `3057c1a6`）。父仓库不锁定未推送的提交。验收索引只用于复验，不能代替 G0 的可复现发布。剩余问题包括表内差异和 G2、G3 的原生逐态、动效、动态入口与真实模型证据。F11 的发布窗口审查涵盖 69 个依赖项和 24 个 DLL 导入，未引入 Web 渲染。G4 的 `scripts/prove_m1_perf.py --quick` 仅作诊断，空闲与聊天的 UI 私有工作集中位数分别为 99.71 和 106.22 MiB。聊天短样本高于 100 MiB，不能据此放行。正式 P01 至 P03 配对以及 P04、P05、P06、P08 的实体显示器时序与资源样本仍缺（原 60 Hz 锁定、关闭 VRR 与光学对时要求已于 `d4806bd` / `ca7f70c` 移除），见 `evidence18/preflight.json`。G5 本机解压已验，仍缺独立复测和人工放行。本轮不合入 `2.0`。

**G5 本机解压复验。** `M2-R8-18-Windows-x64-candidate.zip` 只含清单和 9 个运行文件。SHA-256 为 `bf87fd8d73e7a4c33444e2fb332dfc20af25147084819905482f00f794701a0e`。解压到空目录，另用空工作目录。隔离用户资料，PATH 只含 Windows 系统目录。回环首轮问答结束后退出，重开原根不补发。第二问的请求中，第一问、第一答和第二问各出现一次。退出后共 4 条历史、2 次请求、0 个残留进程、0 个转译缓存文件。另在解压副本上分别移开和损坏宿主、原生插件。4 次均有中文只读提示，未启动宿主，未创建会话资料，未发出请求。原件复原后 10 份摘要仍匹配。证据见 `g5-clean18/proof/result.json` 和 `01-start.png` 至 `10-broken-plugin-after.png`。仅本机解压通过，不代替干净环境的独立复测和人工签收。

生产源码按 Rust 客户端、Rune、OMP 分别统计。排除脚本、纯测试文件、计量器、离屏适配、清单和锁文件，混合文件含内嵌测试。客户端 +1,154 / -248，Rune +13,053 / -829，Fork +1,985 / -227，合计 +16,192 / -1,304，净增 14,888。窗口只持有输入、焦点、阅读位置、待接纳内容和预览。宿主保有授权、队列、重试、原件与会话历史。上游升级时按调用点复核接口、鉴权与正文语义，原生覆盖后迁移调用方并移除对应桥接。临时诊断副本和 Linux 工具包已清理。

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
| `app.clear`、`app.exit` | 桌。OMP 原生 `app.clear` 为清空草稿（上键召回）及双击退出；桌面端按 2026-12-22 裁决将 `Ctrl+C` 覆盖为 `tui.input.copy`（见第 6 节），清空草稿改用 `Ctrl+A` + `Backspace`/`Delete` 或 `Ctrl+U`/`Ctrl+K`。退出可配置关闭确认或空稿 `Ctrl+D`，退出确认和写失败单验。不能用 `clear_context` 清输入框 |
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

1. **按入口区分**。采用[原交互宿主与 TSP](archive/19.8.2/tsp.md)时优先走原节点处理器。需要独立于已挂载界面的业务动作时再评估 RPC。在仅有 TUI 的菜单上，先评估直接调用对应 OMP 交互入口，让原回调继续持有业务状态。不要将整个交互分派器翻译到桌面。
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
