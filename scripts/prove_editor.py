"""M2.1 在同一离屏包逐键比对原生 OMP 和 Rune，分别核对实际请求与历史。"""
import argparse
from contextlib import closing
import os
from pathlib import Path
import shutil
import subprocess
from typing import NamedTuple

from build_desktop import ROOT, RUNE, configure, digest, inventory, revision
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
STEPS = (
    Step('paste', f'\x1b[200~{DRAFT}\x1b[201~', dict(kind='text', text=DRAFT), DRAFT, 7, 7),
    Step('left', '\x1b[D', dict(kind='key', key='ArrowLeft'), DRAFT, 6, 6),
    Step('select-one', '\x1b[1;2D', dict(kind='key', key='ArrowLeft', shift=True), DRAFT, 6, 5),
    Step('select-two', '\x1b[1;2D', dict(kind='key', key='ArrowLeft', shift=True), DRAFT, 6, 4),
    Step('delete', '\x1b[3~', dict(kind='key', key='Delete'), SHORT, 4, 4),
    Step('undo', None, dict(kind='key', key='z', ctrl=True), DRAFT, 6, 4),
    Step('redo', '\x1e', dict(kind='key', key='y', ctrl=True), SHORT, 4, 4),
    Step('right', '\x1b[C', dict(kind='key', key='ArrowRight'), SHORT, 5, 5),
    Step('backspace', '\x7f', dict(kind='key', key='Backspace'), FINAL, 4, 4),
    Step('undo-key', '\x1f', dict(kind='key', key='z', ctrl=True), SHORT, 5, 5),
    Step('redo-key', '\x1e', dict(kind='key', key='z', ctrl=True, shift=True), FINAL, 4, 4),
)

EXT_DRAFT = '首行 ab\n甲乙\U0001f431丙丁\n尾行'
EXT_TYPED = '首行 ab\n甲乙\U0001f431丙丁尾\n尾行'
EXT_K1 = '首行 ab\n甲乙\U0001f431\n尾行'
EXT_K2 = '首行 ab\n甲乙\U0001f431尾行'
EXT_K3 = '首行 ab\n甲乙\U0001f431'
EXT_K4 = '首行 ab\n'
EXT_FINAL = '首行 ab'
# 仅覆盖与 dev 无冲突的 M2.1 键位；终端转义序列按 OMP packages/tui/src/driver/input/keys.ts 核对。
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
    trace = []
    with closing(Desktop(package, output / 'rune', profile, 'fixture', lab.server.server_port)) as ui:
        root = ui.wait(lambda s: s['editable'])['root']
        ui.action('click', key='editor')
        for step in steps:
            state = ui.action(**step.rune)
            expected = [len(step.text[:i].encode()) for i in (step.anchor, step.focus)]
            assert state['draft'] == step.text and state['range'] == expected, (
                step.name, state['draft'], state['range'], step.text, expected)
            assert state['root'] == root and state['focus'] == 'editor' and state['editable'], step.name
            assert not state['awaiting'] and not state['users'] and not lab.requests, step.name
            trace.append(dict(step=step.name, draft=state['draft'], utf8=state['range'], requests=len(lab.requests)))
            if step.name in shots:
                ui.action('shot', name=step.name)
        ui.action('enter')
        sent = ui.wait(lambda s: s['editable'] and not s['stop'] and s['texts'] == ['pong'] and not s['draft'])
        assert sent['root'] == root and sent['users'] == [final]
    return dict(steps=trace, **submitted(lab, profile, root, final))


def native(exe, output, lab, steps=STEPS, final=FINAL):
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


def verify(package, output, extended=False):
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
    from harness import Lab
    from workflow_live import save

    if extended:
        steps, final, shots = EXTENDED_STEPS, EXT_FINAL, (
            'ext-page-up-select', 'ext-undo-underscore', 'ext-redo-ctrl-shift-6',
        )
        mode = 'extended'
    else:
        steps, final, shots = STEPS, FINAL, ('select-two', 'undo', 'redo')
        mode = 'default'
    output.mkdir(parents=True)
    subprocess.run(['cargo', 'build', '--locked', '--offline', '--release'], cwd=RUNE.parent, check=True)
    exe = Path(os.environ['CARGO_TARGET_DIR']) / 'release/host.exe'
    with Lab() as lab:
        rune = desktop(package, output, lab, steps=steps, final=final, shots=shots)
    with Lab() as lab:
        omp = native(exe, output, lab, steps=steps, final=final)
    save(output / 'result.json', dict(mode=mode, package=manifest, host=digest(exe), omp=omp, rune=rune))
    label = 'M2.1 extended' if extended else 'M2.1'
    print(f'{label} 两端各 {len(steps)} 步编辑未发送，最终请求和用户历史各一次。证据目录 {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--extended', action='store_true', help='运行与 dev 无冲突的 M2.1 扩展键位逐键对照')
    args = parser.parse_args()
    verify(args.package.resolve(strict=True), args.output.resolve(), extended=args.extended)
