"""Self-check the dev5 gate against small, intentionally invalid candidates."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import os
import plistlib
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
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

    def test_font_roles_closed(self):
        file = 'clients/swift/UI/composer/ComposerBar.swift'
        typography = 'clients/swift/UI/shell/Appearance/DesktopTypography.swift'
        for path in (gate.ROOT / 'clients/swift/UI').rglob('*.swift'):
            deps.native_typography(path.relative_to(gate.ROOT).as_posix(), path.read_text(encoding='utf-8'))
        for source in ('NSFont.systemFont(ofSize: 15)', '.monospacedSystemFont(ofSize: 13, weight: .regular)',
                       'NSFont(descriptor: descriptor, size: 12)', 'Font(NSFont(name: "Raw", size: 15)!)',
                       'Text("正文").font(.custom("Geist", size: 16))', 'Text("正文")\n.font(.system(size: 13))',
                       'Text("提示").fontWeight(.medium)', 'title.bold()', 'theme.font(13)', 'look.chatFont(17)'):
            with self.subTest(source=source), self.assertRaisesRegex(ValueError, 'typography'):
                deps.repository_rules(file, source)
        for face in ('STSongti', 'TsangerJinKai02-W04', 'Ioskeley-Mono', 'Geist-Regular'):
            with self.assertRaisesRegex(ValueError, 'typography'):
                deps.native_typography(typography, f'let face = "{face}"')
        deps.native_typography(typography, 'NSFont.monospacedSystemFont(ofSize: 13, weight: .regular)')
        deps.native_typography(file, 'Image(systemName: "xmark").font(.system(size: 14))')
        deps.native_typography('clients/swift/UI/rich/MathText.swift', 'NSFont(name: "STIXTwoMath-Regular", size: 14)')

    def test_mac_assets(self):
        from gate_lib import macos
        source = self.root / 'assets/desktop'
        base = gate.ROOT / 'assets/desktop'
        assets = {Path(p).relative_to('assets/desktop') for p in gate.paths(gate.ROOT)
                  if p.startswith('assets/desktop/')}
        catalog = json.loads((base / 'theme-colors.json').read_text(encoding='utf-8'))
        self.assertEqual(set(catalog), {'baseWithoutBackground'})
        palettes = catalog['baseWithoutBackground']
        self.assertEqual(set(palettes), {'light', 'dark'})
        self.assertNotEqual(palettes['light']['stock'], palettes['dark']['stock'])
        for palette in palettes.values():
            self.assertEqual(palette['stock']['alpha'], 1)
        self.assertEqual({mode: colors['userBubble']['srgb'] for mode, colors in palettes.items()},
                         {'dark': '#5c4d50', 'light': '#d6cdcf'})
        self.assertTrue(all(p['primary']['srgb'] == '#0064d4' for p in palettes.values()))
        self.assertIn(Path('niangao/wave.webp'), assets)
        self.assertFalse(any(p.suffix in {'.wgsl', '.ttf', '.otf'} for p in assets))
        self.assertEqual(assets, set(map(Path, macos.desktop_resources())))
        names = {'assets/desktop/' + p.as_posix() for p in assets}
        macos.desktop_sources(gate.ROOT, names)
        with self.assertRaisesRegex(ValueError, 'desktop inventory'):
            macos.desktop_sources(gate.ROOT, names - {'assets/desktop/niangao/wave.webp'})
        with self.assertRaisesRegex(ValueError, 'desktop inventory'):
            macos.desktop_sources(gate.ROOT, names | {'assets/desktop/index.html'})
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
        codex = destination / 'desktop/providers/provider-openai-codex.svg'
        self.assertIn(codex.relative_to(destination / 'desktop'), actual)
        # This SVG separates adjacent elliptical arc flags for AppKit (TERN-NOTICE.md).
        self.assertEqual(macos.file_hash(codex), '87d44e4fe9113afd1ede46eb823403559e20a84d25f879188cf53b300f03064f')
        for name in (codex.relative_to(destination / 'desktop'), 'niangao/wave.webp',
                     'niangao/rail-motion.json', 'niangao/composer-arrow.svg',
                     'niangao/i-model.svg', 'niangao/i-mic.svg'):
            upstream = source / name
            original = upstream.read_bytes()
            upstream.write_bytes(original + b' ')
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'changed desktop asset'):
                macos.desktop(self.root, destination, isolated_environment(self.root))
            upstream.write_bytes(original)
        manifest = source / 'niangao/manifest.json'
        entries = json.loads(manifest.read_bytes())
        pristine = manifest.read_bytes()
        with patch.object(macos, 'ASSETS', source):
            for name, digest in (('../escaped.svg', 'a' * 64), ('preview.js', 'b' * 64),
                                 ('icon.svg', 'not a digest'), ('other.json', 'c' * 64)):
                manifest.write_text(json.dumps({**entries, name: digest}))
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'niangao asset manifest'):
                    macos.desktop_resources()
        manifest.write_bytes(pristine)
        self.assertEqual(private.read_text(), 'private')
        catalog = source / 'theme-colors.json'
        original = catalog.read_bytes()
        for invalid in ({'baseWithoutBackground': palettes, 'landscapes': []},
                        {'baseWithoutBackground': {'light': palettes['light']}},
                        {'baseWithoutBackground': {**palettes, 'other': palettes['dark']}},
                        {'baseWithoutBackground': {**palettes, 'light': {**palettes['light'], 'ink': {}}}},
                        {'baseWithoutBackground': {**palettes, 'dark': {'stock': palettes['dark']['stock']}}}):
            catalog.write_text(json.dumps(invalid))
            with self.assertRaisesRegex(ValueError, 'unexpected desktop'):
                macos.desktop(self.root, destination, isolated_environment(self.root))
        catalog.write_bytes(original)
        for name in ('lujia.webp', 'previews/lujia.webp', 'scenery/lujia.wgsl', 'glass.wgsl', 'scrim.wgsl',
                     'catboy.wgsl', 'Geist.ttf', 'catboy-light.svg', 'niangao/undeclared.svg'):
            extra = self.write('assets/desktop/' + name, 'retired')
            with self.assertRaisesRegex(ValueError, 'unexpected desktop artwork'):
                macos.desktop(self.root, destination, isolated_environment(self.root))
            extra.unlink()
        for name in ('niangao/wave.webp', 'catboy-app.png', 'niangao/composer-arrow.svg', 'theme-colors.json'):
            path = source / name
            data = path.read_bytes()
            path.unlink()
            if name.endswith('webp'):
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
        with patch.object(macos, 'run') as invoke, self.assertRaisesRegex(ValueError, 'out/old.swift'):
            macos.compile_swift(self.root, self.root / 'client', isolated_environment(self.root), invoke=invoke)
        invoke.assert_not_called()
        scratch = self.root / 'scratch'
        fixture = self.write('scratch/omp-swift-current/window', 'same candidate')
        fixture.chmod(0o500)
        desktop = self.write('scratch/omp-swift-current/desktop', 'IPC candidate')
        desktop.chmod(0o500)
        executables = {'window': fixture, 'desktop': desktop}
        digests = macos.fixture_digests(executables, scratch)
        for name, binary in executables.items():
            binary.chmod(0o700)
            binary.write_text('different ' + name, encoding='utf-8')
            self.assertNotEqual(digests[name], macos.fixture_digests(executables, scratch)[name])
        alias = scratch / 'window'
        alias.symlink_to(fixture)
        for paths in (dict(executables, window=alias), dict(executables, desktop=fixture),
                      {'desktop': fixture, 'window': desktop}, {'window': fixture}):
            with self.assertRaisesRegex(ValueError, 'invalid Swift fixture'):
                macos.fixture_digests(paths, scratch)
        with self.assertRaisesRegex(ValueError, 'invalid Swift fixture'):
            macos.fixture_digests(executables, scratch / 'another')
        os.link(desktop, scratch / 'link')
        with self.assertRaisesRegex(ValueError, 'invalid Swift fixture'):
            macos.fixture_digests(executables, scratch)
        app = self.root / 'catboy.app'
        prefix = 'catboy.app/Contents/'
        for path in ('MacOS/catboy', 'Helpers/bun', 'Info.plist', '_CodeSignature/CodeResources',
                     'Resources/AppIcon.icns', 'Resources/service/Zod-LICENSE', 'Resources/sdk/LICENSE',
                     'Resources/service/host/main.ts', 'Resources/service/host/selftest.ts',
                     'Resources/service/server/main.ts', 'Resources/service/runner/main.ts', 'Resources/sdk/bunfig.toml',
                     'Resources/sdk/packages/natives/native/sdk.js', 'Resources/sdk/packages/natives/native/CHANGELOG.md',
                     'Resources/sdk/packages/natives/THIRD-PARTY-NOTICES.txt',
                     'Resources/sdk/packages/coding-agent/THIRD-PARTY-NOTICES.txt'):
            self.write(prefix + path, 'data').chmod(0o755)
        for asset in macos.desktop_resources():
            target = app / 'Contents/Resources/desktop' / asset
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(gate.ROOT / 'assets/desktop' / asset, target)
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
        desktop = app / 'Contents/Resources/desktop'
        for name in ('niangao/wave.webp', 'niangao/composer-arrow.svg', 'niangao/rail-motion.json',
                     'niangao/manifest.json', 'catboy-app.png', 'catboy-tray-48.png', 'theme-colors.json'):
            path = desktop / name
            original = path.read_bytes()
            path.unlink()
            with self.assertRaisesRegex(ValueError, 'missing bundle items'):
                macos.inventory(app)
            path.write_bytes(original + b' ')
            with self.assertRaisesRegex(ValueError, 'changed desktop asset', msg=name):
                macos.inventory(app)
            path.write_bytes(original)
        for name in ('lujia.webp', 'previews/lujia.webp', 'scenery/lujia.wgsl', 'catboy-dark.svg',
                     'catboy.wgsl', 'Geist.ttf', 'niangao/library.html'):
            extra = self.write(prefix + 'Resources/desktop/' + name, 'retired')
            with self.assertRaisesRegex(ValueError, 'invalid bundle item'):
                macos.inventory(app)
            extra.unlink()
        shim = self.write(prefix + 'Resources/sdk/packages/coding-agent/src/index.ts', 'stale')
        with self.assertRaises(ValueError):
            macos.inventory(app)
        shim.unlink()
        for path in (addon, app / 'Contents/Resources/sdk/packages/natives/native/sdk.js',
                     app / 'Contents/Resources/sdk/bunfig.toml',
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
                     'Resources/desktop/retired.webp', 'Resources/unused.txt', 'Helpers/other'):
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
        # A valid L2 entry can still be the wrong one. Swap two actual bindings.
        other = 'M63.1-01'
        for key in ('M63.1-02', 'M63.1-04', 'M63.1-06', 'M68.1-04',
                    'M64.1-01', 'M64.1-09', 'M61.1-03', 'M67.1-01'):
            swapped = {key: plan[key]._replace(ref=plan[other].ref), other: plan[other]._replace(ref=plan[key].ref)}
            with self.subTest(key=key), self.assertRaises(ValueError):
                milestone.conversation(source, {**plan, **swapped})
        paste = plan['M64.1-01']
        for link in ('M2.3-01、', '、07', '、08'):
            changed = paste.behavior.replace(link, 'M2.3-' if link == 'M2.3-01、' else '')
            with self.subTest(link=link), self.assertRaises(ValueError):
                milestone.conversation(source, {**plan, 'M64.1-01': paste._replace(behavior=changed)})
        for key in ('M62.1-08', 'M62.1-09', 'M63.2-04', 'M64.1-08', 'M64.1-10', 'M67.1-06', 'M68.1-05'):
            bad = plan[key]._replace(ref=plan['M64.1-04'].ref)
            with self.subTest(key=key), self.assertRaises(ValueError):
                milestone.conversation(source, {**plan, key: bad})
        ipc = plan['M63.2-01']
        for extra in (' M2.2-02。', ' 交互命令在候选补全后显示整块标签，删除保持相邻文字。'):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                milestone.conversation(source, {**plan, 'M63.2-01': ipc._replace(behavior=ipc.behavior + extra)})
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
            'M2.2-01': ['tabs'], 'M2.2-02': ['command-tag', 'usage'], 'M2.2-05': ['commands'],
            'M2.3-03': ['document-clipboard-tags'],
            'M2.4-03': ['context'],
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
                content += f'\n![实拍](../acceptance-assets/macos/m2/{name})\n'
        record = dict(run_id='current', evidence=files, **entries)
        self.write('docs/acceptance-assets/macos/m2/unbound.webp', 'unbound')
        files['unbound.webp'] = hashlib.sha256(b'unbound').hexdigest()
        for bad in (content.replace('current', 'other'), content.replace('![实拍]', '[图片]'),
                    content + '\n![未绑定](../acceptance-assets/macos/m2/unbound.webp)\n',
                    content + '\n旁注 ![旧图](../acceptance-assets/macos/m2/stale.webp)\n',
                    content + '\n![未审图](../acceptance-assets/macos/m2/extra.webp) 补充\n',
                    content.replace('tabs.webp', 'commands.webp'), '<!--' + content + '-->',
                    content.replace('![实拍](../acceptance-assets/macos/m2/usage.webp)', ''),
                    content.replace('![实拍](../acceptance-assets/macos/m2/context.webp)', ''),
                    content.replace('![实拍](../acceptance-assets/macos/m2/command-tag.webp)', ''),
                    content.replace('![实拍](../acceptance-assets/macos/m2/document-clipboard-tags.webp)', ''),
                    content.replace('![实拍](../acceptance-assets/macos/m2/rollover.webp)', ''),
                    content.replace('![实拍](../acceptance-assets/macos/m2/web.webp)', '')):
            self.write('docs/acceptance/m2.md', bad)
            with self.assertRaises(ValueError):
                milestone.conversation_appendix(self.root, record)
        self.write('docs/acceptance/m2.md', content)
        milestone.conversation_appendix(self.root, record)
        with self.assertRaises(ValueError):
            milestone.conversation_appendix(self.root, {**record, 'L3.5b': {}})
        self.write('docs/acceptance-assets/macos/m2/tabs.webp', 'commands.webp')
        files['tabs.webp'] = files['commands.webp']
        with self.assertRaises(ValueError):
            milestone.conversation_appendix(self.root, record)

    def model_fixture(self):
        source = (gate.ROOT / 'docs/manual-acceptance/m5.md').read_text(encoding='utf-8')
        keys = ['M5.1', 'M5.2', 'M5.3', 'M5.4', 'M5.5', 'F15']
        plan = {f'M{group}.{number}-03': cases.Case(f'{key}。核对独立效果', layer,
                f'example.{kind}.test.ts::{key} check {kind}')
                for group, key in enumerate(keys, 79)
                for number, layer, kind in [(2, 'L2', 'ui'), (3, 'L2.5', 'journey')]}
        plan['M79.3-04'] = cases.Case('M5.1。撤销后重新检查', 'L2.5', 'auth.journey.test.ts::M5.1 revoked')
        return source, plan, keys

    def test_m5_evidence(self):
        from gate_lib import milestone
        self.assertEqual(gate.arguments(['--milestone', '--m5']).target, 'M5')
        for args in (['--fast'], ['--dev'], ['--pr'], ['--milestone', '--m3-0'], ['--milestone', '--target', 'm2']):
            with patch('sys.stderr'), self.assertRaises(SystemExit):
                gate.arguments([*args, '--m5'])
        source, plan, keys = self.model_fixture()
        page, _, _, assets = self.prototype_fixture()
        matrix = ('## 原型状态矩阵\n| 切片 | 状态 | 模块 | 资产 |\n| - | - | - | - |\n'
                  f'| M5.1 | Signed | `clients/swift/UI/setup` | `{page}#login` |\n'
                  f'| M5.2–M5.5 | Signed | `clients/swift/UI/settings` | `{page}#options` |\n## 下一节')
        ready = docs.prototypes(self.root, matrix, assets)['m5']
        with self.assertRaisesRegex(ValueError, 'M5.1: no approved'):
            docs.prototypes(self.root, matrix.replace('#login', '#setup'), assets)
        report = milestone.models(source, plan, ready)
        self.assertEqual(report['executed'], {})
        self.assertEqual(milestone.model_reviews(report), {'L3.5a': keys, 'L3.5b': keys, 'L4-ONLY': []})
        for status in ('Draft', 'Unprototyped', 'Inherited', 'TextDecisionOnly', None):
            with self.assertRaisesRegex(ValueError, 'M5.3'):
                milestone.model_reviews(milestone.models(source, plan, {**ready, 'M5.3': status}))
        for missing in ('M79.2-03', 'M84.3-03'):
            with self.assertRaisesRegex(ValueError, 'missing'):
                milestone.model_reviews(milestone.models(source, {k: c for k, c in plan.items() if k != missing}, ready))
        with self.assertRaises(ValueError):
            milestone.models(source.replace('| M84 |', '| M79 |'), plan, ready)
        case = plan['M79.3-03']
        for bad in [case._replace(layer='L2'), case._replace(behavior='M5.2。另一项'),
                    case._replace(behavior='M5.1。M3.0.2-01。重复领取同一项'),
                    case._replace(ref=plan['M80.3-03'].ref), case._replace(ref='old.journey.test.ts::M3.0 prior')]:
            with self.assertRaises(ValueError):
                milestone.models(source, {**plan, 'M79.3-03': bad}, ready)
        evidence = cases.verify(plan, [c.ref for c in plan.values()])
        key = 'M79.3-04'
        for row in (None, {'layer': 'L2.5'}, evidence['M79.3-03'], {**evidence[key], 'layer': 'L1'}):
            with self.assertRaisesRegex(ValueError, key):
                milestone.model_execution(report, {**evidence, key: row})
        self.assertEqual(report['executed'], {})
        milestone.model_execution(report, evidence)
        self.assertEqual(report['executed']['M5.1']['L2.5'], ['M79.3-03', 'M79.3-04'])

        with patch.dict(os.environ, OMP_GATE_OUTPUT=str(self.root)):
            run = gate.Run(self.root, 'dev')
        run.data['m5'] = report
        phase = dict(bindings={}, pairs=[])
        subset = {key: plan[key]}
        gate.evidence(run, subset, phase, {}, {key: evidence[key]}, True)
        self.assertEqual(report['executed'], {'M5.1': {'L2.5': [key]}})
        with self.assertRaisesRegex(ValueError, key):
            gate.evidence(run, subset, phase, {}, {}, True)
        with self.assertRaisesRegex(ValueError, 'M79.2-03'):
            gate.evidence(run, plan, phase, {}, {key: evidence[key]}, False)

    def test_m5_review(self):
        from gate_lib import file_hash, macos, milestone
        source, plan, keys = self.model_fixture()
        report = milestone.models(source, plan, dict.fromkeys(keys[:-1], 'Signed'))
        with patch.dict(os.environ, OMP_GATE_OUTPUT=str(self.root)):
            run = gate.Run(self.root, 'milestone')
        run.data.update(candidate={'source_sha256': 'same'}, upstream={}, case_scope={}, target='M5',
                        review_plan=milestone.model_reviews(report), m5=report)
        review = self.write('first/review.json', '{}')
        app = self.root / 'first' / f'{macos.APP_NAME}.app'
        self.write(app / 'application', 'original')
        evidence = cases.verify(plan, [c.ref for c in plan.values()])
        executed = dict(report)
        milestone.model_execution(executed, evidence)
        previous = dict(run.data, result='incomplete', run_id='first', skip_bench=False,
                        m5=executed, cases=evidence, bundle_sha256=milestone.fingerprint(app))
        with patch.object(macos, 'validate', return_value={}):
            for change in (dict(target='M3.0'), dict(candidate={}), dict(m5=report), dict(cases={}),
                           dict(review_plan={}), dict(bundle_sha256='different')):
                self.write('first/result.json', json.dumps({**previous, **change}))
                with self.subTest(keys=list(change)), self.assertRaises(ValueError):
                    milestone.application(run, {}, '', review)
            self.write('first/result.json', json.dumps(previous))
            self.assertEqual(milestone.application(run, {}, '', review)[0], app)
        identity = dict(run_id='first', bundle_sha256=previous['bundle_sha256'], challenge='first challenge')
        attestation = self.write('first/evidence/attestation.json', json.dumps(identity))
        log = self.write('first/evidence/package.log', 'synthetic signed bundle observations')
        record = dict(identity, reviewer='fixture', cleanup=True, defects=[],
                      evidence={f.name: file_hash(f) for f in (attestation, log)})
        record['L3.5a'] = {}
        record['L3.5b'] = {k: dict(status='passed', observation=f'{k} 正式包复核权限、目标与重开后的实际请求',
                                  evidence=[log.name]) for k in keys}
        text = '## macOS M5 界面校对\n\n受检构建 `first`\n'
        names = ['onboarding', 'models', 'settings', 'permissions', 'usage', 'shortcuts', 'package']
        # Reuse small WebP fixtures only inside this temporary test directory.
        images = sorted((gate.ROOT / 'docs/acceptance-assets/macos/m2').glob('*.webp'))
        self.assertEqual(len(keys) + 1, len(names))
        self.assertGreaterEqual(len(images), len(names))
        for key, name, image in zip([*keys, 'F15'], names, images):
            filename = name + '.webp'
            target = self.write(f'docs/acceptance-assets/macos/m5/{filename}', '')
            shutil.copyfile(image, target)
            record['evidence'][filename] = file_hash(target)
            shutil.copyfile(target, log.parent / filename)
            layer = 'L3.5b' if name == 'package' else 'L3.5a'
            record[layer][key] = dict(status='passed', observation=f'{key} {name} 核对实际输入、取消与切换后的有效值',
                                      evidence=[filename])
            text += f'\n![{key}](../acceptance-assets/macos/m5/{filename})\n'
        path = self.write('docs/acceptance/m5.md', text)
        for layer in ('L3.5a', 'L3.5b'):
            other = {**record[layer], 'M3.0.8-08': record[layer]['F15']}
            del other['F15']
            with self.assertRaisesRegex(ValueError, 'coverage mismatch'):
                milestone.review(review.parent, {**record, layer: other}, 'first', identity['bundle_sha256'],
                                 run.data['review_plan'])
        milestone.review(review.parent, record, 'first', identity['bundle_sha256'], run.data['review_plan'])
        milestone.appendix(self.root, record, '5')
        misplaced = {**record['L3.5b'], 'M5.1': {'evidence': ['onboarding.webp', 'attestation.json']}}
        with self.assertRaisesRegex(ValueError, 'M5.1'):
            milestone.appendix(self.root, {**record, 'L3.5b': misplaced}, '5')
        for bad in (text.replace('first', 'other'), text.replace('m5/', 'm3-0/'),
                    text.replace('package.webp', 'usage.webp'), text.replace('models.webp', 'settings.webp')):
            path.write_text(bad, encoding='utf-8')
            with self.assertRaises(ValueError):
                milestone.appendix(self.root, record, '5')
        path.write_text(text, encoding='utf-8')
        for layer, key in [('L3.5a', 'M5.2'), ('L3.5b', 'F15')]:
            with self.assertRaises(ValueError):
                milestone.appendix(self.root, {**record, layer: {**record[layer], key: {'evidence': ['other']}}}, '5')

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
        for name in names:
            target = folder / name
            shutil.copyfile(gate.ROOT / 'docs/acceptance-assets/macos' / name, target)
            files[name] = file_hash(target)
        record = {
            'run_id': 'build-one', 'evidence': files,
            'L3.5a': {'M1.1-06b': {'evidence': list(names[:2])}, 'M1.1-07': {'evidence': [names[2]]},
                      'M1.1-08': {'evidence': [names[3]]}},
            'L3.5b': {'M1.1-06b': {'evidence': [names[4]]}},
        }
        text = '# 验收总表\n\n## macOS 界面校对\n\n受检构建 `build-one`\n' + ''.join(
            f'\n![{name}](../acceptance-assets/macos/{name})\n' for name in names)
        report = self.write('docs/acceptance/m1.md', text)
        shot = '![motion.webp](../acceptance-assets/macos/motion.webp)'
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
        m30_report = self.write('docs/acceptance/m3.0.md', text)
        with self.assertRaises(ValueError):
            milestone.appendix(self.root, record, stage='3.0')
        m30 = folder / 'm3-0'
        m30.mkdir()
        for name in names:
            shutil.copyfile(folder / name, m30 / name)
        current = {**record,
                   'L3.5a': {'M3.0.8-07': {'evidence': [names[0], names[2]]},
                             'M3.0.8-08': {'evidence': [names[1]]}, 'M3.0.4-03': {'evidence': [names[3]]}},
                   'L3.5b': {'M3.0.8-08': {'evidence': [names[4]]}}}
        extra = text.replace('macOS 界面校对', 'macOS M3.0 界面校对').replace('macos/', 'macos/m3-0/')
        m30_report.write_text(extra, encoding='utf-8')
        milestone.appendix(self.root, current, stage='3.0')
        with self.assertRaises(ValueError):
            milestone.appendix(self.root, dict(current, run_id='different'), stage='3.0')
        report.write_text(text, encoding='utf-8')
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
                             (dict(case_scope=scope, target='m1'), 'wrong milestone'),
                             (dict(case_scope=scope, review_plan={}), 'wrong milestone'),
                             (dict(case_scope=scope, target='M3.0'), 'wrong milestone'),
                             (dict(case_scope=scope), 'package changed')]:
            self.write('first/result.json', json.dumps({**previous, **prior}))
            with self.subTest(prior=prior), self.assertRaisesRegex(ValueError, error):
                milestone.application(run, {}, '', review)
        app = self.root / 'first/catboy.app'
        run.data['bundle_sha256'] = milestone.fingerprint(app)
        milestone.unchanged(run, app)
        self.write('first/catboy.app/Contents/Resources/changed', 'post-test mutation')
        with self.assertRaisesRegex(ValueError, 'package changed during functional tests'):
            milestone.unchanged(run, app)
        identity = {'run_id': 'first', 'bundle_sha256': 'a' * 64, 'challenge': '5ad876bd-de4f-4fca-b49c-cf4614a70468'}
        attestation = self.write('evidence/attestation.json', json.dumps(identity))
        artifact = self.write('evidence/events.log', '录入两问，核对提问文本和回环请求')
        image = self.root / 'evidence/window.webp'
        shutil.copyfile(gate.ROOT / 'docs/acceptance-assets/macos/m2/aside.webp', image)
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
        with self.assertRaisesRegex(ValueError, 'L3.5a A: not passed.*L3.5b B: not passed'):
            accept({**good, 'L3.5a': {'A': {}}, 'L3.5b': {'B': {}}})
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

    def test_gate_process_group(self):
        env = isolated_environment(self.root)
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'gate')}):
            run = gate.Run(self.root, 'pr')
        with self.assertRaisesRegex(ValueError, 'second'):
            with run.stage('second check'):
                with self.assertRaisesRegex(ValueError, 'first'):
                    with run.stage('first check'):
                        raise ValueError('first failure')
                raise ValueError('second failure')
        self.assertEqual(run.data['failure'], 'first check')
        self.assertEqual(run.data.get('error'), 'first failure')
        self.assertEqual({s['error'] for s in run.data['stages']}, {'first failure', 'second failure'})
        for word in ('one', 'two'):
            self.assertEqual(run.invoke(['/bin/echo', word], env), word + '\n')
        subcommand = (
            "import subprocess, pathlib; "
            "p = subprocess.Popen(['/bin/sleep', '12']); "
            "print('first failure', flush=True); "
            "ready = pathlib.Path('pid.ready'); ready.write_text(str(p.pid)); "
            "ready.replace('pid'); p.wait()"
        )
        work = self.root / 'compiler'
        work.mkdir()
        command = [sys.executable, '-I', '-B', '-c', subcommand]
        log = run.out / 'macos-build.log'
        with self.assertRaises(subprocess.TimeoutExpired):
            run.invoke(command, env, timeout=1, log_name=log.name, cwd=work)
        self.assertEqual((run.out / 'run.log').read_text(), 'one\ntwo\n')
        self.assertEqual(log.read_text(), 'first failure\n')
        marker = work / 'pid'

        def assert_child_gone():
            pid = int(marker.read_text())
            for _ in range(100):
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    return
                time.sleep(0.01)
            self.fail('child survived the gate command')

        assert_child_gone()
        marker.unlink()
        failure = subcommand.replace('p.wait()', 'raise SystemExit(7)')
        with self.assertRaisesRegex(ValueError, 'exited 7'):
            run.invoke([*command[:-1], failure], env, timeout=1, log_name=log.name, cwd=work)
        assert_child_gone()
        marker.unlink()
        with self.assertRaises(KeyboardInterrupt), run.parallel(1) as pool:
            worker = pool.submit(run.invoke, command, env, timeout=20, log_name=log.name, cwd=work)
            deadline = time.monotonic() + 4
            while not marker.is_file() and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(marker.is_file())
            interrupted = time.monotonic()
            raise KeyboardInterrupt
        self.assertLess(time.monotonic() - interrupted, 4)
        self.assertTrue(worker.done())
        assert_child_gone()
        self.assertEqual(log.read_text(), 'first failure\n' * 3)
        with self.assertRaisesRegex(ValueError, 'interrupted'):
            run.invoke(command, env, log_name=log.name, cwd=work)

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
            (server, 'const path = "docs/ui-signed/a"'),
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
        kit = 'clients/swift/UI/shell/Appearance/DesktopSurface.swift'
        sample = 'if role == .menu && palette.allowsMenuBlur { let v = NSVisualEffectView(); v.material = .menu }'
        self.assertEqual(deps.repository_rules(kit, sample), [])
        for bad in (sample.replace('.menu', '.control', 1), sample.replace('= .menu }', '= .sidebar }'),
                    sample.replace(' && palette.allowsMenuBlur', ''), 'tile.glassEffect(.clear, in: tile)'):
            with self.assertRaisesRegex(ValueError, 'surface'):
                deps.repository_rules(kit, bad)
        pane = 'clients/swift/UI/shell/NewCard.swift'
        self.assertEqual(deps.repository_rules(pane, 'struct NewCard: View { var body: some View { '
                                                     'DesktopSurface(theme, radius: 16) } }'), [])
        self.assertEqual(deps.repository_rules(pane, 'struct Card: Codable { let title: String }'), [])
        for value in ('struct NewCard: View { var body: some View { Color.gray } }',
                      'final class NewPanel: NSView { }', 'struct NewDrawerView: View { }',
                      '.glassEffect(.regular, in: tile)', '.background(.thinMaterial)', '.background(Material.thin)',
                      'let host = NSGlassEffectView()', 'let host = NSVisualEffectView()',
                      'GlassSurface(theme, radius: 16, clearGlass: false)'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'surface'):
                deps.repository_rules(pane, value)
        link = f'160000 {REVISION} 0\t{SDK}'
        cfg = (gate.ROOT / '.gitmodules').read_text(encoding='utf-8')
        deps.check_pin(link, REVISION + VERSION, cfg)
        with self.assertRaises(ValueError):
            deps.check_pin(link.replace(REVISION, '0'*40), REVISION + VERSION, cfg)

    def prototype_fixture(self):
        folder = 'docs/ui-signed/niangao/'
        page, script = folder + 'library.html', folder + 'catalog/items.js'
        sample = folder + 'catalog/examples.html'
        clips = {'assets/desktop/niangao/wave.webp', folder + 'portraits/wave.webp', folder + 'frames/wave.webp'}
        self.write(sample, '<script>document.oninput = render</script>')
        groups = [
            {'items': [{'id': 'overview', 'approvedFor': 'A'}, {'id': 'button', 'sample': True},
                       {'id': 'tool', 'approvedFor': 'M3.1'}, {'id': 'login', 'approvedFor': 'M5.1'},
                       {'id': 'options', 'approvedFor': 'M5.2–M5.5'}, {'id': 'plain'}]},
            {'sample': True, 'items': [{'id': 'setup', 'approvedFor': 'M5.1'}]},
        ]
        for group in groups:
            for item in group['items']:
                item['states'] = {'预览': 'scene=send'}
        self.write(script, 'const collections = ' + json.dumps(groups))
        self.write(page, '<script src="catalog/items.js"></script><script>document.onclick = render</script>')
        return page, script, sample, {page, script, sample} | clips

    def test_prototype_matrix(self):
        page, script, sample, assets = self.prototype_fixture()
        folder = 'docs/ui-signed/niangao/'
        view = 'clients/swift/UI/shell/Example.swift'
        table = ('## 原型状态矩阵\n| 切片 | 状态 | 模块 | 资产 |\n| - | - | - | - |\n'
                 f'| A | Signed | `clients/swift/UI/shell` | `{page}#overview` |\n'
                 f'| B | Draft | `clients/swift/UI/shell/draft` | `{page}#plain` |\n## 下一节')
        files = assets | {view}
        self.assertEqual(docs.prototypes(self.root, table, files)['sources'], 1)
        active = {'id': 'preview', 'approvedFor': 'A', 'states': {'待发送': 'scene=send'}}
        for field, value in (('states', {}), ('states', {'错误': ''}), ('swift', 'Gone.swift'),
                             ('source', 'catalog/retired.js')):
            data = [{'items': [{**active, field: value}]}]
            with self.subTest(item=data), self.assertRaisesRegex(ValueError, field):
                docs.catalog_approvals('const collections = ' + json.dumps(data), files)
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            docs.catalog_approvals('const collections = ' + json.dumps([{'items': [active, active]}]), files)
        pending = table.replace(f'`{page}#plain`', '—')
        with self.assertRaisesRegex(ValueError, 'interactive HTML'):
            docs.prototypes(self.root, pending, files)
        self.assertEqual(docs.prototypes(self.root, pending.replace('Draft', 'Unprototyped'), files)
                         ['statuses']['Unprototyped'], 1)
        split = files | {'clients/swift/UI/shell/Split.swift'}
        self.assertEqual(docs.prototypes(self.root, table, split, {view})['sources'], 1)
        added = files | {'clients/swift/UI/shell/NewBusiness/Feature.swift'}
        with self.assertRaisesRegex(ValueError, 'new UI directory'):
            docs.prototypes(self.root, table, added, {view})
        row = f'| M3.1 | Signed | `clients/swift/UI/shell/NewBusiness` | `{page}#tool` |'
        updated = table.replace('## 下一节', row + '\n## 下一节')
        self.assertEqual(docs.prototypes(self.root, updated, added, {view})['statuses']['Signed'], 2)
        for item in ('button', 'overview', 'plain'):
            with self.subTest(item=item), self.assertRaisesRegex(ValueError, 'M3.1: no approved'):
                docs.prototypes(self.root, updated.replace('#tool', '#' + item), added, {view})
        for bad in (files - {folder + 'frames/wave.webp'}, files - {folder + 'portraits/wave.webp'},
                    files | {folder + 'frames/obsolete.webp'}, files | {'assets/desktop/niangao/blue-idle.webp'}):
            with self.subTest(changed=files ^ bad), self.assertRaisesRegex(ValueError, 'prototype clips'):
                docs.prototypes(self.root, table, bad)
        inherited = table.replace('Signed', 'Inherited')
        self.assertEqual(docs.prototypes(self.root, inherited, files, {view})['statuses']['Inherited'], 1)
        with self.assertRaisesRegex(ValueError, 'new UI directory'):
            docs.prototypes(self.root, inherited, files | {'clients/swift/UI/shell/extra/Panel.swift'}, {view})
        with self.assertRaisesRegex(ValueError, 'missing prototype slices'):
            docs.prototypes(self.root, table, files, {view}, {'A', 'B', 'C'})
        with self.assertRaisesRegex(ValueError, 'missing approved workspace'):
            docs.prototypes(self.root, table, files, {view}, {'A', 'B'})
        workspace = folder + 'index.html'
        self.write(workspace, "<script>document.addEventListener('click', send)</script>")
        full = table.replace('#overview`', '#overview` `' + workspace + '?scene=send&accent=rose`')
        self.assertEqual(docs.prototypes(self.root, full, files | {workspace}, {view}, {'A', 'B'})['sources'], 2)
        for bad in (files - {page}, files - {script}, files | {'clients/swift/UI/shell/draft/View.swift'},
                    files | {'clients/swift/UI/unknown.swift'}):
            with self.assertRaises(ValueError):
                docs.prototypes(self.root, table, bad)
        for status in ('Inherited', 'Draft', 'Unprototyped', 'TextDecisionOnly', 'Pending'):
            with self.subTest(status=status), self.assertRaises(ValueError):
                docs.prototypes(self.root, table.replace('Signed', status), files)
        with self.assertRaisesRegex(ValueError, 'examples.html'):
            docs.prototypes(self.root, table, files - {sample})
        self.write(sample, '<script src="missing.js"></script>')
        with self.assertRaisesRegex(ValueError, 'missing.js'):
            docs.prototypes(self.root, table, files)
        self.write(sample, '<script>document.oninput = render</script>')
        with self.assertRaisesRegex(ValueError, 'button-missing'):
            docs.prototypes(self.root, table.replace('#overview', '#button-missing'), files)
        for archive in ('ui-reference/', 'docs/ui-signed/M5-models/'):
            old = archive + 'library.html'
            self.write(old, '<script>document.onclick = openMenu</script>')
            with self.assertRaises(ValueError):
                docs.prototypes(self.root, table.replace(page, old), files | {old})
        for wrong in ('library.png', '../M5-models/library.html', 'library.md'):
            with self.assertRaises(ValueError):
                docs.prototypes(self.root, table.replace(page, folder + wrong), files | {folder + wrong})
        for html in ('<img src="shot.png">', '<script>void 0</script>', '<!-- <script>document.onclick = f</script> -->',
                     '<script>window.onload = render</script>', '<script>/* document.onclick = f */</script>',
                     '<script src="https://example.invalid/ui.js"></script>',
                     '<script src="../M5-models/old.js"></script>', '<script src="missing.js"></script>'):
            self.write(page, html)
            with self.subTest(html=html), self.assertRaisesRegex(ValueError, 'interaction handler|prototype asset'):
                docs.prototypes(self.root, table, files)
        self.assertEqual(deps.repository_rules(page), [])
        for archive in ('ui-reference/', 'docs/ui-signed/M5-models/'):
            for name in ('library.html', 'new/preview.css'):
                with self.subTest(path=archive + name), self.assertRaisesRegex(ValueError, 'retired path'):
                    deps.repository_rules(archive + name)

    def test_document_consistency(self):
        content = {p.relative_to(gate.ROOT).as_posix(): p.read_text(encoding='utf-8')
                   for p in (gate.ROOT / 'docs').rglob('*.md')}
        self.assertEqual(docs.inventory(content)['retained'], 89)
        for path, before, after in (
                ('docs/acceptance/m9.md', '| F17 |', '| F16 |'),
                ('docs/acceptance/m1.md', '| M1.1 |', '| M1.2 |'),
                (docs.PLAN + 'reuse.md', '06a, 06b', '06a, 06a'),
                (docs.PLAN + 'backlog.md', 'T01 | 无', 'T01 | T04'),
                (docs.SPECS + 'm1.md', 'L4-ONLY', 'L1')):
            bad = {**content, path: content[path].replace(before, after, 1)}
            with self.subTest(path=path), self.assertRaises(ValueError):
                docs.inventory(bad)
        docs.acceptance_cases(content)
        report = 'docs/acceptance/m2.md'
        row = next(line for line in content[report].splitlines() if line.startswith('| `M2.1-04` |'))
        for broken in ('', f'<!--\n{row}\n-->', row.replace('❌ 待验', '—'),
                       row.replace('| — |', '| ✅ 越层 |', 1)):
            with self.assertRaises(ValueError):
                docs.acceptance_cases({**content, report: content[report].replace(row, broken)})
        self.assertEqual(docs.links({'a.md': '[试用](index.html?scene=send&accent=rose)'}, {'index.html'}), 1)
        for ref in ('missing.md', 'a.md#missing', 'missing.html?scene=send', 'a.md?x=1#missing'):
            with self.assertRaises(ValueError):
                docs.links({'a.md': f'# Hello\n[link]({ref})'}, {'a.md'})

    def test_omp_inventory(self):
        from gate_lib import omp_inventory as inventory

        declared = {'tool': ['read', 'edit'], 'alias': ['q→quit']}
        header = f'`{VERSION}` `{REVISION}`\n'
        text = (header + '| tool | a | M3.0 | read edit | 调用 |\n'
                '| alias | a | M7.1 | q→quit | 退出 |')

        def compare(body, actual=declared):
            return inventory.compare(body, {'a'}, {'M3.0', 'M7.1'}, actual)

        self.assertEqual(compare(text)['counts'], {'tool': 2, 'alias': 1})
        self.assertEqual(compare(text, None)['comparison'], 'not initialized')
        for before, after in ((REVISION, 'old'), (VERSION, '0.0.0'), ('edit', 'write'), ('edit', 'read'),
                              ('q→quit', 'q→new'), ('M7.1', ''), ('| alias', '| unknown'), ('| a |', '| z |')):
            with self.subTest(drift=before), self.assertRaises(ValueError):
                compare(text.replace(before, after))
        for actual in ({'tool': ['read', 'edit']}, dict(declared, tool=['read', 'edit', 'read'])):
            with self.assertRaises(ValueError):
                compare(text, actual)
        # Real module declarations, never execute the TUI or edit the pinned checkout.
        checkout = deps.upstream_source(gate.ROOT)
        if checkout:
            result = inventory.extract(checkout)
            self.assertIn('q→quit', result['alias'])
            self.assertIn('memory.mm.show', result['subcommand'])
            self.assertIn('effort.auto', result['subcommand'])
            self.assertIn('onPromptQueued', result['FollowUpOptions'])
            self.assertIn('startDeferredInteractiveWork', result['result'])
            self.assertIn('agent_pause', result['sessionEvent'])
            self.assertIn('queue_update', result['sessionEvent'])
            self.assertEqual(len(result['setting']), 728)
            for setting in ('retry.fallbackRevertPolicy', 'magicKeywords.workflow', 'claudeResets.autoRedeemFable',
                            'defaultThinkingLevel', 'steeringTarget', 'skills.enableAgentsProject'):
                self.assertIn(setting, result['setting'])
            self.assertIn('workflowz→workflow@task+eval', result['keyword'])
            self.assertIn('ultrathink→ultrathink', result['keyword'])
        keys = ['defaultThinkingLevel', 'retry.enabled']
        self.assertEqual(inventory.registered(keys, json.dumps(keys[::-1]))['count'], 2)
        for invalid in (keys[:1], keys * 2, [keys[1], 'new'], {}, [1, 2]):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                inventory.registered(keys, json.dumps(invalid))

    def test_omp_lookback(self):
        from gate_lib import parity, paths

        content = {p.relative_to(gate.ROOT).as_posix(): p.read_text(encoding='utf-8')
                   for p in (gate.ROOT / 'docs').rglob('*.md')}
        plan = cases.plan(gate.ROOT, paths(gate.ROOT))
        originals = {k: set(layers.split(' + ')) for n in range(1, 5)
                     for k, _, layers in docs.rows(content[docs.SPECS + f'm{n}.md'], 'M')}
        items = {r[0] for r in docs.rows(content[parity.DIRECTORY + 'cases.md'], 'M3.0.')}
        text = content[parity.DIRECTORY + 'review.md']
        result = parity.lookback(text, originals, plan, items)
        self.assertEqual((result['tasks'], result['rows']), (18, 108))
        self.assertEqual(len(result['reviews']['L4-ONLY']), 7)
        self.assertIn('M2.6-03', result['reviews']['L3.5b'])
        # Remove an actual source annotation to expose a hidden missing layer.
        partial = {k: v for k, v in plan.items() if 'M2.2-02' not in v.behavior}
        with self.assertRaises(ValueError):
            parity.lookback(text, originals, partial, items)
        original = docs.rows(text, 'M2.1-01')[0]
        wrong = original.copy()
        wrong[2] = '-' if original[2] != '-' else 'L1'
        with self.assertRaisesRegex(ValueError, 'missing layers'):
            parity.lookback(text.replace(' | '.join(original), ' | '.join(wrong)), originals, plan, items)
        for before, after in (('| F17 |', '| F16 |'), ('| T06 |', '| T05 |'), ('| M0.1 |', '| M0.2 |'),
                              ('| 人工 |', '| 复验 |'), ('M60.1-01', 'M51.1-01')):
            with self.subTest(before=before), self.assertRaises(ValueError):
                parity.lookback(text.replace(before, after), originals, plan, items)
        for path, before, after in (('backlog', 'T14、T18、T32', 'T14、T18'),
                                    ('roadmap', '| T32 |', '| T19 |')):
            key = docs.PLAN + path + '.md'
            with self.assertRaises(ValueError):
                docs.inventory({**content, key: content[key].replace(before, after)})

    def test_omp_boundaries(self):
        from gate_lib import parity

        def read(name):
            return (gate.ROOT / parity.DIRECTORY / name).read_text(encoding='utf-8')

        owners = read('ownership.md')
        items = {r[0] for r in docs.rows(read('cases.md'), 'M3.0.')}
        path = parity.ADAPTER + 'delivery.ts'
        examples = {path: 'await session.prompt(text, options)\nagent.prompt(text)'}
        with self.assertRaisesRegex(ValueError, 'B09'):
            parity.boundaries(owners, items, examples)
        self.assertEqual(parity.boundaries(owners, items, {path: 'session.prompt(text); session.steer(text)'}), [])
        self.assertEqual(parity.boundaries(owners, items, {path: 'context.messages.includes(item.user)'}), [])
        for example in ('message.timestamp = Math.max(now, previous + 1)',
                        'messages.filter(row => row.message?.role === "user").length'):
            with self.subTest(example=example), self.assertRaisesRegex(ValueError, 'B11'):
                parity.boundaries(owners, items, {path: example})
        setup = parity.ADAPTER + 'session-setup.ts'
        for example in ('model.provider === "demo"', 'request.id !== "sample"',
                        'selected.model == "demo-v3"', 'args == ["--kimi-pro"]',
                        'provider.id + "/" + id', '`${model.provider}/${model.id}`',
                        'owner.id + "/*"', 'pattern = `${provider}/*`',
                        'items.find(m => m.id === id || m.title === id)', 'registry.find("demo", "sample")'):
            with self.subTest(example=example), self.assertRaisesRegex(ValueError, 'B03'):
                parity.boundaries(owners, items, {setup: example})
        for example in ('model.provider === grant.id', 'item.id === selection.model',
                        'typeof value.model !== "string"', 'registry.find(provider, id)', 'model.title.includes(query)'):
            self.assertEqual(parity.boundaries(owners, items, {setup: example}), [])
        identities = {"demo", "sample-v3", "demo/sample-v3"}
        if source := parity.upstream_source(gate.ROOT):
            from gate_lib import omp_inventory
            expected = omp_inventory.model_selectors(source)
            self.assertIn('kimi-code/k3.2-flash', expected)
            self.assertNotIn('default', expected)
            with self.assertRaisesRegex(ValueError, 'B03'):
                parity.boundaries(owners, items, {setup: 'target = "kimi-code/k3.2-flash"'}, expected)
        for example in ('case "demo": return', '"sample-v3" === selected', 'const target = `demo/sample-v3`'):
            with self.subTest(example=example), self.assertRaisesRegex(ValueError, 'B03'):
                parity.boundaries(owners, items, {setup: example}, identities)
        for example in ('case .provider: return provider.id', 'label = "providers.demo.feature"', 'model.id === grant.model'):
            self.assertEqual(parity.boundaries(owners, items, {setup: example}, identities), [])
        for override in ('skills: []', 'contextFiles: []', 'promptTemplates: []', 'slashCommands: []',
                         'restrictToolNames: true'):
            with self.subTest(override=override):
                self.assertEqual(parity.boundaries(owners, items, {setup: override})[0]['file'], setup)
                for file, body in ((parity.ADAPTER + 'index.ts', override), (setup, override + ', ' + override)):
                    with self.assertRaisesRegex(ValueError, 'unreviewed SDK override'):
                        parity.boundaries(owners, items, {file: body})
        with self.assertRaisesRegex(ValueError, 'B13'):
            parity.boundaries(owners, items, {setup: 'controlledBash(cwd)'})
        with self.assertRaises(ValueError):
            parity.boundaries(owners, items, {path: 'agent.steer(text)\n' * 5})
        for name, line in ((path, 'agent.followUp(message)'),
                           (parity.ADAPTER + 'model.ts', 'thinkingLevel: "max"')):
            with self.assertRaisesRegex(ValueError, 'unreviewed SDK override'):
                parity.boundaries(owners, items, {name: line})
        with self.assertRaises(ValueError):
            parity.boundaries(owners.replace('| B12 |', '| B11 |'), items, examples)
        with self.assertRaisesRegex(ValueError, 'reused'):
            parity.boundaries(owners.replace('| B02 | M3.0.2-02 |', '| B02 | M3.0.2-01 |'), items, examples)
        record = '| B01 | M3.0.2-01 | 受限 | [启动 `run`](../../../runtime/start.ts) | main | cwd |'
        self.write('runtime/start.ts', 'function rerun() {}\nfunction run() {}\n')
        site = parity.ownership(self.root, record)['B01']['sites'][0]
        self.assertEqual(site['lines'], [2])
        self.write('runtime/start.ts', '\nfunction run() {}\nrun()\n')
        moved = parity.ownership(self.root, record)['B01']['sites'][0]
        self.assertEqual(moved['lines'], [2, 3])
        self.assertNotEqual(site['sha256'], moved['sha256'])
        for change in ('`ru`', 'run', '`rerun`'):
            with self.subTest(symbol=change), self.assertRaisesRegex(ValueError, 'B01'):
                parity.ownership(self.root, record.replace('`run`', change))
        for line in ('agent["prompt"](text)', 'this.agent.steer(message)', 'agent[mode](user)',
                     'agent?.prompt(text)', 'agent!.steer(user)', 'agent?.[mode](user)', 'agent.followUp?.(text)',
                     'Bun.YAML?.parse(text)',
                     'render("<IMG id=")', 'return "<ATT id="', 'let wrapped = "<btw>"',
                     'let ref = "@s:" + alias', 'let ref = "@\\(scope):"', 'url = "session://" + id',
                     'let ref = `git://branch/${name}`', 'render("<MDL id=")', 'emit("<SEC name=")',
                     'agent.streamFn = custom', 'vision: model ? true : undefined', 'thinkingLevel: "low"',
                     'Bun.YAML.parse(text)', 'function controlledBash(root) {}', 'systemPrompt: []',
                     'message.timestamp = Math.max(now, previous + 1)',
                     'messages.filter(row => row.message?.role === "user").length'):
            with self.subTest(line=line), self.assertRaisesRegex(ValueError, 'unreviewed SDK override'):
                parity.boundaries(owners, items, {'runtime/v5/server/other.ts': line})
        trial = {'M3.0.2-02': {'bindings': {'L2.5': 'M71.1-02'}}}
        test = cases.Case('M3.0.2-02 B02。撤销配置后读取会话有效值', 'L2.5', 'a::b')
        owner = '| B02 | M3.0.2-02 | 偏离 | local | sdk | effect |'
        self.assertEqual(parity.handoffs(owner, trial, {'M71.1-02': test}), {'B02': 'M71.1-02'})
        self.assertEqual(parity.handoffs(owner, {'M3.0.2-02': {'bindings': {}}}, {}), {'B02': None})
        with self.assertRaisesRegex(ValueError, 'B02'):
            parity.handoffs(owner, trial, {'M71.1-02': test._replace(behavior='M3.0.2-02 B020')})

    def test_omp_evidence(self):
        from gate_lib import parity, paths

        plan = cases.plan(gate.ROOT, paths(gate.ROOT))
        report = parity.inspect(gate.ROOT, plan, {})
        self.assertEqual(report['requirements'], 84)
        self.assertEqual(report['executed'], {})
        self.assertIn('M3.0.8-08', report['reviews']['L3.5b'])
        self.assertIn('M3.0.8-08', report['reviews']['L3.5a'])
        with self.assertRaises(ValueError):
            parity.review_plan(dict(report, pending={'M3.0.1-05': ['L2.5']}))
        full = dict(report, pending={}, pairs=[f'M3.0.{k}' for k in parity.PAIRS], inventory={'comparison': 'matched'},
                    lookback=dict(report['lookback'], missing={}),
                    handoffs={k: f'M70.1-{k[1:]}' for k in report['handoffs']})
        self.assertEqual(len(full['handoffs']), 25)
        with self.assertRaisesRegex(ValueError, 'B11'):
            parity.review_plan(dict(full, overrides=[{'id': 'B11'}]))
        with self.assertRaisesRegex(ValueError, 'B02'):
            parity.review_plan(dict(full, handoffs={**full['handoffs'], 'B02': None}))
        # A scoped pure-chat path can remain alongside a tested full project path.
        parity.review_plan(dict(full, overrides=[{'id': 'B07'}]))
        self.assertIn('M2.6-03', parity.review_plan(full)['L3.5b'])
        with self.assertRaises(ValueError):
            parity.review_plan(dict(full, lookback=dict(full['lookback'], missing={'M2.2-02': ['L2.5']})))
        with self.assertRaises(ValueError):
            parity.review_plan(dict(full, inventory={'comparison': 'not initialized'}))
        with self.assertRaises(ValueError):
            parity.review_plan(dict(full, pairs=full['pairs'][1:] + ['M3.0.1-01']))
        text = (gate.ROOT / parity.DIRECTORY / 'cases.md').read_text(encoding='utf-8')
        table = docs.rows(text, 'M3.0.')
        targets = {target for r in table for target in r[1].split()}
        key = 'M3.0.1-05'
        row = next(r for r in table if r[0] == key)
        for column, value in ((5, ''), (6, '待补'), (7, 'L1'), (8, 'M50.2-01'), (8, 'M69.1-01'),
                              (2, 'unknown'), (3, '旅程'), (1, 'F99')):
            bad = row.copy()
            bad[column] = value
            altered = text.replace(' | '.join(row), ' | '.join(bad))
            with self.subTest(column=column), self.assertRaises(ValueError):
                parity.specs(altered, targets, plan)
        ref = 'M69.1-01'
        test = plan[ref]
        report.update(pairs=[key], bindings={'M3.0.1-01': {'L1': ref}})
        passed = {ref: {'layer': test.layer, 'passed': test.ref}}
        for evidence, pairs in ((passed, {}), ({}, {key: {}}), ({ref: {'layer': 'L2', 'passed': test.ref}}, {key: {}})):
            with self.assertRaises(ValueError):
                parity.execution(report, plan, evidence, pairs)
        self.assertEqual(report['executed'], {})
        parity.execution(report, plan, passed, {key: {'requests': 1}})
        self.assertEqual(report['executed'], report['bindings'])

    def test_omp_comparison(self):
        from copy import deepcopy
        from gate_lib import observations

        a, b = 'a' * 64, 'b' * 64
        request = {**dict.fromkeys(observations.SCALARS, a), **{k: [a] for k in observations.BLOCKS}}
        key = 'M3.0.5-02'
        left = dict(case=key, run='run', nonce='once', lane='tui', pid=10, revision=REVISION,
                    fixture=a, input=b, requests=[request, deepcopy(request)], events=[a, b],
                    effects=[b], history=a, terminal='completed')
        left['requests'][0]['results'] = []
        left['requests'][1]['calls'] = []
        right = dict(deepcopy(left), lane='desktop', pid=11)

        def compare(other):
            return observations.compare(key, left, other, 'run', 'once')

        self.assertEqual(compare(right)['requests'], 2)
        for name in observations.SCALARS + observations.BLOCKS:
            other = deepcopy(right)
            other['requests'][1][name] = b if name in observations.SCALARS else [b]
            with self.subTest(field=name), self.assertRaises(ValueError) as error:
                compare(other)
            self.assertIn(f'requests[1].{name}', str(error.exception))
            self.assertNotIn(b, str(error.exception))
        for name, value in (('fixture', b), ('input', a), ('history', b), ('events', [b, a]),
                            ('requests', []), ('requests', [request]), ('terminal', 'failed'), ('effects', []),
                            ('lane', 'tui'), ('pid', 10), ('nonce', 'old'), ('revision', 'other'), ('raw', 'private')):
            with self.subTest(field=name), self.assertRaises(ValueError):
                compare({**right, name: value})
        with self.assertRaises(ValueError):
            observations.compare(key, dict(left, effects=[]), dict(right, effects=[]), 'run', 'once')

        # Even two equal observations can miss the capability under test.
        def paired(case, requests, **extra):
            return observations.compare(case, dict(left, case=case, requests=requests),
                                        dict(right, case=case, requests=requests, **extra), 'run', 'once')

        efforts = [dict(request, effort=c * 64) for c in 'abaca']
        paired('M3.0.2-04', efforts)
        for case, trace in (
            ('2-04', [request] * 5), ('2-04', efforts[:-1]), ('2-04', efforts[:-1] + efforts[1:2]),
            ('3-01', [dict(request, system=[])] * 2), ('3-04', [dict(request, tools=[])] * 2),
            ('4-07', [dict(request, attachments=[])]), ('5-02', [request, dict(request, tools=[])]),
            ('5-02', [dict(request, results=[]), dict(request, calls=[], results=[]),
                      dict(request, calls=[])]), ('7-01', [dict(request, tools=[])]),
            ('8-06', [dict(r, attachments=[]) for r in left['requests']]),
        ):
            with self.subTest(case=case), self.assertRaises(ValueError):
                paired('M3.0.' + case, trace)

        baseline = 'M3.0.1-05'
        first = dict(request, calls=[], results=[], attachments=[], context=[b, a])
        tui = dict(left, case=baseline, requests=[first], effects=[])
        desktop = dict(right, case=baseline, requests=[first], effects=[])
        self.assertEqual(observations.compare(baseline, tui, desktop, 'run', 'once'),
                         dict(requests=1, events=2, effects=0))
        missing_system = dict(first, system=[])
        with self.assertRaisesRegex(ValueError, 'system'):
            observations.compare(baseline, dict(tui, requests=[missing_system]), desktop, 'run', 'once')
        for change in (dict(requests=[first, first]), dict(requests=[missing_system]), dict(requests=[dict(first, tools=[])]),
                       dict(requests=[dict(first, context=[a])]), dict(effects=[b]), dict(events=[a]),
                       dict(events=[a, a])):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, 'first turn'):
                observations.compare(baseline, dict(tui, **change), dict(desktop, **change), 'run', 'once')

        queue = 'M3.0.4-09'
        samples = {mode: dict(at=2 * i + 1, delta=i > 0, parent='completed' if i == 3 else 'running',
                              original=c * 64, receipt=('e' if i == 3 else c) * 64)
                   for i, (mode, c) in enumerate(zip(('beforeDelta', 'afterDelta', 'advance', 'followUp'), 'abcd'))}
        trace = left['requests'] * 4
        paired(queue, trace, delivery=samples)
        with self.assertRaises(ValueError):
            paired(queue, trace)
        for mode, changes in (('beforeDelta', {'parent': 'completed', 'receipt': 'e' * 64}),
                              ('beforeDelta', {'delta': True}), ('afterDelta', {'receipt': a}),
                              ('advance', {'at': 3}), ('advance', {'parent': 'completed'}),
                              ('followUp', {'receipt': 'd' * 64}), ('followUp', {'parent': 'running'})):
            with self.subTest(mode=mode), self.assertRaisesRegex(ValueError, mode):
                paired(queue, trace, delivery={**samples, mode: {**samples[mode], **changes}})
        self.write(f'{key}.tui.json', json.dumps(left))
        with self.assertRaises(ValueError):
            observations.collect(self.root, [key], 'run', 'once')
        self.write(f'{key}.desktop.json', json.dumps(right))
        result = observations.collect(self.root, [key], 'run', 'once')
        self.assertEqual(len(result[key]['sha256']), 2)
        with self.assertRaises(ValueError):
            observations.collect(self.root, [key], 'rerun', 'different')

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
        plan = {"M51.1-01": case}
        row = "| [M51](m51.md) | entry | L2.5 |"
        cases.spec_index(row, plan)
        for invalid in ("", row + "\n" + row, row.replace("L2.5", "L2"), row.replace("m51", "m50")):
            with self.assertRaises(ValueError):
                cases.spec_index(invalid, plan)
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
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            run = gate.Run(self.root, 'pr')
        expected = []
        for i in range(6):
            self.write(f'runtime/v5/tests/unit{i}.test.ts',
                       f'import {{expect, test}} from "bun:test"; test("unit {i}", () => expect({i}).toBe({i}));')
            expected.append(f'unit{i}.test.ts::unit {i}')
        self.write('runtime/v5/unplanned.spec.ts',
                   'import {expect, test} from "bun:test"; test("extra", () => expect(1).toBe(1));')
        found, count = gate.bun_cases(run, isolated_environment(self.root))
        self.assertCountEqual(found, expected + ['unplanned.spec.ts::extra'])
        self.assertEqual(count, 7)
        self.assertEqual(len(list(run.out.glob('bun-*.xml'))), 6)
        files = ['unit0.test.ts']
        profile = isolated_environment(self.root)
        self.assertFalse(gate.workers.uses_swift(run, profile, files))
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            headless = gate.Run(gate.ROOT, 'focus')
        self.assertFalse(gate.workers.uses_swift(headless, profile, ['swift.journey.test.ts']))
        invoke = run.invoke

        def overlap(command, env, **options):
            command = list(command)
            command[4] += (f'\n(await import("node:fs")).appendFileSync({json.dumps(str(run.out / "run.log"))}, '
                           '"PASS test_gate.py::parallel\\n");')
            return invoke(command, env, **options)

        with patch.object(run, 'invoke', side_effect=overlap):
            self.assertFalse(gate.workers.uses_swift(run, profile, files))
        self.write('runtime/v5/tests/unit0.test.ts', 'import "./helper";')
        self.write('runtime/v5/tests/helper.ts', 'import "./shell";')
        self.assertTrue(gate.workers.uses_swift(run, profile, files))
        self.write('runtime/v5/tests/shell.ts', 'export const action = 1')
        self.assertTrue(gate.workers.uses_swift(run, profile, files))
        self.write('runtime/v5/tests/helper.ts', '''
            const name = process.env.TEST_SHELL ?? "shell";
            const { action } = await import("./" + name + ".ts");
            console.log(action);
        ''')
        self.assertTrue(gate.workers.uses_swift(run, profile, files))
        planned = {ref: cases.Case('observe', 'L1', ref) for ref in expected}
        with self.assertRaisesRegex(ValueError, 'unplanned.spec.ts'):
            cases.verify(planned, found)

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
        for attributes in ('skipped="1"', 'assertions="3"', 'file="other.test.ts"'):
            child = f'<testsuite {attributes}>{row.format("")}</testsuite>'
            with self.assertRaises(ValueError):
                cases.bun_results(self.write('inconsistent.xml', f'<testsuites>{child}</testsuites>'))
        for actual in ([], entries*2, entries + ['extra']):
            with self.assertRaises(ValueError):
                cases.verify(plan, actual)

    def test_impact_selection(self):
        from types import SimpleNamespace
        from gate_lib import file_hash, impact
        plan = {f'M{n}.1-01': cases.Case('observe', layer, name + '.test.ts::actual')
                for n, name, layer in [(51, 'ledger', 'L1'), (56, 'appearance.ui', 'L2'),
                                       (57, 'shell.ui', 'L2'), (60, 'shell.journey', 'L2.5'),
                                       (62, 'host.journey', 'L2.5')]}
        plan['M57.2-01'] = cases.Case('same file', 'L2', 'shell.ui.test.ts::other')
        plan['M80.1-01'] = cases.Case('model hub', 'L2', 'model-hub.ui.test.ts::other')
        plan['M51.3-01'] = cases.Case('guard', 'L1', 'test_gate.py::guard')
        ui = 'clients/swift/UI/composer/Composer.swift'
        def selected(*paths, ids=(), removed=()):
            return impact.select(plan, set(paths), ids, set(removed))[0]
        local = selected(ui)
        self.assertEqual(plan.keys() - local.keys(), {'M51.1-01', 'M62.1-01'})
        self.assertIn('M62.1-01', selected(ui, ids=['M62.1-01']))
        self.assertIn('M57.2-01', selected('docs/manual-acceptance/m57.md', ids=['M57.1-01']))
        self.assertIn('M51.1-01', selected('runtime/v5/tests/ledger.test.ts'))
        for path in ('runtime/v5/protocol.ts', 'runtime/v5/server/ledger.ts', 'runtime/v5/runner/access.ts',
                     'runtime/omp-adapter/src/index.ts', 'runtime/v5/tests/host.ts', 'bun.lock',
                     'clients/swift/UI/approval/Card.swift',
                     'runtime/v5/tests/unknown.test.ts', 'scripts/gate.py', 'new/unknown'):
            self.assertEqual(selected(ui, path), plan, path)
        self.assertEqual(selected(ui, removed=[ui]), plan)
        missing = {k: row for k, row in plan.items() if k != 'M60.1-01'}
        self.assertEqual(impact.select(missing, {ui}, (), set())[0], missing)
        self.assertEqual(gate.result_scope('dev', {}, {}, verified=True), 'dev-passed')
        args = gate.arguments(['--dev', '--since', 'local', '--cases', 'M62.1-01'])
        data = {'case_scope': {'ids': [], 'reduced': []}}
        approved = gate.arguments(['--dev', '--allow-full', '--since', 'local', '--cases', 'M62.1-01'])
        self.assertEqual(impact.coverage(approved, data, plan, {ui}, set(), True), plan)
        self.assertIn('M62.1-01', impact.coverage(args, data, plan, {ui}, set(), False))
        self.assertEqual(impact.coverage(gate.arguments(['--pr']), data, plan, {ui}, set(), False), plan)
        self.assertTrue(data['selection']['full'])

        settings = 'clients/swift/UI/settings/'
        content = settings + 'preferences/SettingsContent.swift'
        picker = settings + 'picker/QuickPicker.swift'
        flow = 'clients/swift/UI/onboarding/ProviderFlow.swift'
        def view(body):
            return 'import SwiftUI\nstruct Sample: View {\nvar body: some View {\n' + body + '\n}\n}\n'

        edits = {
            content: (view('Text("ok")\n    .padding(.vertical, 4).padding(.horizontal, 8)'), '4', '6'),
            settings + 'preferences/RuntimeSettingsView.swift': (view('HStack(spacing: 5) {\nText("ok")\n}'), '5', '6'),
            settings + 'models/HubOverlay.swift': (view('VStack(alignment: .leading, spacing: 11) {\nText("ok")\n}'), '11', '9'),
            picker: ('import AppKit\nclass Sample: NSView {\nlet lens = NSImageView()\n'
                     'override func layout() {\n    lens.place(16, 13, 16, 16)\n}\n}\n', '13', '14'),
            'clients/swift/UI/onboarding/ProviderSheet.swift':
                (view('Text("ok")'), 'Text("ok")', 'Text("ok")\n    .accessibilityRemoveTraits(.isSelected)'),
            flow: ('var caption: String {\n    switch owner.method {\n    case .isolated: return "隔离服务"\n    }\n}',
                   '隔离服务', '隔离连接'),
        }
        for path, (source, _, _) in edits.items():
            self.write(path, source)
        self.write('clients/swift/UI/Controls.swift', '''
import AppKit
extension NSView {
    func place(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
        let rect = NSRect(x: x, y: y, width: width, height: height)
        frame = rect
    }
}
''')
        self.write(ui, 'Text(title)')
        self.repo()
        out = tempfile.TemporaryDirectory()
        self.addCleanup(out.cleanup)
        run = SimpleNamespace(root=self.root, out=Path(out.name).resolve() / 'dev')

        def development(*options):
            args = gate.arguments(['--dev', '--allow-full', *options])
            run.data = dict(case_scope=cases.scope(self.root, args.base, plan, args.cases, development=True))
            if args.since:
                run.data['candidate'] = candidate(self.root, run.data.setdefault('snapshot', {}))
            delta = impact.changes(run, args, gate.paths(self.root))
            return impact.coverage(args, run.data, plan, *delta)

        def freeze(*, save_views=True):
            snapshot = {}
            previous = dict(mode='fast', result='static-only', run_id='local', snapshot=snapshot,
                            candidate=candidate(self.root, snapshot), case_scope=run.data['case_scope'])
            if save_views:
                impact.remember_views(self.root, previous)
            result = run.out.parent / 'local/result.json'
            result.parent.mkdir(exist_ok=True)
            result.write_text(json.dumps(previous))
            result.with_name('frozen.sha256').write_text(file_hash(result))

        for path, (source, old, new) in edits.items():
            with self.subTest(path=path):
                self.write(path, source.replace(old, new))
                self.assertEqual(development(), plan if path == flow else local)
            self.write(path, source)
        computation = b'''import SwiftUI
struct PreviewLimit {
    let padding: (Int) -> Int
}
func settings(_ policy: PreviewLimit) -> some View {
    let count = policy
        .padding(4)
    return Text("Settings").disabled(count == 4)
}
'''
        updated = computation.replace(b'.padding(4)', b'.padding(6)')
        self.assertFalse(impact.presentation(computation, updated, {content: updated}, set()))
        freeze()
        self.write(content, edits[content][0].replace('4', '6'))
        self.assertEqual(development('--since', 'local', '--cases', 'M62.1-01'),
                         {**local, 'M62.1-01': plan['M62.1-01']})
        freeze(save_views=False)
        self.write(content, edits[content][0].replace('4', '7'))
        self.assertEqual(development('--since', 'local'), plan)
        freeze()
        self.write(content, edits[content][0].replace('4', '8'))
        self.assertEqual(development('--since', 'local'), local)
        self.write(flow, edits[flow][0].replace('isolated', 'key'))
        self.assertEqual(development('--cases', 'M62.1-01'), plan)
        self.write(flow, edits[flow][0])
        for path, change in ((content, '.padding(.vertical, permission ? 4 : 6).padding(.horizontal, 8)'),
                             (content, '.padding(.vertical, 4).disabled(false)'),
                             (content, 'let token = ".padding(4)"'),
                             (picker, 'lens.place(railWidth + 16, delay(14), 16, 16)'),
                             (flow, edits[flow][0].replace('隔离服务', r'\(account.id)'))):
            with self.subTest(change=change):
                self.write(path, change)
                self.assertEqual(development(), plan)
                self.write(path, edits[path][0])

        old_approval = 'func enforce() { runtime.begin(timeout: 30) }'
        self.write(ui, old_approval)
        self.assertEqual(development(), plan)
        self.write(ui, 'Text(title)')
        shadow = self.write('clients/swift/UI/Shadow.swift', '''
import SwiftUI
extension View {
    func padding(_ edge: Edge.Set, _ amount: Int) -> some View {
        startSession()
        return self
    }
}
''')
        subprocess.run(['git', 'add', shadow], cwd=self.root, check=True)
        freeze()
        self.write(content, edits[content][0].replace('4', '6'))
        self.assertEqual(development('--since', 'local'), plan)
        shadow.unlink()
        subprocess.run(['git', 'add', '-u', shadow], cwd=self.root, check=True)
        self.write(content, edits[content][0])

        self.write(ui, 'connection.send()')
        freeze()
        self.write(ui, 'Text(label)')
        self.assertEqual(development('--since', 'local'), plan)
        self.write(ui, 'Text(title)')
        self.write(content, '.disabled(!editable)')
        freeze()
        self.write(content, edits[content][0].replace('4', '6'))
        self.assertEqual(development('--since', 'local'), plan)
        (self.root / content).unlink()
        self.assertEqual(development(), plan)
        self.write(content, edits[content][0])
        new = 'clients/swift/UI/shell/Panel.swift'
        self.write(new, '.padding(6)')
        self.assertEqual(development(), plan)
        subprocess.run(['git', 'add', new], cwd=self.root, check=True)
        self.assertEqual(development(), plan)

    def test_input_fingerprint(self):
        from gate_lib import reuse
        dep = self.write('deps/lib.ts', 'x' * 524288 + 'one')
        stamp = dep.stat().st_mtime_ns
        before = reuse.tree(dep.parent)
        dep.write_text('x' * 524288 + 'two')
        os.utime(dep, ns=(stamp, stamp))
        self.assertNotEqual(before, reuse.tree(dep.parent))
        alias = dep.parent / 'link'
        alias.symlink_to(dep)
        self.write('deps/other', 'two')
        linked = reuse.tree(dep.parent)
        alias.unlink()
        alias.symlink_to(dep.parent / 'other')
        self.assertNotEqual(linked, reuse.tree(dep.parent))
        alias.unlink()
        alias.symlink_to(self.write('outside', 'two'))
        with self.assertRaises(ValueError):
            reuse.tree(dep.parent)
        inputs = dict(os='one', tools='one', deps='one', env='one')
        identity = dict(candidate={'head': 'fixed', 'source_sha256': 'one'}, environment=inputs, case_scope={})
        key = reuse.key(identity, ['A'], True)
        for name in inputs:
            changed = dict(identity, environment={**inputs, name: 'two'})
            self.assertNotEqual(key, reuse.key(changed, ['A'], True))
        report = dict(identity, candidate=dict(identity['candidate'], report_sha256='notes'))
        self.assertEqual(key, reuse.key(report, ['A'], True))
        self.assertNotEqual(key, reuse.key(identity, ['A'], False))
        self.assertNotEqual(key, reuse.key(identity, ['B'], True))

        from gate_lib import swift_build, workers
        source = self.write('clients/swift/UI/Window.swift', 'window')
        flags = self.write('runtime/v5/tests/shell.ts', 'flags')
        rules = self.write('scripts/gate_lib/paste_rules.ts', 'rules')
        alias.unlink()
        self.repo()
        baseline = candidate(self.root)

        def build(hit, *, mode='dev', fresh=False, environment=inputs):
            with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
                run = gate.Run(self.root, mode)
            run.data.update(environment=environment, candidate=baseline)
            env = isolated_environment(run.out)
            compiled = {name: Path(env['TMPDIR']) / name for name in ('window', 'desktop')}
            for name, path in compiled.items():
                path.write_text(name)
                path.chmod(0o700)
            with patch.object(run, 'invoke', return_value=json.dumps(compiled, default=str)) as compiler:
                paths, hashes = workers.fixtures(run, env, fresh=fresh)
            self.assertEqual(compiler.call_count, 0 if hit else 1)
            for name, path in paths.items():
                self.assertIn(Path(env['TMPDIR']), path.parents)
                self.assertEqual(path.stat().st_mode & 0o777, 0o500)
                self.assertEqual(path.read_text(), name)
                self.assertEqual(env['OMP_TEST_' + name.upper() + '_SHA256'], hashes[name])
            return run

        first = build(False)
        first.data.update(result='dev-passed', cache=dict(key=key, hit=False))
        result = first.out / 'result.json'
        result.write_text(json.dumps(first.data))
        receipt = reuse.pointer(first.out.parent, key)
        receipt.write_text(json.dumps(dict(source=first.out.name, hashes={'result.json': reuse.file_hash(result)})))
        workers.publish_fixtures(first)
        self.write('runtime/v5/server/job.ts', 'changed')
        baseline = candidate(self.root)
        build(True)
        for mode in ('pr', 'milestone'):
            build(False, mode=mode)
        cold = build(False, mode='focus')
        cold.data.update(result='diagnostic-only', stages=[dict(name='same candidate', result='passed')])
        cold_result = cold.out / 'result.json'
        cold_result.write_text(json.dumps(cold.data))
        workers.publish_fixtures(cold)
        for mode in ('focus', 'pr', 'milestone'):
            restored = build(True, mode=mode)
            self.assertEqual(restored.data['swift_fixtures']['source'], cold.out.name)
            self.assertNotIn('swift_incremental', restored.data)
        build(False, mode='focus', fresh=True)
        build(False, mode='milestone', fresh=True)
        local_sources = ('clients/swift/UI/Local.swift', 'clients/swift/Tests/Shell.swift',
                         'runtime/v5/tests/swift/Preferences.swift')
        self.write('.gitignore', ''.join(f'/{p}\n' for p in local_sources))
        for name in local_sources:
            native = self.write(name, 'ignored native source')
            self.assertNotIn(name, subprocess.check_output(
                ['git', 'ls-files', '--others', '--exclude-standard'], cwd=self.root, text=True).splitlines())
            build(False, mode='pr')
            native.unlink()
        build(True, mode='pr')
        old = cold_result.read_bytes()
        cold_result.write_bytes(old + b' ')
        build(False, mode='pr')
        cold_result.write_bytes(old)
        cold_artifact = cold.out.parent / '.swift-fixtures-cold'
        cold_artifact.chmod(0o600)
        with cold_artifact.open('r+b') as file:
            file.seek(-1, 2)
            file.write(b'!')
        cold_artifact.chmod(0o400)
        build(False, mode='pr')
        build(False, fresh=True)
        for name in (*inputs, 'export', 'sdk_build'):
            build(False, environment={**inputs, name: 'changed'})
        for path in (source, flags, rules, result):
            original = path.read_bytes()
            path.write_bytes(original + b' ')
            build(False)
            path.write_bytes(original)
        moved = receipt.rename(first.out / 'other')
        build(False)
        receipt.symlink_to(moved)
        build(False)
        receipt.unlink()
        moved.rename(receipt)
        build(True)
        artifact = first.out.parent / '.swift-fixtures'
        artifact.chmod(0o600)
        build(False)
        with artifact.open('r+b') as file:
            file.seek(-1, 2)
            file.write(b'!')
        artifact.chmod(0o400)
        build(False)

        cache = first.out.parent / '.swift-development'
        state = cache / 'state.json'
        target = json.loads(state.read_bytes())['directory']
        object_file = cache / target / 'example.o'
        object_file.write_text('abc')
        seal = json.loads(state.read_bytes())
        seal['artifacts'] = swift_build.inventory(object_file.parent)
        state.write_text(json.dumps(seal))
        times = object_file.stat()
        object_file.write_text('xyz')
        os.utime(object_file, ns=(times.st_atime_ns, times.st_mtime_ns))
        env = isolated_environment(self.root)
        with swift_build.environment(first, env, seal['key']):
            self.assertFalse(first.data['swift_incremental']['fixtures']['restored'])
            self.assertFalse(object_file.exists())
        with self.assertRaisesRegex(ValueError, 'build failed'):
            with swift_build.environment(first, env, seal['key']):
                self.assertTrue(first.data['swift_incremental']['fixtures']['restored'])
                raise ValueError('build failed')
        self.assertFalse(state.exists())
        self.assert_native_application_reuse(source, rules, inputs)

    def assert_native_application_reuse(self, source, rules, inputs):
        from gate_lib import macos, milestone, signed_swift
        self.write('clients/swift/Sources/OmpClient/Client.swift', 'client')
        compiler_entry = self.write('scripts/gate_lib/macos.py', 'compile')
        self.write('runtime/v5/package.json', '{"version":"1.0.0"}')
        service = self.root / 'runtime/v5/server/job.ts'
        ignore = self.root / '.gitignore'
        self.write('.gitignore', ignore.read_text() + '/toolchain/\n')
        header = self.write('toolchain/SDK/headers.json', 'one')
        compatibility = self.write('toolchain/Swift/compatibility.a', 'one')
        builtin = self.write('toolchain/Clang/builtin.h', 'one')
        installation = 'toolchain/Xcode.app/Contents'
        linker_root = installation + '/Developer/Toolchains/XcodeDefault.xctoolchain/usr'
        linker = self.write(linker_root + '/bin/ld', 'one')
        runtime = self.write(linker_root + '/lib/link.dylib', 'one')
        framework = self.write(installation + '/SharedFrameworks/build.dylib', 'one')
        (compatibility.parent / 'clang').symlink_to(builtin.parent)
        rpaths = ['@loader_path/../lib', '@executable_path/../../../../../SharedFrameworks', '/usr/lib/swift']

        def tool_fingerprint(_env):
            commands = '\n'.join(f'    cmd LC_RPATH\n    cmdsize 32\n    path {path} (offset 12)' for path in rpaths)
            libraries, absent = signed_swift.driver_libraries(lambda *_args: commands, {linker})
            return {linker}, {header.parent, compatibility.parent, builtin.parent, *libraries}, set(), absent

        tools = patch.object(signed_swift, 'selected_toolchain', side_effect=tool_fingerprint)
        tools.start()
        self.addCleanup(tools.stop)

        def compile_native(root, binary, env, *, invoke):
            binary.write_bytes(b'native Swift')
            binary.chmod(0o755)

        def bundle_service(root, contents, sdk, env, *, invoke):
            (contents / 'service.ts').write_bytes(service.read_bytes())

        def sign(cmd, *_args, **_kwargs):
            self.assertEqual(cmd[0:3], ['/usr/bin/codesign', '--force', '--sign'])
            binary = cmd[-1] / 'Contents/MacOS/catboy'
            self.assertEqual(binary.stat().st_mode & 0o777, 0o755)
            binary.write_bytes(binary.read_bytes() + b' fresh signature')
            return ''

        def build(hit, *, mode='focus', fresh=False, environment=inputs):
            with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
                run = gate.Run(self.root, mode)
            run.data.update(candidate=candidate(self.root), environment=environment)
            with patch.object(macos, 'desktop'), patch.object(macos, 'bundle_service', side_effect=bundle_service), \
                    patch.object(macos, 'compile_swift', side_effect=compile_native) as compile_call, \
                    patch.object(macos, 'validate', return_value={'verified': True}) as verify, \
                    patch.object(run, 'invoke', side_effect=sign) as signing:
                app, _ = milestone.application(run, {}, str(self.root), None, fresh=fresh)
            self.assertEqual(compile_call.call_count, 0 if hit else 1)
            self.assertIs(run.data['swift_application']['hit'], hit)
            signing.assert_called_once()
            verify.assert_called_once()
            self.assertEqual((app / 'Contents/service.ts').read_bytes(), service.read_bytes())
            self.assertEqual((app / 'Contents/MacOS/catboy').read_bytes(), b'native Swift fresh signature')
            return run

        def witnessed(run):
            run.data['stages'] += [dict(name=name, result='passed') for name in ('case evidence', 'same candidate')]
            run.data.update(assertions=1, cases={'M78.3-05': {
                'layer': 'L2.5', 'passed': 'package.journey.test.ts::run signed application'}})

        unsuccessful = build(False)
        witnessed(unsuccessful)
        unsuccessful.finish()
        artifact = unsuccessful.out.parent / '.swift-application'
        self.assertFalse(artifact.exists())
        no_journey = build(False)
        witnessed(no_journey)
        no_journey.data['cases'].clear()
        no_journey.data['result'] = 'diagnostic-only'
        no_journey.finish()
        self.assertFalse(artifact.exists())
        original = build(False)
        witnessed(original)
        original.data['result'] = 'diagnostic-only'
        original.finish()
        self.assertEqual(artifact.stat().st_mode & 0o777, 0o400)

        service.write_text('second candidate service')
        for mode in ('focus', 'pr', 'milestone'):
            restored = build(True, mode=mode)
            self.assertNotEqual(restored.data['candidate'], original.data['candidate'])
            self.assertEqual(restored.data['swift_application']['source'], original.out.name)
        build(False, mode='focus', fresh=True)
        build(False, mode='pr', fresh=True)
        for name in ('tools', 'sdk_build', 'env', 'export'):
            build(False, environment={**inputs, name: 'changed'})
        for path in (source, compiler_entry, rules):
            before = path.read_bytes()
            path.write_bytes(before + b' ')
            with self.assertRaisesRegex(ValueError, 'Swift application inputs changed during run'):
                signed_swift.unchanged(restored, {})
            build(False)
            path.write_bytes(before)
        for path in (header, compatibility, builtin, linker, runtime, framework):
            old_times = path.stat()
            path.write_text('two')
            os.utime(path, ns=(old_times.st_atime_ns, old_times.st_mtime_ns))
            with self.assertRaisesRegex(ValueError, 'Swift application inputs changed during run'):
                signed_swift.unchanged(restored, {})
            build(False)
            path.write_text('one')
        build(True)
        rpaths.append(str(self.root / 'toolchain'))
        unverified = build(False)
        self.assertNotIn('key', unverified.data['swift_application'])
        rpaths.pop()
        with patch.object(signed_swift, 'selected_toolchain', side_effect=ValueError('unknown compiler')):
            unverified = build(False)
        self.assertNotIn('key', unverified.data['swift_application'])
        mode = source.stat().st_mode & 0o777
        source.chmod(mode ^ 0o100)
        build(False)
        source.chmod(mode)

        result = original.out / 'result.json'
        before = result.read_bytes()
        result.write_bytes(before + b' ')
        build(False)
        result.write_bytes(before)
        artifact.chmod(0o600)
        build(False)
        original_artifact = artifact.read_bytes()
        artifact.write_bytes(b'invalid cache envelope\n')
        artifact.chmod(0o400)
        build(False)
        artifact.chmod(0o600)
        artifact.write_bytes(original_artifact)
        with artifact.open('r+b') as file:
            file.seek(-1, 2)
            file.write(b'!')
        artifact.chmod(0o400)
        recovered = build(False, mode='pr')
        witnessed(recovered)
        recovered.data.update(result='pr-passed', cache={'hit': False})
        sealed_results = []
        with patch.object(gate.reuse, 'publish', side_effect=lambda directory, data: sealed_results.append(
                (directory / 'result.json').read_bytes())), \
                patch.object(signed_swift, 'publish', side_effect=OSError('artifact unavailable')):
            recovered.finish()
        self.assertEqual(sealed_results, [(recovered.out / 'result.json').read_bytes()])

    def test_worker_isolation(self):
        from itertools import chain, repeat
        from gate_lib import BUN, workers
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            run = gate.Run(self.root, 'pr')
        files = []
        for index in range(8):
            name = f'unit{index}.test.ts'
            files.append(name)
            self.write('runtime/v5/tests/' + name, """
