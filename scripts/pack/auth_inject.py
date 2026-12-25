"""Temporary `kimi-code` API key auth DB injection & validation for portable packages.

Policy (docs/decisions.md, until M5.1/M5.2 config UI lands): load `KIMI_API_KEY`
locally from `.env.local` / `.env` (or process env) and write a single unsealed
`api_key` row (`salt = NULL`) into `<pkg>/data/agent/auth.db`. Never copy
`~/.omp/agent/agent.db`, never echo secrets, and never commit credentials to Git.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import sqlite3
import sys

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
    warning: str | None


def _clear_agent_auth_files(target_agent_dir: Path) -> None:
    for name in ("auth.db", "auth.db-wal", "auth.db-shm"):
        p = target_agent_dir / name
        if p.exists():
            p.unlink()


def inject_kimi_api_key(target_agent_dir: Path, api_key: str) -> KimiAuthReport:
    key = api_key.strip()
    if not key:
        raise RuntimeError("kimi-code API key must not be empty")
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
    return KimiAuthReport(
        True,
        "api_key",
        1,
        "injected kimi-code api_key is stored in plaintext inside data/agent/auth.db; use only for local testing or controlled sharing",
    )


def parse_dotenv_key(dotenv_path: Path, key: str) -> str | None:
    """Read one KEY=VALUE entry from a .env file without logging or echoing its value."""
    text = dotenv_path.read_text(encoding="utf-8-sig")
    value: str | None = None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        line = re.sub(r"^export\s+", "", line)
        eq = line.find("=")
        if eq <= 0 or line[:eq].strip() != key:
            continue
        rhs = line[eq + 1 :].strip()
        if not rhs or rhs.startswith("#"):
            value = None
        elif rhs[0] in ("'", '"'):
            quote = rhs[0]
            chars: list[str] = []
            i = 1
            closed = False
            while i < len(rhs):
                ch = rhs[i]
                if quote == '"' and ch == "\\" and i + 1 < len(rhs) and rhs[i + 1] in ('"', "\\"):
                    chars.append(rhs[i + 1])
                    i += 2
                    continue
                if ch == quote:
                    rest = rhs[i + 1 :].strip()
                    if rest and not rest.startswith("#"):
                        raise RuntimeError(f"invalid trailing characters after quoted {key} in {dotenv_path.name}")
                    closed = True
                    break
                chars.append(ch)
                i += 1
            if not closed:
                raise RuntimeError(f"unterminated quote for {key} in {dotenv_path.name}")
            value = "".join(chars).strip() or None
        else:
            comment_idx = rhs.find(" #")
            if comment_idx >= 0:
                rhs = rhs[:comment_idx]
            tab_comment_idx = rhs.find("\t#")
            if tab_comment_idx >= 0:
                rhs = rhs[:tab_comment_idx]
            value = rhs.strip() or None
    return value


def resolve_kimi_api_key_from_dotenv(
    repo_root: Path,
    env_file: Path | None = None,
) -> tuple[str | None, Path | None]:
    if env_file is not None:
        if not env_file.is_file():
            raise RuntimeError(f"env file not found: {env_file}")
        found = parse_dotenv_key(env_file, "KIMI_API_KEY")
        return (found, env_file) if found else (None, env_file)
    for name in (".env.local", ".env"):
        cand = repo_root / name
        if cand.is_file():
            found = parse_dotenv_key(cand, "KIMI_API_KEY")
            if found:
                return found, cand
    return None, None


def resolve_kimi_auth_for_pack(
    *,
    repo_root: Path,
    target_agent_dir: Path,
    env_file: Path | None = None,
    no_kimi_auth: bool = False,
    environ: dict[str, str] | None = None,
) -> tuple[KimiAuthReport, str]:
    """Resolve temporary kimi-code auth injection (`no_kimi_auth > dotenv > env:KIMI_API_KEY`).

    Returns `(report, redacted_source_label)`. Never includes secret values in the label.
    """
    env = os.environ if environ is None else environ
    if no_kimi_auth:
        return KimiAuthReport(False, "none", 0, None), "disabled"
    dotenv_key, dotenv_path = resolve_kimi_api_key_from_dotenv(repo_root, env_file)
    if env_file is not None and not dotenv_key:
        raise RuntimeError(f"KIMI_API_KEY missing or empty in {env_file}")
    if dotenv_key and dotenv_path is not None:
        return inject_kimi_api_key(target_agent_dir, dotenv_key), f"dotenv:{dotenv_path.name}"
    ambient_kimi = env.get("KIMI_API_KEY", "").strip()
    if ambient_kimi:
        return inject_kimi_api_key(target_agent_dir, ambient_kimi), "env:KIMI_API_KEY"
    raise RuntimeError(
        "KIMI_API_KEY not found in .env.local, .env, or environment; "
        "copy .env.example to .env.local and fill in KIMI_API_KEY, or pass --no-kimi-auth"
    )


def verify_auth_db(pkg_dir: Path, *, expect_kimi: bool) -> list[str]:
    auth_db = pkg_dir / "data" / "agent" / "auth.db"
    if not expect_kimi:
        if auth_db.exists():
            raise RuntimeError(f"--no-kimi-auth package must not contain auth.db: {auth_db}")
        return []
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
    return providers


def _cli_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Local kimi-code auth DB helper (value redacted).")
    parser.add_argument("--seed-ui-qa", type=Path, required=True, help="Target ephemeral agent dir")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--required", action="store_true", help="Fail if KIMI_API_KEY is not found")
    args = parser.parse_args(argv)

    key, src = resolve_kimi_api_key_from_dotenv(args.repo_root, args.env_file)
    if not key:
        if args.required:
            where = str(args.env_file) if args.env_file is not None else f"{args.repo_root / '.env.local'} or .env"
            raise RuntimeError(f"KIMI_API_KEY missing or empty in {where}")
        print("API_KEY_NONE")
        return 0
    inject_kimi_api_key(args.seed_ui_qa, key)
    label = src.name if src is not None else "dotenv"
    print(f"API_KEY_SOURCE={label}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(_cli_main())
    except (RuntimeError, OSError, UnicodeDecodeError, sqlite3.Error) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
