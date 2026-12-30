"""M3.0 traceability. Planned requirements are never counted as successful executions."""
from __future__ import annotations

from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import re

from . import MILESTONES, acceptance_report, omp_inventory
from .deps_checks import load, require, upstream_source
from .docs_checks import SPECS, rows, visible_markdown

DIRECTORY = SPECS + 'm3.0/'
AUTO = {'L1', 'L2', 'L2.5'}
VISUAL = ('L3.5a', 'L3.5b')
GUARDS = {k: f'M69.1-{n:02}' for n, k in enumerate('1-01 1-02 1-03 1-04 8-01'.split(), 1)}
# Freeze the minimum evidence profile independently of the editable assignment column.
PAIRS = set(('1-05 2-02 2-03 2-04 2-05 2-07 2-12 3-01 3-02 3-03 3-04 3-05 3-06 3-08 '
             '4-02 4-07 4-09 4-12 4-15 5-01 5-02 5-07 5-12 6-01 6-02 6-03 6-04 6-05 6-08 '
             '7-01 7-02 7-03 7-08 8-06').split())
WINDOW = set('2-06 3-07 4-01 4-03 4-04 4-07 4-10 4-13 4-18 5-04 5-06 6-07 8-02 8-03 8-04 8-07 8-08'.split())
MINIMUM = {
    'L1': set('4-03 4-06 4-07 4-08 4-10 4-11 4-16 4-19 5-04 6-06 6-07 8-04'.split()),
    'L2': WINDOW | set('2-08 4-05 4-06 4-08 4-11 4-16 6-06'.split()),
    'L3.5a': WINDOW, 'L3.5b': {'4-08', '8-05', '8-08'},
}


def specs(text: str, targets: set[str], plan: dict) -> dict:
    expected = [f'M3.0.{group}-{n:02}' for group, size in enumerate((6, 14, 8, 19, 13, 8, 8, 8), 1)
                for n in range(1, size + 1)]
    table = rows(text, 'M3.0.')
    require([r[0] for r in table] == expected, 'M3.0: incomplete or repeated requirement')
    items, assigned = {}, set()
    for row in table:
        require(len(row) == 9 and all(s and s not in ('-', 'TODO', '待补') for s in row),
                f'{row[0]}: incomplete requirement')
        key, source, owner, method, action, effect, negative, layers, binding = row
        short = key[5:]
        require(set(source.split()) <= targets and owner in ('SDK', '适配', 'Server', 'Swift', '门禁'),
                f'{key}: unknown source or owner')
        guard = short in GUARDS
        ui = short in ('8-03', '8-04', '8-07')
        expected_method = '守卫' if guard else '界面' if ui else '对照' if short in PAIRS else '旅程'
        require(method == expected_method and (owner == '门禁') == guard, f'{key}: wrong evidence path')
        required = set(layers.split('+'))
        minimum = {level for level, ids in MINIMUM.items() if short in ids}
        if not ui:
            minimum.add('L1' if guard else 'L2.5')
        require(minimum <= required <= AUTO.union(VISUAL) and len(required) == len(layers.split('+')),
                f'{key}: wrong layer')
        require(len({action, effect, negative}) == 3 and min(map(len, (action, effect, negative))) >= 6,
                f'{key}: missing action, effect or counterexample')
        if guard:
            require(binding == GUARDS[short] and required == {'L1'}, f'{key}: wrong guard')
        bound = {}
        for ref in ([] if binding == '待建' else binding.split()):
            case = plan.get(ref)
            require(case and ref not in assigned and case.layer in required & AUTO and case.layer not in bound
                    and key in re.findall(r'M3\.0\.\d+-\d+\b', case.behavior),
                    f'{key}: reused, unrelated or wrong layer {ref}')
            assigned.add(ref)
            bound[case.layer] = ref
        items[key] = dict(method=method, layers=sorted(required), bindings=bound)
    cited = {ref for ref, case in plan.items() if re.search(r'M3\.0\.\d+-\d+\b', case.behavior)}
    require(assigned == cited, 'M3.0: unassigned executable case')
    return items


