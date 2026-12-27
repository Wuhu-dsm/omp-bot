# 真机全流程 E2E 资产目录

每个里程碑复用一份 `<wave>_full_flow.json`，只覆盖分配给真窗的行为。轨道与凭据权限见 [QA Skill](../SKILL.md)。运行器 [ui_probe.ps1](../scripts/ui_probe.ps1) 载入 [inspect_socket.ps1](../scripts/inspect_socket.ps1)，后者通过 [preview_capture.ps1](../scripts/preview_capture.ps1) 定位正文链接、检查网页预览并采集截图。JSON 禁写凭据与个人路径。

- `-ExePath` 指向实际构建，`-FlowJson` 选择旅程。`-TempBase` 和 `-OutDir` 使用本次独立 D 盘目录。默认 `message` 模式，禁止抢占其他窗口。
- `-UseInspectSocket -LoopbackLlm -NoDotEnv` 运行确定性回环。正式包冒烟用独立的实模动作和 `-DefaultModel`，凭据参数按 Skill 选择。
- `assert_mtp_sql` 默认查全库健康，`check` 按 `baseline → restore → resume → reopen → new` 核对原 A 的身份、消息顺序、续问及独立新会话。`assert_sentinel` 核实拒绝无文件、允许恰好一行本次标记。计时上限用 `max_ms`，以语义条件等待替代长时间盲等。

## M2 完整流程

下方命令将旅程换为 [m2_full_flow.json](m2_full_flow.json)，指定独立的输出目录，保留默认的 `full`。M2 在独立临时项目中运行，只连接本机动态端口。探针只读核对 MTP 中由 Worker 上报的当前会话资源根，定位 `local://`，仅在该次隔离目录创建资源，不改写历史。

- `inspect_input.pick` 回答 Rune 待决的系统文件选择，`drop` 投放本轮指定资产。`inspect_find` 可检查 `expect_total`、`focused` 和 `height` 范围。思考展开与收起均用 `inspect_a11y.forbid_rule` 拦截可见标签与无障碍名不符。
- `inspect_snap.stable_key` 与 `inspect_find.stable` 要求目标的布局连续稳定 300 ms。`inspect_input.link` 在正文内按可见名唯一定位 `role=link`，确认链接在视口内后点击中心。
- `inspect_webview` 在本次主窗下核对子窗、隔离进程和临时目录。对 `local`、`session`、`online` 逐页检查标题、图片、样式与脚本加载完成后的可见文案。由 Windows UI Automation 连续三次确认同一子窗内容和位置稳定后，再以主窗 WebP 复核。仅外链页向回环服务发送就绪请求。关闭及退出后检查浏览器进程和临时预览目录均已释放。
- `inspect_photo` 在入队、重新展开和切回会话后检查第二行图片的 27×27 缩略图，允许 1 个逻辑像素的舍入误差。首行应无图，折叠和切出应隐藏。送达和重启后只读核对原始 PNG 的 MTP 正文与同一块 ID，等待可放大的图片完整进入正文视口、布局稳定且无错误占位，再对照 WebP 检查实际画面。
- `inspect_find.layout` 读取同一帧内的实际节点。`commands` 核对十条命令行高 32 px、左侧图标 15×15 px，语义图形对照 R8 和 WebP 逐项复查。`errors` 核对提示在上、有效图片和两枚编号失败胶囊按次序横排。逐项移除后保留原编号，一键清理后有效图片仍在。搜索依次检查标题、表格、代码和链接，可见文本与名称保留原大小写和字面符号，排除 Markdown 定界符、表格分隔行和链接目标。点击链接文字所在的结果，验证正文高亮和草稿。概览分别在有活动侧问和关闭后核对可用动作、数量及无额外开关。
- `inspect_photo` 的五图场景追加在 `restarted` 和首轮 SQL 核对之后。重开同一会话后添加五张不同的内置风景预览，待全部解码成功后再加入一张损坏图片。保留失败的第六项发送第九次请求，提问中不得带入其路径、文件名或占位。回环按实际图序逐张核对摘要，MTP 只读验证原会话、消息 ID、问答及五块 WebP 的原始字节。单图仍为 150×114。按实测节点中心移动指针，原位、悬停、移出三次均要求五图横排、3 px 间距、3∶4 外框不动，内图仅中图悬停时放大 1.075 倍，复原后点开第三张，按钮与方向键翻页并关闭还焦。每个状态的布局稳定至少 300 ms，最后再次执行 SQL、日志及退出检查。
- `assert_m2` 依次核对流式、文档、阅读、待发、送达、取消注入、确认注入和重建。慢流在指定检查点才放行，停止场景须由客户端主动断开。回环只记录场景、图片摘要与受控资源标记，不记录请求正文、原始图片或凭据。

