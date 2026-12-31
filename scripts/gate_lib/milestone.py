"""Bind each macOS milestone to the candidate and the exact application inspected by QA."""
from __future__ import annotations

from functools import partial
import json
import os
import re
import shutil
from pathlib import Path
import subprocess
import tempfile
import uuid

from . import acceptance_report, cases, digest, file_hash, macos, signed_swift, swift_build
from .deps_checks import require
from .docs_checks import rows, visible_markdown


def functional(plan):
    return {k: v for k, v in plan.items() if v.layer != 'L3'}


def smokes(plan):
    tests = {k: v for k, v in plan.items() if v.layer == 'L3'}
    require(len(tests) == 1 and next(iter(tests.values())).ref == cases.SELF_TEST,
            'expected exactly the package self-test')
    return tests


def mapping(source: str, plan: dict) -> dict:
    expected = {key: set(target.split(' + ')) for key, _, target in rows(source, 'M1.')}
    require(len(expected) == 34, 'incomplete original M1 requirements')
    expected.update(F01={'L1', 'L2', 'L2.5', 'L3.5a'}, F11={'L1', 'L3', 'L3.5b'})
    required = {
        'M1.3-01': {'M57.2-04', 'M55.2-02'}, 'M1.3-02': {'M52.3-01'}, 'M1.3-03': {'M52.3-02'},
        'M1.4-02': {'M53.2-03'}, 'M1.4-05': {'M59.1-01'},
    }
    layers = {layer: [] for layer in ('L3.5a', 'L3.5b', 'L4-ONLY')}
    for name, auto, extra in rows(source.partition('## macOS 证据对照')[2], '`'):
        key = name.strip('`')
        wanted = expected.pop(key, None)
        require(wanted, f'unknown or repeated requirement: {key}')
        ids = [] if auto == '-' else [word.strip('`') for word in auto.split()]
        require(len(ids) == len(set(ids)) and set(ids) <= plan.keys(), f'{key}: invalid test mapping')
        require(required.get(key, set()).issubset(ids), f'{key}: missing required behavior case')
        manual = [] if extra == '-' else extra.split()
        require(len(manual) == len(set(manual)) and set(manual) == wanted.intersection(layers),
                f'{key}: missing or unexpected review layer')
        require((not ids) == ('L4-ONLY' in wanted) and wanted - layers.keys() <= {plan[i].layer for i in ids},
                f'{key}: wrong execution layer')
        for layer in manual:
            layers[layer].append(key)
    require(not expected, f'requirements without evidence mapping: {sorted(expected)}')
    smokes(plan)
    return layers


