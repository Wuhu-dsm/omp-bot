"""Self-check the dev5 gate against small, intentionally invalid candidates."""
from __future__ import annotations

import json
import os
import plistlib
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

    def test_mac_assets(self):
        from gate_lib import macos
        source = self.root / 'assets/desktop'
        base = gate.ROOT / 'assets/desktop'
        assets = {Path(p).relative_to('assets/desktop') for p in gate.paths(gate.ROOT)
                  if p.startswith('assets/desktop/')}
        self.assertEqual(assets, set(map(Path, macos.DESKTOP)))
        for name in assets:
            original = base / name
            self.assertTrue(original.is_file() and original.resolve() == original, name)
            (source / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, source / name)
        private = self.write('outside', 'private')
        (source / 'kimi.key').symlink_to(private)
        self.write('assets/desktop/.env.local', 'private')
        self.write('assets/desktop/copied.test.ts', 'unused')
        destination = self.root / 'resources'
        macos.desktop(self.root, destination, isolated_environment(self.root))
        self.assertEqual((destination / 'AppIcon.icns').read_bytes()[:4], b'icns')
        actual = {p.relative_to(destination / 'desktop') for p in (destination / 'desktop').rglob('*') if p.is_file()}
        self.assertEqual(actual, assets)
        self.assertEqual(private.read_text(), 'private')
        for name in ('Geist.ttf', 'catboy-app.png'):
            path = source / name
            data = path.read_bytes()
            path.unlink()
            if name.endswith('ttf'):
                path.symlink_to(private)
            with self.assertRaises(ValueError):
                macos.desktop(self.root, self.root / name, isolated_environment(self.root))
            path.unlink(missing_ok=True)
            path.write_bytes(data)

    def test_mac_bundle(self):
        from gate_lib import macos
        self.write('.gitignore', 'out/\n')
        self.write('clients/swift/Sources/OmpClient/session.swift', 'struct Session {}')
        self.write('clients/swift/UI/Chat.swift', 'struct Chat {}')
        self.repo()
        before = candidate(self.root)
        self.write('clients/swift/UI/out/old.swift', 'struct Stale {}')
        self.assertEqual(candidate(self.root), before)
        with patch.object(macos, 'run') as run, self.assertRaisesRegex(ValueError, 'out/old.swift'):
            macos.compile_swift(self.root, self.root / 'client', isolated_environment(self.root))
        run.assert_not_called()
        app = self.root / 'catboy.app'
        prefix = 'catboy.app/Contents/'
        for path in ('MacOS/catboy', 'Helpers/bun', 'Info.plist', '_CodeSignature/CodeResources',
                     'Resources/AppIcon.icns', 'Resources/service/Zod-LICENSE', 'Resources/sdk/LICENSE',
                     'Resources/service/host/main.ts', 'Resources/service/host/selftest.ts',
                     'Resources/service/server/main.ts', 'Resources/service/runner/main.ts', 'Resources/sdk/bunfig.toml',
                     'Resources/sdk/packages/natives/native/sdk.js', 'Resources/sdk/packages/natives/native/CHANGELOG.md',
                     'Resources/sdk/packages/natives/THIRD-PARTY-NOTICES.txt',
                     'Resources/sdk/packages/coding-agent/THIRD-PARTY-NOTICES.txt',
                     'Resources/sdk/packages/coding-agent/src/index.ts',
                     'Resources/sdk/packages/coding-agent/src/modes/runtime-init.ts'):
            self.write(prefix + path, 'data').chmod(0o755)
        for asset in macos.DESKTOP:
            self.write(prefix + 'Resources/desktop/' + asset, 'asset')
        addon = self.write(prefix + 'Resources/sdk/packages/natives/native/' + macos.ADDON, 'addon')
        manifests = [
            self.write(prefix + f'Resources/sdk/packages/{name}/package.json',
                       json.dumps({'name': f'@oh-my-pi/pi-{name}', 'version': VERSION}))
            for name in ('coding-agent', 'natives')
        ]
        plist = app / 'Contents/Info.plist'
        info = dict(CFBundleName='catboy', CFBundleDisplayName='catboy', CFBundleExecutable='catboy',
                    CFBundleIdentifier='org.omp-bot.desktop.acceptance', CFBundleIconFile='AppIcon.icns')
        for key in ('CFBundleName', 'CFBundleDisplayName', 'CFBundleExecutable'):
            plist.write_bytes(plistlib.dumps({**info, key: 'omp-bot'}))
            with self.assertRaisesRegex(ValueError, 'bundle identity', msg=key):
                macos.inventory(app)
        plist.write_bytes(plistlib.dumps(info))
        macos.inventory(app)
        for path in (addon, app / 'Contents/Resources/sdk/bunfig.toml',
                     app / 'Contents/Resources/service/host/selftest.ts', *manifests):
            original = path.read_bytes()
            path.unlink()
            with self.assertRaises(ValueError):
                macos.inventory(app)
            path.write_bytes(original)
        for path in manifests:
            original = path.read_bytes()
            path.write_text(json.dumps(dict(json.loads(original), version='1')), encoding='utf-8')
            with self.assertRaises(ValueError, msg=path.parent.name):
                macos.inventory(app)
            path.write_bytes(original)
        macos.inventory(app)
        for path in ('Resources/tests/test.ts', 'Resources/auth.db', 'Resources/.env.local',
                     'Resources/unused.txt', 'Helpers/other'):
            file = app / 'Contents' / path
            file.parent.mkdir(exist_ok=True, parents=True)
            if file.name == 'other':
                file.symlink_to(self.write('outside', 'not bundled'))
            else:
                file.write_text('unexpected')
            with self.assertRaises(ValueError):
                macos.inventory(app)
            file.unlink()
            if file.parent.name == 'tests':
                file.parent.rmdir()
            macos.inventory(app)

    def test_m1_mapping(self):
        from gate_lib import milestone
        root = Path(__file__).resolve().parents[1]
        source = (root / 'docs/manual-acceptance/m1.md').read_text(encoding='utf-8')
        plan = cases.plan(root, gate.paths(root))
        checks = milestone.mapping(source, plan)
        self.assertEqual([len(checks[k]) for k in ('L3.5a', 'L3.5b', 'L4-ONLY')], [20, 5, 4])
        self.assertIn('M1.3-01', checks['L3.5a'])
        self.assertIn('F11', checks['L3.5b'])
        self.assertEqual(len(milestone.smokes(plan)), 1)
        self.assertNotIn('M59.1-01', milestone.functional(plan))
        for broken in (
            source.replace('`M1.3-01`', '`M1.3-02`'),
            source.replace('`M56.1-01`', '`M99.1-01`'),
            source.replace('L3.5a L3.5b |', 'L3.5a |'),
            source.replace('| - | L4-ONLY |', '| `M56.1-01` | L4-ONLY |'),
            source.replace('| `M1.1-04` | `M56.1-03` |', '| `M1.1-04` | `M58.1-01` |'),
            source.replace('`M55.2-02`', '`M57.3-02`'),
            source.replace('`M52.3-01`', '`M52.3-02`'),
            source.replace('`M52.3-02`', '`M57.3-02`'),
            source.replace('`M53.2-03`', '`M53.2-06`'),
            source.replace('`M59.1-01`', '`M57.3-02`', 1),
        ):
            with self.assertRaises(ValueError):
                milestone.mapping(broken, plan)
        with self.assertRaises(ValueError):
            milestone.smokes({'m': cases.Case('fake', 'L3', 'unregistered::test')})

    def test_conversation_coverage(self):
        from gate_lib import milestone
        root = Path(__file__).resolve().parents[1]
        source = (root / 'docs/manual-acceptance/m2.md').read_text(encoding='utf-8')
        plan = cases.plan(root, gate.paths(root))
        layers = milestone.conversation(source, plan)
        self.assertEqual(len(layers['L3.5a']), 21)
        self.assertEqual(layers['L3.5b'], ['M2.6-03'])
        self.assertEqual(set(layers['L4-ONLY']), {'M2.1-04', 'M2.5-04', 'M2.5-05'})
        for key in ('M61.3-01', 'M61.3-02', 'M63.2-01', 'M64.1-01', 'M65.1-08',
                    'M67.1-03', 'M67.1-04', 'M67.1-05'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                milestone.conversation(source, {k: c for k, c in plan.items() if k != key})
        with self.assertRaises(ValueError):
            milestone.conversation(source.replace('| M2.2-04 |', '| M2.2-03 |'), plan)
        with self.assertRaises(ValueError):
            milestone.conversation(source, {**plan, 'other': cases.Case('M2.1-04。', 'L2', 'extra')})

    def test_conversation_appendix(self):
        from gate_lib import milestone
        import hashlib
        entries = {'L3.5a': {}, 'L3.5b': {}}
        files = {}
        content = '## M2 真窗复验\n\n受检构建 `current`\n'
        for case, names in {
            'M2.2-01': ['tabs'], 'M2.2-05': ['commands'],
            'M2.4-02': ['equations', 'diagram', 'rich', 'bubble', 'reference-4'],
            'M2.5-02': ['drawer-narrow'], 'M2.5-03': ['web'],
            'M2.6-01': ['rollover'],
            'M2.7-01': ['aside', 'aside-motion'], 'M2.6-03': ['package'],
        }.items():
            layer = 'L3.5b' if case == 'M2.6-03' else 'L3.5a'
            refs = [name + '.webp' for name in names]
            entries[layer][case] = {'evidence': refs}
            for name in refs:
                self.write('docs/acceptance-assets/macos/m2/' + name, name)
                files[name] = hashlib.sha256(name.encode()).hexdigest()
                content += f'\n![实拍](acceptance-assets/macos/m2/{name})\n'
        record = dict(run_id='current', evidence=files, **entries)
        self.write('docs/acceptance-assets/macos/m2/unbound.webp', 'unbound')
        files['unbound.webp'] = hashlib.sha256(b'unbound').hexdigest()
        for bad in (content.replace('current', 'other'), content.replace('![实拍]', '[图片]'),
                    content + '\n![未绑定](acceptance-assets/macos/m2/unbound.webp)\n',
                    content + '\n旁注 ![旧图](acceptance-assets/macos/m2/stale.webp)\n',
                    content + '\n![未审图](acceptance-assets/macos/m2/extra.webp) 补充\n',
                    content.replace('tabs.webp', 'commands.webp'), '<!--' + content + '-->',
                    content.replace('![实拍](acceptance-assets/macos/m2/rollover.webp)', ''),
                    content.replace('![实拍](acceptance-assets/macos/m2/web.webp)', '')):
            self.write('docs/acceptance.md', bad)
            with self.assertRaises(ValueError):
                milestone.conversation_appendix(self.root, record)
        self.write('docs/acceptance.md', content)
        milestone.conversation_appendix(self.root, record)
        with self.assertRaises(ValueError):
            milestone.conversation_appendix(self.root, {**record, 'L3.5b': {}})
        self.write('docs/acceptance-assets/macos/m2/tabs.webp', 'commands.webp')
        files['tabs.webp'] = files['commands.webp']
        with self.assertRaises(ValueError):
            milestone.conversation_appendix(self.root, record)

    def test_application_receipt(self):
        from gate_lib import milestone
        key = '5ad876bd-de4f-4fca-b49c-cf4614a70468'
        receipt = dict(workspace=str(self.root), requests=2, serverPids=[88, 88], runnerPids=[89, 89],
                       epochs=[3, 3], run='02371612-8651-4d6d-b1b0-f90163e58fb1', state='completed',
                       challenge=key, answer='READ_' + key, stopped=True)
        with patch('os.kill', side_effect=ProcessLookupError):
            self.assertEqual(milestone.receipt(receipt, self.root), receipt)
            for key, value in [('workspace', '/'), ('requests', 3), ('answer', 'READ'),
                               ('serverPids', [10, 11]), ('epochs', [3, 4]), ('stopped', False),
                               ('runnerPids', [88, 88]), ('state', 'failed'), ('challenge', 'x'),
                               ('run', None), ('runnerPids', [0, 0])]:
                with self.assertRaises(ValueError, msg=key):
                    milestone.receipt({**receipt, key: value}, self.root)
            self.write('left-behind', 'temporary')
            with self.assertRaises(ValueError):
                milestone.receipt(receipt, self.root)
            (self.root / 'left-behind').unlink()
        with patch('os.kill', return_value=None), self.assertRaises(ValueError):
            milestone.receipt(receipt, self.root)

    def test_ui_appendix(self):
        from gate_lib import file_hash, milestone

        folder = self.root / 'docs/acceptance-assets/macos'
        folder.mkdir(parents=True)
        files = {}
        names = ('prototype.webp', 'wide.webp', 'motion.webp', 'narrow.webp', 'package.webp')
        for name, example in zip(names, ('unity', 'wulin', 'toussaint', 'neon', 'lunar')):
            target = folder / name
            shutil.copyfile(gate.ROOT / f'assets/desktop/previews/{example}.webp', target)
            files[name] = file_hash(target)
        record = {
            'run_id': 'build-one', 'evidence': files,
            'L3.5a': {'M1.1-06b': {'evidence': list(names[:2])}, 'M1.1-07': {'evidence': [names[2]]},
                      'M1.1-08': {'evidence': [names[3]]}},
            'L3.5b': {'M1.1-06b': {'evidence': [names[4]]}},
        }
        text = '# 验收总表\n\n## macOS 界面校对\n\n受检构建 `build-one`\n' + ''.join(
            f'\n![{name}](acceptance-assets/macos/{name})\n' for name in names)
        report = self.write('docs/acceptance.md', text)
        shot = '![motion.webp](acceptance-assets/macos/motion.webp)'
        for hidden in (f'<!-- {shot} -->', f'<!--\n\n{shot}\n\n-->', f'```md\n\n{shot}\n\n```',
                       f'~~~\n\n{shot}\n\n~~~', f'`{shot}`', f'`\n{shot}\n`', f'\\{shot}', f'    {shot}',
                       f'<div hidden>\n\n{shot}\n\n</div>', f'{shot} 说明', f'{shot}\n\n{shot}'):
            report.write_text(text.replace(shot, hidden), encoding='utf-8')
            with self.subTest(hidden=hidden), self.assertRaises(ValueError):
                milestone.appendix(self.root, record)
        for broken in [text.replace('build-one', 'older'), text.replace('![', '[', 1),
                       f'<!--\n{text}\n-->', f'```\n{text}\n```',
                       text.replace('受检构建 `build-one`', '<!-- 受检构建 `build-one` -->'),
                       text.replace('受检构建', '受检构建 `other`\n\n受检构建'),
                       text + '\n## macOS 界面校对\n',
                       text.replace(shot, '## 其他批次\n\n' + shot),
                       text.replace('motion.webp', 'wide.webp'), text.replace('## macOS 界面校对', '## 旧验收')]:
            report.write_text(broken, encoding='utf-8')
            with self.subTest(broken=broken), self.assertRaises(ValueError):
                milestone.appendix(self.root, record)
        report.write_text(f'<!--\n{text}\n-->\n\n```md\n{text}\n```\n\n{text}', encoding='utf-8')
        milestone.appendix(self.root, record)
        with self.assertRaises(ValueError):
            milestone.appendix(self.root, {**record, 'L3.5b': {'M1.1-06b': {'evidence': ['wide.webp']}}})
        shutil.copyfile(folder / 'wide.webp', folder / 'motion.webp')
        with self.assertRaises(ValueError):
            milestone.appendix(self.root, record)
        files['motion.webp'] = files['wide.webp']
        with self.assertRaises(ValueError):
            milestone.appendix(self.root, record)

    def test_window_evidence(self):
        from gate_lib import file_hash, milestone
        with patch.dict(os.environ, OMP_GATE_OUTPUT=str(self.root)):
            run = gate.Run(self.root, 'milestone')
        scope = dict(base='a' * 40, ids=['M58.2-03'])
        run.data.update(candidate={'report_sha256': 'new'}, upstream={}, case_scope=scope,
                        target='m2', review_plan={'L3.5b': ['M2.6-03']})
        review = self.write('first/review.json', '{}')
        previous = dict(mode='milestone', result='incomplete', candidate={'report_sha256': 'old'},
                        upstream={}, run_id='first', skip_bench=False, bundle_sha256='changed',
                        target='m2', review_plan={'L3.5b': ['M2.6-03']})
        for prior, error in [(dict(skip_bench=True), 'skip-bench'), ({}, 'case scope'),
                             (dict(case_scope=dict(scope, base='b' * 40)), 'case scope'),
                             (dict(case_scope=dict(scope, ids=[])), 'case scope'),
                             (dict(case_scope=scope, target='m1'), 'candidate differs'),
                             (dict(case_scope=scope, review_plan={}), 'candidate differs'),
                             (dict(case_scope=scope), 'package changed')]:
            self.write('first/result.json', json.dumps({**previous, **prior}))
            with self.subTest(prior=prior), self.assertRaisesRegex(ValueError, error):
                milestone.product(run, {}, '', {}, review)
        identity = {'run_id': 'first', 'bundle_sha256': 'a' * 64, 'challenge': '5ad876bd-de4f-4fca-b49c-cf4614a70468'}
        attestation = self.write('evidence/attestation.json', json.dumps(identity))
        artifact = self.write('evidence/events.log', '录入两问，核对提问文本和回环请求')
        image = self.root / 'evidence/window.webp'
        shutil.copyfile(gate.ROOT / 'assets/desktop/previews/unity.webp', image)
        files = {f.name: file_hash(f) for f in (attestation, artifact, image)}
        expected = {'L3.5a': ['A'], 'L3.5b': ['B'], 'L4-ONLY': ['C']}
        a = dict(status='passed', observation='第二问包含原消息和已完成的回答',
                 evidence=['window.webp', 'attestation.json'])
        b = dict(status='passed', observation='关窗后任务继续，重开仍为原编号', evidence=['events.log'])
        good = {
            **identity, 'reviewer': 'reviewer', 'L3.5a': {'A': a}, 'L3.5b': {'B': b},
            'cleanup': True, 'defects': [], 'evidence': files
        }
        def accept(payload):
            milestone.review(self.root, payload, 'first', 'a' * 64, expected)
        with self.subTest('repeated label'), self.assertRaises(ValueError):
            accept({**good, 'L3.5a': {'A': '尚未启动真窗'}, 'L3.5b': {'B': '尚未启动真窗'}})
        accept(good)
        for key, value in [('cleanup', False), ('bundle_sha256', 'b' * 64), ('defects', ['pending']),
                           ('run_id', 'other'), ('reviewer', 1), ('L3.5a', {}), ('L3.5b', {'B': '尚未启动真窗'}),
                           ('evidence', {}), ('evidence', {**files, '../evidence/events.log': file_hash(artifact)})]:
            with self.assertRaises(ValueError, msg=key):
                accept({**good, key: value})
        for change in [dict(status='failed'), dict(observation='全部检查通过'), dict(observation=' ' + b['observation']),
                       dict(evidence=[]), dict(evidence=['missing']), dict(evidence=['attestation.json']),
                       dict(evidence=['window.webp'] * 2), dict(evidence=['events.log'])]:
            with self.assertRaises(ValueError, msg=change):
                accept({**good, 'L3.5a': {'A': {**a, **change}}})
        for item, wrong in [(attestation, json.dumps({**identity, 'challenge': 'other'})), (image, 'not WebP')]:
            original = item.read_bytes()
            item.write_text(wrong, encoding='utf-8')
            with self.assertRaises(ValueError, msg=item):
                accept({**good, 'evidence': {**files, item.name: file_hash(item)}})
            item.write_bytes(original)
        original = image.read_bytes()
        image.write_bytes(b'RIFF\x18\0\0\0WEBPVP8 \x0c\0\0\0bad-image-12')
        with self.subTest('corrupt WebP payload'), self.assertRaises(ValueError):
            accept({**good, 'evidence': {**files, image.name: file_hash(image)}})
        image.write_bytes(original)
        accept(good)
        artifact.write_text('changed', encoding='utf-8')
        with self.assertRaises(ValueError):
            accept(good)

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
        self.write('.gitignore', '.env*\nkimi.key\n')
        self.repo()
        before = candidate(self.root)
        for name in ('.env.fixture', 'kimi.key'):
            self.write(name, 'SYNTHETIC_ONLY')
            self.assertEqual(before, candidate(self.root))
            subprocess.run(['git', 'add', '-f', '--', name], check=True, cwd=self.root)
            with self.assertRaisesRegex(ValueError, 'private configuration'):
                candidate(self.root)
            subprocess.run(['git', 'reset', '-q', '--', name], check=True, cwd=self.root)
        from gate_lib import milestone
        self.write('docs/acceptance.md', 'report')
        report = candidate(self.root)
        self.assertNotEqual(before, report)
        self.assertEqual(milestone.build_inputs(before), milestone.build_inputs(report))
        self.write('docs/testing.md', 'instructions')
        self.assertNotEqual(milestone.build_inputs(report), milestone.build_inputs(candidate(self.root)))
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
