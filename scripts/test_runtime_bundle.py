"""Unit tests for scripts/omp/runtime_bundle.py SHA-256 manifest and ConPTY lock verification."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))

from omp import runtime_bundle as rb  # noqa: E402


def make_fixture_bundle(root: Path, *, files: dict[str, bytes] | None = None, overrides: dict | None = None) -> dict:
    payloads = files or {
        "omp.exe": b"fake-exe-bytes",
        "pi_natives.win32-x64.node": b"fake-node-bytes",
        "conpty/conpty.dll": b"fake-conpty-dll",
        "conpty/OpenConsole.exe": b"fake-openconsole-exe",
    }
    entries = []
    for rel, content in sorted(payloads.items()):
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        entries.append({"path": rel, "size": len(content), "sha256": hashlib.sha256(content).hexdigest()})
    manifest = {
        "schema": 1,
        "ompVersion": "19.8.9",
        "ompCommit": "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
        "forkCommit": "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
        "forkPatchedFiles": [],
        "bunVersion": "1.4.5",
        "platform": "win32-x64",
        "entrypoint": "omp.exe",
        "conptyVersion": "1.24.260710001",
        "files": entries,
    }
    if overrides:
        manifest.update(overrides)
    (root / rb.BUNDLE_MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
    return manifest


class RuntimeBundleTests(unittest.TestCase):
    def test_verify_accepts_valid_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            manifest = rb.verify_bundle(
                root,
                expected_commit="c6884ae630a67e6ab7d59ebdab70db0f51e171da",
                expected_version="19.8.9",
            )
            self.assertEqual(len(manifest["files"]), 4)

    def test_verify_rejects_tampered_sha256_same_size(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            (root / "omp.exe").write_bytes(b"FAKE-exe-bytes")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                rb.verify_bundle(root)

    def test_verify_rejects_tampered_conpty_dll(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            (root / "conpty/conpty.dll").write_bytes(b"FAKE-conpty-dll")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                rb.verify_bundle(root)

    def test_verify_rejects_missing_conpty_on_windows_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(
                root,
                files={"omp.exe": b"fake-exe-bytes", "pi_natives.win32-x64.node": b"fake-node-bytes"},
            )
            with self.assertRaisesRegex(ValueError, "官方 ConPTY 文件"):
                rb.verify_bundle(root)

    def test_verify_rejects_size_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            (root / "omp.exe").write_bytes(b"short")
            with self.assertRaisesRegex(ValueError, "大小不匹配"):
                rb.verify_bundle(root)

    def test_verify_rejects_missing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            (root / "pi_natives.win32-x64.node").unlink()
            with self.assertRaisesRegex(ValueError, "缺少运行时文件"):
                rb.verify_bundle(root)

    def test_verify_rejects_unlisted_extra_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            (root / "injected.dll").write_bytes(b"oops")
            with self.assertRaisesRegex(ValueError, "未登记文件"):
                rb.verify_bundle(root)

    def test_verify_rejects_path_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(
                root,
                overrides={"files": [{"path": "../outside.exe", "size": 1, "sha256": "0" * 64}]},
            )
            with self.assertRaisesRegex(ValueError, "越界|不规范"):
                rb.verify_bundle(root)

    def test_verify_rejects_commit_and_version_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            make_fixture_bundle(root)
            with self.assertRaisesRegex(ValueError, "版本不匹配"):
                rb.verify_bundle(root, expected_version="19.8.8")
            with self.assertRaisesRegex(ValueError, "提交不匹配"):
                rb.verify_bundle(root, expected_commit="deadbeef")

    def test_extract_locked_conpty_verifies_nupkg_and_members(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dll_bytes = b"dll-content"
            oc_bytes = b"openconsole-content"
            nupkg = root / "test.nupkg"
            with zipfile.ZipFile(nupkg, "w") as zf:
                zf.writestr("runtimes/win-x64/native/conpty.dll", dll_bytes)
                zf.writestr("build/native/runtimes/x64/OpenConsole.exe", oc_bytes)
            _, pkg_sha = rb.sha256_file(nupkg)
            lock_path = root / "lock.json"
            lock_path.write_text(
                json.dumps(
                    {
                        "package": "Microsoft.Windows.Console.ConPTY",
                        "version": "1.24.test",
                        "license": "MIT",
                        "projectUrl": "https://github.com/microsoft/terminal",
                        "url": "https://example.invalid/test.nupkg",
                        "nupkgSha256": pkg_sha,
                        "platforms": {
                            "win32-x64": {
                                "conpty.dll": {
                                    "member": "runtimes/win-x64/native/conpty.dll",
                                    "size": len(dll_bytes),
                                    "sha256": hashlib.sha256(dll_bytes).hexdigest(),
                                },
                                "OpenConsole.exe": {
                                    "member": "build/native/runtimes/x64/OpenConsole.exe",
                                    "size": len(oc_bytes),
                                    "sha256": hashlib.sha256(oc_bytes).hexdigest(),
                                },
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )
            out = root / "out"
            ver = rb.extract_locked_conpty("win32-x64", out, nupkg_path=nupkg, lock_path=lock_path)
            self.assertEqual(ver, "1.24.test")
            self.assertEqual((out / "conpty.dll").read_bytes(), dll_bytes)
            self.assertEqual((out / "OpenConsole.exe").read_bytes(), oc_bytes)

            # Tamper nupkg -> must fail
            nupkg.write_bytes(nupkg.read_bytes() + b"x")
            with self.assertRaisesRegex(ValueError, "ConPTY nupkg SHA-256"):
                rb.extract_locked_conpty("win32-x64", root / "out2", nupkg_path=nupkg, lock_path=lock_path)

    def test_check_bun_version_dynamic(self):
        rb.check_bun_version("1.4.4", ">=1.4.4")
        rb.check_bun_version("1.5.0", ">=1.4.4")
        with self.assertRaisesRegex(ValueError, "过低"):
            rb.check_bun_version("1.4.3", ">=1.4.4")


if __name__ == "__main__":
    unittest.main()
