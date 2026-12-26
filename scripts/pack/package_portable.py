#!/usr/bin/env python3
"""Build a portable win32-x64 Catboy (omp-bot 4.0) bundle under dist/.

Temporary packaging policy (docs/decisions.md, until M5.1/M5.2 config UI lands):
read supported keys (`KIMI_API_KEY`, `XAI_OAUTH_TOKEN`, `XAI_API_KEY`) locally
from `.env.local` / `.env` (or process env), inject unsealed `api_key` rows into
`<pkg>/data/agent/auth.db`, and default `OMP_DEFAULT_MODEL` in `Catboy.cmd`
(`kimi-code/k3.2-flash` > `xai-oauth/grok-4.6` > `xai/grok-4.6`). Never touch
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
import zipfile

PACK_DIR = Path(__file__).resolve().parent
if str(PACK_DIR) not in sys.path:
    sys.path.insert(0, str(PACK_DIR))

from auth_inject import (  # noqa: E402
    AuthReport,
    resolve_auth_for_pack,
    validate_default_model,
)
from loopback_verify import run_packaged_loopback_self_test  # noqa: E402
from worker_bundle import ADDON, ENGINE, SCRIPT, build_command, stage_runtime  # noqa: E402

REPO_ROOT = PACK_DIR.parents[1]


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
    return run_packaged_loopback_self_test(
        pkg_dir,
        expect_auth=expect_auth,
        expected_providers=expected_providers,
        default_model=default_model,
    )


def clean_old_bundles(out_dir: Path, keep_name: str) -> list[str]:
    removed: list[str] = []
    if not out_dir.is_dir():
        return removed
    keep_zip = f"{keep_name}.zip"
    for item in sorted(out_dir.iterdir()):
        if not item.name.startswith("catboy-"):
            continue
        if item.name in (keep_name, keep_zip):
            continue
        if item.is_dir():
            shutil.rmtree(item)
            removed.append(item.name)
        elif item.is_file() and item.suffix.lower() == ".zip":
            item.unlink()
            removed.append(item.name)
    return removed


def build_catboy_cmd(default_model: str | None, worker_format: str = "bytecode") -> str:
    entry = ENGINE if worker_format == "bytecode" else SCRIPT
    bun_env = (
        'set "OMP_BUN_BIN=%~dp0bun\\bun.exe"\r\n'
        'set "PATH=%~dp0bun;%PATH%"\r\n'
        if worker_format == "js" else 'set "OMP_BUN_BIN="\r\n'
    )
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
        f'{bun_env}set "OMP_WORKER_CLI=%~dp0{entry}"\r\n'
        'set "PI_NATIVES_DIR=%~dp0runtime\\native"\r\n\r\n'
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


def build_readme(commit_sha: str, bun_ver: str, auth_report: AuthReport, default_model: str | None,
                 worker_format: str = "bytecode") -> str:
    ts = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %z")
    prov_list = ", ".join(auth_report.providers)
    worker = "omp-engine.exe（ESM 拆包及预编译字节码）" if worker_format == "bytecode" else "bun.exe + cli.js"
    auth_note = (
        f"- 临时内置 `{prov_list}` 凭据（`data\\agent\\auth.db`，类型 `api_key`），"
        f"并在 `Catboy.cmd` 默认设置 `OMP_DEFAULT_MODEL={default_model}`。本包含明文凭据，仅限本人使用，请勿转发。\n"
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
        "2. 请保持解压后的目录结构完整，应用会自动定位同级的 `runtime\\` 与 `data\\`。\n"
        f"3. Worker 使用 {worker}，内置 Bun {bun_ver} 和 `pi_natives.win32-x64.node`，无需预装 Bun 或 Node。\n\n"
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
    parser.add_argument("--worker-format", choices=("bytecode", "js"), default="bytecode",
                        help="Use embedded split bytecode (default) or build the legacy JS bundle for comparison")
    parser.add_argument("--skip-zip", action="store_true", help="Skip creating .zip archive")
    parser.add_argument("--clean-old", action="store_true", help="Prune stale dist/catboy-* bundles before packaging")
    args = parser.parse_args(argv)

    bun_bin = Path(shutil.which("bun") or "")
    if not bun_bin.is_file():
        raise RuntimeError("`bun` executable not found in PATH")
    bun_ver = subprocess.check_output([str(bun_bin), "--version"], text=True).strip()
    native_package = REPO_ROOT / "vendor" / "oh-my-pi" / "packages" / "natives"
    natives_node = native_package / "native" / ADDON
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

    out_dir = args.out_dir.resolve()
    if args.clean_old:
        pruned = clean_old_bundles(out_dir, args.name)
        if pruned:
            print(f"[CLEAN] Pruned stale bundle(s): {', '.join(pruned)}")
    pkg_dir = out_dir / args.name
    if pkg_dir.exists():
        shutil.rmtree(pkg_dir)
    (pkg_dir / "data/agent").mkdir(parents=True, exist_ok=True)
    shutil.copy2(exe_src, pkg_dir / "omp-app.exe")
    stage_runtime(bun_bin, native_package, pkg_dir, args.worker_format)
    _run(build_command(bun_bin, REPO_ROOT, pkg_dir, args.worker_format), cwd=REPO_ROOT)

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
        build_catboy_cmd(default_model, args.worker_format),
        encoding="utf-8",
        newline="",
    )
    (pkg_dir / "README.txt").write_text(
        build_readme(commit_sha, bun_ver, auth_report, default_model, args.worker_format),
        encoding="utf-8",
    )

    if auth_report.warning:
        print(f"[WARN] {auth_report.warning}", file=sys.stderr)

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
