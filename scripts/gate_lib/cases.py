"""Map live specifications to independent assertions, separate from retained requirements."""
from __future__ import annotations

import ast
from collections import Counter
from pathlib import Path
import re
from typing import NamedTuple
from xml.etree import ElementTree

from . import git
from .deps_checks import is_production_code, require

SELF_TEST = 'macos::package-self-test'
SPECS = re.compile(r'docs/manual-acceptance/m(\d+)\.md')
RETAINED = {'1', '2', '3', '4'}
ROW = re.compile(r'^\| (M(\d+)\.(\d+)-\d+[a-z]?) \| (.+?) \| ([^|]+) \| (.+?) \|$')


class Case(NamedTuple):
    behavior: str
    layer: str
    ref: str


def parse(path: str, source: str) -> dict[str, Case]:
    milestone = SPECS.fullmatch(path)[1]
    section = ''
    cases = {}
    for line in source.splitlines():
        if line.startswith('## '):
            section = line.split(' ')[1]
        if not line.startswith('| M'):
            continue
        row = ROW.fullmatch(line)
        require(row and row[2] == milestone and row[1].split('-')[0] == section,
                f'{path}: invalid case or section: {line[:24]}')
        key, _, _, behavior, layer, ref = row.groups()
        require(key not in cases and behavior.strip(), f'{key}: empty or duplicate')
        require(layer in ('L1', 'L2', 'L2.5', 'L3'), f'{key}: missing runner for {layer}')
        require(re.fullmatch(r'`[^`]+::[^`]+`', ref), f'{key}: one exact test required')
        cases[key] = Case(behavior, layer, ref.strip('`'))
    require(cases, f'{path}: empty specification')
    return cases


def catalog(root: Path, files: set[str]) -> dict[str, str]:
    entries = {}

    def record(name, layer):
        require(name not in entries, f'duplicate test: {name}')
        entries[name] = layer

    for path in sorted(files):
        if path.startswith('runtime/') and path.endswith('.test.ts'):
            source = (root / path).read_text(encoding='utf-8')
            source = re.sub(r'/\*[\s\S]*?\*/|(?m:^\s*//.*$)', '', source)
            headers = list(re.finditer(r'(?m)^\s*(?:it|test)(?:\.\w+)?\s*\(', source))
            require(headers, f'{path}: no test declarations')
            for i, header in enumerate(headers):
                end = headers[i+1].start() if i+1 < len(headers) else len(source)
                block = source[header.start():end]
                name = re.match(r"""\s*(?:it|test)\s*\(\s*["']([^"'\n]+)["']\s*,""", block)
                require(name and re.search(r'\bexpect\s*\(', block), f'{path}: skipped or empty test')
                layer = 'L2.5' if path.endswith('.journey.test.ts') else 'L2' if path.endswith('.ui.test.ts') else 'L1'
                record(f'{Path(path).name}::{name[1]}', layer)
        elif path == 'scripts/gate_lib/milestone.py':
            record(SELF_TEST, 'L3')
        elif path == 'scripts/test_gate.py':
            tree = ast.parse((root / path).read_text(encoding='utf-8'))
            for fn in ast.walk(tree):
                if isinstance(fn, ast.FunctionDef) and fn.name.startswith('test_'):
                    require(not fn.decorator_list and any(
                        isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                        and node.func.attr.startswith('assert') for node in ast.walk(fn)
                    ), f'{fn.name}: skipped or empty test')
                    record(f'test_gate.py::{fn.name}', 'L1')
    return entries


def bind(cases: dict[str, Case], entries: dict[str, str]):
    owners = set()
    for key, case in cases.items():
        require(case.ref not in owners, f'{key}: duplicate binding {case.ref}')
        require(entries.get(case.ref) == case.layer, f'{key}: missing or wrong layer: {case.ref}')
        owners.add(case.ref)
    require(owners == set(entries), f'unbound tests: {sorted(set(entries) - owners)}')


def spec_index(source: str, cases: dict[str, Case]):
    layers = {}
    for key, case in cases.items():
        layers.setdefault(key.split('.')[0], set()).add(case.layer)
    rows = re.findall(r'^\| \[M(\d+)\]\(m\1\.md\) \| [^|]+ \| ([^|]+) \|$', source, re.M)
    listed = [('M' + number, set(re.findall(r'\bL\d+(?:\.\d+)?\b', cell)))
              for number, cell in rows if number not in RETAINED]
    require(len(listed) == len(dict(listed)), 'duplicate live specification in index')
    actual = dict(listed)
    mismatch = sorted(key for key in layers.keys() | actual.keys() if layers.get(key) != actual.get(key))
    require(not mismatch, f'manual-acceptance/README.md: missing or wrong layers for {mismatch}')


def plan(root: Path, files: set[str]) -> dict[str, Case]:
    cases = {}
    for path in sorted(files):
        match = SPECS.fullmatch(path)
        if match and match[1] not in RETAINED:
            current = parse(path, (root / path).read_text(encoding='utf-8'))
            require(not cases.keys() & current.keys(), 'duplicate specification')
            cases.update(current)
    require(cases, 'no live cases')
    spec_index((root / 'docs/manual-acceptance/README.md').read_text(encoding='utf-8'), cases)
    bind(cases, catalog(root, files))
    return cases


