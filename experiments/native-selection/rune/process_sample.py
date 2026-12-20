"""按 Windows 作业对象计量进程。私有工作集、私有提交和 GPU 内存分别记录原始字节。"""
import json
from statistics import median
import time

import pywintypes
import win32api
import win32job
import win32pdh as pdh
import win32process

METRICS = ('private_ws', 'private_bytes', 'gpu_dedicated', 'gpu_shared')
STEP = 0.16


def members(job):
    return set(win32job.QueryInformationJobObject(job, win32job.JobObjectBasicProcessIdList))


def query():
    handle = pdh.OpenQuery()
    counters = [pdh.AddEnglishCounter(handle, fr'\Process V2(*)\{field}')
                for field in ('Process ID', 'Creating Process ID', 'Working Set - Private', 'Private Bytes')]
    counters += [pdh.AddEnglishCounter(handle, fr'\GPU Process Memory(*)\{field}')
                 for field in ('Dedicated Usage', 'Shared Usage')]
    pdh.CollectQueryData(handle)
    return handle, counters


def read(job, handle, counters):
    # V2 为同名实例保留独立 PID。只写入作业成员，不保留外部进程名、命令行或环境。
    ids = members(job)
    pdh.CollectQueryData(handle)
    pids, parents, ws, commit, *gpu = [pdh.GetFormattedCounterArray(c, pdh.PDH_FMT_LARGE) for c in counters]
    rows = []
    for key, pid in pids.items():
        if pid not in ids:
            continue
        try:
            proc = win32api.OpenProcess(0x1000, False, pid)
        except pywintypes.error:
            if pid in members(job):
                raise
            continue
        try:
            if not win32job.IsProcessInJob(proc, job):
                raise RuntimeError('计量期间 PID 已被替换')
            times = win32process.GetProcessTimes(proc)
        finally:
            proc.Close()
        vram = [sum(v for name, v in values.items() if name.startswith(f'pid_{pid}_')) for values in gpu]
        rows.append(dict(pid=pid, parent=parents[key], name=key.rsplit(':', 1)[0].lower(),
                         born=times['CreationTime'].isoformat(), cpu=times['KernelTime'] + times['UserTime'],
                         **dict(zip(METRICS, [ws[key], commit[key], *vram]))))
    return dict(rows=rows, missing=sorted(ids - {p['pid'] for p in rows}))


def monitor(job, folder, started, done, guard, handle, counters):
    try:
        deadline = time.perf_counter()
        with (folder / 'samples.jsonl').open('w', encoding='utf8') as file:
            while not done.is_set():
                now = time.perf_counter()
                sample = read(job, handle, counters)
                sample.update(t=now-started, visible=guard())
                file.write(json.dumps(sample) + '\n')
                deadline = max(deadline + STEP, now)
                done.wait(max(0, deadline-time.perf_counter()))
    finally:
        pdh.CloseQuery(handle)


def summarize(samples, start, duration, role, ready=None):
    """一轮先求进程组总量，再求时间中位数。CPU 用稳态边界的内核及用户时间差。"""
    warm = [s for s in samples if s['t'] < (start if ready is None else ready)]
    steady = [s for s in samples if s['t'] >= start]
    if len(steady) < duration * 4 or steady[-1]['t'] - steady[0]['t'] < duration:
        raise ValueError('稳态采样不足')
    last = next(i for i, s in enumerate(steady) if s['t'] - steady[0]['t'] >= duration)
    steady = steady[:last + 1]
    gaps = [b['t'] - a['t'] for a, b in zip(steady, steady[1:])]
    dropped = sum(max(0, round(delta / STEP) - 1) for delta in gaps)
    keys = {(p['pid'], p['born']) for p in steady[0]['rows']}
    if not keys or max(gaps) > 0.25 or any(s['missing'] or not s['visible']
            or {(p['pid'], p['born']) for p in s['rows']} != keys for s in steady):
        raise ValueError('稳态焦点、进程组或采样间隔异常，保留本轮原始数据')
    delta = steady[-1]['t'] - steady[0]['t']
    groups = {}

    def stats(group):
        def total(item, metric):
            return sum(p[metric] for p in item['rows'] if role(p) in group)
        cpu = total(steady[-1], 'cpu') - total(steady[0], 'cpu')
        return dict(cpu_core_pct=cpu / 1e7 / delta * 100,
                    **{k: dict(median_mib=median(total(s, k) for s in steady) / 2**20,
                               launch_peak_mib=max(total(s, k) for s in warm) / 2**20,
                               peak_mib=max(total(s, k) for s in samples) / 2**20) for k in METRICS})

    roles = {role(row) for s in samples for row in s['rows']}
    for key in sorted(roles):
        groups[key] = stats({key})
    groups['ui'] = stats({'launcher', 'rune', 'ui_console'})
    groups['all'] = stats(roles - {'test'})
    return dict(seconds=delta, count=len(steady), max_gap_ms=max(gaps)*1000, dropped=dropped,
                startup_incomplete=sum(bool(s['missing']) for s in warm), groups=groups)
