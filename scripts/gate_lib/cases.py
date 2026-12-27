"""Bind existing acceptance rows to their actual test runners. No second case catalog."""
from __future__ import annotations

import ast
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import subprocess
from typing import NamedTuple
from xml.etree import ElementTree

from .deps_checks import is_production_code
from .docs_checks import Case, _check_manual_spec
from .rust_strip import strip_c_comments, strip_rust_code


def check_scope(root: Path, base: str, cases: dict[str, Case], ids: str = '',
                no_behavior: str = '', reduction: str = '') -> dict:
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=root).decode()

    base = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').strip()
    paths = set(git('diff', '--no-renames', '--name-only', '-z', base, '--').split('\0'))
    paths.update(git('ls-files', '-z', '--others', '--exclude-standard').split('\0'))
    product = sorted(p for p in paths if p in {'Cargo.toml', 'Cargo.lock', 'package.json', 'bun.lock'} or (
        p.startswith(('crates/', 'runtime/', 'scripts/pack/')) and (
            is_production_code(p) or '/assets/' in p or p.endswith(('.wgsl', '/Cargo.toml', '/package.json'))
        )))
    selected = {k.strip() for k in ids.split(',')} if ids else set()
    if any(r and r.strip().lower() in {'', '-', 'todo', 'tbd', 'n/a', '无', '待补'} for r in (no_behavior, reduction)):
        raise ValueError('explain the change instead of a placeholder')
    unknown = selected - cases.keys()
    if unknown:
        raise ValueError(f'unknown Case IDs: {sorted(unknown)}')
    reduced = set()
    for path in sorted(paths):
        match = re.fullmatch(r'docs/manual-acceptance/m(\d+)\.md', path)
        if not match:
            continue
        old = {}
        if git('ls-tree', '--name-only', base, '--', path).strip():
            _check_manual_spec(path, git('show', f'{base}:{path}'), match[1], set(), old)
        for key, spec in old.items():
            if key not in cases or not set(spec.layers).issubset(cases[key].layers):
                reduced.add(key)
        selected.update(k for k, c in cases.items() if k.startswith(f'M{match[1]}.') and c != old.get(k))
    if reduced and not reduction.strip():
        raise ValueError(f'Case deleted or verification layers removed: {sorted(reduced)}. Give --case-reason')
    if product and not any(cases[k].refs for k in selected) and not no_behavior.strip():
        raise ValueError(f'{product[0]}: product change with no Case. Add a row, reuse --cases ID[,ID] '
                         'or explain a non-behavior change with --no-behavior')
    return dict(base=base, product=product, ids=sorted(selected), no_behavior=no_behavior,
                reduced=sorted(reduced), reason=reduction)


class Binding(NamedTuple):
    ref: str
    layer: str
    test: str
    point: str = ''


def _rust_tests(path: str, source: str):
    # Keep braces in strings/comments from leaking assertions from the following test.
    code = strip_rust_code(source, mask_strings=True)
    tests, helpers = [], set()
    for m in re.finditer(r'((?:#\[[^\]]+\]\s*)*)\bfn\s+(\w+)\s*\([^)]*\)[^{;]*\{', code):
        attrs, name = m.groups()
        if '#[test]' not in attrs and not name.startswith('assert_'):
            continue
        if '#[ignore' in attrs or '#[should_panic' in attrs:
            continue
        level = 1
        for brace in re.finditer('[{}]', code[m.end():]):
            level += 1 if brace[0] == '{' else -1
            if not level:
                break
        if level:
            continue
        body = code[m.end():m.end()+brace.start()]
        # Reject obvious no-ops. CR and counterexamples check the actual business expectation.
        body = re.sub(r'\b(?:assert_(?:eq|ne)!\s*\(|(?:case_eq|checkpoint)!\s*\(\s*\w+\s*,)'
                      r'\s*(\w+)\s*,\s*\1\s*[,)]', ' ', body)
        direct = re.search(r'\b(?:assert(?:_eq|_ne|_matches)?!|case_eq!|checkpoint!)\s*\(\s*(?!true\s*[,)])\S', body)
        if '#[test]' in attrs:
            tests.append((name, body, direct))
        elif direct:
            helpers.add(name)
    for name, body, direct in tests:
        if not direct and not helpers.intersection(re.findall(r'\b(assert_\w+)\s*\(', body)):
            continue
        layer = ('L3' if name.startswith('l3_') else 'L2.5' if name.startswith('l25_') else
                 'L2' if path.startswith('crates/app/tests/') else 'L1')
        points = re.findall(r'\b(?:case_eq|checkpoint)!\s*\(\s*(\w+)\s*,', body)
        yield name, layer, points


M1_POINTS = {
    "deny": ("assert_sentinel", "deny"),
    "allow_once": ("assert_sentinel", "allow"),
    "restore": ("assert_mtp_sql", "restore"),
    "resume_same": ("assert_mtp_sql", "reopen"),
    "new_after_restart": ("assert_mtp_sql", "new"),
}


M2_POINTS = {
    "streaming": 1, "documents": 1, "articles": 2, "pending": 3, "delivered": 5,
    "cancelled": 8, "injected": 8, "restarted": 8,
}


