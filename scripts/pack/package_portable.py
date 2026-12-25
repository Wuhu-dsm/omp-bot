#!/usr/bin/env python3
"""Build a portable win32-x64 Catboy (omp-bot 4.0) bundle under dist/.

Temporary packaging policy (docs/decisions.md, until M5.1/M5.2 config UI lands):
read supported keys (`XAI_OAUTH_TOKEN`, `XAI_API_KEY`, `KIMI_API_KEY`) locally
from `.env.local` / `.env` (or process env), inject unsealed `api_key` rows into
`<pkg>/data/agent/auth.db`, and default `OMP_DEFAULT_MODEL` in `Catboy.cmd`
(`xai-oauth/grok-4.6` > `xai/grok-4.6` > `kimi-code/k3.2-flash`). Never touch
`~/.omp/` and never commit `dist/` or credentials to Git.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

PACK_DIR = Path(__file__).resolve().parent
if str(PACK_DIR) not in sys.path:
    sys.path.insert(0, str(PACK_DIR))

from auth_inject import (  # noqa: E402
    AuthReport,
    resolve_auth_for_pack,
    validate_default_model,
    verify_auth_db,
)

REPO_ROOT = PACK_DIR.parents[1]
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


def _git_output(args: list[str], cwd: Path) -> str:
    proc = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=False)
    return proc.stdout.strip() if proc.returncode == 0 else "unknown"


def _find_vcvars64() -> Path | None:
    scripts_dir = str(REPO_ROOT / "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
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


def verify_packaged_bundle(
    pkg_dir: Path,
    *,
    expect_auth: bool,
    expected_providers: tuple[str, ...],
    default_model: str | None,
) -> dict[str, object]:
    providers = verify_auth_db(pkg_dir, expect_auth=expect_auth, expected_providers=expected_providers)
    auth_db = pkg_dir / "data" / "agent" / "auth.db"

    with tempfile.TemporaryDirectory(prefix="omp-pack-verify-") as tmp:
        tmp_root = Path(tmp)
        agent_dir = tmp_root / "agent"
        agent_dir.mkdir(parents=True, exist_ok=True)
        if expect_auth:
            shutil.copy2(auth_db, agent_dir / "auth.db")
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
            "TMPDIR": str(tmp_root / "tmp"),
            "PI_NATIVES_DIR": str(pkg_dir / "runtime" / "native"),
        })
        if expect_auth and default_model:
            env["OMP_DEFAULT_MODEL"] = default_model
        else:
            env.pop("OMP_DEFAULT_MODEL", None)
        for sub in ("sessions", "daemon", "tmp", "workspace"):
            (tmp_root / sub).mkdir(parents=True, exist_ok=True)

        bun_exe = pkg_dir / "bun" / "bun.exe"
        worker_cli = pkg_dir / "runtime" / "omp-worker" / "cli.js"
        reqs = [
            {"id": 1, "method": "probe_auth", "params": {"agentDir": str(agent_dir), "authFile": str(agent_dir / "auth.db")}},
            {
                "id": 2,
                "method": "open_session",
                "params": {
                    "sessionId": "pack-verify-1",
                    "cwd": str(tmp_root / "workspace"),
                    "agentDir": str(agent_dir),
                    "sessionDir": str(tmp_root / "sessions"),
                    "authFile": str(agent_dir / "auth.db"),
                    "mode": "full_repo",
                    "readOnly": False,
                    "startMeta": {
                        "source": "desktop", "channel_id": "local", "thread_id": "pack-verify-1",
                        "requester": "package-verify", "policy_profile": "default",
                    },
                },
            },
            {"id": 3, "method": "evict_cold", "params": {"sessionId": "pack-verify-1"}},
            {"id": 4, "method": "shutdown", "params": {}},
        ]
        proc = subprocess.run(
            [str(bun_exe), "--no-env-file", str(worker_cli), "--stdio"],
            input="\n".join(json.dumps(r) for r in reqs) + "\n",
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=str(tmp_root / "workspace"),
            env=env,
            timeout=45,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"bundled worker verification failed (exit {proc.returncode}): {proc.stderr.strip()}")
        by_id: dict[int, dict[str, object]] = {}
        for ln in proc.stdout.splitlines():
            s = ln.strip()
            if s.startswith("{"):
                msg = json.loads(s)
                if isinstance(msg.get("id"), int):
                    by_id[msg["id"]] = msg
        for rid in (1, 2, 3, 4):
            if rid not in by_id or by_id[rid].get("error"):
                raise RuntimeError(f"bundled worker RPC id={rid} failed: {by_id.get(rid)}; stderr={proc.stderr.strip()}")
        probe_res = by_id[1].get("result") or {}
        open_res = by_id[2].get("result") or {}
        expected_provider = validate_default_model(default_model, providers) if expect_auth else None
        if expect_auth and (not probe_res.get("configured") or probe_res.get("provider") != expected_provider):
            raise RuntimeError(f"bundled probe_auth did not resolve {expected_provider}: {by_id[1]}")
        if open_res.get("temperature") != "hot" or not open_res.get("sessionFile"):
            raise RuntimeError(f"bundled open_session did not boot hot session: {by_id[2]}")
        open_auth = open_res.get("auth") or {}
        if expect_auth and (not open_auth.get("configured") or open_auth.get("provider") != expected_provider):
            raise RuntimeError(f"bundled open_session auth mismatch (expected {expected_provider}): {by_id[2]}")
        if (by_id[3].get("result") or {}).get("ok") is not True:
            raise RuntimeError(f"bundled evict_cold returned non-ok: {by_id[3]}")
        if (by_id[4].get("result") or {}).get("ok") is not True:
            raise RuntimeError(f"bundled shutdown returned non-ok: {by_id[4]}")
        return {
            "providers_in_auth_db": providers,
            "probe_auth": probe_res,
            "open_session": {"temperature": open_res.get("temperature"), "auth": open_auth},
        }


def build_catboy_cmd(default_model: str | None) -> str:
    model_line = (
        f'if not defined OMP_DEFAULT_MODEL set "OMP_DEFAULT_MODEL={default_model}"\r\n'
        if default_model else ""
    )
    return (
        "@echo off\r\n"
        "setlocal\r\n\r\n"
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


def build_readme(commit_sha: str, bun_ver: str, auth_report: AuthReport, default_model: str | None) -> str:
    ts = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %z")
    prov_list = ", ".join(auth_report.providers)
    auth_note = (
        f"- 临时内置 `{prov_list}` 凭据（`data\\agent\\auth.db`，类型 `api_key`），"
        f"并在 `Catboy.cmd` 默认设置 `OMP_DEFAULT_MODEL={default_model}`，直至 M5.1/M5.2 配置界面落地后移除。\n"
        if auth_report.injected else
        "- 本包未注入默认凭据（`--no-auth`），请在欢迎页配置 Provider / API Key 或设置环境变量。\n"
    )
    warn_line = f"- 注意：{auth_report.warning}\n" if auth_report.warning else ""
    return (
        "Catboy (omp-bot 4.0) - Wave 1 便携运行包 (win32-x64)\n"
        "=================================================\n\n"
        f"构建基准: dev4.0 @ {commit_sha}\n"
        f"构建时间: {ts}\n"
        "打包范围: 波次 1 (M0.1-M0.2 + M1.1-M1.4 · HTML 原型对齐复核版)\n\n"
        "启动方式\n--------\n"
        "1. 解压到任意目录后，双击 `Catboy.cmd` 或 `omp-app.exe` 启动，或在任意项目目录的终端执行 `<解压目录>\\Catboy.cmd` 以当前项目为默认工作区。\n"
        "2. 请保持目录结构完整（不要单独移走 `omp-app.exe`，它会自动定位同级的 `bun\\`、`runtime\\` 与 `data\\`）。\n"
        f"3. 本包已内置 Bun {bun_ver} 与 `pi_natives.win32-x64.node`，目标 Windows x64 机器无需预装 Bun 或 Node。\n\n"
        "数据隔离与临时鉴权\n------------------\n"
        "- 默认将数据库 (`mtp.db`)、会话记录、配置与缓存保存在本目录的 `data\\` 下，不会读写 `%USERPROFILE%\\.omp\\`。\n"
        f"{auth_note}"
        f"{warn_line}"
        "- 若需更新内置凭据，请将 `XAI_API_KEY`、`XAI_OAUTH_TOKEN` 或 `KIMI_API_KEY` 写入仓库根目录 `.env.local`（参考 `.env.example`），然后运行 `bun run package:portable`。\n"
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
    parser.add_argument("--default-model", default="", help="Override default OMP_DEFAULT_MODEL for Catboy.cmd")
    parser.add_argument("--env-file", type=Path, default=None, help="Explicit .env file with XAI_API_KEY / XAI_OAUTH_TOKEN / KIMI_API_KEY")
    parser.add_argument("--no-auth", "--no-kimi-auth", dest="no_auth", action="store_true", help="Disable temporary auth injection")
    parser.add_argument("--skip-build", action="store_true", help="Reuse existing release omp-app.exe")
    parser.add_argument("--skip-zip", action="store_true", help="Skip creating .zip archive")
    parser.add_argument("--skip-verify", action="store_true", help="Skip post-package worker verification")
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
    for rel in ("bun", "data/agent", "runtime/native", "runtime/omp-worker"):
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

    auth_report, auth_source_label = resolve_auth_for_pack(
        repo_root=REPO_ROOT,
        target_agent_dir=pkg_dir / "data" / "agent",
        env_file=args.env_file,
        no_auth=args.no_auth,
    )
    default_model = (args.default_model.strip() or auth_report.default_model) if auth_report.injected else None
    if auth_report.injected:
        validate_default_model(default_model, auth_report.providers)
    print(f"[AUTH] {auth_source_label} default_model={default_model or 'none'}")

    commit_sha = _git_output(["rev-parse", "HEAD"], REPO_ROOT)
    (pkg_dir / "Catboy.cmd").write_text(
        build_catboy_cmd(default_model),
        encoding="utf-8",
        newline="",
    )
    (pkg_dir / "README.txt").write_text(
        build_readme(commit_sha, bun_ver, auth_report, default_model),
        encoding="utf-8",
    )

    if auth_report.warning:
        print(f"[WARN] {auth_report.warning}", file=sys.stderr)

    if not args.skip_verify:
        v = verify_packaged_bundle(
            pkg_dir,
            expect_auth=auth_report.injected,
            expected_providers=auth_report.providers,
            default_model=default_model,
        )
        print(f"[VERIFY] {json.dumps(v, ensure_ascii=False)}")

    if not args.skip_zip:
        zip_path = args.out_dir.resolve() / f"{args.name}.zip"
        create_zip(pkg_dir, zip_path)
        size_mb = zip_path.stat().st_size / (1024 * 1024)
        print(f"[ZIP] {zip_path} ({size_mb:.1f} MiB)")

    print(f"[PASS] Packaged {pkg_dir} (commit={commit_sha[:7]}, providers={','.join(auth_report.providers) or 'none'}, rows={auth_report.row_count})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
