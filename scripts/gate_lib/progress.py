"""Summarize this invocation without issuing product acceptance."""
from __future__ import annotations

from collections import Counter
import json
import re


def failed_cases(data):
    return {case for row in data.get('workers', []) for case in row.get('failed_cases', [])}


def observed_instability(root, data, attempts):
    cache = data.get('cache', {})
    if cache.get('hit') or not cache.get('key'):
        return {}
    passed = {row['passed'] for row in data.get('cases', {}).values()}
    failed = failed_cases(data)
    findings = {}
    for identifier in attempts[-24:]:
        if not re.fullmatch(r'\d{8}-\d{6}-[a-f0-9]{10}', identifier):
            continue
        path = root / identifier / 'result.json'
        if path.parent.is_symlink() or path.is_symlink():
            continue
        try:
            old = json.loads(path.read_text(encoding='utf-8'))
            if old['run_id'] != identifier or old['cache']['key'] != cache['key'] or old['cache']['hit']:
                continue
            old_passed = {row['passed'] for row in old.get('cases', {}).values()}
            cases = passed & failed_cases(old) | failed & old_passed
        except (OSError, ValueError, AttributeError, KeyError, TypeError):
            continue
        for case in sorted(cases):
            findings.setdefault(case, []).append(identifier)
    return findings


def metrics(root, data, attempts=()):
    selection = data.get('selection', {})
    cache = data.get('cache', {})
    selected = set(selection.get('ids', []))
    verified = data.get('cases', {})
    functional = len(selected.intersection(verified))
    reused = functional if cache.get('hit') else 0
    smoke = sum(row['layer'] == 'L3' for row in verified.values())
    bun = Counter(passed=0, failed=0, skipped=0)
    for row in data.get('workers', []):
        bun['passed'] += row.get('passed', 0)
        bun.update(row.get('reported', {}))
    return dict(planned=len(selected), executed=functional - reused + smoke, reused=reused,
                unconfirmed=len(selected) - functional, unselected=selection.get('omitted', 0),
                reexecutions=cache.get('reexecutions', 0),
                bun_reported=dict(bun),
                intermittent=observed_instability(root, data, attempts))


def write(directory, data, *, swift_cache_error=None, swift_application_error=None):
    stats = data['progress']
    matched = data.get('cache', {})
    lines = [f"# 门禁 {data['result']}", '',
             f"运行 `{data['run_id']}`，`--{data['mode']}`，墙钟 {data['seconds']:.1f} 秒。",
             f"已机检通过 {stats['executed']} 项实跑、{stats['reused']} 项复用。"
             f"计划内待确认 {stats['unconfirmed']} 项，范围外 {stats['unselected']} 项。", '',
             '[完整结果](result.json)']
    if matched.get('hit'):
        lines.append(f"[原执行证据](../{matched['source']}/result.json)")
    fixtures = data.get('swift_fixtures', {})
    if fixtures.get('hit'):
        lines.append(f"[离屏 Swift 程序来源](../{fixtures['source']}/result.json)")
    application = data.get('swift_application', {})
    if application.get('hit'):
        lines.append(f"[签名前 Swift 程序来源](../{application['source']}/result.json)")
    reported = stats['bun_reported']
    if any(reported.values()):
        lines += ['', f"本轮原始 Bun JUnit 报告通过 {reported['passed']} 项、失败 {reported['failed']} 项、"
                  f"跳过 {reported['skipped']} 项。"]
    if swift_cache_error:
        lines += ['', f'离屏 Swift 缓存未更新。{swift_cache_error}']
    if swift_application_error:
        lines += ['', f'签名前 Swift 程序缓存未更新。{swift_application_error}']
    if data.get('failure') or data.get('error'):
        lines += ['', f"首错阶段 `{data.get('failure', 'setup')}`。详见完整结果和对应日志。"]
    if data.get('pending'):
        lines += ['', '待验证 ' + '、'.join(data['pending']) + '。']
    if stats['intermittent']:
        lines += ['', f"同输入下通过和失败并存的用例共 {len(stats['intermittent'])} 项。详见 `progress.intermittent`。"]
    (directory / 'progress.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
