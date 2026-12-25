"""Crate boundary, dependency ban, WebView2 isolation, and anti-bloat checks."""
from __future__ import annotations

from collections import deque
import json
from pathlib import Path
import posixpath
import re
import tomllib

from .rust_strip import collapse_concats, strip_comments, strip_rust_cfg_test

ALLOWED_TOP_SCRIPTS = {'gate.py', 'test_gate.py', 'bench_4_0.py', 'setup.py'}
STRAY_PREFIXES = ('prove_', 'check_', 'verify_', 'gate')
STRAY_SUFFIXES = ('.py', '.mts', '.sh', '.ps1')
CRATE_DIRS = ('crates/supervisor', 'crates/protocol', 'crates/app')

BANNED_WEB_CRATES = {
    'wry', 'webview2-com', 'webview2-sys', 'webkit2gtk',
    'tauri-runtime-wry', 'cef', 'tauri', 'libcef', 'electron',
}
BANNED_NET_ASYNC_CRATES = {'reqwest', 'hyper', 'ureq', 'tungstenite', 'tokio-tungstenite', 'tokio'}
BANNED_SQLITE_CRATES = {'rusqlite', 'sqlx', 'libsqlite3', 'libsqlite3-sys', 'winsqlite3'}

WEBVIEW_MODULE = 'crates/app/src/webview.rs'
WEBVIEW_MARKERS = ('embeddedbrowserwebview.dll', 'createwebviewenvironmentwithoptionsinternal')
FORBIDDEN_WEBVIEW_APIS = (
    'AddHostObjectToScript', 'add_WebMessageReceived', 'PostWebMessageAsJson',
    'PostWebMessageAsString', 'SetVirtualHostNameToFolderMapping', 'webview2loader.dll',
)
FORBIDDEN_SLOT_RE = re.compile(
    r'\b(?:slot|register_event|unregister_event)\s*\([^,)]+,\s*(?:34|35|36|37|49|50)\b'
)
SUPERVISOR_FORBIDDEN_IMPORTS = re.compile(
    r'\b(?:use|extern\s+crate)\s+(?:rune(?:_[A-Za-z0-9_]+)?|procwatch)\b|\b(?:rune(?:_[A-Za-z0-9_]+)?|procwatch)::'
)
APP_PROTO_FORBIDDEN_SQLITE = re.compile(r'\b(?:rusqlite|sqlx|libsqlite3(?:_sys)?|winsqlite3)\b', re.I)
CODE_EXTS = ('.rs', '.toml', '.json', '.py', '.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
NATIVE_SCAN_EXTS = ('.rs', '.c', '.cc', '.cpp', '.h', '.hpp', '.ps1', '.cs')
UI_REF_PATTERN = re.compile(r'\bui-reference[/\\]|(?<![\w-])(?:out[/\\]+)?prototypes[/\\]+')
RUN_RPC_MODE = re.compile(
    r'\b(?:import|export)\s*(?:type\s+)?\{[^}]*\brunRpcMode\b'
    r'|\b(?:import|export)\b[^;\n]*\brunRpcMode\b|\brunRpcMode\s*\('
)
CROSS_CRATE_PATH_ATTR = re.compile(r'#\s*\[\s*path\s*=\s*"([^"]*[/\\]src[/\\][^"]*)"\s*\]')
DEP_SECTIONS = ('dependencies', 'dev-dependencies', 'build-dependencies')
PKG_DEP_SECTIONS = ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides')

MAX_PROD_LINES = 800
WARN_PROD_LINES = 500


def is_rust_test_file(path: str) -> bool:
    name = Path(path).name
    return name in ('tests.rs', 'parity.rs') or name.endswith('_tests.rs') or '/tests/' in path


def is_production_code(path: str) -> bool:
    if path.startswith('vendor/') or not path.endswith(('.rs', '.py', '.ts', '.tsx', '.ps1')):
        return False
    if '/tests/' in path or path.endswith('.test.ts'):
        return False
    name = Path(path).name
    return name not in ('tests.rs', 'parity.rs') and not name.endswith('_tests.rs') and not name.startswith('test_')


def _is_rune_or_procwatch(name: str) -> bool:
    return name == 'rune' or name.startswith('rune-') or name == 'procwatch'


def _is_sqlite_crate(name: str) -> bool:
    return name in BANNED_SQLITE_CRATES or name.startswith('libsqlite3')


def _iter_cargo_deps(manifest: dict):
    tables = [manifest, manifest.get('workspace', {}), *manifest.get('target', {}).values()]
    for table in tables:
        if not isinstance(table, dict):
            continue
        for sec in DEP_SECTIONS:
            deps = table.get(sec, {})
            if not isinstance(deps, dict):
                continue
            for name, dep in deps.items():
                crate = (dep.get('package', name) if isinstance(dep, dict) else name).lower()
                yield sec, crate


def _check_code_file(root: Path, path: str, low: str) -> list[str]:
    errors: list[str] = []
    text = (root / path).read_text(encoding='utf-8-sig')
    code = collapse_concats(strip_comments(path, text))
    if UI_REF_PATTERN.search(code):
        errors.append(f'{path}: code must not reference ui-reference/ or prototypes/')
    if RUN_RPC_MODE.search(code):
        errors.append(f'{path}: forbidden runRpcMode import or call')
    if low.startswith('crates/') and low.endswith('.rs'):
        low_code = code.lower()
        for api in FORBIDDEN_WEBVIEW_APIS:
            if api.lower() in low_code:
                errors.append(f'{path}: forbidden WebView2 API {api}')
        if slot := FORBIDDEN_SLOT_RE.search(code):
            errors.append(f'{path}: forbidden WebView2 COM slot {slot[0]}')
        crate_root = '/'.join(path.split('/')[:2]) + '/'
        for m in CROSS_CRATE_PATH_ATTR.finditer(code):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(path), m[1].replace('\\', '/')))
            if not target.startswith(crate_root):
                errors.append(f'{path}: cross-crate #[path] escapes {crate_root} ({target})')
        if not is_rust_test_file(path):
            prod = collapse_concats(strip_rust_cfg_test(text))
            if low.startswith('crates/supervisor/src/'):
                if m := SUPERVISOR_FORBIDDEN_IMPORTS.search(prod):
                    errors.append(f'{path}: crates/supervisor must remain Rune/procwatch-free ({m[0].strip()})')
            if low.startswith(('crates/app/src/', 'crates/protocol/src/')):
                if m := APP_PROTO_FORBIDDEN_SQLITE.search(prod):
                    errors.append(f'{path}: SQLite/winsqlite3 is allowed only in crates/supervisor ({m[0]})')
    return errors