def conversation(source: str, plan: dict) -> dict:
    requirements = rows(source, 'M2.')
    targets = {key: set(level.split(' + ')) for key, _, level in requirements}
    require(len(targets) == len(requirements) == 44, 'missing or duplicate M2 requirement')
    refs = {key: set() for key in targets}
    for case_id, case in plan.items():
        # Specifications abbreviate adjacent IDs, e.g. M2.4-01、02.
        for prefix, numbers in re.findall(r'\b(M2\.\d+-)(\d+(?:、\d+)*)', case.behavior):
            for number in numbers.split('、'):
                key = prefix + number
                require(key in targets, f'{case_id}: unknown M2 requirement {key}')
                refs[key].add(case_id)
    manual = {layer: [] for layer in ('L3.5a', 'L3.5b', 'L4-ONLY')}
    gaps = {}
    for key, wanted in targets.items():
        require(('L4-ONLY' in wanted) == (not refs[key]), f'{key}: missing or misplaced automatic cases')
        for layer in manual:
            if layer in wanted:
                manual[layer].append(key)
        missing = wanted - manual.keys() - {plan[case_id].layer for case_id in refs[key]}
        if missing:
            gaps[key] = sorted(missing)
    require(not gaps, f'M2 missing layers: {gaps}')
    for key, ids in {
        'M2.2-01': {'M63.1-04', 'M63.1-05', 'M63.2-01'},
        'M2.2-02': {'M62.1-09', 'M63.1-02', 'M63.1-06', 'M68.1-04'},
        'M2.2-03': {'M63.2-02', 'M63.2-04'},
        'M2.2-04': {'M63.1-03', 'M63.1-06', 'M63.2-03', 'M63.2-04'},
        'M2.2-05': {'M63.1-06', 'M63.3-01'},
        'M2.3-01': {'M64.1-01', 'M64.1-08', 'M64.1-09', 'M64.1-10'},
        'M2.3-03': {'M64.1-03', 'M64.1-09', 'M64.1-10'},
        'M2.3-07': {'M64.1-01'},
        'M2.3-08': {'M64.1-01'},
        'M2.4-03': {'M62.1-08', 'M62.1-09'},
        'M2.4-05': {'M61.1-03'},
        'M2.6-01': {'M67.1-01', 'M67.1-03', 'M67.1-06', 'M66.1-02'},
        'M2.4-01': {'M61.4-04'},
        'M2.4-02': {'M61.3-01', 'M61.3-02', 'M61.4-01', 'M61.4-02', 'M61.4-03', 'M61.4-04'},
        'M2.5-02': {'M61.3-03', 'M65.1-07', 'M65.1-08'},
        'M2.5-03': {'M65.1-08'},
        'M2.6-06': {'M67.1-03', 'M67.1-04', 'M67.1-05', 'M67.1-06'},
        'M2.7-02': {'M68.1-05'},
        'M2.7-01': {'M65.1-07', 'M68.1-04'},
    }.items():
        require(ids <= refs[key], f'{key}: missing regression cases {sorted(ids - refs[key])}')
    # Command effects and actual text badges must run in the native editor.
    for key, name in {
        'M63.1-02': 'fit semantic commands and distinguish completion from execution',
        'M63.1-04': 'anchor slash and reference lists without displacing the welcome tray',
        'M63.1-06': 'select prediction and usage actions without inserting command text',
        'M68.1-04': 'discover and resume side chat through slash completion',
        'M64.1-01': 'paste inline collapse and expand selected long text',
        'M64.1-09': 'render inline attachment badges without splitting or changing draft content',
        'M61.1-03': 'route the hovered thumbnail without moving adjacent images',
        'M67.1-01': 'isolate queued edits and run immediate commands during generation',
    }.items():
        require(plan[key].layer == 'L2' and plan[key].ref == 'shell.ui.test.ts::' + name,
                f'{key}: wrong native editor test')
    for key, binding in {
        'M62.1-08': 'transcript.journey.test.ts::aggregate bound activity across cold sessions without starting a turn',
        'M62.1-09': 'host.journey.test.ts::fetch Kimi quota only for a negotiated dashboard and never redirect credentials',
        'M63.2-04': 'shell.journey.test.ts::complete a local word and suggest once in the Kimi desktop editor',
        'M64.1-08': 'shell.journey.test.ts::expand pasted and selected text exactly once through the real runner',
        'M64.1-10': 'shell.journey.test.ts::inspect raw agent messages for inline pictures and pasted content',
        'M67.1-06': 'delivery.journey.test.ts::project edited follow ups and active steering through SDK rich text',
        'M68.1-05': 'shell.journey.test.ts::project side question media without leaking into main history',
    }.items():
        require(plan[key].layer == 'L2.5' and plan[key].ref == binding, f'{key}: wrong SDK and HTTP test')
    ipc = plan['M63.2-01']
    require(ipc.layer == 'L2.5' and ipc.ref == 'completion.journey.test.ts::list only safe workspace references without opening sessions'
            and {key for key, ids in refs.items() if 'M63.2-01' in ids} == {'M2.2-01', 'M2.2-03'}
            and not re.search('标签|退格|命令|子菜单', ipc.behavior),
            'M63.2-01: workspace lookup cannot certify editor actions')
    return manual


MODEL_WINDOWS = {'M5.1': 'onboarding', 'M5.2': 'models', 'M5.3': 'settings',
                 'M5.4': 'permissions', 'M5.5': 'usage', 'F15': 'shortcuts'}


