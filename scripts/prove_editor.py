"""M2.1 在同一离屏包逐键比对原生 OMP 和 Rune，分别核对实际请求与历史。"""
import argparse
from contextlib import closing
import os
from pathlib import Path
import shutil
import subprocess
import sys
from typing import NamedTuple

from build_desktop import ROOT, configure, digest, inventory, revision
from desktop.native_package import M0, NATIVE, RUNE
from prove_desktop import Desktop, journal, read


class Step(NamedTuple):
    name: str
    native: str | None  # None 表示向已挂载的编辑器发送 TSP undo。
    rune: dict
    text: str
    anchor: int
    focus: int


DRAFT = '首行\n甲\U0001f431乙丙'
SHORT = '首行\n甲丙'
FINAL = '首行\n甲'
# 期望位置按 Unicode 码点记。UTF-16 和 UTF-8 在两端分别换算，保留反向选择的顺序。
# 键位遵循 OMP 2447d2b 默认绑定：Ctrl+- / Ctrl+_ 撤销，Ctrl+^ / Ctrl+Shift+6 重做。
STEPS = (
    Step('paste', f'\x1b[200~{DRAFT}\x1b[201~', dict(kind='text', text=DRAFT), DRAFT, 7, 7),
    Step('left', '\x1b[D', dict(kind='key', key='ArrowLeft'), DRAFT, 6, 6),
    Step('select-one', '\x1b[1;2D', dict(kind='key', key='ArrowLeft', shift=True), DRAFT, 6, 5),
    Step('select-two', '\x1b[1;2D', dict(kind='key', key='ArrowLeft', shift=True), DRAFT, 6, 4),
    Step('delete', '\x1b[3~', dict(kind='key', key='Delete'), SHORT, 4, 4),
    Step('undo', None, dict(kind='key', key='-', ctrl=True), DRAFT, 6, 4),
    Step('redo', '\x1e', dict(kind='key', key='^', ctrl=True), SHORT, 4, 4),
    Step('right', '\x1b[C', dict(kind='key', key='ArrowRight'), SHORT, 5, 5),
    Step('backspace', '\x7f', dict(kind='key', key='Backspace'), FINAL, 4, 4),
    Step('undo-key', '\x1f', dict(kind='key', key='_', ctrl=True), SHORT, 5, 5),
    Step('redo-key', '\x1b[54;6u', dict(kind='key', key='6', ctrl=True, shift=True), FINAL, 4, 4),
)

