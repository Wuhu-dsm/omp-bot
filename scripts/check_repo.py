"""在仓库根目录核对 3.0 文档链接、命令参数、Electron 隔离边界、纯协议核边界与覆盖清单。"""
import ast
from collections import Counter
from functools import cache
import json
from pathlib import Path
import posixpath
import re
import shlex
import subprocess
import sys
from urllib.parse import unquote, urlsplit

DESKTOP_SRC = 'apps/desktop/src/'
RENDERER = DESKTOP_SRC + 'renderer/'
PROTOCOL_SRC = 'packages/protocol/src/'
KOFFI_ALLOW = DESKTOP_SRC + 'adapter/windows/'
VENDOR_RPC = 'vendor/oh-my-pi/packages/coding-agent/src/rpc.ts'
JS_TS_EXTS = ('.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
PROTOTYPE_EXTS = ('.html', '.htm', '.css', *JS_TS_EXTS)
PROTOTYPE_MANIFESTS = ('package.json', 'package-lock.json', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.toml')
PROTOTYPE_REF = re.compile(r'(?<![\w-])(?:out[/\\]+)?prototypes[/\\]+')
RUN_RPC_MODE = re.compile(
    r'\b(?:import|export)\s*(?:type\s+)?\{[^}]*\brunRpcMode\b'
    r'|\b(?:import|export)\b[^;\n]*\brunRpcMode\b'
    r'|\brunRpcMode\s*\('
)
PACKAGE_DEP_SECTIONS = ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides')
LEGACY_NAMES = {'cargo.toml', 'cargo.lock', 'rust-toolchain', 'rust-toolchain.toml'}
COM_WEBVIEW_MARKERS = ('embeddedbrowserwebview.dll', 'createwebviewenvironmentwithoptionsinternal', 'webview2loader.dll')
DISK_ACCESS = (
    (re.compile(r'\b(?:models|config)\.yml\b'), 'models.yml/config.yml'),
    (re.compile(r"""\bjoin\s*\([^\n]+?['"]sessions['"]\s*\)|['"]sessions[/\\]"""), 'sessions 目录'),
    (re.compile(r'\.jsonl\b'), '.jsonl 会话文件'),
)
RENDER_IMPORT = re.compile(
    r"""(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]"""
    r"""(?:electron(?:['"/])|node:|koffi(?:['"/])|sharp(?:['"/])"""
    r"""|(?:fs|child_process|net|http|https|worker_threads)(?:['"/])"""
    r"""|(?:\.\./)+(?:main|adapter|preload)(?:['"/]))"""
)
PROTOCOL_IMPORT = re.compile(
    r"""(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]"""
    r"""(?:electron(?:['"/])|node:|koffi(?:['"/])|sharp(?:['"/])"""
    r"""|(?:fs|child_process|net|http|https|worker_threads)(?:['"/])"""
    r"""|(?:\.\./)+apps/desktop(?:['"/]))"""
)
KOFFI_IMPORT = re.compile(r"""(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]koffi(?:['"/])""")
LOOSEN_ELECTRON = re.compile(
    r'\b(?:nodeIntegration(?:InWorker|InSubFrames)?\s*:\s*true|sandbox\s*:\s*false'
    r'|contextIsolation\s*:\s*false|webSecurity\s*:\s*false|allowRunningInsecureContent\s*:\s*true)\b'
)
HTML_COMMENT_RE = re.compile(r'<!--.*?-->', re.S)
LOCKED_OMP_RE = re.compile(r'锁定\s*\[?(?:OMP|Fork)\s*提交\s*([0-9a-f]{7,40})', re.I)


def strip_c_comments(text):
    """剥离 JS/TS/C 类行注释和块注释，保留字符串与模板字符串内容。"""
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


def read(path):
    return Path(path).read_text(encoding='utf-8-sig')


@cache
def headings(path):
    titles = re.findall(r'^#{1,6}[ \t]+(.+)$', read(path), re.M)
    seen = Counter()
    slugs = set()
    for title in titles:
        base = re.sub(r'[^\w -]', '', title.lower()).strip().replace(' ', '-')
        count = seen[base]
        seen[base] += 1
        slugs.add(base if count == 0 else f'{base}-{count}')
    return slugs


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
    else:
        yield f'无效锚点 {url}'


def split_args(text):
    try:
        return shlex.split(text, posix=True)
    except ValueError:
        return text.split()


def _record_argument(call, bucket):
    flags, required, optional = bucket
    for arg in call.args:
        if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
            options = {k.arg: k.value.value for k in call.keywords if isinstance(k.value, ast.Constant)}
            if arg.value.startswith('-'):
                toggle = options.get('action') in ('store_true', 'store_false', 'count')
                flags[arg.value] = options.get('nargs', 0 if toggle else 1)
            elif (nargs := options.get('nargs')) is None:
                required.append(arg.value)
            elif nargs in ('?', '*'):
                optional += 1
            elif nargs == '+':
                required.append(arg.value)
                optional += 999
            elif isinstance(nargs, int):
                required.extend([arg.value] * nargs)
    return flags, required, optional


@cache
def arguments(script):
    """仅提取本仓库直接声明的 argparse 参数与子命令，不执行受检代码。"""
    tree = ast.parse(read(script), filename=script)
    root = ({}, [], 0)
    subcommands = {}
    parser_vars = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
            func = node.value.func
            if isinstance(func, ast.Attribute) and func.attr == 'add_parser' and node.value.args:
                first = node.value.args[0]
                if isinstance(first, ast.Constant) and isinstance(first.value, str):
                    subcommands.setdefault(first.value, ({}, [], 0))
                    for target in node.targets:
                        if isinstance(target, ast.Name):
                            parser_vars[target.id] = first.value
        elif (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
              and node.func.attr == 'add_parser' and node.args):
            first = node.args[0]
            if isinstance(first, ast.Constant) and isinstance(first.value, str):
                subcommands.setdefault(first.value, ({}, [], 0))
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
            func = node.value.func
            if (isinstance(func, ast.Attribute)
                    and func.attr in ('add_argument_group', 'add_mutually_exclusive_group')
                    and isinstance(func.value, ast.Name) and func.value.id in parser_vars):
                for target in node.targets:
                    if isinstance(target, ast.Name):
                        parser_vars[target.id] = parser_vars[func.value.id]
    for call in ast.walk(tree):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)
                and call.func.attr == 'add_argument'):
            continue
        owner = call.func.value.id if isinstance(call.func.value, ast.Name) else None
        if owner in parser_vars:
            name = parser_vars[owner]
            subcommands[name] = _record_argument(call, subcommands[name])
        else:
            root = _record_argument(call, root)
    return root, subcommands


