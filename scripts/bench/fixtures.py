"""Synthetic git repos, worktrees, 200-turn transcripts, and Bun RPC driver."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import time
from typing import Any

from .win32_env import REPO_ROOT


def run_git(cwd: Path, args: list[str], env: dict[str, str]) -> str:
    res = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return res.stdout.strip()


def write_realistic_transcript(
    path: Path, session_id: str, cwd: Path, turns: int = 200, *,
    api: str = "anthropic-messages", provider: str = "anthropic", model: str = "claude-sonnet-4-5",
) -> int:
    """Write a valid upstream v3 .jsonl transcript with `turns` user+assistant turns."""
    path.parent.mkdir(parents=True, exist_ok=True)
    lines: list[str] = []
    ts_base = 1_735_000_000_000
    header = {
        "type": "session",
        "version": 3,
        "id": session_id,
        "title": f"Bench Session {session_id}",
        "timestamp": "2026-12-25T09:00:00.000Z",
        "cwd": str(cwd),
    }
    lines.append(json.dumps(header, separators=(",", ":")))

    parent_id: str | None = None
    for t in range(turns):
        uid = f"u-{t:04d}"
        aid = f"a-{t:04d}"
        user_entry = {
            "type": "message",
            "id": uid,
            "parentId": parent_id,
            "timestamp": f"2026-12-25T09:{(t // 60) % 60:02d}:{t % 60:02d}.000Z",
            "message": {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            f"[Turn {t}] Inspect module src/mod_{t % 12}.ts in {cwd.name}, "
                            f"verify EditStore provenance tags, LSP concurrency cap, and MTP projection row {t}."
                        ),
                    }
                ],
                "timestamp": ts_base + t * 1000,
            },
        }
        lines.append(json.dumps(user_entry, separators=(",", ":")))

        asst_entry = {
            "type": "message",
            "id": aid,
            "parentId": uid,
            "timestamp": f"2026-12-25T09:{(t // 60) % 60:02d}:{t % 60:02d}.500Z",
            "message": {
                "role": "assistant",
                "content": [
                    {
                        "type": "thinking",
                        "thinking": (
                            f"Step {t}: Checking symbol table, worktree isolation, and SwitchGate "
                            f"epoch monotonicity across worker pool slots."
                        ),
                    },
                    {
                        "type": "text",
                        "text": (
                            f"Completed verification step {t} for {session_id}: "
                            f"updated projection block b-{t} and validated zero global collision state. "
                            + ("x" * 180)
                        ),
                    },
                ],
                "api": api,
                "provider": provider,
                "model": model,
                "usage": {
                    "input": 250 + t,
                    "output": 120,
                    "cacheRead": 0,
                    "cacheWrite": 0,
                    "totalTokens": 370 + t,
                    "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0},
                },
                "stopReason": "stop",
                "timestamp": ts_base + t * 1000 + 500,
            },
        }
        lines.append(json.dumps(asst_entry, separators=(",", ":")))
        parent_id = aid

    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return turns


def setup_synthetic_git_topology(
    tmp_root: Path, env: dict[str, str]
) -> tuple[list[Path], list[dict[str, Any]]]:
    """Create 4 synthetic git repos + 13 worktrees (Repo 0 x 10, Repos 1-3 x 1) + 200-turn transcripts."""
    repos_dir = tmp_root / "repos"
    worktrees_dir = tmp_root / "worktrees"
    sessions_dir = tmp_root / "sessions"
    repos_dir.mkdir(parents=True, exist_ok=True)
    worktrees_dir.mkdir(parents=True, exist_ok=True)
    sessions_dir.mkdir(parents=True, exist_ok=True)

    repos: list[Path] = []
    worktrees: list[dict[str, Any]] = []

    for r_idx in range(4):
        repo = repos_dir / f"repo-{r_idx}"
        repo.mkdir(parents=True, exist_ok=True)
        run_git(repo, ["init", "-b", "main"], env)
        run_git(repo, ["config", "user.email", "bench@omp-bot.local"], env)
        run_git(repo, ["config", "user.name", "Bench"], env)
        src_dir = repo / "src"
        src_dir.mkdir(parents=True, exist_ok=True)
        (repo / "README.md").write_text(f"# Synthetic Repo {r_idx}\nline2\n", encoding="utf-8")
        (src_dir / "index.ts").write_text(
            f"export const repoId = {r_idx};\nexport function greet() {{ return 'repo-{r_idx}'; }}\n",
            encoding="utf-8",
        )
        run_git(repo, ["add", "."], env)
        run_git(repo, ["commit", "-m", "initial commit"], env)
        base_commit = run_git(repo, ["rev-parse", "HEAD"], env)
        repos.append(repo)

        wt_count = 10 if r_idx == 0 else 1
        for w_idx in range(wt_count):
            wt_name = f"wt-r{r_idx}-{w_idx}"
            branch = f"wt/r{r_idx}-{w_idx}"
            wt_path = worktrees_dir / wt_name
            run_git(repo, ["worktree", "add", "-b", branch, str(wt_path)], env)
            sid = f"sess-r{r_idx}-w{w_idx}"
            sfile = sessions_dir / f"{sid}.jsonl"
            write_realistic_transcript(sfile, sid, wt_path, turns=200)
            worktrees.append(
                {
                    "repo_idx": r_idx,
                    "repo_path": str(repo),
                    "wt_idx": w_idx,
                    "wt_path": str(wt_path),
                    "branch": branch,
                    "base_commit": base_commit,
                    "session_id": sid,
                    "session_file": str(sfile),
                    "session_dir": str(sessions_dir),
                }
            )

    return repos, worktrees


class BunRpcClient:
    def __init__(self, cmd: list[str], cwd: Path, env: dict[str, str]):
        self.proc = subprocess.Popen(
            cmd,
            cwd=str(cwd),
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        self._seq = 0

    @property
    def pid(self) -> int:
        return self.proc.pid

    def call(self, method: str, params: dict[str, Any] | None = None, timeout: float = 60.0) -> Any:
        assert self.proc.stdin is not None and self.proc.stdout is not None
        self._seq += 1
        req_id = self._seq
        payload = {"id": req_id, "method": method, "params": params or {}}
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()

        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            line = self.proc.stdout.readline()
            if not line:
                stderr = self.proc.stderr.read() if self.proc.stderr else ""
                raise RuntimeError(f"Worker EOF during {method}; stderr={stderr}")
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("id") == req_id:
                if "error" in msg and msg["error"] is not None:
                    raise RuntimeError(f"Worker RPC {method} error: {msg['error']}")
                return msg.get("result")
        raise TimeoutError(f"Timed out waiting for {method}")

    def close(self) -> None:
        if self.proc.poll() is None:
            try:
                self.call("shutdown", timeout=10.0)
            except Exception:
                self.proc.terminate()
            try:
                self.proc.wait(timeout=10.0)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5.0)


def write_bun_bench_driver(tmp_root: Path) -> Path:
    """Create a temporary Bun driver importing DualModeWorkerHost, removeSessionWorktree, and daemon client."""
    driver = tmp_root / "bench_driver.ts"
    worker_mod = (REPO_ROOT / "runtime" / "omp-worker" / "src" / "worker.ts").as_posix()
    worktree_mod = (
        REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "coding-agent" / "src" / "session" / "session-worktree.ts"
    ).as_posix()
    daemon_client_mod = (
        REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "coding-agent" / "src" / "daemon" / "client.ts"
    ).as_posix()
    daemon_mods_mod = (
        REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "coding-agent" / "src" / "daemon" / "modules" / "index.ts"
    ).as_posix()

    content = f"""
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {{ createInterface }} from "node:readline";
import {{ DualModeWorkerHost, type OpenWorkerSessionParams }} from {json.dumps(worker_mod)};
import {{ removeSessionWorktree }} from {json.dumps(worktree_mod)};
import {{ probeDaemon }} from {json.dumps(daemon_client_mod)};
import {{ DAEMON_MODULES }} from {json.dumps(daemon_mods_mod)};

