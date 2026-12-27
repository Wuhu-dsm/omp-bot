"""Documentation, read-only vendor/oh-my-pi ledger, and Prototype-First Gate checks."""
from __future__ import annotations

from pathlib import Path
from typing import NamedTuple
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
PROTOTYPE_MATRIX_HEADER_RE = re.compile(r'^##\s+原型状态矩阵（Prototype Gate）\s*$', re.M)
VALID_PROTOTYPE_STATUSES = {'Signed', 'TextDecisionOnly', 'Draft', 'Unprototyped'}
ALLOWED_APP_STATUSES = {'Signed', 'TextDecisionOnly'}
PROTO_FILE_EXTS = ('.html', '.htm', '.js', '.jsx')
PROTOTYPE_IMAGE_EXT_RE = re.compile(r'\.(?:png|webp|jpg|jpeg|gif)(?=$|[^A-Za-z0-9_])', re.I)
HTML_COMMENT_RE = re.compile(r'<!--.*?-->', re.S)
SLICE_ID_RE = re.compile(r'^M(\d+)\.\d+$')
PLACEHOLDER_CELLS = {'', '-', '—', '无', 'n/a', 'none', 'tbd'}


def _extract_md_links(line: str, refs: dict[str, str]) -> list[str]:
    urls = [*re.findall(r'\]\(<([^>]+)>\)', line), *re.findall(r'\]\(([^)<\s]+)\)', line)]
    urls.extend(refs[k.lower()] for k in re.findall(r'\[[^\]]+\]\[([^\]]+)\]', line) if k.lower() in refs)
    return urls


class Case(NamedTuple):
    behavior: str
    layers: tuple[str, ...]
    refs: tuple[str, ...]


def check_docs(root: Path, files: set[str], cases: dict[str, Case] | None = None) -> list[str]:
    errors: list[str] = []
    for doc in CORE_DOCS:
        if doc not in files:
            errors.append(f'{doc}: missing required core doc')
    dirs = {parent.as_posix() for p in files for parent in Path(p).parents}
    sections: set[str] = set()
    docs = sorted(p for p in files if p in ('AGENTS.md', 'README.md') or
                  (p.startswith(('docs/', '.agents/')) and p.endswith('.md')))
    for doc in docs:
        if m := re.fullmatch(r'docs/manual-acceptance/m(\d+)\.md', doc):
            errors.extend(_check_manual_spec(doc, (root / doc).read_text(encoding='utf-8-sig'), m[1], sections, cases))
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
            errors.extend(_check_acceptance_ui_evidence(cleaned, refs, files, sections))
    return errors


def _is_md_separator(cells: list[str]) -> bool:
    return all(set(c.replace(':', '').replace('-', '').strip()) == set() for c in cells)


