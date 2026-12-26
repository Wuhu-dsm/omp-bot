---
name: omp-bot-cr
description: Review omp-bot 4.0 changes before commit, merge, or PR, or when asked for CR, code review, 代码审查, or 走偏 checks. Enforces Dual-Plane architecture, Mock Illusion Guard (L2.5), 6-Axis behavioral invariants, observability & acceptance coverage, Rune ecosystem reuse, strict read-only vendor/oh-my-pi, Prototype-First Gate, and 3-column Windows memory evidence.
---

# omp-bot 4.0 CR

Review the diff against real files and `file:line` evidence. Do not launch the desktop app (real-device UI capture belongs strictly to `omp-bot-ui-qa`) or add verification scripts to justify a finding.

**Diff-first workflow (fast & focused).** Start with `git diff --stat $base` and `git diff $base`, then open only targeted context lines needed to verify logic, concurrency, or boundary risks. Once `scripts/gate.py --fast` passes, do **not** re-run or manually re-audit mechanical checks it already enforces (banned crates, SQLite/Rune imports, submodule cleanliness, `.patch` scan, stray script names, file-size caps, acceptance-table contradiction gate, local doc links). Open `Cargo.toml` / `crates/*/Cargo.toml`, `docs/fork-ledger.md`, or `docs/ui-spec.md` only when the diff touches `Cargo.toml`, `crates/*/Cargo.toml`, `vendor/`, or `crates/app/src/`. Size the reviewer model to the diff scope, and classify each issue as `P0 阻断`, `P1 必改`, or `P2 建议`.

## 1. Mock Illusion Guard & L2.5 Full-Stack Coverage (R2 Hard Rule)

- **No Mock-Only Verification (`P0`/`P1`)**: If the diff touches cross-layer IPC/protocol, `SupervisorEngine` / `SessionActor` / `WorkerPoolManager`, `ApprovalArbiter`, streaming/abort, MTP persistence, or `omp-worker` / `omp-compat` session lifecycle, verify that real full-stack headless coverage (`crates/app/tests/suite/` `l25_*`, connecting `OmpAppShell (rune-headless)` <-> real `SupervisorEngine` (`winsqlite3`) <-> real `omp-worker --stdio` <-> Loopback SSE) exercises the changed path end-to-end.
- Reject changes verified solely via `LoopbackSupervisor` mocks or unit tests that manually call internal helpers (e.g. invoking `ExtensionUIContext.approve()` without wiring `hasUI` + `extensionRunner.initialize`) (`P1`; `P0` if an approval/lock/lifecycle path is untested end-to-end).

## 2. 6-Axis Behavioral Invariants Scan

Scan changed logic against all 6 runtime axes:

1. **Multi-Turn Evolution (`N >= 2`)**: Separate committed `entryId`s on `message_end` (`session_entries`), zero `asst-N` overwrite or migration, long responses (`> 160` chars) + collapsible thinking blocks.
2. **Multi-Session & Switch Isolation (`A -> new B -> A`)**: Pure read-only switching (`ReadView::get_session_view`: `0` SQLite writes, `0` locks, `0` Bun spawns), background sessions keep streaming, drafts/errors/usage/thinking/scroll isolated per session; no `writable_by_root` or backend event dropping on switch.
3. **Abort, Approval & Races**: Streaming abort completes `< 1 s`; real tool wrapper approval (`hasUI: true` + `extensionRunner.initialize`) enforces `500 ms` visible guard (resets on switch-back, `Deny` immediate with `0` side effects, `AllowOnce` executes once); pending approvals owned by `SessionActor` survive switches and fail-closed only on disconnect/crash/close/timeout; reconnect/reconcile never duplicates prompts.
4. **Persistence == Live == Restart MTP == `.jsonl`**: Committed SQLite state (`session_entries` + `block_bodies`) matches live transcript, restart `ReadView` restore (`宿主 待机`), post-restart new-session/new-turn visibility (`winsqlite3` prepared statements must always reset via RAII guard so WAL read snapshots never pin), and incremental `jsonl_sync`.
5. **Packaged Bundle Parity**: Changes to worker/CLI/models/auth must remain valid under bundled single-file `cli.js` + `bun.exe` (`package_portable.py` Loopback self-test & `worker.test.ts` bundled suite). Verify the 4-part OMP Read-Only Host Contract (`declareWorkerHostEntry()`, sync `installWorkerInbox` + ESM dispatch for `__omp_worker_session_lease` / `__omp_worker_transcript_index`, upstream CLI delegation for `isWorkerHostSelector` / `SHELL_PROCESS_SELECTOR`, and cross-backoff `> 1000 ms` SLA + zero `.omp/logs` lease-timeout assertions).
6. **Perf & Resource Red Lines**: No UI-thread blocking (`std::thread` Actor + RO/RW `winsqlite3`), `< 16 ms` switch, `0` orphan `bun.exe`/LSP processes, `0` `~/.omp/` touches, `0` `std::env::set_var` races (`WorkerRuntimeConfig::extra_env` / `scrub_ambient_providers` only).

