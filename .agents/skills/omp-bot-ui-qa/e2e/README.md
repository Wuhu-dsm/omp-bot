# 真机全流程 E2E 资产目录

每个里程碑复用一份 `<wave>_full_flow.json`，只覆盖分配给真窗的行为。轨道与凭据权限见 [QA Skill](../SKILL.md)。运行器 [ui_probe.ps1](../scripts/ui_probe.ps1) 载入 [inspect_socket.ps1](../scripts/inspect_socket.ps1)。JSON 禁写凭据与个人路径。

- `-ExePath` 指向实际构建，`-FlowJson` 选择旅程。`-TempBase` 和 `-OutDir` 使用本次独立 D 盘目录。默认 `message` 模式，禁止抢占其他窗口。
- `-UseInspectSocket -LoopbackLlm -NoDotEnv` 运行确定性回环。正式包冒烟用独立的实模动作和 `-DefaultModel`，凭据参数按 Skill 选择。
- `assert_mtp_sql` 默认查全库健康，`check` 按 `baseline → restore → resume → reopen → new` 核对原 A 的身份、消息顺序、续问及独立新会话。`assert_sentinel` 核实拒绝无文件、允许恰好一行本次标记。计时上限用 `max_ms`，以语义条件等待替代长时间盲等。

## 定向复验

同一 JSON 默认完整运行。可在下方命令加 `-Section recovery` 等参数。`part` 从该步生效至下一处声明，运行器按语义选择公共准备、依赖和清理。`checkpoint` 只挂在对应断言上，执行成功后记录。新增章节要同步 [qa_flow.py](../scripts/qa_flow.py) 和 `test_qa_sections`。

| `-Section` | 实际范围 |
| --- | --- |
| `full` | 保留所有步骤及五个检查点 |
| `recovery` | A 两轮、B、切回 A、两种审批及其历史、两次重启、原 A 追问、新建会话。跳过风景和中断 |
| `approval` | 双会话前置、拒绝和允许一次，退出后复查 |
| `conversation` | 两轮、窄窗、切换和流式停止 |
| `scenery` | 欢迎、主题、风景及含真实对话的视觉场景 |

每轮检查输出目录下的 `summary.json`，包含候选、轨道、所选范围、已完成步骤、检查点、首个失败动作、清理和截图。已存在摘要时使用独立子目录。定向通过不能覆盖其他章节的失败。只有确定性回环会在失败时尝试导出诊断画面。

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
