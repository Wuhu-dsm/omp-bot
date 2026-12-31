"""File-granularity development coverage. Delivery always takes the complete plan."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess

from . import acceptance_report, file_hash, git, MILESTONES
from .cases import SPECS, RETAINED
from .deps_checks import load, require

REPORTS = {'docs/acceptance.md', *(acceptance_report(m) for m in MILESTONES)}
VIEW = re.compile(r'clients/swift/UI/(?!approval/).+\.swift')
ASSET = re.compile(r'assets/desktop/(?:[\w/-]+\.(?:wgsl|webp)|theme-colors\.json)')
STACK = re.compile(r'(?:Lazy)?[HV]Stack')
AX = {'accessibilityAddTraits', 'accessibilityRemoveTraits'}
APPKIT_VIEWS = {'NSView', 'NSImageView', 'NSTextField', 'NSButton', 'NSHostingView'}
VIEW_CONSTRUCTORS = {'Text', 'Image', 'Button', 'Label', 'Color', 'Menu'}

LAYOUT = re.compile(
    r'(?:Lazy)?[HV]Stack\((?:alignment: \.[a-zA-Z]+, )?spacing: [0-9.]+\) \{|'
    r'(?:\.padding\((?:\.[a-zA-Z]+, )?[0-9.]+\)|\.lineSpacing\([0-9.]+\)|'
    r'\.frame\((?:(?:width|height|(?:min|max)(?:Width|Height)): [0-9.]+(?:, )?)+\))+|'
    r'[a-zA-Z]+\.place\([a-zA-Z0-9, +\-]+\)'
)
STATIC_SELECTION = re.compile(r'\.accessibility(?:Add|Remove)Traits\(\.isSelected\)')
DIRECTIVE = re.compile(r'#(?:if|elseif|else|endif|sourceLocation|line|column)\b')
NUMBER = re.compile(r'\b[0-9]+\b')
DECLARATION = re.compile(
    r'\b(?:func|var|let|class|struct|enum|protocol|typealias)\s+`?'
    r'(?:View|(?:Lazy)?[HV]Stack|NSView|NSImageView|NSTextField|NSButton|NSHostingView|'
    r'Text|Image|Button|Label|Color|Menu)\b|'
    r'(?:\(|,)\s*(?:\w+\s+)?(?:Text|Image|Button|Label|Color|Menu|(?:Lazy)?[HV]Stack)\s*:\s*|'
    r'\bfunc\s+`?(?:padding|lineSpacing|accessibilityAddTraits|accessibilityRemoveTraits)\b|'
    r'\bfunc\s+`?frame`?\s*\(\s*(?:width|height|minWidth|maxWidth|minHeight|maxHeight)\b'
)
PLACE = re.compile(r'\bfunc\s+`?place`?\s*\(')


def presentation_text(source):
    for line in source.splitlines():
        stripped = line.lstrip()
        if not STATIC_SELECTION.fullmatch(stripped):
            yield NUMBER.sub('#', line) if LAYOUT.fullmatch(stripped) else line


def swift_ast(source):
    # Parse changed files only. A toolchain without structured parse output cannot narrow the run.
    parsed = subprocess.run(['swiftc', '-frontend', '-swift-version', '6', '-dump-parse', '-dump-ast-format',
                             'json', '-'], input=source, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            timeout=10, check=True)
    return json.loads(parsed.stdout)


def view_members(declaration):
    members = declaration.get('members', ())
    immutable = {member['name']['base_name']['name'] for member in members if member.get('let')}
    return immutable & {
        entry['pattern'].get('name', {}).get('base_name', {}).get('name')
        for member in members for entry in member.get('pattern_entries', ())
        if entry.get('original_init', {}).get('fn', {}).get('name') in APPKIT_VIEWS
    }


def view_constructor(fn):
    while fn.get('_kind') == 'unresolved_dot_expr' and fn.get('base', {}).get('_kind') == 'call_expr':
        fn = fn['base']['fn']
    name = fn.get('name', '')
    return name in VIEW_CONSTRUCTORS or STACK.fullmatch(name) is not None


def presentation_ast(node, source, context='', members=frozenset(), *, normalize=True):
    if isinstance(node, list):
        return [presentation_ast(child, source, context, members, normalize=normalize) for child in node]
    if not isinstance(node, dict):
        return node
    kind = node.get('_kind')
    if kind == 'class_decl':
        members = view_members(node)
    if kind == 'func_decl':
        name = node.get('name', {}).get('base_name', {}).get('name')
        result = node.get('result', {})
        context = ('swiftui' if isinstance(result, dict) and result.get('_kind') == 'type_opaque_return'
                   and result.get('constraint', {}).get('id') == 'View' else '')
        if name == 'layout' and any(attr.get('_kind') == 'override_attr' for attr in node.get('attrs', ())):
            # A local declaration can shadow an AppKit property in the layout callback.
            context = 'appkit' if not any(re.search(rb'\b(?:let|var)\s+' + name.encode() + rb'\b',
                                                    source[node['range']['start']:node['range']['end']])
                                          for name in members if name) else ''
    elif kind == 'accessor_decl':
        start = node['range']['start']
        prefix = source[source.rfind(b'\n', 0, start) + 1:start]
        context = 'swiftui' if node.get('get') and re.search(rb'\bvar \w+: some View\s*$', prefix) else ''
    if kind in ('pattern_binding_decl', 'assign_expr', 'binary_expr', 'ternary_expr', 'closure_expr'):
        context = ''
    if kind in ('closure_expr', 'if_stmt', 'switch_stmt', 'for_each_stmt') and context == 'appkit':
        context = ''
    if normalize and kind == 'call_expr':
        fn = node.get('fn', {})
        field = fn.get('field')
        args = node.get('args', {}).get('args', ())
        swiftui = context == 'swiftui' and view_constructor(fn)
        if (swiftui and field in AX and len(args) == 1
                and args[0].get('expr', {}).get('_kind') == 'unresolved_member_expr'
                and args[0]['expr'].get('name') == 'isSelected'):
            return presentation_ast(fn['base'], source, context, members)
        appkit = (context == 'appkit' and field == 'place'
                  and fn.get('base', {}).get('name') in members)
        for arg in args:
            visual = appkit or (swiftui and (
                field in ('padding', 'frame', 'lineSpacing')
                or STACK.fullmatch(fn.get('name', '')) and arg.get('label') == 'spacing'))
            expr = arg.get('expr', {})
            if visual and expr.get('_kind') in ('integer_literal_expr', 'float_literal_expr'):
                expr['value'] = '#'
    return {
        key: (re.sub(r'@<stdin>:[0-9]+:[0-9]+$', '', child) if key == 'decl' and isinstance(child, str)
              else presentation_ast(child, source, '' if key in ('conditions', 'condition', 'subject') else context,
                                    members, normalize=normalize))
        for key, child in node.items() if key != 'range'
    }


def presentation(before: bytes, after: bytes, sources, changed_since_base) -> bool:
    old, new = before.decode(), after.decode()
    if old == new or DIRECTIVE.search(old) or DIRECTIVE.search(new):
        return False
    if tuple(presentation_text(old)) != tuple(presentation_text(new)):
        return False
    place = []
    for path, source in sources.items():
        raw = source.decode()
        if DECLARATION.search(raw):
            return False
        place.extend((path, raw) for _ in PLACE.finditer(raw))
    if '.place(' in old:
        if len(place) != 1:
            return False
        path, source = place[0]
        if path in changed_since_base or not re.search(r'(?m)^extension NSView \{\s+func place\(', source):
            return False
    try:
        left, right = swift_ast(before), swift_ast(after)
        has_ui_import = re.search(r'(?m)^import (?:AppKit|SwiftUI)\s*$', old)
        return bool(has_ui_import and
                    presentation_ast(left, before, normalize=False) != presentation_ast(right, after, normalize=False)
                    and presentation_ast(left, before) == presentation_ast(right, after))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        return False


def select(plan, changed, ids, removed):
    """Return entire files, never individual tests matched by a substring."""
    files = {k: c.ref.partition('::')[0] for k, c in plan.items()}
    wanted = {'test_gate.py'}
    ui = False
    if removed or set(ids) - plan.keys():
        return plan, 'removed or unclassified case'
    for path in sorted(changed):
        if path in REPORTS or path.startswith('docs/acceptance-assets/'):
            continue
        match = SPECS.fullmatch(path)
        if match and match[1] not in RETAINED:
            group = {name for k, name in files.items() if k.startswith(f'M{match[1]}.')}
            if not group or 'macos' in group:
                return plan, path
            wanted.update(group)
        elif VIEW.fullmatch(path) or ASSET.fullmatch(path):
            ui = True
        elif path.startswith('runtime/v5/tests/') and Path(path).name in files.values() and path.endswith('.test.ts'):
            wanted.add(Path(path).name)
        else:
            return plan, path
    wanted.update(files[k] for k in ids)
    if ui or any(f.endswith('.ui.test.ts') for f in wanted):
        # All components share themes, editing and window state. Keep every L2
        # and the public-window journey, even for a single changed visual.
        wanted.update(files[k] for k, c in plan.items() if c.layer == 'L2')
        wanted.add('shell.journey.test.ts')
        if not {'appearance.ui.test.ts', 'shell.ui.test.ts', 'shell.journey.test.ts'} <= set(files.values()):
            return plan, 'missing window coverage'
    selected = {k: c for k, c in plan.items() if files[k] in wanted}
    if not selected or (not changed and not ids):
        return plan, 'unknown scope'
    return selected, 'window and bindings' if ui else 'changed files and bindings'


def coverage(args, data, plan, changed, removed, risky):
    selected, reason = plan, 'complete regression'
    if args.mode == 'focus':
        ids = {key.strip() for key in args.cases.split(',')}
        require(ids <= plan.keys(), 'focus requires functional cases')
        files = {plan[k].ref.partition('::')[0] for k in ids}
        selected = {k: c for k, c in plan.items() if c.ref.partition('::')[0] in files}
        reason = 'diagnostic files only'
    elif args.mode == 'dev' and not risky and not data['case_scope']['reduced']:
        # A snapshot narrows auto-associated specs only. Explicit IDs always add coverage.
        ids = [s.strip() for s in args.cases.split(',')] if args.since and args.cases else []
        if not args.since:
            ids = data['case_scope']['ids']
        selected, reason = select(plan, changed, ids, removed)
    elif risky:
        reason = 'interface or shared behavior'
    require(selected, 'empty functional plan')
    data['selection'] = dict(full=selected == plan, ids=sorted(selected), reason=reason,
                             changed=sorted(changed), omitted=len(plan) - len(selected))
    print(f'[PLAN] {len(selected)}/{len(plan)} functional cases ({reason})', flush=True)
    if args.mode == 'dev' and not args.allow_full:
        require(selected != plan, 'full regression required, stopped before execution. '
                'Use --pr, --milestone, or explicitly allow it with --dev --allow-full')
    return selected


def remember_views(root, data):
    versions = data['view_sources'] = {}
    for name in data['case_scope']['product']:
        if VIEW.fullmatch(name) and name in data['snapshot']:
            source = (root / name).read_bytes()
            require(hashlib.sha256(source).hexdigest() == data['snapshot'][name][0], 'view changed during snapshot')
            versions[name] = source.decode()


def changes(run, args, files):
    """A fast snapshot may narrow exploratory work only, never a delivery."""
    base = run.data['case_scope']['base']
    if args.mode in ('focus', 'pr', 'milestone'):
        return set(run.data['case_scope']['product']), set(), False
    if args.mode == 'fast':
        return
    untracked = set(git(run.root, 'ls-files', '-z', '--others', '--exclude-standard').split('\0')) - {''}
    base_changes = set(git(run.root, 'diff', '--no-renames', '--name-only', '-z', base, '--').split('\0')) - {''}
    if args.since:
        require(Path(args.since).name == args.since and args.since not in ('.', '..'), 'invalid fast snapshot')
        path = run.out.parent / args.since / 'result.json'
        require(path.resolve() == path, 'linked snapshot')
        seal = path.parent / 'frozen.sha256'
        require(seal.resolve() == seal and seal.read_text() == file_hash(path), 'changed development snapshot')
        old = load(path)
        require(old['mode'] == 'fast' and old['result'] == 'static-only' and old['run_id'] == args.since and
                old['case_scope']['base'] == base and old['candidate']['head'] == run.data['candidate']['head']
                and old['candidate']['sdk'] == run.data['candidate']['sdk'], 'wrong development snapshot')
        manifest = run.data.pop('snapshot')
        previous = old['snapshot']
        run.data['development_snapshot'] = args.since
        changed = {p for p in manifest.keys() | previous.keys() if manifest.get(p) != previous.get(p)}
    else:
        changed = base_changes | untracked
    removed = changed - files
    views = sorted(path for path in changed - removed if VIEW.fullmatch(path))
    if not views:
        return changed, removed, False
    sources = {p: (run.root / p).read_bytes()
               for p in files if p.startswith('clients/swift/') and p.endswith('.swift')}
    for path in views:
        if path in untracked:
            return changed, removed, True
        entry = git(run.root, 'ls-tree', base, '--', path)
        mode = (run.root / path).stat().st_mode & 0o777
        if not entry.startswith('100755 blob ' if mode & 0o100 else '100644 blob '):
            return changed, removed, True
        original = subprocess.check_output(['git', 'cat-file', 'blob', f'{base}:{path}'], cwd=run.root)
        if args.since and previous.get(path) != [hashlib.sha256(original).hexdigest(), mode]:
            recorded = old.get('view_sources', {}).get(path)
            if not isinstance(recorded, str):
                return changed, removed, True
            original = recorded.encode()
            if previous.get(path) != [hashlib.sha256(original).hexdigest(), mode]:
                return changed, removed, True
        if not presentation(original, sources[path], sources, base_changes | untracked):
            return changed, removed, True
    return changed, removed, False