def models(source: str, plan: dict, prototypes: dict) -> dict:
    """Keep the six product checks separate from the gate's own M5.0 unit tests."""
    groups = {f'M{n}': key for n, key in enumerate(MODEL_WINDOWS, 79)}
    index = rows(visible_markdown(source), '`')
    require([(name.strip('`'), group) for name, group, _ in index] ==
            [(key, group) for group, key in groups.items()], 'M5: missing or misplaced original')
    bindings = {key: {} for key in MODEL_WINDOWS}
    layers = {'1': 'L1', '2': 'L2', '3': 'L2.5'}
    for case_id, case in plan.items():
        group, _, suffix = case_id.partition('.')
        key = groups.get(group)
        if not key:
            continue
        title = case.ref.partition('::')[2]
        cited = re.findall(r'(?<![A-Za-z0-9.])(?:M5\.\d+|F15)(?![A-Za-z0-9.-])', case.behavior)
        require(set(cited) == {key} and title.startswith(key + ' ')
                and not re.search(r'M3\.0\.\d+-\d+\b', case.behavior)
                and layers.get(suffix.partition('-')[0]) == case.layer,
                f'{case_id}: wrong M5 original, test or layer for {key}')
        bindings[key][case_id] = dict(layer=case.layer, ref=case.ref)
    missing = {key: sorted({'L2', 'L2.5'} - {row['layer'] for row in entries.values()})
               for key, entries in bindings.items()}
    pending = {key: layers for key, layers in missing.items() if layers}
    unsigned = [key for key in bindings if key != 'F15' and prototypes.get(key) not in {'Signed', 'TextDecisionOnly'}]
    return dict(bindings=bindings, pending=pending, unsigned=unsigned, executed={})


def model_reviews(report: dict) -> dict:
    require(not report['pending'] and not report['unsigned'],
            f"M5: missing layers {report['pending']}, unapproved prototypes {report['unsigned']}")
    return {'L3.5a': list(MODEL_WINDOWS), 'L3.5b': list(MODEL_WINDOWS), 'L4-ONLY': []}


def model_execution(report: dict, evidence: dict, selected: dict | None = None):
    executed = {}
    for key, entries in report['bindings'].items():
        for case_id, expected in entries.items():
            if selected is not None and case_id not in selected:
                continue
            require(evidence.get(case_id) == {'layer': expected['layer'], 'passed': expected['ref']},
                    f'{key}: missing matched execution of {case_id}')
            executed.setdefault(key, {}).setdefault(expected['layer'], []).append(case_id)
    report['executed'] = executed


def receipt(proof: dict, project: Path) -> dict:
    require(isinstance(proof, dict) and proof.get('workspace') == str(project)
            and proof.get('requests') == 2 and proof.get('state') == 'completed'
            and proof.get('stopped') is True and not any(project.iterdir()), 'incomplete package result')
    for key in ('run', 'challenge'):
        value = proof.get(key)
        require(isinstance(value, str) and str(uuid.UUID(value)) == value.lower(), f'invalid {key}')
    require(proof['answer'] == 'READ_' + proof['challenge'] and proof['run'] != proof['challenge'],
            'wrong package challenge')
    for key in ('epochs', 'serverPids', 'runnerPids'):
        pair = proof.get(key)
        require(isinstance(pair, list) and len(pair) == 2 and all(type(n) is int and n > 0 for n in pair)
                and pair[0] == pair[1], f'changed or missing {key}')
    require(proof['serverPids'] != proof['runnerPids'], 'shared server and runner process')
    for pid in (proof['serverPids'][0], proof['runnerPids'][0]):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            continue
        raise ValueError(f'process still alive: {pid}')
    return proof


def evidence(directory: Path, record: dict) -> set[str]:
    files = record.get('evidence')
    require(isinstance(files, dict) and 'attestation.json' in files, 'missing QA attestation')
    for name, checksum in files.items():
        path = directory / name
        require(name == Path(name).name and path.resolve() == path and path.is_file()
                and path.stat().st_size > 0 and file_hash(path) == checksum, f'invalid QA evidence: {name}')
        if path.suffix == '.webp':
            with path.open('rb') as stream:
                header = stream.read(16)
            size = path.stat().st_size
            require(size > 20 and header[:4] == b'RIFF' and int.from_bytes(header[4:8], 'little') == size - 8
                    and header[8:16] in (b'WEBPVP8 ', b'WEBPVP8L', b'WEBPVP8X'),
                    f'invalid WebP header: {name}')
    attestation = json.loads((directory / 'attestation.json').read_text(encoding='utf-8'))
    identity = ('run_id', 'bundle_sha256', 'challenge')
    require(isinstance(attestation, dict) and all(attestation.get(k) == record[k] for k in identity),
            'QA attestation does not match the review')
    return set(files)


