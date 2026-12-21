"""在仓库根目录核对本地文档、命令和原生依赖。不导入或执行受检脚本。"""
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
import tomllib
from urllib.parse import unquote, urlsplit

MATRIX = 'docs/2.0/native-selection/testing.md'
PROVE = 'experiments/native-selection/prove.py'
WEB = {'wry', 'webview2-com', 'webview2-sys', 'webkit2gtk', 'tauri-runtime-wry', 'cef', 'tauri', 'libcef'}
FORBIDDEN_DESKTOP_CRATES = {
    'reqwest', 'hyper', 'ureq', 'tungstenite', 'tokio-tungstenite',
    'rusqlite', 'sqlx', 'tokio',
}
OMP_CONFIG_FILE_RE = re.compile(r'\b(?:models|config)\.yml\b')
OMP_CONFIG_ALLOW = {'apps/desktop/src/host.rs', 'apps/desktop/protocol/src/policy.rs'}
OMP_SESSION_DIR_RE = re.compile(r'\bjoin\s*\(\s*"sessions"\s*\)|"[^"\n]*sessions[/\\]')
OMP_SESSION_DIR_ALLOW = {'apps/desktop/src/sessions.rs', 'apps/desktop/src/host.rs'}
OMP_JSONL_RE = re.compile(r'\.jsonl\b')
OMP_JSONL_ALLOW = {
    'apps/desktop/src/sessions.rs',
    'apps/desktop/rune/src/bin/check.rs',
    'apps/desktop/rune/window/src/resource.rs',
}
RUNE_WINDOW_SRC = 'apps/desktop/rune/window/src/'
CMD_LITERAL = r'(?:"(?:/btw|/btw |/queue |/retry|/resume |/exit|/quit|/q|/new|=>|->)"|\'\?\')'
CMD_PREFIX_CALL_RE = re.compile(rf'\.(?:strip_prefix|starts_with)\s*\(\s*({CMD_LITERAL})')
CMD_EQ_RE = re.compile(rf'(?:==|!=)\s*({CMD_LITERAL})|({CMD_LITERAL})\s*(?:==|!=)')
CMD_LITERAL_RE = re.compile(CMD_LITERAL)
CMD_MATCHES_RE = re.compile(r'\bmatches!\s*\(')
CMD_MATCH_ARM_RE = re.compile(rf'(?:^|[\s{{|,(])({CMD_LITERAL})\s*(?:\||=>|if\b)', re.M)
CFG_ATTR_RE = re.compile(r'#\s*\[\s*cfg\s*\(')
WEBVIEW_MODULE = 'apps/desktop/rune/window/src/live/webview.rs'
LIVE_MOD = 'apps/desktop/rune/window/src/live/mod.rs'
VENDOR_RPC = 'vendor/oh-my-pi/packages/coding-agent/src/rpc.ts'
WEBVIEW_MARKERS = ('embeddedbrowserwebview.dll', 'createwebviewenvironmentwithoptionsinternal')
FORBIDDEN_WEBVIEW_APIS = (
    'AddHostObjectToScript',
    'add_WebMessageReceived',
    'PostWebMessageAsJson',
    'PostWebMessageAsString',
    'SetVirtualHostNameToFolderMapping',
    'webview2loader.dll',
)
# ICoreWebView2 虚表禁用槽位：34/35 WebMessageReceived、36/37 PostWebMessage*、49/50 *HostObject*。
FORBIDDEN_WEBVIEW_SLOTS = ('34', '35', '36', '37', '49', '50')
FORBIDDEN_SLOT_RE = re.compile(
    r'\b(?:slot|register_event|unregister_event)\s*\([^,)]+,\s*(' + '|'.join(FORBIDDEN_WEBVIEW_SLOTS) + r')\b'
)
CONCAT_RE = re.compile(r'\bconcat!\s*\(([^)]*)\)', re.S)
PROTOTYPE_EXTS = ('.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx')
PROTOTYPE_MANIFESTS = ('package.json', 'package-lock.json', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.toml')
DESKTOP_CODE_EXTS = ('.rs', '.toml', '.json', '.py', '.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
NATIVE_SCAN_EXTS = ('.rs', '.c', '.cc', '.cpp', '.h', '.hpp', '.ps1', '.cs')
JS_TS_EXTS = ('.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
PROTOTYPE_REF = re.compile(r'(?<![\w-])(?:out[/\\]+)?prototypes[/\\]+')
RUN_RPC_MODE = re.compile(
    r'\b(?:import|export)\s*(?:type\s+)?\{[^}]*\brunRpcMode\b'
    r'|\b(?:import|export)\b[^;\n]*\brunRpcMode\b'
    r'|\brunRpcMode\s*\('
)
CROSS_CRATE_PATH_ATTR = re.compile(r'#\s*\[\s*path\s*=\s*"([^"]*[/\\]src[/\\][^"]*)"\s*\]')
BARE_PANIC_RE = re.compile(r'\.unwrap\s*\(|\.expect\s*\(|\bassert(?:_eq|_ne)?\s*!')
DEP_SECTIONS = ('dependencies', 'dev-dependencies', 'build-dependencies')
PACKAGE_DEP_SECTIONS = ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides')
HTML_COMMENT_RE = re.compile(r'<!--.*?-->', re.S)
LOCKED_FORK_RE = re.compile(r'锁定\s*\[?Fork\s*提交\s*([0-9a-f]{7,40})', re.I)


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
                    out.append(text[i:i + 2] if not mask_strings else (' \n' if text[i + 1] == '\n' else '  '))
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


def strip_comments(path, text):
    if path.lower().endswith('.rs'):
        return strip_rust_code(text)
    if path.lower().endswith(JS_TS_EXTS + ('.c', '.cc', '.cpp', '.h', '.hpp', '.cs')):
        return strip_c_comments(text)
    return re.sub(r'(?m)^\s*//.*$', '', text)


def collapse_concats(code):
    """把 concat!("a", "b") 合并为连续片段，避免字面量拆分绕过边界检查。"""
    def join(match):
        parts = re.findall(r'"([^"\\]*(?:\\.[^"\\]*)*)"', match[1])
        return '"' + ''.join(parts) + '"' if parts else match[0]
    return CONCAT_RE.sub(join, code)


def is_rust_test_file(path):
    name = Path(path).name
    return name == 'tests.rs' or name.endswith('_tests.rs') or name == 'parity.rs'


def _split_top_level_args(expr):
    parts, depth, start = [], 0, 0
    for i, ch in enumerate(expr):
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        elif ch == ',' and depth == 0:
            parts.append(expr[start:i])
            start = i + 1
    parts.append(expr[start:])
    return parts


def _is_cfg_test_only(expr):
    expr = expr.strip()
    if expr == 'test':
        return True
    if expr.startswith('all(') and expr.endswith(')'):
        return any(_is_cfg_test_only(part) for part in _split_top_level_args(expr[4:-1]))
    return False


def strip_rust_cfg_test(text):
    """剥离注释与仅在 test 下编译的 #[cfg(test)] / #[cfg(all(test, ...))] 项。"""
    code = strip_rust_code(text)
    masked = strip_rust_code(text, mask_strings=True)
    chars = list(code)
    n = len(masked)
    pos = 0
    while match := CFG_ATTR_RE.search(masked, pos):
        start = match.start()
        idx = match.end() - 1
        paren = 0
        while idx < n:
            c = masked[idx]
            if c == '(':
                paren += 1
            elif c == ')':
                paren -= 1
                if paren == 0:
                    expr = masked[match.end():idx]
                    idx += 1
                    break
            idx += 1
        else:
            break
        while idx < n and masked[idx].isspace():
            idx += 1
        if idx >= n or masked[idx] != ']':
            pos = idx
            continue
        idx += 1
        if not _is_cfg_test_only(expr):
            pos = idx
            continue
        while True:
            while idx < n and masked[idx].isspace():
                idx += 1
            if idx < n and masked[idx] == '#':
                probe = idx + 1
                while probe < n and masked[probe].isspace():
                    probe += 1
                if probe < n and masked[probe] == '[':
                    bracket = 0
                    idx = probe
                    while idx < n:
                        if masked[idx] == '[':
                            bracket += 1
                        elif masked[idx] == ']':
                            bracket -= 1
                            if bracket == 0:
                                idx += 1
                                break
                        idx += 1
                    continue
            break
        brace = -1
        end = None
        p_depth = b_depth = 0
        while idx < n:
            c = masked[idx]
            if c == '(':
                p_depth += 1
            elif c == ')':
                p_depth = max(0, p_depth - 1)
            elif c == '[':
                b_depth += 1
            elif c == ']':
                b_depth = max(0, b_depth - 1)
            elif c == ';' and p_depth == 0 and b_depth == 0:
                end = idx + 1
                break
            elif c == '{' and p_depth == 0 and b_depth == 0:
                brace = idx
                break
            idx += 1
        if brace != -1:
            depth = 0
            scan = brace
            while scan < n:
                c = masked[scan]
                if c == '{':
                    depth += 1
                elif c == '}':
                    depth -= 1
                    if depth == 0:
                        end = scan + 1
                        break
                scan += 1
        if end is None:
            pos = idx
            continue
        for k in range(start, end):
            if chars[k] != '\n':
                chars[k] = ' '
        pos = end
    return ''.join(chars)


def find_command_routing_hits(code):
    """检测 rune-window 非测试代码中的命令前缀直接解析表达式。"""
    masked = strip_rust_code(code, mask_strings=True)
    hits = [match[1] for match in CMD_PREFIX_CALL_RE.finditer(code)]
    hits.extend(match[1] or match[2] for match in CMD_EQ_RE.finditer(code))
    for match in CMD_MATCHES_RE.finditer(masked):
        idx = match.end() - 1
        paren = 0
        comma = None
        while idx < len(masked):
            c = masked[idx]
            if c == '(':
                paren += 1
            elif c == ')':
                paren -= 1
                if paren == 0:
                    if comma is not None:
                        pat = code[comma + 1:idx]
                        hits.extend(m[0] for m in CMD_LITERAL_RE.finditer(pat))
                    break
            elif c == ',' and paren == 1 and comma is None:
                comma = idx
            idx += 1
    hits.extend(match[1] for match in CMD_MATCH_ARM_RE.finditer(code))
    return sorted(set(hits))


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


@cache
def arguments(script):
    """仅提取本仓库直接声明的参数数量，不执行受检代码。"""
    flags, required, optional = {}, [], 0
    for call in ast.walk(ast.parse(read(script), filename=script)):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)
                and call.func.attr == 'add_argument'):
            continue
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


def check_arguments(script, args):
    flags, required, optional = arguments(script)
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
    protected = False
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
                        yield f'{at} 根指令引用了不存在的路径 {path}'
            if locked_sha and (match := LOCKED_FORK_RE.search(line)):
                stated = match[1].lower()
                if not locked_sha.startswith(stated):
                    yield f'{at} 声明的 Fork 提交 {stated} 与子模块锁定提交 {locked_sha[:7]} 不一致'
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
        lower = path.lower()
        if path.endswith('.patch'):
            yield f'{path} 主仓库禁止提交补丁文件，请直接修改 vendor/oh-my-pi Fork 并锁定提交'
        if lower.startswith('apps/desktop/src/renderer/'):
            yield f'{path} 原生桌面禁用旧 renderer，请按 Rust + Rune 接入'
        if (lower.startswith('prototypes/') or lower.startswith('out/prototypes/')) and (
            Path(path).name in PROTOTYPE_MANIFESTS or lower.endswith(PROTOTYPE_EXTS)
        ):
            yield f'{path} 一次性 Web 原型请放入已忽略的 out/prototypes/<slice>/，不要提交进仓库'
        if path.startswith('apps/desktop/') and lower.endswith(DESKTOP_CODE_EXTS):
            text = read(path)
            code = collapse_concats(strip_comments(path, text))
            if PROTOTYPE_REF.search(code):
                yield f'{path} 原生桌面禁止引用原型目录，请将确认后的规格用 Rust + Rune 实现'
            if path == WEBVIEW_MODULE:
                low_code = code.lower()
                for api in FORBIDDEN_WEBVIEW_APIS:
                    if api.lower() in low_code:
                        yield f'{path} M2.5 隔离 WebView2 禁止调用或暴露 {api}'
                if slot_hit := FORBIDDEN_SLOT_RE.search(code):
                    yield f'{path} M2.5 隔离 WebView2 禁止调用禁用 COM 槽位 {slot_hit[1]}'
            if RUN_RPC_MODE.search(code):
                yield f'{path} 原生桌面禁止调用或导入 runRpcMode'
            if path.startswith('apps/desktop/rune/') and lower.endswith('.rs'):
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
            if lower.endswith('.rs') and not is_rust_test_file(path):
                prod_code = collapse_concats(strip_rust_cfg_test(text))
                if OMP_CONFIG_FILE_RE.search(prod_code) and path not in OMP_CONFIG_ALLOW:
                    yield f'{path} 禁止直接访问 OMP models.yml/config.yml（仅允许 {", ".join(sorted(OMP_CONFIG_ALLOW))}）'
                if OMP_SESSION_DIR_RE.search(prod_code) and path not in OMP_SESSION_DIR_ALLOW:
                    yield f'{path} 禁止直接拼接或访问 OMP sessions 目录（仅允许 {", ".join(sorted(OMP_SESSION_DIR_ALLOW))}）'
                if OMP_JSONL_RE.search(prod_code) and path not in OMP_JSONL_ALLOW:
                    yield f'{path} 禁止直接读取或写入 .jsonl 会话文件（仅允许 {", ".join(sorted(OMP_JSONL_ALLOW))}）'
                if path.startswith(RUNE_WINDOW_SRC):
                    cmd_hits = find_command_routing_hits(prod_code)
                    if cmd_hits:
                        yield f'{path} 禁止在 rune-window 直接解析命令前缀（请改用 omp_protocol::commands）：{", ".join(cmd_hits)}'
        if lower.endswith(NATIVE_SCAN_EXTS) and not lower.startswith('vendor/') and path != WEBVIEW_MODULE:
            code = collapse_concats(strip_comments(path, read(path))).lower()
            if Path(path).name.lower() == 'webview.rs' or any(mark in code for mark in WEBVIEW_MARKERS):
                yield f'{path} WebView2 动态加载仅允许隔离在 {WEBVIEW_MODULE}'
        if path.endswith('/package.json') or path == 'package.json':
            package = json.loads(read(path))
            for key in PACKAGE_DEP_SECTIONS:
                if 'electron' in package.get(key, {}):
                    yield f'{path} 原生桌面禁止引入 electron（{key}）'
        if path.endswith('/Cargo.toml') or path == 'Cargo.toml':
            is_desktop = path.startswith('apps/desktop/')
            manifest = tomllib.loads(read(path))
            tables = [manifest, manifest.get('workspace', {}), *manifest.get('target', {}).values()]
            for table in tables:
                if not isinstance(table, dict):
                    continue
                for section in DEP_SECTIONS:
                    for name, dep in table.get(section, {}).items():
                        crate = dep.get('package', name) if isinstance(dep, dict) else name
                        if crate.lower() in WEB:
                            yield f'{path} 原生桌面禁用 {crate}（{section}），请按 Rust + Rune 接入'
                        if is_desktop and crate.lower() in FORBIDDEN_DESKTOP_CRATES:
                            yield f'{path} 原生桌面禁用网络/数据库/异步运行时依赖 {crate}（{section}），请由 OMP 负责'
        if path.endswith('/Cargo.lock') or path == 'Cargo.lock' or (
            path.startswith('apps/desktop/') and path.endswith('/snapshot.lock')
        ):
            is_desktop_lock = path.startswith('apps/desktop/')
            lock = tomllib.loads(read(path))
            for pkg in lock.get('package', []):
                crate = pkg.get('name')
                if isinstance(crate, str):
                    if crate.lower() in WEB:
                        yield f'{path} 锁文件包含禁用依赖 {crate}，请按 Rust + Rune 接入'
                    if is_desktop_lock and crate.lower() in FORBIDDEN_DESKTOP_CRATES:
                        yield f'{path} 锁文件包含禁用网络/数据库/异步运行时依赖 {crate}，请由 OMP 负责'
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