def lookback(text: str, originals: dict, plan: dict, items: dict) -> dict:
    tasks = rows(text, 'T')
    require([row[0] for row in tasks] == [f'T{n:02}' for n in range(1, 19)], 'missing earlier task')
    for key, refs, target, effect in tasks:
        require(target in items and effect and (refs == '-' if key == 'T06'
                else bool(refs) and set(refs.split()) <= plan.keys()), f'{key}: missing task evidence')
    table = rows(text, 'M') + rows(text, 'F')
    expected = set(originals) | {'M0.1', 'M0.2'} | {f'F{i:02}' for i in range(1, 18)}
    require(len(table) == len(expected) and {r[0] for r in table} == expected, 'missing or repeated lookback ID')
    direct = defaultdict(set)
    for ref, case in plan.items():
        for group, suffixes in re.findall(r'(M[234]\.\d+)-(\d+(?:、\d+)*)', case.behavior):
            for suffix in suffixes.split('、'):
                direct[f'{group}-{suffix}'].add(ref)
    gaps, manual = {}, {layer: [] for layer in (*VISUAL, 'L4-ONLY')}
    for key, refs, missing, kind, target, effect in table:
        require(target in items and effect and kind in ('受限', '复验', '缺层', '后续', '人工'),
                f'{key}: missing lookback action')
        wanted = originals.get(key, set())
        for level in manual:
            if level in wanted:
                manual[level].append(key)
        require((kind == '人工') == ('L4-ONLY' in wanted), f'{key}: L4 must remain manual')
        if key.startswith('M1.') or key in ('F01', 'F11'):
            # milestone.mapping independently verifies every inherited layer and test ID.
            require(refs == '沿用' and missing == '-', f'{key}: use M1 evidence mapping')
            continue
        ids = [] if refs == '-' else refs.split()
        require(refs and set(ids) <= plan.keys() and len(set(ids)) == len(ids), f'{key}: invalid evidence')
        if key in originals:
            require(set(ids) == direct[key] and (kind != '人工' or not ids), f'{key}: wrong direct references')
        gap = sorted((wanted & AUTO) - {plan[ref].layer for ref in ids})
        require(missing == ('+'.join(gap) or '-'), f'{key}: expected missing layers {gap}')
        if key.startswith('M2.'):
            require((kind == '缺层') == bool(gap), f'{key}: wrong gap status')
        if gap:
            gaps[key] = gap
    return dict(tasks=len(tasks), rows=len(table), missing=gaps, reviews=manual)


# A budget is an upper bound for an existing restricted path. It is safe to delete it.
ADAPTER = 'runtime/omp-adapter/src/'
BUDGETS = (
    # Identity literals belong to the signed authorization data and synthetic
    # fixtures. Code must compare with the SDK identity and the current grant.
    ('B03', r"""(?:\b(?:model|request|selected|candidate)\??\.(?:provider|id)|\.\s*model)\s*[!=]==?\s*["'](?!string["'])[\w.-]+["']""",
     '', []),
    ('B03', r"""\.\s*title\s*===?\s*(?:id|target\.model)\b|\bregistry\.find\(\s*["']|["']--kimi(?:-pro)?["']""", '', []),
    ('B03', r"""(?:\+\s*["']/\*["']|\$\{[^{}\n]+\}/\*`)""", '', []),
    ('B03', r"""(?:\b(?:provider(?:\.id)?|\w+\.provider)\s*\+\s*["']/["']\s*\+"""
            r"""|\$\{(?:provider(?:\.id)?|\w+\.provider)\}/\$\{)""", '', []),
    ('B02', r'\b(?:Bun\s*\.\s*)?YAML\s*\??\.\s*parse\s*(?:\?\.\s*)?\(',
     '', []),
    ('B04', r"""(?:thinkingLevel|reasoning_effort)\s*[:=]\s*["'](?:off|minimal|low|medium|high|xhigh|max)["']""",
     '', []),
    ('B04', r'思考 · 低|无其他档位', '', []),
    ('B05', r'\bvision\s*[:=]\s*(?:\w+\s*\?\s*)?true\b', '', []),
    ('B07', r"""\bsystemPrompt\s*[:=]\s*(?:\[\s*\]|["'])""", ADAPTER + 'model.ts', ['systemPrompt:[]']),
    ('B07', r'\b(?:skills|contextFiles|promptTemplates|slashCommands)\s*:\s*\[\s*\]', ADAPTER + 'session-setup.ts',
     ['skills:[]', 'contextFiles:[]', 'promptTemplates:[]', 'slashCommands:[]']),
    ('B09', r'\bagent\s*!?\s*(?:\??\.\s*(?:prompt|steer|followUp|continue)'
     r"""|(?:\?\.\s*)?\[\s*(?:mode|["']\w+["'])\s*\])\s*(?:\?\.\s*)?\(""",
     ADAPTER + 'delivery.ts', ['agent.prompt(', 'agent[mode](', 'agent.continue(', 'agent.steer(']),
    # Only the locked SDK renders submission atoms and side-question envelopes.
    ('B09', r'<(?:IMG|ATT|MDL|SEC)(?=[\s/>])|<btw>', '', []),
    ('B17', r"""["'\x60](?:@(?:m|git|s|int|chat|ssh):|(?:git|help|session|ssh)://)[^"'\x60\r\n]*?(?:\$\{|\\\(|["'\x60]\s*\+)""", '', []),
    ('B17', r"""["'\x60]@(?:\\\(|\$\{)(?:scope|kind|namespace)\b""", '', []),
    ('B11', r'\bmessage\s*\.\s*timestamp\s*=\s*Math\s*\.\s*max\s*\(',
     '', []),
    ('B11', r"""\bmessages\s*\.\s*filter\s*\(\s*\w+\s*=>\s*\w+\s*\.\s*message\?\.\s*role\s*===\s*["']user["']\s*\)\s*\.\s*length""",
     '', []),
    ('B12', r'\.\s*streamFn\s*=(?!=)', ADAPTER + 'model.ts', ['.streamFn=']),
    ('B13', r'\bcontrolledBash\s*\(', ADAPTER + 'index.ts', ['controlledBash('] * 2),
    ('B13', r'\brestrictToolNames\s*:\s*true\b', ADAPTER + 'session-setup.ts', ['restrictToolNames:true']),
)


