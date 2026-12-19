"""复验清单漏项、无效归属、放行证据和 Fork 读取的正反例。"""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import check_coverage as c
from m0 import omp_source


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.table = c.read(c.NATIVE / 'acceptance.md')
        self.catalog = c.read(c.DOCS / 'capabilities.md')
        self.slices, self.specials, self.items = c.load()

    def check_inventory(self, text):
        c.inventory(self.slices, text, c.read(c.DOCS / 'settings.md'), c.read(c.DOCS / 'views.md'))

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

    def test_cumulative_release(self):
        first = list(c.checklist('M1', self.slices, self.specials, self.items))
        last = list(c.checklist('M9', self.slices, self.specials, self.items))
        self.assertIn('M1.2 键位 app.interrupt', first)
        self.assertNotIn('P05', first)
        self.assertTrue(set(first) < set(last))
        self.assertEqual(len(last), len(set(last)))
        for key in ('P05', 'F17', 'M5.3 设置 paste.autoFileThreshold', 'M8.7', 'M9 动态入口'):
            self.assertIn(key, last)
        with tempfile.TemporaryDirectory() as folder:
            record = Path(folder) / 'M1.md'
            states = dict.fromkeys(self.slices, '通过')
            # 逐个构造唯一未通过的切片，避免测试依赖当前开发进度。
            for key in ('M1.1', 'M1.2', 'M1.3', 'M1.4'):
                with self.subTest(pending=key), self.assertRaisesRegex(ValueError, f'未通过切片 {key}$'):
                    c.release('M1', {**states, key: '待验'}, first, record)
            header = '构建 测试\n遗留技术债 无\n剩余问题 无\n'
            rows = ''.join(f'| `{key}` | 通过 | 样例记录 |\n' for key in first)
            record.write_text(header + rows.replace('| `F01` | 通过', '| `F01` | 待验'), encoding='utf8')
            with self.assertRaisesRegex(ValueError, 'F01'):
                c.release('M1', states, first, record)
            record.write_text(header + rows, encoding='utf8')
            with patch('builtins.print'):
                c.release('M1', states, first, record)


class SourceTests(unittest.TestCase):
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
                omp_source.materialize(root, 'original', 'protected')
            self.assertFalse((dest / 'a.ts').exists())
            self.assertEqual(b.read_bytes(), b'other version')
            b.unlink()
            omp_source.materialize(root, 'original', 'protected')
            self.assertEqual((dest / 'a.ts').read_bytes(), b'source')
            self.assertEqual(b.read_bytes(), b'source')

    def test_unprotected_or_wrong_pin(self):
        with patch.object(omp_source, 'git', return_value=omp_source.DIRECT.encode()), \
                patch.object(omp_source.subprocess, 'check_output') as index:
            index.return_value = b'160000 another 0 vendor/oh-my-pi'
            with self.assertRaisesRegex(RuntimeError, '不一致'):
                omp_source.revision()
            index.return_value = f'160000 {omp_source.DIRECT} 0 vendor/oh-my-pi'.encode()
            with self.assertRaisesRegex(RuntimeError, '未保护'):
                omp_source.revision()


if __name__ == '__main__':
    unittest.main()
