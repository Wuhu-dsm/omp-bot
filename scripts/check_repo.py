"""在仓库根目录核对本地文档、命令和原生依赖。不导入或执行受检脚本。"""
import ast
from functools import cache
import json
from pathlib import Path
import posixpath
import re
import subprocess
import sys
import tomllib
from urllib.parse import unquote, urlsplit

MATRIX = 'docs/2.0/native-selection/testing.md'
PROVE = 'experiments/native-selection/prove.py'
WEB = {'wry', 'webview2-com', 'webview2-sys', 'webkit2gtk', 'tauri-runtime-wry', 'cef'}
WEBVIEW_MODULE = 'apps/desktop/rune/window/src/live/webview.rs'
LIVE_MOD = 'apps/desktop/rune/window/src/live/mod.rs'
VENDOR_RPC = 'vendor/oh-my-pi/packages/coding-agent/src/rpc.ts'
WEBVIEW_MARKERS = ('EmbeddedBrowserWebView.dll', 'CreateWebViewEnvironmentWithOptionsInternal')
FORBIDDEN_WEBVIEW_APIS = (
    'AddHostObjectToScript',
    'add_WebMessageReceived',
    'PostWebMessageAsJson',
    'PostWebMessageAsString',
    'SetVirtualHostNameToFolderMapping',
    'webview2loader.dll',
)
PROTOTYPE_EXTS = ('.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx')
PROTOTYPE_MANIFESTS = ('package.json', 'package-lock.json', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.toml')
DESKTOP_CODE_EXTS = ('.rs', '.toml', '.json', '.py', '.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
JS_TS_EXTS = ('.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
PROTOTYPE_REF = re.compile(r'(?<![\w-])(?:out[/\\]+)?prototypes[/\\]+')
RUN_RPC_MODE = re.compile(
    r'\b(?:import|export)\s*(?:type\s+)?\{[^}]*\brunRpcMode\b'
    r'|\b(?:import|export)\b[^;\n]*\brunRpcMode\b'
    r'|\brunRpcMode\s*\('
)
CROSS_CRATE_PATH_ATTR = re.compile(r'#\s*\[\s*path\s*=\s*"([^"]*[/\\]src[/\\][^"]*)"\s*\]')
BARE_PANIC_RE = re.compile(r'\.unwrap\s*\(|\.expect\s*\(|\bassert(?:_eq|_ne)?\s*!')
CARGO_DEP_SECTIONS = ('dependencies', 'dev-dependencies', 'build-dependencies')


def _is_ident_char(ch):
    return ch.isalnum() or ch == '_'


def strip_rust_code(text, *, mask_strings=False):
    """剥离 Rust 行注释和可嵌套块注释，按需保留或遮蔽字符串与字符字面量。"""
    out = []
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ''
        if ch == '/' and nxt == '/':
            i += 2
            while i < n and text[i] != '\n':
                i += 1
            out.append(' ')
            continue
        if ch == '/' and nxt == '*':
            depth = 1
            i += 2
            while i < n and depth:
                if text[i] == '/' and i + 1 < n and text[i + 1] == '*':
                    depth += 1
                    i += 2
                elif text[i] == '*' and i + 1 < n and text[i + 1] == '/':
                    depth -= 1
                    i += 2
                else:
                    if text[i] == '\n':
                        out.append('\n')
                    i += 1
            out.append(' ')
            continue
        if ch in ('r', 'b', 'c') and (i == 0 or not _is_ident_char(text[i - 1])):
            j = i + 2 if (ch in ('b', 'c') and nxt == 'r') else (i + 1 if ch == 'r' else i)
            if j > i:
                hashes = 0
                while j + hashes < n and text[j + hashes] == '#':
                    hashes += 1
                if j + hashes < n and text[j + hashes] == '"':
                    end_delim = '"' + '#' * hashes
                    start = j + hashes + 1
                    out.append(text[i:start])
                    i = start
                    while i < n and not text.startswith(end_delim, i):
                        c = text[i]
                        out.append(c if (not mask_strings or c == '\n') else ' ')
                        i += 1
                    if text.startswith(end_delim, i):
                        out.append(end_delim)
                        i += len(end_delim)
                    continue
        if ch == '"':
            out.append('"')
            i += 1
            while i < n:
                c = text[i]
                if c == '\\' and i + 1 < n:
                    out.append(text[i:i + 2] if not mask_strings else ('\n' if text[i + 1] == '\n' else '  '))
                    i += 2
                elif c == '"':
                    out.append('"')
                    i += 1
                    break
                else:
                    out.append(c if (not mask_strings or c == '\n') else ' ')
                    i += 1
            continue
        if ch == "'":
            end = None
            if nxt == '\\' and i + 2 < n:
                if text[i + 2] == 'u' and i + 3 < n and text[i + 3] == '{':
                    close = text.find('}', i + 4)
                    if close != -1 and close + 1 < n and text[close + 1] == "'":
                        end = close + 2
                elif text[i + 2] == 'x' and i + 5 < n and text[i + 5] == "'":
                    end = i + 6
                elif i + 3 < n and text[i + 3] == "'":
                    end = i + 4
            elif i + 2 < n and text[i + 1] not in ("'", '\n') and text[i + 2] == "'":
                end = i + 3
            if end is not None:
                lit = text[i:end]
                out.append(lit if not mask_strings else "'" + ' ' * (len(lit) - 2) + "'")
                i = end
                continue
        out.append(ch)
        i += 1
    return ''.join(out)


def strip_c_comments(text):
    """剥离 JS/TS 行注释和块注释，保留字符串与模板字符串内容。"""
    out = []
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ''
        if ch == '/' and nxt == '/':
            i += 2
            while i < n and text[i] != '\n':
                i += 1
            out.append(' ')
            continue
        if ch == '/' and nxt == '*':
            i += 2
            while i < n and not (text[i] == '*' and i + 1 < n and text[i + 1] == '/'):
                if text[i] == '\n':
                    out.append('\n')
                i += 1
            if i < n:
                i += 2
            out.append(' ')
            continue
        if ch in ('"', "'", '`'):
            quote = ch
            out.append(quote)
            i += 1
            while i < n:
                c = text[i]
                if c == '\\' and i + 1 < n:
                    out.append(text[i:i + 2])
                    i += 2
                elif c == quote:
                    out.append(quote)
                    i += 1
                    break
                else:
                    out.append(c)
                    i += 1
            continue
        out.append(ch)
        i += 1
    return ''.join(out)


def extract_rust_fn_bodies(masked_code, names):
    """在已剥离注释并遮蔽字符串的 Rust 源码中提取目标函数体。"""
    target = '|'.join(re.escape(name) for name in names)
    pattern = re.compile(rf'\bfn\s+({target})\s*(?:<[^>]*>)?\s*\(')
    for match in pattern.finditer(masked_code):
        idx = match.end() - 1
        paren = 0
        while idx < len(masked_code):
            c = masked_code[idx]
            if c == '(':
                paren += 1
            elif c == ')':
                paren -= 1
                if paren == 0:
                    idx += 1
                    break
            idx += 1
        else:
            continue
        brace = -1
        while idx < len(masked_code):
            c = masked_code[idx]
            if c == ';':
                break
            if c == '{':
                brace = idx
                break
            idx += 1
        if brace == -1:
            continue
        depth = 0
        end = brace
        while end < len(masked_code):
            c = masked_code[end]
            if c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0:
                    yield match[1], masked_code[brace:end + 1]
                    break
            end += 1


@cache
def read(path):
    return Path(path).read_text(encoding='utf-8-sig')


@cache
def headings(path):
    titles = re.findall(r'^#{1,6}[ \t]+(.+)$', read(path), re.M)
    return {re.sub(r'[^\w -]', '', title.lower()).strip().replace(' ', '-') for title in titles}


def check_link(doc, url, files, dirs):
    target = urlsplit(url)
    if target.scheme or target.netloc:
        return
    path = unquote(target.path)
    path = posixpath.normpath(posixpath.join(posixpath.dirname(doc), path)) if path else doc
    if path not in files and path not in dirs:
        yield f'本地目标不存在或大小写不符 {url}'
        return
    anchor = unquote(target.fragment)
    if not anchor or path in dirs:
        return
    if path.endswith('.md'):
        if anchor not in headings(path):
            yield f'找不到标题 {url}'
    elif lines := re.fullmatch(r'L(\d+)(?:-L(\d+))?', anchor):
        if not 1 <= int(lines[1]) <= int(lines[2] or lines[1]) <= len(read(path).splitlines()):
            yield f'行号越界 {url}'


@cache
def arguments(script):
    """仅提取本仓库直接声明的参数数量，不执行受检代码。"""
    flags, positions = {}, []
    for call in ast.walk(ast.parse(read(script), filename=script)):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)
                and call.func.attr == 'add_argument'):
            continue
        for arg in call.args:
            if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                if arg.value.startswith('-'):
                    options = {k.arg: k.value.value for k in call.keywords if isinstance(k.value, ast.Constant)}
                    toggle = options.get('action') in ('store_true', 'store_false', 'count')
                    flags[arg.value] = options.get('nargs', 0 if toggle else 1)
                elif not any(k.arg == 'nargs' for k in call.keywords):
                    positions.append(arg.value)
    return flags, positions


def check_arguments(script, args):
    flags, positions = arguments(script)
    index = count = 0
    while index < len(args):
        arg = args[index]
        index += 1
        if not arg.startswith('-'):
            count += 1
            continue
        flag, attached, value = arg.partition('=')
        if flag not in flags:
            yield f'未声明开关 {flag}'
            continue
        needed = flags[flag]
        values = int(bool(attached and value))
        if not attached:
            while index < len(args) and not args[index].startswith('-') and (needed == '+' or values < needed):
                values += 1
                index += 1
        if (needed == '+' and not values) or (needed != '+' and values != needed) or (attached and not value):
            yield f'开关 {flag} 参数数量有误'
    if count != len(positions):
        yield f'位置参数应为 {positions}'


def commands(line):
    # 只读行内代码和独占一行的命令，不把散落在说明里的开关拼成一次调用。
    for text in re.findall(r'`([^`\n]+)`', line) or [line.strip()]:
        if match := re.fullmatch(r'(?:py -3|python3?)(?: -B)?(?: -X utf8)? ([\w./-]+\.py)( .*)?', text):
            yield 'py', match[1], (match[2] or '').split()
        elif match := re.match(r'bun run ([\w:-]+)', text):
            yield 'task', match[1], []
        elif match := re.match(r'bun (?:test )?([\w.-]+/[\w./-]+)', text):
            yield 'bun', match[1], []


def check_docs(docs, files, dirs):
    tasks = json.loads(read('package.json')).get('scripts', {}) if 'package.json' in files else {}
    protected = False
    for doc in docs:
        for number, line in enumerate(read(doc).splitlines(), 1):
            at = f'{doc}:{number}'
            if doc == 'AGENTS.md':
                for path in re.findall(r'`((?:apps|packages|docs|scripts|experiments|prototypes)/[\w./-]+)`', line):
                    if path not in files and path.rstrip('/') not in dirs:
                        yield f'{at} 根指令引用了不存在的路径 {path}'
            for url in re.findall(r'\]\(([^)\s]+)\)', line):
                for error in check_link(doc, url, files, dirs):
                    yield f'{at} {error}'
            for kind, name, args in commands(line):
                if kind == 'task':
                    if name not in tasks:
                        yield f'{at} 根 package.json 未声明 bun run {name}'
                elif name not in files and not (kind == 'bun' and name in dirs):
                    yield f'{at} 命令入口不存在 {name}'
                elif kind == 'py':
                    for error in check_arguments(name, args):
                        yield f'{at} {name} {error}'
                    if doc == MATRIX and name == PROVE and {'--switch-control', '--ownership'} <= set(args):
                        protected = True
    if (MATRIX in docs or PROVE in files) and not protected:
        yield f'{MATRIX} 输入验收须包含 {PROVE} --switch-control --ownership'


def check_ignored_tracked():
    """`.gitignore` 拦不住已经跟踪的路径。强制加入的忽略文件必须取消跟踪。"""
    paths = subprocess.check_output(['git', 'ls-files', '-z', '-ci', '--exclude-standard'])
    for path in paths.decode().split('\0'):
        if path:
            yield f'{path} 已被 .gitignore 忽略但仍被跟踪，请执行 git rm --cached -- {path}，不要提交忽略文件'


def check_native(files):
    for path in sorted(files):
        if path.startswith('apps/desktop/src/renderer/'):
            yield f'{path} 原生桌面禁用旧 renderer，请按 Rust + Rune 接入'
        if (path.startswith('prototypes/') or path.startswith('out/prototypes/')) and (
            Path(path).name in PROTOTYPE_MANIFESTS or path.endswith(PROTOTYPE_EXTS)
        ):
            yield f'{path} 一次性 Web 原型请放入已忽略的 out/prototypes/<slice>/，不要提交进仓库'
        if path.startswith('apps/desktop/') and path.endswith(DESKTOP_CODE_EXTS):
            text = read(path)
            if PROTOTYPE_REF.search(text):
                yield f'{path} 原生桌面禁止引用原型目录，请将确认后的规格用 Rust + Rune 实现'
            if path.endswith('.rs'):
                code = strip_rust_code(text)
            elif path.endswith(JS_TS_EXTS):
                code = strip_c_comments(text)
            else:
                code = re.sub(r'(?m)^\s*//.*$', '', text)
            if path == WEBVIEW_MODULE:
                for api in FORBIDDEN_WEBVIEW_APIS:
                    if api.lower() in code.lower():
                        yield f'{path} M2.5 隔离 WebView2 禁止调用或暴露 {api}'
            elif Path(path).name == 'webview.rs' or any(mark in code for mark in WEBVIEW_MARKERS):
                yield f'{path} WebView2 动态加载仅允许隔离在 {WEBVIEW_MODULE}'
            if RUN_RPC_MODE.search(code):
                yield f'{path} 原生桌面禁止调用或导入 runRpcMode'
            if path.startswith('apps/desktop/rune/') and path.endswith('.rs'):
                for match in CROSS_CRATE_PATH_ATTR.finditer(code):
                    rel = match[1].replace('\\', '/')
                    target = posixpath.normpath(posixpath.join(posixpath.dirname(path), rel))
                    if not target.startswith('apps/desktop/rune/'):
                        yield f'{path} 禁止跨 crate #[path = "{match[1]}"] 指向 rune/ 外部 ({target})'
            if path == LIVE_MOD:
                masked = strip_rust_code(text, mask_strings=True)
                for fn_name, body in extract_rust_fn_bodies(masked, ('listen', 'update')):
                    hits = sorted({m[0].strip() for m in BARE_PANIC_RE.finditer(body)})
                    if hits:
                        yield f'{path} fn {fn_name} 禁止使用裸 panic/断言：{", ".join(hits)}'
        if path.endswith('/package.json') or path == 'package.json':
            package = json.loads(read(path))
            for key in ('dependencies', 'devDependencies', 'optionalDependencies'):
                if 'electron' in package.get(key, {}):
                    yield f'{path} 原生桌面禁止引入 electron'
        if path.endswith('/Cargo.toml') or path == 'Cargo.toml':
            manifest = tomllib.loads(read(path))
            tables = [manifest, manifest.get('workspace', {}), *manifest.get('target', {}).values()]
            for table in tables:
                if not isinstance(table, dict):
                    continue
                for section in CARGO_DEP_SECTIONS:
                    for name, dep in table.get(section, {}).items():
                        crate = dep.get('package', name) if isinstance(dep, dict) else name
                        if crate in WEB:
                            yield f'{path} 原生桌面禁用 {crate}，请按 Rust + Rune 接入'
        if path.endswith('/Cargo.lock') or path == 'Cargo.lock' or (
            path.startswith('apps/desktop/') and path.endswith('/snapshot.lock')
        ):
            lock = tomllib.loads(read(path))
            for pkg in lock.get('package', []):
                crate = pkg.get('name')
                if crate in WEB:
                    yield f'{path} 锁文件包含禁用依赖 {crate}，请按 Rust + Rune 接入'
    vendor_rpc = Path(VENDOR_RPC)
    if vendor_rpc.is_file():
        code = strip_c_comments(read(VENDOR_RPC))
        if RUN_RPC_MODE.search(code):
            yield f'{VENDOR_RPC} 禁止调用或导入 runRpcMode'


def main():
    paths = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    files = {p for p in paths.decode().split('\0') if p and Path(p).is_file() and not Path(p).is_symlink()}
    dirs = {parent.as_posix() for p in files for parent in Path(p).parents}
    docs = sorted(p for p in files if p in ('AGENTS.md', 'README.md') or
                  (p.startswith('docs/') and p.endswith('.md')))
    if 'AGENTS.md' not in docs:
        sys.exit('请在含 AGENTS.md 的仓库根目录运行')
    errors = list(check_docs(docs, files, dirs))
    errors.extend(check_ignored_tracked())
    native = 'docs/2.0' in dirs or 'scripts/m0/run.py' in files or PROVE in files
    if native:
        errors.extend(check_native(files))
    if 'scripts/m0/run.py' in files:
        from check_coverage import load
        try:
            load()
        except (OSError, ValueError, IndexError) as error:
            errors.append(f'里程碑清单有误 {error}')
    if errors:
        sys.exit('\n'.join(errors))
    print(f'静态检查通过，{len(docs)} 份文档，原生边界{"已检查" if native else "不适用"}。未运行产品验收。')


if __name__ == '__main__':
    main()