EXT_DRAFT = '首行 ab\n甲乙\U0001f431丙丁\n尾行'
EXT_TYPED = '首行 ab\n甲乙\U0001f431丙丁尾\n尾行'
EXT_K1 = '首行 ab\n甲乙\U0001f431\n尾行'
EXT_K2 = '首行 ab\n甲乙\U0001f431尾行'
EXT_K3 = '首行 ab\n甲乙\U0001f431'
EXT_K4 = '首行 ab\n'
EXT_FINAL = '首行 ab'
# M2.1 扩展编辑器动作对照；终端转义序列按 OMP packages/tui/src/driver/input/keys.ts 核对。
# PageUp/PageDown 从行首列 0 出发，避免 monospace 与比例字体的列宽差异。
EXTENDED_STEPS = (
    Step('ext-paste', f'\x1b[200~{EXT_DRAFT}\x1b[201~', dict(kind='text', text=EXT_DRAFT), EXT_DRAFT, 14, 14),
    Step('ext-home-last', '\x1b[H', dict(kind='key', key='Home'), EXT_DRAFT, 12, 12),
    Step('ext-page-up', '\x1b[5~', dict(kind='key', key='PageUp'), EXT_DRAFT, 0, 0),
    Step('ext-page-down', '\x1b[6~', dict(kind='key', key='PageDown'), EXT_DRAFT, 12, 12),
    Step('ext-page-up-select', '\x1b[5;2~', dict(kind='key', key='PageUp', shift=True), EXT_DRAFT, 12, 0),
    Step('ext-page-down-select', '\x1b[6;2~', dict(kind='key', key='PageDown', shift=True), EXT_DRAFT, 12, 12),
    Step('ext-page-up-top', '\x1b[5~', dict(kind='key', key='PageUp'), EXT_DRAFT, 0, 0),
    Step('ext-word-right-cjk', '\x1bf', dict(kind='key', key='f', alt=True), EXT_DRAFT, 2, 2),
    Step('ext-word-right-ascii', '\x1bf', dict(kind='key', key='f', alt=True), EXT_DRAFT, 5, 5),
    Step('ext-word-right-nl', '\x1bf', dict(kind='key', key='f', alt=True), EXT_DRAFT, 6, 6),
    Step('ext-word-right-cjk2', '\x1bf', dict(kind='key', key='f', alt=True), EXT_DRAFT, 8, 8),
    Step('ext-word-right-emoji', '\x1bf', dict(kind='key', key='f', alt=True), EXT_DRAFT, 9, 9),
    Step('ext-word-right-cjk3', '\x1bf', dict(kind='key', key='f', alt=True), EXT_DRAFT, 11, 11),
    Step('ext-word-left-cjk3', '\x1bb', dict(kind='key', key='b', alt=True), EXT_DRAFT, 9, 9),
    Step('ext-word-left-emoji', '\x1bb', dict(kind='key', key='b', alt=True), EXT_DRAFT, 8, 8),
    Step('ext-word-left-cjk2', '\x1bb', dict(kind='key', key='b', alt=True), EXT_DRAFT, 6, 6),
    Step('ext-word-left-nl', '\x1bb', dict(kind='key', key='b', alt=True), EXT_DRAFT, 5, 5),
    Step('ext-ctrl-f-nl', '\x06', dict(kind='key', key='f', ctrl=True), EXT_DRAFT, 6, 6),
    Step('ext-ctrl-f-cjk', '\x06', dict(kind='key', key='f', ctrl=True), EXT_DRAFT, 7, 7),
    Step('ext-ctrl-e', '\x05', dict(kind='key', key='e', ctrl=True), EXT_DRAFT, 11, 11),
    Step('ext-jump-back-arm', '\x1b[93;7u', dict(kind='key', key=']', ctrl=True, alt=True), EXT_DRAFT, 11, 11),
    Step('ext-jump-back-go', 'a', dict(kind='key', key='a'), EXT_DRAFT, 3, 3),
    Step('ext-jump-fwd-arm', '\x1d', dict(kind='key', key=']', ctrl=True), EXT_DRAFT, 3, 3),
    Step('ext-jump-fwd-go', '丁', dict(kind='key', key='丁'), EXT_DRAFT, 10, 10),
    Step('ext-jump-cancel-arm', '\x1d', dict(kind='key', key=']', ctrl=True), EXT_DRAFT, 10, 10),
    Step('ext-jump-cancel-arrow', '\x1b[C', dict(kind='key', key='ArrowRight'), EXT_DRAFT, 11, 11),
    Step('ext-jump-cancel-type', '尾', dict(kind='key', key='尾'), EXT_TYPED, 12, 12),
    Step('ext-jump-cancel-bs', '\x7f', dict(kind='key', key='Backspace'), EXT_DRAFT, 11, 11),
    Step('ext-ctrl-w', '\x17', dict(kind='key', key='w', ctrl=True), EXT_K1, 9, 9),
    Step('ext-alt-d-nl', '\x1bd', dict(kind='key', key='d', alt=True), EXT_K2, 9, 9),
    Step('ext-alt-d-word', '\x1bd', dict(kind='key', key='d', alt=True), EXT_K3, 9, 9),
    Step('ext-ctrl-u', '\x15', dict(kind='key', key='u', ctrl=True), EXT_K4, 6, 6),
    Step('ext-ctrl-u-nl', '\x15', dict(kind='key', key='u', ctrl=True), EXT_FINAL, 5, 5),
    Step('ext-undo-minus', '\x1b[45;5u', dict(kind='key', key='-', ctrl=True), EXT_K4, 6, 6),
    Step('ext-undo-underscore', '\x1f', dict(kind='key', key='_', ctrl=True), EXT_K3, 9, 9),
    Step('ext-redo-caret', '\x1e', dict(kind='key', key='^', ctrl=True), EXT_K4, 6, 6),
    Step('ext-redo-ctrl-shift-6', '\x1b[54;6u', dict(kind='key', key='6', ctrl=True, shift=True), EXT_FINAL, 5, 5),
    Step('ext-spelling-noop', '\x1b[46;5u', dict(kind='key', key='.', ctrl=True), EXT_FINAL, 5, 5),
)

