"""M2 计分反例。只用内存和临时 CSV，不启动应用，不产出正式证据。"""
import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from prove_m2_perf import (MIB, RESUME_SCHEMA, Presents, _load_resumed_pair, _open_resume, aggregate, check_display,
                           check_motion, input_latency, main, displayed_content, memory_rows, pair_budget_passed,
                           recovery, scroll_input, stable, validate_w4, window_evidence)


class M2Performance(unittest.TestCase):
    def present_csv(self, frames, drop=None, absent_times=False, bad_interval=False):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / 'presents.csv'
        columns = ['Application', 'ProcessID', 'SwapChainAddress', 'QPCTime', 'Dropped',
                   'PresentMode', 'msUntilDisplayed', 'msBetweenDisplayChange', 'msBetweenPresents']
        if absent_times:
            columns.remove('msUntilDisplayed')
        with path.open('w', newline='', encoding='utf8') as stream:
            writer = csv.writer(stream)
            writer.writerow(columns)
            previous = None
            for at in frames:
                gap = 0 if previous is None else at-previous
                if at != drop:
                    previous = at
                row = ['rune-window.exe', 7, '0x1234', at-4, int(at == drop), 'Composed: Flip',
                       0 if at == drop else 4, 1 if bad_interval else gap, 1]
                writer.writerow(row[:6]+row[7:] if absent_times else row)
        return path

    def test_foreground_samples_use_current_display_mode(self):
        display = dict(source='QueryDisplayConfig', target='panel', refresh=[60, 1],
                       pixels=[1920, 1080], remote=False, virtual=False, vrr=False)
        for refresh in ([60, 1], [60000, 1001], [120, 1], [144, 1], [240, 1]):
            for vrr in (False, True):
                with self.subTest(refresh=refresh, vrr=vrr):
                    mode = dict(display, refresh=refresh, vrr=vrr)
                    check_display(mode)
                    window = dict(hwnd=10, pid=7, tid=5, dpi=96, rect=[0, 0, 1000, 700])
                    event = dict(window, target='panel', refresh=refresh, foreground=True, visible=True,
                                 cloaked=False, minimized=False, occluded=False)
                    records = [dict(event, qpc=q) for q in (100, 200, 300)]
                    window_evidence(records, window, mode, 150, 250)
                    records[1]['refresh'] = [75, 1]
                    with self.assertRaisesRegex(ValueError, '窗口不在'):
                        window_evidence(records, window, mode, 150, 250)
        for damage in (dict(refresh=[0, 1]), dict(refresh=[60, 0]), dict(virtual=True),
                       dict(remote=True), dict(vrr=1), dict(source='callback')):
            with self.subTest(damage=damage), self.assertRaises(ValueError):
                check_display(dict(display, **damage))
        check_display(dict(display, virtual=True), allow_virtual_diagnostic=True)
        with self.assertRaises(ValueError):
            check_display(dict(display, remote=True), allow_virtual_diagnostic=True)

    def test_present_time_uses_system_display_not_submission_or_dropped_frames(self):
        path = self.present_csv([1000, 1016, 1024, 1076, 1092], drop=1024)
        frames = Presents(path, 7, 0x1234, 1000)
        # Two display intervals straddle the requested window boundaries and must not be clipped.
        summary = frames.cadence(1008, 1080)
        self.assertEqual((summary['count'], summary['p95_ms'], summary['over_50_ms'], summary['dropped']), (3, 60, 1, 1))
        self.assertFalse(summary['passed'])
        with self.assertRaisesRegex(ValueError, '未实际显示'):
            frames.display_time(1020)
        with self.assertRaisesRegex(ValueError, '未覆盖'):
            frames.cadence(999, 1080)
        with self.assertRaisesRegex(ValueError, '原始 QPC/显示列'):
            Presents(self.present_csv([100, 116], absent_times=True), 7, 0x1234, 1000)
        with self.assertRaisesRegex(ValueError, '显示序列缺行'):
            Presents(self.present_csv([100, 116], bad_interval=True), 7, 0x1234, 1000)
        with self.assertRaisesRegex(ValueError, '实际显示帧'):
            Presents(path, 7, 0x5678, 1000)

    def test_display_tolerance_allows_rounding_but_rejects_large_mismatch(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / 'presents-rounding.csv'
        with path.open('w', newline='', encoding='utf8') as stream:
            writer = csv.writer(stream)
            writer.writerow(['Application', 'ProcessID', 'SwapChainAddress', 'QPCTime', 'Dropped',
                             'PresentMode', 'msUntilDisplayed', 'msBetweenDisplayChange'])
            writer.writerow(['rune-window.exe', 7, '0x1234', 996, 0, 'Composed: Flip', 4, 0])
            writer.writerow(['rune-window.exe', 7, '0x1234', 1012, 0, 'Composed: Flip', 4, 17.5])
        frames = Presents(path, 7, 0x1234, 1000)
        events = [dict(kind='draw', window='main', seq=1, t=0.994),
                  dict(kind='present', window='main', seq=1, t=1.0015)]
        displayed_content([dict(present_qpc=996, seq=1)], frames, events)
        with self.assertRaisesRegex(ValueError, '呈现时间与系统显示不符'):
            displayed_content([dict(present_qpc=996, seq=1)], frames,
                              [events[0], dict(events[1], t=1.005)])
        with self.assertRaisesRegex(ValueError, '呈现时间与系统显示不符'):
            displayed_content([dict(present_qpc=996, seq=1)], frames,
                              [events[0], dict(events[1], t=0.995)])
        # hz < 500 时不得将容差截断为 0。
        low_path = Path(directory.name) / 'presents-400hz.csv'
        with low_path.open('w', newline='', encoding='utf8') as stream:
            writer = csv.writer(stream)
            writer.writerow(['Application', 'ProcessID', 'SwapChainAddress', 'QPCTime', 'Dropped',
                             'PresentMode', 'msUntilDisplayed', 'msBetweenDisplayChange'])
            writer.writerow(['rune-window.exe', 7, '0x1234', 398, 0, 'Composed: Flip', 5, 0])
            writer.writerow(['rune-window.exe', 7, '0x1234', 405, 0, 'Composed: Flip', 5, 17.5])
        low_frames = Presents(low_path, 7, 0x1234, 400)
        displayed_content([dict(present_qpc=398, seq=1)], low_frames,
                          [dict(kind='draw', window='main', seq=1, t=0.99),
                           dict(kind='present', window='main', seq=1, t=1.0025)])
        # 累计漂移超限时须拒绝系统性偏移。
        drift_path = Path(directory.name) / 'presents-drift.csv'
        with drift_path.open('w', newline='', encoding='utf8') as stream:
            writer = csv.writer(stream)
            writer.writerow(['Application', 'ProcessID', 'SwapChainAddress', 'QPCTime', 'Dropped',
                             'PresentMode', 'msUntilDisplayed', 'msBetweenDisplayChange'])
            for i in range(40):
                writer.writerow(['rune-window.exe', 7, '0x1234', 1000 + i * 16, 0, 'Composed: Flip', 4, 0 if i == 0 else 17.5])
        with self.assertRaisesRegex(ValueError, '累计漂移'):
            Presents(drift_path, 7, 0x1234, 1000)
        bad_path = Path(directory.name) / 'presents-5ms.csv'
        with bad_path.open('w', newline='', encoding='utf8') as stream:
            writer = csv.writer(stream)
            writer.writerow(['Application', 'ProcessID', 'SwapChainAddress', 'QPCTime', 'Dropped',
                             'PresentMode', 'msUntilDisplayed', 'msBetweenDisplayChange'])
            writer.writerow(['rune-window.exe', 7, '0x1234', 996, 0, 'Composed: Flip', 4, 0])
            writer.writerow(['rune-window.exe', 7, '0x1234', 1012, 0, 'Composed: Flip', 4, 21.0])
        with self.assertRaisesRegex(ValueError, '显示序列缺行'):
            Presents(bad_path, 7, 0x1234, 1000)

    def test_system_presentation_matches_visible_text_without_external_camera(self):
        frames = Presents(self.present_csv([1000, 1016, 1033], drop=1016), 7, 0x1234, 1000)
        draw = dict(kind='draw', window='main', editor=True, revision=1, composing=False)
        events = [dict(draw, seq=7, t=0.994), dict(draw, seq=9, t=1.028, revision=2),
                  dict(kind='present', window='main', seq=9, t=1.033),
                  dict(kind='present', window='main', seq=7, t=1.0)]
        first = dict(present_qpc=996, seq=7, editor='甲', composition=None)
        last = dict(present_qpc=1029, seq=9, editor='甲乙', composition=None)
        seen = displayed_content([first, last], frames, events)
        self.assertEqual([(frames.display_time(p), r['editor']) for p, r in seen.items()],
                         [(1000, '甲'), (1033, '甲乙')])
        for mismatch in (dict(seq=8), dict(present_qpc=1012), dict(present_qpc=996),
                         dict(editor='甲'), dict(composition='yi')):
            with self.subTest(mismatch=mismatch), self.assertRaises(ValueError):
                displayed_content([first, dict(last, **mismatch)], frames, events)
        # 999 早于显示 1000，却晚于提交 996，不能算作 996 这一帧的内容。
        with self.assertRaisesRegex(ValueError, '晚于该帧提交'):
            displayed_content([first], frames, [dict(events[0], t=0.999), events[-1]])
        for mismatch in (dict(window='second'), dict(seq=8), dict(t=None), dict(t=1.033)):
            with self.subTest(mismatch=mismatch), self.assertRaisesRegex(ValueError, '主窗口'):
                displayed_content([first], frames, [events[0], dict(events[-1], **mismatch)])
        for broken in ([events[-1]], [events[0]], [*events, events[-1]]):
            with self.subTest(events=broken), self.assertRaisesRegex(ValueError, '主窗口'):
                displayed_content([first], frames, broken)

    def test_scroll_and_stream_require_actual_motion(self):
        frames = Presents(self.present_csv([1000, 1017, 1034, 1051]), 7, 0x1234, 1000)
        vision = {996: {'motion': 0}, 1013: {'motion': 0}, 1030: {'motion': 1}, 1047: {'motion': 2}}
        self.assertTrue(check_motion(frames, vision, 1001, 1050, 'stream')['passed'])
        with self.assertRaisesRegex(ValueError, '场景|未运动'):
            check_motion(frames, {p: {'motion': 0} for p in vision}, 1001, 1050, 'scroll')
        with self.assertRaisesRegex(ValueError, '缺连续运动'):
            check_motion(frames, {p: row for p, row in vision.items() if p != 1013}, 1001, 1050, 'stream')
        window = dict(hwnd=10, pid=7, tid=5)
        wheel = [dict(window, qpc=q, handled_qpc=q+200, source='win32-wheel', delta=delta)
                 for q, delta in [(100, 120), (350, 120), (600, -120), (850, -120)]]
        scroll_input(wheel, window, 1000, 100, 900)
        with self.assertRaisesRegex(ValueError, '主线程'):
            scroll_input([dict(wheel[0], tid=8), *wheel[1:]], window, 1000, 100, 900)
        with self.assertRaisesRegex(ValueError, '持续覆盖'):
            scroll_input(wheel[1:], window, 1000, 99, 900)

    def test_input_starts_at_os_event_and_uses_first_actual_text_frame(self):
        window = dict(hwnd=10, pid=7, tid=5)
        events, displays, vision = [], [], {}
        for i in range(102):
            action = 'text' if i < 100 else ('ime_commit' if i == 100 else 'ime_cancel')
            before = 'a'*min(i, 100)
            after = before + ('a' if i < 100 else '中' if i == 100 else '')
            start = 1000+i*200
            composition = 'zhong' if i >= 100 else None
            event = dict(window, id=str(i), kind=action, before=before, after=after, qpc=start,
                         source='keyboard' if i < 100 else 'tsf', handled_qpc=start+35,
                         composition=composition)
            events.append(event)
            # First frame after OS input still shows the old text, including any pre-edit.
            for at, draft, ime in ((start-5, before, composition), (start+15, before, composition),
                                   (start+50, after, None)):
                displays.append(at)
                vision[at-4] = dict(editor=draft, composition=ime)
        frames = Presents(self.present_csv(displays), 7, 0x1234, 1000)
        result = input_latency(events, window, frames, vision, 900, 22000)
        self.assertEqual((result['p95_ms'], result['p99_ms']), (50, 50))
        self.assertTrue(result['passed'])
        self.assertEqual(result['ime_ms'], dict(ime_commit=50, ime_cancel=50))
        with self.assertRaisesRegex(ValueError, '主线程'):
            input_latency([dict(events[0], tid=99), *events[1:]], window, frames, vision, 900, 22000)
        with self.assertRaisesRegex(ValueError, '逐帧'):
            input_latency(events, window, frames, {k: v for k, v in vision.items() if k != 1011}, 900, 22000)
        with self.assertRaisesRegex(ValueError, '合成证据'):
            input_latency(events[:-1], window, frames, vision, 900, 22000)
        too_early = vision.copy()
        too_early[1011] = dict(editor='a', composition=None)
        with self.assertRaisesRegex(ValueError, '首个变化帧'):
            input_latency(events, window, frames, too_early, 900, 22000)

    def test_focus_loss_between_good_samples_is_not_ignored(self):
        window = dict(hwnd=10, pid=7, tid=5, dpi=96, rect=[0, 0, 1000, 700])
        display = dict(target='panel', refresh=[60, 1])
        event = dict(window, **display, foreground=True, visible=True, minimized=False,
                     occluded=False, cloaked=False)
        rows = [dict(event, qpc=q) for q in (100, 200, 300)]
        window_evidence(rows, window, display, 150, 250)
        for damage in (dict(foreground=False), dict(cloaked=True), dict(occluded=True), dict(refresh=[240, 1])):
            with self.subTest(damage=damage), self.assertRaisesRegex(ValueError, '窗口不在'):
                window_evidence([rows[0], dict(rows[1], **damage), rows[2]], window, display, 150, 250)

    def test_memory_uses_complete_stable_window_with_required_processes(self):
        roles = {(7, 'start'): 'rune', (9, 'start'): 'cli', (13, 'start'): 'model'}
        procs = [dict(pid=pid, born=born, private_ws=pid*MIB, private_bytes=2*pid*MIB,
                      gpu_dedicated=1, gpu_shared=2) for pid, born in roles]
        samples = [dict(t=i/4, visible=True, missing=[], rows=procs) for i in range(300)]
        observed = memory_rows(samples, roles, 1000, 1000)
        steady, timing = stable(observed, 1000, 72000, 1000, roles.keys(), True)
        self.assertEqual((steady[0][0], steady[-1][0], timing['samples']), (61000, 71000, 41))
        self.assertEqual(steady[0][3]['ui'][:2], [7*MIB, 14*MIB])
        self.assertEqual(steady[0][3]['host'][:2], [9*MIB, 18*MIB])
        with self.assertRaisesRegex(ValueError, '完整 10 秒'):
            stable(observed, 1000, 71000, 1000, roles.keys(), True)
        with self.assertRaisesRegex(ValueError, '采样间隔异常'):
            stable(observed[:250]+observed[251:], 1000, 72000, 1000, roles.keys(), True)
        with self.assertRaisesRegex(ValueError, 'PID 归属'):
            stable(observed, 1000, 72000, 1000, {(11, 'missing')}, True)
        with self.assertRaisesRegex(ValueError, 'PID 重复'):
            memory_rows([dict(samples[0], rows=[procs[0], procs[0]])], roles, 1000, 1000)

    def test_w4_requires_each_image_close_and_same_short_root(self):
        points = {101: dict(messages=10_000, bytes=50000, anchors={'m1': 'first'})}
        manifest = dict(image_sha256='image', short_sha256='short')
        cycles = []
        at = 1000
        for index in range(21):
            events = [dict(kind='open_long', qpc=at, **points[101]),
                      dict(kind='scroll', qpc=at+100, anchor='m5000'),
                      dict(kind='open_image', qpc=at+200, image_sha256='image'),
                      dict(kind='close_image', qpc=at+300, image_sha256='image'),
                      dict(kind='close_long', qpc=at+400, short_root='root', short_sha256='short', open_images=0)]
            cycles.append(dict(index=index, events=events))
            at += 71000 if index % 5 == 0 else 1000
        identity = {(7, 'start')}
        samples = [(time, False, identity, {'host': [MIB, 2*MIB, 0, 0]}) for time in range(750, at, 250)]
        case = dict(start_qpc=750, exit_qpc=at)
        initial = dict(qpc=800, short_root='root', short_sha256='short', open_images=0)
        work = dict(short_root='root', start_short=initial, cycles=cycles)
        result, _ = validate_w4(work, case, points, manifest, 1000, samples, identity, None, None)
        checkpoints = result['P08']['checkpoints']
        self.assertEqual([c['index'] for c in checkpoints], [0, 5, 10, 15, 20])
        self.assertEqual(checkpoints[-1]['host']['private_bytes']['steady_bytes'], 2*MIB)
        cycles[17]['events'][-1]['short_root'] = 'different'
        with self.assertRaisesRegex(ValueError, '冻结负载不符'):
            validate_w4(work, case, points, manifest, 1000, samples, identity, None, None)
        cycles[17]['events'][-1]['short_root'] = 'root'
        del cycles[17]['events'][3]
        with self.assertRaisesRegex(ValueError, '关闭真实动作'):
            validate_w4(work, case, points, manifest, 1000, samples, identity, None, None)

    def test_recovery_accepts_inclusive_wider_threshold_but_flags_persistent_growth(self):
        def run(ws, commit):
            records = [dict(ui=dict(private_ws=dict(steady_bytes=w*MIB), private_bytes=dict(steady_bytes=c*MIB)))
                       for w, c in zip(ws, commit)]
            return recovery(records)
        result = run([100, 104, 102, 106, 108], [400, 415, 410, 428, 420])
        self.assertTrue(all(metric['passed'] for metric in result.values()))
        self.assertEqual(result['private_ws']['limit_bytes'], 8*MIB)
        self.assertEqual(result['private_bytes']['limit_bytes'], 20*MIB)
        result = run([100, 101, 102, 103, 104], [400, 420, 430, 415, 421])
        self.assertTrue(result['private_ws']['continuous_growth'])
        self.assertFalse(result['private_ws']['passed'])
        self.assertFalse(result['private_bytes']['passed'])
        noise = recovery([dict(ui=dict(private_ws=dict(steady_bytes=100*MIB + i),
                                       private_bytes=dict(steady_bytes=400*MIB + i * 1024)))
                          for i in range(5)])
        self.assertTrue(noise['private_ws']['continuous_growth'])
        self.assertTrue(noise['private_ws']['continuous_growth_warning'])
        self.assertTrue(noise['private_ws']['passed'])
        self.assertTrue(noise['private_bytes']['continuous_growth_warning'])
        self.assertTrue(noise['private_bytes']['passed'])
        real_leak = recovery([dict(ui=dict(private_ws=dict(steady_bytes=100*MIB + i * ((MIB // 4) + 1)),
                                           private_bytes=dict(steady_bytes=400*MIB)))
                              for i in range(5)])
        self.assertTrue(real_leak['private_ws']['continuous_growth'])
        self.assertFalse(real_leak['private_ws']['continuous_growth_warning'])
        self.assertFalse(real_leak['private_ws']['passed'])
        exact_1m = recovery([dict(ui=dict(private_ws=dict(steady_bytes=100*MIB + i * (MIB // 4)),
                                          private_bytes=dict(steady_bytes=400*MIB)))
                             for i in range(5)])
        self.assertFalse(exact_1m['private_ws']['passed'])
        sawtooth = recovery([dict(ui=dict(private_ws=dict(steady_bytes=w),
                                          private_bytes=dict(steady_bytes=400*MIB),
                                          gpu_dedicated=dict(steady_bytes=50*MIB + i * MIB)))
                             for i, w in enumerate((100*MIB, 102*MIB, 104*MIB, 104*MIB - 1, 107*MIB))])
        self.assertTrue(sawtooth['private_ws']['continuous_growth_warning'])
        self.assertFalse(sawtooth['gpu_dedicated']['passed'])

    def test_resume_validates_hashes_and_never_retries_failed_pairs(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        resume_dir = Path(directory.name) / 'summary'
        identity = dict(schema=RESUME_SCHEMA, manifest_sha256='a'*64, package_sha256='b'*64,
                        replay_sha256='c'*64, diagnostic=False)
        _open_resume(resume_dir, identity)
        with self.assertRaisesRegex(ValueError, '不匹配'):
            _open_resume(resume_dir, dict(identity, replay_sha256='d'*64))
        with self.assertRaisesRegex(ValueError, '不匹配'):
            _open_resume(resume_dir, dict(identity, diagnostic=True))

        passed_rank = dict(passed=True)
        good_pair = {'rune-w2': dict(P04=passed_rank, P05=dict(scroll=passed_rank, stream=passed_rank)),
                     'rune-w4': dict(P08=dict(private_ws=passed_rank, private_bytes=passed_rank))}
        pair_path = resume_dir / 'pair-1.json'
        pair_path.write_text(json.dumps(dict(
            pair=1, verified=True, budget_passed=True, result=good_pair,
            manifest_sha256=identity['manifest_sha256'], package_sha256=identity['package_sha256'],
            replay_sha256=identity['replay_sha256'], diagnostic=False)), encoding='utf-8')
        self.assertTrue(_load_resumed_pair(pair_path, 1, identity)['verified'])
        with self.assertRaisesRegex(ValueError, '不匹配'):
            _load_resumed_pair(pair_path, 1, dict(identity, package_sha256='e'*64))

        failed_verify = resume_dir / 'pair-2.json'
        failed_verify.write_text(json.dumps(dict(
            pair=2, verified=False, budget_passed=False, error='boom',
            manifest_sha256=identity['manifest_sha256'], package_sha256=identity['package_sha256'],
            replay_sha256=identity['replay_sha256'], diagnostic=False)), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '禁止重试'):
            _load_resumed_pair(failed_verify, 2, identity)

        budget_fail = resume_dir / 'pair-3.json'
        bad_pair = {'rune-w2': dict(P04=dict(passed=False), P05=dict(scroll=passed_rank, stream=passed_rank)),
                    'rune-w4': dict(P08=dict(private_ws=passed_rank, private_bytes=passed_rank))}
        budget_fail.write_text(json.dumps(dict(
            pair=3, verified=True, budget_passed=False, result=bad_pair,
            manifest_sha256=identity['manifest_sha256'], package_sha256=identity['package_sha256'],
            replay_sha256=identity['replay_sha256'], diagnostic=False)), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '禁止重试'):
            _load_resumed_pair(budget_fail, 3, identity)
        forged_p05 = {'rune-w2': dict(P04=passed_rank, P05=dict(scroll=dict(p95_ms=99, p99_ms=99, passed=True), stream=passed_rank)),
                      'rune-w4': dict(P08=dict(private_ws=passed_rank, private_bytes=passed_rank))}
        forged_p08 = {'rune-w2': dict(P04=passed_rank, P05=dict(scroll=passed_rank, stream=passed_rank)),
                      'rune-w4': dict(P08=dict(private_ws=dict(growth_bytes=99*MIB, limit_bytes=8*MIB, passed=True), private_bytes=passed_rank))}
        self.assertFalse(pair_budget_passed(forged_p05))
        self.assertFalse(pair_budget_passed(forged_p08))

    def test_only_p06_uses_median_and_warmup_never_counts(self):
        def pair(mib, passed):
            rank = dict(p95_ms=17, p99_ms=33, max_ms=67, over_50_ms=1, passed=passed)
            mem = {'private_ws': dict(steady_bytes=mib*MIB, peak_bytes=300*MIB)}
            w2 = dict(P04=rank, P05=dict(scroll=rank, stream=rank), P06=dict(ui=mem, first_screen_ms=20))
            item = dict(growth_bytes=2*MIB, passed=passed)
            return {'rune-w2': w2, 'rune-w4': dict(P08=dict(private_ws=item, private_bytes=item))}
        rounds = [pair(400, False), pair(210, True), pair(201, False), *(pair(200, True) for _ in range(4))]
        summary = aggregate(rounds)
        self.assertEqual({k for k, result in summary.items() if result['passed']}, {'P06'})
        self.assertEqual(summary['P06']['steady_bytes']['median'], 200*MIB)
        self.assertEqual(summary['P06']['steady_bytes']['max'], 210*MIB)
        with self.assertRaisesRegex(ValueError, '六组正式'):
            aggregate(rounds[:-1])

    def test_cli_refuses_to_score_without_foreground_authorization(self):
        with patch('sys.argv', ['proof', 'evidence', '--package', 'package', '--replay', 'replay']):
            with patch('sys.stderr'), self.assertRaises(SystemExit) as error:
                main()
        self.assertEqual(error.exception.code, 2)

    def test_cli_passes_virtual_diagnostic_flag_and_records_output(self):
        import io
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ('evidence', 'package', 'replay'):
                (root / name).mkdir()
            fake = dict(scores={'P04': {'passed': True}}, diagnostic=True, manual_review='仅作虚拟显示诊断')
            buf = io.StringIO()
            with patch('prove_m2_perf.verify', return_value=fake) as mocked, \
                 patch('sys.argv', ['proof', str(root / 'evidence'), '--package', str(root / 'package'),
                                    '--replay', str(root / 'replay'), '--foreground', '--allow-virtual-diagnostic']), \
                 patch('sys.stdout', buf):
                self.assertEqual(main(), 3)
            self.assertTrue(mocked.call_args.kwargs['allow_virtual_diagnostic'])
            recorded = json.loads(buf.getvalue())
            self.assertTrue(recorded['diagnostic'])
            self.assertIn('虚拟显示诊断', recorded['manual_review'])


if __name__ == '__main__':
    unittest.main()
