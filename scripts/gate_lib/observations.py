"""Compare paired observations from the current run. Do not log payloads or secret values."""
from __future__ import annotations

import json
from pathlib import Path
import re

from . import REVISION, file_hash
from .deps_checks import require

SCALARS = ('provider', 'model', 'effort', 'parameters')
BLOCKS = ('system', 'tools', 'context', 'attachments', 'calls', 'results')
HEADER = {'case', 'run', 'nonce', 'lane', 'revision', 'pid', 'fixture', 'input'}
OUTCOME = ('events', 'effects', 'history', 'terminal')


def hashed(value):
    return isinstance(value, str) and re.fullmatch('[0-9a-f]{64}', value) is not None


def sequence(value):
    return isinstance(value, list) and all(hashed(v) for v in value)


def delivery(samples, count: int):
    # Receipts belong to the desktop, so never synthesize them on the TUI side.
    modes = ('beforeDelta', 'afterDelta', 'advance', 'followUp')
    require(isinstance(samples, dict) and samples.keys() == set(modes), 'M3.0.4-09: missing delivery control')
    used, receipts = set(), set()
    for mode in modes:
        row = samples[mode]
        error = f'M3.0.4-09: {mode} delivery differs'
        require(isinstance(row, dict) and row.keys() == {'at', 'delta', 'parent', 'original', 'receipt'}, error)
        at = row['at']
        joined = mode != 'followUp'
        require(type(at) is int and 0 < at < count and not used.intersection((at - 1, at))
                and row['delta'] is (mode != 'beforeDelta')
                and row['parent'] == ('running' if joined else 'completed')
                and hashed(row['original']) and hashed(row['receipt'])
                and (row['original'] == row['receipt']) == joined
                and not receipts.intersection((row['original'], row['receipt'])), error)
        used.update((at - 1, at))
        receipts.update((row['original'], row['receipt']))


def validate(row: dict, key: str, lane: str, run: str, nonce: str):
    fields = HEADER | {'requests'} | set(OUTCOME)
    if lane == 'desktop' and key == 'M3.0.4-09':
        fields.add('delivery')
    require(isinstance(row, dict) and row.keys() == fields, f'{key}: invalid observation fields')
    for name, value in (('case', key), ('lane', lane), ('revision', REVISION), ('run', run), ('nonce', nonce)):
        require(value and row[name] == value, f'{key}: wrong {name}')
    require(type(row['pid']) is int and row['pid'] > 0 and hashed(row['fixture']) and hashed(row['input']),
            f'{key}: invalid comparison identity')
    require(isinstance(row['requests'], list) and row['requests'], f'{key}: empty requests')
    for i, request in enumerate(row['requests']):
        require(isinstance(request, dict) and request.keys() == set(SCALARS + BLOCKS)
                and all(hashed(request[k]) for k in SCALARS) and all(sequence(request[k]) for k in BLOCKS)
                and request['context'], f'{key}: invalid requests[{i}]')
    require(sequence(row['events']) and row['events'] and sequence(row['effects']) and hashed(row['history'])
            and row['terminal'] in ('completed', 'cancelled', 'rejected', 'failed'), f'{key}: incomplete outcome')
    if 'delivery' in fields:
        delivery(row['delivery'], len(row['requests']))


def positive_control(key: str, requests: list[dict], effects: list[str], events: list[str]):
    if key == 'M3.0.1-05':
        first = requests[0]
        require(len(requests) == 1 and len(first['context']) == 1 and not effects
                and not any(first[k] for k in BLOCKS if k != 'context')
                and len(events) == 2 and events[0] != events[1],
                f'{key}: expected one text-only first turn and separate partial and final output')
    if key == 'M3.0.2-04':
        levels = [r['effort'] for r in requests]
        require(len(levels) == 5 and len(set(levels)) == 3 and levels[0] == levels[2] == levels[4],
                f'{key}: missing effort changes or default restoration')
    if key in ('M3.0.3-01', 'M3.0.3-04', 'M3.0.5-01'):
        field = 'system' if key == 'M3.0.3-01' else 'tools'
        require(len({tuple(r[field]) for r in requests}) >= 2, f'{key}: no change to {field}')
    if key in ('M3.0.4-02', 'M3.0.4-07', 'M3.0.8-06'):
        require(any(r['attachments'] for r in requests), f'{key}: missing attachment')
    if key in ('M3.0.7-01', 'M3.0.8-06'):
        require(any(r['system'] and r['tools'] for r in requests), f'{key}: missing system or tools')
    if key in ('M3.0.5-02', 'M3.0.8-06'):
        calls = [i for i, r in enumerate(requests) if r['calls']]
        require(effects and calls and all(requests[i]['tools'] and i + 1 < len(requests)
                                          and requests[i + 1]['results'] for i in calls),
                f'{key}: missing tool round or effect')


def compare(key: str, left: dict, right: dict, run: str, nonce: str) -> dict:
    for row, lane in ((left, 'tui'), (right, 'desktop')):
        validate(row, key, lane, run, nonce)
    require(left['pid'] != right['pid'], f'{key}: same entry process')

    def equal(field, a, b):
        if isinstance(a, list):
            for i, (x, y) in enumerate(zip(a, b)):
                require(x == y, f'{key}: {field}[{i}] differs')
            require(len(a) == len(b), f'{key}: {field} count differs')
        else:
            require(a == b, f'{key}: {field} differs')

    for field in ('fixture', 'input'):
        equal(field, left[field], right[field])
    requests = left['requests']
    for i, (a, b) in enumerate(zip(requests, right['requests'])):
        for field in SCALARS + BLOCKS:
            equal(f'requests[{i}].{field}', a[field], b[field])
    require(len(requests) == len(right['requests']), f'{key}: requests count differs')
    for field in OUTCOME:
        equal(field, left[field], right[field])
    require(left['terminal'] == 'completed', f'{key}: missing successful control')
    positive_control(key, requests, left['effects'], left['events'])
    return dict(requests=len(requests), events=len(left['events']), effects=len(left['effects']))


def collect(directory: Path, keys: list[str], run: str, nonce: str) -> dict:
    expected = {f'{key}.{lane}.json' for key in keys for lane in ('tui', 'desktop')}
    require(not directory.is_symlink() and directory.is_dir() and
            {path.name for path in directory.iterdir()} == expected, 'missing or unexpected paired observations')
    compared = {}
    for key in keys:
        files = [directory / f'{key}.{lane}.json' for lane in ('tui', 'desktop')]
        for path in files:
            require(not path.is_symlink() and path.is_file() and path.stat().st_nlink == 1,
                    f'{key}: invalid observation file')
        left, right = [json.loads(p.read_text(encoding='utf-8')) for p in files]
        compared[key] = dict(compare(key, left, right, run, nonce), sha256=[file_hash(p) for p in files])
    return compared
