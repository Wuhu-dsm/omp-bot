"""Documentation, read-only vendor/oh-my-pi ledger, and Prototype-First Gate checks."""
from __future__ import annotations

from pathlib import Path
import posixpath
import re
import subprocess
from urllib.parse import unquote, urlsplit

LOCKED_OMP_SHA = '3766207235cff9469925705895436938820722e6'

CORE_DOCS = (
    'docs/roadmap.md', 'docs/architecture.md', 'docs/tech-selection.md', 'docs/decisions.md',
    'docs/ui-spec.md', 'docs/acceptance.md', 'docs/testing.md', 'docs/fork-ledger.md',
)
FOUNDATION_APP_MODULES = {
    'crates/app/src/main.rs', 'crates/app/src/lib.rs',
    'crates/app/src/webview.rs', 'crates/app/src/shell.rs',
}
PROTOTYPE_GATE_DOCS = ('AGENTS.md', 'docs/roadmap.md', 'docs/ui-spec.md', 'docs/testing.md')
PROTOTYPE_GATE_CLAUSE = (
    '凡路线图中尚未确立对应视觉/交互设计的功能，开工前必须先用 HTML + JS 完成原型图与原型稿确认，'
    '实际代码再用 Rust 复刻，未确认原型前不得开工'
)
PROTOTYPE_MATRIX_HEADER_RE = re.compile(r'^##\s+原型状态矩阵（Prototype Gate）\s*$', re.M)
VALID_PROTOTYPE_STATUSES = {'Signed', 'TextDecisionOnly', 'Draft', 'Unprototyped'}
ALLOWED_APP_STATUSES = {'Signed', 'TextDecisionOnly'}
PROTO_FILE_EXTS = ('.html', '.htm', '.js', '.jsx')
PROTOTYPE_IMAGE_EXT_RE = re.compile(r'\.(?:png|webp|jpg|jpeg|gif)(?=$|[^A-Za-z0-9_])', re.I)
HTML_COMMENT_RE = re.compile(r'<!--.*?-->', re.S)


def _extract_md_links(line: str, refs: dict[str, str]) -> list[str]:
    urls = [*re.findall(r'\]\(<([^>]+)>\)', line), *re.findall(r'\]\(([^)<\s]+)\)', line)]
    urls.extend(refs[k.lower()] for k in re.findall(r'\[[^\]]+\]\[([^\]]+)\]', line) if k.lower() in refs)
    return urls


def check_docs(root: Path, files: set[str]) -> list[str]:
    errors: list[str] = []
    for doc in CORE_DOCS:
        if doc not in files:
            errors.append(f'{doc}: missing required core doc')
    dirs = {parent.as_posix() for p in files for parent in Path(p).parents}
    docs = sorted(p for p in files if p in ('AGENTS.md', 'README.md') or (p.startswith('docs/') and p.endswith('.md')))
    for doc in docs:
        cleaned = HTML_COMMENT_RE.sub(lambda m: '\n' * m[0].count('\n'), (root / doc).read_text(encoding='utf-8-sig'))
        refs = {m[1].lower(): m[2] for m in re.finditer(r'^\[([^\]]+)\]:\s*<?([^>\s]+)>?', cleaned, re.M)}
        for lineno, line in enumerate(cleaned.splitlines(), 1):
            for url in _extract_md_links(line, refs):
                parsed = urlsplit(url)
                if parsed.scheme or parsed.netloc:
                    continue
                target = unquote(parsed.path)
                if not target:
                    continue
                norm = posixpath.normpath(posixpath.join(posixpath.dirname(doc), target))
                if norm not in files and norm not in dirs:
                    errors.append(f'{doc}:{lineno}: broken local link {url} -> {norm}')
        if doc == 'docs/acceptance.md':
            errors.extend(_check_acceptance_ui_evidence(cleaned, refs, files))
    return errors


