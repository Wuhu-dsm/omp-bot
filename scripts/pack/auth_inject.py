"""Temporary `kimi-code` auth DB extraction & validation for portable packages.

Policy (docs/decisions.md, until M5.1/M5.2 config UI lands): inject ONLY active
`provider = 'kimi-code'` rows into `<pkg>/data/agent/auth.db` (plus sibling
`kimi-device-id`), never copy unrelated providers or tables, and never touch
`~/.omp/agent/agent.db`.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile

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
    copied_device_id: bool
    warning: str | None


def _clear_agent_auth_files(target_agent_dir: Path) -> None:
    for name in ("auth.db", "auth.db-wal", "auth.db-shm", "kimi-device-id"):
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
        False,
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
        if eq <= 0:
            continue
        if line[:eq].strip() != key:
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
                if quote == '"' and ch == "\\" and i + 1 < len(rhs):
                    nxt = rhs[i + 1]
                    if nxt in ('"', "\\"):
                        chars.append(nxt)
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
    source_db: Path,
    cli_api_key: str = "",
    env_file: Path | None = None,
    no_kimi_auth: bool = False,
    environ: dict[str, str] | None = None,
) -> tuple[KimiAuthReport, str]:
    """Resolve temporary kimi-code auth injection in strict precedence order.

    Returns `(report, redacted_source_label)`. Never includes secret values in the label.
    """
    env = os.environ if environ is None else environ
    if no_kimi_auth:
        return KimiAuthReport(False, "none", 0, False, None), "disabled"
    if cli_api_key.strip():
        return inject_kimi_api_key(target_agent_dir, cli_api_key), "cli:--kimi-api-key"
    pack_env_key = env.get("OMP_PACK_KIMI_API_KEY", "").strip()
    if pack_env_key:
        return inject_kimi_api_key(target_agent_dir, pack_env_key), "env:OMP_PACK_KIMI_API_KEY"
    dotenv_key, dotenv_path = resolve_kimi_api_key_from_dotenv(repo_root, env_file)
    if env_file is not None and not dotenv_key:
        raise RuntimeError(f"KIMI_API_KEY missing or empty in {env_file}")
    if dotenv_key and dotenv_path is not None:
        return inject_kimi_api_key(target_agent_dir, dotenv_key), f"dotenv:{dotenv_path.name}"
    ambient_kimi = env.get("KIMI_API_KEY", "").strip()
    if ambient_kimi:
        return inject_kimi_api_key(target_agent_dir, ambient_kimi), "env:KIMI_API_KEY"
    return inject_kimi_from_source_db(source_db, target_agent_dir), f"source_db:{source_db.name}"


def inject_kimi_from_source_db(source_db: Path, target_agent_dir: Path) -> KimiAuthReport:
    if not source_db.is_file():
        raise RuntimeError(
            f"kimi-code auth source DB not found: {source_db} "
            "(pass --auth-source, --kimi-api-key, or --no-kimi-auth)"
        )
    target_agent_dir.mkdir(parents=True, exist_ok=True)
    _clear_agent_auth_files(target_agent_dir)
    dst_db = target_agent_dir / "auth.db"

    # Copy DB + WAL (omitting stale -shm) into temp dir so SQLite recovers uncheckpointed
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
            dst.executemany(f"INSERT INTO auth_credentials ({col_sql}) VALUES ({placeholders})", rows)
            dst.commit()
            type_idx = wanted.index("credential_type")
            salt_idx = wanted.index("salt") if "salt" in wanted else -1
            source_kind = str(rows[0][type_idx])
            has_sealed = salt_idx >= 0 and any(r[salt_idx] is not None for r in rows)
        finally:
            src.close()
            dst.close()

    copied_dev_id = False
    dev_id = source_db.parent / "kimi-device-id"
    if dev_id.is_file():
        shutil.copy2(dev_id, target_agent_dir / "kimi-device-id")
        copied_dev_id = True

    warnings: list[str] = []
    if source_kind == "oauth":
        warnings.append(
            "injected kimi-code credential is OAuth (sealed via Windows Credential Manager if salt!=NULL); "
            "OAuth refresh tokens are single-use and machine-bound; re-run `/login kimi-code` + `bun run package:portable` if expired"
        )
    elif has_sealed:
        warnings.append("injected kimi-code credential is sealed via Windows Credential Manager (same-machine user only)")

    return KimiAuthReport(True, source_kind, len(rows), copied_dev_id, "; ".join(warnings) if warnings else None)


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
