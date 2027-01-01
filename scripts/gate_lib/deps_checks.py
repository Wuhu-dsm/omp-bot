"""Static boundaries of the v5 source tree and the pinned upstream export."""
from __future__ import annotations

import json
from pathlib import Path
import posixpath
import re

from . import BUN, REVISION, SDK, VERSION, file_hash, git

ADAPTER = '@omp-bot/omp-adapter'
ADAPTER_DIR = 'runtime/omp-adapter'
V5 = 'runtime/v5'
WORKSPACES = {ADAPTER_DIR, V5}
SOURCES = ('.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.tsx', '.jsx', '.swift')
RETIRED = ('crates/', 'runtime/omp-worker/', 'runtime/omp-compat/', 'scripts/pack/',
           'scripts/bench/', 'docs/proposals/pi-roam/', '.agents/skills/omp-bot-ui-qa/e2e/')
RETIRED_FILES = {'Cargo.toml', 'Cargo.lock', 'scripts/setup.py', 'scripts/bench_4_0.py',
                 'scripts/gate_lib/rust_strip.py'}
BANNED = re.compile(r'(?i)\b(?:runRpcMode|electron|tauri|wry|cef|gen:rpc)\b|(?:ui-reference|ui-signed)[/\\]')
OLD = re.compile(r'omp-(?:compat|worker)|package_portable|scripts/pack|smoke:worker|cargo (?:run|build|test)')
IMPORT = re.compile(r"""(?:\bfrom\s*|\b(?:require|import)\s*\(?\s*)["']([^"'\r\n]+)["']""")


def require(ok, message: str):
    if not ok:
        raise ValueError(message)


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding='utf-8'))