def check_arguments(script, args):
    (flags, required, optional), subcommands = arguments(script)
    flags, required = dict(flags), list(required)
    index = count = 0
    sub_matched = False
    while index < len(args):
        arg = args[index]
        index += 1
        if not arg.startswith('-'):
            if subcommands and not sub_matched:
                if arg not in subcommands:
                    yield f'未声明子命令 {arg}'
                    return
                sub_flags, sub_req, sub_opt = subcommands[arg]
                flags.update(sub_flags)
                required.extend(sub_req)
                optional += sub_opt
                sub_matched = True
                continue
            count += 1
            continue
        flag, attached, value = arg.partition('=')
        if flag not in flags:
            yield f'未声明开关 {flag}'
            continue
        needed = flags[flag]
        values = int(bool(attached and value))
        if not attached:
            if needed == '?':
                if index < len(args) and not args[index].startswith('-'):
                    values += 1
                    index += 1
            elif needed == '*':
                while index < len(args) and not args[index].startswith('-'):
                    values += 1
                    index += 1
            else:
                while index < len(args) and not args[index].startswith('-') and (needed == '+' or values < needed):
                    values += 1
                    index += 1
        invalid = (
            (needed == '+' and not values)
            or (needed == '?' and values > 1)
            or (needed not in ('+', '?', '*') and values != needed)
            or (attached and not value)
        )
        if invalid:
            yield f'开关 {flag} 参数数量有误'
    if subcommands and not sub_matched:
        yield f'缺少子命令 {sorted(subcommands)}'
    if not len(required) <= count <= len(required) + optional:
        yield f'位置参数应为 {required}'


