"""Pack and verify the standalone 3.0 OMP runtime bundle with per-file SHA-256."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parents[1]
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from omp import omp_source  # noqa: E402

BUNDLE_SCHEMA = 1
BUNDLE_MANIFEST = "bundle.json"
CONPTY_LOCK = SCRIPT_DIR / "conpty-lock.json"
REQUIRED_MANIFEST_KEYS = (
    "schema",
    "ompVersion",
    "ompCommit",
    "forkCommit",
    "forkPatchedFiles",
    "bunVersion",
    "platform",
    "entrypoint",
    "files",
)


def sha256_file(path: Path) -> tuple[int, str]:
    hasher = hashlib.sha256()
    size = 0
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            size += len(chunk)
            hasher.update(chunk)
    return size, hasher.hexdigest()


def parse_semver(version: str) -> tuple[int, int, int]:
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", version.strip())
    if not match:
        raise ValueError(f"无法解析版本号：{version!r}")
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def check_bun_version(actual: str, requirement: str) -> None:
    req = requirement.strip()
    if req.startswith(">="):
        if parse_semver(actual) < parse_semver(req[2:]):
            raise ValueError(f"Bun 版本过低：当前 {actual}，要求 {req}")
    elif req and parse_semver(actual) != parse_semver(req):
        raise ValueError(f"Bun 版本不匹配：当前 {actual}，要求 {req}")


def resolve_platform(target: str | None) -> tuple[str, str, str]:
    """Return (platform_tag, bun_target, executable_name)."""
    if target is None:
        if sys.platform == "win32":
            return "win32-x64", "bun-windows-x64-baseline", "omp.exe"
        if sys.platform == "darwin":
            return "darwin-arm64", "bun-darwin-arm64", "omp"
        return "linux-x64", "bun-linux-x64-baseline", "omp"
    mapping = {
        "bun-windows-x64-baseline": ("win32-x64", "bun-windows-x64-baseline", "omp.exe"),
        "bun-windows-x64": ("win32-x64", "bun-windows-x64", "omp.exe"),
        "bun-windows-arm64": ("win32-arm64", "bun-windows-arm64", "omp.exe"),
        "bun-darwin-arm64": ("darwin-arm64", "bun-darwin-arm64", "omp"),
        "bun-darwin-x64": ("darwin-x64", "bun-darwin-x64", "omp"),
        "bun-linux-x64-baseline": ("linux-x64", "bun-linux-x64-baseline", "omp"),
        "bun-linux-arm64": ("linux-arm64", "bun-linux-arm64", "omp"),
    }
    if target not in mapping:
        raise ValueError(f"不支持的 Bun 编译目标：{target}")
    return mapping[target]


def load_conpty_lock(lock_path: Path = CONPTY_LOCK) -> dict:
    return json.loads(lock_path.read_text(encoding="utf-8"))


def extract_locked_conpty(
    platform_tag: str,
    dest_dir: Path,
    *,
    nupkg_path: Path | None = None,
    lock_path: Path = CONPTY_LOCK,
) -> str:
    """Download/verify locked Microsoft.Windows.Console.ConPTY and extract conpty.dll + OpenConsole.exe."""
    lock = load_conpty_lock(lock_path)
    platforms = lock.get("platforms", {})
    if platform_tag not in platforms:
        raise ValueError(f"conpty-lock.json 未配置平台：{platform_tag}")

    with tempfile.TemporaryDirectory(prefix="omp-conpty-") as tmp_str:
        if nupkg_path is not None:
            pkg_file = nupkg_path.resolve()
            if not pkg_file.is_file():
                raise ValueError(f"指定的 ConPTY nupkg 不存在：{pkg_file}")
        else:
            pkg_file = Path(tmp_str) / f"conpty-{lock['version']}.nupkg"
            urllib.request.urlretrieve(lock["url"], pkg_file)

        _, actual_pkg_sha = sha256_file(pkg_file)
        if actual_pkg_sha != lock["nupkgSha256"].lower():
            raise ValueError(
                f"ConPTY nupkg SHA-256 校验失败：实际 {actual_pkg_sha}，期望 {lock['nupkgSha256']}"
            )

        dest_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(pkg_file, "r") as zf:
            for out_name, spec in platforms[platform_tag].items():
                data = zf.read(spec["member"])
                actual_sha = hashlib.sha256(data).hexdigest()
                if len(data) != spec["size"] or actual_sha != spec["sha256"].lower():
                    raise ValueError(
                        f"ConPTY 成员 {out_name} 校验失败：实际 {len(data)}/{actual_sha}，"
                        f"期望 {spec['size']}/{spec['sha256']}"
                    )
                (dest_dir / out_name).write_bytes(data)

        notice = (
            f"Package: {lock['package']} {lock['version']}\n"
            f"License: {lock['license']} (Copyright Microsoft Corporation)\n"
            f"Source: {lock['projectUrl']}\n"
            f"NuGet SHA-256: {lock['nupkgSha256']}\n"
        )
        (dest_dir / "NOTICE.txt").write_text(notice, encoding="utf-8")
    return str(lock["version"])


def _normalize_rel_path(raw: str) -> str:
    if not isinstance(raw, str) or not raw or "\\" in raw:
        raise ValueError(f"无效的清单相对路径：{raw!r}")
    parsed = PurePosixPath(raw)
    if parsed.is_absolute() or ".." in parsed.parts or "." in parsed.parts or parsed.as_posix() != raw:
        raise ValueError(f"清单路径越界或不规范：{raw!r}")
    if raw == BUNDLE_MANIFEST:
        raise ValueError(f"清单不得包含自身：{raw}")
    return raw


def verify_bundle(
    bundle_dir: Path,
    *,
    expected_commit: str | None = None,
    expected_version: str | None = None,
) -> dict:
    root = bundle_dir.resolve()
    manifest_path = root / BUNDLE_MANIFEST
    if not manifest_path.is_file() or manifest_path.is_symlink():
        raise ValueError(f"缺少或非法的校验清单：{manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("bundle.json 顶层必须为 JSON 对象")
    missing_keys = [k for k in REQUIRED_MANIFEST_KEYS if k not in manifest]
    if missing_keys:
        raise ValueError(f"bundle.json 缺少字段：{missing_keys}")
    if manifest["schema"] != BUNDLE_SCHEMA:
        raise ValueError(f"不支持的 bundle.json schema：{manifest['schema']}")
    if expected_version and manifest["ompVersion"] != expected_version:
        raise ValueError(f"OMP 版本不匹配：清单 {manifest['ompVersion']}，期望 {expected_version}")
    if expected_commit and manifest["ompCommit"] != expected_commit:
        raise ValueError(f"OMP 提交不匹配：清单 {manifest['ompCommit']}，期望 {expected_commit}")
    files = manifest["files"]
    if not isinstance(files, list) or not files:
        raise ValueError("bundle.json files 必须为非空数组")

    expected_paths: set[str] = set()
    for item in files:
        if not isinstance(item, dict) or not {"path", "size", "sha256"} <= set(item):
            raise ValueError(f"bundle.json 文件条目格式错误：{item!r}")
        rel = _normalize_rel_path(item["path"])
        if rel in expected_paths:
            raise ValueError(f"bundle.json 存在重复路径：{rel}")
        expected_paths.add(rel)
        target = root / rel
        if target.is_symlink():
            raise ValueError(f"禁止符号链接：{rel}")
        if not target.is_file():
            raise ValueError(f"缺少运行时文件：{rel}")
        if target.resolve().parent != root and root not in target.resolve().parents:
            raise ValueError(f"路径逃逸出运行时目录：{rel}")
        actual_size, actual_sha = sha256_file(target)
        if not isinstance(item["size"], int) or actual_size != item["size"]:
            raise ValueError(f"文件大小不匹配：{rel}（实际 {actual_size}，期望 {item['size']}）")
        if not isinstance(item["sha256"], str) or actual_sha != item["sha256"].lower():
            raise ValueError(f"SHA-256 校验失败：{rel}（实际 {actual_sha}，期望 {item['sha256']}）")

    entry = _normalize_rel_path(manifest["entrypoint"])
    if entry not in expected_paths:
        raise ValueError(f"entrypoint 不在 files 清单内：{entry}")
    if str(manifest["platform"]).startswith("win32-"):
        if not manifest.get("conptyVersion"):
            raise ValueError("Windows 运行时清单缺少 conptyVersion")
        for required_conpty in ("conpty/conpty.dll", "conpty/OpenConsole.exe"):
            if required_conpty not in expected_paths:
                raise ValueError(f"Windows 运行时清单缺少官方 ConPTY 文件：{required_conpty}")

    actual_paths: set[str] = set()
    for current in root.rglob("*"):
        if current == manifest_path:
            continue
        if current.is_symlink():
            raise ValueError(f"运行时目录包含禁止的符号链接：{current.relative_to(root).as_posix()}")
        if current.is_file():
            actual_paths.add(current.relative_to(root).as_posix())
    extras = sorted(actual_paths - expected_paths)
    if extras:
        raise ValueError(f"运行时目录包含未登记文件：{extras[:8]}")
    return manifest


def _install_locked_source(dest: Path) -> None:
    for name in ("package.json", "package-lock.json"):
        shutil.copyfile(SCRIPT_DIR / name, dest / name)
    npm = shutil.which("npm.cmd") or shutil.which("npm")
    if not npm:
        raise RuntimeError("未找到 npm，请先安装 Node.js/npm")
    subprocess.run(
        [npm, "ci", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund"],
        cwd=dest,
        check=True,
    )


def pack_bundle(
    out_dir: Path,
    *,
    source_root: Path | None = None,
    conpty_nupkg: Path | None = None,
    bun_path: str | None = None,
    target: str | None = None,
) -> dict:
    bun_exe = bun_path or shutil.which("bun")
    if not bun_exe:
        raise RuntimeError("未找到 Bun 运行时，请传入 --bun 或加入 PATH")
    bun_version = subprocess.check_output([bun_exe, "--version"], text=True).strip()
    fork_commit = omp_source.revision()
    patched = [name for name, _, _ in (omp_source.source_files(omp_source.UPSTREAM, fork_commit) or ())]
    platform_tag, bun_target, exe_name = resolve_platform(target)

    with tempfile.TemporaryDirectory(prefix="omp-pack-src-") as tmp_src, tempfile.TemporaryDirectory(
        prefix="omp-pack-stage-"
    ) as tmp_stage:
        if source_root is None:
            src_path = Path(tmp_src)
            _install_locked_source(src_path)
        else:
            src_path = source_root.resolve()

        agent_pkg_path = src_path / "node_modules" / "@oh-my-pi" / "pi-coding-agent" / "package.json"
        if not agent_pkg_path.is_file():
            raise ValueError(f"源目录缺少锁定发行包：{agent_pkg_path}")
        agent_pkg = json.loads(agent_pkg_path.read_text(encoding="utf-8"))
        if agent_pkg.get("version") != omp_source.OMP_VERSION:
            raise ValueError(
                f"发行包版本不匹配：实际 {agent_pkg.get('version')}，期望 {omp_source.OMP_VERSION}"
            )
        bun_req = str(agent_pkg.get("engines", {}).get("bun", ""))
        check_bun_version(bun_version, bun_req)

        if patched:
            omp_source.materialize(src_path, omp_source.UPSTREAM, fork_commit)

        stage = Path(tmp_stage) / "bundle"
        stage.mkdir(parents=True, exist_ok=True)
        env = dict(os.environ, TEMP=tmp_stage, TMP=tmp_stage)
        subprocess.run(
            [bun_exe, str(SCRIPT_DIR / "compile_bundle.mts"), str(src_path), str(stage / exe_name), bun_target],
            env=env,
            check=True,
        )

        addon_name = f"pi_natives.{platform_tag}.node"
        addon_src = src_path / "node_modules" / "@oh-my-pi" / f"pi-natives-{platform_tag}" / addon_name
        if not addon_src.is_file():
            raise ValueError(f"缺少平台原生插件：{addon_src}")
        shutil.copyfile(addon_src, stage / addon_name)

        conpty_version: str | None = None
        if platform_tag.startswith("win32-"):
            conpty_version = extract_locked_conpty(
                platform_tag,
                stage / "conpty",
                nupkg_path=conpty_nupkg,
            )

        entries = []
        for file_path in sorted(p for p in stage.rglob("*") if p.is_file()):
            size, digest = sha256_file(file_path)
            entries.append({"path": file_path.relative_to(stage).as_posix(), "size": size, "sha256": digest})

        manifest = {
            "schema": BUNDLE_SCHEMA,
            "ompVersion": omp_source.OMP_VERSION,
            "ompCommit": omp_source.UPSTREAM,
            "forkCommit": fork_commit,
            "forkPatchedFiles": patched,
            "bunVersion": bun_version,
            "platform": platform_tag,
            "entrypoint": exe_name,
            **({"conptyVersion": conpty_version} if conpty_version else {}),
            "files": entries,
        }
        (stage / BUNDLE_MANIFEST).write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        verify_bundle(stage, expected_commit=omp_source.UPSTREAM, expected_version=omp_source.OMP_VERSION)

        dest = out_dir.resolve()
        if dest.exists():
            shutil.rmtree(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(stage, dest)

    return verify_bundle(dest, expected_commit=omp_source.UPSTREAM, expected_version=omp_source.OMP_VERSION)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_pack = sub.add_parser("pack", help="打包锁定原版 OMP 运行时并生成逐文件 SHA-256 清单")
    p_pack.add_argument("--out", required=True, help="输出目录（如 resources/omp）")
    p_pack.add_argument("--source-root", help="可选：已按 scripts/omp/package-lock.json 隔离安装的目录")
    p_pack.add_argument("--conpty-nupkg", help="可选：已本地缓存的 Microsoft.Windows.Console.ConPTY .nupkg")
    p_pack.add_argument("--bun", help="可选：Bun 可执行文件路径")
    p_pack.add_argument("--target", help="可选：Bun 编译目标（默认按当前平台解析）")

    p_verify = sub.add_parser("verify", help="逐文件核对 bundle.json 的大小、SHA-256 与多余文件")
    p_verify.add_argument("--dir", required=True, help="运行时目录")
    p_verify.add_argument("--expected-commit", help="可选：期望的 OMP 上游提交 SHA")
    p_verify.add_argument("--expected-version", help="可选：期望的 OMP 版本号")

    args = parser.parse_args()
    if args.command == "pack":
        manifest = pack_bundle(
            Path(args.out),
            source_root=Path(args.source_root) if args.source_root else None,
            conpty_nupkg=Path(args.conpty_nupkg) if args.conpty_nupkg else None,
            bun_path=args.bun,
            target=args.target,
        )
        print(
            f"打包并校验通过：OMP {manifest['ompVersion']} ({manifest['ompCommit'][:7]}) "
            f"Bun {manifest['bunVersion']} ConPTY {manifest.get('conptyVersion', '—')}，共 {len(manifest['files'])} 个文件。"
        )
    else:
        manifest = verify_bundle(
            Path(args.dir),
            expected_commit=args.expected_commit,
            expected_version=args.expected_version,
        )
        print(
            f"SHA-256 校验通过：OMP {manifest['ompVersion']} ({manifest['ompCommit'][:7]}) "
            f"Bun {manifest['bunVersion']} ConPTY {manifest.get('conptyVersion', '—')}，共 {len(manifest['files'])} 个文件。"
        )


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