def review(directory: Path, record: dict, run_id: str, bundle: str, expected: dict):
    require(isinstance(record, dict) and record.get('run_id') == run_id and record.get('bundle_sha256') == bundle
            and isinstance(record.get('challenge'), str) and record['challenge'].strip(), 'reviewed a different build')
    require(record.get('cleanup') is True and record.get('defects') == []
            and isinstance(record.get('reviewer'), str) and record['reviewer'].strip(),
            'incomplete QA or unresolved defects')
    files = evidence(directory / 'evidence', record)
    observations, used = set(), set()
    errors = []
    for layer in ('L3.5a', 'L3.5b'):
        entries = record.get(layer)
        if not isinstance(entries, dict) or entries.keys() != set(expected[layer]):
            errors.append(f'{layer}: coverage mismatch')
            if not isinstance(entries, dict):
                continue
        for key, row in entries.items():
            if not isinstance(row, dict) or row.get('status') != 'passed':
                errors.append(f'{layer} {key}: not passed')
                continue
            text = row.get('observation')
            normalized = ''.join(text.split()).casefold() if isinstance(text, str) else ''
            if len(normalized) < 12 or normalized in observations:
                errors.append(f'{layer} {key}: brief or repeated observation')
            observations.add(normalized)
            refs = row.get('evidence')
            if (not isinstance(refs, list) or not all(isinstance(ref, str) and ref in files for ref in refs)
                    or len(set(refs)) != len(refs) or not set(refs) - {'attestation.json'}):
                errors.append(f'{layer} {key}: missing or invalid attachment')
                continue
            used.update(refs)
    require(not errors, ', '.join(errors))
    images = {directory / 'evidence' / ref for ref in used if ref.endswith('.webp')}
    require(images, 'missing window screenshot')
    with tempfile.TemporaryDirectory() as tmp:
        for image in sorted(images):
            output = Path(tmp) / (image.name + '.png')
            macos.run(['/usr/bin/sips', '-s', 'format', 'png', image, '--out', output], dict(os.environ))
            require(output.is_file() and output.stat().st_size > 0, f'undecodable screenshot: {image.name}')


def visible_report(root: Path, stage: str) -> str:
    return visible_markdown((root / acceptance_report(stage)).read_text(encoding='utf-8'))


def conversation_appendix(root: Path, record: dict):
    parts = re.split(r'^## M2 真窗复验$', visible_report(root, '2'), flags=re.M)
    require(len(parts) == 2, 'missing or repeated M2 appendix')
    section = re.split(r'^ {0,3}#{1,2}(?:[ \t]|$)', parts[1], maxsplit=1, flags=re.M)[0]
    require(not re.search(r'<[a-zA-Z!/?]', parts[0] + section), 'use Markdown without raw HTML')
    builds = re.findall(r'^受检构建 .+$', section, re.M)
    require(builds == [f"受检构建 `{record['run_id']}`"], 'wrong M2 build')
    picture = r'^!\[[^\[\]\\\n]+\]\(\.\./acceptance-assets/macos/m2/([\w-]+\.webp)\)$'
    refs = [m[1] for block in re.split(r'\n[ \t]*\n+', section.strip('\n'))
            if (m := re.fullmatch(picture, block))]
    require(len(refs) == section.count('!['), 'M2 screenshots must each occupy a separate paragraph')
    require(len(refs) == len(set(refs)), 'repeated M2 image')
    reviewed = {name for layer in ('L3.5a', 'L3.5b')
                for row in record[layer].values() for name in row['evidence']}
    require(set(refs) <= reviewed, 'M2 image not tied to a review observation')
    used = set()
    for layer, case, names in (
        ('L3.5a', 'M2.2-01', ['tabs']), ('L3.5a', 'M2.2-05', ['commands']),
        ('L3.5a', 'M2.2-02', ['command-tag', 'usage']), ('L3.5a', 'M2.3-03', ['document-clipboard-tags']),
        ('L3.5a', 'M2.4-03', ['context']),
        ('L3.5a', 'M2.4-02', ['equations', 'diagram', 'rich', 'bubble', 'reference-4']),
        ('L3.5a', 'M2.5-02', ['drawer-narrow']), ('L3.5a', 'M2.5-03', ['web']),
        ('L3.5a', 'M2.6-01', ['rollover']),
        ('L3.5a', 'M2.7-01', ['aside', 'aside-motion']), ('L3.5b', 'M2.6-03', ['package']),
    ):
        evidence = record[layer].get(case, {}).get('evidence', [])
        for name in names:
            filename = name + '.webp'
            require(filename in refs and filename in evidence, f'{case}: missing {filename}')
    for name in refs:
        path = root / 'docs/acceptance-assets/macos/m2' / name
        require(path.resolve() == path and path.is_file(), f'missing M2 screenshot: {name}')
        checksum = file_hash(path)
        require(checksum == record['evidence'].get(name) and checksum not in used, f'wrong or reused {name}')
        used.add(checksum)


