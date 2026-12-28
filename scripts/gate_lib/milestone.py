"""Bind macOS M1 to the candidate and the exact application inspected by QA."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
import uuid

from . import cases, digest, file_hash, macos
from .deps_checks import require
from .docs_checks import rows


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
    for layer in ('L3.5a', 'L3.5b'):
        entries = record.get(layer)
        require(isinstance(entries, dict) and entries.keys() == set(expected[layer]), f'{layer}: coverage mismatch')
        for key, row in entries.items():
            require(isinstance(row, dict) and row.get('status') == 'passed', f'{layer} {key}: not passed')
            text = row.get('observation')
            normalized = ''.join(text.split()).casefold() if isinstance(text, str) else ''
            require(len(normalized) >= 12 and normalized not in observations,
                    f'{layer} {key}: brief or repeated observation')
            observations.add(normalized)
            refs = row.get('evidence')
            require(isinstance(refs, list) and all(isinstance(ref, str) and ref in files for ref in refs)
                    and len(set(refs)) == len(refs) and set(refs) - {'attestation.json'},
                    f'{layer} {key}: missing or invalid attachment')
            used.update(refs)
    images = {directory / 'evidence' / ref for ref in used if ref.endswith('.webp')}
    require(images, 'missing window screenshot')
    with tempfile.TemporaryDirectory() as tmp:
        for image in sorted(images):
            output = Path(tmp) / (image.name + '.png')
            macos.run(['/usr/bin/sips', '-s', 'format', 'png', image, '--out', output], dict(os.environ))
            require(output.is_file() and output.stat().st_size > 0, f'undecodable screenshot: {image.name}')


def appendix(root: Path, record: dict):
    report = (root / 'docs/acceptance.md').read_text(encoding='utf-8')
    hidden = r'<!--.*?(?:-->|\Z)|^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}\1[ \t]*$|\Z)'
    visible = re.sub(hidden, '…', report, flags=re.S | re.M)
    parts = re.split(r'^## macOS 界面校对$', visible, flags=re.M)
    require(len(parts) == 2, 'expected a single visible UI appendix')
    section = re.split(r'(?m)^ {0,3}#{1,2}(?:[ \t]|$)', parts[1], maxsplit=1)[0]
    require(not re.search(r'<[a-zA-Z!/?]', parts[0] + section), 'use Markdown without raw HTML')
    blocks = re.split(r'\n[ \t]*\n+', section.strip('\n'))
    builds = [block for block in blocks if block.startswith('受检构建 ')]
    require(builds == [f"受检构建 `{record['run_id']}`"], 'wrong or missing reviewed build')
    picture = re.compile(r'!\[([^\[\]\\\n]+)\]\(acceptance-assets/macos/([\w-]+\.webp)\)')
    refs = [m[2] for block in blocks if (m := picture.fullmatch(block)) and m[1].strip()]
    shots = {
        'prototype.webp': ('L3.5a', 'M1.1-06b'), 'wide.webp': ('L3.5a', 'M1.1-06b'),
        'motion.webp': ('L3.5a', 'M1.1-07'), 'narrow.webp': ('L3.5a', 'M1.1-08'),
        'package.webp': ('L3.5b', 'M1.1-06b'),
    }
    require(sorted(refs) == sorted(shots), 'expected five distinct visible UI pictures')
    seen = set()
    for name, (layer, case) in shots.items():
        path = root / 'docs/acceptance-assets/macos' / name
        require(name in record[layer][case]['evidence']
                and path.resolve() == path and path.is_file(), f'{case}: missing UI screenshot: {name}')
        checksum = file_hash(path)
        require(record['evidence'].get(name) == checksum and checksum not in seen,
                f'{case}: wrong or repeated UI screenshot: {name}')
        seen.add(checksum)


def build_inputs(candidate: dict) -> dict:
    return {key: value for key, value in candidate.items() if key != 'report_sha256'}


def fingerprint(app: Path) -> str:
    return digest(app, {str(path.relative_to(app)) for path in app.rglob('*') if path.is_file()})


def product(run, env: dict, sdk: str, plan: dict, review_path: Path | None):
    with run.stage('macOS application'):
        if review_path:
            directory = review_path.resolve(strict=True).parent
            require(directory.parent == run.out.parent and review_path.name == 'review.json'
                    and not review_path.is_symlink(), 'use review.json in the original gate output')
            previous = json.loads((directory / 'result.json').read_text(encoding='utf-8'))
            require(isinstance(previous, dict), 'invalid QA build record')
            require(previous.get('skip_bench') is False, 'cannot review a --skip-bench build')
            require(previous.get('case_scope') == run.data['case_scope'], 'case scope differs from QA build')
            require(previous['mode'] == 'milestone' and previous['result'] == 'incomplete'
                    and previous['run_id'] == directory.name
                    and build_inputs(previous['candidate']) == build_inputs(run.data['candidate'])
                    and previous['upstream'] == run.data['upstream'], 'candidate differs from QA build')
            app = directory / f'{macos.APP_NAME}.app'
            require(not app.is_symlink() and fingerprint(app) == previous['bundle_sha256'], 'package changed')
        else:
            app = macos.build(run.root, run.out, Path(sdk), env)
        run.data['package'] = macos.validate(app, env)
        bundle = run.data['bundle_sha256'] = fingerprint(app)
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
        with run.stage('independent window and distribution review'):
            record = json.loads(review_path.read_text(encoding='utf-8'))
            review(directory, record, directory.name, bundle, run.data['review_plan'])
            appendix(run.root, record)
            require(record['challenge'] == previous['self_test']['challenge']
                    and record['challenge'] != run.data['self_test']['challenge'], 'reused or mismatched self-test')
            run.data['review'] = {'path': str(review_path), 'sha256': file_hash(review_path),
                                  'build': directory.name, 'reviewer': record['reviewer']}
