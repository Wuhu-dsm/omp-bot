"""复验 3.0 清单漏项、无效归属、四态放行证据与 OMP 19.8.9 源码读取的正反例。"""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import check_coverage as c
from omp import omp_source


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.table = c.read(c.DOCS / 'acceptance.md')
        self.catalog = c.read(c.DOCS / 'capabilities.md')
        self.slices, self.specials, self.items = c.load()

    def check_inventory(self, text):
        c.inventory(self.slices, text, c.read(c.DOCS / 'settings.md'), c.read(c.DOCS / 'views.md'))

    def check_views(self, text):
        return c.inventory(self.slices, self.catalog, c.read(c.DOCS / 'settings.md'), text)['views']

    def test_v1989_new_items_present(self):
        self.assertEqual(self.items['keys']['app.btw.fold'], 'M2.7')
        self.assertEqual(self.items['views']['ui/apps/live-visualizer/model-picker.tsx'], 'M8.3')
        for setting in ('thinkingTitles', 'live.model', 'task.capEffortAtParent', 'tools.agentCursorStyle'):
            self.assertEqual(self.items['settings'][setting], 'M5.3')
        self.assertNotIn('M8.7', self.slices)

    def test_view_requires_single_valid_owner(self):
        views = c.read(c.DOCS / 'views.md')
        for bad in ('M2.1、M2.5', 'M2.1/M2.5', 'M0.1', 'M9.1', 'M2.9', ''):
            with self.subTest(owner=bad), self.assertRaisesRegex(ValueError, '唯一有效交付切片'):
                self.check_views(views.replace('| M2.1 |', f'| {bad} |', 1))
        self.assertEqual(
            self.check_views(views.replace('| M2.1 |', '| M2.5 |', 1))['ui/overlays/panels/hotkeys-sheet.tsx'],
            'M2.5',
        )

    def test_missing_repeated_or_unowned(self):
        with self.assertRaisesRegex(ValueError, '切片'):
            c.plan(self.table.replace('| M1.2 |', '| 丢失 |', 1))
        with self.assertRaisesRegex(ValueError, 'P03'):
            c.plan(self.table.replace('P02 P03', 'P02'))
        with self.assertRaisesRegex(ValueError, '重复'):
            self.check_inventory(self.catalog.replace('`app.interrupt`', '`tui.input.submit`'))
        with self.assertRaisesRegex(ValueError, 'M9.1'):
            self.check_inventory(self.catalog.replace('| M1.2 | 键位', '| M9.1 | 键位'))
        with self.assertRaisesRegex(ValueError, '归属'):
            self.check_inventory(self.catalog.replace('| M1.4 | 别名', '| M2.1 | 别名'))

    def test_balanced_rename(self):
        with self.assertRaisesRegex(ValueError, 'exit.*stop'):
            c.compare('命令', ['exit', 'quit'], ['stop', 'quit'])

    def test_settings_tab_heading_order_is_checked(self):
        settings = c.read(c.DOCS / 'settings.md')
        parts = settings.split('\n### ')
        self.assertGreaterEqual(len(parts), 3)
        parts[1], parts[2] = parts[2], parts[1]
        swapped = '\n### '.join(parts)
        with self.assertRaisesRegex(ValueError, '设置页签标题'):
            c.inventory(self.slices, self.catalog, swapped, c.read(c.DOCS / 'views.md'))

    def pending_plan(self, keys, link='[测试证据](releases/M1.md)'):
        table = self.table
        for key in keys:
            line = next(entry for entry in table.splitlines() if entry.startswith(f'| {key} |'))
            row = next(c.rows(line))
            row[3:] = ['开发中', link]
            table = table.replace(line, '| ' + ' | '.join(row) + ' |')
        return table

    def test_slice_requires_closure_in_its_linked_evidence(self):
        key = 'M1.1'
        evidence = '| M1.1 | 无 | 无 | 原输入与复验记录 | 视觉对照 | Windows 实景 | 光标与过渡 |'
        table = self.pending_plan([key], '[测试证据](testing-gates.md)')
        pending = next(line for line in table.splitlines() if line.startswith('| M1.1 |'))
        passing = table.replace(pending, pending.replace('| 开发中 |', '| 通过 |'))
        original = c.read
        for bad in ('', evidence.replace(key, 'M1.2'), evidence.replace(' 无 ', ' 未解决 ', 1),
                    evidence.replace(' 原输入与复验记录 ', ' 待验 '), evidence.replace(' Windows 实景 ', ' — '),
                    evidence.replace(' Windows 实景 ', ' 失败 '), evidence.replace(' Windows 实景 ', ' 阻塞 '),
                    evidence.replace(' Windows 实景 ', ' 待补 '), evidence.replace(' Windows 实景 ', ' 无 '),
                    evidence.replace(' Windows 实景 ', ' TBD '), evidence.replace(' Windows 实景 ', ' 未验 '),
                    evidence.replace(' Windows 实景 ', ' 待验（缺真机） '),
                    evidence + '\n' + evidence, evidence.replace('光标与过渡', 'pending')):
            with self.subTest(bad=bad), patch.object(c, 'read', side_effect=lambda path:
                    bad if path.name == 'testing-gates.md' else original(path)):
                with self.assertRaisesRegex(ValueError, key):
                    c.plan(passing)
        with patch.object(c, 'read', side_effect=lambda path: evidence if path.name == 'testing-gates.md' else original(path)):
            self.assertEqual(c.plan(passing)[0][key], '通过')

    def test_round_requires_all_named_slices_even_before_signoff(self):
        evidence = '| M1.1 | 无 | 无 | 原输入与复验记录 | 视觉对照 | Windows 实景 | 光标与过渡 |'
        keys = ['M1.1', 'M1.2']
        table = self.pending_plan(keys, '[测试证据](testing-gates.md)')
        expected = {**self.slices, **dict.fromkeys(keys, '开发中')}
        self.assertEqual(c.plan(table)[0], expected)
        valid = evidence + '\n' + evidence.replace('M1.1', 'M1.2')
        original = c.read
        for record in (evidence, valid.replace('| 无 | 无 |', '| 无 | 需裁决 |'),
                       valid.replace('光标与过渡', '待验')):
            with self.subTest(record=record), patch.object(c, 'read', side_effect=lambda path:
                    record if path.name == 'testing-gates.md' else original(path)), self.assertRaises(ValueError):
                c.plan(table, keys)
        with patch.object(c, 'read', side_effect=lambda path: valid if path.name == 'testing-gates.md' else original(path)):
            self.assertEqual(c.plan(table, keys)[0], expected)
        for wrong in (['M0.1'], ['M1.9'], ['M1.2', 'M1.2']):
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                c.plan(self.table, wrong)

    def test_four_state_cumulative_release(self):
        first = list(c.checklist('M1', self.slices, self.specials, self.items))
        last = list(c.checklist('M9', self.slices, self.specials, self.items))
        self.assertIn('M1.2 键位 app.interrupt', first)
        self.assertNotIn('P05', first)
        self.assertTrue(set(first) < set(last))
        self.assertEqual(len(last), len(set(last)))
        for key in ('P05', 'F17', 'M2.7 键位 app.btw.fold', 'M5.3 设置 thinkingTitles',
                    'M8.3 视图 ui/apps/live-visualizer/model-picker.tsx', 'M9 动态入口'):
            self.assertIn(key, last)
        with tempfile.TemporaryDirectory() as folder:
            record = Path(folder) / 'M1.md'
            states = dict.fromkeys(self.slices, '通过')
            for key in ('M1.1', 'M1.2', 'M1.3', 'M1.4'):
                with self.subTest(pending=key), self.assertRaisesRegex(ValueError, f'未通过切片 {key}$'):
                    c.release('M1', {**states, key: '待验'}, first, record)
            header = '构建 测试\n遗留技术债 无\n剩余问题 无\n'
            rows = ''.join(f'| `{key}` | 通过 | 样例记录 |\n' for key in first)
            # 原生替代与带日期的裁决豁免合法通过
            mixed = rows.replace(
                '| `M1.1 RPC get_state` | 通过 | 样例记录 |',
                '| `M1.1 RPC get_state` | 原生替代 | 由挂载 TSP 表面状态替代，见 m1.json |',
            ).replace(
                '| `F01` | 通过 | 样例记录 |',
                '| `F01` | 裁决豁免 | 2026-12-22 样例裁决依据 |',
            )
            record.write_text(header + mixed, encoding='utf8')
            with patch('builtins.print'):
                c.release('M1', states, first, record)
            # 裁决豁免缺日期被拦截
            bad_waiver = rows.replace(
                '| `F01` | 通过 | 样例记录 |',
                '| `F01` | 裁决豁免 | 仅写了说明没写日期 |',
            )
            record.write_text(header + bad_waiver, encoding='utf8')
            with self.assertRaisesRegex(ValueError, 'F01'):
                c.release('M1', states, first, record)
            # 待验和占位证据被拦截
            record.write_text(header + rows.replace('| `F01` | 通过', '| `F01` | 待验'), encoding='utf8')
            with self.assertRaisesRegex(ValueError, 'F01'):
                c.release('M1', states, first, record)
            for field in ('遗留技术债', '剩余问题'):
                record.write_text(header.replace(field + ' 无', field + ' 未清零') + rows, encoding='utf8')
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, field):
                    c.release('M1', states, first, record)


