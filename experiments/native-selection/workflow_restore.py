"""F10 与 W5。只用明确结束的普通文本会话，按原文件恢复并追加一次。"""
import hashlib

from agents import has_input
from host_test import TEXT
from harness import Lab
from ownership_test import journal, verify_log
from workflow_live import session


EXTRA = '恢复后追加一次'
GUARD = '独立对照根'
STALE = '上个进程遗留的输入'


def send(h, text, expected_turns):
    """区分先前的回复和新回复。只在原生编辑器已恢复且没有附件时结束等待。"""
    h.input('send', text)

    def done():
        return h.editor() and h.message(text) and sum(
            n['k'] == 'md' and n['p'].get('text') == 'pong' for n in h.nodes.values()
        ) == expected_turns

    h.wait(done)
    h.pump(0.4)
    assert not h.nodes[h.editor()]['p'].get('text')
    assert not any(n['p'].get('role') in ('omp.composer.chip', 'omp.fleet.receipt')
                   for n in h.nodes.values())
    assert h.bind()['approval'] == ''


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def restore(exe, output, ui):
    """先生成独立的原生对照文件，再核对同一目标根的启动、显式退出和恢复。"""
    with Lab() as lab:
        with session(lab, exe, output / 'control') as control:
            send(control, GUARD, 1)
        other = verify_log(lab.sessions, control.grant['root'], [GUARD])
        untouched = digest(other)
        with session(lab, exe, output / 'initial', ui) as first:
            send(first, TEXT, 1)
            held = first.pending(STALE)
            first.snapshot('initial', input=TEXT)
        root = first.grant['root']
        path = verify_log(lab.sessions, root, [TEXT])
        assert path != other and path.is_absolute()
        before = digest(path)
        previous = journal(path)[1]
        with session(lab, exe, output / 'restore', ui, ('--resume', str(path)), (TEXT, 'pong')) as resumed:
            assert resumed.grant['root'] == root and resumed.grant['host'] != first.grant['host']
            assert journal(path)[1] == previous
            resumed.reject(held)
            resumed.snapshot('restored', input=TEXT)
            send(resumed, EXTRA, 2)
            resumed.snapshot('appended', input=EXTRA)
        assert verify_log(lab.sessions, root, [TEXT, EXTRA]) == path
        assert journal(path)[1][:2] == previous
        assert set(lab.sessions.glob('*.jsonl')) == {path, other} and digest(other) == untouched
        calls = [sum(has_input(r, text) for r in lab.requests) for text in [GUARD, TEXT, EXTRA, STALE]]
        assert calls == [1, 1, 1, 0], calls
        return dict(root=root, file=path.name, before_sha256=before, after_sha256=digest(path),
                    other_sha256=untouched, ready=first.ready_sample, restored=resumed.ready_sample,
                    request_counts=calls, roles=[m['role'] for m in journal(path)[1]])