CNF_DRAFT = '甲乙丙\n丁戊\U0001f431己'
CNF_K1 = '甲乙\n丁戊\U0001f431己'
CNF_K2 = '甲乙丁戊\U0001f431己'
CNF_W = '甲乙丁戊\U0001f431'
CNF_POP = '甲乙丁戊\U0001f431丙\n'
CNF_FINAL = '甲乙\U0001f431'
# 覆盖 2026-12-20 用户裁决遵循 OMP 2447d2b 默认绑定的 6 项原冲突键位：
# Ctrl+B 左移、Ctrl+K 删至行尾与换行、Ctrl+Y 粘回 + Alt+Y 轮换、
# Ctrl+Z Windows 平台挂起无操作；OMP 原生 Ctrl+C 单按清空草稿 + Up 召回。
# 2026-12-22 用户裁决：Windows 桌面端 Win+A 被系统快速设置抢占，覆盖 Ctrl+A 为全选（同时保留 Super+A 全选）；
# 行首移动使用 Home（两端一致）。桌面端同时覆盖 Ctrl+C 为复制选区（无选区时不清空草稿、不覆写剪贴板、不退出）。
# OMP 2447d2b / 6d4201c 原生仍为 Ctrl+A 行首 / Super+A 全选 与 Ctrl+C 清空草稿/双击退出，两端差异分别核验。
CONFLICT_STEPS = (
    Step('cnf-paste', f'\x1b[200~{CNF_DRAFT}\x1b[201~', dict(kind='text', text=CNF_DRAFT), CNF_DRAFT, 8, 8),
    Step('cnf-home-line-start', '\x1b[H', dict(kind='key', key='Home'), CNF_DRAFT, 4, 4),
    Step('cnf-ctrl-b-nl', '\x02', dict(kind='key', key='b', ctrl=True), CNF_DRAFT, 3, 3),
    Step('cnf-ctrl-b-cjk', '\x02', dict(kind='key', key='b', ctrl=True), CNF_DRAFT, 2, 2),
    Step('cnf-ctrl-k-eol', '\x0b', dict(kind='key', key='k', ctrl=True), CNF_K1, 2, 2),
    Step('cnf-ctrl-k-nl', '\x0b', dict(kind='key', key='k', ctrl=True), CNF_K2, 2, 2),
    Step('cnf-ctrl-e', '\x05', dict(kind='key', key='e', ctrl=True), CNF_K2, 6, 6),
    Step('cnf-ctrl-w', '\x17', dict(kind='key', key='w', ctrl=True), CNF_W, 5, 5),
    Step('cnf-ctrl-y', '\x19', dict(kind='key', key='y', ctrl=True), CNF_K2, 6, 6),
    Step('cnf-alt-y', '\x1by', dict(kind='key', key='y', alt=True), CNF_POP, 7, 7),
    Step('cnf-ctrl-z', '\x1a', dict(kind='key', key='z', ctrl=True), CNF_POP, 7, 7),
    Step('cnf-ctrl-b-before-all', '\x02', dict(kind='key', key='b', ctrl=True), CNF_POP, 6, 6),
    Step('cnf-select-all', '\x1b[97;9u', dict(kind='key', key='a', ctrl=True), CNF_POP, 0, 7),
    Step('cnf-replace-sel', f'\x1b[200~{CNF_FINAL}\x1b[201~', dict(kind='text', text=CNF_FINAL), CNF_FINAL, 3, 3),
    Step('cnf-ctrl-c', '\x03', dict(kind='key', key='c', ctrl=True), '', 0, 0),
    Step('cnf-up-recall', '\x1b[A', dict(kind='key', key='ArrowUp'), CNF_FINAL, 3, 3),
)


