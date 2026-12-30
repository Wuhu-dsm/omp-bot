"""Check the product inventory, migration, prototype sources and callable API."""
from __future__ import annotations

from collections import Counter
from graphlib import TopologicalSorter
from pathlib import Path
import posixpath
import re
import unicodedata
from urllib.parse import unquote

from . import MILESTONES, acceptance_report
from .deps_checks import require

PLAN = 'docs/proposals/5.0/'
SPECS = 'docs/manual-acceptance/'


def visible_markdown(text: str) -> str:
    hidden = r'<!--.*?(?:-->|\Z)|^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}\1[ \t]*$|\Z)'
    return re.sub(hidden, '…', text, flags=re.S | re.M)


def rows(text: str, prefix=''):
    return [[c.strip() for c in row.split('|')[1:-1]] for row in text.splitlines()
            if row.startswith('| ' + prefix) and row.endswith('|')]


def section(text: str, start: str, end: str) -> str:
    _, found, rest = text.partition(start)
    content, closed, _ = rest.partition(end)
    require(found and closed, f'missing section {start}')
    return content


def slug(title: str) -> str:
    return ''.join(c for c in title.lower().replace(' ', '-')
                   if c in '_-' or unicodedata.category(c)[0] in 'LMN')


def links(docs: dict[str, str], files: set[str]) -> int:
    headings = {p: {slug(t) for t in re.findall(r'^#+ (.+)$', text, re.M)} for p, text in docs.items()}
    count = 0
    for path, text in docs.items():
        for ref in re.findall(r'\[[^\]\n]*\]\(([^)\n]+)\)', text):
            if ref.startswith(('http://', 'https://', 'mailto:')):
                continue
            target, _, anchor = unquote(ref).partition('#')
            dest = posixpath.normpath(posixpath.join(posixpath.dirname(path), target)) if target else path
            require(dest in files, f'{path}: broken reference {ref}')
            if anchor and dest.endswith('.md'):
                require(anchor in headings.get(dest, set()), f'{path}: missing heading {ref}')
            count += 1
    return count


def prototypes(text: str, files: set[str]) -> dict:
    table = rows(section(text, '## 原型状态矩阵', '\n## '))[2:]
    allowed = {'Signed', 'TextDecisionOnly', 'Draft', 'Unprototyped'}
    mapping, seen, assets, m5 = {}, set(), set(), {}
    for name, status, dirs, refs in table:
        require(status in allowed and name not in seen, f'{name}: invalid prototype status or duplicate')
        seen.add(name)
        if match := re.fullmatch(r'M5\.([1-5])(?:–M5\.([1-5]))?', name):
            for part in range(int(match[1]), int(match[2] or match[1]) + 1):
                key = f'M5.{part}'
                require(key not in m5, f'{key}: duplicate M5 prototype')
                m5[key] = status
        prefixes = re.findall(r'`(clients/swift/UI/[\w/-]+)`', dirs)
        require(prefixes, f'{name}: missing Swift module')
        for prefix in prefixes:
            require(prefix not in mapping, f'duplicate module: {prefix}')
            mapping[prefix] = status
        sources = [p.split('?')[0] for p in re.findall(r'`((?:ui-reference|docs/ui-signed)/[^`]+)`', refs)]
        for p in sources:
            if p.startswith('docs/ui-signed/'):
                require(status == 'Signed' and p.endswith('.html'), f'{name}: only approved HTML belongs here')
            require(p in files and Path(p).suffix.lower() in {'.html', '.css', '.js', '.json', '.md', '.wgsl', '.svg'},
                    f'{name}: missing or invalid source {p}')
        if status == 'Signed':
            require(any(p.endswith('.html') and p != 'ui-reference/00-brand-shell/welcome/index.html'
                        for p in sources), f'{name}: signed prototype requires HTML')
        if status == 'TextDecisionOnly':
            require(any(p.endswith('.md') for p in sources), f'{name}: missing decision')
        assets.update(sources)
    for path in sorted(files):
        if not path.startswith('clients/swift/UI/') or not path.endswith('.swift'):
            continue
        matches = [p for p in mapping if path == p + '.swift' or path.startswith(p + '/')]
        require(matches and mapping[max(matches, key=len)] in {'Signed', 'TextDecisionOnly'},
                f'{path}: prototype missing or not approved')
    return dict(statuses=dict(Counter(r[1] for r in table)), sources=len(assets), m5=m5)


