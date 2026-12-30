"""File-granularity development coverage. Delivery always takes the complete plan."""
from __future__ import annotations

from pathlib import Path
import re

from . import acceptance_report, file_hash, git, MILESTONES
from .cases import SPECS, RETAINED
from .deps_checks import load, require

REPORTS = {'docs/acceptance.md', *(acceptance_report(m) for m in MILESTONES)}
# These views use the common Swift window harness. Changes outside this small
# presentation surface (including service launch and approvals) fail closed.
VIEW = re.compile(r'clients/swift/UI/(?:shell/(?:Appearance/\w+|AppearanceDrawer|Controls|Panel|'
                  r'NavigationGlass|WindowHeading|Sidebar|SearchHeader)|composer/(?:Composer|ComposerBar|Editing)|'
                  r'transcript/(?:TranscriptDocument|TranscriptView)|rich/TranscriptMedia|status_bar/StatusBar)\.swift')
RISK = re.compile(r'(?i)\b(?:import|extension|protocol|public|open|rpc|connection|send|submit|'
                  r'credential|authorization|permission|approval|endpoint|server|sdk|session|socket|storage)\b')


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
        elif VIEW.fullmatch(path) or re.fullmatch(r'assets/desktop/(?:[\w/-]+\.(?:wgsl|webp)|theme-colors\.json)', path):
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
    if args.mode == 'dev' and not risky and not data['case_scope']['reduced']:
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
    return selected


def changes(run, args, files):
    """A fast snapshot may narrow exploratory work only, never a delivery."""
    base = run.data['case_scope']['base']
    if args.mode in ('pr', 'milestone'):
        return set(run.data['case_scope']['product']), set(), False
    if args.mode == 'fast':
        return
    changed = set(git(run.root, 'diff', '--no-renames', '--name-only', '-z', base, '--').split('\0'))
    changed.update(git(run.root, 'ls-files', '-z', '--others', '--exclude-standard').split('\0'))
    changed.discard('')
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
    risky = False
    for path in changed:
        if not VIEW.fullmatch(path):
            continue
        diff = git(run.root, 'diff', '--no-ext-diff', '--unified=0', base, '--', path)
        if not diff or any(RISK.search(line) for line in diff.splitlines() if line.startswith(('+', '-'))):
            risky = True
    return changed, changed - files, risky