def boundaries(text: str, items: dict, sources: dict, identities=frozenset()) -> list[dict]:
    table = rows(text, 'B')
    require([r[0] for r in table] == [f'B{n:02}' for n in range(1, 26)], 'incomplete SDK ownership review')
    require(len({r[1] for r in table}) == len(table), 'reused SDK ownership target')
    for key, target, kind, local, upstream, effect in table:
        require(target in items and kind in ('偏离', '受限', '待证', '保留') and local and upstream and effect,
                f'{key}: incomplete SDK ownership decision')
    # Compare standalone literals with this candidate's allowlist. An SDK
    # settings key or a localized provider label is not a model selector.
    if identities:
        literal = re.compile(r"""(["'`])([\w./-]+)\1""")
        for path, body in sources.items():
            for match in literal.finditer(body):
                require(match[2] not in identities, f'B03: hardcoded provider or model identity in {path}')
    active = []
    for key, expression, allowed, signatures in BUDGETS:
        pattern = re.compile(expression)
        for path, body in sources.items():
            matches = list(pattern.finditer(body))
            if matches:
                found = Counter(''.join(m[0].split()).replace("'", '"') for m in matches)
                require(path == allowed and not (found - Counter(signatures)),
                        f'{key}: unreviewed SDK override in {path}')
                active.append(dict(id=key, file=path, lines=[body.count('\n', 0, m.start()) + 1 for m in matches]))
    return active


def ownership(root: Path, text: str) -> dict:
    """Resolve the review's file/symbol references on this candidate, without inferring execution."""
    link = re.compile(r'\[[^\]`]*`([\w.]+)`\]\(\.\./\.\./\.\./'
                      r'((?:clients|runtime|scripts)/(?:[\w-]+/)*[\w.-]+\.(?:ts|swift|py))\)')
    files, result = {}, {}
    for key, target, kind, local, _, _ in rows(text, 'B'):
        references = link.findall(local)
        require(references and len(references) == local.count(']('), f'{key}: missing file or symbol')
        sites = []
        for symbol, name in references:
            if name not in files:
                path = root / name
                require(path.is_file() and path.resolve() == root.resolve() / name, f'{key}: invalid source {name}')
                data = path.read_bytes()
                files[name] = (data.decode('utf-8').splitlines(), sha256(data).hexdigest())
            lines, digest = files[name]
            find = re.compile(r'(?<![\w$])' + re.escape(symbol) + r'(?![\w$])')
            at = [i for i, line in enumerate(lines, 1) if find.search(line)]
            require(at, f'{key}: missing {symbol} in {name}')
            sites.append(dict(file=name, symbol=symbol, lines=at, sha256=digest))
        result[key] = dict(target=target, classification=kind, sites=sites)
    return result


