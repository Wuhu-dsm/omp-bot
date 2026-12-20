"""W0 计量反例。无 GUI、无工作集调整、无应用进程。"""
from copy import deepcopy
import unittest
from unittest.mock import patch

from prove_m1_perf import CASES, Window, aggregate, summarize


def samples():
    return [dict(t=i / 5, missing=[], visible=True, rows=[
        dict(pid=12, born='start', cpu=i * 20_000, private_ws=(100 if i == 0 else 80) << 20,
             private_bytes=150 << 20, gpu_dedicated=30 << 20, gpu_shared=10 << 20),
        dict(pid=13, born='start', cpu=0, private_ws=200 << 20, private_bytes=300 << 20,
             gpu_dedicated=0, gpu_shared=0),
    ]) for i in range(16)]


def report(data):
    return summarize(data, 1, 2, lambda p: 'rune' if p['pid'] == 12 else 'test')


class Performance(unittest.TestCase):
    def test_separate_meters_and_cold_launch(self):
        result = report(samples())
        self.assertEqual(result['groups']['all']['private_ws']['launch_peak_mib'], 100)
        ui = result['groups']['ui']
        self.assertEqual(ui['private_ws']['median_mib'], 80)
        self.assertEqual(ui['private_bytes']['median_mib'], 150)
        self.assertEqual(ui['gpu_dedicated']['median_mib'], 30)
        self.assertEqual(ui['cpu_core_pct'], 1)
        result.update(dpi=1.5, rect=[0, 0, 1440, 1140], foreground=True, interactive_ms=1000)
        runs = [{c: deepcopy(result) for c in CASES} for _ in range(7)]
        runs[0]['empty']['interactive_ms'] = 3000
        scores, _ = aggregate(runs)
        self.assertTrue(all(s['passed'] for s in scores.values()))
        with self.assertRaises(ValueError):
            aggregate(runs[:-1])
        for r in runs[1:5]:
            r['empty']['interactive_ms'] = 1001
        self.assertFalse(aggregate(runs)[0]['P02']['passed'])
        runs[2]['chat']['foreground'] = False
        with self.assertRaises(ValueError):
            aggregate(runs)

    def test_calibrated_thresholds(self):
        for mib, ms, cpu, failures in [
            (99, 999, 1.99, set()),
            (100, 1000, 2, set()),
            (100 + 1/2**20, 1000, 2, {'P01'}),
            (100, 1001, 2, {'P02'}),
            (100, 1000, 2.0001, {'P03'}),
        ]:
            with self.subTest(mib=mib, ms=ms, cpu=cpu):
                data = report(samples())
                data.update(dpi=1.5, rect=[0, 0, 1440, 1140], foreground=True, interactive_ms=ms)
                data['groups']['ui']['private_ws']['median_mib'] = mib
                data['groups']['ui']['cpu_core_pct'] = cpu
                scores, _ = aggregate([{case: data for case in CASES} for _ in range(7)])
                self.assertEqual({k for k, v in scores.items() if not v['passed']}, failures)

    @patch('prove_m1_perf.members', return_value={12})
    @patch('prove_m1_perf.ui.focused', side_effect=[False, True, False, True])
    def test_foreground_loss_stops_input_even_after_refocus(self, focus, members):
        window = Window.__new__(Window)
        window.job, window.case, window.foreground = object(), 'empty', True
        window.pid, window.hwnd, window.started = 12, 99, 0.
        window.evidence = {}
        self.assertFalse(window.visible())
        self.assertNotIn('focus_lost_ms', window.evidence)
        window.evidence['focused_ms'] = 10
        self.assertEqual(window.own(), (12, 99))
        self.assertFalse(window.visible())
        self.assertIn('focus_lost_ms', window.evidence)
        with self.assertRaises(RuntimeError):
            window.own()
        self.assertEqual(focus.call_count, 3)
        members.assert_called_once_with(window.job)

    def test_reject_reused_pid_focus_loss_and_missing_samples(self):
        for damage in ('birth', 'focus', 'dropped'):
            with self.subTest(damage=damage), self.assertRaises(ValueError):
                data = samples()
                if damage == 'birth':
                    data[7]['rows'][0]['born'] = 'replacement'
                elif damage == 'focus':
                    data[7]['visible'] = False
                else:
                    data.pop(7)
                report(data)


if __name__ == '__main__':
    unittest.main()
