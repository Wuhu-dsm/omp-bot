"""W0 计量反例。无 GUI、无工作集调整、无应用进程。"""
from copy import deepcopy
import unittest

from prove_m1_perf import CASES, aggregate, summarize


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
