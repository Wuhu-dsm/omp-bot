---
name: omp-bot-cr
description: Review omp-bot 4.0 changes before commit, merge, or PR, or when asked for CR, code review, 代码审查, or 走偏 checks. Enforces Rune ecosystem reuse (rune-kit, El::virtual_rows, rune-edit, rune-headless, procwatch), strict read-only vendor/oh-my-pi with zero-edit runtime/omp-compat & runtime/omp-worker, crates/supervisor Rune-free + winsqlite3 MTP boundaries, 8 RenderBlock & 3 Bot seams, Prototype-First Gate, 3-column Windows memory evidence, file-size limits, and zero test bloat.
---

# omp-bot 4.0 CR

Review the diff against real files and `file:line` evidence. Do not launch the desktop app (real-device UI capture belongs strictly to `omp-bot-ui-qa`) or add verification scripts to justify a finding.

**Diff-first workflow (fast & focused).** Start with `git diff --stat $base` and `git diff $base`, then open only targeted context lines needed to verify logic, concurrency, or boundary risks. Once `scripts/gate.py --fast` passes, do **not** re-run or manually re-audit mechanical checks it already enforces (banned crates, SQLite/Rune imports, submodule cleanliness, `.patch` scan, stray script names, file-size warnings). Open `Cargo.toml` / `crates/*/Cargo.toml`, `docs/fork-ledger.md`, or `docs/ui-spec.md` only when the diff touches `Cargo.toml`, `crates/*/Cargo.toml`, `vendor/`, or `crates/app/src/`. When pairing CR with independent read-only audits or packaging prep, dispatch them in parallel and size the reviewer model to the diff scope (lighter model for localized script/doc diffs, stronger model for multi-crate or concurrency changes). Classify each issue as `P0 阻断`, `P1 必改`, or `P2 建议`.

## 1. Rune 生态优先与技术栈红线

Check root `Cargo.toml` and `crates/app/Cargo.toml` (`anomalyco/rune` `dev` `fe9b5cfd5409a32d66958d3ecad4645197ae2c75`, `#11932`) before accepting any new parser, renderer, editor, or list widget.

- Reuse `rune` (`virtual-list`, `text-edit`, `text-full`, `retained-paint`, `partial-damage`, `uber-shaders`, `cpu-boot`, `layer-effects`, `wgsl-compiler`, `svg`, `png`, `webp`, `jpeg`, `gif`, `embedded-fonts`, `json`, `headless`), `rune-kit` / `rune-kit-core` (`markdown`, `syntax`, `mermaid`, `math`, `ansi-log`, `chart`, `code-editor`, `table`), `El::virtual_items` / `El::virtual_rows`, `rune-edit`, `rune-headless`, `rune-url`, and `procwatch`. Hand-rolling a replacement is `P1` (heavy reimplementation is `P0`).
- Banned crates (`wry`, `webview2-com`, `webview2-sys`, `webkit2gtk`, `tauri`, `tauri-runtime-wry`, `cef`, `libcef`, `electron` workspace-wide; `reqwest`, `hyper`, `ureq`, `tungstenite`, `tokio-tungstenite`, `tokio` under `crates/`) are `P0`.
- Edge WebView2 dynamic loading belongs strictly in `crates/app/src/webview.rs`, with forbidden APIs (`AddHostObjectToScript`, `add_WebMessageReceived`, `PostWebMessage*`, `SetVirtualHostNameToFolderMapping`, `webview2loader.dll`) and COM slots `34/35/36/37/49/50` blocked. Any escape is `P0`.

## 2. Strictly Read-Only `vendor/oh-my-pi` + `runtime/omp-compat` & `runtime/omp-worker`

- `vendor/oh-my-pi/` (`upstream/main` `3766207235cff9469925705895436938820722e6`, `19.8.14`) MUST remain strictly read-only: **0** modified/untracked files (`git -C vendor/oh-my-pi status --short` empty), **0** commits ahead of `upstream/main`, **0** `.patch` files, **0** `runRpcMode` calls, **0** `gen:rpc` modifications. Any violation is `P0`.
- All OMP desktop compatibility and worker logic MUST live in `runtime/omp-compat/` and `runtime/omp-worker/` (dual-mode: `spawns: ""` Batch Worktree Repo Worker + Full Mode Worker), reusing upstream `__omp_worker_daemon` 14 shared modules.
- Verify all 5 `sdk.ts` zero-edit global collision mitigations remain intact (`P0` if broken):
  1. `AgentLifecycleManager.installGlobal(...)` scope isolation (single-session `dispose()` never tears down sibling sessions).
  2. Unique per-session `options.agentId` + dedicated `options.agentRegistry` (never colliding on `"Main"`).
  3. `bindProcessState: false` in Batch Worktree workers (prevents `shutdownTinyTitleClient()` aborting siblings; per-cwd `Settings.cloneForCwd` + `resourceLoader`).
  4. `MCPManager.installGlobal(...)` before `createAgentSession` + explicit `options.mcpManager`; Batch mode MUST NOT pass `options.localProtocolOptions` (avoids `LocalProtocolHandler.setOverride` global collision).
  5. Per-session turn/queue pause & session-scoped `cfg://` / `autoQa` approval routing to `ApprovalArbiter`.
