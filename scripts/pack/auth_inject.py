"""Temporary provider API key auth DB injection & validation for portable packages.

Policy (docs/decisions.md, until M5.1/M5.2 config UI lands): load supported keys
(`XAI_OAUTH_TOKEN`, `XAI_API_KEY`, `KIMI_API_KEY`) locally from `.env.local` / `.env`
(or process env) and write unsealed `api_key` rows (`salt = NULL`) into
`<pkg>/data/agent/auth.db`. Never touch `~/.omp/`, never echo secrets, and never
commit credentials to Git.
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

# Priority order determines default OMP_DEFAULT_MODEL when multiple keys are configured.
PROVIDER_SPECS: tuple[tuple[str, str, str], ...] = (
    ("KIMI_API_KEY", "kimi-code", "kimi-code/k3.2-flash"),
    ("XAI_OAUTH_TOKEN", "xai-oauth", "xai-oauth/grok-4.6"),
    ("XAI_API_KEY", "xai", "xai/grok-4.6"),
)
ALLOWED_PROVIDERS: frozenset[str] = frozenset(provider for _, provider, _ in PROVIDER_SPECS)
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
class AuthReport:
    injected: bool
    providers: tuple[str, ...]
    default_model: str | None
    row_count: int
    warning: str | None


def _clear_agent_auth_files(target_agent_dir: Path) -> None:
    for name in ("auth.db", "auth.db-wal", "auth.db-shm"):
        p = target_agent_dir / name
        if p.exists():
            p.unlink()


def pick_default_model(providers: tuple[str, ...] | list[str]) -> str | None:
    present = set(providers)
    for _, provider, default_model in PROVIDER_SPECS:
        if provider in present:
            return default_model
    return None


def validate_default_model(default_model: str | None, providers: tuple[str, ...] | list[str]) -> str:
    raw = (default_model or "").strip()
    slash = raw.find("/")
    if slash <= 0 or slash == len(raw) - 1:
        raise RuntimeError(f"invalid --default-model (expected provider/modelId): {raw!r}")
    provider = raw[:slash].strip()
    model_id = raw[slash + 1 :].strip()
    if not provider or not model_id:
        raise RuntimeError(f"invalid --default-model (expected provider/modelId): {raw!r}")
    if providers and provider not in set(providers):
        raise RuntimeError(f"--default-model provider {provider!r} not in injected providers {list(providers)}")
    return provider


def inject_provider_api_keys(target_agent_dir: Path, entries: dict[str, str]) -> AuthReport:
    ordered: list[tuple[str, str]] = []
    for _, provider, _ in PROVIDER_SPECS:
        val = entries.get(provider, "").strip()
        if val:
            ordered.append((provider, val))
    for provider in entries:
        if provider not in ALLOWED_PROVIDERS:
            raise RuntimeError(f"unsupported auth provider: {provider}")
    if not ordered:
        raise RuntimeError("at least one non-empty provider API key is required")

    target_agent_dir.mkdir(parents=True, exist_ok=True)
    _clear_agent_auth_files(target_agent_dir)
    dst_db = target_agent_dir / "auth.db"
    conn = sqlite3.connect(str(dst_db))
    try:
        conn.executescript(MINIMAL_AUTH_SCHEMA)
        conn.executemany(
            "INSERT INTO auth_credentials (provider, credential_type, data, salt, disabled_cause, identity_key) "
            "VALUES (?, 'api_key', ?, NULL, NULL, NULL)",
            [(provider, json.dumps({"key": key}, separators=(",", ":"))) for provider, key in ordered],
        )
        conn.commit()
    finally:
        conn.close()

    providers = tuple(provider for provider, _ in ordered)
    return AuthReport(
        injected=True,
        providers=providers,
        default_model=pick_default_model(providers),
        row_count=len(ordered),
        warning=(
            f"injected {', '.join(providers)} credential(s) are stored in plaintext inside "
            "data/agent/auth.db; use only for local testing or controlled sharing"
        ),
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


def resolve_dotenv_provider_keys(
    repo_root: Path,
    env_file: Path | None = None,
) -> tuple[dict[str, str], list[str]]:
    """Return `(provider -> key, source_filenames)` without echoing secret values."""
    if env_file is not None:
        if not env_file.is_file():
            raise RuntimeError(f"env file not found: {env_file}")
        found: dict[str, str] = {}
        for env_key, provider, _ in PROVIDER_SPECS:
            val = parse_dotenv_key(env_file, env_key)
            if val:
                found[provider] = val
        return found, [env_file.name] if found else []

    merged: dict[str, str] = {}
    sources: list[str] = []
    # Load base `.env` first so `.env.local` overrides matching keys.
    for name in (".env", ".env.local"):
        cand = repo_root / name
        if not cand.is_file():
            continue
        hit = False
        for env_key, provider, _ in PROVIDER_SPECS:
            val = parse_dotenv_key(cand, env_key)
            if val:
                merged[provider] = val
                hit = True
        if hit:
            sources.append(name)
    return merged, sources


def resolve_auth_for_pack(
    *,
    repo_root: Path,
    target_agent_dir: Path,
    env_file: Path | None = None,
    no_auth: bool = False,
    environ: dict[str, str] | None = None,
) -> tuple[AuthReport, str]:
    """Resolve temporary provider auth injection (`no_auth > dotenv > ambient env`).

    Returns `(report, redacted_source_label)`. Never includes secret values in the label.
    """
    env = os.environ if environ is None else environ
    if no_auth:
        return AuthReport(False, (), None, 0, None), "disabled"

    entries, sources = resolve_dotenv_provider_keys(repo_root, env_file)
    if env_file is not None and not entries:
        keys = ", ".join(k for k, _, _ in PROVIDER_SPECS)
        raise RuntimeError(f"none of [{keys}] found in {env_file}")

    env_used: list[str] = []
    if env_file is None and not entries:
        for env_key, provider, _ in PROVIDER_SPECS:
            val = env.get(env_key, "").strip()
            if val:
                entries[provider] = val
                env_used.append(env_key)

    if not entries:
        keys = ", ".join(k for k, _, _ in PROVIDER_SPECS)
        raise RuntimeError(
            f"none of [{keys}] found in .env.local, .env, or environment; "
            "copy .env.example to .env.local and fill in a key, or pass --no-auth"
        )

    report = inject_provider_api_keys(target_agent_dir, entries)
    src_parts = [f"dotenv:{'+'.join(sources)}"] if sources else []
    if env_used:
        src_parts.append(f"env:{'+'.join(env_used)}")
    label = f"{','.join(src_parts)}[{','.join(report.providers)}]"
    return report, label


def verify_auth_db(
    pkg_dir: Path,
    *,
    expect_auth: bool,
    expected_providers: tuple[str, ...] = (),
) -> list[str]:
    auth_db = pkg_dir / "data" / "agent" / "auth.db"
    if not expect_auth:
        if auth_db.exists():
            raise RuntimeError(f"--no-auth package must not contain auth.db: {auth_db}")
        return []
    if not auth_db.is_file():
        raise RuntimeError(f"expected injected auth.db missing: {auth_db}")
    conn = sqlite3.connect(str(auth_db))
    conn.execute("PRAGMA query_only = ON")
    try:
        providers = sorted(r[0] for r in conn.execute("SELECT DISTINCT provider FROM auth_credentials").fetchall())
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    finally:
        conn.close()
    unknown = [p for p in providers if p not in ALLOWED_PROVIDERS]
    if unknown:
        raise RuntimeError(f"auth.db contains unexpected provider(s): {unknown}")
    if expected_providers and providers != sorted(expected_providers):
        raise RuntimeError(f"auth.db providers {providers} != expected {sorted(expected_providers)}")
    if not providers:
        raise RuntimeError("auth.db contains no credential rows")
    extra_tables = sorted(t for t in tables if t not in AUTH_TABLES and t != "sqlite_sequence")
    if extra_tables:
        raise RuntimeError(f"auth.db leaked unrelated tables: {extra_tables}")
    return providers


def _cli_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Local provider auth DB helper (value redacted).")
    parser.add_argument("--seed-ui-qa", type=Path, required=True, help="Target ephemeral agent dir")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--required", action="store_true", help="Fail if no supported key is found")
    args = parser.parse_args(argv)

    entries, sources = resolve_dotenv_provider_keys(args.repo_root, args.env_file)
    if not entries:
        if args.required:
            keys = ", ".join(k for k, _, _ in PROVIDER_SPECS)
            where = str(args.env_file) if args.env_file is not None else f"{args.repo_root / '.env.local'} or .env"
            raise RuntimeError(f"none of [{keys}] found in {where}")
        print("API_KEY_NONE")
        return 0
    report = inject_provider_api_keys(args.seed_ui_qa, entries)
    src = "+".join(sources) if sources else "dotenv"
    print(f"API_KEY_SOURCE={src}[{','.join(report.providers)}]")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(_cli_main())
    except (RuntimeError, OSError, UnicodeDecodeError, sqlite3.Error) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