def _match_command(text, *, full=True):
    text = text.strip()
    if full:
        if match := re.fullmatch(r'(?:py -3|python3?)(?:\s+(?:-B|-X\s+utf8))*\s+([\w./-]+\.py)( .*)?', text):
            yield 'py', match[1], split_args(match[2] or '')
            return
    else:
        for match in re.finditer(r'\b(?:py -3|python3?)(?:\s+(?:-B|-X\s+utf8))*\s+([\w./-]+\.py)(?:[ \t]+([^\r\n`]+))?', text):
            yield 'py', match[1], split_args(match[2] or '')
            return
    if match := re.search(r'\bbun run ([\w:-]+)', text):
        yield 'task', match[1], []
    elif match := re.search(r'\bbun (?:--no-install )?test (?:--[\w-]+ )*([\w.-]+/[\w./-]+)', text):
        yield 'bun', match[1], []
    elif full and (match := re.match(r'bun (?:test )?([\w.-]+/[\w./-]+)', text)):
        yield 'bun', match[1], []


def commands(line):
    spans = re.findall(r'`([^`\n]+)`', line)
    for text in spans:
        yield from _match_command(text, full=True)
    remainder = re.sub(r'`[^`\n]+`', ' ', line).strip()
    if remainder:
        yield from _match_command(remainder, full=False)


def strip_html_comments_keep_lines(text):
    return HTML_COMMENT_RE.sub(lambda m: '\n' * m[0].count('\n'), text)


def extract_links(text):
    refs = {m[1].lower(): m[2] for m in re.finditer(r'^\[([^\]]+)\]:\s*<?([^>\s]+)>?', text, re.M)}
    for number, line in enumerate(text.splitlines(), 1):
        for url in re.findall(r'\]\(<([^>]+)>\)', line):
            yield number, url
        for url in re.findall(r'\]\(([^)<\s]+)\)', line):
            yield number, url
        for key in re.findall(r'\[[^\]]+\]\[([^\]]+)\]', line):
            if key.lower() in refs:
                yield number, refs[key.lower()]


def submodule_sha(path='vendor/oh-my-pi'):
    try:
        out = subprocess.check_output(['git', 'ls-files', '-s', '--', path], text=True)
    except (OSError, subprocess.CalledProcessError):
        return None
    parts = out.strip().split()
    return parts[1] if len(parts) >= 2 and parts[0] == '160000' else None


def check_docs(docs, files, dirs):
    tasks = json.loads(read('package.json')).get('scripts', {}) if 'package.json' in files else {}
    locked_sha = submodule_sha()
    for doc in docs:
        cleaned = strip_html_comments_keep_lines(read(doc))
        for number, url in extract_links(cleaned):
            for error in check_link(doc, url, files, dirs):
                yield f'{doc}:{number} {error}'
        for number, line in enumerate(cleaned.splitlines(), 1):
            at = f'{doc}:{number}'
            if doc == 'AGENTS.md':
                for path in re.findall(r'`((?:apps|packages|docs|scripts|experiments|prototypes)/[\w./-]+)`', line):
                    if path not in files and path.rstrip('/') not in dirs:
                        # 仅当工作区已建成该顶层目录或指向 docs/scripts 时强制要求路径存在，
                        # 避免 M0 尚未建立 apps/desktop/src/ 时阻断规格落地。
                        top = path.split('/', 1)[0]
                        if top in ('docs', 'scripts', 'experiments', 'prototypes') or top in dirs:
                            yield f'{at} 根指令引用了不存在的路径 {path}'
            if locked_sha and (match := LOCKED_OMP_RE.search(line)):
                stated = match[1].lower()
                if not locked_sha.startswith(stated):
                    yield f'{at} 声明的锁定提交 {stated} 与子模块指针 {locked_sha[:7]} 不一致'
            for kind, name, args in commands(line):
                if kind == 'task':
                    if name not in tasks:
                        yield f'{at} 根 package.json 未声明 bun run {name}'
                elif name not in files and not (kind == 'bun' and name in dirs):
                    yield f'{at} 命令入口不存在 {name}'
                elif kind == 'py':
                    for error in check_arguments(name, args):
                        yield f'{at} {name} {error}'


def check_ignored_tracked():
    """拦截已被 .gitignore 忽略但仍被 Git 跟踪的路径。"""
    paths = subprocess.check_output(['git', 'ls-files', '-z', '-ci', '--exclude-standard'])
    for path in paths.decode().split('\0'):
        if path:
            yield f'{path} 已被 .gitignore 忽略但仍被跟踪，请执行 git rm --cached -- {path}，不要提交忽略文件'


def _is_test_file(lower):
    return lower.endswith(('.test.ts', '.test.tsx', '.spec.ts', '.spec.tsx')) or '/__tests__/' in lower