def submitted(lab, profile, root, expected_text=FINAL):
    actual, rows = journal(profile)
    assert actual == root and [r['role'] for r in rows] == ['user', 'assistant']
    request, = lab.requests
    user, = (m for m in request['messages'] if m['role'] == 'user')
    *context, body = user['content']
    for part in context:
        assert part['type'] == 'text' and part['text'].startswith('<system-reminder>')
        assert part['text'].rstrip().endswith('</system-reminder>') and expected_text not in part['text']
    saved, = rows[0]['content']
    assert body['type'] == saved['type'] == 'text'
    sent, recorded = body['text'], saved['text']
    assert sent == recorded == expected_text, '实际请求或历史正文不符'
    assert ''.join(p.get('text', '') for p in rows[1]['content']).strip() == 'pong'
    return dict(root=root, sent=sent, recorded=recorded, requests=len(lab.requests), messages=len(rows))


def desktop(package, output, lab, steps=STEPS, final=FINAL, shots=('select-two', 'undo', 'redo')):
    profile = output / 'profile'
    if steps is EXTENDED_STEPS:
        # 原版在 ab 后可能给出 about，Ctrl+F 此时是采纳，不是跨行移动。
        (profile / 'agent').mkdir(parents=True)
        (profile / '.omp-bot.lock').touch()
        (profile / 'agent/config.yml').write_text(
            'spelling:\n  autocomplete: "off"\ncomposer:\n  predictions: false\n', encoding='utf8')
    trace = []
    rune_steps = steps[:-2] if steps is CONFLICT_STEPS else steps
    with closing(Desktop(package, output / 'rune', profile, 'fixture', lab.server.server_port)) as ui:
        root = ui.wait(lambda s: s['editable'])['root']
        ui.action('click', key='editor')
        for step in rune_steps:
            state = ui.action(**step.rune)
            expected = [len(step.text[:i].encode()) for i in (step.anchor, step.focus)]
            assert state['draft'] == step.text and state['range'] == expected, (
                step.name, state['draft'], state['range'], step.text, expected)
            assert state['root'] == root and state['focus'] == 'editor' and state['editable'], step.name
            assert not state['awaiting'] and not state['users'] and not lab.requests, step.name
            trace.append(dict(step=step.name, draft=state['draft'], utf8=state['range'], requests=len(lab.requests)))
            if step.name in shots:
                ui.action('shot', name=step.name)
        if steps is CONFLICT_STEPS:
            # 桌面端 Ctrl+C 覆盖为复制：折叠光标不清空不退出，全选后复制保留草稿，空稿双按不退出。
            end = len(final.encode())
            no_sel = ui.action('key', key='c', ctrl=True, readClipboard=True)
            assert no_sel['draft'] == final and no_sel['range'] == [end, end] and not lab.requests
            assert no_sel['clipboardContents'] is None
            ui.action('key', key='a', ctrl=True)
            copied = ui.action('key', key='c', ctrl=True, readClipboard=True)
            assert copied['draft'] == final and copied['range'] == [0, end] and not lab.requests
            assert copied['clipboardContents'] == final
            cleared = ui.action('key', key='Backspace')
            assert cleared['draft'] == '' and cleared['range'] == [0, 0]
            for idx in range(2):
                stay = ui.action('key', key='c', ctrl=True, readClipboard=True)
                assert stay['draft'] == '' and stay['editable'] and not stay['awaiting'] and not lab.requests
                assert stay['clipboardContents'] == final
                trace.append(dict(step=f'cnf-ctrl-c-empty-{idx}', draft='', utf8=[0, 0], requests=0))
            restored = ui.action('text', text=final)
            assert restored['draft'] == final and restored['range'] == [end, end]
            trace.append(dict(step='cnf-ctrl-c-copy', draft=final, utf8=[0, end], clipboard=final, requests=0))
        ui.action('enter')
        sent = ui.wait(lambda s: s['editable'] and not s['stop'] and s['texts'] == ['pong'] and not s['draft'])
        assert sent['root'] == root and sent['users'] == [final]
    return dict(steps=trace, **submitted(lab, profile, root, final))