def _check_cargo_toml(root: Path, path: str) -> list[str]:
    errors: list[str] = []
    manifest = tomllib.loads((root / path).read_text(encoding='utf-8-sig'))
    for sec, crate in _iter_cargo_deps(manifest):
        if crate in BANNED_WEB_CRATES:
            errors.append(f'{path}: forbidden web crate {crate} ({sec})')
        if crate in BANNED_NET_ASYNC_CRATES:
            errors.append(f'{path}: forbidden network/async crate {crate} ({sec})')
        if path == 'crates/supervisor/Cargo.toml' and _is_rune_or_procwatch(crate):
            errors.append(f'{path}: crates/supervisor must not depend on {crate} ({sec})')
        if path in ('crates/app/Cargo.toml', 'crates/protocol/Cargo.toml') and _is_sqlite_crate(crate):
            errors.append(f'{path}: {path} must not depend on SQLite crate {crate} ({sec})')
    return errors


def _parse_lock_dep(raw: object) -> tuple[str, str | None]:
    parts = str(raw).split()
    name = parts[0].lower()
    ver = parts[1] if len(parts) > 1 and not parts[1].startswith('(') else None
    return name, ver


def _walk_lock_deps(
    root_pkg: str,
    by_name_ver: dict[tuple[str, str], list[tuple[str, str | None]]],
    by_name: dict[str, list[tuple[str, str | None]]],
):
    queue: deque[tuple[str, str | None, str]] = deque([(root_pkg, None, root_pkg)])
    visited: set[tuple[str, str | None]] = {(root_pkg, None)}
    while queue:
        cur_name, cur_ver, chain = queue.popleft()
        if cur_ver is not None and (cur_name, cur_ver) in by_name_ver:
            edges = by_name_ver[(cur_name, cur_ver)]
        else:
            edges = by_name.get(cur_name, [])
        for dep_name, dep_ver in edges:
            yield dep_name, chain
            key = (dep_name, dep_ver)
            if key not in visited:
                visited.add(key)
                queue.append((dep_name, dep_ver, f'{chain} -> {dep_name}'))


def _check_cargo_lock(root: Path, path: str) -> list[str]:
    errors: list[str] = []
    lock = tomllib.loads((root / path).read_text(encoding='utf-8-sig'))
    by_name_ver: dict[tuple[str, str], list[tuple[str, str | None]]] = {}
    by_name: dict[str, list[tuple[str, str | None]]] = {}
    for pkg in lock.get('package', []):
        crate = pkg.get('name', '').lower()
        ver = str(pkg.get('version', ''))
        if crate in BANNED_WEB_CRATES:
            errors.append(f'{path}: lockfile contains forbidden web crate {crate}')
        if crate in BANNED_NET_ASYNC_CRATES:
            errors.append(f'{path}: lockfile contains forbidden network/async crate {crate}')
        if _is_sqlite_crate(crate):
            errors.append(f'{path}: lockfile contains forbidden SQLite crate {crate}')
        deps = [_parse_lock_dep(d) for d in pkg.get('dependencies', [])]
        if ver:
            by_name_ver[(crate, ver)] = deps
        by_name.setdefault(crate, []).extend(deps)

    seen_sup: set[str] = set()
    for dep_name, chain in _walk_lock_deps('omp-supervisor', by_name_ver, by_name):
        if _is_rune_or_procwatch(dep_name) and dep_name not in seen_sup:
            seen_sup.add(dep_name)
            errors.append(f'{path}: omp-supervisor must not depend on {dep_name} (chain: {chain} -> {dep_name})')

    for root_pkg in ('omp-app', 'omp-protocol'):
        seen_sql: set[str] = set()
        for dep_name, chain in _walk_lock_deps(root_pkg, by_name_ver, by_name):
            if _is_sqlite_crate(dep_name) and dep_name not in seen_sql:
                seen_sql.add(dep_name)
                errors.append(f'{path}: {root_pkg} must not depend on {dep_name} (chain: {chain} -> {dep_name})')
    return errors