import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {writeFileSync} from 'node:fs';
test('isolated', async () => {
  const env = process.env;
  const dbName = env.OMP_M30_DIR ? 'same.db' : import.meta.file + '.db';
  const db = new Database(env.OMP_BOT_HOME + '/' + dbName);
  db.run('create table unique_table(id integer)');
  const server = Bun.serve({hostname:'127.0.0.1', port:0, fetch: () => new Response('ok')});
  try {
    writeFileSync(import.meta.path + '.json', JSON.stringify([env.HOME, env.TMPDIR,
      env.OMP_BOT_HOME, env.XDG_CACHE_HOME, env.BUN_INSTALL_CACHE_DIR, env.OMP_M30_DIR, server.port]));
    expect(await (await fetch(server.url)).text()).toBe('ok');
  } finally { server.stop(true); db.close(); }
});
""")
        env = dict(isolated_environment(self.root), OMP_M30_RUN='sample')
        measure_workers = sys.platform == 'darwin'
        with patch.object(workers.os, 'cpu_count', return_value=8):
            evidence, count = workers.bun_cases(run, env, files, measure_workers=measure_workers)
        self.assertEqual(count, len(files))
        self.assertEqual(run.data['jobs'], 8)
        self.assertEqual(len(list(run.out.glob('bun-*.xml'))), len(files))
        if measure_workers:
            self.assertEqual(len(list(run.out.glob('bun-*.time'))), len(files))
            for row in run.data['workers']:
                self.assertGreater(row['resources']['rss_kib'], 0)
                self.assertGreaterEqual(row['resources']['cpu_seconds'], 0)
        self.assertCountEqual(evidence, [name + '::isolated' for name in files])
        records = [json.loads((self.root / 'runtime/v5/tests' / (name + '.json')).read_text()) for name in files]
        for column in list(zip(*records))[:-1]:
            self.assertEqual(len(set(column)), len(files))
        self.assertTrue(all(row[-1] > 0 for row in records))

        prior = dict(run.data, bun=BUN, workers=[
            dict(row, suites={name: float(files.index(Path(name).name) + 1) for name in row['suites']})
            for row in run.data['workers']
        ])
        (run.out / 'result.json').write_text(json.dumps(prior))
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            weighted = gate.Run(self.root, 'pr')
        weighted.data['bun'] = BUN
        self.write('runtime/v5/extra/extra.test.ts',
                   "import {test,expect} from 'bun:test';test('extra',()=>expect(true).toBe(true))")
        actual, assertions = workers.bun_cases(weighted, isolated_environment(weighted.out), jobs=3)
        self.assertEqual(assertions, len(files) + 1)
        self.assertEqual(weighted.data['jobs'], min(3, os.cpu_count() or 1))
        self.assertCountEqual(actual, [*evidence, 'extra.test.ts::extra'])
        self.assertEqual(weighted.data['schedule']['history'], [run.out.name])
        self.assertEqual(weighted.data['schedule']['timed_files'], len(files))
        self.assertEqual(len(list(weighted.out.glob('bun-*.xml'))), 6)
        plan = {name: cases.Case('run', 'L1', name) for name in evidence}
        with self.assertRaisesRegex(ValueError, 'extra'):
            cases.verify(plan, actual)

        subset = files[-4:]
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            selected = gate.Run(self.root, 'dev')
        selected.data['bun'] = BUN
        with patch.object(workers.os, 'cpu_count', return_value=8):
            actual, assertions = workers.bun_cases(selected, isolated_environment(selected.out), subset)
        self.assertEqual(assertions, 4)
        self.assertEqual(selected.data['jobs'], 4)
        self.assertCountEqual(actual, [name + '::isolated' for name in subset])
        self.assertEqual(selected.data['schedule']['timed_files'], 4)
        self.assertEqual(selected.data['schedule']['order'], [4, 3, 2, 1])
        self.assertEqual(len(list(selected.out.glob('bun-*.xml'))), 4)

        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            failed = gate.Run(self.root, 'pr')
        self.write('runtime/v5/tests/' + files[0], """