- Verify `EditStore::close()` irreversibility: `Hot -> Cold-MTP` performs full `await session.dispose()` + clears refs + debounced `Bun.gc(true)`; `Cold-MTP -> Hot` creates a fresh `AgentSession` via `createAgentSession(...)`.
- Verify global LSP concurrency cap (`2–3` via LRU lease eviction) and off-UI-thread `FileSessionStorage` / `LeaseBridge`.

## 3. Crate Boundaries, `winsqlite3` MTP, 8 `RenderBlock` & 3 Bot Seams

- **`crates/supervisor` Rune-Free Boundary**: `crates/supervisor` MUST NOT depend on or import `rune`, `rune-*`, or `procwatch`, and MUST communicate with `crates/app` only through `SupervisorFrontendBoundary` / Local IPC (`P0`).
- **SQLite MTP Isolation**: `winsqlite3.dll` (via `libloading`) MTP projection (`< 16 ms` switch p50/p95) lives strictly in `crates/supervisor`. Any `rusqlite`, `sqlx`, `libsqlite3*`, or `winsqlite3` in `crates/app` or `crates/protocol` is `P0`.
- **8 `RenderBlock` Categories**: All upstream tools project deterministically into `MarkdownText`, `Thinking`, `FileRead`, `FileEdit`, `ShellExec`, `WebAndSearch`, `AgentAndPlan`, `MemoryAndMeta` with stable `(entryId, segmentId)` + `contentEpoch` and `<= 512 KiB` chunked Blob transfers.
- **3 Zero-Cost Bot Seams**: Preserve `crates/supervisor` Rune-free boundary, `ApprovalArbiter` (`(window, root_id, switch_seq, epoch, request_id, tool_call_id)` + `500 ms` minimum visible guard, fail-closed on root/session switch or crash), and `SessionStartMeta` (`source`, `channel_id`, `thread_id`, `requester`, `policy_profile`) (`P0` if broken).

## 4. HTML + JS Prototype-First Gate & File-Size Caps

- Enforce the mandatory gate:
  `凡路线图中尚未确立对应视觉/交互设计的功能，开工前必须先用 HTML + JS 完成原型图与原型稿确认，实际代码再用 Rust 复刻，未确认原型前不得开工。`
- Any non-foundation file/module in `crates/app/src/` (beyond `main.rs`, `lib.rs`, `webview.rs`, `shell.rs`) MUST map to a `Signed` or `TextDecisionOnly` row in `docs/ui-spec.md` `## 原型状态矩阵（Prototype Gate）`. Coding against `Draft` or `Unprototyped` slices, flattening composite components, referencing `ui-reference/` from `crates/` or `runtime/`, or tracking prototype HTML/JS outside `ui-reference/` is `P0`.
- Production files target `<= 400` lines; `> 500` lines require a `P1`/`P2` split note; `> 800` lines are `P0` blockers.
- Reject `scripts/prove_*.py`, `check_*.py`, `verify_*.py`, `experiments/`, > 1 `tests/suite/main.rs` per crate, or `fn l3_*` > 3 across `crates/` (`P0`).
- **L3.5 Real-Device UI QA Evidence**: Non-UI diffs (no user-visible UI/interaction change) skip this check. For visible UI diffs or `docs/acceptance.md` rows whose 6th column starts with `UI 审核通过`, verify compliance with [.agents/skills/omp-bot-ui-qa/SKILL.md](../omp-bot-ui-qa/SKILL.md) (WebP/PNG evidence under `docs/evidence/`, reusable `.agents/skills/omp-bot-ui-qa/e2e/` asset path, `HTML Ref` grounded in prototype `.html` source + live render rather than `ui-reference/` static snapshot images, Clean summary or `待人工接管（已达返工上限）`, and zero leaked credentials). Missing evidence or image-only prototype baseline is `P1`.

## 5. Performance & 3-Column Windows Memory Evidence

- Reject UI-thread/event-loop/`Drop` blocking IO (`kill+wait`, `sleep`, unpaginated history replay, full-message clones for single-field edits) (`P0`/`P1`).
- All benchmark and memory claims MUST come from isolated `scripts/bench_4_0.py` runs (zero `~/.omp/` touch, `PI_NATIVES_DIR` built from `vendor/oh-my-pi` `37662072`). Reject estimated/extrapolated metrics (`P0`).
- Windows memory evidence MUST report `WorkingSetPrivate`, `PrivateUsage`, and `WorkingSet` as 3 separate columns (`Win32_PerfRawData_PerfProc_Process` + `procwatch`) after a `2,000 ms` idle settle. Reject summed `WorkingSet` or post-`Bun.gc(true)` troughs reported as steady-state quiescent memory (`P0`).

## Output Format

Lead with blockers. Omit style nits that do not change the next commit.

```text
Blockers
- [P0|P1|P2] file:line  issue  violated rule  required fix

Submodule & Ledger
- vendor/oh-my-pi clean (0 edits, 0 ahead) / violation

Prototype Gate
- mapped Signed/TextDecisionOnly / blocked Draft/Unprototyped / N/A

Perf & Memory
- scene, p50, p95, WorkingSetPrivate, PrivateUsage, WorkingSet
- or "no frame or allocation change"

Size
- path  before -> after  split? yes/no
```

If there are no blockers, say so in one line and name the single check that would catch a miss.