def _check_acceptance_ui_evidence(cleaned: str, refs: dict[str, str], files: set[str]) -> list[str]:
    errors: list[str] = []
    ui_col: int | None = None
    for lineno, line in enumerate(cleaned.splitlines(), 1):
        stripped = line.strip()
        if not stripped.startswith('|'):
            ui_col = None
            continue
        cells = [c.strip() for c in stripped.strip('|').split('|')]
        if '真机截图与 UI 审核' in cells:
            ui_col = cells.index('真机截图与 UI 审核')
            continue
        if ui_col is None or all(set(c.replace(':', '').replace('-', '').strip()) == set() for c in cells):
            continue
        if ui_col >= len(cells):
            continue
        status_cell = cells[ui_col]
        if not status_cell.startswith('UI 审核通过'):
            continue
        has_valid_img = False
        for url in _extract_md_links(status_cell, refs):
            parsed = urlsplit(url)
            if parsed.scheme or parsed.netloc:
                continue
            target = unquote(parsed.path)
            if not target:
                continue
            norm = posixpath.normpath(posixpath.join('docs', target))
            if norm.startswith('docs/evidence/') and norm.lower().endswith(('.webp', '.png')) and norm in files:
                has_valid_img = True
                break
        if not has_valid_img:
            errors.append(
                f'docs/acceptance.md:{lineno}: UI review cell marked UI 审核通过 must link >= 1 non-ignored image under docs/evidence/ (*.webp/*.png)'
            )
    return errors


def check_fork_ledger(root: Path, files: set[str]) -> list[str]:
    errors: list[str] = []
    locked_sha = LOCKED_OMP_SHA
    try:
        out = subprocess.check_output(
            ['git', 'ls-files', '-s', '--', 'vendor/oh-my-pi'],
            cwd=root, text=True, stderr=subprocess.DEVNULL,
        )
        parts = out.strip().split()
        if len(parts) >= 2 and parts[0] == '160000':
            index_sha = parts[1].lower()
            if index_sha != LOCKED_OMP_SHA:
                errors.append(f'vendor/oh-my-pi: gitlink {index_sha} != locked upstream/main {LOCKED_OMP_SHA}')
            locked_sha = index_sha
    except (OSError, subprocess.CalledProcessError):
        pass

    for doc in ('README.md', 'docs/fork-ledger.md'):
        if doc in files:
            text = (root / doc).read_text(encoding='utf-8-sig').lower()
            expected = locked_sha if doc == 'docs/fork-ledger.md' else locked_sha[:7]
            if expected not in text:
                errors.append(f'{doc}: does not reference locked submodule SHA {expected}')

    submod = root / 'vendor/oh-my-pi'
    if submod.is_dir() and (submod / '.git').exists():
        st = subprocess.run(['git', '-C', str(submod), 'status', '--short'], capture_output=True, text=True, check=False)
        if st.returncode != 0:
            errors.append('vendor/oh-my-pi: failed to inspect git status')
        elif st.stdout.strip():
            errors.append(
                f'vendor/oh-my-pi: submodule must be strictly read-only and clean ({st.stdout.strip().splitlines()[0]})'
            )
        hd = subprocess.run(['git', '-C', str(submod), 'rev-parse', 'HEAD'], capture_output=True, text=True, check=False)
        if hd.returncode != 0:
            errors.append('vendor/oh-my-pi: failed to resolve HEAD')
        elif hd.stdout.strip().lower() != locked_sha:
            errors.append(f'vendor/oh-my-pi: HEAD {hd.stdout.strip().lower()} != locked SHA {locked_sha}')
        up = subprocess.run(
            ['git', '-C', str(submod), 'show-ref', '--verify', '--quiet', 'refs/remotes/upstream/main'],
            capture_output=True, check=False,
        )
        if up.returncode == 0:
            ahead_proc = subprocess.run(
                ['git', '-C', str(submod), 'rev-list', '--count', 'upstream/main..HEAD'],
                capture_output=True, text=True, check=False,
            )
            if ahead_proc.returncode == 0 and int(ahead_proc.stdout.strip() or '0') > 0:
                errors.append(
                    f'vendor/oh-my-pi: {ahead_proc.stdout.strip()} local commit(s) ahead of upstream/main (must be 0)'
                )
    return errors