def workspaces(root: Path):
    root_pkg = load(root / 'package.json')
    require(root_pkg.get('packageManager') == f'bun@{BUN}', 'pin Bun in the root manifest')
    names = root_pkg['workspaces']
    require(set(names) == WORKSPACES and len(names) == len(WORKSPACES), 'unexpected workspace')
    lock_text = (root / 'bun.lock').read_text(encoding='utf-8')
    require(not re.search(r'@oh-my-pi/|@link:|omp-(compat|worker)', lock_text), 'legacy link in bun.lock')
    lock = json.loads(re.sub(r',(\s*[\]}])', r'\1', lock_text))
    require(set(lock['workspaces']) == WORKSPACES | {''}, 'unexpected locked workspace')
    for path in ['', *names]:
        pkg = load(root / path / 'package.json')
        entry = lock['workspaces'][path]
        require(not OLD.search(json.dumps(pkg)) and not BANNED.search(json.dumps(pkg)),
                f'{path}/package.json: legacy command or dependency')
        for key in ('name', 'version', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'):
            require(pkg.get(key) == entry.get(key), f'{path}: lock differs for {key}')
        if path:
            require(lock['packages'][pkg['name']] == [f"{pkg['name']}@workspace:{path}"],
                    f'{path}: invalid workspace resolution')
        for key in ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'):
            for name, version in pkg.get(key, {}).items():
                require(not name.startswith('@oh-my-pi/') and not version.startswith(('link:', 'file:')),
                        f'{path}: SDK imports belong in the adapter')
                if version == 'workspace:*':
                    require(path == V5 and name == ADAPTER, f'{path}: invalid internal dependency')
                else:
                    require(lock['packages'][name][0] == f'{name}@{version}', f'{path}: pin {name} exactly')
    v5 = load(root / V5 / 'package.json')
    require(v5['engines']['bun'] == BUN and v5['dependencies'][ADAPTER] == 'workspace:*',
            'misaligned Bun or adapter')
    for name in ('check:types', 'test'):
        require(root_pkg['scripts'][name] == f'bun --no-env-file --cwd=runtime/v5 run {name}',
                f'root {name} must target v5')
        require(v5['scripts'][name].startswith('bun --no-env-file '), f'{name} must disable .env')
    require(v5['scripts']['check:types'] == 'bun --no-env-file --bun tsc -p tsconfig.json',
            'unexpected TypeScript check')
    require(re.fullmatch(r'bun --no-env-file test --timeout [1-9]\d*', v5['scripts']['test']),
            'expected functional tests only')
    require('**/*.ts' in load(root / V5 / 'tsconfig.json')['include'], 'incomplete v5 typecheck')
    require('../omp-adapter/src/**/*.ts' in load(root / V5 / 'tsconfig.json')['include'],
            'adapter not typechecked')
    exports = load(root / ADAPTER_DIR / 'package.json')['exports']
    require(exports == {'.': './src/index.ts', './history': './src/history.ts',
                        './transcript': './src/transcript.ts'}, 'unreviewed adapter exports')


def is_production_code(path: str) -> bool:
    return (path.startswith(('runtime/', 'clients/')) and '/tests/' not in path.lower()
            and path.endswith(SOURCES))


def native_typography(path: str, source: str):
    shared = 'clients/swift/UI/shell/Appearance/DesktopTypography.swift'
    require(not re.search(r'Songti|TsangerJinKai|Ioskeley[- ]?Mono|Geist-(?:Regular|SemiBold)|'
                          r'\.(?:bold|fontWeight)\s*\(|\.(?:font|chatFont)\s*\(\s*\d|'
                          r'\bText\s*\([^\n]*\)\s*\.font\s*\(\s*\.system\b|'
                          r'\.font\s*\(\s*\.custom\b|\bFont\s*\(\s*NSFont\s*\(\s*name:', source),
            f'{path}: bypasses shared typography roles')
    if path != shared:
        require(not re.search(r'\.(?:system|monospacedSystem)Font\s*\(|\bNSFont\s*\(\s*descriptor:', source),
                f'{path}: system typography belongs in {shared}')
        if path != 'clients/swift/UI/rich/MathText.swift':
            require(not re.search(r'\bNSFont\s*\(\s*name:', source), f'{path}: hard-coded typography')


def desktop_surfaces(path: str, source: str):
    require(not re.search(r'\b(?:NSGlassEffectView|GlassSurface|clearGlass)\b|\.glassEffect\s*\(|'
                          r'\.(?:ultraThin|thin|regular|thick|ultraThick)Material\b|'
                          r'\bMaterial\.(?:ultraThin|thin|regular|thick|ultraThick)\b', source),
            f'{path}: use opaque desktop surfaces')
    if re.search(r'\bNSVisualEffectView\b', source):
        require(path == 'clients/swift/UI/shell/Appearance/DesktopSurface.swift'
                and re.search(r'\brole\s*==\s*\.menu\s*&&\s*\w+\.allowsMenuBlur\b', source)
                and re.search(r'\bmaterial\s*=\s*\.menu\b', source)
                and not re.search(r'\bmaterial\s*=(?!=)(?!\s*\.menu\b)', source),
                f'{path}: only the shared menu surface supports optional blur')
    for view in re.finditer(r'\b(?:struct|class)\s+(\w*(?:Card|Panel|Drawer)(?:View)?)\s*(?:<[^{}]+>)?\s*:\s*'
                            r'(?:View|NSView|Plane)\b.*?(?=^\}|\Z)', source, re.M | re.S):
        require(re.search(r'\b(?:Panel|DesktopHost|DesktopSurface|DesktopInset)\s*\(', view[0]),
                f'{path}: {view[1]} must share a desktop surface')


def import_boundaries(path: str, source: str):
    def reject(condition, reason):
        require(not condition, f'{path}: {reason}')

    reject(BANNED.search(source) or OLD.search(source), 'forbidden dependency or prototype')
    reject(re.search(r'@oh-my-pi/|packages/coding-agent|runtime-init\.ts|vendor/oh-my-pi', source)
           and path not in (ADAPTER_DIR + '/src/index.ts', V5 + '/profile.ts'), 'direct SDK access')
    reject(re.search(r'bun:sqlite|node:sqlite|\bproduct\.db\b', source)
           and path not in (V5 + '/profile.ts', V5 + '/server/ledger.ts', V5 + '/server/migration.ts'), 'product storage boundary')
    if path.startswith('clients/'):
        reject(re.search(r'(?i)\b(?:sqlite3?|OmpAdapter)\b|\.jsonl\b|runner\.(sock|token)|'
                         r'@omp-bot/|vendor/|runtime/', source), 'client must use public IPC')
        if re.search(r'\bimport\s+(?:SwiftUI|AppKit|WinUI)\b', source):
            reject(not path.startswith('clients/swift/UI/'), 'visible module missing from Swift UI tree')
        if path.startswith('clients/swift/UI/') and path.endswith('.swift'):
            swift = re.sub(r'/\*.*?\*/|//[^\n]*', '', source, flags=re.S)
            native_typography(path, swift)
            desktop_surfaces(path, swift)
        if re.search(r'WKWebView|WebView2', source):
            reject(not path.startswith('clients/swift/UI/webview/'), 'system preview only')
        reject(re.search(r'AddHostObjectToScript|WebMessageReceived|PostWebMessageAs|'
                         r'SetVirtualHostNameToFolderMapping|WKScriptMessageHandler', source),
               'preview host bridge')
    if path.startswith(ADAPTER_DIR + '/'):
        reject(re.search(r'(?:@omp-bot/v5|runtime/v5|clients/)', source), 'reverse dependency')
        if path != ADAPTER_DIR + '/src/index.ts':
            readonly = re.sub(
                r"""import\s*\{\s*(?:(?:constants|lstatSync|lstat|open(?:Sync)?|closeSync|realpath|readdir|type \w+)[,\s]*)+\}"""
                r"""\s*from\s*['"]node:fs(?:/promises)?['"]""", "", source,
            )
            reject(re.search(r"""['"](?:node:)?fs(?:/promises)?['"]""", readonly), 'read adapter filesystem imports')
            reject(re.search(r'\b(?:writeFile|appendFile|truncate|rm|unlink|rename|mkdir|write)(?:Sync)?\s*\('
                             r'|\bopen(?:Sync)?\s*\([^,]+,\s*(?!\s*constants\.O_RDONLY\b)|\bO_(?:WRONLY|RDWR|CREAT|TRUNC)\b',
                             source), 'read adapter cannot write')
    reject(re.search(r'\b(?:import|require)\s*\(\s*(?![\s"\'])', source)
           and path != ADAPTER_DIR + '/src/index.ts', 'nonliteral import outside SDK adapter')
    for spec in IMPORT.findall(source):
        dest = posixpath.normpath(posixpath.join(posixpath.dirname(path), spec)) if spec.startswith('.') else spec
        reject('/tests/' in dest or dest.startswith('tests/'), 'product imports tests')
        reject(spec.startswith('@oh-my-pi/'), 'load SDK only from pinned export')
        if spec.startswith(ADAPTER) or dest.startswith(ADAPTER_DIR + '/'):
            if path.startswith(ADAPTER_DIR + '/'):
                reject(path != ADAPTER_DIR + '/src/index.ts' and
                       (dest.removesuffix('.ts').endswith('/index') or spec == ADAPTER),
                       'read adapter imports execution')
            elif spec not in (ADAPTER + '/history', ADAPTER + '/transcript'):
                reject(not (path == V5 + '/runner/main.ts' and spec == ADAPTER), 'SDK execution outside Runner')
        for directory in ('runner/', 'server/'):
            prefix = V5 + '/' + directory
            reject(dest.startswith(prefix) and not path.startswith(prefix), 'cross-process import')
        if spec.startswith('.'):
            reject(path.startswith(ADAPTER_DIR + '/') and not dest.startswith(ADAPTER_DIR + '/'),
                   'adapter dependency escapes package')
            reject(path.startswith(V5 + '/') and not dest.startswith(V5 + '/'), 'use package exports')


def repository_rules(path: str, source: str = '') -> list[str]:
    if path.startswith('ui-reference/'):
        return []
    require(not path.startswith(RETIRED) and path not in RETIRED_FILES, f'retired path: {path}')
    require(not path.startswith('experiments/') and not path.endswith(('.patch', '.diff')),
            f'unexpected experiment or patch: {path}')
    name = Path(path).name
    if path.startswith('scripts/') and path.count('/') == 1:
        require(name in ('gate.py', 'test_gate.py'), f'new top-level script: {path}')
    if path.endswith(('.py', '.sh', '.ps1', '.ts', '.js', '.mts', '.mjs')):
        require('/' in path and not name.startswith(('prove_', 'check_', 'verify_')), f'stray script: {path}')
    if path.startswith(('runtime/', 'clients/')):
        require(not path.endswith(('.rs', '/Cargo.toml')), f'retired product toolchain: {path}')
    if path.startswith('runtime/'):
        require(path.startswith((V5 + '/', ADAPTER_DIR + '/')), f'unregistered workspace: {path}')
    if is_production_code(path):
        import_boundaries(path, source)
        lines = len(source.splitlines())
        require(lines <= 800, f'{path}: {lines} production lines exceed 800')
        if lines > 500:
            return [f'{path}: {lines} production lines exceed 500']
    return []


def check_pin(gitlink: str, ledger: str, config: str):
    require(gitlink.split() == ['160000', REVISION, '0', SDK], 'upstream gitlink changed')
    require(REVISION in ledger and VERSION in ledger, 'update upstream ledger')
    require('url = https://github.com/can1357/oh-my-pi.git' in config, 'upstream URL changed')


def upstream_source(root: Path) -> Path | None:
    source = root / SDK
    if not (source / '.git').exists():
        # A linked worktree need not duplicate or initialize the registered submodule.
        source = (root / git(root, 'rev-parse', '--git-common-dir')).resolve().parent / SDK
    return source if (source / '.git').exists() else None


def viewer_manifest(export: Path) -> str:
    # The SDK imports this generated JSON eagerly, even for a plain text message.
    package = export.resolve() / 'packages/coding-agent'
    path = package / 'src/export/html/viewer.generated.json'
    error = 'missing or invalid viewer.generated.json: run the pinned SDK prepare step in its export'
    require(path.is_file() and path.resolve() == path, error)
    try:
        data = load(path)
    except ValueError as exc:
        raise ValueError(error) from exc
    require(isinstance(data, dict) and isinstance(data.get('file'), str)
            and re.fullmatch(r'export-viewer-[a-f0-9]{64}\.js', data['file']), error)
    asset = package / 'export-assets' / data['file']
    require(asset.is_file() and asset.resolve() == asset and asset.stat().st_size == data.get('size')
            and data['file'] == f'export-viewer-{file_hash(asset)}.js', 'missing or changed SDK viewer asset')
    return file_hash(path)


# The comparison starts from a real CLI in the export, independently of the adapter.
SDK_INPUTS = (
    'Cargo.lock', 'bun.lock', 'bunfig.toml', 'packages/coding-agent/package.json',
    'packages/catalog/src/compat/rules/classes/kimi.kdl', 'packages/ai/src/providers/anthropic.ts',
    'packages/ai/src/providers/anthropic-wire.ts',
    *('packages/coding-agent/src/' + name for name in (
        'index.ts', 'modes/runtime-init.ts', 'cli.ts', 'main.ts', 'modes/controllers/input-controller.ts',
        'sdk.ts', 'session/agent-session.ts', 'session/date-cwd-reminder.ts', 'system-prompt.ts',
        'secrets/provider-stream.ts', 'secrets/obfuscator.ts',
        'prompts/system/project-prompt.md', 'prompts/system/date-cwd-reminder.md',
    )),
)


def compare_entries(source: Path, export: Path):
    export = export.resolve()
    for item in SDK_INPUTS:
        entry = export / item
        require(entry.is_file() and entry.resolve() == entry and file_hash(source / item) == file_hash(entry),
                f'SDK export differs: {item}')


def upstream(root: Path, export: Path | None = None) -> dict:
    check_pin(git(root, 'ls-files', '--stage', '--', SDK),
              (root / 'docs/fork-ledger.md').read_text(encoding='utf-8'),
              (root / '.gitmodules').read_text(encoding='utf-8'))
    source = upstream_source(root)
    if source is None:
        require(export is None, 'PR requires the pinned local submodule')
        return {'revision': REVISION, 'checkout': 'not initialized'}
    require(git(source, 'rev-parse', 'HEAD') == REVISION and not git(source, 'status', '--porcelain'),
            'upstream must be clean at pinned revision')
    require(load(source / 'packages/coding-agent/package.json')['version'] == VERSION, 'SDK version differs')
    result = {'revision': REVISION, 'checkout': 'clean'}
    if export is not None:
        require(export.resolve() != source.resolve(), 'use an isolated SDK export for PR')
        compare_entries(source, export)
        native = export / 'packages/natives/native'
        addons = {p.name: file_hash(p) for p in native.glob('pi_natives.*.node')}
        require(addons and (export / 'node_modules').is_dir(), 'build pinned SDK first in V5_SDK_ROOT')
        result.update(native=addons, viewer_sha256=viewer_manifest(export))
    return result
