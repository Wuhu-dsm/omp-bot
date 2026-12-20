"""W0 计量反例。无 GUI、无工作集调整、无应用进程。"""
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from prove_m1_perf import (CASES, FocusLost, Window, aggregate, interruption, load, resume,
                           roles_for, summarize, write)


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

    def test_resume_keeps_pairs_including_outliers_and_restarts_failed_group(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            config = dict(machine={'display': {'hz': 240}}, package={'reference': 'same'}, harness={'a': 1})
            write(root/'machine.json', config['machine'])
            write(root/'manifest.json', config['package'])
            data = samples()[0]
            for pid, name in enumerate(['omp-bot', 'rune-window'], 12):
                data['rows'][pid-12].update(name=name, parent=1)
            rows = [dict(data, t=i/5) for i in range(606)]
            for case in CASES:
                folder = root / f'0-{case}'
                folder.mkdir()
                window = dict(case=case, display=config['machine']['display'], ready_s=1,
                              foreground=case != 'reference', remaining=[], exit_code=0, bun_roles={})
                write(folder/'window.json', window)
                (folder/'samples.jsonl').write_text(''.join(json.dumps(s)+'\n' for s in rows), encoding='utf8')
                role = roles_for(12, case, None if case == 'reference' else 13, {})
                write(folder/'result.json', dict(summarize(rows, 61, 60, role, 1), **window))
            interrupted = root / '1-empty'
            interrupted.mkdir()
            loss = dict(window, case='empty', aborted='focus', external_focus=True,
                        focused_ms=180, focus_lost_ms=920)
            (interrupted/'samples.jsonl').write_text(json.dumps(data)+'\n', encoding='utf8')
            for damage in (dict(aborted='TimeoutError'), dict(external_focus=False),
                           dict(remaining=[12]), dict(exit_code=1), dict(focused_ms=999)):
                write(interrupted/'window.json', dict(loss, **damage))
                with self.assertRaises(ValueError):
                    interruption(root, 1, 'empty', config)
            write(interrupted/'window.json', loss)
            write(root/'interrupted.json', interruption(root, 1, 'empty', config))
            for changed in (dict(package={}), dict(machine={}), dict(harness={})):
                with self.assertRaises(ValueError):
                    resume(root, dict(config, **changed), '测试外因')
            with self.assertRaises(ValueError):
                resume(root, config, '  ')
            report = root/'0-empty/result.json'
            original = report.read_bytes()
            report.write_text('{}', encoding='utf8')
            with self.assertRaises(ValueError):
                resume(root, config, '测试外因')
            report.write_bytes(original)
            runs, retry = resume(root, config, '测试外因')
            self.assertEqual(len(runs), 1)
            self.assertEqual(runs[0]['empty']['groups']['ui']['private_ws']['median_mib'], 300)
            self.assertEqual(load(retry/'reason.json')['restart'], 1)
            with self.assertRaises(FileNotFoundError):
                resume(root, config, '缺少新外因')
            (retry/'1-empty').mkdir()
            write(retry/'1-empty/window.json', loss)
            (retry/'1-empty/samples.jsonl').write_text(json.dumps(data)+'\n', encoding='utf8')
            write(retry/'interrupted.json', interruption(retry, 1, 'empty', config))
            again, second = resume(root, config, '第二次外因')
            self.assertEqual(runs, again)
            self.assertEqual(second.name, 'resume-2')
            self.assertEqual(report.read_bytes(), original)
            write(root/'scores.json', {})
            with self.assertRaises(ValueError):
                resume(root, config, '已完成计分')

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
        with (patch('prove_m1_perf.ui.belongs', return_value=True),
              patch('prove_m1_perf.win32gui.IsWindowVisible', return_value=True),
              patch('prove_m1_perf.win32gui.GetForegroundWindow', return_value=101)):
            self.assertFalse(window.visible())
        self.assertIn('focus_lost_ms', window.evidence)
        with self.assertRaises(FocusLost):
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
