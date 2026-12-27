"""Unit tests for scripts/gate.py 4.0 invariants."""
from __future__ import annotations

from pathlib import Path
import os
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
        files = {
            self._write(
                root,
                'docs/ui-spec.md',
                (
                    '# UI Spec\n\n'
                    '## 原型状态矩阵（Prototype Gate）\n\n'
                    '| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |\n'
                    '| --- | --- | --- | --- |\n'
                    f'{matrix_rows}\n'
                ),
            ),
        }
        return files

    def test_isolated_environment(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {
            'TEST_API_KEY': 'ambient', 'OMP_WORKER_CLI': 'override', 'CARGO_HOME': 'cargo-cache',
        }):
            root = Path(tmp).resolve()
            parent_home = Path.home()
            child = gate.isolated_environment(root)
            for key in ('HOME', 'USERPROFILE', 'OMP_BOT_HOME', 'PI_CODING_AGENT_DIR', 'OMP_DAEMON_DIR',
                        'TEMP', 'TMP', 'TMPDIR', 'BUN_TMPDIR', 'APPDATA', 'LOCALAPPDATA', 'XDG_CACHE_HOME'):
                self.assertEqual(Path(child[key]).resolve(strict=True).parent, root, key)
            subprocess.run([sys.executable, '-c', "from pathlib import Path; (Path.home()/'profile-probe').touch()"],
                           env=child, check=True)
            self.assertTrue((root / 'home/profile-probe').is_file())
            self.assertEqual(Path.home(), parent_home)
            self.assertNotIn('TEST_API_KEY', child)
            self.assertNotIn('OMP_WORKER_CLI', child)
            self.assertEqual(child['CARGO_HOME'], 'cargo-cache')

    def test_execution_evidence(self):
        source = {'kind': 'source', 'head': 'same', 'source_sha256': 'v1'}
        markers = list(gate.CHECKPOINTS)
        self.assertEqual(gate.result_scope('pr', source, source, markers, 'not_requested'), 'passed')
        self.assertEqual(gate.result_scope('milestone', source, source, markers, 'skipped'), 'partial')
        self.assertEqual(gate.result_scope('milestone', source, source, markers, 'passed'), 'passed')
        for invalid in ([], markers[1:], markers[:-1], markers + markers):
            with self.assertRaises(gate.GateFailure):
                gate.result_scope('pr', source, source, invalid, 'not_requested')
        with self.assertRaises(gate.GateFailure):
            gate.result_scope('milestone', source, source, markers, 'failed')
        with self.assertRaises(gate.GateFailure):
            gate.result_scope('pr', source, dict(source, source_sha256='v2'), markers, 'not_requested')
        lines = [f'test {name} ... ok' for name in gate.L3]
        self.assertEqual(gate.require_tests('\n'.join(lines), gate.L3), list(gate.L3))
        for bad in ('', 'running 0 tests', '\n'.join(lines[:-1]), '\n'.join(lines).replace('ok', 'ignored'),
                    '\n'.join(lines + lines), 'test model_message ... ok'):
            with self.assertRaises(gate.GateFailure):
                gate.require_tests(bad, gate.L3)
        with self.assertRaises(gate.GateFailure):
            gate.require_tests('test m1_ui::restored ... ok', (gate.L25,))
        prior = [f'test {name} ... ok' for name in (gate.L25, gate.L25_M2)]
        with self.assertRaisesRegex(gate.GateFailure, 'l25_m2_configured_steering'):
            gate.require_tests('\n'.join(prior), gate.L25_REQUIRED)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            subprocess.run(['git', '-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid',
                            'commit', '--allow-empty', '-qm', 'test'], cwd=root, check=True)
            exe = root / self._write(root, 'pkg/app.exe', 'same')
            self._write(root, 'pkg/runtime/engine.exe', 'v1')
            old = gate.candidate(root, exe, portable=True)
            self._write(root, 'pkg/runtime/engine.exe', 'v2')
            new = gate.candidate(root, exe, portable=True)
            self.assertNotEqual(old['package_sha256'], new['package_sha256'])
            with self.assertRaises(gate.GateFailure):
                gate.result_scope('pr', old, new, markers, 'not_requested')
            self._write(root, 'runtime/untracked.ts', 'new')
            self.assertNotEqual(new['source_sha256'], gate.candidate(root)['source_sha256'])
            before = gate.candidate(root)
            self._write(root, 'docs/manual-acceptance/m2.md', 'case changed')
            changed = gate.candidate(root)
            self.assertNotEqual(before['spec_sha256'], changed['spec_sha256'])
            with self.assertRaises(gate.GateFailure):
                gate.result_scope('pr', before, changed, markers, 'not_requested')

    def test_case_scope(self):
        from gate_lib.cases import check_scope
        from gate_lib.docs_checks import Case

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args):
                return subprocess.check_output(['git', *args], cwd=root, text=True).strip()
            git('init', '-q')
            spec = ('## M2.3 粘贴\n| ID | 行为与预期 | 验证层 | 自动化用例 ID |\n'
                    '| M2.3-01 | 短文直插 | L2 | `short_input` |\n')
            doc = self._write(root, 'docs/manual-acceptance/m2.md', spec)
            self._write(root, 'crates/app/src/lib.rs', 'fn before() {}')
            git('add', '.')
            git('-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid', 'commit', '-qm', 'base')
            base = git('rev-parse', 'HEAD')
            cases = {'M2.3-01': Case('短文直插', ('L2',), ('short_input',))}
            def scope(ids='', reason='', reduction='', current=None):
                return check_scope(root, base, cases if current is None else current, ids, reason, reduction)
            self.assertEqual(scope()['ids'], [])
            self._write(root, 'crates/app/tests/suite/main.rs', '#[test] fn test_only() {}')
            self.assertEqual(scope()['ids'], [])
            self._write(root, 'runtime/omp-worker/src/paste.ts', 'export const limit = 100;')
            with self.assertRaisesRegex(ValueError, 'no Case'):
                scope()
            with self.assertRaisesRegex(ValueError, 'unknown'):
                scope('M2.3-99')
            self.assertEqual(scope('M2.3-01')['ids'], ['M2.3-01'])
            with self.assertRaisesRegex(ValueError, 'placeholder'):
                scope(reason='TODO')
            self.assertEqual(scope(reason='提取常量，行为不变')['no_behavior'], '提取常量，行为不变')
            git('add', '.')
            with self.assertRaisesRegex(ValueError, 'no Case'):
                scope()
            git('-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid', 'commit', '-qm', 'implementation')
            with self.assertRaisesRegex(ValueError, 'no Case'):
                scope()
            self._write(root, doc, spec.replace('短文直插', '两行直插'))
            revised = {'M2.3-01': Case('两行直插', ('L2',), ('short_input',))}
            self.assertEqual(scope(current=revised)['ids'], ['M2.3-01'])
            self._write(root, doc, spec.replace('L2', 'L4-ONLY'))
            with self.assertRaisesRegex(ValueError, 'M2.3-01'):
                scope(reason='仅整理', current={})
            with self.assertRaisesRegex(ValueError, 'M2.3-01'):
                scope(current={'M2.3-01': Case('人工', ('L4-ONLY',), ())})
            self.assertIn('M2.3-01', scope(reason='仅整理', reduction='合并重复规格', current={})['reduced'])

    def test_case_bindings(self):
        from gate_lib.cases import bind
        from gate_lib.docs_checks import Case
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            suite = self._write(root, 'crates/app/tests/suite/copy.rs',
                                '#[test] fn drag() { case_eq!(copy, clipboard.text(), expected); }\n'
                                '#[test] fn plain() { assert_eq!(read(), expected); }\n'
                                '#[test] fn idle() { assert!(true); }\n'
                                '#[test] fn fake_eq() { assert_eq!(x, x); }\n'
                                '#[test] fn echo() { case_eq!(copy, true, true); }\n'
                                'fn assert_message() { println!("ok"); }\n'
                                '#[test] fn helper_only() { assert_message(); }\n'
                                '#[test] fn empty() { /* assert!(ok()); */ }\n'
                                '#[test] #[ignore] fn skipped() { assert!(ok()); }\n'
                                '#[test] fn fake() { println!("assert_eq!(x,y)"); }\n')
            def resolve(name, layer='L2'):
                return bind(root, {suite}, {'M1.2-09': Case('复制全文', (layer,), (name,))})
            self.assertIn('M1.2-09', resolve('drag#copy'))
            with self.assertRaisesRegex(ValueError, 'plain'):
                bind(root, {suite}, {k: Case('拖选', ('L2',), ('plain',)) for k in ('M1.2-08', 'M1.2-09')})
            worker = self._write(root, 'runtime/omp-worker/src/x.test.ts',
                                 'it("allow exactly once", () => { expectApprovalResult("allowed", result); });\n'
                                 'it("deny", () => { expectApprovalResult("denied", result); });\n')
            for name in ['allow', 'allow exactly once#denied', 'deny#allowed', 'deny']:
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'M1.3-03'):
                    bind(root, {worker}, {'M1.3-03': Case('审批', ('L1',), ('x.test.ts::' + name,))})
            for name, layer in [('missing', 'L2'), ('drag', 'L2'), ('plain#copy', 'L2'), ('drag#missing', 'L2'), ('drag#copy', 'L1'),
                                ('fake_eq', 'L2'), ('echo#copy', 'L2'), ('helper_only', 'L2'),
                                ('idle', 'L2'), ('empty', 'L2'), ('fake', 'L2'), ('skipped', 'L2')]:
                with self.subTest(name=name, layer=layer), self.assertRaisesRegex(ValueError, 'M1.2-09'):
                    resolve(name, layer)

    def test_case_execution(self):
        from gate_lib.cases import Binding, verify, bun_passes

        plan = {'M1.2-09': [Binding('drag#copy', 'L2', 'drag', 'copy')]}
        for tests, points in [([], ['drag#copy']), (['m::drag'], []), (['m::drag'], ['other#copy']),
                              (['m::drag', 'n::drag'], ['drag#copy']), (['m::drag_ignored'], ['drag#copy'])]:
            with self.subTest(tests=tests, points=points), self.assertRaisesRegex(ValueError, 'M1.2-09'):
                verify(plan, tests, points)
        self.assertEqual(verify(plan, ['m::drag'], ['drag#copy'])['M1.2-09']['result'], 'passed')
        plan['M1.2-09'].append(Binding('flow.json#copy', 'L3.5a', 'flow.json', 'copy'))
        self.assertEqual(verify(plan, ['m::drag'], ['drag#copy'])['M1.2-09']['result'], 'pending')
        worker = 'x.test.ts::deny'
        plan = {'M1.3-02': [Binding(worker + '#denied', 'L1', worker, 'denied')]}
        for points in [[], ['x.test.ts#allowed'], ['x.test.ts#denied'] * 2]:
            with self.assertRaisesRegex(ValueError, 'M1.3-02'):
                verify(plan, [worker], points)
        self.assertEqual(verify(plan, [worker], ['x.test.ts#denied'])['M1.3-02']['result'], 'passed')
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / 'results.xml'
            report.write_text('<testsuite><testcase file="x.test.ts" name="ok" assertions="2"/>'
                              '<testcase file="x.test.ts" name="empty" assertions="0"/>'
                              '<testcase file="x.test.ts" name="ignored" assertions="1"><skipped/></testcase>'
                              '<testcase file="x.test.ts" name="failed" assertions="2"><failure/></testcase>'
                              '</testsuite>', encoding='utf-8')
            self.assertEqual(bun_passes(report), ['x.test.ts::ok'])

    def test_benchmark_report(self):
        import json
        names = ('A_multi_repo_worktree', 'B_hot_cold_recycle', 'C_global_lsp_cap', 'D_sqlite_mtp_switch')
        cases = {k: {'passed': True} for k in names}
        report = {'benchmark': 'omp-bot-4.0', 'overall_passed': True, 'workloads': cases}
        data = {}
        gate.record_benchmark('build output\n' + json.dumps(report), data)
        self.assertEqual(data['workloads'], dict.fromkeys(names, True))
        for bad in ('', json.dumps(dict(report, overall_passed=False)),
                    json.dumps(dict(report, workloads={k: cases[k] for k in names[:-1]}))):
            with self.assertRaises(gate.GateFailure):
                gate.record_benchmark(bad, {})
        cases[names[1]] = {'passed': False, 'r5_to_r20_quiescent_drift': {'working_set_private_drift_mib': 18.89}}
        with self.assertRaisesRegex(gate.GateFailure, 'B_hot_cold_recycle'):
            gate.record_benchmark(json.dumps(report, indent=2), data)
        self.assertFalse(data['workloads'][names[1]])
        self.assertEqual(data['drift']['working_set_private_drift_mib'], 18.89)

    def test_qa_sections(self):
        import copy
        import importlib.util
        import json

        qa = gate.REPO_ROOT / '.agents/skills/omp-bot-ui-qa'
        spec = importlib.util.spec_from_file_location('qa_flow', qa / 'scripts/qa_flow.py')
        flow = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(flow)
        journey = json.loads((qa / 'e2e/m1_full_flow.json').read_text(encoding='utf-8-sig'))
        self.assertEqual(flow.select_steps(journey, 'full'), journey['steps'])
        for section in ('conversation', 'approval', 'scenery', 'recovery'):
            selected = flow.select_steps(journey, section)
            self.assertEqual(selected[0]['action'], 'launch')
            self.assertEqual(selected[-1]['action'], 'verify_clean_exit')
            self.assertLess(len(selected), len(journey['steps']))
            if section != 'scenery':
                self.assertFalse(any(step.get('key', '').startswith('landscape-') for step in selected))
            if section == 'recovery':
                self.assertEqual([s['checkpoint'] for s in selected if s.get('checkpoint') in gate.CHECKPOINTS], gate.CHECKPOINTS)
                self.assertEqual(sum(s['action'] == 'relaunch' for s in selected), 2)
        for field, value in [('checkpoint', 'deny'), ('checkpoint', 'resume_same'), ('check', 'resume'),
                             ('action', 'verify_clean_exit'), ('action', 'assert_exited'), ('part', 'dialog')]:
            missing = copy.deepcopy(journey)
            missing['steps'] = [s for s in missing['steps'] if s.get(field) != value]
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                flow.select_steps(missing, 'recovery')
        cases = flow.case_points(qa / 'e2e/m1_full_flow.json', journey['steps'])
        recovery = flow.case_points(qa / 'e2e/m1_full_flow.json', flow.select_steps(journey, 'recovery'))
        self.assertIn('M1.1-06a', cases)
        self.assertNotIn('M1.1-06a', recovery)
        self.assertEqual(recovery['M1.4-02'], ['clean_exit'])
        self.assertFalse(flow.case_points(qa / 'e2e/other.json', journey['steps']))
        for update in [{'action': 'inspect_snap'}, {'expect_matched': None}, {'checkpoint': 'status'}]:
            fake = copy.deepcopy(journey)
            next(s for s in fake['steps'] if s.get('checkpoint') == 'mascot').update(update)
            with self.subTest(update=update), self.assertRaises(ValueError):
                flow.select_steps(fake, 'full')
        fake = copy.deepcopy(journey)
        next(s for s in fake['steps'] if s.get('checkpoint') == 'restore')['action'] = 'wait_ms'
        with self.assertRaises(ValueError):
            flow.select_steps(fake, 'full')

    def test_m2_case_points_require_real_checks_and_complete_recovery(self):
        import copy
        import importlib.util
        import json

        qa = gate.REPO_ROOT / '.agents/skills/omp-bot-ui-qa'
        spec = importlib.util.spec_from_file_location('qa_flow', qa / 'scripts/qa_flow.py')
        flow = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(flow)
        path = qa / 'e2e/m2_full_flow.json'
        journey = json.loads(path.read_text(encoding='utf-8-sig'))
        steps = flow.select_steps(journey, 'full')
        cases = flow.case_points(path, steps)
        self.assertIn('history', cases['M2.1-02'])
        self.assertIn('articles', cases['M2.5-03'])
        self.assertIn('delivered', cases['M2.6-01'])
        self.assertIn('restarted', cases['M2.7-02'])
        for case, point in [('M2.2-05', 'command_icons'), ('M2.3-09', 'error_capsules'),
                            ('M2.4-05', 'gallery_hover'), ('M2.5-07', 'clean_snippet'),
                            ('M2.7-04', 'overview_actions')]:
            self.assertIn(point, cases[case])
            fake = copy.deepcopy(journey)
            next(s for s in fake['steps'] if s.get('checkpoint') == point)['action'] = 'inspect_snap'
            with self.subTest(point=point), self.assertRaises(ValueError):
                flow.select_steps(fake, 'full')
        self.assertEqual({point for refs in cases.values() for point in refs}, set(flow.flow_points(steps)))
        with self.assertRaises(ValueError):
            flow.select_steps(journey, 'recovery')
        for point, changes in (
            ('streaming', {'action': 'inspect_snap'}), ('history', {'action': 'wait_ms'}),
            ('search', {'expect_total': None}), ('delivered', {'checkpoint': 'injected'}),
            ('restarted', {'checkpoint': 'unchecked'}), ('m2_exit', {'action': 'inspect_snap'}),
        ):
            fake = copy.deepcopy(journey)
            next(s for s in fake['steps'] if s.get('checkpoint') == point).update(changes)
            with self.subTest(point=point), self.assertRaises(ValueError):
                flow.select_steps(fake, 'full')
        for field, value in [('action', 'relaunch'), ('checkpoint', 'pending'), ('state', 'restored'),
                             ('page', 'session'), ('link', '查看详情'), ('action', 'assert_clean_logs')]:
            fake = copy.deepcopy(journey)
            fake['steps'] = [s for s in fake['steps'] if s.get(field) != value]
            with self.subTest(missing=value), self.assertRaises(ValueError):
                flow.select_steps(fake, 'full')
        fake = copy.deepcopy(journey)
        first, last = [i for i, s in enumerate(fake['steps']) if s.get('checkpoint') in {'cancelled', 'restarted'}]
        fake['steps'][first], fake['steps'][last] = fake['steps'][last], fake['steps'][first]
        with self.assertRaises(ValueError):
            flow.select_steps(fake, 'full')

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

    def test_prototype_gate_matrix(self):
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

    def test_prototype_gate_rejects_ui_reference_import_and_missing_matrix(self):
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
            bad_rs = self._write(root, 'crates/app/src/lib.rs', 'const P: &str = "ui-reference/index.html";')
            bad_ts = self._write(root, 'runtime/omp-worker/src/a.ts', 'const p = "ui-reference/00-brand-shell";')
            files |= {bad_rs, bad_ts}
            proto_errors = gate.check_prototype_gate(root, files)
            dep_errors = gate.check_native_and_deps(root, files)
            self.assertFalse(any('roadmap' in e for e in proto_errors))
            self._write(root, 'docs/ui-spec.md', '# no matrix')
            self.assertTrue(any('Prototype Gate' in e for e in gate.check_prototype_gate(root, files)))
            self.assertTrue(gate.check_prototype_gate(root, files - {'docs/ui-spec.md'}))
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

            # missing_runtime_paths catches all 4 REQUIRED_NODE_MODULES, empty natives dir, and non-dir files.
            missing = setup_mod.missing_runtime_paths(root)
            for rel in setup_mod.REQUIRED_NODE_MODULES:
                self.assertIn(rel, missing)
            self.assertIn('vendor/oh-my-pi/packages/natives/native/pi_natives.*.node', missing)
            for rel in setup_mod.REQUIRED_NODE_MODULES:
                (root / rel).mkdir(parents=True, exist_ok=True)
            nat = root / 'vendor' / 'oh-my-pi' / 'packages' / 'natives' / 'native'
            nat.mkdir(parents=True, exist_ok=True)
            self.assertEqual(
                setup_mod.missing_runtime_paths(root),
                ['vendor/oh-my-pi/packages/natives/native/pi_natives.*.node'],
            )
            (nat / 'pi_natives.win32-x64.node').write_bytes(b'')
            self.assertEqual(setup_mod.missing_runtime_paths(root), [])
            bad_file = root / 'not-a-dir'
            bad_file.write_text('x', encoding='utf-8')
            with self.assertRaises(setup_mod.SetupError):
                setup_mod._link_dir(bad_file, root / 'node_modules')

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

    def test_js_predictor_resolves_bundled_native_offline(self):
        from pack import worker_bundle as worker

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pkg = root / '离线 包'
            native = root / 'natives'
            self._write(native, 'package.json', '{"version":"19.8.14"}')
            self._write(native, 'native/' + worker.ADDON, 'addon')
            bun = root / 'bun.exe'
            bun.write_bytes(b'bun')
            worker.stage_runtime(bun, native, pkg, 'js')
            # Use the SDK daemon's resolver from the packaged script, outside the project.
            (pkg / worker.SCRIPT).write_text(
                'console.log(Bun.resolveSync("@oh-my-pi/pi-natives", import.meta.dir));', encoding='utf-8',
            )
            env = gate.isolated_environment(root)
            env['BUN_CONFIG_REGISTRY'] = env['npm_config_registry'] = 'http://127.0.0.1:1/'
            result = subprocess.run(
                ['bun', '--no-install', '--no-env-file', str(pkg / worker.SCRIPT)],
                env=env, cwd=env['OMP_DAEMON_DIR'], capture_output=True, encoding='utf-8', timeout=10,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            target = pkg / 'runtime/native' / worker.ADDON
            self.assertEqual(Path(result.stdout.strip()).resolve(), target.resolve())
            self.assertEqual(list(pkg.rglob('*.node')), [target])
            self.assertIn('--splitting', worker.build_command(bun, root, pkg, 'js'))

    def test_compiled_worker_build_and_launch(self):
        pack_dir = str(Path(__file__).resolve().parent / 'pack')
        if pack_dir not in sys.path:
            sys.path.insert(0, pack_dir)
        import package_portable as pack
        import worker_bundle as worker
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pkg = root / '便携 包'
            native = root / 'natives'
            (native / 'native').mkdir(parents=True)
            manifest = native / 'package.json'
            manifest.write_text('{"version":"19.8.14"}', encoding='utf-8')
            (native / 'native' / worker.ADDON).write_bytes(b'addon')
            bun = root / 'bun.exe'
            bun.write_bytes(b'bun')
            cmd = worker.build_command(bun, root, pkg, 'bytecode')
            for flag in ('--compile', '--splitting', '--bytecode', '--format=esm', '--windows-hide-console',
                         '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig', f'--outfile={pkg / worker.ENGINE}'):
                self.assertIn(flag, cmd)
            worker.stage_runtime(bun, native, pkg, 'bytecode')
            self.assertEqual((pkg / 'runtime/native/19.8.14' / worker.ADDON).read_bytes(), b'addon')
            self.assertFalse((pkg / worker.BUN).exists())
            with self.assertRaises(FileNotFoundError):
                worker.worker_command(pkg)
            engine = pkg / worker.ENGINE
            engine.touch()
            self.assertEqual(worker.worker_command(pkg), [str(engine), '--stdio'])
            launch = pack.build_catboy_cmd(None)
            self.assertIn(f'OMP_WORKER_CLI=%~dp0{worker.ENGINE}', launch)
            if os.name == 'nt':
                # Observe the real launcher's child cwd and engine path, without opening a GUI.
                import shutil
                external = root / 'external project'
                external.mkdir()
                launcher = pkg / 'Catboy.cmd'
                launcher.write_bytes(launch.encode('ascii'))
                shutil.copyfile(os.environ['ComSpec'], pkg / 'omp-app.exe')
                (external / 'probe.cmd').write_bytes(b'@echo %CD%\r\n@echo %OMP_WORKER_CLI%\r\n')
                child = subprocess.run([str(launcher), '/d', '/u', '/c', 'probe.cmd'], cwd=external,
                                       env=gate.isolated_environment(root), creationflags=subprocess.CREATE_NO_WINDOW,
                                       stdin=subprocess.DEVNULL, capture_output=True, timeout=10, check=True)
                self.assertEqual(child.stdout.decode('utf-16-le').splitlines(), [str(external), str(engine)])
            self.assertNotIn('bun.exe', launch)
            self.assertNotIn('cli.js', launch)
            self.assertIn('PI_NATIVES_DIR=%~dp0runtime\\native', launch)
            legacy = root / 'legacy'
            worker.stage_runtime(bun, native, legacy, 'js')
            (legacy / worker.SCRIPT).touch()
            self.assertEqual(worker.worker_command(legacy), [
                str(legacy / worker.BUN), '--no-env-file', str(legacy / worker.SCRIPT), '--stdio',
            ])
            self.assertIn('cli.js', pack.build_catboy_cmd(None, 'js'))
            self.assertNotIn('--compile', worker.build_command(bun, root, legacy, 'js'))
            manifest.write_text('{"version":"../outside"}', encoding='utf-8')
            with self.assertRaises(ValueError):
                worker.stage_runtime(bun, native, pkg, 'bytecode')

    def test_package_portable_api_key_auth_dotenv_and_cli(self):
        import io
        import sqlite3
        import importlib.util
        from contextlib import redirect_stdout

        def load_mod(name: str, rel: str):
            spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parent / 'pack' / rel)
            mod = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = mod
            spec.loader.exec_module(mod)
            return mod

        auth = load_mod('auth_inject', 'auth_inject.py')
        pkg = load_mod('package_portable', 'package_portable.py')

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            api_agent = root / 'pkg' / 'data' / 'agent'
            api_agent.mkdir(parents=True)
            (api_agent / 'auth.db-wal').write_bytes(b'stale')
            rep_multi = auth.inject_provider_api_keys(
                api_agent, {'kimi-code': 'sk-kimi-test', 'xai': 'xai-unit-test'},
            )
            self.assertEqual(rep_multi.providers, ('kimi-code', 'xai'))
            self.assertEqual(rep_multi.default_model, 'kimi-code/k3.2-flash')
            self.assertFalse((api_agent / 'auth.db-wal').exists())
            self.assertEqual(
                auth.verify_auth_db(root / 'pkg', expect_auth=True, expected_providers=('kimi-code', 'xai')),
                ['kimi-code', 'xai'],
            )
            dst = sqlite3.connect(str(api_agent / 'auth.db'))
            rows = dst.execute(
                'SELECT provider, credential_type, data, salt FROM auth_credentials ORDER BY provider'
            ).fetchall()
            dst.execute("INSERT INTO auth_credentials (provider, credential_type, data) VALUES ('bad', 'api_key', '{}')")
            dst.commit()
            dst.close()
            self.assertEqual(
                rows,
                [
                    ('kimi-code', 'api_key', '{"key":"sk-kimi-test"}', None),
                    ('xai', 'api_key', '{"key":"xai-unit-test"}', None),
                ],
            )
            with self.assertRaises(RuntimeError):
                auth.verify_auth_db(root / 'pkg', expect_auth=True)
            with self.assertRaises(RuntimeError):
                auth.verify_auth_db(root / 'pkg', expect_auth=False)

            cmd_txt = pkg.build_catboy_cmd('xai/grok-4.6')
            self.assertIn('OMP_DEFAULT_MODEL=xai/grok-4.6', cmd_txt)
            self.assertIn('"%~dp0omp-app.exe"', cmd_txt)
            self.assertNotIn('cd /d "%~dp0"', cmd_txt)
            self.assertIn('\r\n', cmd_txt)
            self.assertNotIn('\r\r\n', cmd_txt)

            # Dotenv merge: .env supplies kimi-code, .env.local overrides kimi-code and adds xai.
            env_base = root / '.env'
            env_local = root / '.env.local'
            env_base.write_text(
                '\ufeff# base file\nexport KIMI_API_KEY="sk-base\\"key" # trailing\n',
                encoding='utf-8',
            )
            self.assertEqual(auth.parse_dotenv_key(env_base, 'KIMI_API_KEY'), 'sk-base"key')
            env_local.write_text(
                "KIMI_API_KEY='sk-local-priority'  # comment\nXAI_API_KEY=xai-local-key\n",
                encoding='utf-8',
            )
            merged, srcs = auth.resolve_dotenv_provider_keys(root)
            self.assertEqual(merged, {'kimi-code': 'sk-local-priority', 'xai': 'xai-local-key'})
            self.assertEqual(srcs, ['.env', '.env.local'])

            blank_env = root / '.env.blank'
            blank_env.write_text('KIMI_API_KEY=\nXAI_API_KEY= # fill in\nXAI_OAUTH_TOKEN=\t# tab\n', encoding='utf-8')
            self.assertIsNone(auth.parse_dotenv_key(blank_env, 'KIMI_API_KEY'))
            self.assertIsNone(auth.parse_dotenv_key(blank_env, 'XAI_API_KEY'))
            self.assertIsNone(auth.parse_dotenv_key(blank_env, 'XAI_OAUTH_TOKEN'))
            edge_env = root / '.env.edge'
            edge_env.write_text("export\tXAI_API_KEY='xai-hash#ok' # note\n", encoding='utf-8')
            self.assertEqual(auth.parse_dotenv_key(edge_env, 'XAI_API_KEY'), 'xai-hash#ok')
            bad_env = root / '.env.bad'
            bad_env.write_text('XAI_API_KEY="xai-secret-never-echo\n', encoding='utf-8')
            with self.assertRaises(RuntimeError) as bad_ctx:
                auth.parse_dotenv_key(bad_env, 'XAI_API_KEY')
            self.assertNotIn('xai-secret-never-echo', str(bad_ctx.exception))
            for bad_model in ('', 'grok-4.6', '/grok-4.6', 'xai/', 'kimi-code/k3.2-flash'):
                with self.assertRaises(RuntimeError):
                    auth.validate_default_model(bad_model, ('xai',))
            self.assertEqual(auth.validate_default_model('xai/grok-4.6', ('xai',)), 'xai')

            out_dir = root / 'out_agent'
            rep_off, lbl_off = auth.resolve_auth_for_pack(
                repo_root=root, target_agent_dir=out_dir, no_auth=True, environ={'XAI_API_KEY': 'xai-amb'},
            )
            self.assertFalse(rep_off.injected)
            self.assertEqual(lbl_off, 'disabled')

            # Dotenv hit must NOT sweep ambient shell secrets into plaintext auth.db.
            rep_pack, lbl_pack = auth.resolve_auth_for_pack(
                repo_root=root, target_agent_dir=out_dir, environ={'XAI_OAUTH_TOKEN': 'tok-amb'},
            )
            self.assertEqual(rep_pack.providers, ('kimi-code', 'xai'))
            self.assertEqual(rep_pack.default_model, 'kimi-code/k3.2-flash')
            self.assertEqual(lbl_pack, 'dotenv:.env+.env.local[kimi-code,xai]')
            self.assertNotIn('tok-amb', lbl_pack)

            with self.assertRaises(RuntimeError):
                auth.resolve_auth_for_pack(
                    repo_root=root, target_agent_dir=out_dir, env_file=blank_env, environ={'XAI_API_KEY': 'xai-amb'},
                )
            with self.assertRaises(RuntimeError):
                auth.resolve_dotenv_provider_keys(root, root / 'missing.env')

            empty_root = root / 'empty'
            empty_root.mkdir()
            rep_env, lbl_env = auth.resolve_auth_for_pack(
                repo_root=empty_root, target_agent_dir=out_dir, environ={'XAI_OAUTH_TOKEN': 'tok-amb'},
            )
            self.assertEqual(rep_env.providers, ('xai-oauth',))
            self.assertEqual(rep_env.default_model, 'xai-oauth/grok-4.6')
            self.assertEqual(lbl_env, 'env:XAI_OAUTH_TOKEN[xai-oauth]')
            with self.assertRaises(RuntimeError):
                auth.resolve_auth_for_pack(repo_root=empty_root, target_agent_dir=out_dir, environ={})

            cli_out = root / 'cli_agent'
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = auth._cli_main(['--seed-ui-qa', str(cli_out), '--repo-root', str(root), '--required'])
            self.assertEqual(rc, 0)
            self.assertEqual(buf.getvalue().strip(), 'API_KEY_SOURCE=.env+.env.local[kimi-code,xai]')
            self.assertNotIn('xai-local-key', buf.getvalue())
            self.assertNotIn('sk-local-priority', buf.getvalue())

            buf2 = io.StringIO()
            with redirect_stdout(buf2):
                rc2 = auth._cli_main(['--seed-ui-qa', str(root / 'unused'), '--repo-root', str(empty_root)])
            self.assertEqual(rc2, 0)
            self.assertEqual(buf2.getvalue().strip(), 'API_KEY_NONE')

            # clean_old_bundles removes stale catboy-* dirs/zips while keeping active bundle.
            dist_dir = root / 'dist'
            (dist_dir / 'catboy-old').mkdir(parents=True)
            (dist_dir / 'catboy-old.zip').write_bytes(b'old')
            (dist_dir / 'catboy-cur').mkdir(parents=True)
            (dist_dir / 'catboy-cur.zip').write_bytes(b'cur')
            (dist_dir / 'keep-other').mkdir(parents=True)
            removed = pkg.clean_old_bundles(dist_dir, 'catboy-cur')
            self.assertEqual(removed, ['catboy-old', 'catboy-old.zip'])
            self.assertTrue((dist_dir / 'catboy-cur').is_dir())
            self.assertTrue((dist_dir / 'catboy-cur.zip').is_file())
            self.assertTrue((dist_dir / 'keep-other').is_dir())

    def test_acceptance_consistency_and_manual_automation_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {self._write(root, d, '# ok\n') for d in gate.CORE_DOCS}
            files.add(self._write(root, 'docs/evidence/m1/m1-1.webp', 'RIFF'))
            files.add(self._write(
                root,
                'docs/manual-acceptance/m1.md',
                (
                    '# M1\n\n'
                    '## M1.1 欢迎页\n\n'
                    '| ID | 行为与预期 | 验证层 | 自动化用例 ID |\n'
                    '| --- | --- | --- | --- |\n'
                    '| M1.1-01 | 动效 | L2 | m1_ui::welcome |\n\n'
                    '| ID | 行为与预期 | 验证层 | 结果 | 版本与说明 |\n'
                    '| --- | --- | --- | --- | --- |\n'
                    '| M1.1-02 | 高刷 | L4-ONLY | 待验 | |\n\n'
                    '## M1.2 对话\n\n'
                    '| ID | 验收项 | 操作步骤 | 预期结果 | 验证层 | 自动化用例 ID | 结果 | 备注 |\n'
                    '| --- | --- | --- | --- | --- | --- | --- | --- |\n'
                    '| M1.2-01 | 发送 | step | ok | L2.5 | - | 待验 | |\n'
                ),
            ))
            self._write(
                root,
                'docs/acceptance.md',
                (
                    '# Acceptance\n\n'
                    '| 切片 | 对标 | 条件 | 状态 | 证据 | 真机截图与 UI 审核 |\n'
                    '| --- | --- | --- | --- | --- | --- |\n'
                    '| M0.1 | base | ok | 通过（L1） | - | 不涉及 UI |\n'
                    '| M1.1 | welcome | ok | 通过（L1/L2） | - | UI 审核通过（Clean）![shot](evidence/m1/m1-1.webp) |\n'
                    '| M1.2 | chat | ok | 可人工验收 | - | 待真机审核 |\n'
                    '| M1.3 | approval | ok | 待真机审核 | - | 待真机审核 |\n'
                    '| F01 | flow | ok | 通过（L1） | - | 待人工接管 |\n'
                ),
            )
            errors = gate.check_docs(root, files)
            # M0.1 (不涉及 UI), M1.1 (Clean + auto ID + L4-ONLY allowed), M1.3 (WIP), F01 (exempt) pass;
            # M1.2 triggers both 待真机审核 contradiction and missing 自动化用例 ID on M1.2-01.
            self.assertTrue(any('M1.2' in e and '待真机审核' in e for e in errors))
            self.assertTrue(any('M1.2-01' in e and '自动化用例 ID' in e for e in errors))
            self.assertFalse(any('M0.1' in e for e in errors))
            self.assertFalse(any('M1.1' in e for e in errors))
            self.assertFalse(any('M1.3' in e for e in errors))
            self.assertFalse(any('F01' in e for e in errors))

            # Check unfinished and unlisted sections too. An image does not supply a missing binding.
            with (root / 'docs/manual-acceptance/m1.md').open('a', encoding='utf-8') as f:
                f.write('\n## M1.5 新行为\n| ID | 行为与预期 | 验证层 | 自动化用例 ID |\n'
                        '| M1.5-01 | 发送 | L2 | - |\n| M1.5-01 | 重复 | L5 | demo |\n'
                        '| M1.5-02 | 发送 | L4-ONLY | - |\n| M1.5-03 | 缺列 | L2 |\n')
            with (root / 'docs/acceptance.md').open('a', encoding='utf-8') as f:
                f.write('| M1.1-06 至 06b | range | ok | 通过 | - | 不涉及 UI |\n')
            errors = '\n'.join(gate.check_docs(root, files))
            for expected in ('duplicate case ID M1.5-01', 'M1.5-01 invalid 验证层', 'M1.5-01 must list',
                             'M1.5-02 L4-ONLY', 'M1.5-03 malformed', 'invalid or duplicate slice ID'):
                self.assertIn(expected, errors)

    def test_loopback_verify_prewrites_models_and_fails_fast_on_rpc_error(self):
        import importlib.util
        import io
        import json
        import time

        pack_dir = str(Path(__file__).resolve().parent / 'pack')
        if pack_dir not in sys.path:
            sys.path.insert(0, pack_dir)
        auth = importlib.import_module('auth_inject')
        lv = importlib.import_module('loopback_verify')

        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp) / 'pkg'
            (pkg / 'bun').mkdir(parents=True)
            (pkg / 'runtime' / 'omp-worker').mkdir(parents=True)
            (pkg / 'runtime' / 'native').mkdir(parents=True)
            (pkg / 'bun' / 'bun.exe').write_bytes(b'')
            (pkg / 'runtime' / 'omp-worker' / 'cli.js').write_text('', encoding='utf-8')
            auth.inject_provider_api_keys(pkg / 'data' / 'agent', {'kimi-code': 'sk-test'})

            observed: dict[str, object] = {}

            class FakeProc:
                def __init__(self, _cmd, **_kwargs):
                    import queue as q_mod
                    self._q: q_mod.Queue[str | None] = q_mod.Queue()
                    self.returncode = None
                    env = _kwargs.get('env') or {}
                    agent_dir = Path(env['PI_CODING_AGENT_DIR'])
                    observed['models_exists_at_spawn'] = (agent_dir / 'models.yml').is_file()
                    parent = self

                    class FakeStdin:
                        def write(self, data: str) -> None:
                            for ln in data.splitlines():
                                if not ln.strip():
                                    continue
                                req = json.loads(ln)
                                rid, m = req['id'], req['method']
                                if m == 'probe_auth':
                                    pdir = Path(req['params']['agentDir'])
                                    observed['probe_has_models'] = (pdir / 'models.yml').is_file()
                                    parent._q.put(json.dumps({'id': rid, 'result': {'configured': True, 'provider': 'kimi-code'}}))
                                elif m == 'open_session':
                                    parent._q.put(json.dumps({'id': rid, 'result': {
                                        'temperature': 'hot', 'sessionFile': 's.jsonl',
                                        'auth': {'configured': True, 'provider': 'kimi-code'},
                                    }}))
                                elif m == 'send_prompt':
                                    parent._q.put(json.dumps({'id': rid, 'error': '未找到指定的模型「loopback/loopback-model」'}))

                        def flush(self) -> None:
                            pass

                    self.stdin = FakeStdin()
                    self.stdout = self._iter_stdout()
                    self.stderr = io.StringIO('')

                def _iter_stdout(self):
                    while True:
                        item = self._q.get()
                        if item is None:
                            break
                        yield item + '\n'

                def poll(self):
                    return self.returncode

                def kill(self) -> None:
                    self.returncode = -9
                    self._q.put(None)

                def wait(self, timeout=None) -> int:
                    self._q.put(None)
                    return self.returncode or 0

            with mock.patch.object(lv.subprocess, 'Popen', side_effect=FakeProc):
                t0 = time.monotonic()
                with self.assertRaises(RuntimeError) as ctx:
                    lv.run_packaged_loopback_self_test(
                        pkg,
                        expect_auth=True,
                        expected_providers=('kimi-code',),
                        default_model='kimi-code/k3.2-flash',
                    )
                elapsed = time.monotonic() - t0

            self.assertTrue(observed.get('models_exists_at_spawn'))
            self.assertFalse(observed.get('probe_has_models'))
            self.assertIn('未找到指定的模型', str(ctx.exception))
            self.assertLess(elapsed, 2.0)


if __name__ == '__main__':
    unittest.main()