## 3. Observability & Acceptance Table Coverage

- **Zero Silent Swallowing (`P1`)**: Reject swallowed worker `stderr`, silent RPC timeouts, or dropped errors; verify anomalies route to `$OMP_BOT_HOME/logs/worker.log` or user-visible error state. Require `worker.log` zero local control `[slow-rpc]` (`open_session`/`evict_cold`/`probe_auth`/`check_auth`/`configure_auth`/`abort_turn`/`resolve_approval`/`shutdown`) and `$OMP_BOT_HOME/.omp/logs/*.log` zero `"Session lease request timed out"` / `"Cannot find module"`.
- **Manual Acceptance Table Coverage**: For feature/slice diffs, confirm `docs/manual-acceptance/m<N>.md` maps every non-`L4-ONLY` row to an automated `验证层` (`L1`/`L2`/`L2.5`/`L3.5a`/`L3.5b`) and `自动化用例 ID`, reserving `L4-ONLY` strictly for the 4 human-only categories (IME candidate UX, cross-DPI drag, high-refresh smoothness, tray feel).

## 4. Dual-Plane Architecture, `vendor/oh-my-pi` & 3 Bot Seams

- **Dual-Plane & `winsqlite3` Boundaries (`P0`)**: `crates/supervisor` MUST remain Rune/procwatch/`tokio`-free (communicates via `ReadView` + `CommandSink` + `SupervisorFrontendBoundary`); `winsqlite3.dll` RO/RW dual connections live strictly in `crates/supervisor`. Host-injected `(worker_id, incarnation, seq)` fencing rejects zombie workers; `IdleReaper` cleans idle sessions (`180 s`), empty workers (`60 s`), and idle auth-probe workers (`20 s` -> `宿主 待机`).
- **Strictly Read-Only `vendor/oh-my-pi` + 5 `sdk.ts` Mitigations (`P0`)**: `0` edits/commits/`.patch`/`runRpcMode` in `vendor/oh-my-pi/`. Preserve all 5 `installGlobal` / `agentId` / `bindProcessState: false` / `MCPManager` + no `localProtocolOptions` / per-session pause & approval routing mitigations, `stripHeavySessionOptions()` + `evictColdWithStatus` busy guard (`EditStore::close()` irreversibility), and LSP `2–3` LRU cap.
- **8 `RenderBlock` & 3 Bot Seams (`P0`)**: Deterministic 8-category `RenderBlock` projection + `<= 512 KiB` blob chunks; preserve Rune-free supervisor, `ApprovalArbiter` (`(session_id, worker_incarnation, window/SwitchGate, request_id, tool_call_id)` + `500 ms` guard), and `SessionStartMeta`.

## 5. Rune Ecosystem, Prototype Gate & L3.5 Evidence

- **Rune Reuse & WebView2 (`P0`/`P1`)**: Reuse `rune` (`a11y-tree`, `accessibility`, opt-in `qa-tooling`), `rune-kit` (`markdown`, `syntax`, `mermaid`, `math`, `ansi-log`, `chart`, `code-editor`, `table`), `El::virtual_rows`, `rune-edit`, `rune-headless`, `rune-url`, `procwatch`. WebView2 stays strictly in `crates/app/src/webview.rs` with zero host IPC.
- **Prototype-First Gate (`P0`)**: Non-foundation `crates/app/src/` modules map to `Signed` or `TextDecisionOnly` in `docs/ui-spec.md`; zero `ui-reference/` imports.
- **L3.5 Dual-Track UI Evidence (`P1` if missing for visible UI diffs)**: Verify L3.5a (`--features qa-tooling` + `--inspect-socket` + Loopback SSE) and L3.5b (`kimi-code/k3.2-flash` release smoke) compliance per [.agents/skills/omp-bot-ui-qa/SKILL.md](../omp-bot-ui-qa/SKILL.md), with WebP evidence under `docs/evidence/` and HTML prototype source + live render as baseline.
- **3-Column Windows Memory (`P0` on perf claims)**: Report `WorkingSetPrivate`, `PrivateUsage`, `WorkingSet` from isolated `scripts/bench_4_0.py` after `2,000 ms` settle; reject estimates or post-GC troughs.

## Output Format

```text
Blockers
- [P0|P1|P2] file:line  issue  violated rule  required fix

Mock Illusion & 6-Axis
- L2.5 coverage: <l25_* test or N/A>; 6-axis invariants: pass / gap

Submodule & Prototype Gate
- vendor/oh-my-pi clean / violation; Prototype Gate: mapped / N/A

Perf & Memory
- scene, p50, p95, WorkingSetPrivate, PrivateUsage, WorkingSet (or "no frame or allocation change")
```

If there are no blockers, say so in one line and name the single check that would catch a miss.