def handoffs(text: str, items: dict, plan: dict) -> dict:
    linked = {}
    for key, target, *_ in rows(text, 'B'):
        ref = items[target]['bindings'].get('L2.5')
        if ref:
            require(ref not in linked.values() and key in re.findall(r'(?<![A-Za-z0-9])B\d{2}(?![A-Za-z0-9])',
                                                                      plan[ref].behavior),
                    f'{key}: missing dedicated responsibility check in {ref}')
        linked[key] = ref
    return linked


def inspect(root: Path, plan: dict, sources: dict) -> dict:
    def read(path):
        return (root / path).read_text(encoding='utf-8')

    acceptance = '\n'.join(visible_markdown(read(acceptance_report(stage))) for stage in MILESTONES)
    slices = set(re.findall(r'^\| (M\d\.\d+) \|', acceptance, re.M))
    scenarios = set(re.findall(r'^\| (F\d+) \|', acceptance, re.M))
    items = specs(read(DIRECTORY + 'cases.md'), slices | scenarios, plan)
    originals = {key: set(layers.split(' + ')) for n in range(1, 5)
                 for key, _, layers in rows(read(SPECS + f'm{n}.md'), 'M')}
    earlier = lookback(read(DIRECTORY + 'review.md'), originals, plan, items)
    owners = read(DIRECTORY + 'ownership.md')
    grant = load(root / 'runtime/v5/authorizations.json')
    identities = set(grant['personal']['targets'])
    for provider in grant['providers']:
        identities.add(provider['id'])
        identities.update(provider['models'])
    risks = boundaries(owners, items, sources, identities)
    path = upstream_source(root)
    catalog = omp_inventory.compare(read(DIRECTORY + 'catalog.md'), set(items), slices | {'排除'},
                                    omp_inventory.extract(path) if path else None)
    pending = {k: sorted((set(v['layers']) & AUTO) - v['bindings'].keys())
               for k, v in items.items() if set(v['layers']) & AUTO != v['bindings'].keys()}
    reviews = {level: [k for k, v in items.items() if level in v['layers']] for level in VISUAL}
    pairs = [k for k, v in items.items() if v['method'] == '对照' and 'L2.5' in v['bindings']]
    bindings = {k: v['bindings'] for k, v in items.items() if v['bindings']}
    result = dict(requirements=len(items), inventory=catalog, lookback=earlier, overrides=risks,
                  ownership=ownership(root, owners), handoffs=handoffs(owners, items, plan),
                  bindings=bindings, pending=pending, reviews=reviews, pairs=pairs, executed={}, compared={})
    state = rows(acceptance, 'M3.0 |')
    require(len(state) == 1 and len(state[0]) == 4, 'missing M3.0 status')
    require(state[0][-1] in ('待验', '开发中', '复验中', '受阻', '未通过', 'macOS 工程通过'),
            'M3.0: unrecognized sign-off state')
    if state[0][-1] == 'macOS 工程通过':
        readiness(result)
    return result


def readiness(report: dict):
    require(report['inventory']['comparison'] == 'matched', 'M3.0: upstream declarations not verified')
    gaps = [key for key in report['lookback']['missing'] if key.startswith('M2.')]
    require(not report['pending'] and not gaps,
            f"M3.0: {len(report['pending'])} requirements still unbound, {len(gaps)} M2 gaps")
    require(set(report['pairs']) == {f'M3.0.{key}' for key in PAIRS}, 'M3.0: incomplete paired plan')
    missing = [key for key, ref in report['handoffs'].items() if not ref]
    require(not missing, f'M3.0: missing SDK responsibility checks {missing}')
    blocking = sorted({r['id'] for r in report['overrides']} & {'B02', 'B04', 'B05', 'B11'})
    require(not blocking, f'M3.0: unresolved SDK overrides {blocking}')


def review_plan(report: dict) -> dict:
    readiness(report)
    earlier = report['lookback']['reviews']
    return {level: [k for k in earlier[level] if k.startswith('M2.')] + report['reviews'][level]
            for level in VISUAL} | {'L4-ONLY': earlier['L4-ONLY']}


def execution(report: dict, plan: dict, evidence: dict, compared: dict):
    require(set(compared) == set(report['pairs']), 'M3.0: missing paired evidence')
    actual = {}
    for key, bindings in report['bindings'].items():
        for layer, ref in bindings.items():
            require(evidence.get(ref) == {'layer': layer, 'passed': plan[ref].ref},
                    f'{key}: missing matched execution of {ref}')
            actual.setdefault(key, {})[layer] = ref
    report.update(executed=actual, compared=compared)