def contracts(source: str, router: str, doc: str) -> dict:
    methods = [r[0].strip('`') for r in rows(section(doc, '## v1 接口清单', 'Server 推送'), '`')]
    protocol = re.findall(r'request\("([\w.]+)"', source)
    routes = re.findall(r'case "([\w.]+)"', router)
    require(methods and len(methods) == len(set(methods)) and Counter(methods) == Counter(protocol) == Counter(routes),
            'protocol, router and documented methods must match exactly')
    errors = re.findall(r'"([a-z_]+)"', section(source, 'export const errors = [', '] as const;'))
    actions = section(doc, '### 失败时的客户端动作', '## 从启动')
    require(errors and all('`' + e + '`' in actions for e in errors), 'undocumented business error')
    return dict(methods=len(methods), named_errors=len(errors))


def tasks(value: str) -> list[str]:
    def expand(m):
        first, last = map(int, m.groups())
        require(first <= last, f'invalid task range: {m[0]}')
        return ' '.join(f'T{i:02}' for i in range(first, last+1))

    return re.findall(r'T\d{2}', re.sub(r'T(\d+)–T(\d+)', expand, value))


def inventory(docs: dict[str, str]) -> dict:
    index = visible_markdown(docs['docs/acceptance.md'])
    require(re.findall(r'\]\((acceptance/m[\d.]+\.md)\) \|', index)
            == [acceptance_report(m).removeprefix('docs/') for m in MILESTONES], 'incomplete acceptance index')
    reuse = docs[PLAN + 'reuse.md']
    slices = [f'M{n}.{i}' for n, N in enumerate((2, 4, 7, 5, 6, 5, 5, 5, 6, 3))
              for i in range(0 if n == 3 else 1, N+1)]
    cross_feature = (1, 4, 3, 2, 2, 2, 2, 4, 6, 4, 1, 6, 3, 7, 5, 8, 9)
    for group in MILESTONES:
        report = visible_markdown(docs[acceptance_report(group)])
        expected = [key for key in slices if key.startswith(f'M{group}.') and key != 'M3.0']
        if group == '3.0':
            expected = ['M3.0']
        require(re.findall(r'^\| (M\d\.\d+) \|', report, re.M) == expected, f'M{group}: product slice inventory')
        require(re.findall(r'^\| (F\d\d) \|', report, re.M) ==
                [f'F{n:02}' for n, owner in enumerate(cross_feature, 1) if str(owner) == group],
                f'M{group}: incomplete or misplaced cross-feature scenarios')
        require('## 用户决策\n' in report and '## Case 和真机检查\n' in report, f'M{group}: missing acceptance section')
    mapped = []
    for r in rows(section(reuse, '## 路线图保留哪些', '## UI'), 'M'):
        if r[0] == 'M3.0':
            mapped.append(r[0])
            continue
        a, b = re.findall(r'M\d\.\d', r[0])
        require(a[:3] == b[:3], 'invalid migration range')
        mapped.extend(a[:3] + str(i) for i in range(int(a[-1]), int(b[-1])+1))
    require(mapped == slices, 'unmapped product slices')
    require(re.findall(r'^\| (F\d\d) \|', reuse, re.M) == [f'F{n:02}' for n in range(1, 18)],
            'incomplete cross-feature scenarios')
    retained = []
    for n, size in enumerate((34, 44, 5, 6), 1):
        specs = rows(docs[SPECS + f'm{n}.md'], 'M')
        require(len(specs) == size and all(len(r) == 3 and r[1] and r[2] for r in specs),
                f'M{n}: missing or malformed retained requirements')
        retained.extend((r[0], r[2] == 'L4-ONLY') for r in specs)
    remap = [(r[0] + '-' + s.strip(), 'L4' in r[2])
             for r in rows(section(reuse, '## 旧版行为规格', '## 跨功能'), 'M') for s in r[1].split(',')]
    require(len(set(k for k, _ in retained)) == len(retained) and Counter(remap) == Counter(retained)
            and sum(manual for _, manual in retained) == 7, 'missing, duplicated or reclassified requirement')
    backlog = rows(docs[PLAN + 'backlog.md'], 'T')
    deps = {row[0]: tasks(row[1]) for row in backlog}
    stages = rows(section(docs[PLAN + 'roadmap.md'], '## 从路线到任务', '依赖关系'))[2:]
    order = [f'T{n:02}' for n in range(1, 32)]
    order.insert(order.index('T19'), 'T32')
    require([r[0] for r in backlog] == order
            == [t for row in stages for t in tasks(row[1])], 'task inventory differs')
    require([r[1] for r in stages if 'M3.0' in r[0]] == ['T32']
            and [r[2] for r in backlog if r[0] == 'T32'] == ['M3.0']
            and {'T12', 'T15', 'T16', 'T17', 'T18'} <= set(deps['T32'])
            and all('T32' in deps[k] for k in ('T19', 'T20')), 'missing M3.0 task or dependency')
    require(set(TopologicalSorter(deps).static_order()) == set(deps), 'unknown task dependency')
    require([k for k, v in deps.items() if not v] == ['T01', 'T02', 'T03'] and
            [k for k, v in deps.items() if 'T30' in v] == ['T31'], 'unexpected initial tasks or performance gate')
    spec_ids = {r[0] for group in ('50', '51') for r in rows(docs[SPECS + f'm{group}.md'], 'M')}
    for path, text in docs.items():
        for ref in re.findall(r'M5[01]\.\d+-\d+\b', text):
            require(ref in spec_ids, f'{path}: unknown case {ref}')
    return dict(tasks=len(deps), retained=len(retained), slices=len(slices), cross_feature=17)


