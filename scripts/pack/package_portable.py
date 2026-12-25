#!/usr/bin/env python3
"""Build a portable win32-x64 Catboy (omp-bot 4.0) bundle under dist/.

Temporary packaging policy (docs/decisions.md, until M5.1/M5.2 config UI lands):
inject ONLY `provider = 'kimi-code'` credentials into `<pkg>/data/agent/auth.db`
(plus `kimi-device-id` when present) and default `OMP_DEFAULT_MODEL=kimi-code/k3.2-flash`
in `Catboy.cmd`. Never copy unrelated providers, never mutate `~/.omp/`, and never
commit `dist/` or credentials to Git.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import zipfile

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MODEL = "kimi-code/k3.2-flash"
KIMI_PROVIDER = "kimi-code"
AUTH_TABLES = (
    "auth_schema_version",
    "auth_credentials",
    "auth_credential_blocks",
    "auth_credential_block_mirror_guard",
    "auth_credential_refresh_leases",
    "auth_change_revision",
    "auth_broker_local_providers",
)
AMBIENT_PROVIDER_ENV_KEYS = (
    "OPENAI_API_KEY", "OPENAI_API_BASE", "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL",
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT",
    "GROQ_API_KEY", "MISTRAL_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY",
    "CEREBRAS_API_KEY", "TOGETHER_API_KEY", "FIREWORKS_API_KEY", "PERPLEXITY_API_KEY",
    "GITHUB_TOKEN", "COPILOT_GITHUB_TOKEN", "GH_TOKEN",
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_BEARER_TOKEN_BEDROCK",
    "AZURE_OPENAI_API_KEY", "MINIMAX_API_KEY", "MOONSHOT_API_KEY", "ZAI_API_KEY",
    "OMP_BOT_API_KEY", "CODEX_API_KEY",
)
MINIMAL_AUTH_SCHEMA = """
CREATE TABLE IF NOT EXISTS auth_schema_version (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,
    credential_type TEXT NOT NULL,
    data TEXT NOT NULL,
    salt TEXT DEFAULT NULL,
    disabled_cause TEXT DEFAULT NULL,
    identity_key TEXT DEFAULT NULL,
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
    updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER))
);
CREATE TABLE IF NOT EXISTS auth_credential_blocks (
    credential_id INTEGER NOT NULL,
    provider_key TEXT NOT NULL,
    block_scope TEXT NOT NULL DEFAULT '',
    blocked_until_ms INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
    PRIMARY KEY (credential_id, provider_key, block_scope)
);
CREATE TABLE IF NOT EXISTS auth_credential_block_mirror_guard (
    credential_id INTEGER PRIMARY KEY
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS auth_credential_refresh_leases (
    credential_id INTEGER PRIMARY KEY,
    owner TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_change_revision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_broker_local_providers (
    provider TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
);
INSERT OR REPLACE INTO auth_schema_version (id, version) VALUES (1, 9);
INSERT OR REPLACE INTO auth_change_revision (id, revision) VALUES (1, 1);
"""


@dataclass(frozen=True)
class KimiAuthReport:
    injected: bool
    source_kind: str
    row_count: int
    copied_device_id: bool
    disabled_cause: str | None
    warning: str | None


def _git_output(args: list[str], cwd: Path) -> str:
    proc = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=False)
    return proc.stdout.strip() if proc.returncode == 0 else "unknown"


def _find_vcvars64() -> Path | None:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))
    import gate
    return gate.find_vcvars64()


def _run(cmd: list[str], *, cwd: Path, use_msvc: bool = False, env: dict[str, str] | None = None) -> None:
    print(f"[RUN] ({cwd}) {' '.join(cmd)}")
    run_env = os.environ.copy()
    if env:
        run_env.update(env)
    if use_msvc and sys.platform == "win32":
        vcvars = _find_vcvars64()
        if vcvars is not None:
            shell_cmd = f'call "{vcvars}" >nul && {subprocess.list2cmdline(cmd)}'
            proc = subprocess.run(shell_cmd, cwd=cwd, shell=True, env=run_env, check=False)
        else:
            proc = subprocess.run(cmd, cwd=cwd, env=run_env, check=False)
    else:
        proc = subprocess.run(cmd, cwd=cwd, env=run_env, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"command failed (exit {proc.returncode}): {' '.join(cmd)}")


def _clear_agent_auth_files(target_agent_dir: Path) -> None:
    for name in ("auth.db", "auth.db-wal", "auth.db-shm", "kimi-device-id"):
        p = target_agent_dir / name
        if p.exists():
            p.unlink()


def inject_kimi_api_key(target_agent_dir: Path, api_key: str) -> KimiAuthReport:
    key = api_key.strip()
    if not key:
        raise RuntimeError("--kimi-api-key must not be empty")
    target_agent_dir.mkdir(parents=True, exist_ok=True)
    _clear_agent_auth_files(target_agent_dir)
    dst_db = target_agent_dir / "auth.db"
    conn = sqlite3.connect(str(dst_db))
    try:
        conn.executescript(MINIMAL_AUTH_SCHEMA)
        payload = json.dumps({"key": key}, separators=(",", ":"))
        conn.execute(
            "INSERT INTO auth_credentials (provider, credential_type, data, salt, disabled_cause, identity_key) "
            "VALUES (?, 'api_key', ?, NULL, NULL, NULL)",
            (KIMI_PROVIDER, payload),
        )
        conn.commit()
    finally:
        conn.close()
    return KimiAuthReport(True, "api_key", 1, False, None, None)


def inject_kimi_from_source_db(source_db: Path, target_agent_dir: Path) -> KimiAuthReport:
    if not source_db.is_file():
        raise RuntimeError(
            f"kimi-code auth source DB not found: {source_db} "
            "(pass --auth-source, --kimi-api-key, or --no-kimi-auth)"
        )
    target_agent_dir.mkdir(parents=True, exist_ok=True)
    _clear_agent_auth_files(target_agent_dir)
    dst_db = target_agent_dir / "auth.db"

    # Copy DB + WAL (omitting stale -shm) into temp dir so SQLite can recover uncheckpointed
    # WAL frames cleanly without ever touching ~/.omp/agent/agent.db.
    with tempfile.TemporaryDirectory(prefix="omp-pack-auth-") as tmp:
        snap = Path(tmp) / "src.db"
        shutil.copy2(source_db, snap)
        wal = Path(f"{source_db}-wal")
        if wal.is_file():
            shutil.copy2(wal, Path(f"{snap}-wal"))
        src = sqlite3.connect(str(snap))
        src.execute("PRAGMA query_only = ON")
        dst = sqlite3.connect(str(dst_db))
        try:
            dst.executescript(MINIMAL_AUTH_SCHEMA)
            ver = src.execute("SELECT version FROM auth_schema_version WHERE id = 1").fetchone()
            if ver:
                dst.execute("INSERT OR REPLACE INTO auth_schema_version (id, version) VALUES (1, ?)", (ver[0],))
            cols = [r[1] for r in src.execute("PRAGMA table_info(auth_credentials)").fetchall()]
            wanted = [
                c for c in (
                    "provider", "credential_type", "data", "salt",
                    "disabled_cause", "identity_key", "created_at", "updated_at",
                )
                if c in cols
            ]
            col_sql = ", ".join(wanted)
            placeholders = ", ".join("?" for _ in wanted)
            has_disabled_col = "disabled_cause" in cols
            order_sql = " ORDER BY id ASC" if "id" in cols else ""
            where_sql = "provider = ? AND disabled_cause IS NULL" if has_disabled_col else "provider = ?"
            rows = src.execute(
                f"SELECT {col_sql} FROM auth_credentials WHERE {where_sql}{order_sql}",
                (KIMI_PROVIDER,),
            ).fetchall()
            if not rows:
                disabled_cnt = (
                    src.execute(
                        "SELECT COUNT(*) FROM auth_credentials WHERE provider = ? AND disabled_cause IS NOT NULL",
                        (KIMI_PROVIDER,),
                    ).fetchone()[0]
                    if has_disabled_col else 0
                )
                hint = f" ({disabled_cnt} disabled row(s) skipped)" if disabled_cnt else ""
                raise RuntimeError(
                    f"no active `{KIMI_PROVIDER}` credential rows found in {source_db}{hint}; "
                    "run `/login kimi-code`, or pass --kimi-api-key or --no-kimi-auth"
                )
            dst.executemany(
                f"INSERT INTO auth_credentials ({col_sql}) VALUES ({placeholders})",
                rows,
            )
            dst.commit()
            type_idx = wanted.index("credential_type")
            salt_idx = wanted.index("salt") if "salt" in wanted else -1
            source_kind = str(rows[0][type_idx])
            has_sealed = salt_idx >= 0 and any(r[salt_idx] is not None for r in rows)
            disabled_cause = None
        finally:
            src.close()
            dst.close()

    copied_dev_id = False
    dev_id = source_db.parent / "kimi-device-id"
    if dev_id.is_file():
        shutil.copy2(dev_id, target_agent_dir / "kimi-device-id")
        copied_dev_id = True

    warnings: list[str] = []
    if disabled_cause:
        warnings.append(f"source kimi-code row is marked disabled ({disabled_cause}); run `/login` and re-pack")
    if source_kind == "oauth":
        warnings.append(
            "injected kimi-code credential is OAuth (sealed via Windows Credential Manager if salt!=NULL); "
            "OAuth refresh tokens are single-use and machine-bound — re-run `/login` + `bun run package:portable` if expired"
        )
    elif has_sealed:
        warnings.append("injected kimi-code credential is sealed via Windows Credential Manager (same-machine user only)")

    return KimiAuthReport(
        injected=True,
        source_kind=source_kind,
        row_count=len(rows),
        copied_device_id=copied_dev_id,
        disabled_cause=disabled_cause,
        warning="; ".join(warnings) if warnings else None,
    )


def verify_packaged_bundle(pkg_dir: Path, *, expect_kimi: bool, default_model: str) -> dict[str, object]:
    auth_db = pkg_dir / "data" / "agent" / "auth.db"
    providers: list[str] = []
    if expect_kimi:
        if not auth_db.is_file():
            raise RuntimeError(f"expected injected auth.db missing: {auth_db}")
        conn = sqlite3.connect(str(auth_db))
        conn.execute("PRAGMA query_only = ON")
        try:
            providers = [r[0] for r in conn.execute("SELECT DISTINCT provider FROM auth_credentials").fetchall()]
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        finally:
            conn.close()
        if providers != [KIMI_PROVIDER]:
            raise RuntimeError(f"auth.db must contain ONLY [{KIMI_PROVIDER}], got {providers}")
        extra_tables = sorted(t for t in tables if t not in AUTH_TABLES and t != "sqlite_sequence")
        if extra_tables:
            raise RuntimeError(f"auth.db leaked unrelated tables: {extra_tables}")
    elif auth_db.exists():
        raise RuntimeError(f"--no-kimi-auth package must not contain auth.db: {auth_db}")

    with tempfile.TemporaryDirectory(prefix="omp-pack-verify-") as tmp:
        tmp_root = Path(tmp)
        agent_dir = tmp_root / "agent"
        agent_dir.mkdir(parents=True, exist_ok=True)
        if expect_kimi:
            shutil.copy2(auth_db, agent_dir / "auth.db")
            dev_id = pkg_dir / "data" / "agent" / "kimi-device-id"
            if dev_id.is_file():
                shutil.copy2(dev_id, agent_dir / "kimi-device-id")
        env = os.environ.copy()
        scrub_set = set(AMBIENT_PROVIDER_ENV_KEYS)
        for k in list(env):
            up = k.upper()
            if up in scrub_set or up.endswith(("_API_KEY", "_AUTH_TOKEN", "_OAUTH_TOKEN", "_API_BASE", "_BASE_URL")):
                env.pop(k, None)
        env.update({
            "HOME": str(tmp_root),
            "USERPROFILE": str(tmp_root),
            "OMP_BOT_HOME": str(tmp_root),
            "PI_CODING_AGENT_DIR": str(agent_dir),
            "OMP_DAEMON_DIR": str(tmp_root / "daemon"),
            "TEMP": str(tmp_root / "tmp"),
            "TMP": str(tmp_root / "tmp"),
            "PI_NATIVES_DIR": str(pkg_dir / "runtime" / "native"),
        })
        if expect_kimi:
            env["OMP_DEFAULT_MODEL"] = default_model
        (tmp_root / "tmp").mkdir(parents=True, exist_ok=True)
        bun_exe = pkg_dir / "bun" / "bun.exe"
        worker_cli = pkg_dir / "runtime" / "omp-worker" / "cli.js"
        req = json.dumps({
            "id": 1,
            "method": "probe_auth",
            "params": {"agentDir": str(agent_dir), "authFile": str(agent_dir / "auth.db")},
        }) + "\n"
        proc = subprocess.run(
            [str(bun_exe), str(worker_cli), "--stdio"],
            input=req,
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=str(pkg_dir),
            env=env,
            timeout=30,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"bundled worker probe_auth failed (exit {proc.returncode}): {proc.stderr.strip()}")
        resp_line = next((ln for ln in proc.stdout.splitlines() if ln.strip().startswith("{")), "")
        if not resp_line:
            raise RuntimeError(f"bundled worker produced no JSON response; stderr={proc.stderr.strip()}")
        resp = json.loads(resp_line)
        result = resp.get("result") or {}
        if expect_kimi and (not result.get("configured") or result.get("provider") != KIMI_PROVIDER):
            raise RuntimeError(f"bundled probe_auth did not resolve kimi-code: {resp}")
        return {"providers_in_auth_db": providers, "probe_auth": result}


def build_catboy_cmd(default_model: str | None) -> str:
    model_line = (
        f'if not defined OMP_DEFAULT_MODEL set "OMP_DEFAULT_MODEL={default_model}"\r\n'
        if default_model else ""
    )
    return (
        "@echo off\r\n"
        "setlocal\r\n"
        'cd /d "%~dp0"\r\n\r\n'
        'if not defined OMP_BOT_HOME set "OMP_BOT_HOME=%~dp0data"\r\n'
        'if not defined PI_CODING_AGENT_DIR set "PI_CODING_AGENT_DIR=%OMP_BOT_HOME%\\agent"\r\n'
        'if not defined OMP_DAEMON_DIR set "OMP_DAEMON_DIR=%OMP_BOT_HOME%\\daemon"\r\n'
        f"{model_line}\r\n"
        'set "OMP_BUN_BIN=%~dp0bun\\bun.exe"\r\n'
        'set "OMP_WORKER_CLI=%~dp0runtime\\omp-worker\\cli.js"\r\n'
        'set "PI_NATIVES_DIR=%~dp0runtime\\native"\r\n'
        'set "PATH=%~dp0bun;%PATH%"\r\n\r\n'
        'if not exist "%OMP_BOT_HOME%" mkdir "%OMP_BOT_HOME%" >nul 2>nul\r\n\r\n'
        '"%~dp0omp-app.exe" %*\r\n'
        'set "EXIT_CODE=%ERRORLEVEL%"\r\n'
        'if not "%EXIT_CODE%"=="0" (\r\n'
        "  echo.\r\n"
        "  echo Catboy exited with code %EXIT_CODE%.\r\n"
        "  pause\r\n"
        ")\r\n"
        "exit /b %EXIT_CODE%\r\n"
    )


def build_readme(commit_sha: str, bun_ver: str, auth_report: KimiAuthReport, default_model: str) -> str:
    ts = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %z")
    auth_note = (
        f"- 临时内置 `kimi-code` 凭据（`data\\agent\\auth.db`，仅含 `kimi-code` 记录，类型 `{auth_report.source_kind}`），"
        f"并在 `Catboy.cmd` 默认设置 `OMP_DEFAULT_MODEL={default_model}`，直至 M5.1/M5.2 配置界面落地后移除。\n"
        if auth_report.injected else
        "- 本包未注入默认凭据（`--no-kimi-auth`），请在欢迎页配置 Provider / API Key 或设置环境变量。\n"
    )
    warn_line = f"- 注意：{auth_report.warning}\n" if auth_report.warning else ""
    return (
        "Catboy (omp-bot 4.0) - Wave 1 便携运行包 (win32-x64)\n"
        "=================================================\n\n"
        f"构建基准: dev4.0 @ {commit_sha}\n"
        f"构建时间: {ts}\n"
        "打包范围: 波次 1 (M0.1-M0.2 + M1.1-M1.4 · HTML 原型对齐复核版)\n\n"
        "启动方式\n--------\n"
        "1. 解压到任意目录后，直接双击 `Catboy.cmd` 启动。\n"
        "2. 请保持目录结构完整（不要单独移走 `omp-app.exe`，它依赖同级的 `bun\\` 与 `runtime\\`）。\n"
        f"3. 本包已内置 Bun {bun_ver} 与 `pi_natives.win32-x64.node`，目标 Windows x64 机器无需预装 Bun 或 Node。\n\n"
        "数据隔离与临时鉴权\n------------------\n"
        "- 默认将数据库 (`mtp.db`)、会话记录、配置与缓存保存在本目录的 `data\\` 下，不会读写 `%USERPROFILE%\\.omp\\`。\n"
        f"{auth_note}"
        f"{warn_line}"
        "- 若需重新打包并在重新 `/login kimi-code` 后更新内置凭据，在仓库根目录运行 `bun run package:portable`。\n"
    )


def create_zip(pkg_dir: Path, zip_path: Path) -> None:
    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for file_path in sorted(pkg_dir.rglob("*")):
            if file_path.is_file():
                arc = file_path.relative_to(pkg_dir.parent).as_posix()
                zf.write(file_path, arc)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name", default="catboy-dev4.0-wave1-win32-x64", help="Output package directory/zip base name")
    parser.add_argument("--out-dir", type=Path, default=REPO_ROOT / "dist", help="Destination dist directory")
    parser.add_argument("--target-dir", type=Path, default=None, help="Optional Cargo target dir (CARGO_TARGET_DIR)")
    parser.add_argument("--default-model", default=DEFAULT_MODEL, help="Default OMP_DEFAULT_MODEL for Catboy.cmd")
    parser.add_argument("--auth-source", type=Path, default=Path.home() / ".omp" / "agent" / "agent.db")
    parser.add_argument("--kimi-api-key", default=os.environ.get("OMP_PACK_KIMI_API_KEY", ""))
    parser.add_argument("--no-kimi-auth", action="store_true", help="Disable temporary kimi-code auth injection")
    parser.add_argument("--skip-build", action="store_true", help="Reuse existing release omp-app.exe")
    parser.add_argument("--skip-zip", action="store_true", help="Skip creating .zip archive")
    parser.add_argument("--skip-verify", action="store_true", help="Skip post-package worker probe_auth verification")
    args = parser.parse_args(argv)

    bun_bin = Path(shutil.which("bun") or "")
    if not bun_bin.is_file():
        raise RuntimeError("`bun` executable not found in PATH")
    bun_ver = subprocess.check_output([str(bun_bin), "--version"], text=True).strip()
    natives_node = REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "natives" / "native" / "pi_natives.win32-x64.node"
    if not natives_node.is_file():
        raise RuntimeError(f"native addon missing: {natives_node} (run `py -3 -X utf8 scripts/setup.py`)")

    target_dir = args.target_dir or Path(os.environ.get("CARGO_TARGET_DIR") or (REPO_ROOT / "target"))
    if not args.skip_build:
        _run(
            ["cargo", "build", "--release", "-p", "omp-app", "--locked", "--offline"],
            cwd=REPO_ROOT,
            use_msvc=True,
            env={"CARGO_TARGET_DIR": str(target_dir)},
        )
    exe_src = target_dir / "release" / "omp-app.exe"
    if not exe_src.is_file():
        raise RuntimeError(f"release binary not found: {exe_src}")

    pkg_dir = args.out_dir.resolve() / args.name
    if pkg_dir.exists():
        shutil.rmtree(pkg_dir)
    for rel in ("bun", "data/agent", "runtime/native", "runtime/omp-worker/src"):
        (pkg_dir / rel).mkdir(parents=True, exist_ok=True)

    shutil.copy2(exe_src, pkg_dir / "omp-app.exe")
    shutil.copy2(bun_bin, pkg_dir / "bun" / "bun.exe")
    shutil.copy2(natives_node, pkg_dir / "runtime" / "native" / natives_node.name)

    _run(
        [
            str(bun_bin), "build",
            str(REPO_ROOT / "runtime" / "omp-worker" / "src" / "cli.ts"),
            "--target=bun",
            f"--outdir={pkg_dir / 'runtime' / 'omp-worker'}",
            "--entry-naming=cli.js",
            "--external=onnxruntime-node",
            "--external=omp-legacy-pi-modules",
        ],
        cwd=REPO_ROOT,
    )
    (pkg_dir / "runtime" / "omp-worker" / "src" / "cli.ts").write_text('import "../cli.js";\r\n', encoding="utf-8", newline="")

    if args.no_kimi_auth:
        auth_report = KimiAuthReport(False, "none", 0, False, None, None)
    elif args.kimi_api_key.strip():
        auth_report = inject_kimi_api_key(pkg_dir / "data" / "agent", args.kimi_api_key)
    else:
        auth_report = inject_kimi_from_source_db(args.auth_source, pkg_dir / "data" / "agent")

    commit_sha = _git_output(["rev-parse", "HEAD"], REPO_ROOT)
    (pkg_dir / "Catboy.cmd").write_text(
        build_catboy_cmd(args.default_model if auth_report.injected else None),
        encoding="utf-8",
        newline="",
    )
    (pkg_dir / "README.txt").write_text(
        build_readme(commit_sha, bun_ver, auth_report, args.default_model),
        encoding="utf-8",
    )

    if auth_report.warning:
        print(f"[WARN] {auth_report.warning}", file=sys.stderr)

    if not args.skip_verify:
        v = verify_packaged_bundle(pkg_dir, expect_kimi=auth_report.injected, default_model=args.default_model)
        print(f"[VERIFY] {json.dumps(v, ensure_ascii=False)}")

    if not args.skip_zip:
        zip_path = args.out_dir.resolve() / f"{args.name}.zip"
        create_zip(pkg_dir, zip_path)
        size_mb = zip_path.stat().st_size / (1024 * 1024)
        print(f"[ZIP] {zip_path} ({size_mb:.1f} MiB)")

    print(f"[PASS] Packaged {pkg_dir} (commit={commit_sha[:7]}, kimi_auth={auth_report.source_kind}, rows={auth_report.row_count})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