def appendix(root: Path, record: dict, stage: str = '1'):
    visible = visible_report(root, stage)
    heading = '## macOS 界面校对' if stage == '1' else f'## macOS M{stage} 界面校对'
    parts = re.split('^' + re.escape(heading) + '$', visible, flags=re.M)
    require(len(parts) == 2, 'expected a single visible UI appendix')
    section = re.split(r'(?m)^ {0,3}#{1,2}(?:[ \t]|$)', parts[1], maxsplit=1)[0]
    require(not re.search(r'<[a-zA-Z!/?]', parts[0] + section), 'use Markdown without raw HTML')
    blocks = re.split(r'\n[ \t]*\n+', section.strip('\n'))
    builds = [block for block in blocks if block.startswith('受检构建 ')]
    require(builds == [f"受检构建 `{record['run_id']}`"], 'wrong or missing reviewed build')
    folder = 'acceptance-assets/macos/'
    if stage != '1':
        folder += 'm' + stage.replace('.', '-') + '/'
    picture = re.compile(r'!\[([^\[\]\\\n]+)\]\(' + re.escape('../' + folder) + r'([\w-]+\.webp)\)')
    refs = [m[2] for block in blocks if (m := picture.fullmatch(block)) and m[1].strip()]
    shots = {
        'prototype.webp': ('L3.5a', 'M3.0.8-07'), 'wide.webp': ('L3.5a', 'M3.0.8-08'),
        'motion.webp': ('L3.5a', 'M3.0.8-07'), 'narrow.webp': ('L3.5a', 'M3.0.4-03'),
        'package.webp': ('L3.5b', 'M3.0.8-08'),
    } if stage == '3.0' else {
        'prototype.webp': ('L3.5a', 'M1.1-06b'), 'wide.webp': ('L3.5a', 'M1.1-06b'),
        'motion.webp': ('L3.5a', 'M1.1-07'), 'narrow.webp': ('L3.5a', 'M1.1-08'),
        'package.webp': ('L3.5b', 'M1.1-06b'),
    }
    if stage == '5':
        shots = {name + '.webp': ('L3.5a', key) for key, name in MODEL_WINDOWS.items()}
        shots['package.webp'] = ('L3.5b', 'F15')
    require(sorted(refs) == sorted(shots), f'M{stage}: missing or repeated visible UI pictures')
    seen = set()
    for name, (layer, case) in shots.items():
        path = root / 'docs' / folder / name
        require(name in record[layer][case]['evidence']
                and path.resolve() == path and path.is_file(), f'{case}: missing UI screenshot: {name}')
        checksum = file_hash(path)
        require(record['evidence'].get(name) == checksum and checksum not in seen,
                f'{case}: wrong or repeated UI screenshot: {name}')
        seen.add(checksum)
    if stage == '5':
        window_only = {record['evidence'][name] for name, (layer, _) in shots.items() if layer == 'L3.5a'}
        for key in MODEL_WINDOWS:
            attachments = record['L3.5b'].get(key, {}).get('evidence', [])
            require(any(name != 'attestation.json' and name in record['evidence']
                        and record['evidence'][name] not in window_only for name in attachments),
                    f'{key}: missing signed package observation')


def build_inputs(candidate: dict) -> dict:
    return {key: value for key, value in candidate.items() if key != 'report_sha256'}


def fingerprint(app: Path) -> str:
    return digest(app, {str(path.relative_to(app)) for path in app.rglob('*') if path.is_file()})


