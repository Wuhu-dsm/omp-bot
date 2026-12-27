"""Build and launch the same OMP Worker entry that the desktop host selects."""
from __future__ import annotations

import json
from pathlib import Path
import re
import shutil

WORKER_DIR = Path("runtime/omp-worker")
ENGINE = WORKER_DIR / "omp-engine.exe"
SCRIPT = WORKER_DIR / "cli.js"
BUN = Path("bun/bun.exe")
ADDON = "pi_natives.win32-x64.node"


def worker_command(pkg: Path) -> list[str]:
    if (pkg / ENGINE).is_file():
        return [str(pkg / ENGINE), "--stdio"]
    if (pkg / SCRIPT).is_file() and (pkg / BUN).is_file():
        return [str(pkg / BUN), "--no-env-file", str(pkg / SCRIPT), "--stdio"]
    raise FileNotFoundError(f"Missing packaged OMP Worker under {pkg / WORKER_DIR}")


def build_command(bun: Path, repo: Path, pkg: Path, worker_format: str) -> list[str]:
    flags = [
        str(bun), "--no-env-file", "build", str(repo / WORKER_DIR / "src/cli.ts"),
        "--target=bun", "--external=onnxruntime-node", "--external=omp-legacy-pi-modules",
    ]
    if worker_format == "js":
        # Keep the daemon's cold start below the SDK's respawn interval.
        return [*flags, "--format=esm", "--splitting", f"--outdir={pkg / WORKER_DIR}", "--entry-naming=cli.js"]
    if worker_format != "bytecode":
        raise ValueError(f"Unknown worker format: {worker_format}")
    # Bun embeds the lazy ESM chunks and their bytecode in one executable.
    return [
        *flags, "--compile", "--format=esm", "--splitting", "--bytecode",
        "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
        "--windows-hide-console", f"--outfile={pkg / ENGINE}",
    ]


def stage_runtime(bun: Path, native_package: Path, pkg: Path, worker_format: str) -> None:
    if worker_format not in ("bytecode", "js"):
        raise ValueError(f"Unknown worker format: {worker_format}")
    version = json.loads((native_package / "package.json").read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?", version):
        raise ValueError("Invalid pi-natives package version")
    (pkg / WORKER_DIR).mkdir(parents=True, exist_ok=True)
    native = pkg / "runtime/native"
    if worker_format == "bytecode":
        # pi-natives' compiled loader looks in PI_NATIVES_DIR/<packageVersion>.
        native /= version
    else:
        (pkg / BUN).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(bun, pkg / BUN)
        # The JS daemon's build stamp calls Bun.resolveSync. Point it at the
        # staged addon so a cold cache never needs a registry or a second copy.
        binding = pkg / "runtime/node_modules/@oh-my-pi/pi-natives"
        binding.mkdir(parents=True, exist_ok=True)
        manifest = {"name": "@oh-my-pi/pi-natives", "version": version, "private": True,
                    "main": f"../../../native/{ADDON}"}
        (binding / "package.json").write_text(json.dumps(manifest), encoding="utf-8")
    native.mkdir(parents=True, exist_ok=True)
    shutil.copy2(native_package / "native" / ADDON, native / ADDON)
