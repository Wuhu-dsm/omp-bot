"""W0 计量反例。无 GUI、无工作集调整、无应用进程。"""
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from prove_m1_perf import (CASES, FOCUS_LOST_EXIT, FocusLost, Window, aggregate, interruption, load, resume,
                           run_child, check_display, digest, package_manifest, roles_for, summarize, write)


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

    @patch('prove_m1_perf.members', return_value={12, 13})
    @patch('prove_m1_perf.ui.belongs', return_value=True)
    @patch('prove_m1_perf.win32gui.IsWindowVisible', return_value=True)
    @patch('prove_m1_perf.win32gui.GetForegroundWindow', return_value=101)
    def test_focus_loss_stops_input_and_only_another_job_permits_review(self, *_):
        for pid, outside in [(12, False), (13, False), (0, False), (14, True)]:
            with (self.subTest(pid=pid),
                  patch('prove_m1_perf.ui.focused', side_effect=[False, True, False, True]) as focus,
                  patch('prove_m1_perf.win32process.GetWindowThreadProcessId', return_value=(8, pid))):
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
                self.assertIs(window.evidence['external_focus'], outside)
                with self.assertRaises(RuntimeError) as blocked:
                    window.own()
                self.assertEqual(isinstance(blocked.exception, FocusLost), outside)
                self.assertEqual(focus.call_count, 3)

    def test_display_must_match_machine_at_both_ends(self):
        expected = {'hz': 240}
        with patch('prove_m1_perf.ui.display', return_value=expected):
            check_display(expected, expected)
            with self.assertRaises(RuntimeError):
                check_display({'hz': 120}, expected)
        with patch('prove_m1_perf.ui.display', return_value={'hz': 60}), self.assertRaises(RuntimeError):
            check_display(expected, expected)

    def test_protected_files_follow_locked_git_objects(self):
        records = [('pi-tui/src/driver/ownership.ts', 'old', 'object1')]
        with (TemporaryDirectory() as temp, patch('prove_m1_perf.omp_source.revision', return_value='locked'),
              patch('prove_m1_perf.omp_source.source_files', return_value=records),
              patch('prove_m1_perf.omp_source.git', side_effect=lambda *args: args[-1].encode())):
            root = Path(temp)
            files = {}
            for name in ('omp-bot.exe', 'omp/omp.exe', 'rune-bin/rune-window.exe',
                         'omp/19.8.6/pi_natives.win32-x64.node', 'omp/package-lock.json'):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b'test')
                files[name] = digest(path)
            manifest = dict(headless=False, omp_fork='locked', files=files)
            write(root/'desktop.json', manifest)
            source = root / 'verification'
            path = source / records[0][0]
            path.parent.mkdir(parents=True)
            path.write_bytes(b'object1')
            self.assertEqual(package_manifest(root)['omp_sources'], {records[0][0]: 'object1'})
            for binary in ('omp/omp.exe', 'omp/19.8.6/pi_natives.win32-x64.node'):
                with self.subTest(binary=binary):
                    filtered = {k: v for k, v in files.items() if k != binary}
                    write(root/'desktop.json', dict(manifest, files=filtered))
                    with self.assertRaisesRegex(ValueError, '清单不完整'):
                        package_manifest(root)
                    write(root/'desktop.json', manifest)
                    (root/binary).write_bytes(b'changed')
                    with self.assertRaisesRegex(ValueError, '文件与清单不符'):
                        package_manifest(root)
                    (root/binary).write_bytes(b'test')
            records.append(('pi-tui/src/driver/index.ts', 'old', 'object2'))
            second = source / records[1][0]
            with self.assertRaises(FileNotFoundError):
                package_manifest(root)
            second.write_bytes(b'object2')
            self.assertEqual(len(package_manifest(root)['omp_sources']), 2)
            second.write_bytes(b'changed')
            with self.assertRaises(ValueError):
                package_manifest(root)
            second.write_bytes(b'object2')
            write(root/'desktop.json', dict(manifest, omp_fork='other'))
            with self.assertRaises(ValueError):
                package_manifest(root)

    def test_run_child_maps_focus_loss_and_loads_result(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            expected = dict(case='chat', foreground=True)
            write(folder / 'result.json', expected)
            args = type('Args', (), dict(quick=True))()
            with patch('prove_m1_perf.subprocess.run') as run:
                run.return_value = type('Proc', (), dict(returncode=0))()
                self.assertEqual(run_child(folder, folder, folder, 'chat', args, {'hz': 240}), expected)
                self.assertIn('--single-case', run.call_args[0][0])
                run.return_value = type('Proc', (), dict(returncode=FOCUS_LOST_EXIT))()
                with self.assertRaises(FocusLost):
                    run_child(folder, folder, folder, 'chat', args, {'hz': 240})
                run.return_value = type('Proc', (), dict(returncode=1))()
                with self.assertRaises(RuntimeError):
                    run_child(folder, folder, folder, 'chat', args, {'hz': 240})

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