def check_native_and_deps(root: Path, files: set[str]) -> list[str]:
    errors: list[str] = []
    for path in sorted(files):
        low = path.lower()
        if path.endswith('.patch'):
            errors.append(f'{path}: .patch files are forbidden; keep vendor/oh-my-pi strictly read-only')
        if low.startswith('experiments/'):
            errors.append(f'{path}: experiments/ directory is removed and forbidden')
        if (low.startswith('crates/') or low.startswith('runtime/')) and low.endswith(CODE_EXTS):
            errors.extend(_check_code_file(root, path, low))
        if low.endswith(NATIVE_SCAN_EXTS) and not low.startswith('vendor/') and path != WEBVIEW_MODULE:
            code = collapse_concats(strip_comments(path, (root / path).read_text(encoding='utf-8-sig'))).lower()
            if Path(path).name.lower() == 'webview.rs' or any(mk in code for mk in WEBVIEW_MARKERS):
                errors.append(f'{path}: WebView2 loading is allowed only in {WEBVIEW_MODULE}')
        if (path == 'package.json' or path.endswith('/package.json')) and not low.startswith('vendor/'):
            pkg = json.loads((root / path).read_text(encoding='utf-8-sig'))
            for sec in PKG_DEP_SECTIONS:
                deps = pkg.get(sec, {})
                if isinstance(deps, dict):
                    for dep_name in deps:
                        if dep_name.lower() in BANNED_WEB_CRATES:
                            errors.append(f'{path}: forbidden web dependency {dep_name} ({sec})')
        if (path == 'Cargo.toml' or path.endswith('/Cargo.toml')) and not low.startswith('vendor/'):
            errors.extend(_check_cargo_toml(root, path))
        if (path == 'Cargo.lock' or path.endswith('/Cargo.lock')) and not low.startswith('vendor/'):
            errors.extend(_check_cargo_lock(root, path))
    return errors


def check_anti_bloat(root: Path, files: set[str]) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    top_scripts = {Path(p).name for p in files if p.startswith('scripts/') and p.count('/') == 1}
    extra_scripts = sorted(top_scripts - ALLOWED_TOP_SCRIPTS)
    if extra_scripts:
        errors.append(f'scripts/: unexpected top-level scripts: {", ".join(extra_scripts)}')
    for path in sorted(files):
        fname = Path(path).name.lower()
        if path in ('scripts/gate.py', 'scripts/test_gate.py') or path.startswith('vendor/'):
            continue
        if fname.startswith(STRAY_PREFIXES) and fname.endswith(STRAY_SUFFIXES):
            errors.append(f'{path}: stray verification/gate script forbidden; use scripts/gate.py')
    for crate_dir in CRATE_DIRS:
        base = root / crate_dir
        if not base.is_dir():
            continue
        top_tests = [p.name for p in base.glob('tests/*.rs')]
        if top_tests:
            errors.append(f'{crate_dir}: consolidate tests/*.rs into tests/suite/main.rs ({", ".join(top_tests)})')
        suites = list(base.glob('tests/*/main.rs'))
        if len(suites) > 1:
            errors.append(f'{crate_dir}: found {len(suites)} integration test entries (max 1)')
    l3_count = sum(
        len(re.findall(r'\bfn\s+l3_[A-Za-z0-9_]+\s*\(', (root / p).read_text(encoding='utf-8-sig')))
        for p in sorted(files) if p.startswith('crates/') and p.endswith('.rs')
    )
    if l3_count > 3:
        errors.append(f'crates/: found {l3_count} `fn l3_*` smoke tests (hard cap <= 3)')
    for path in sorted(files):
        if not is_production_code(path):
            continue
        lines = len((root / path).read_text(encoding='utf-8-sig').splitlines())
        if lines > MAX_PROD_LINES:
            errors.append(f'{path}: production file has {lines} lines (hard cap {MAX_PROD_LINES}); split into submodules')
        elif lines > WARN_PROD_LINES:
            warnings.append(f'{path}: {lines} lines (> {WARN_PROD_LINES} line split warning)')
    return errors, warnings