def flow_points(steps: list[dict]) -> list[str]:
    """Count only operations for which the probe actually fails on mismatch."""
    points = []
    for s in steps:
        if 'checkpoint' not in s:
            continue
        point, action = s['checkpoint'], s['action']
        if not isinstance(point, str) or not re.fullmatch(r'\w+', point) or point in points:
            raise ValueError(f'invalid/duplicate flow checkpoint {point!r}')
        if point in M1_POINTS:
            valid = (action, s.get('which', s.get('check'))) == M1_POINTS[point]
            if action == 'assert_sentinel':
                valid &= s.get('exists') is (point == 'allow_once')
        elif point in M2_POINTS:
            valid = action == 'assert_m2'
        elif action == 'inspect_find':
            valid = any(s.get(k) for k in ('key', 'text', 'label', 'role')) and (
                isinstance(s.get('expect_matched'), bool) or int(s.get('min_total', 0)) > 0 or
                (type(s.get('expect_total')) is int and s['expect_total'] >= 0))
        elif action == 'inspect_wait':
            valid = s.get('key') or s.get('text')
        else:
            valid = action == 'verify_clean_exit'
        if not valid:
            raise ValueError(f'{point} must follow its own assertion')
        points.append(point)
    return points


def _catalog(root: Path, files: set[str]):
    entries = defaultdict(list)
    for path in sorted(files):
        if path.startswith('crates/') and path.endswith('.rs'):
            source = (root / path).read_text(encoding='utf-8')
            if '#[test]' not in source:
                continue
            for test, layer, points in _rust_tests(path, source):
                entries[test].append((layer, points))
        elif path.startswith('runtime/') and path.endswith('.test.ts'):
            source = strip_c_comments((root / path).read_text(encoding='utf-8'))
            tests = list(re.finditer(r"""(?m)^\s*(?:it|test)\(\s*["']([^"'\n]+)["']\s*,""", source))
            for i, m in enumerate(tests):
                body = source[m.end():tests[i+1].start() if i+1 < len(tests) else None]
                points = re.findall(r'\bexpectApprovalResult\("(\w+)"\s*,', body)
                if points or re.search(r'\bexpect\(', body):
                    entries[f'{Path(path).name}::{m[1]}'].append(('L1', points))
        elif path == 'scripts/test_gate.py':
            for fn in ast.walk(ast.parse((root / path).read_text(encoding='utf-8'))):
                if isinstance(fn, ast.FunctionDef) and fn.name.startswith('test_') and any(
                    isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                    and n.func.attr.startswith('assert') for n in ast.walk(fn)
                ):
                    entries[f'test_gate.py::{fn.name}'].append(('L1', []))
        elif path.startswith('.agents/skills/omp-bot-ui-qa/e2e/') and path.endswith('.json'):
            flow = json.loads((root / path).read_text(encoding='utf-8-sig'))
            entries[Path(path).name].append(('L3.5a', flow_points(flow['steps'])))
        elif path == 'scripts/pack/package_portable.py':
            if re.search(r'(?m)^def verify_packaged_bundle\(', (root / path).read_text(encoding='utf-8')):
                entries['package_portable.py::verify_packaged_bundle'].append(('package', []))
    return entries


def bind(root: Path, files: set[str], cases: dict[str, Case]) -> dict[str, list[Binding]]:
    catalog = _catalog(root, files)
    plan, owners = {}, {}
    for key, spec in cases.items():
        if spec.layers == ('L4-ONLY',):
            continue
        if not spec.refs or len(set(spec.refs)) != len(spec.refs):
            raise ValueError(f'{key}: expected unique test IDs in backticks')
        targets = []
        for ref in spec.refs:
            name, sep, point = ref.rpartition('#') if '#' in ref and ref not in catalog else (ref, '', '')
            if ref in owners:
                raise ValueError(f'{key} and {owners[ref]} reuse {ref}. Bind distinct assertions with #point')
            owners[ref] = key
            if len(catalog[name]) != 1:
                raise ValueError(f'{key}: missing, ignored, empty or ambiguous test {name}')
            layer, points = catalog[name][0]
            if ('L2.5' if layer == 'package' else layer) not in spec.layers:
                raise ValueError(f'{key}: unexpected {layer} binding {ref}')
            if not sep and (points or layer == 'L3.5a'):
                raise ValueError(f'{key}: {ref} requires a specific #point')
            if sep and points.count(point) != 1:
                raise ValueError(f'{key}: missing/duplicate assertion {ref}')
            targets.append(Binding(ref, layer, name, point))
        missing = set(spec.layers) - {b.layer for b in targets} - {'L3.5b'}
        if any(b.layer == 'package' for b in targets):
            missing.discard('L2.5')
        if missing:
            raise ValueError(f'{key}: missing bindings for {sorted(missing)}')
        if 'L3.5b' in spec.layers:
            targets.append(Binding('L3.5b', 'L3.5b', ''))
        plan[key] = targets
    return plan


def bun_passes(path: Path) -> list[str]:
    try:
        report = ElementTree.parse(path)
    except ElementTree.ParseError as exc:
        raise ValueError(f'invalid Bun JUnit report: {exc}') from exc
    return [f"{Path(node.attrib['file']).name}::{node.attrib['name']}"
            for node in report.iter('testcase')
            if int(node.get('assertions', '0')) > 0 and
            not any(node.find(tag) is not None for tag in ('skipped', 'failure', 'error'))]


def verify(plan: dict[str, list[Binding]], tests: list[str], points: list[str],
           milestone: bool = False) -> dict:
    runs = Counter(t if '.test.ts::' in t or '.py::' in t else t.rsplit('::', 1)[-1] for t in tests)
    actual = Counter(points)
    results = {}
    for key, targets in plan.items():
        passed, pending = [], []
        for b in targets:
            if b.layer in ('L3.5a', 'L3.5b', 'package') or b.layer == 'L3' and not milestone:
                pending.append(b.ref)
                continue
            marker = b.test.split('::', 1)[0] + '#' + b.point if '.test.ts::' in b.test else b.ref
            if runs[b.test] != 1 or b.point and actual[marker] != 1:
                raise ValueError(f'{key}: expected one passing execution of {b.ref}')
            passed.append(b.ref)
        results[key] = dict(result='pending' if pending else 'passed', passed=passed, pending=pending)
    return results