class SourceTests(unittest.TestCase):
    def test_zero_diff_upstream_allowed(self):
        self.assertEqual(list(omp_source.source_files(omp_source.UPSTREAM, omp_source.UPSTREAM)), [])

    def test_allowed_fork_scope(self):
        def read(name, status='M'):
            change = f':100644 100644 {"0" * 40} {"1" * 40} {status}\tpackages/{name}\n'
            with patch.object(omp_source, 'git', return_value=change.encode()):
                return list(omp_source.source_files('old', 'new'))

        for name in ('coding-agent/src/main.ts', 'tui/src/driver/index.ts', 'wire/src/tsp.ts'):
            self.assertEqual(read(name)[0][0], 'pi-' + name)
        for name, status in (('ai/src/providers/openai-completions.ts', 'M'),
                             ('coding-agent/src/main.ts', 'D'),
                             ('coding-agent/package.json', 'M')):
            with self.subTest(name=name, status=status), self.assertRaises(ValueError):
                read(name, status)

    def test_no_partial_writes_on_mismatch(self):
        changes = [('a.ts', '0' * 40, 'a'), ('b.ts', '0' * 40, 'b')]
        with tempfile.TemporaryDirectory() as tmp, patch.object(omp_source, 'source_files', return_value=changes), \
                patch.object(omp_source, 'git', return_value=b'source'):
            root = Path(tmp)
            dest = root / 'node_modules/@oh-my-pi'
            dest.mkdir(parents=True)
            b = dest / 'b.ts'
            b.write_bytes(b'other version')
            with self.assertRaisesRegex(ValueError, 'b.ts'):
                omp_source.materialize(root, 'original', 'fork')
            self.assertFalse((dest / 'a.ts').exists())
            self.assertEqual(b.read_bytes(), b'other version')

    def test_mismatched_submodule_pin_rejected(self):
        with patch.object(omp_source, 'git', return_value=omp_source.UPSTREAM.encode()), \
                patch.object(omp_source.subprocess, 'check_output') as index:
            index.return_value = b'160000 another 0 vendor/oh-my-pi'
            with self.assertRaisesRegex(RuntimeError, '不一致'):
                omp_source.revision()


if __name__ == '__main__':
    unittest.main()
