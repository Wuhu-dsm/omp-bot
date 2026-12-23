"""在隔离的临时仓库复验本地入口和原生边界，不执行文档里的脚本。"""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CHECK = Path(__file__).with_name('check_repo.py').resolve()
MATRIX = 'docs/2.0/native-selection/testing.md'
PROVE = 'experiments/native-selection/prove.py'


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

    def test_removed_style_entry_and_skill(self):
        style = 'apps/desktop/src/renderer/styles/tailwind.css'
        skill = '.agents/skills/omp-sdk-upgrade/SKILL.md'
        self.write('AGENTS.md', f'全局仅允许保留唯一入口 `{style}`')
        self.write('docs/guide.md', f'[升级](../{skill})')
        self.verify('AGENTS.md:1', style, skill)
        self.write(style, '')
        self.write(skill, '')
        self.verify()

    def test_old_instructions_survive_removal_of_desktop(self):
        self.write('AGENTS.md', '[旧原型](docs/specs/m2-s1-desktop-workbench.md)\n'
                   '`bun run arch:guard`\n`bun prototypes/m2-s1-prototype/preview.mjs`')
        self.verify('AGENTS.md:1', 'm2-s1-desktop-workbench.md', 'arch:guard', 'preview.mjs')
        self.write('docs/specs/m2-s1-desktop-workbench.md', '# 旧项目')
        self.write('package.json', '{"scripts":{"arch:guard":"bun scripts/arch-guard.ts"}}')
        self.write('prototypes/m2-s1-prototype/preview.mjs', '')
        self.verify()

    def test_links(self):
        self.write('README.md', '[中文](docs/guide.md?test#%E5%A4%8D%E9%AA%8C%E6%AD%A5%E9%AA%A4)\n'
                   '[外链](https://example.org/unknown) [源码](x.py#L1) [目录](docs/)\n'
                   '[尖括号](<docs/guide.md>) [引用][ref]\n\n[ref]: docs/guide.md')
        self.write('x.py', 'pass')
        self.verify()
        self.write('docs/guide.md', '## 复验步骤\n## 改名\n## 改名')
        self.write('README.md', '[重名锚点](docs/guide.md#改名-1)')
        self.verify()
        self.write('docs/guide.md', '## 改名')
        self.write('README.md', '[越界](x.py#L2) [坏锚点](x.py#bogus) [越界](../secret) '
                   '[大小写](docs/Guide.md) [尖括号失](<docs/no file.md>) [引用失][bad]\n\n[bad]: missing.md')
        self.verify('AGENTS.md:1', '复验步骤', 'x.py#L2', 'x.py#bogus', '../secret', 'Guide.md', 'no file.md', 'missing.md')

    def test_commands_are_not_executed(self):
        self.write('run.py', "raise RuntimeError()\np.add_argument('--control', action='store_true')\n"
                   "p.add_argument('--opt', nargs='?')\n"
                   "p.add_argument('replay', nargs='?')")
        self.write('README.md', '```sh\npython3 run.py --control data\n```\n'
                   '`py -3 -X utf8 -B run.py --opt foo "my dir/a.txt"`\n'
                   '`py -3 -X utf8 run.py --opt`')
        self.verify()
        self.write('README.md', '`py -3 -X utf8 run.py --contrlo`\n`python3 lost.py`\n'
                   '说明 `py -3`: py -3 -X utf8 -B ghost.py\n'
                   '`bun --no-install test --isolate ./no-dir/a.test.ts`')
        self.verify('README.md:1', '--contrlo', 'lost.py', 'ghost.py', 'no-dir/a.test.ts')

    def native(self):
        self.write(PROVE, "p.add_argument('--ownership', action='store_true')\n"
                   "p.add_argument('--switch-control', action='store_true')")
        self.write(MATRIX, f'`py -3 -X utf8 {PROVE} --switch-control --ownership`')

    def test_flag_with_attached_value(self):
        self.write('check.py', "p.add_argument('--release')")
        self.write('README.md', '`python3 check.py --release=M1`')
        self.verify()
        self.write('README.md', '`python3 check.py --relase=M1`')
        self.verify('--relase')

    def test_option_values_do_not_consume_other_flags_or_mask_missing_arguments(self):
        self.write('check.py', "raise RuntimeError()\np.add_argument('--round', nargs='+')\n"
                   "p.add_argument('--prepare', nargs=2)\np.add_argument('--live', action='store_true')\n"
                   "p.add_argument('output')")
        self.write('README.md', '`py -3 -B -X utf8 check.py out --round M1.1 M1.2 --live`\n'
                   '`python3 check.py --prepare src dist out`')
        self.verify()
        self.write('README.md', '`py -3 -B -X utf8 check.py out --round --live`\n'
                   '`python3 check.py --round M1.2 --typo`\n'
                   '`python3 check.py out --prepare src`')
        self.verify('--round', '--typo', 'output', '--prepare')

    def test_control_alone_is_not_protection(self):
        self.native()
        self.verify()
        self.write(MATRIX, f'<!-- `py -3 -X utf8 {PROVE} --switch-control --ownership` -->')
        self.verify(MATRIX)
        self.write(MATRIX, f'`py -3 -X utf8 {PROVE} --switch-control`。另见 `--ownership`。')
        self.verify('--ownership')
        (self.root / MATRIX).unlink()
        self.verify(MATRIX)

    def test_native_boundary(self):
        self.native()
        self.write('scripts/m0/package.json', '{"dependencies":{"@oh-my-pi/pi-coding-agent":"19.8.6"}}')
        self.write('app/Cargo.toml', '[dependencies]\nrune="1"\nweb-sys="0.3"')
        self.write('.gitignore', 'node_modules/\n')
        self.write('node_modules/demo/package.json', '{"dependencies":{"electron":"*"}}')
        self.verify()
        self.write('apps/desktop/src/Renderer/index.tsx', '')
        self.write('apps/desktop/package.json', '{"peerDependencies":{"electron":"45.7.0"}}')
        self.write('app/Cargo.toml', '[dev-dependencies]\nWry="1"\n[build-dependencies]\ncef="1"\n'
                   '[target.\'cfg(windows)\'.dev-dependencies]\nui={package="tauri",version="1"}')
        self.write('fix.patch', 'diff --git a/x b/x')
        self.verify('Renderer', 'electron', 'Wry', 'cef', 'tauri', 'fix.patch')
        (self.root / 'fix.patch').unlink()
        self.write('apps/desktop/package.json', '{"overrides":{"electron":"45.7.0"}}')
        self.verify('electron')

    def test_prototype_boundary(self):
        self.native()
        self.write('.gitignore', 'out/\n')
        self.write('out/prototypes/m2-2/index.html', '<!doctype html>')
        self.write('apps/desktop/src/main.rs', '// old out/prototypes/m2-2/index.html\n'
                   '/* prototypes/m2-2 */\nconst S: &str = "js_prototypes/example";')
        self.verify()
        self.write('prototypes/m2-2/index.html', '<!doctype html>')
        self.write('prototypes/m2-2/package.json', '{}')
        self.write('apps/desktop/src/main.rs', 'const P: &str = "out/prototypes/m2-2/index.html";')
        self.verify('prototypes/m2-2/index.html', 'prototypes/m2-2/package.json',
                    'apps/desktop/src/main.rs', '原生桌面禁止引用原型目录')
        (self.root / 'prototypes/m2-2/index.html').unlink()
        (self.root / 'prototypes/m2-2/package.json').unlink()
        self.write('apps/desktop/src/main.rs', 'const P: &str = "prototypes\\\\m2-2\\\\index.html";')
        self.verify('apps/desktop/src/main.rs', '原生桌面禁止引用原型目录')

    def test_isolated_webview_module_boundary(self):
        self.native()
        allowed = 'apps/desktop/rune/window/src/live/webview.rs'
        self.write(
            allowed,
            '// 绝不注册 add_WebMessageReceived (34) 或 AddHostObjectToScript (49)\n'
            '/* 也不调用 PostWebMessageAsJson */\n'
            'let x = 1; // never call add_WebMessageReceived\n'
            'const DLL: &str = "EmbeddedBrowserWebView.dll";\n'
            'const FN: &[u8] = b"CreateWebViewEnvironmentWithOptionsInternal\\0";\n'
            'unsafe { let _ = slot(wv, 7); }\n',
        )
        self.verify()
        for bad_path, body in (
            ('apps/desktop/rune/window/src/live/other.rs', 'const D: &str = "embeddedbrowserwebview.dll";'),
            ('apps/helper/wv.rs', 'const D: &str = concat!("Embedded", "BrowserWebView.dll");'),
            ('apps/desktop/native.cpp', 'LoadLibraryW(L"EmbeddedBrowserWebView.dll");'),
        ):
            self.write(bad_path, body)
            self.verify(bad_path, 'WebView2 动态加载仅允许隔离在')
            (self.root / bad_path).unlink()
        for api in (
            'AddHostObjectToScript',
            'add_WebMessageReceived',
            'PostWebMessageAsJson',
            'PostWebMessageAsString',
            'SetVirtualHostNameToFolderMapping',
            'webview2loader.dll',
        ):
            self.write(allowed, f'fn bad() {{ let _ = "{api}"; }}\n')
            self.verify(allowed, f'禁止调用或暴露 {api}')
        self.write(allowed, 'fn bad() { let _ = concat!("AddHost", "ObjectToScript"); }\n')
        self.verify(allowed, '禁止调用或暴露 AddHostObjectToScript')
        for bad_slot in ('34', '35', '36', '37', '49', '50'):
            self.write(allowed, f'fn bad() {{ unsafe {{ slot(wv, {bad_slot}); }} }}\n')
            self.verify(allowed, f'禁止调用禁用 COM 槽位 {bad_slot}')
        self.write(allowed, 'const DLL: &str = "EmbeddedBrowserWebView.dll";\n')
        self.write('app/Cargo.toml', '[dependencies]\nwebview2-com="0.1"\n')
        self.verify('webview2-com')

    def test_tracked_ignored_prototype_is_rejected(self):
        self.native()
        self.write('.gitignore', 'out/\n')
        self.write('out/prototypes/m2-2/index.html', '<!doctype html>')
        self.verify()
        subprocess.run(['git', 'add', '-f', 'out/prototypes/m2-2/index.html'], cwd=self.root, check=True)
        self.verify('out/prototypes/m2-2/index.html', '已被 .gitignore 忽略但仍被跟踪',
                    '一次性 Web 原型请放入已忽略的 out/prototypes/<slice>/')
        subprocess.run(['git', 'rm', '--cached', '-q', 'out/prototypes/m2-2/index.html'],
                       cwd=self.root, check=True)
        self.verify()

    def test_locked_fork_sha_drift_is_rejected(self):
        self.native()
        sha = '3057c1a60c0e5e4b3c41f4fbb4dbc1629cc5ae26'
        subprocess.run(['git', 'update-index', '--add', '--cacheinfo', f'160000,{sha},vendor/oh-my-pi'],
                       cwd=self.root, check=True)
        self.write('README.md', f'锁定 [Fork 提交 {sha[:7]}](https://example.invalid/{sha})')
        self.verify()
        self.write('README.md', '锁定 [Fork 提交 2447d2b](https://example.invalid/2447d2b)')
        self.verify('README.md:1', '2447d2b', '3057c1a')

    def test_cargo_dev_build_deps_and_lockfile_scanning(self):
        self.native()
        self.write('app/Cargo.toml', '[dev-dependencies]\ntest_ui = { package = "wry", version = "1" }\n')
        self.verify('app/Cargo.toml', 'wry')
        self.write('app/Cargo.toml', '[build-dependencies]\ncef = "1"\n')
        self.verify('app/Cargo.toml', 'cef')
        self.write('app/Cargo.toml', '[workspace.dependencies]\nwebkit2gtk = "1"\n')
        self.verify('app/Cargo.toml', 'webkit2gtk')
        self.write('app/Cargo.toml', '[target.\'cfg(windows)\'.dev-dependencies]\nwebview2-sys = "0.1"\n')
        self.verify('app/Cargo.toml', 'webview2-sys')
        self.write('app/Cargo.toml', '[dependencies]\nrune = "1"\n')
        self.write('app/Cargo.lock', '[[package]]\nname = "wasm-bindgen"\nversion = "0.2.0"\n')
        self.verify()
        self.write('app/Cargo.lock', '[[package]]\nname = "webview2-com"\nversion = "0.1.0"\n')
        self.verify('app/Cargo.lock', '锁文件包含禁用依赖 webview2-com')
        (self.root / 'app/Cargo.lock').unlink()
        self.write('apps/desktop/rune/window/snapshot.lock', '[[package]]\nname = "js-sys"\nversion = "0.3.0"\n')
        self.verify()
        self.write('apps/desktop/rune/window/snapshot.lock', '[[package]]\nname = "tauri-runtime-wry"\nversion = "1"\n')
        self.verify('snapshot.lock', '锁文件包含禁用依赖 tauri-runtime-wry')

    def test_rust_nested_comments_and_raw_strings(self):
        self.native()
        allowed = 'apps/desktop/rune/window/src/live/webview.rs'
        self.write(
            allowed,
            '/* 外层 /* 内层 add_WebMessageReceived */ 仍是注释 SetVirtualHostNameToFolderMapping */\n'
            'const IDENT_CHECK: &str = "https://example.com /* not a comment */";\n'
            'const DLL: &str = "EmbeddedBrowserWebView.dll";\n',
        )
        self.verify()
        self.write(
            allowed,
            'const RAW: &str = r#"/* keep */ "add_WebMessageReceived""#;\n'
            'const ID: () = { let r#type = 1; let _ = r#type; };\n',
        )
        self.verify(allowed, '禁止调用或暴露 add_WebMessageReceived')
        self.write(
            allowed,
            'const ESC: &str = "prefix\\"/*still string*/PostWebMessageAsJson";\n',
        )
        self.verify(allowed, '禁止调用或暴露 PostWebMessageAsJson')
        (self.root / allowed).unlink()
        self.write(
            'apps/desktop/rune/window/src/live/other.rs',
            '/* /* EmbeddedBrowserWebView.dll */ */\n'
            'const CH: char = \'"\';\n',
        )
        self.verify()
        self.write(
            'apps/desktop/rune/window/src/live/other.rs',
            'const RAW: &str = r##"/* EmbeddedBrowserWebView.dll */"##;\n',
        )
        self.verify('other.rs', 'WebView2 动态加载仅允许隔离在')

    def test_run_rpc_mode_prohibition(self):
        self.native()
        self.write('apps/desktop/src/client.ts', '// 禁止调用 runRpcMode()\n/* import { runRpcMode } from "./rpc-mode"; */\n')
        self.verify()
        self.write('apps/desktop/src/client.ts', 'import { runRpcMode } from "./rpc-mode";\n')
        self.verify('apps/desktop/src/client.ts', 'runRpcMode')
        self.write('apps/desktop/src/client.ts', 'export function start() { return runRpcMode(opts); }\n')
        self.verify('apps/desktop/src/client.ts', 'runRpcMode')
        (self.root / 'apps/desktop/src/client.ts').unlink()
        rpc = 'vendor/oh-my-pi/packages/coding-agent/src/rpc.ts'
        self.write(rpc, '// 不复用 runRpcMode()\nexport function startRpc() {}\n')
        self.verify()
        self.write(rpc, 'import {\n  runRpcMode,\n} from "./modes/rpc/rpc-mode";\n')
        self.verify(rpc, 'runRpcMode')

    def test_cross_crate_path_attr_in_rune(self):
        self.native()
        self.write('apps/desktop/rune/window/src/good.rs',
                   '// #[path = "../../../src/surface.rs"]\n'
                   '#[path = "../../src/shared.rs"]\nmod shared;\n'
                   '#[path = "local/sub.rs"]\nmod sub;\n')
        self.verify()
        self.write('apps/desktop/rune/window/src/bad.rs',
                   '#[path = "../../../src/surface.rs"]\nmod surface;\n')
        self.verify('apps/desktop/rune/window/src/bad.rs', '禁止跨 crate #[path = "../../../src/surface.rs"]')

    def test_live_mod_listen_and_update_no_bare_panic(self):
        self.native()
        live = 'apps/desktop/rune/window/src/live/mod.rs'
        self.write(
            live,
            'fn helper() { let _ = Some(1).unwrap(); }\n'
            'fn update(v: Option<&str>) {\n'
            '    let s = "/* } */ .unwrap() assert!(false)";\n'
            '    let _ = v.unwrap_or(s);\n'
            '}\n'
            'fn listen(msg: Option<&str>) {\n'
            '    let Some(m) = msg else { return; };\n'
            '    // m.expect("ignored comment")\n'
            '    let _ = m;\n'
            '}\n',
        )
        self.verify()
        self.write(
            live,
            'fn update(v: Option<&str>) {\n'
            '    assert_eq!(v, Some("ok"));\n'
            '    let _ = v.unwrap();\n'
            '}\n'
            'fn listen(v: Option<&str>) {\n'
            '    let _ = v.expect("bad");\n'
            '}\n',
        )
        self.verify('fn update', 'assert_eq!', '.unwrap(', 'fn listen', '.expect(')

    def test_forbidden_desktop_network_db_crates(self):
        self.native()
        self.write('tools/Cargo.toml', '[dependencies]\ntokio = "1"\nreqwest = "0.12"\n')
        self.write('apps/desktop/Cargo.toml', '[dependencies]\nomp-protocol = { path = "protocol" }\n')
        self.write('apps/desktop/Cargo.lock', '[[package]]\nname = "serde_json"\nversion = "1"\n')
        self.write('apps/desktop/rune/window/snapshot.lock', '[[package]]\nname = "rune"\nversion = "0.1"\n')
        self.verify()
        self.write('apps/desktop/Cargo.toml', '[dependencies]\nhttp = { package = "reqwest", version = "0.12" }\n'
                   '[dev-dependencies]\nrusqlite = "0.32"\n')
        self.write('apps/desktop/protocol/Cargo.toml', '[build-dependencies]\ntokio = "1"\n')
        self.write('apps/desktop/Cargo.lock', '[[package]]\nname = "tokio-tungstenite"\nversion = "0.24"\n')
        self.write('apps/desktop/rune/window/snapshot.lock', '[[package]]\nname = "sqlx"\nversion = "0.8"\n')
        self.verify('apps/desktop/Cargo.toml', 'reqwest', 'rusqlite',
                    'apps/desktop/protocol/Cargo.toml', 'tokio',
                    'apps/desktop/Cargo.lock', 'tokio-tungstenite',
                    'apps/desktop/rune/window/snapshot.lock', 'sqlx')

    def test_omp_disk_storage_allowlist_in_rust(self):
        self.native()
        self.write('apps/desktop/src/host.rs',
                   'fn setup(p: &std::path::Path) { let _ = (p.join("agent/models.yml"), p.join("agent/config.yml"), p.join("sessions")); }\n')
        self.write('apps/desktop/protocol/src/policy.rs',
                   'fn blocked(n: &str) -> bool { n == "config.yml" || n == "models.yml" }\n')
        self.write('apps/desktop/src/sessions.rs',
                   'fn read(p: &std::path::Path) { let _ = (p.join("sessions"), "a.jsonl"); }\n')
        self.write('apps/desktop/rune/src/bin/check.rs', 'const F: &str = "W2.jsonl";\n')
        self.write('apps/desktop/rune/window/src/resource.rs', 'const F: &str = "W3.jsonl";\n')
        self.write('apps/desktop/src/session_tests.rs',
                   'fn test_file(p: &std::path::Path) { let _ = (p.join("sessions"), p.join("a.jsonl"), "models.yml"); }\n')
        self.write('apps/desktop/rune/window/src/shell/sidebar/menu.rs',
                   'fn prod() {}\n'
                   '#[cfg(all(test, feature = "snapshot"))]\n#[test]\nfn fixture() {\n'
                   '    let _ = "D:/tmp/a.jsonl";\n    let _ = "models.yml";\n}\n'
                   '#[cfg(test)]\nmod tests { const F: &str = "sessions/x.jsonl"; }\n')
        self.verify()
        self.write('apps/desktop/src/extra.rs',
                   'fn bad(p: &std::path::Path) { let _ = concat!("models", ".yml"); let _ = p.join("sessions"); let _ = "x.jsonl"; }\n')
        self.verify('apps/desktop/src/extra.rs', 'models.yml/config.yml', 'sessions 目录', '.jsonl 会话文件')
        (self.root / 'apps/desktop/src/extra.rs').unlink()
        self.write('apps/desktop/rune/window/src/bad_cfg.rs',
                   '#[cfg(not(test))]\nfn live() { let _ = "config.yml"; }\n')
        self.verify('apps/desktop/rune/window/src/bad_cfg.rs', 'models.yml/config.yml')
        (self.root / 'apps/desktop/rune/window/src/bad_cfg.rs').unlink()
        self.write('apps/desktop/rune/window/src/bad_any.rs',
                   '#[cfg(any(test, feature = "snapshot"))]\nfn live() { let _ = "a.jsonl"; }\n')
        self.verify('apps/desktop/rune/window/src/bad_any.rs', '.jsonl 会话文件')

    def test_rune_window_command_prefix_routing_boundary(self):
        self.native()
        self.write('apps/desktop/rune/window/src/controls.rs',
                   'fn send(s: &str) -> (&str, String) {\n'
                   '    let _ = s.split([\'/\', \'?\', \'#\']);\n'
                   '    let _ = "可用 /btw 重新打开。";\n'
                   '    ("/exit", format!("/resume {s}"))\n'
                   '}\n'
                   'fn icon(k: &str) -> &str { match k { "restore"=>"M4 7", _=>"" } }\n'
                   '#[cfg(test)]\nmod tests { fn ok(s: &str) -> bool { s.starts_with("/resume ") } }\n')
        self.write('apps/desktop/src/wire.rs',
                   'fn allowed(s: &str) -> bool { s == "/new" || s.starts_with("/resume ") }\n')
        self.verify()
        for bad_body, expected in (
            ('fn f(s: &str) -> bool { s.strip_prefix("/btw").is_some() }\n', '"/btw"'),
            ('fn f(s: &str) -> bool { s.strip_prefix(\'?\').is_some() }\n', "'?'"),
            ('fn f(s: &str) -> bool { s.starts_with("/resume ") }\n', '"/resume "'),
            ('fn f(s: &str) -> bool { s.trim() == "/retry" }\n', '"/retry"'),
            ('fn f(s: &str) -> bool { matches!(s, "/new" | "/quit" | "/q" | "/exit") }\n', '"/exit"'),
            ('fn f(s: &str) -> bool { match s { "=>" | "->" => true, _ => false } }\n', '"=>"'),
            ('fn f(s: &str) -> bool { matches!((")", s), (_, "/queue ")) }\n', '"/queue "'),
        ):
            self.write('apps/desktop/rune/window/src/live/bad_cmd.rs', bad_body)
            self.verify('apps/desktop/rune/window/src/live/bad_cmd.rs', 'omp_protocol::commands', expected)


if __name__ == '__main__':
    unittest.main()
