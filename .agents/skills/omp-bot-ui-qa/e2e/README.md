# 真机全流程 E2E 资产目录

本目录存放可复用的端到端真机 E2E 场景资产（由单一运行器 [../scripts/ui_probe.ps1](../scripts/ui_probe.ps1) 驱动）。

- **一轮一旅程**：每个里程碑/波次只维护 1 个 `<wave>_full_flow.json`，严禁拆分零散脚本。
- **零凭据**：JSON 中禁写 Key / OAuth token / 个人路径；真实模型通过 `-SeedAuthFrom` + `-ClearEnvProviders` 临时只读注入为隔离目录内的 `auth.db`（+`-wal`/`-shm`）。当前 `omp-app` 尚无默认选模开关，实跑波次 1 时须确认并记录实际命中模型（详见 [../SKILL.md](../SKILL.md)）。
- **支持动作**：`launch`、`relaunch`、`wait_ms`、`resize`、`focus`、`unfocus`、`hover`、`click`、`scroll`、`key`、`type_text`、`capture_webp`、`assert_alive`、`assert_exited`、`close_graceful`、`verify_clean_exit`。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .agents/skills/omp-bot-ui-qa/scripts/ui_probe.ps1 `
  -ExePath target/release/omp-app.exe `
  -FlowJson .agents/skills/omp-bot-ui-qa/e2e/<wave>_full_flow.json `
  -OutDir docs/evidence/<milestone> `
  -SeedAuthFrom "$env:USERPROFILE\.omp\agent\agent.db" `
  -ClearEnvProviders
```