def _parse_prototype_matrix(ui_spec_text: str) -> tuple[list[tuple[str, str, list[str]]], list[str]]:
    errors: list[str] = []
    match = PROTOTYPE_MATRIX_HEADER_RE.search(ui_spec_text)
    if not match:
        return [], ['docs/ui-spec.md: missing `## 原型状态矩阵（Prototype Gate）` section']
    section = ui_spec_text[match.end():]
    next_heading = re.search(r'^##\s+', section, re.M)
    if next_heading:
        section = section[:next_heading.start()]

    rows: list[tuple[str, str, list[str]]] = []
    table_lines = [ln.strip() for ln in section.splitlines() if ln.strip().startswith('|')]
    if len(table_lines) < 3:
        return [], ['docs/ui-spec.md: Prototype Gate matrix table is missing or empty']

    for idx, line in enumerate(table_lines):
        cells = [c.strip() for c in line.strip('|').split('|')]
        if idx == 0:
            if len(cells) < 4 or cells[0] != '切片' or cells[1] != '原型状态' or cells[2] != '源码模块前缀':
                errors.append(
                    'docs/ui-spec.md: Prototype Gate table header must start with '
                    '`| 切片 | 原型状态 | 源码模块前缀 | 参考资产 |`'
                )
            continue
        if idx == 1 and all(set(c.replace(':', '').replace('-', '').strip()) == set() for c in cells):
            continue
        if len(cells) < 4:
            errors.append(f'docs/ui-spec.md: malformed Prototype Gate row: {line}')
            continue
        slice_name = cells[0].strip('` ')
        status = cells[1].strip('` ')
        if status not in VALID_PROTOTYPE_STATUSES:
            errors.append(f'docs/ui-spec.md: invalid Prototype Gate status `{status}` for `{slice_name}`')
            continue
        ref_assets = cells[3]
        if PROTOTYPE_IMAGE_EXT_RE.search(ref_assets):
            errors.append(
                f'docs/ui-spec.md: Prototype Gate reference for `{slice_name}` must not cite static images; use prototype .html'
            )
        if status == 'Signed' and '.html' not in ref_assets.lower():
            errors.append(
                f'docs/ui-spec.md: Signed slice `{slice_name}` must cite at least one prototype .html file in 参考资产'
            )
        raw_prefixes = cells[2].replace('`', '').replace('\\', '/')
        prefixes = [
            tok.strip()
            for tok in re.split(r'[,;、\s]+', raw_prefixes)
            if tok.strip() and tok.strip() not in ('-', '—', '无', 'N/A', 'n/a', 'none', 'TBD', 'tbd')
        ]
        rows.append((slice_name, status, prefixes))
    return rows, errors


def _module_matches_prefix(path: str, prefix: str) -> bool:
    norm = prefix.rstrip('/')
    return path == prefix or path == f'{norm}.rs' or path.startswith(f'{norm}/')


def check_prototype_gate(root: Path, files: set[str]) -> list[str]:
    errors: list[str] = []
    for doc in PROTOTYPE_GATE_DOCS:
        if doc not in files:
            errors.append(f'{doc}: missing document required for Prototype-First Gate')
            continue
        if PROTOTYPE_GATE_CLAUSE not in (root / doc).read_text(encoding='utf-8-sig'):
            errors.append(f'{doc}: missing mandatory HTML + JS Prototype-First Gate clause')

    if 'docs/ui-spec.md' in files:
        rows, parse_errors = _parse_prototype_matrix((root / 'docs/ui-spec.md').read_text(encoding='utf-8-sig'))
        errors.extend(parse_errors)
        if rows:
            app_mods = sorted(p for p in files if p.startswith('crates/app/src/') and p not in FOUNDATION_APP_MODULES)
            for mod in app_mods:
                matched = [(s, st) for s, st, prefs in rows if any(_module_matches_prefix(mod, pf) for pf in prefs)]
                if not matched:
                    errors.append(f'{mod}: non-foundation crates/app/src module is not mapped in Prototype Gate matrix')
                for slice_name, status in matched:
                    if status not in ALLOWED_APP_STATUSES:
                        errors.append(
                            f'{mod}: blocked by Prototype-First Gate (slice `{slice_name}` is `{status}`, requires Signed/TextDecisionOnly)'
                        )

    for path in sorted(files):
        low = path.lower()
        if low.startswith(('vendor/', 'ui-reference/')):
            continue
        if low.startswith(('prototypes/', 'out/prototypes/')):
            errors.append(f'{path}: prototype artifacts must stay strictly inside gitignored ui-reference/')
        elif low.endswith(PROTO_FILE_EXTS):
            errors.append(f'{path}: tracked HTML/JS prototype files are forbidden outside ui-reference/')
    return errors