def native(exe, output, lab, steps=STEPS, final=FINAL):
    for folder in (M0, NATIVE):
        if str(folder) not in sys.path:
            sys.path.insert(0, str(folder))
    from ownership_test import captured
    from workflow_live import session

    shutil.copyfile(output / 'profile/agent/config.yml', lab.agent / 'config.yml')
    flags = ('--no-extensions', '--no-skills', '--no-context-files', '--no-prewalk',
             '--no-rules', '--no-lsp', '--no-title', '--no-tools')
    trace = []
    with session(lab, exe, output / 'omp', flags=flags) as host:
        editor = host.ready()
        assert 'undo' in host.features, 'OMP 未声明 undo'
        for step in steps:
            if step.native is None:
                host.event(ev='undo', id=editor)
            else:
                host.raw(captured(host.grant, step.native, 'raw'))
            caret = len(step.text[:step.focus].encode('utf-16-le')) // 2
            try:
                host.wait(lambda: host.nodes[editor]['p'].get('text') == step.text
                          and host.nodes[editor]['p'].get('cursor') == caret, timeout=5)
            except TimeoutError as error:
                props = host.nodes[editor]['p']
                error.add_note(f'{step.name} 期望 {(step.text, caret)}，实测 {(props.get("text"), props.get("cursor"))}')
                raise
            props = host.nodes[editor]['p']
            assert not lab.requests and host.editor() == editor, step.name
            trace.append(dict(step=step.name, draft=props['text'], utf16=props['cursor'], requests=len(lab.requests)))
        host.input('enter', '\r')
        host.wait(lambda: host.message('pong') and host.editor() and not host.nodes[editor]['p'].get('text'))
    return dict(steps=trace, **submitted(lab, lab.root, host.grant['root'], final))


def verify(package, output, extended=False, conflicts=False):
    if extended and conflicts:
        raise ValueError('--extended 与 --conflicts 不能同时指定')
    configure()
    manifest = read(package / 'desktop.json')
    if manifest['headless'] is not True or manifest['omp_fork'] != revision():
        raise ValueError('需要当前锁定的离屏包')
    if output.drive.lower() != 'd:' or output.is_relative_to(ROOT) or output.is_relative_to(package):
        raise ValueError('请使用仓库和安装包之外的 D 盘新目录')
    files = {name: digest(package / name) for name in ('omp-bot.exe', 'rune-bin/rune-window.exe')}
    files.update({'omp/' + name: sha for name, sha in inventory(package / 'omp').items()})
    if files != manifest['files']:
        raise ValueError('离屏包文件与清单不符')
    os.environ['M0_ROOT'] = str(package / 'omp')
    for folder in (M0, NATIVE):
        if str(folder) not in sys.path:
            sys.path.insert(0, str(folder))
    from harness import Lab
    from workflow_live import save

    if conflicts:
        steps, final, shots = CONFLICT_STEPS, CNF_FINAL, (
            'cnf-alt-y', 'cnf-select-all', 'cnf-up-recall',
        )
        mode, label = 'conflicts', 'M2.1 conflicts'
    elif extended:
        steps, final, shots = EXTENDED_STEPS, EXT_FINAL, (
            'ext-page-up-select', 'ext-undo-underscore', 'ext-redo-ctrl-shift-6',
        )
        mode, label = 'extended', 'M2.1 extended'
    else:
        steps, final, shots = STEPS, FINAL, ('select-two', 'undo', 'redo')
        mode, label = 'default', 'M2.1'
    output.mkdir(parents=True)
    subprocess.run(['cargo', 'build', '--locked', '--offline', '--release'], cwd=RUNE.parent, check=True)
    exe = Path(os.environ['CARGO_TARGET_DIR']) / 'release/host.exe'
    with Lab() as lab:
        rune = desktop(package, output, lab, steps=steps, final=final, shots=shots)
    with Lab() as lab:
        omp = native(exe, output, lab, steps=steps, final=final)
    save(output / 'result.json', dict(mode=mode, package=manifest, host=digest(exe), omp=omp, rune=rune))
    print(f'{label} 两端各 {len(steps)} 步编辑未发送，最终请求和用户历史各一次。证据目录 {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--extended', action='store_true', help='运行 M2.1 扩展键位逐键对照')
    group.add_argument('--conflicts', action='store_true', help='运行遵循 OMP 2447d2b 默认键位的 6 项原冲突键位对照（桌面端 Ctrl+A 全选、Ctrl+C 复制按 2026-12-22 裁决覆盖）')
    args = parser.parse_args()
    verify(
        args.package.resolve(strict=True),
        args.output.resolve(),
        extended=args.extended,
        conflicts=args.conflicts,
    )