def application(run, env: dict, sdk: str, review_path: Path | None, cached=None, *, fresh=False) -> tuple[Path, dict]:
    """Select one signed bundle for the functional journey, smoke and review."""
    def invoke(cmd, command_env, cwd=None, timeout=90):
        try:
            return run.invoke(cmd, command_env, timeout=timeout, log_name='macos-build.log', cwd=cwd).strip()
        except subprocess.TimeoutExpired as error:
            raise ValueError(f'{Path(cmd[0]).name} timed out after {timeout}s. See macos-build.log') from error

    previous = {}
    with run.stage('macOS application'):
        if review_path:
            directory = review_path.resolve(strict=True).parent
            require(directory.parent == run.out.parent and review_path.name == 'review.json'
                    and not review_path.is_symlink(), 'use review.json in the original gate output')
            result = directory / 'result.json'
            require(not result.is_symlink(), 'linked QA build record')
            if 'environment' in run.data:
                seal = directory / 'frozen.sha256'
                require(not seal.is_symlink() and seal.is_file() and seal.read_text() == file_hash(result),
                        'missing or changed QA build record')
            previous = json.loads(result.read_text(encoding='utf-8'))
            require(isinstance(previous, dict), 'invalid QA build record')
            require(previous.get('skip_bench') is False, 'cannot review a --skip-bench build')
            require(previous.get('case_scope') == run.data['case_scope'], 'case scope differs from QA build')
            require(previous.get('target', 'm1') == run.data['target']
                    and previous.get('review_plan') == run.data['review_plan'], 'wrong milestone or review plan')
            require(previous['mode'] == 'milestone' and previous['result'] == 'incomplete'
                    and previous['run_id'] == directory.name
                    and build_inputs(previous['candidate']) == build_inputs(run.data['candidate'])
                    and previous.get('environment') == run.data.get('environment')
                    and previous['upstream'] == run.data['upstream'], 'candidate differs from QA build')
            if run.data['target'] == 'M5':
                expected = dict(run.data['m5'])
                model_execution(expected, previous.get('cases', {}))
                require(previous.get('m5') == expected, 'M5: previous execution differs from QA plan')
            app = directory / f'{macos.APP_NAME}.app'
            require(not app.is_symlink() and fingerprint(app) == previous['bundle_sha256'], 'package changed')
        elif cached and 'bundle_sha256' in cached:
            source = run.out.parent / cached['run_id'] / f'{macos.APP_NAME}.app'
            app = run.out / source.name
            shutil.copytree(source, app, symlinks=True)
            require(fingerprint(app) == cached['bundle_sha256'], 'copied package changed')
            run.data['package_source'] = cached['run_id']
        elif run.data.get('mode') == 'dev':
            key = swift_build.key(run, library_only=True)
            with swift_build.environment(run, env, key, kind='application', fresh=fresh) as build_env:
                app = macos.build(run.root, run.out, Path(sdk), build_env, invoke=invoke)
        else:
            compiler = partial(signed_swift.compile_or_restore, run, fresh=fresh)
            app = macos.build(run.root, run.out, Path(sdk), env, invoke=invoke, compile_native=compiler)
        run.data['package'] = macos.validate(app, env, invoke=invoke)
        run.data['bundle_sha256'] = fingerprint(app)
    return app, previous


def unchanged(run, app: Path):
    require(not app.is_symlink() and fingerprint(app) == run.data['bundle_sha256'],
            'package changed during functional tests')


def product(run, env: dict, package: tuple[Path, dict], plan: dict, review_path: Path | None):
    app, previous = package
    bundle = run.data['bundle_sha256']
    with run.stage('external workspace self-test'):
        with tempfile.TemporaryDirectory(prefix='外部 项目-', dir=env['TMPDIR']) as cwd:
            program = app / 'Contents/MacOS' / macos.APP_NAME
            process = subprocess.run([program, '--self-test'], cwd=cwd, timeout=90,
                                     env={**env, 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin'},
                                     stdin=subprocess.DEVNULL, capture_output=True, check=True)
            run.data['self_test'] = receipt(json.loads(process.stdout), Path(cwd))
        require(fingerprint(app) == bundle, 'self-test modified application')
        run.data['cases'].update(cases.verify(smokes(plan), [cases.SELF_TEST]))
    if review_path:
        directory = app.parent
        with run.stage('independent window and distribution review'):
            record = json.loads(review_path.read_text(encoding='utf-8'))
            review(directory, record, directory.name, bundle, run.data['review_plan'])
            if run.data['target'] == 'm2':
                conversation_appendix(run.root, record)
            else:
                appendix(run.root, record, run.data['target'][1:])
            require(record['challenge'] == previous['self_test']['challenge']
                    and record['challenge'] != run.data['self_test']['challenge'], 'reused or mismatched self-test')
            run.data['review'] = {'path': str(review_path), 'sha256': file_hash(review_path),
                                  'build': directory.name, 'reviewer': record['reviewer']}
