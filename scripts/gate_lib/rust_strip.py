"""Rust/C comment, string-masking, and #[cfg(test)] stripping helpers."""
from __future__ import annotations

import re

JS_TS_EXTS = ('.mts', '.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx')
CFG_ATTR_RE = re.compile(r'#\s*\[\s*cfg\s*\(')
CONCAT_RE = re.compile(r'\bconcat!\s*\(([^)]*)\)', re.S)


def _is_ident(ch: str) -> bool:
    return ch.isalnum() or ch == '_'


def strip_rust_code(text: str, *, mask_strings: bool = False) -> str:
    out: list[str] = []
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
        if ch in ('r', 'b', 'c') and (i == 0 or not _is_ident(text[i - 1])):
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


def strip_c_comments(text: str) -> str:
    out: list[str] = []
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
            i += 2 if i < n else 0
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


def strip_comments(path: str, text: str) -> str:
    low = path.lower()
    if low.endswith('.rs'):
        return strip_rust_code(text)
    if low.endswith(JS_TS_EXTS + ('.c', '.cc', '.cpp', '.h', '.hpp', '.cs')):
        return strip_c_comments(text)
    return re.sub(r'(?m)^\s*//.*$', '', text)


def collapse_concats(code: str) -> str:
    return CONCAT_RE.sub(
        lambda m: '"' + ''.join(re.findall(r'"([^"\\]*(?:\\.[^"\\]*)*)"', m[1])) + '"'
        if re.search(r'"([^"\\]*(?:\\.[^"\\]*)*)"', m[1]) else m[0],
        code,
    )


def _is_cfg_test_only(expr: str) -> bool:
    expr = expr.strip()
    if expr == 'test':
        return True
    if expr.startswith('all(') and expr.endswith(')'):
        parts, depth, start = [], 0, 0
        inner = expr[4:-1]
        for i, ch in enumerate(inner):
            depth += (ch == '(') - (ch == ')')
            if ch == ',' and depth == 0:
                parts.append(inner[start:i])
                start = i + 1
        parts.append(inner[start:])
        return any(_is_cfg_test_only(p) for p in parts)
    return False


def strip_rust_cfg_test(text: str) -> str:
    code = strip_rust_code(text)
    masked = strip_rust_code(text, mask_strings=True)
    chars = list(code)
    n, pos = len(masked), 0
    while match := CFG_ATTR_RE.search(masked, pos):
        start, idx, paren = match.start(), match.end() - 1, 0
        while idx < n:
            paren += (masked[idx] == '(') - (masked[idx] == ')')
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
        while idx < n:
            while idx < n and masked[idx].isspace():
                idx += 1
            if idx < n and masked[idx] == '#':
                probe = idx + 1
                while probe < n and masked[probe].isspace():
                    probe += 1
                if probe < n and masked[probe] == '[':
                    bracket, idx = 0, probe
                    while idx < n:
                        bracket += (masked[idx] == '[') - (masked[idx] == ']')
                        idx += 1
                        if bracket == 0:
                            break
                    continue
            break
        brace, end, p_d, b_d = -1, None, 0, 0
        while idx < n:
            c = masked[idx]
            p_d = max(0, p_d + (c == '(') - (c == ')'))
            b_d = max(0, b_d + (c == '[') - (c == ']'))
            if p_d == 0 and b_d == 0 and c in ';{':
                if c == ';':
                    end = idx + 1
                else:
                    brace = idx
                break
            idx += 1
        if brace != -1:
            depth, scan = 0, brace
            while scan < n:
                depth += (masked[scan] == '{') - (masked[scan] == '}')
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
