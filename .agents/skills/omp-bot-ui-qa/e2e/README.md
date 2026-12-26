# 真机全流程 E2E 资产目录

本目录存放可复用的端到端真机 E2E 场景资产（由单一运行器 [../scripts/ui_probe.ps1](../scripts/ui_probe.ps1) + [../scripts/inspect_socket.ps1](../scripts/inspect_socket.ps1) 驱动，并与 `docs/manual-acceptance/m<N>.md` 非 `L4-ONLY` 项 1:1 映射）。

- **一轮一旅程**：每个里程碑/波次只维护 1 个 `<wave>_full_flow.json`，严禁拆分零散脚本。
- **双轨模式（L3.5a 确定性真窗 + L3.5b 实模冒烟）**：
  - **L3.5a（主力真窗 E2E）**：运行 `--features qa-tooling` 构建的 `omp-app.exe`，加 `-UseInspectSocket -LoopbackLlm -TempBase <临时目录>`，走 Rune 原生 `--inspect-socket`（JSON-RPC 2.0 v2：`inspect_hello` / `inspect_wait` / `inspect_action` / `inspect_input` / `inspect_find` / `inspect_a11y` / `inspect_resize` / `inspect_snap`）+ 本地 `127.0.0.1` Loopback SSE + `assert_mtp_sql` + `assert_clean_logs` + `assert_sentinel` + SLA `max_ms` 断言。零 OAuth 阻塞、零脆坐标。
  - **L3.5b（实模收口冒烟）**：运行正式 release 便携包 `omp-app.exe`（不启用 `qa-tooling`），用 `-UseDotEnv`（本地直读 `.env.local` 中 `KIMI_API_KEY` 写入临时 `auth.db`，零回显）或 `-SeedAuthFrom` + `-ClearEnvProviders`，配合 `-DefaultModel "kimi-code/k3.2-flash"` 跑 1–2 句实模冷启/流式/优雅退出冒烟。
- **零凭据**：JSON 中禁写 Key / OAuth token / 个人路径；可用 `-TempBase` 避开系统盘空间不足。
- **支持动作**：
  - 通用 / L3.5b：`launch`、`relaunch`、`wait_ms`、`resize`、`focus`、`unfocus`、`hover`、`click`、`scroll`、`key`、`type_text`、`capture_webp`、`assert_alive`、`assert_exited`、`close_graceful`、`verify_clean_exit`。
  - L3.5a `--inspect-socket` 与后端断言：`inspect_hello`、`inspect_wait`、`inspect_action`、`inspect_input`、`inspect_find`、`inspect_a11y`、`inspect_resize`、`inspect_snap`、`assert_mtp_sql`、`assert_clean_logs`、`assert_sentinel`。

```powershell
# L3.5a 确定性全流程真窗 E2E（推荐日常与切片合入）
powershell -NoProfile -ExecutionPolicy Bypass -File .agents/skills/omp-bot-ui-qa/scripts/ui_probe.ps1 `
  -ExePath target/debug/omp-app.exe `
  -FlowJson .agents/skills/omp-bot-ui-qa/e2e/m1_full_flow.json `
  -OutDir docs/evidence/m1 `
  -TempBase D:\tmp-qa `
  -UseInspectSocket `
  -LoopbackLlm
```