[M2 规格](../../../../docs/manual-acceptance/m2.md)的每个真窗断言都使用独立的 `#检查点`。完整流程通过并清理后，`summary.json` 的 `cases` 才记录对应条目。`assert_m2` 的八个检查点还要匹配实际请求前缀、图片归属与落盘顺序。禁止用输入、截图或定时等待代替断言。

## M1 定向复验

同一 JSON 默认完整运行。可在下方命令加 `-Section recovery` 等参数。`part` 从该步生效至下一处声明，运行器按语义选择公共准备、依赖和清理。`checkpoint` 只挂在带预期的查找、有目标的等待、SQL、哨兵或进程清理断言上。截图、输入和延时不计。新增章节要同步 [qa_flow.py](../scripts/qa_flow.py) 和 `test_qa_sections`。

| `-Section` | 实际范围 |
| --- | --- |
| `full` | 执行全部步骤，包含与 L2.5 共用的五个检查点 |
| `recovery` | A 两轮、B、切回 A、两种审批及其历史、两次重启、原 A 追问、新建会话。跳过风景和中断 |
| `approval` | 双会话前置、拒绝和允许一次，退出后复查 |
| `conversation` | 两轮、窄窗、切换和流式停止 |
| `scenery` | 欢迎、主题、风景及含真实对话的视觉场景 |

每轮检查输出目录下的 `summary.json`，包含候选、轨道、所选范围、已完成步骤、检查点、首个失败动作、清理和截图。L3.5a 成功且清理通过后，`cases` 按[验收表](../../../../docs/manual-acceptance/m1.md)只列本节完整执行的断言。核对源码、规格、构建和流程摘要后再引用，正式包实模另验。已存在摘要时使用独立子目录。定向通过不能覆盖其他章节的失败。只有确定性回环会在失败时尝试导出诊断画面。

## 支持动作

- 通用 / L3.5b 包含 `launch`、`relaunch`、`wait_ms`、`resize`、`focus`、`unfocus`、`hover`、`click`、`scroll`、`key`、`type_text`、`capture_webp`、`assert_alive`、`assert_exited`、`close_graceful`、`verify_clean_exit`。
- L3.5a `--inspect-socket` 与后端断言包含 `inspect_hello`、`inspect_wait`、`inspect_action`、`inspect_input`、`inspect_find`、`inspect_a11y`、`inspect_resize`、`inspect_snap`、`assert_mtp_sql`、`assert_clean_logs`、`assert_sentinel`。
- M1.1-06～06b 在同一旅程覆盖原七景快捷键、四个游戏地标、暂停与失焦、纯风景、双栏长会话和巴黎跃落后的草稿恢复。`inspect_input.landmark` 取已确认原型的画面坐标，根据当前 `scenery-backdrop` 取景换算真实悬停和轻点位置，需关闭抽屉。`inspect_snap.egg_ms` 从最近一次 `inspect_wait` 确认 `scenery-egg-active` 后计时，采样连续动作。
- 调试版的 PNG 编码可能耗时数秒。连拍中间帧可用 `inspect_snap.queue=true` 经同一条 Rune 管道发出通知，末帧须保留常规等待。最终 WebP 转换会检查各帧文件是否成功写出。

```powershell
# L3.5a 完整回归。复验单条路径时加 -Section recovery 等参数
pwsh -NoProfile -File .agents/skills/omp-bot-ui-qa/scripts/ui_probe.ps1 `
  -ExePath target/debug/omp-app.exe `
  -FlowJson .agents/skills/omp-bot-ui-qa/e2e/m1_full_flow.json `
  -OutDir D:\tmp-qa\m1-review `
  -TempBase D:\tmp-qa `
  -UseInspectSocket `
  -LoopbackLlm -NoDotEnv
```
