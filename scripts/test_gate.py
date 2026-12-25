"""Unit tests for scripts/gate.py 4.0 invariants."""
from __future__ import annotations

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gate


class GateChecksTest(unittest.TestCase):
    def _write(self, root: Path, rel: str, content: str) -> str:
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding='utf-8')
        return rel

    def _seed_prototype_docs(self, root: Path, matrix_rows: str) -> set[str]:
        clause = gate.PROTOTYPE_GATE_CLAUSE + '。'
        files = {
            self._write(root, 'AGENTS.md', f'# AGENTS\n\n{clause}\n'),
            self._write(root, 'docs/roadmap.md', f'# Roadmap\n\n{clause}\n'),
            self._write(root, 'docs/testing.md', f'# Testing\n\n{clause}\n'),
            self._write(
                root,
                'docs/ui-spec.md',
                (
                    f'# UI Spec\n\n{clause}\n\n'
                    '## 原型状态矩阵（Prototype Gate）\n\n'
                    '| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |\n'
                    '| --- | --- | --- | --- |\n'
                    f'{matrix_rows}\n'
                ),
            ),
        }
        return files

    def test_webview_forbidden_api_and_slot_across_crates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bad1 = self._write(
                root,
                gate.WEBVIEW_MODULE,
                'fn x() { let _ = slot(v, 34); AddHostObjectToScript(); }',
            )
            bad2 = self._write(
                root,
                'crates/protocol/src/other.rs',
                'fn y() { let _ = register_event(h, 50, cb); PostWebMessageAsJson(); }',
            )
            errors = gate.check_native_and_deps(root, {bad1, bad2})
            self.assertTrue(any('AddHostObjectToScript' in e for e in errors))
            self.assertTrue(any('slot(v, 34' in e for e in errors))
            self.assertTrue(any('PostWebMessageAsJson' in e for e in errors))
            self.assertTrue(any('register_event(h, 50' in e for e in errors))

    def test_webview_marker_outside_drawer_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bad = self._write(
                root,
                'crates/app/src/other.rs',
                'const D: &str = concat!("EmbeddedBrowser", "WebView.dll");',
            )
            errors = gate.check_native_and_deps(root, {bad})
            self.assertTrue(any('WebView2 loading is allowed only' in e for e in errors))

    def test_crate_boundaries_and_banned_crates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sup_toml = self._write(
                root,
                'crates/supervisor/Cargo.toml',
                '[dependencies]\nrune-kit = "0.1"\nprocwatch = "0.1"\n',
            )
            sup_rs = self._write(
                root,
                'crates/supervisor/src/bad.rs',
                'use rune::El;\nfn f() { let _ = procwatch::memory_usage(); }\n',
            )
            app_toml = self._write(
                root,
                'crates/app/Cargo.toml',
                '[dependencies]\nrusqlite = "0.32"\ntokio = "1"\nwry = "0.1"\n',
            )
            app_rs = self._write(
                root,
                'crates/app/src/bad_db.rs',
                'const DLL: &str = concat!("win", "sqlite3");\n',
            )
            proto_rs = self._write(
                root,
                'crates/protocol/src/bad_db.rs',
                'use sqlx::Row;\n',
            )
            rpc_ts = self._write(
                root,
                'runtime/omp-worker/src/bad.ts',
                'import { runRpcMode } from "x";\n',
            )
            pkg = self._write(
                root,
                'package.json',
                '{"dependencies": {"electron": "30.0.0"}}',
            )
            lock = self._write(
                root,
                'Cargo.lock',
                (
                    '[[package]]\nname = "omp-supervisor"\ndependencies = ["rune 0.1.0"]\n'
                    '[[package]]\nname = "omp-app"\ndependencies = ["winsqlite3 0.1.0"]\n'
                    '[[package]]\nname = "tokio"\n'
                ),
            )
            files = {sup_toml, sup_rs, app_toml, app_rs, proto_rs, rpc_ts, pkg, lock}
            errors = gate.check_native_and_deps(root, files)
            self.assertTrue(any('crates/supervisor/Cargo.toml' in e and 'rune-kit' in e for e in errors))
            self.assertTrue(any('crates/supervisor/Cargo.toml' in e and 'procwatch' in e for e in errors))
            self.assertTrue(any('crates/supervisor/src/bad.rs' in e for e in errors))
            self.assertTrue(any('crates/app/Cargo.toml' in e and 'rusqlite' in e for e in errors))
            self.assertTrue(any('crates/app/Cargo.toml' in e and 'tokio' in e for e in errors))
            self.assertTrue(any('crates/app/Cargo.toml' in e and 'wry' in e for e in errors))
            self.assertTrue(any('crates/app/src/bad_db.rs' in e for e in errors))
            self.assertTrue(any('crates/protocol/src/bad_db.rs' in e for e in errors))
            self.assertTrue(any('runRpcMode' in e for e in errors))
            self.assertTrue(any('electron' in e for e in errors))
            self.assertTrue(any('omp-supervisor must not depend on rune' in e for e in errors))
            self.assertTrue(any('omp-app must not depend on winsqlite3' in e for e in errors))

    def test_cargo_lock_transitive_rune_via_protocol_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lock = self._write(
                root,
                'Cargo.lock',
                (
                    '[[package]]\nname = "omp-supervisor"\nversion = "0.1.0"\n'
                    'dependencies = ["omp-protocol 0.1.0"]\n\n'
                    '[[package]]\nname = "omp-protocol"\nversion = "0.1.0"\n'
                    'dependencies = ["helper-bridge 0.1.0"]\n\n'
                    '[[package]]\nname = "helper-bridge"\nversion = "0.1.0"\n'
                    'dependencies = ["rune-kit 0.1.0", "procwatch 0.1.0"]\n\n'
                    '[[package]]\nname = "omp-app"\nversion = "0.1.0"\n'
                    'dependencies = ["omp-protocol 0.1.0"]\n'
                ),
            )
            errors = gate.check_native_and_deps(root, {lock})
            self.assertTrue(any(
                'omp-supervisor must not depend on rune-kit' in e
                and 'omp-supervisor -> omp-protocol -> helper-bridge -> rune-kit' in e
                for e in errors
            ))
            self.assertTrue(any('omp-supervisor must not depend on procwatch' in e for e in errors))

    def test_app_allows_supervisor_sqlite_error_type(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ok = self._write(
                root,
                'crates/app/src/lib.rs',
                'use omp_supervisor::{SqliteError, SupervisorFrontendBoundary};\npub fn f() {}\n',
            )
            self.assertEqual(gate.check_native_and_deps(root, {ok}), [])

    def test_cfg_test_stripped_for_boundary_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ok = self._write(
                root,
                'crates/app/src/sample.rs',
                'fn prod() {}\n#[cfg(test)]\nmod t { fn f() { let _ = "winsqlite3"; } }\n',
            )
            self.assertEqual(gate.check_native_and_deps(root, {ok}), [])

    def test_anti_bloat_stray_scripts_tests_and_sizes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f1 = self._write(root, 'scripts/prove_extra.py', 'print(1)\n')
            f2 = self._write(root, 'crates/supervisor/tests/extra.rs', 'fn a() {}\n')
            f3 = self._write(
                root,
                'crates/protocol/src/l3_bad.rs',
                'fn l3_a() {}\nfn l3_b() {}\nfn l3_c() {}\nfn l3_d() {}\n',
            )
            f4 = self._write(root, 'crates/app/src/new_huge.rs', '\n'.join(['// x'] * 801))
            f5 = self._write(root, 'crates/app/src/warn_me.rs', '\n'.join(['// x'] * 505))
            errors, warnings = gate.check_anti_bloat(root, {f1, f2, f3, f4, f5})
            self.assertTrue(any('unexpected top-level scripts' in e for e in errors))
            self.assertTrue(any('stray verification' in e for e in errors))
            self.assertTrue(any('consolidate tests/*.rs' in e for e in errors))
            self.assertTrue(any('hard cap <= 3' in e for e in errors))
            self.assertTrue(any('new_huge.rs' in e for e in errors))
            self.assertTrue(any('warn_me.rs' in w for w in warnings))

    def test_docs_8_core_docs_and_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {self._write(root, d, '# ok\n') for d in gate.CORE_DOCS}
            files.add(self._write(root, 'README.md', '[good](docs/roadmap.md) [bad](docs/missing.md)\n'))
            errors = gate.check_docs(root, files)
            self.assertEqual(len(errors), 1)
            self.assertIn('docs/missing.md', errors[0])

            missing_files = files - {'docs/tech-selection.md'}
            errors2 = gate.check_docs(root, missing_files)
            self.assertTrue(any('docs/tech-selection.md: missing required core doc' in e for e in errors2))

    def test_prototype_gate_matrix_and_clauses(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self._seed_prototype_docs(
                root,
                (
                    '| M2.2 对话流 | Signed | `crates/app/src/conversation/` | `M2-conversation/index.html` |\n'
                    '| M4.1 多根概览 | TextDecisionOnly | `crates/app/src/overview` | `M4-workbench/m4-ui-decisions.md` |\n'
                    '| M5.1 引导向导 | Draft | `crates/app/src/onboarding/` | `M5-setup-draft/index.html` |\n'
                    '| M6.1 扩展面板 | Unprototyped | `crates/app/src/extensions/` | - |'
                ),
            )
            # Foundation + Signed + TextDecisionOnly pass
            files.add(self._write(root, 'crates/app/src/main.rs', 'fn main() {}'))
            files.add(self._write(root, 'crates/app/src/lib.rs', 'pub fn x() {}'))
            files.add(self._write(root, 'crates/app/src/webview.rs', 'pub fn w() {}'))
            files.add(self._write(root, 'crates/app/src/shell.rs', 'pub fn s() {}'))
            files.add(self._write(root, 'crates/app/src/conversation/mod.rs', 'pub fn c() {}'))
            files.add(self._write(root, 'crates/app/src/overview.rs', 'pub fn o() {}'))
            self.assertEqual(gate.check_prototype_gate(root, files), [])

            # Draft, Unprototyped, Unregistered, and tracked HTML fail
            files.add(self._write(root, 'crates/app/src/onboarding/mod.rs', 'pub fn d() {}'))
            files.add(self._write(root, 'crates/app/src/extensions/view.rs', 'pub fn u() {}'))
            files.add(self._write(root, 'crates/app/src/rogue.rs', 'pub fn r() {}'))
            files.add(self._write(root, 'docs/mock.html', '<html></html>'))
            errors = gate.check_prototype_gate(root, files)
            self.assertTrue(any('onboarding/mod.rs' in e and 'Draft' in e for e in errors))
            self.assertTrue(any('extensions/view.rs' in e and 'Unprototyped' in e for e in errors))
            self.assertTrue(any('rogue.rs' in e and 'not mapped' in e for e in errors))
            self.assertTrue(any('docs/mock.html' in e for e in errors))

    def test_prototype_gate_rejects_ui_reference_import_and_missing_clause(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = self._seed_prototype_docs(
                root,
                (
                    '| M2.2 | Signed | `crates/app/src/conv/` | `M2/index.html` |\n'
                    '| M2.3 | Signed | `crates/app/src/nohtml/` | `M2/` |\n'
                    '| M2.4 | Draft | `crates/app/src/imgref/` | `ui-reference/catboy-8.png` |'
                ),
            )
            self._write(root, 'docs/roadmap.md', '# Roadmap without clause\n')
            bad_rs = self._write(root, 'crates/app/src/lib.rs', 'const P: &str = "ui-reference/index.html";')
            bad_ts = self._write(root, 'runtime/omp-worker/src/a.ts', 'const p = "ui-reference/00-brand-shell";')
            files |= {bad_rs, bad_ts}
            proto_errors = gate.check_prototype_gate(root, files)
            dep_errors = gate.check_native_and_deps(root, files)
            self.assertTrue(any('docs/roadmap.md: missing mandatory' in e for e in proto_errors))
            self.assertTrue(any('M2.3' in e and 'prototype .html' in e for e in proto_errors))
            self.assertTrue(any('M2.4' in e and 'must not cite static images' in e for e in proto_errors))
            self.assertTrue(any('crates/app/src/lib.rs' in e and 'ui-reference/' in e for e in dep_errors))
            self.assertTrue(any('runtime/omp-worker/src/a.ts' in e and 'ui-reference/' in e for e in dep_errors))

    def test_fork_ledger_readonly_submodule_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'vendor/oh-my-pi/.git').mkdir(parents=True)
            files = {
                self._write(root, 'README.md', f'omp-bot @ {gate.LOCKED_OMP_SHA}\n'),
                self._write(root, 'docs/fork-ledger.md', f'locked: {gate.LOCKED_OMP_SHA}\n'),
            }

            def fake_run(cmd, **_kwargs):
                if cmd[-2:] == ['status', '--short']:
                    return subprocess.CompletedProcess(cmd, 0, stdout=' M dirty.ts\n', stderr='')
                if cmd[-2:] == ['rev-parse', 'HEAD']:
                    return subprocess.CompletedProcess(cmd, 0, stdout='deadbeef' * 5 + '\n', stderr='')
                if cmd[-1] == 'refs/remotes/upstream/main':
                    return subprocess.CompletedProcess(cmd, 0, stdout='', stderr='')
                if cmd[-1] == 'upstream/main..HEAD':
                    return subprocess.CompletedProcess(cmd, 0, stdout='2\n', stderr='')
                return subprocess.CompletedProcess(cmd, 0, stdout='', stderr='')

            with mock.patch.object(
                gate.subprocess,
                'check_output',
                return_value=f'160000 {gate.LOCKED_OMP_SHA} 0\tvendor/oh-my-pi\n',
            ), mock.patch.object(gate.subprocess, 'run', side_effect=fake_run):
                errors = gate.check_fork_ledger(root, files)

            self.assertTrue(any('strictly read-only and clean' in e for e in errors))
            self.assertTrue(any('HEAD' in e and '!= locked SHA' in e for e in errors))
            self.assertTrue(any('2 local commit(s) ahead' in e for e in errors))

    def test_setup_script_allowed_and_helpers(self):
        import setup as setup_mod

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            s = self._write(root, 'scripts/setup.py', 'print(1)\n')
            errors, _warnings = gate.check_anti_bloat(root, {s})
            self.assertEqual(errors, [])

            cargo = root / 'Cargo.toml'
            cargo.write_text(
                'rune = { git = "https://github.com/anomalyco/rune", rev = "fe9b5cfd5409a32d66958d3ecad4645197ae2c75" }\n',
                encoding='utf-8',
            )
            self.assertEqual(
                setup_mod.parse_locked_rune_rev(cargo),
                'fe9b5cfd5409a32d66958d3ecad4645197ae2c75',
            )
            patch_toml = setup_mod.build_local_rune_patch_toml(root / 'local-rune')
            self.assertIn('[patch."https://github.com/anomalyco/rune"]', patch_toml)
            self.assertIn('/crates/rune"', patch_toml)
            self.assertIn('/crates/procwatch"', patch_toml)

    def test_acceptance_ui_evidence_requires_image_in_review_column(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {self._write(root, d, '# ok\n') for d in gate.CORE_DOCS}
            files.add(self._write(root, 'docs/evidence/m1/m1-1-welcome-light.webp', 'RIFF'))
            files.add(self._write(root, 'docs/evidence/m1/m1-2-chat.png', 'PNG'))
            self._write(root, 'docs/evidence/m1/ignored.webp', 'RIFF')  # intentionally excluded from `files`
            self._write(
                root,
                'docs/acceptance.md',
                (
                    '# Acceptance\n\n'
                    '| 切片 | 说明 | 条件 | 状态 | 证据 | 真机截图与 UI 审核 |\n'
                    '| --- | --- | --- | --- | --- | --- |\n'
                    '| M0.1 | base | ok | pass | - | 不涉及 UI |\n'
                    '| M1.1 | welcome | ok | pass | 未 UI 审核通过 | 待真机审核 |\n'
                    '| M1.2 | noimg | ok | pass | - | UI 审核通过（Clean） |\n'
                    '| M1.3 | wrongdoc | ok | pass | - | UI 审核通过（Clean）[bad](roadmap.md) |\n'
                    '| M1.4 | wrongcol | ok | pass | [img](evidence/m1/m1-1-welcome-light.webp) | UI 审核通过（Clean） |\n'
                    '| M1.5 | unindexed | ok | pass | - | UI 审核通过（Clean）![x](evidence/m1/ignored.webp) |\n'
                    '| M1.6 | webp | ok | pass | - | UI 审核通过（Clean）![shot](evidence/m1/m1-1-welcome-light.webp) |\n'
                    '| M1.7 | png | ok | pass | - | UI 审核通过（Clean）![shot](evidence/m1/m1-2-chat.png) |\n'
                    '| M1.8 | ref | ok | pass | - | UI 审核通过（Clean）![shot][s1] |\n\n'
                    '[s1]: evidence/m1/m1-1-welcome-light.webp\n'
                ),
            )
            errors = gate.check_docs(root, files)
            ui_errors = [e for e in errors if 'UI review cell marked UI 审核通过' in e]
            broken_errors = [e for e in errors if 'broken local link' in e]
            self.assertEqual(len(broken_errors), 1)
            self.assertIn('ignored.webp', broken_errors[0])
            self.assertEqual(len(ui_errors), 4)
            lines = (root / 'docs/acceptance.md').read_text(encoding='utf-8').splitlines()
            flagged = [lines[int(e.split(':')[1]) - 1].split('|')[1].strip() for e in ui_errors]
            self.assertEqual(flagged, ['M1.2', 'M1.3', 'M1.4', 'M1.5'])

    def test_package_portable_injects_only_kimi_code_auth(self):
        import sqlite3
        import importlib.util

        spec = importlib.util.spec_from_file_location(
            'package_portable',
            Path(__file__).resolve().parent / 'pack' / 'package_portable.py',
        )
        pkg = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = pkg
        spec.loader.exec_module(pkg)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src_dir = root / 'src_agent'
            src_dir.mkdir()
            src_db = src_dir / 'agent.db'
            (src_dir / 'kimi-device-id').write_text('dev-test-123\n', encoding='utf-8')
            conn = sqlite3.connect(str(src_db))
            conn.executescript(pkg.MINIMAL_AUTH_SCHEMA)
            conn.execute('CREATE TABLE user_secrets (id TEXT PRIMARY KEY, data TEXT NOT NULL)')
            conn.execute("INSERT INTO user_secrets VALUES ('s1', 'top-secret')")
            conn.execute(
                "INSERT INTO auth_credentials (provider, credential_type, data, salt, disabled_cause) VALUES "
                "('openai-codex', 'oauth', '{\"access\":\"other\"}', 'salt-other', NULL), "
                "('kimi-code', 'oauth', '{\"access\":\"dead\"}', 'salt-dead', 'oauth refresh failed'), "
                "('kimi-code', 'oauth', '{\"access\":\"sealed\"}', 'salt-kimi', NULL)"
            )
            conn.commit()
            conn.close()
            before_bytes = src_db.read_bytes()

            out_agent = root / 'pkg_agent'
            report = pkg.inject_kimi_from_source_db(src_db, out_agent)
            self.assertTrue(report.injected)
            self.assertEqual(report.row_count, 1)
            self.assertEqual(report.source_kind, 'oauth')
            self.assertTrue(report.copied_device_id)
            self.assertEqual(src_db.read_bytes(), before_bytes)
            self.assertEqual((out_agent / 'kimi-device-id').read_text(encoding='utf-8').strip(), 'dev-test-123')

            dst = sqlite3.connect(str(out_agent / 'auth.db'))
            active_rows = dst.execute('SELECT provider, salt, disabled_cause FROM auth_credentials').fetchall()
            tables = {r[0] for r in dst.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            dst.close()
            self.assertEqual(active_rows, [('kimi-code', 'salt-kimi', None)])
            self.assertNotIn('user_secrets', tables)

            only_disabled = root / 'only_disabled.db'
            c_dis = sqlite3.connect(str(only_disabled))
            c_dis.executescript(pkg.MINIMAL_AUTH_SCHEMA)
            c_dis.execute(
                "INSERT INTO auth_credentials (provider, credential_type, data, disabled_cause) "
                "VALUES ('kimi-code', 'oauth', '{}', 'revoked')"
            )
            c_dis.commit()
            c_dis.close()
            with self.assertRaises(RuntimeError) as ctx:
                pkg.inject_kimi_from_source_db(only_disabled, root / 'disabled_out')
            self.assertIn('1 disabled row(s) skipped', str(ctx.exception))

            api_agent = root / 'api_agent'
            api_agent.mkdir()
            (api_agent / 'kimi-device-id').write_text('stale-dev\n', encoding='utf-8')
            (api_agent / 'auth.db-wal').write_bytes(b'stale')
            api_rep = pkg.inject_kimi_api_key(api_agent, 'sk-kimi-unit-test')
            self.assertEqual(api_rep.source_kind, 'api_key')
            self.assertFalse((api_agent / 'kimi-device-id').exists())
            self.assertFalse((api_agent / 'auth.db-wal').exists())
            dst2 = sqlite3.connect(str(api_agent / 'auth.db'))
            rows = dst2.execute('SELECT provider, credential_type, data, salt FROM auth_credentials').fetchall()
            dst2.close()
            self.assertEqual(rows, [('kimi-code', 'api_key', '{"key":"sk-kimi-unit-test"}', None)])

            cmd_txt = pkg.build_catboy_cmd('kimi-code/k3.2-flash')
            self.assertIn('OMP_DEFAULT_MODEL=kimi-code/k3.2-flash', cmd_txt)
            self.assertIn('"%~dp0omp-app.exe"', cmd_txt)
            self.assertNotIn('cd /d "%~dp0"', cmd_txt)
            self.assertIn('\r\n', cmd_txt)
            self.assertNotIn('\r\r\n', cmd_txt)

            # Uncheckpointed WAL-mode DB with active writer must extract cleanly without mutating source.
            wal_dir = root / 'wal_src'
            wal_dir.mkdir()
            wal_db = wal_dir / 'agent.db'
            wal_conn = sqlite3.connect(str(wal_db))
            wal_conn.execute('PRAGMA journal_mode=WAL')
            wal_conn.execute('PRAGMA wal_autocheckpoint=0')
            wal_conn.executescript(pkg.MINIMAL_AUTH_SCHEMA)
            wal_conn.execute(
                "INSERT INTO auth_credentials (provider, credential_type, data, salt) "
                "VALUES ('kimi-code', 'api_key', '{\"key\":\"sk-wal-frame\"}', NULL)"
            )
            wal_conn.commit()
            wal_file = Path(f'{wal_db}-wal')
            self.assertTrue(wal_file.is_file() and wal_file.stat().st_size > 0)
            wal_before = wal_db.read_bytes()
            try:
                wal_pkg = root / 'wal_pkg'
                wal_rep = pkg.inject_kimi_from_source_db(wal_db, wal_pkg / 'data' / 'agent')
                self.assertTrue(wal_rep.injected)
                self.assertEqual(pkg.verify_auth_db(wal_pkg, expect_kimi=True), ['kimi-code'])
                c_wal_out = sqlite3.connect(str(wal_pkg / 'data' / 'agent' / 'auth.db'))
                self.assertEqual(
                    c_wal_out.execute('SELECT data FROM auth_credentials').fetchall(),
                    [('{"key":"sk-wal-frame"}',)],
                )
                c_wal_out.close()
                self.assertEqual(wal_db.read_bytes(), wal_before)
            finally:
                wal_conn.close()

    def test_dotenv_kimi_api_key_parsing_precedence_and_cli(self):
        import io
        import sqlite3
        import importlib.util
        from contextlib import redirect_stdout

        spec = importlib.util.spec_from_file_location(
            'auth_inject',
            Path(__file__).resolve().parent / 'pack' / 'auth_inject.py',
        )
        mod = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = mod
        spec.loader.exec_module(mod)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            env_base = root / '.env'
            env_local = root / '.env.local'
            env_base.write_text(
                '\ufeff# base file\nexport KIMI_API_KEY="sk-base\\"key" # trailing\n',
                encoding='utf-8',
            )
            self.assertEqual(mod.parse_dotenv_key(env_base, 'KIMI_API_KEY'), 'sk-base"key')
            key, src = mod.resolve_kimi_api_key_from_dotenv(root)
            self.assertEqual((key, src), ('sk-base"key', env_base))

            env_local.write_text("KIMI_API_KEY='sk-local-priority'  # comment\n", encoding='utf-8')
            key, src = mod.resolve_kimi_api_key_from_dotenv(root)
            self.assertEqual((key, src), ('sk-local-priority', env_local))

            blank_env = root / '.env.blank'
            blank_env.write_text('KIMI_API_KEY=\nOTHER=1\n', encoding='utf-8')
            self.assertIsNone(mod.parse_dotenv_key(blank_env, 'KIMI_API_KEY'))
            for comment_line in (
                'KIMI_API_KEY= # fill in here\n',
                'KIMI_API_KEY=\t# tab comment\n',
                'KIMI_API_KEY=#comment\n',
            ):
                comment_env = root / '.env.comment'
                comment_env.write_text(comment_line, encoding='utf-8')
                self.assertIsNone(mod.parse_dotenv_key(comment_env, 'KIMI_API_KEY'), comment_line)
            tab_export = root / '.env.tabexp'
            tab_export.write_text('export\tKIMI_API_KEY=sk-tab-exp\n', encoding='utf-8')
            self.assertEqual(mod.parse_dotenv_key(tab_export, 'KIMI_API_KEY'), 'sk-tab-exp')
            bad_env = root / '.env.bad'
            bad_env.write_text('KIMI_API_KEY="sk-secret-never-echo\n', encoding='utf-8')
            with self.assertRaises(RuntimeError) as bad_ctx:
                mod.parse_dotenv_key(bad_env, 'KIMI_API_KEY')
            self.assertNotIn('sk-secret-never-echo', str(bad_ctx.exception))
            hash_env = root / '.env.hash'
            hash_env.write_text("KIMI_API_KEY='sk-hash#inside' # outer\n", encoding='utf-8')
            self.assertEqual(mod.parse_dotenv_key(hash_env, 'KIMI_API_KEY'), 'sk-hash#inside')
            with self.assertRaises(RuntimeError):
                mod.resolve_kimi_api_key_from_dotenv(root, root / 'missing.env')

            # Precedence: no_kimi_auth > cli > OMP_PACK_KIMI_API_KEY > dotenv > ambient KIMI_API_KEY > source_db
            out_dir = root / 'out_agent'
            rep, lbl = mod.resolve_kimi_auth_for_pack(
                repo_root=root, target_agent_dir=out_dir, source_db=root / 'missing.db',
                no_kimi_auth=True, environ={'KIMI_API_KEY': 'sk-amb'},
            )
            self.assertFalse(rep.injected)
            self.assertEqual(lbl, 'disabled')

            rep, lbl = mod.resolve_kimi_auth_for_pack(
                repo_root=root, target_agent_dir=out_dir, source_db=root / 'missing.db',
                environ={'KIMI_API_KEY': 'sk-amb'},
            )
            self.assertEqual((rep.source_kind, lbl), ('api_key', 'dotenv:.env.local'))
            c = sqlite3.connect(str(out_dir / 'auth.db'))
            self.assertEqual(
                c.execute('SELECT provider, credential_type, data, salt FROM auth_credentials').fetchall(),
                [('kimi-code', 'api_key', '{"key":"sk-local-priority"}', None)],
            )
            c.close()

            with self.assertRaises(RuntimeError):
                mod.resolve_kimi_auth_for_pack(
                    repo_root=root, target_agent_dir=out_dir, source_db=root / 'missing.db',
                    env_file=blank_env, environ={},
                )

            rep, lbl = mod.resolve_kimi_auth_for_pack(
                repo_root=root, target_agent_dir=out_dir, source_db=root / 'missing.db',
                environ={'OMP_PACK_KIMI_API_KEY': 'sk-pack-env'},
            )
            self.assertEqual((rep.source_kind, lbl), ('api_key', 'env:OMP_PACK_KIMI_API_KEY'))

            # CLI helper for ui_probe.ps1 must never echo the secret value to stdout.
            cli_out = root / 'cli_agent'
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = mod._cli_main(['--seed-ui-qa', str(cli_out), '--repo-root', str(root), '--required'])
            self.assertEqual(rc, 0)
            self.assertEqual(buf.getvalue().strip(), 'API_KEY_SOURCE=.env.local')
            self.assertNotIn('sk-local-priority', buf.getvalue())

            # Empty repo returns API_KEY_NONE cleanly when not required.
            empty_root = root / 'empty'
            empty_root.mkdir()
            buf2 = io.StringIO()
            with redirect_stdout(buf2):
                rc2 = mod._cli_main(['--seed-ui-qa', str(root / 'unused'), '--repo-root', str(empty_root)])
            self.assertEqual(rc2, 0)
            self.assertEqual(buf2.getvalue().strip(), 'API_KEY_NONE')


if __name__ == '__main__':
    unittest.main()