def migration_reason(root: Path, base: str, archived: dict[str, str]) -> str:
    """Only reference the reviewed migration when the complete baseline survives as requirements."""
    if len(archived) != 82:
        return ''
    text = (root / 'docs/proposals/5.0/reuse.md').read_text(encoding='utf-8')
    if f'迁移基线 `{base}`' not in text:
        return ''
    expected = {}
    for group in RETAINED:
        source = (root / f'docs/manual-acceptance/m{group}.md').read_text(encoding='utf-8')
        for key, level in re.findall(r'^\| (M\d\.\d+-\d+[a-z]?) \| .+? \| ([^|]+) \|$', source, re.M):
            if level != 'L4-ONLY':
                expected[key] = set(level.split(' + '))
    if archived.keys() != expected.keys() or not all(
            set(level.split(' + ')) <= expected[k] for k, level in archived.items()):
        return ''
    reason = re.search(r'^迁移理由\s+(.+)$', text, re.M)
    return reason[1] if reason else ''


def scope(root: Path, base: str, cases: dict[str, Case], ids: str = '',
          no_behavior: str = '', reduction: str = '', *, development=False) -> dict:
    base = git(root, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}')
    changed = set(git(root, 'diff', '--no-renames', '--name-only', '-z', base, '--').split('\0'))
    changed.update(git(root, 'ls-files', '-z', '--others', '--exclude-standard').split('\0'))
    product = sorted(p for p in changed if is_production_code(p) or p in {
        'package.json', 'bun.lock', 'vendor/oh-my-pi', '.gitmodules',
    } or p.startswith(('assets/', 'crates/')) or (p.startswith(('runtime/', 'clients/'))
                                                 and p.endswith(('package.json', 'tsconfig.json'))))
    selected = {s.strip() for s in ids.split(',')} if ids else set()
    require(not selected - cases.keys(), f'unknown or non-executable cases: {sorted(selected - cases.keys())}')
    for reason in (no_behavior, reduction):
        require(not reason or reason.strip().lower() not in {'', '-', 'todo', 'tbd', 'n/a', '无', '待补'},
                'explain the change instead of a placeholder')
    reduced = set()
    archive = {}
    for name in sorted(changed):
        match = SPECS.fullmatch(name)
        if not match:
            continue
        previous = git(root, 'show', f'{base}:{name}') if git(root, 'ls-tree', '--name-only', base, '--', name) else ''
        if match[1] in RETAINED:
            if '自动化用例 ID' in previous:
                archive.update({row[1]: row[5] for line in previous.splitlines()
                                if (row := ROW.fullmatch(line)) and row[5] != 'L4-ONLY'})
            continue
        old = parse(name, previous) if previous else {}
        reduced.update(k for k, row in old.items() if k not in cases or cases[k].layer != row.layer)
        selected.update(k for k, row in cases.items() if k.startswith(f'M{match[1]}.') and row != old.get(k))
    reason = migration_reason(root, base, archive)
    if not reason:
        reduced.update(archive)
    require(not reduced or reduction.strip(), f'{len(reduced)} retired bindings or layers: give --case-reason')
    if development and product and not selected and not no_behavior:
        # Exploratory coverage cannot satisfy the explicit delivery scope.
        from .impact import select
        functional = {k: row for k, row in cases.items() if row.layer != 'L3'}
        auto, _ = select(functional, changed - {''}, (), set())
        selected.update(auto)
    require(not product or no_behavior.strip() or any('.test.ts::' in cases[k].ref for k in selected),
            'product changes require executable behavior cases or --no-behavior REASON')
    return dict(base=base, product=product, ids=sorted(selected), no_behavior=no_behavior,
                reduced=sorted(reduced), reason=reduction, migrated=sorted(archive) if reason else [],
                migration_reason=reason)


def bun_results(path: Path) -> tuple[list[str], int]:
    try:
        xml = ElementTree.parse(path)
    except ElementTree.ParseError as exc:
        raise ValueError(f'invalid Bun JUnit: {exc}') from exc
    root = xml.getroot()
    require(root.tag in ('testsuites', 'testsuite'), 'unexpected Bun JUnit root')
    failures = ('error', 'failure', 'skipped')

    def totals(node, tests, assertions):
        for key, expected in (('tests', tests), ('assertions', assertions), ('skipped', 0),
                              ('errors', 0), ('failures', 0)):
            require(int(node.get(key, expected)) == expected, f'inconsistent Bun JUnit {key}')
        require(not any(node.find(tag) is not None for tag in failures), 'failed Bun JUnit suite')

    passed = []
    assertions = 0
    for suite in root.findall('testsuite') if root.tag == 'testsuites' else [root]:
        tests = suite.findall('testcase')
        count = 0
        for node in tests:
            observed = int(node.get('assertions', '0'))
            require(observed > 0 and not any(node.find(tag) is not None for tag in failures),
                    f"failed, skipped or empty test: {node.get('name')}")
            require(not suite.get('file') or suite.get('file') == node.get('file'), 'wrong Bun JUnit test file')
            passed.append(f"{Path(node.attrib['file']).name}::{node.attrib['name']}")
            count += observed
        totals(suite, len(tests), count)
        assertions += count
    require(passed and len(passed) == sum(1 for _ in root.iter('testcase')), 'missing or misplaced Bun JUnit tests')
    totals(root, len(passed), assertions)
    return passed, assertions


def verify(cases: dict[str, Case], tests: list[str]) -> dict:
    actual = Counter(tests)
    expected = Counter(case.ref for case in cases.values())
    require(actual == expected and all(v == 1 for v in actual.values()),
            f'wrong evidence: missing {list(expected-actual)[:4]}, extra {list(actual-expected)[:4]}')
    return {k: {'layer': c.layer, 'passed': c.ref} for k, c in cases.items()}
