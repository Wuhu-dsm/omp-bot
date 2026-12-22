"""在隔离临时仓库复验 3.0 文档入口、命令行参数、Electron 与纯协议核架构边界。"""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CHECK = Path(__file__).with_name('check_repo.py').resolve()


class RepoCheck(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        subprocess.run(['git', 'init', '-q'], cwd=self.root, check=True)
        self.write('AGENTS.md', '[验收](docs/guide.md#复验步骤)')
        self.write('docs/guide.md', '## 复验步骤\n[本节](#复验步骤)')

    def write(self, name, text):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding='utf-8')

    def verify(self, *errors):
        proc = subprocess.run([sys.executable, '-X', 'utf8', CHECK], cwd=self.root,
                              capture_output=True, encoding='utf-8')
        output = proc.stdout + proc.stderr
        self.assertEqual(proc.returncode, int(bool(errors)), output)
        for error in errors:
            self.assertIn(error, output)

    def enable_3_0(self):
        self.write('scripts/omp/catalog.mts', '// catalog marker\n')

    def test_links_and_anchors(self):
        self.write('README.md', '[中文](docs/guide.md?test#%E5%A4%8D%E9%AA%8C%E6%AD%A5%E9%AA%A4)\n'
                   '[外链](https://example.org/unknown) [源码](x.py#L1) [目录](docs/)\n'
                   '[尖括号](<docs/guide.md>) [引用][ref]\n\n[ref]: docs/guide.md')
        self.write('x.py', 'pass')
        self.verify()
        self.write('docs/guide.md', '## 改名')
        self.write('README.md', '[越界](x.py#L2) [坏锚点](x.py#bogus) [越界](../secret) '
                   '[大小写](docs/Guide.md) [尖括号失](<docs/no file.md>) [引用失][bad]\n\n[bad]: missing.md')
        self.verify('AGENTS.md:1', '复验步骤', 'x.py#L2', 'x.py#bogus', '../secret', 'Guide.md', 'no file.md', 'missing.md')

    def test_commands_and_argparse(self):
        self.write('run.py', "raise RuntimeError()\np.add_argument('--control', action='store_true')\n"
                   "p.add_argument('--round', nargs='+')\np.add_argument('output', nargs='?')")
        self.write('README.md', '`py -3 -X utf8 run.py --control out`\n'
                   '`py -3 -X utf8 run.py --round M1.1 M1.2`')
        self.verify()
        self.write('README.md', '`py -3 -X utf8 run.py --contrlo`\n`python3 lost.py`\n`py -3 -X utf8 run.py --round --control`')
        self.verify('--contrlo', 'lost.py', '--round')

    def test_commands_and_argparse_subparsers(self):
        self.write(
            'cli.py',
            "sub = p.add_subparsers(dest='cmd', required=True)\n"
            "p_pack = sub.add_parser('pack')\n"
            "p_pack.add_argument('--out', required=True)\n"
            "p_verify = sub.add_parser('verify')\n"
            "p_verify.add_argument('--dir', required=True)\n",
        )
        self.write(
            'README.md',
            '`py -3 -X utf8 cli.py pack --out build`\n'
            '`py -3 -X utf8 cli.py verify --dir build`\n',
        )
        self.verify()
        self.write(
            'README.md',
            '`py -3 -X utf8 cli.py pack --dir build`\n'
            '`py -3 -X utf8 cli.py bogus --out build`\n'
            '`py -3 -X utf8 cli.py`\n',
        )
        self.verify('未声明开关 --dir', '未声明子命令 bogus', '缺少子命令')

    def test_electron_and_renderer_isolation(self):
        self.enable_3_0()
        self.write('.gitignore', 'node_modules/\n')
        self.write('node_modules/demo/package.json', '{"dependencies":{"electron":"*"}}')
        self.write('apps/desktop/package.json', '{"devDependencies":{"electron":"45.8.2"}}')
        renderer = 'apps/desktop/src/renderer/views/chat.tsx'
        self.write(renderer, '// import "electron"\nimport { x } from "../../shared/desktop";')
        self.verify()
        for forbidden in ('import "electron";', 'import fs from "node:fs";', 'require("koffi");',
                          'import sharp from "sharp";', 'export { launch } from "../../adapter/start";',
                          'import("child_process");'):
            self.write(renderer, forbidden)
            self.verify(renderer, '只能经 preload 白名单')
        self.write(renderer, '')
        self.write('apps/desktop/package.json', '{"dependencies":{"electron":"45.8.2"}}')
        self.write('fix.patch', 'diff --git a/x b/x')
        self.verify('electron', 'fix.patch')

    def test_protocol_package_stays_pure_ts(self):
        self.enable_3_0()
        proto = 'packages/protocol/src/surface.ts'
        self.write(proto, 'export interface SurfaceView { id: string; }\n')
        self.verify()
        for forbidden in ('import "electron";', 'import fs from "node:fs";', 'import koffi from "koffi";',
                          'import { x } from "../../../apps/desktop/src/main/index";'):
            self.write(proto, forbidden)
            self.verify(proto, '纯 TypeScript')

    def test_koffi_confined_to_adapter_windows(self):
        self.enable_3_0()
        good = 'apps/desktop/src/adapter/windows/job.ts'
        self.write(good, 'import koffi from "koffi";\n')
        self.verify()
        bad = 'apps/desktop/src/main/index.ts'
        self.write(bad, 'import koffi from "koffi";\n')
        self.verify(bad, '仅允许在 apps/desktop/src/adapter/windows/')

    def test_omp_disk_direct_access_zero_allowlist(self):
        self.enable_3_0()
        test_file = 'apps/desktop/src/adapter/sessions.test.ts'
        self.write(test_file, 'const p = "sample.jsonl"; join(dir, "models.yml");')
        self.verify()
        prod = 'apps/desktop/src/adapter/profile.ts'
        self.write(prod, 'join(dir, "models.yml"); join(dir, "sessions"); const log = "a.jsonl";')
        self.verify(prod, 'models.yml/config.yml', 'sessions 目录', '.jsonl 会话文件')

    def test_legacy_rust_com_webview_and_run_rpc_mode_rejected(self):
        self.enable_3_0()
        for bad in ('apps/desktop/Cargo.toml', 'packages/protocol/src/a.rs',
                    'apps/desktop/rune/window/mod.ts', '.cargo/config.toml', 'rust-toolchain.toml'):
            self.write(bad, '')
            self.verify(bad, '禁止引入 Rust、Rune 或 Cargo')
            (self.root / bad).unlink()
        main = 'apps/desktop/src/main/index.ts'
        for forbidden in ('sandbox: false', 'contextIsolation: false', 'nodeIntegration: true', 'webSecurity: false'):
            self.write(main, 'const p = { ' + forbidden + ' };')
            self.verify(main, '禁止放宽 Electron 渲染器安全配置')
        self.write(main, 'const dll = "EmbeddedBrowserWebView.dll";')
        self.verify(main, '禁止使用 COM WebView2')
        self.write(main, 'import { runRpcMode } from "omp";')
        self.verify(main, 'runRpcMode')

    def test_prototype_and_ignored_tracking_rejected(self):
        self.enable_3_0()
        self.write('.gitignore', 'out/\n')
        self.write('out/prototypes/m5-1/index.html', '<!doctype html>')
        self.verify()
        subprocess.run(['git', 'add', '-f', 'out/prototypes/m5-1/index.html'], cwd=self.root, check=True)
        self.verify('out/prototypes/m5-1/index.html', '已被 .gitignore 忽略但仍被跟踪')
        subprocess.run(['git', 'rm', '--cached', '-q', 'out/prototypes/m5-1/index.html'], cwd=self.root, check=True)
        self.write('apps/desktop/src/main/index.ts', 'const p = "out/prototypes/m5-1/index.html";')
        self.verify('桌面与协议源码禁止引用原型目录')

    def test_locked_omp_sha_drift_rejected(self):
        self.enable_3_0()
        sha = 'c6884ae630a67e6ab7d59ebdab70db0f51e171da'
        subprocess.run(['git', 'update-index', '--add', '--cacheinfo', f'160000,{sha},vendor/oh-my-pi'],
                       cwd=self.root, check=True)
        self.write('README.md', f'锁定 [OMP 提交 {sha[:7]}](https://example.invalid/{sha})')
        self.verify()
        self.write('README.md', '锁定 [OMP 提交 2447d2b](https://example.invalid/2447d2b)')
        self.verify('README.md:1', '2447d2b', 'c6884ae')


if __name__ == '__main__':
    unittest.main()