def check_3_0_boundaries(files):
    for path in sorted(files):
        lower = path.lower()
        filename = Path(lower).name
        if path.endswith('.patch'):
            yield f'{path} 主仓库禁止提交补丁文件，请使用 vendor/oh-my-pi 并保持零改动优先'
        in_own_code = lower.startswith(('apps/', 'packages/', 'experiments/', 'scripts/'))
        if (
            in_own_code and (lower.endswith('.rs') or filename in LEGACY_NAMES or '/.cargo/' in f'/{lower}')
            or lower in LEGACY_NAMES or lower.startswith(('.cargo/', 'apps/desktop/rune/', 'experiments/native-selection/rune/'))
        ):
            yield f'{path} 3.0 禁止引入 Rust、Rune 或 Cargo 入口'
        if lower.startswith(RENDERER) and not path.startswith(RENDERER):
            yield f'{path} 渲染目录须使用规范的小写路径 {RENDERER.rstrip("/")}'
        if lower.startswith(('prototypes/', 'out/prototypes/')) and (
            filename in PROTOTYPE_MANIFESTS or lower.endswith(PROTOTYPE_EXTS)
        ):
            yield f'{path} 一次性 Web 原型请放入已忽略的 out/prototypes/<slice>/，不要提交进仓库'
        if lower.startswith(('apps/desktop/', 'packages/')) and lower.endswith(JS_TS_EXTS):
            code = strip_c_comments(read(path))
            low_code = code.lower()
            is_test = _is_test_file(lower)
            if PROTOTYPE_REF.search(code):
                yield f'{path} 桌面与协议源码禁止引用原型目录，请将签收规格在正式代码中实现'
            if lower.startswith(RENDERER) and not is_test and RENDER_IMPORT.search(code):
                yield f'{path} 渲染层只能经 preload 白名单调用桌面或系统能力'
            if lower.startswith(PROTOCOL_SRC) and not is_test and PROTOCOL_IMPORT.search(code):
                yield f'{path} packages/protocol 必须保持纯 TypeScript，禁止依赖 Electron、Node 或桌面壳'
            if path.startswith(DESKTOP_SRC) and not is_test and not path.startswith(KOFFI_ALLOW) and KOFFI_IMPORT.search(code):
                yield f'{path} koffi 仅允许在 {KOFFI_ALLOW} 中封装使用'
            if lower.startswith('apps/desktop/') and not is_test and LOOSEN_ELECTRON.search(code):
                yield f'{path} 禁止放宽 Electron 渲染器安全配置'
            if RUN_RPC_MODE.search(code):
                yield f'{path} 3.0 桌面禁止调用或导入 runRpcMode'
            if any(mark in low_code for mark in COM_WEBVIEW_MARKERS):
                yield f'{path} 3.0 禁止使用 COM WebView2，外链与 HTML 预览统一使用隔离 WebContentsView'
            if path.startswith((DESKTOP_SRC, PROTOCOL_SRC)) and not is_test:
                for pattern, purpose in DISK_ACCESS:
                    if pattern.search(code):
                        yield f'{path} 3.0 禁止桌面或协议代码直接读写 OMP {purpose}，请通过原生只读查询通道获取'
        if filename == 'package.json':
            package = json.loads(read(path))
            for key in PACKAGE_DEP_SECTIONS:
                if 'electron' in package.get(key, {}) and (path != 'apps/desktop/package.json' or key != 'devDependencies'):
                    yield f'{path} electron 仅允许在 apps/desktop/package.json 的 devDependencies 中锁定（{key}）'
    if Path(VENDOR_RPC).is_file() and RUN_RPC_MODE.search(strip_c_comments(read(VENDOR_RPC))):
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
    active_3_0 = 'docs/3.0' in dirs or 'scripts/omp/catalog.mts' in files
    if active_3_0:
        errors.extend(check_3_0_boundaries(files))
    if 'docs/3.0' in dirs:
        from check_coverage import load
        try:
            load()
        except (OSError, ValueError, IndexError) as error:
            errors.append(f'里程碑清单有误 {error}')
    if errors:
        sys.exit('\n'.join(errors))
    print(f'3.0 静态检查通过，{len(docs)} 份文档，架构边界{"已检查" if active_3_0 else "不适用"}。未运行产品验收。')


if __name__ == '__main__':
    main()
