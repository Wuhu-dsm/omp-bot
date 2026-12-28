"""Self-check the dev5 gate against small, intentionally invalid candidates."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gate
from gate_lib import REVISION, SDK, VERSION, candidate, cases, isolated_environment
from gate_lib import deps_checks as deps, docs_checks as docs


class GateChecksTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def write(self, path, text):
        p = self.root / path
        p.parent.mkdir(exist_ok=True, parents=True)
        p.write_text(text, encoding='utf-8')
        return p

    def repo(self):
        def git(*args):
            subprocess.run(['git', *args], check=True, cwd=self.root, stdout=subprocess.DEVNULL)
        git('init', '-q')
        git('add', '.')
        git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
            '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Synthetic test baseline')

    def test_isolated_environment(self):
        with patch.dict(os.environ, {'HOME': '/outside', 'USERPROFILE': '/outside',
                                     'BUN_OPTIONS': 'preload', 'SAMPLE_API_KEY': 'fake',
                                     'V5_SDK_ROOT': 'bad', 'XDG_CACHE_HOME': '/outside'}):
            env = isolated_environment(self.root)
        for k in ('HOME', 'USERPROFILE', 'TEMP', 'TMP', 'PI_CODING_AGENT_DIR', 'OMP_BOT_HOME',
                  'OMP_DAEMON_DIR', 'BUN_INSTALL_CACHE_DIR', 'XDG_CACHE_HOME'):
            self.assertEqual(Path(env[k]).parent, self.root)
        self.assertFalse({'SAMPLE_API_KEY', 'BUN_OPTIONS', 'V5_SDK_ROOT'} & env.keys())
        self.assertEqual(env['BUN_CONFIG_NO_INSTALL'], '1')
        with patch.object(Path, 'is_symlink', return_value=True), self.assertRaises(ValueError):
            isolated_environment(self.root)

    def test_workspaces_and_lock(self):
        for name in ('package.json', 'bun.lock', 'runtime/v5/package.json',
                     'runtime/v5/tsconfig.json', 'runtime/omp-adapter/package.json'):
            dst = self.root / name
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(gate.ROOT / name, dst)
        deps.workspaces(self.root)
        p = self.root / 'package.json'
        original = deps.load(p)
        for bad in (dict(original, workspaces=['runtime/*']),
                    dict(original, scripts={'pack': 'python scripts/pack/package_portable.py'}),
                    dict(original, dependencies={'@oh-my-pi/pi-coding-agent': 'link:vendor'}),
                    dict(original, packageManager='bun@0')):
            self.write('package.json', json.dumps(bad))
            with self.assertRaises(ValueError):
                deps.workspaces(self.root)
        self.write('package.json', json.dumps(original))
        service = self.root / 'runtime/v5/package.json'
        v5 = deps.load(service)
        changed = {**v5, 'scripts': {**v5['scripts'], 'test': v5['scripts']['test'] + ' && bun tests/measure.ts'}}
        self.write('runtime/v5/package.json', json.dumps(changed))
        with self.assertRaisesRegex(ValueError, 'functional tests only'):
            deps.workspaces(self.root)
        self.write('runtime/v5/package.json', json.dumps(v5))
        lock = (self.root / 'bun.lock').read_text(encoding='utf-8')
        self.write('bun.lock', lock.replace('zod@4.6.7', 'zod@0'))
        with self.assertRaises(ValueError):
            deps.workspaces(self.root)

    def test_import_boundaries(self):
        server = 'runtime/v5/server/main.ts'
        deps.import_boundaries(server, 'import { Pages } from "@omp-bot/omp-adapter/history"')
        deps.import_boundaries('runtime/v5/runner/main.ts', 'import "@omp-bot/omp-adapter"')
        deps.import_boundaries('runtime/omp-adapter/src/entry.ts', 'const edit = /^(rename|format)$/')
        for path, source in [
            ('runtime/omp-adapter/src/history.ts', 'import { rename as move } from "node:fs/promises"'),
            ('runtime/omp-adapter/src/history.ts', 'import * as fs from "fs"'),
            ('runtime/omp-adapter/src/history.ts', 'await handle.truncate(0)'),
            ('runtime/omp-adapter/src/history.ts', 'await open(path, "w")'),
            (server, 'import "@omp-bot/omp-adapter"'),
            (server, 'await import("../runner/main.ts")'),
            (server, 'await import(other)'),
            (server, 'import "../../omp-adapter/src/index.ts"'),
            ('runtime/v5/protocol.ts', 'export * from "@omp-bot/omp-adapter"'),
            ('runtime/omp-adapter/src/history.ts', 'import "./index.ts"'),
            ('runtime/omp-adapter/src/journal.ts', 'import { writeFile } from "node:fs"'),
            ('runtime/v5/runner/main.ts', 'import {Database} from "bun:sqlite"'),
            ('clients/swift/Client.swift', 'import SQLite3'),
            ('clients/swift/Client.swift', 'import SwiftUI'),
            ('clients/swift/Client.swift', 'let file = "runner.token"'),
            ('clients/swift/Client.swift', 'import WebView2'),
            (server, 'import "../tests/fault.ts"'),
            (server, 'const path = "ui-reference/a"'),
        ]:
            with self.subTest(path=path, source=source), self.assertRaises(ValueError):
                deps.import_boundaries(path, source)

    def test_repository_rules(self):
        source = 'runtime/v5/protocol.ts'
        self.assertEqual(deps.repository_rules(source, '\n'*500), [])
        self.assertTrue(deps.repository_rules(source, '\n'*501))
        for path in ('scripts/old.py', 'scripts/gate_lib/verify_it.py', 'experiments/a.ts',
                     'a.patch', 'Cargo.toml', 'runtime/omp-compat/a.ts', 'runtime/other/x.ts'):
            with self.assertRaises(ValueError):
                deps.repository_rules(path)
        for s in ('\n'*801, 'runRpcMode()', 'import "electron"', 'gen:rpc'):
            with self.assertRaises(ValueError):
                deps.repository_rules(source, s)
        link = f'160000 {REVISION} 0\t{SDK}'
        cfg = (gate.ROOT / '.gitmodules').read_text(encoding='utf-8')
        deps.check_pin(link, REVISION + VERSION, cfg)
        with self.assertRaises(ValueError):
            deps.check_pin(link.replace(REVISION, '0'*40), REVISION + VERSION, cfg)

    def test_prototype_matrix(self):
        table = ('## 原型状态矩阵\n| 切片 | 状态 | 模块 | 资产 |\n| - | - | - | - |\n'
                 '| A | Signed | `clients/swift/UI/shell` | `ui-reference/a.html?x=3` |\n'
                 '| B | Draft | `clients/swift/UI/shell/draft` | — |\n## 下一节')
        files = {'ui-reference/a.html', 'clients/swift/UI/shell/Example.swift'}
        self.assertEqual(docs.prototypes(table, files)['sources'], 1)
        for bad in (files - {'ui-reference/a.html'}, files | {'clients/swift/UI/shell/draft/View.swift'},
                    files | {'clients/swift/UI/unknown.swift'}):
            with self.assertRaises(ValueError):
                docs.prototypes(table, bad)
        for bad in (table.replace('Signed', 'Pending'), table.replace('.html', '.png')):
            with self.assertRaises(ValueError):
                docs.prototypes(bad, files | {'ui-reference/a.png'})

    def test_document_consistency(self):
        content = {p.relative_to(gate.ROOT).as_posix(): p.read_text(encoding='utf-8')
                   for p in (gate.ROOT / 'docs').rglob('*.md')}
        self.assertEqual(docs.inventory(content)['retained'], 89)
        for path, before, after in (
                ('docs/acceptance.md', '| F17 |', '| F16 |'),
                ('docs/acceptance.md', '| M1.1 |', '| M1.2 |'),
                (docs.PLAN + 'reuse.md', '06a, 06b', '06a, 06a'),
                (docs.PLAN + 'backlog.md', 'T01 | 无', 'T01 | T04'),
                (docs.SPECS + 'm1.md', 'L4-ONLY', 'L1')):
            bad = {**content, path: content[path].replace(before, after, 1)}
            with self.subTest(path=path), self.assertRaises(ValueError):
                docs.inventory(bad)
        for ref in ('missing.md', 'a.md#missing'):
            with self.assertRaises(ValueError):
                docs.links({'a.md': f'# Hello\n[link]({ref})'}, {'a.md'})

    def test_contract_drift(self):
        src = 'request("hello", schema)\nexport const errors = ["busy"] as const;'
        route = 'case "hello": return;'
        doc = '## v1 接口清单\n| `hello` | OK |\nServer 推送\n### 失败时的客户端动作\n`busy`\n## 从启动'
        self.assertEqual(docs.contracts(src, route, doc)['methods'], 1)
        for a, b, c in [(src + src, route, doc), (src, route.replace('hello', 'gone'), doc),
                        (src, route, doc.replace('busy', 'unknown')), (src, route, doc.replace('hello', 'gone'))]:
            with self.assertRaises(ValueError):
                docs.contracts(a, b, c)

    def test_binding_guards(self):
        target = 'runtime/v5/tests/a.journey.test.ts'
        source = 'test("real", () => { expect(actual).toBe(1); });'
        self.write(target, source)
        case = cases.Case('read real result', 'L2.5', 'a.journey.test.ts::real')
        entries = cases.catalog(self.root, {target})
        cases.bind({'A': case}, entries)
        ui = 'runtime/v5/tests/shell.ui.test.ts'
        self.write(ui, source)
        entries_ui = cases.catalog(self.root, {ui})
        self.assertEqual(entries_ui, {'shell.ui.test.ts::real': 'L2'})
        with self.assertRaises(ValueError):
            cases.bind({'B': case._replace(ref='shell.ui.test.ts::real')}, entries_ui)
        for invalid in ({'A': case, 'B': case}, {'A': case._replace(layer='L1')}, {}):
            with self.assertRaises(ValueError):
                cases.bind(invalid, entries)
        for text in ('// '+source, '/* '+source+' */', source+'\n'+source,
                     source.replace('test(', 'test.skip('), 'test("real", () => {});'):
            self.write(target, text)
            with self.assertRaises(ValueError):
                cases.catalog(self.root, {target})
        with self.assertRaises(ValueError):
            cases.parse('docs/manual-acceptance/m51.md', '## M51.1 Title\n| M51.1-01 | empty | L1 | — |')

    def test_execution_evidence(self):
        plan = {'A': cases.Case('observe', 'L1', 'x.test.ts::actual')}
        row = '<testcase file="x.test.ts" name="actual" assertions="2">{}</testcase>'
        def report(body):
            return cases.bun_results(self.write('report.xml', '<testsuite>'+body+'</testsuite>'))
        entries, n = report(row.format(''))
        self.assertEqual(n, 2)
        self.assertIn('A', cases.verify(plan, entries))
        for body in ('', '<', row.format('').replace('"2"', '"0"'), row.format('<skipped/>'),
                     row.format('<failure/>'), row.format('<error/>')):
            with self.assertRaises(ValueError):
                report(body)
        inconsistent = '<testsuites failures="1">' + row.format('') + '</testsuites>'
        with self.assertRaises(ValueError):
            cases.bun_results(self.write('inconsistent.xml', inconsistent))
        for actual in ([], entries*2, entries + ['extra']):
            with self.assertRaises(ValueError):
                cases.verify(plan, actual)

    def test_scope(self):
        spec = 'docs/manual-acceptance/m51.md'
        first = '## M51.1 Sample\n| M51.1-01 | first | L1 | `a.test.ts::first` |\n'
        second = '| M51.1-02 | second | L1 | `a.test.ts::second` |\n'
        self.write(spec, first)
        self.repo()
        self.write('runtime/v5/server/sample.ts', 'export const n = 1;')
        mapped = cases.parse(spec, first)
        with self.assertRaisesRegex(ValueError, 'product'):
            cases.scope(self.root, 'HEAD', mapped)
        with self.assertRaisesRegex(ValueError, 'unknown'):
            cases.scope(self.root, 'HEAD', mapped, ids='M1.1-01')
        self.assertEqual(cases.scope(self.root, 'HEAD', mapped, ids='M51.1-01')['ids'], ['M51.1-01'])
        self.write(spec, first+second)
        self.assertEqual(cases.scope(self.root, 'HEAD', cases.parse(spec, first+second))['ids'], ['M51.1-02'])
        self.write(spec, '## M51.1 Sample\n'+second)
        changed = cases.parse(spec, '## M51.1 Sample\n'+second)
        with self.assertRaisesRegex(ValueError, 'case-reason'):
            cases.scope(self.root, 'HEAD', changed)
        self.assertEqual(cases.scope(self.root, 'HEAD', changed, reduction='superseded')['reduced'], ['M51.1-01'])

        baseline = 'a'*40
        self.write(docs.PLAN + 'reuse.md', f'迁移基线 `{baseline}`\n迁移理由　保留行为需求')
        archived = {f'M1.1-{i:02}': 'L1' for i in range(1, 83)}
        for group in range(1, 5):
            self.write(docs.SPECS + f'm{group}.md', '')
        self.write(docs.SPECS + 'm1.md', ''.join(f'| {k} | observe | L1 |\n' for k in archived))
        self.assertEqual(cases.migration_reason(self.root, baseline, archived), '保留行为需求')
        self.assertFalse(cases.migration_reason(self.root, 'b'*40, archived))
        self.assertFalse(cases.migration_reason(self.root, baseline, {**archived, 'M1.1-01': 'L2'}))
        self.assertFalse(cases.migration_reason(self.root, baseline, dict(list(archived.items())[1:])))

    def test_candidate_integrity(self):
        self.write('runtime/v5/server/main.ts', 'export const id = 1;')
        self.write('.gitignore', '.env*\n')
        self.repo()
        before = candidate(self.root)
        self.write('.env.fixture', 'SYNTHETIC_ONLY')
        self.assertEqual(before, candidate(self.root))
        self.write('docs/manual-acceptance/m51.md', 'spec')
        updated = candidate(self.root)
        self.assertNotEqual(before['spec_sha256'], updated['spec_sha256'])
        self.write('clients/swift/protocol.swift', 'struct Command {}')
        self.assertNotEqual(updated['source_sha256'], candidate(self.root)['source_sha256'])
        with self.assertRaisesRegex(ValueError, 'candidate changed'):
            gate.result_scope('pr', before, updated, verified=True)

    def test_run_scope(self):
        with patch('shutil.which', return_value=None), self.assertRaisesRegex(ValueError, 'bun'):
            gate.validate_dependencies(self.root, '')
        with patch('shutil.which', return_value='bin'), self.assertRaisesRegex(ValueError, 'V5_SDK_ROOT'):
            gate.validate_dependencies(self.root, '')
        with self.assertRaisesRegex(ValueError, 'missing functional'):
            gate.result_scope('pr', {}, {})
        self.assertEqual(gate.result_scope('fast', {}, {}), 'static-only')
        self.assertEqual(gate.result_scope('pr', {}, {}, verified=True), 'pr-passed')
        self.assertEqual(gate.result_scope('milestone', {}, {}, verified=True), 'incomplete')


class Evidence(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        print(f'PASS test_gate.py::{test._testMethodName}', flush=True)


if __name__ == '__main__':
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Evidence, verbosity=0))