import {expect, test} from 'bun:test';
test('bad', () => expect(1).toBe(0));
test('still observed', () => expect(1).toBe(1));
test.skip('skip', () => expect(1).toBe(1));
""")
        with patch.object(workers.os, 'cpu_count', return_value=2), self.assertRaisesRegex(ValueError, 'Bun'):
            workers.bun_cases(failed, isolated_environment(failed.out), files, jobs=3, measure_workers=measure_workers)
        self.assertEqual(failed.data['jobs'], 3)
        groups = failed.data['workers']
        self.assertEqual(len(groups), len(files))
        self.assertEqual(sum(row['result'] == 'passed' for row in groups), len(groups) - 1)
        failed_row = next(row for row in failed.data['workers'] if row['result'] == 'failed')
        self.assertIn('bad', (failed.out / f"bun-{failed_row['index']}.log").read_text())
        self.assertEqual(failed_row['failed_cases'], [files[0] + '::bad'])
        self.assertEqual(failed_row['reported'], dict(passed=1, failed=1, skipped=1))
        if measure_workers:
            self.assertGreater(failed_row['resources']['rss_kib'], 0)

        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root / 'runs')}):
            expired = gate.Run(self.root, 'pr')
        with patch.object(workers, 'time') as clock, patch.object(workers.os, 'cpu_count', return_value=2):
            clock.monotonic.side_effect = chain([0], repeat(2 * gate.GROUP_TIMEOUT))
            with self.assertRaisesRegex(ValueError, 'Bun deadline expired'):
                workers.bun_cases(expired, isolated_environment(expired.out), files, timeout=gate.GROUP_TIMEOUT)
        self.assertFalse(list(expired.out.glob('bun-*.log')))

    def test_reuse_receipt(self):
        from gate_lib import reuse
        plan = {'A': cases.Case('actual', 'L1', 'unit.test.ts::ok'),
                'B': cases.Case('python', 'L1', 'test_gate.py::guard')}
        xml = self.write('first/bun-1.xml', '<testsuite><testcase file="unit.test.ts" name="ok" assertions="1"/></testsuite>')
        log = self.write('first/run.log', 'PASS test_gate.py::guard\n')
        self.write('first/bun-1.log', 'completed')
        types = self.write('first/types.log', 'compiled')
        data = dict(mode='pr', result='pr-passed', run_id='first', candidate={'source_sha256': 'a'},
                    case_scope={}, environment={}, m3_0={'pairs': [], 'compared': {}, 'registered_settings': {'count': 1}},
                    seconds=1, assertions=1, python_passed=1, bun_passed=1,
                    window_sha256='a'*64, desktop_sha256='b'*64, cases=cases.verify(plan, [c.ref for c in plan.values()]),
                    workers=[dict(result='passed')], stages=[dict(name=name, result='passed') for name in (
                        'static', 'pinned SDK, Bun and Swift', 'gate unit tests', 'SDK settings registry',
                        'TypeScript', 'Swift offscreen fixture', 'Swift IPC and Bun functional tests',
                        'case evidence', 'same candidate')])
        key = reuse.key(data, sorted(plan), True)
        data['selection'] = dict(full=True, ids=sorted(plan))
        data['cache'] = dict(key=key, hit=False)
        app = self.write('first/catboy.app/program', 'original')
        data['bundle_sha256'] = gate.milestone.fingerprint(app.parent)
        def publish(**changes):
            record = dict(data, **changes)
            self.write('first/result.json', json.dumps(record))
            reuse.publish(xml.parent, record)
        def get():
            return reuse.read(self.root, key, plan, True)
        publish()
        self.assertEqual(get()['run_id'], 'first')
        with patch.dict(os.environ, {'OMP_GATE_OUTPUT': str(self.root)}):
            run = gate.Run(self.root, 'pr')
        run.out = xml.parent
        run.data = dict(data)
        run.fixture_bytes = [b'window', b'desktop']
        run.start -= 1
        fixture_cache = self.root / '.swift-fixtures-cold'
        fixture_cache.mkdir()
        run.finish()
        self.assertIn('离屏 Swift 缓存未更新', (run.out / 'progress.md').read_text())
        self.assertEqual(get()['run_id'], 'first')
        for path in (xml, log, types, app, xml.parent / 'result.json'):
            original = path.read_bytes()
            path.write_bytes(original + b' ')
            with self.assertRaises(ValueError):
                get()
            path.write_bytes(original)
        for change in (dict(result='failed'), dict(mode='dev'), dict(mode='focus', result='diagnostic-only'),
                       dict(skip_bench=True), dict(cases={}),
                       dict(environment={'different': True}), dict(bun_passed=2), dict(selection={'full': False}),
                       dict(stages=data['stages'][1:]), dict(window_sha256='')):
            with self.assertRaises((ValueError, KeyError)):
                publish(**change)
                get()
        publish()
        xml.unlink()
        with self.assertRaises((ValueError, OSError)):
            get()

        xml.write_text('<testsuite><testcase file="unit.test.ts" name="ok" assertions="1"/></testsuite>')
        key = reuse.key(data, sorted(plan), False)
        without_swift = {k: v for k, v in data.items() if k not in ('window_sha256', 'desktop_sha256')}
        without_swift.update(mode='dev', result='dev-passed', swift_required=False,
                             selection=dict(full=False, ids=sorted(plan)), cache=dict(key=key, hit=False))
        without_swift['stages'] = [dict(name=name, result='passed') for name in (
            'static', 'pinned SDK, Bun and Swift', 'gate unit tests', 'SDK settings registry', 'TypeScript',
            'Swift fixture dependencies', 'Bun functional tests', 'case evidence', 'same candidate')]
        self.write('first/result.json', json.dumps(without_swift))
        graph = self.write('first/swift-dependencies.log', 'false\n')
        reuse.publish(xml.parent, without_swift)
        self.assertEqual(reuse.read(self.root, key, plan, False)['bun_passed'], 1)
        graph.write_text('true\n')
        reuse.publish(xml.parent, without_swift)
        with self.assertRaisesRegex(ValueError, 'wrong Swift dependency evidence'):
            reuse.read(self.root, key, plan, False)
        for change in (dict(swift_required=True), dict(selection=dict(full=True, ids=sorted(plan)))):
            with self.assertRaises(ValueError):
                reuse.publish(xml.parent, dict(without_swift, **change))

    def test_progress_summary(self):
        from gate_lib import progress
        case = cases.Case('observe', 'L1', 'unit.test.ts::actual')
        actual = cases.verify({'M1': case}, [case.ref])
        attempt = '20261231-012345-012345abcd'
        other = '20261231-012346-012345abcd'
        historical = dict(run_id=attempt, cache=dict(key='same', hit=False),
                          workers=[dict(failed_cases=[case.ref, 'other.test.ts::fail'])])
        self.write(attempt + '/result.json', json.dumps(historical))
        self.write(other + '/result.json', json.dumps(dict(historical, run_id=other, cache=dict(key='different'))))
        present = dict(mode='dev', result='dev-passed', seconds=2, selection=dict(ids=['M1'], omitted=4),
                       cache=dict(key='same', hit=False, reexecutions=1), cases=actual)
        summary = progress.metrics(self.root, present, [attempt, other])
        self.assertEqual((summary['executed'], summary['reused'], summary['unselected']), (1, 0, 4))
        self.assertEqual(summary['intermittent'], {case.ref: [attempt]})
        cached = dict(present, cache=dict(key='same', hit=True, source=attempt))
        summary = progress.metrics(self.root, cached, [attempt, other])
        self.assertEqual((summary['executed'], summary['reused'], summary['intermittent']), (0, 1, {}))
        summary = progress.metrics(self.root, present, [other])
        self.assertFalse(summary['intermittent'])
        progress.write(self.root, dict(present, run_id='current', progress=summary,
                                       pending=['macOS L3.5a', 'macOS L3.5b']))
        self.assertIn('macOS L3.5a', (self.root / 'progress.md').read_text(encoding='utf-8'))
        failed = dict(present, run_id='failed', result='failed', cases={}, workers=[
            dict(passed=2), dict(reported=dict(passed=1, failed=1, skipped=1)),
        ])
        summary = progress.metrics(self.root, failed)
        self.assertEqual((summary['executed'], summary['unconfirmed']), (0, 1))
        self.assertEqual(summary['bun_reported'], dict(passed=3, failed=1, skipped=1))
        progress.write(self.root, dict(failed, progress=summary))
        self.assertIn('原始 Bun JUnit 报告通过 3 项、失败 1 项、跳过 1 项。',
                      (self.root / 'progress.md').read_text(encoding='utf-8'))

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
        self.assertEqual(cases.scope(self.root, 'HEAD', mapped, development=True)['ids'], ['M51.1-01'])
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
        self.write('docs/acceptance/m2.md', 'report')
        report = candidate(self.root)
        self.assertNotEqual(before, report)
        self.assertEqual(milestone.build_inputs(before), milestone.build_inputs(report))
        for name in ('docs/testing.md', 'docs/ui-signed/A/index.html', 'docs/ui-signed/A/picker.js',
                     'docs/ui-signed/A/picker.css', 'ui-reference/A/preview.webp'):
            with self.subTest(reference=name):
                self.write(name, 'first')
                original = milestone.build_inputs(candidate(self.root))
                self.write(name, 'changed')
                self.assertNotEqual(original, milestone.build_inputs(candidate(self.root)))
        self.write('docs/manual-acceptance/m51.md', 'spec')
        updated = candidate(self.root)
        self.assertNotEqual(before['spec_sha256'], updated['spec_sha256'])
        self.write('clients/swift/protocol.swift', 'struct Command {}')
        self.assertNotEqual(updated['source_sha256'], candidate(self.root)['source_sha256'])
        with self.assertRaisesRegex(ValueError, 'candidate changed'):
            gate.result_scope('pr', before, updated, verified=True)

    def test_run_scope(self):
        tree, export = self.root / 'tree', self.root / 'export'
        for name in deps.SDK_INPUTS:
            self.write('tree/' + name, name)
            self.write('export/' + name, name)
        deps.compare_entries(tree, export)
        for name in ('cli.ts', 'main.ts', 'modes/controllers/input-controller.ts', 'session/agent-session.ts'):
            item = 'packages/coding-agent/src/' + name
            with self.subTest(entry=name):
                self.write('export/' + item, 'different')
                with self.assertRaisesRegex(ValueError, 'SDK export differs'):
                    deps.compare_entries(tree, export)
                (export / item).unlink()
                (export / item).symlink_to(tree / item)
                with self.assertRaisesRegex(ValueError, 'SDK export differs'):
                    deps.compare_entries(tree, export)
                (export / item).unlink()
                self.write('export/' + item, item)
        manifest = 'packages/coding-agent/src/export/html/viewer.generated.json'
        for value in (None, '{}'):
            if value:
                self.write(manifest, value)
            with self.assertRaisesRegex(ValueError, 'viewer.generated.json'):
                deps.viewer_manifest(self.root)
        from gate_lib import file_hash
        asset = self.write('packages/coding-agent/export-assets/viewer.js', 'fixture')
        name = f'export-viewer-{file_hash(asset)}.js'
        self.write(manifest, json.dumps(dict(file=name, size=asset.stat().st_size)))
        with self.assertRaisesRegex(ValueError, 'viewer asset'):
            deps.viewer_manifest(self.root)
        asset.rename(asset.with_name(name))
        self.assertEqual(deps.viewer_manifest(self.root), file_hash(self.root / manifest))
        with patch('shutil.which', return_value=None), self.assertRaisesRegex(ValueError, 'bun'):
            gate.validate_dependencies(self.root, '')
        with patch('shutil.which', return_value='bin'), self.assertRaisesRegex(ValueError, 'V5_SDK_ROOT'):
            gate.validate_dependencies(self.root, '')
        with self.assertRaisesRegex(ValueError, 'missing functional'):
            gate.result_scope('pr', {}, {})
        from contextlib import redirect_stderr
        from io import StringIO
        from gate_lib import impact
        plan = {k: cases.Case(k, 'L1', ref) for k, ref in [
            ('A', 'first.test.ts::one'), ('B', 'first.test.ts::two'),
            ('C', 'other.test.ts::three'), ('D', 'test_gate.py::four')]}
        for flags in (['--focus'], ['--focus', '--fresh'],
                      ['--focus', '--dev', '--cases', 'A'], ['--pr', '--no-full'],
                      ['--milestone', '--no-full'], ['--pr', '--allow-full'],
                      ['--dev', '--allow-full', '--no-full'],
                      ['--pr', '--jobs', '0'], ['--fast', '--jobs', '8'], ['--fast', '--measure-workers'],
                      ['--milestone', '--review', 'review.json', '--fresh']):
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                gate.arguments(flags)
        self.assertEqual(gate.arguments(['--pr', '--jobs', '8']).jobs, 8)
        args = gate.arguments(['--focus', '--cases', 'A', '--fresh'])
        self.assertTrue(args.fresh)
        data = {'case_scope': {'ids': list(plan), 'reduced': []}}
        focused = impact.coverage(args, data, plan, {'scripts/gate.py'}, set(), True)
        self.assertEqual(set(focused), {'A', 'B'})
        self.assertEqual(data['selection']['omitted'], 2)
        self.assertFalse(data['selection']['full'])
        for wrong in (['first.test.ts::one'], ['first.test.ts::one'] * 2):
            with self.assertRaises(ValueError):
                cases.verify(focused, wrong)
        with self.assertRaisesRegex(ValueError, 'functional'):
            impact.coverage(gate.arguments(['--focus', '--cases', 'missing']), data, plan, set(), set(), False)
        for flags in ([], ['--no-full'], ['--fresh']):
            with self.assertRaisesRegex(ValueError, 'full'):
                impact.coverage(gate.arguments(['--dev', *flags]), data, plan, {'unknown'}, set(), True)
            self.assertTrue(data['selection']['full'])
            self.assertEqual(set(data['selection']['ids']), set(plan))
        for flags in (['--dev', '--allow-full'], ['--pr'], ['--milestone', '--m5']):
            self.assertEqual(impact.coverage(gate.arguments(flags), data, plan, {'unknown'}, set(), True), plan)
        review = gate.arguments(['--milestone', '--m5', '--review', str(self.root / 'review.json')])
        with patch.dict(os.environ, OMP_GATE_OUTPUT=str(self.root / 'gate')):
            run = gate.Run(self.root, review.mode)
        run.data.update(m3_0={}, candidate={}, case_scope={}, selection={'full': True})
        try:
            with patch.object(gate, 'validate_dependencies', return_value={}), \
                 patch.object(gate.reuse, 'environment', return_value={'bun': gate.BUN, 'swift': 'Swift fixture'}):
                with self.assertRaisesRegex(ValueError, 'matching functional receipt'):
                    gate.run_pr(run, {}, str(self.root), plan, review)
            self.assertEqual(run.data['failure'], 'functional receipt')
        finally:
            if hasattr(run, 'lock'):
                run.lock.close()
        gate.reuse.pointer(run.out.parent, run.data['cache']['key']).touch()
        original = dict(upstream={}, bun_passed=1, swift_required=True, swift_fixtures={'key': 'original'})
        try:
            with patch.object(gate, 'validate_dependencies', return_value={}), \
                 patch.object(gate.reuse, 'environment', return_value={'bun': gate.BUN, 'swift': 'Swift fixture'}), \
                 patch.object(gate.reuse, 'read', return_value=original), \
                 patch.object(gate.swift_build, 'key', return_value='changed'), \
                 patch.object(gate.milestone, 'application') as application:
                with self.assertRaisesRegex(ValueError, 'different Swift fixture inputs'):
                    gate.run_pr(run, {}, str(self.root), plan, review)
            application.assert_not_called()
        finally:
            run.lock.close()
        self.assertEqual(gate.result_scope('focus', {}, {}, verified=True), 'diagnostic-only')
        with self.assertRaisesRegex(ValueError, 'missing functional'):
            gate.result_scope('focus', {}, {})
        self.assertEqual(gate.result_scope('fast', {}, {}), 'static-only')
        self.assertEqual(gate.result_scope('pr', {}, {}, verified=True), 'pr-passed')
        self.assertEqual(gate.result_scope('milestone', {}, {}, verified=True), 'incomplete')


class Evidence(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        print(f'PASS test_gate.py::{test._testMethodName}', flush=True)


def parallel():
    suites = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    names = [t.id().removeprefix('__main__.') for suite in suites for t in suite]
    slots = min(3, os.cpu_count() or 1, len(names))
    with tempfile.TemporaryDirectory() as directory, ThreadPoolExecutor(max_workers=slots) as pool:
        root = Path(directory).resolve()

        def check(index):
            profile = root / str(index)
            profile.mkdir(mode=0o700)
            command = [sys.executable, '-I', '-B', '-X', 'utf8', __file__, *names[index::slots]]
            return subprocess.run(command, env=isolated_environment(profile)).returncode

        codes = list(pool.map(check, range(slots)))
    return int(any(codes))


if __name__ == '__main__':
    if sys.argv[1:] == ['--parallel']:
        raise SystemExit(parallel())
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Evidence, verbosity=0))
