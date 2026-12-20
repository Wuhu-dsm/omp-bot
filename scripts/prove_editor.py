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


def submitted(lab, profile, root):
    actual, rows = journal(profile)
    assert actual == root and [r['role'] for r in rows] == ['user', 'assistant']
    request, = lab.requests
    user, = (m for m in request['messages'] if m['role'] == 'user')
    *context, body = user['content']
    for part in context:
        assert part['type'] == 'text' and part['text'].startswith('<system-reminder>')
        assert part['text'].rstrip().endswith('</system-reminder>') and FINAL not in part['text']
    saved, = rows[0]['content']
    assert body['type'] == saved['type'] == 'text'
    sent, recorded = body['text'], saved['text']
    assert sent == recorded == FINAL, '实际请求或历史正文不符'
    assert ''.join(p.get('text', '') for p in rows[1]['content']).strip() == 'pong'
    return dict(root=root, sent=sent, recorded=recorded, requests=len(lab.requests), messages=len(rows))


def desktop(package, output, lab):
    profile = output / 'profile'
    trace = []
    with closing(Desktop(package, output / 'rune', profile, 'fixture', lab.server.server_port)) as ui:
        root = ui.wait(lambda s: s['editable'])['root']
        ui.action('click', key='editor')
        for step in STEPS:
            state = ui.action(**step.rune)
            expected = [len(step.text[:i].encode()) for i in (step.anchor, step.focus)]
            assert state['draft'] == step.text and state['range'] == expected, (
                step.name, state['draft'], state['range'], step.text, expected)
            assert state['root'] == root and state['focus'] == 'editor' and state['editable'], step.name
            assert not state['awaiting'] and not state['users'] and not lab.requests, step.name
            trace.append(dict(step=step.name, draft=state['draft'], utf8=state['range'], requests=len(lab.requests)))
            if step.name in ('select-two', 'undo', 'redo'):
                ui.action('shot', name=step.name)
        ui.action('enter')
        sent = ui.wait(lambda s: s['editable'] and not s['stop'] and s['texts'] == ['pong'] and not s['draft'])
        assert sent['root'] == root and sent['users'] == [FINAL]
    return dict(steps=trace, **submitted(lab, profile, root))


def native(exe, output, lab):
    from ownership_test import captured
    from workflow_live import session

    shutil.copyfile(output / 'profile/agent/config.yml', lab.agent / 'config.yml')
    flags = ('--no-extensions', '--no-skills', '--no-context-files', '--no-prewalk',
             '--no-rules', '--no-lsp', '--no-title', '--no-tools')
    trace = []
    with session(lab, exe, output / 'omp', flags=flags) as host:
        editor = host.ready()
        assert 'undo' in host.features, 'OMP 未声明 undo'
        for step in STEPS:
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
    return dict(steps=trace, **submitted(lab, lab.root, host.grant['root']))


def verify(package, output):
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

    output.mkdir(parents=True)
    subprocess.run(['cargo', 'build', '--locked', '--offline', '--release'], cwd=RUNE.parent, check=True)
    exe = Path(os.environ['CARGO_TARGET_DIR']) / 'release/host.exe'
    with Lab() as lab:
        rune = desktop(package, output, lab)
    with Lab() as lab:
        omp = native(exe, output, lab)
    save(output / 'result.json', dict(package=manifest, host=digest(exe), omp=omp, rune=rune))
    print(f'M2.1 两端各 {len(STEPS)} 步编辑未发送，最终请求和用户历史各一次。证据目录 {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(strict=True), args.output.resolve())