def _check_manual_spec(doc: str, text: str, milestone: str, sections: set[str],
                       cases: dict[str, Case] | None = None) -> list[str]:
    """Check every declared case, even before its slice is signed. Legacy result columns are ignored."""
    errors: list[str] = []
    ids: set[str] = set()
    headers: list[str] = []
    current = ''
    text = HTML_COMMENT_RE.sub(lambda m: '\n' * m[0].count('\n'), text)
    for n, line in enumerate(text.splitlines(), 1):
        where = f'{doc}:{n}'
        if line.startswith('## '):
            current = line[3:].split(' ', 1)[0]
            if not SLICE_ID_RE.fullmatch(current):
                current = ''
            elif not current.startswith(f'M{milestone}.') or current in sections:
                errors.append(f'{where}: duplicate or misplaced section {current}')
            else:
                sections.add(current)
        if not line.strip().startswith('|'):
            headers = []
            continue
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        if cells[0] == 'ID':
            headers = cells
            continue
        if _is_md_separator(cells) or not (headers or re.match(r'`?M\d+\.', cells[0])):
            continue
        case = cells[0].strip('` ')
        if not current or not re.fullmatch(re.escape(current) + r'-\d{2,}[a-z]?', case):
            errors.append(f'{where}: invalid or misplaced case ID {case!r} under {current!r}')
            continue
        if case in ids:
            errors.append(f'{where}: duplicate case ID {case}')
        ids.add(case)
        if len(cells) != len(headers) or '验证层' not in headers or len(cells) < 3:
            errors.append(f'{where}: {case} malformed row or missing 验证层')
            continue
        row = dict(zip(headers, cells))
        layer = row['验证层'].replace('`', '').strip()
        if cells[1].lower() in PLACEHOLDER_CELLS:
            errors.append(f'{where}: {case} missing behavior')
        if cases is not None:
            cell = row.get('自动化用例 ID', '')
            refs = tuple(re.findall(r'`([^`]+)`', cell))
            cases[case] = Case(cells[1], tuple(x.strip() for x in layer.split('+')), refs)
        if layer == 'L4-ONLY':
            if not re.search(r'IME|输入法|DPI|高刷|托盘', cells[1], re.I) or '结果' not in row:
                errors.append(f'{where}: {case} L4-ONLY requires a manual category and 结果')
            continue
        layers = [x.strip() for x in layer.split('+')]
        if set(layers) - {'L1', 'L2', 'L2.5', 'L3', 'L3.5a', 'L3.5b'} or len(set(layers)) != len(layers):
            errors.append(f'{where}: {case} invalid 验证层 {layer!r}')
        auto = row.get('自动化用例 ID', '').strip('` ').lower()
        if auto in PLACEHOLDER_CELLS or auto in {'待验', '待补', '待定', 'todo', '未创建'}:
            errors.append(f'{where}: {case} must list an 自动化用例 ID')
    for section in sections:
        if section.startswith(f'M{milestone}.') and not any(k.startswith(section + '-') for k in ids):
            errors.append(f'{doc}: empty case table in {section}')
    return errors


def _check_acceptance_ui_evidence(cleaned: str, refs: dict[str, str], files: set[str], sections: set[str]) -> list[str]:
    errors: list[str] = []
    status_col: int | None = None
    ui_col: int | None = None
    checked_slices: set[str] = set()
    for lineno, line in enumerate(cleaned.splitlines(), 1):
        stripped = line.strip()
        if not stripped.startswith('|'):
            status_col = ui_col = None
            continue
        cells = [c.strip() for c in stripped.strip('|').split('|')]
        if '真机截图与 UI 审核' in cells:
            ui_col = cells.index('真机截图与 UI 审核')
            status_col = cells.index('状态') if '状态' in cells else None
            continue
        if ui_col is None or _is_md_separator(cells):
            continue
        if ui_col >= len(cells):
            errors.append(f'docs/acceptance.md:{lineno}: missing review column')
            continue
        row_id = cells[0].strip('` ')
        ui_cell = cells[ui_col]
        status_cell = cells[status_col] if status_col is not None and status_col < len(cells) else ''

        if re.match(r'^M\d+\.', row_id):
            if not SLICE_ID_RE.fullmatch(row_id) or row_id in checked_slices:
                errors.append(f'docs/acceptance.md:{lineno}: invalid or duplicate slice ID {row_id}')
            checked_slices.add(row_id)
            if status_cell.startswith(('通过', '可人工验收', '原版通过')) and not ui_cell.startswith('不涉及 UI'):
                if not ui_cell.startswith('UI 审核通过'):
                    errors.append(f'docs/acceptance.md:{lineno}: slice {row_id} marked {status_cell} cannot have {ui_cell!r} in 真机截图与 UI 审核')
                if row_id not in sections:
                    errors.append(f'docs/acceptance.md:{lineno}: missing manual section for {row_id}')

        if not ui_cell.startswith('UI 审核通过'):
            continue
        has_valid_img = False
        for url in _extract_md_links(ui_cell, refs):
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
        if status == 'Signed' and not re.search(r'\.html(?=$|[^A-Za-z0-9_.])', ref_assets, re.I):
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
    if 'docs/ui-spec.md' not in files:
        errors.append('docs/ui-spec.md: missing Prototype Gate matrix')
    else:
        rows, parse_errors = _parse_prototype_matrix((root / 'docs/ui-spec.md').read_text(encoding='utf-8-sig'))
        errors.extend(parse_errors)
        if not rows and not parse_errors:
            errors.append('docs/ui-spec.md: empty Prototype Gate matrix')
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