const mode = process.argv[2];

if (mode === "probe-daemon") {{
    const moduleKinds = DAEMON_MODULES.map(m => m.kind);
    const client = await probeDaemon();
    const caps = client ? Object.keys(client.welcome.caps) : [];
    const pid = client?.welcome.daemon.pid ?? null;
    if (client) client.close();
    console.log(JSON.stringify({{ connected: Boolean(client), pid, caps, moduleKinds }}));
    process.exit(0);
}}

if (mode === "cleanup-worktrees") {{
    const items = JSON.parse(await fs.readFile(process.argv[3], "utf-8"));
    for (const item of items) {{
        await removeSessionWorktree(
            {{
                path: item.wt_path,
                branch: item.branch,
                sourceCwd: item.repo_path,
                baseCommit: item.base_commit,
                keptChanges: false,
            }},
            false,
        );
    }}
    console.log(JSON.stringify({{ removed_count: items.length }}));
    process.exit(0);
}}

if (mode === "host-stdio") {{
    const maxLsp = Number(process.env.OMP_MAX_CONCURRENT_LSP ?? "3");
    const host = new DualModeWorkerHost({{ maxConcurrentLsp: Number.isFinite(maxLsp) ? maxLsp : 3, gcDebounceMs: 120 }});
    const rl = createInterface({{ input: process.stdin, crlfDelay: Infinity }});
    const reply = (id: string | number, payload: Record<string, unknown>) => {{
        process.stdout.write(`${{JSON.stringify({{ id, ...payload }})}}\\n`);
    }};

    for await (const line of rl) {{
        const trimmed = line.trim();
        if (!trimmed) continue;
        const req = JSON.parse(trimmed) as {{ id: string | number; method: string; params?: Record<string, unknown> }};
        const params = req.params ?? {{}};
        try {{
            switch (req.method) {{
                case "ping":
                    reply(req.id, {{ result: {{ pid: process.pid, sessions: host.listSessions().length }} }});
                    break;
                case "open_session": {{
                    const rec = await host.openSession(params as unknown as OpenWorkerSessionParams);
                    const session = rec.handle.result?.session;
                    reply(req.id, {{
                        result: {{
                            sessionId: rec.sessionId,
                            agentId: rec.agentId,
                            mode: rec.mode,
                            temperature: rec.handle.temperature,
                            messageCount: session?.messages.length ?? 0,
                            branchEntries: session?.sessionManager.getBranch().length ?? 0,
                        }},
                    }});
                    break;
                }}
                case "evict_cold":
                    reply(req.id, {{ result: {{ ok: await host.evictCold(String(params.sessionId)) }} }});
                    break;
                case "rehydrate_hot": {{
                    const rec = await host.rehydrateHot(String(params.sessionId));
                    const session = rec.handle.result?.session;
                    reply(req.id, {{
                        result: {{
                            sessionId: rec.sessionId,
                            temperature: rec.handle.temperature,
                            rehydrateCount: rec.handle.rehydrateCount,
                            messageCount: session?.messages.length ?? 0,
                            branchEntries: session?.sessionManager.getBranch().length ?? 0,
                        }},
                    }});
                    break;
                }}
                case "verify_edit_store": {{
                    const rec = host.getSession(String(params.sessionId));
                    const session = rec?.handle.result?.session;
                    if (!session) throw new Error(`Session ${{String(params.sessionId)}} is not hot`);
                    const readTool = session.getToolByName("read");
                    const editTool = session.getToolByName("edit");
                    if (!readTool || !editTool) throw new Error("Missing read or edit tool on AgentSession");
                    const targetFile = path.join(rec.cwd, "verify_edit_probe.txt");
                    const marker = `probe-${{Date.now()}}`;
                    await fs.writeFile(targetFile, `alpha\\n${{marker}}\\n`, "utf-8");
                    const readRes = await readTool.execute("verify-read", {{ path: targetFile }});
                    const textOut = readRes.content
                        .filter((c): c is {{ type: "text"; text: string }} => c.type === "text")
                        .map(c => c.text)
                        .join("\\n");
                    const readOk = textOut.includes("alpha") && textOut.includes(marker);
                    const sloppyInput = ["@@:open verify_edit_probe.txt", "@@:find", "alpha", "@@:rep", "alpha_edited"].join("\\n");
                    const editRes = await editTool.execute("verify-edit", {{ input: sloppyInput }});
                    let editMode = "sloppy";
                    let editText = editRes.content.map(c => (c.type === "text" ? c.text : "")).join("\\n");
                    if (editRes.isError) {{
                        const hdrMatch = /\\[[^\\]]*#([0-9A-Fa-f]{{4}})\\]/.exec(textOut);
                        if (hdrMatch) {{
                            const patchInput = ["*** Begin Patch", `[${{targetFile}}#${{hdrMatch[1]}}]`, "PUT 1.=1:", "+alpha_edited", "*** End Patch"].join("\\n");
                            const hlRes = await editTool.execute("verify-edit-hl", {{ input: patchInput }});
                            editMode = "hashline";
                            editText = hlRes.content.map(c => (c.type === "text" ? c.text : "")).join("\\n");
                        }} else {{
                            const repRes = await editTool.execute("verify-edit-replace", {{ path: targetFile, old_string: "alpha", new_string: "alpha_edited" }});
                            editMode = "replace";
                            editText = repRes.content.map(c => (c.type === "text" ? c.text : "")).join("\\n");
                        }}
                    }}
                    const updated = await fs.readFile(targetFile, "utf-8");
                    const editApplied = updated.includes("alpha_edited");
                    await fs.rm(targetFile, {{ force: true }});
                    reply(req.id, {{
                        result: {{
                            hasReadTool: true,
                            hasEditTool: true,
                            readOk,
                            editApplied,
                            editMode,
                            readPreview: textOut.slice(0, 200),
                            editPreview: editText.slice(0, 200),
                            messageCount: session.messages.length,
                        }},
                    }});
                    break;
                }}
                case "shutdown":
                    await host.shutdown();
                    reply(req.id, {{ result: {{ ok: true }} }});
                    process.exit(0);
                    break;
                default:
                    reply(req.id, {{ error: `Unknown method: ${{req.method}}` }});
            }}
        }} catch (err) {{
            reply(req.id, {{ error: err instanceof Error ? err.message : String(err) }});
        }}
    }}
    await host.shutdown();
}}
"""
    driver.write_text(content.strip() + "\n", encoding="utf-8")
    return driver