def acceptance_cases(docs: dict[str, str]):
    visual = {'L3.5a', 'L3.5b', 'L4-ONLY'}
    for group in ('1', '2', '3', '3.0', '4'):
        source = SPECS + ('m3.0/cases.md' if group == '3.0' else f'm{group}.md')
        wanted = {row[0]: set(re.split(r'\s*\+\s*', row[-2 if group == '3.0' else -1]))
                  for row in rows(docs[source], f'M{group}.')}
        report = rows(visible_markdown(docs[acceptance_report(group)]), f'`M{group}.')
        require([row[0].strip('`') for row in report] == list(wanted), f'M{group}: missing or out-of-order case status')
        for key, *status in report:
            layers = wanted[key.strip('`')]
            required = (bool(layers - visual), 'L3.5a' in layers, 'L3.5b' in layers, 'L4-ONLY' in layers)
            require(len(status) == len(required) and all(
                bool(re.fullmatch(r'[✅❌] \S.*', value)) if needed else value == '—'
                for value, needed in zip(status, required)), f'{key}: status missing or layer does not apply')


def check(root: Path, files: set[str]) -> dict:
    docs = {p: (root / p).read_text(encoding='utf-8') for p in files
            if p.endswith('.md') and not p.startswith('ui-reference/')}
    matrix = prototypes(docs['docs/ui-spec.md'], files)
    require(sum(matrix['statuses'].values()) >= 25 and matrix['sources'] >= 18, 'incomplete prototype inventory')
    api = contracts((root / 'runtime/v5/protocol.ts').read_text(encoding='utf-8'),
                    (root / 'runtime/v5/server/main.ts').read_text(encoding='utf-8'),
                    docs[PLAN + 'contracts.md'])
    acceptance_cases(docs)
    return dict(links=links(docs, files), ui=matrix, api=api, **inventory(docs))
