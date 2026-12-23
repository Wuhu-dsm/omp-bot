"""用 Rune 原生按键、回环请求和会话日志验证待发消息与重试。"""
import hashlib
import json
from pathlib import Path
from threading import Event

from prove_desktop import Desktop, fixture, journal, read
from prove_m2 import controls, replace


def user_texts(messages):
    texts = []
    for message in messages:
        if message['role'] != 'user':
            continue
        body = message['content']
        text = body if isinstance(body, str) else ''.join(
            part['text'] for part in body if part['type'] == 'text'
        )
        if text.startswith('<system-reminder>\n'):
            _, _, text = text.partition('</system-reminder>')
        if not text.startswith('<system-injection>\n'):
            texts.append(text)
    return texts


def verify(package: Path, output: Path):
    manifest = read(package / 'desktop.json')
    repo = Path(__file__).resolve().parents[1]
    if (not __debug__ or manifest['headless'] is not True or output.drive.lower() != 'd:'
            or output.exists() or output.is_relative_to(repo) or output.is_relative_to(package)):
        raise ValueError('需要启用断言、离屏包和仓库及安装包之外的 D 盘新目录')
    for name, digest in manifest['files'].items():
        with (package / name).open('rb') as file:
            assert hashlib.file_digest(file, 'sha256').hexdigest() == digest, name
    profile = output / 'profile'
    (profile / 'workspace').mkdir(parents=True)
    (profile / '.omp-bot.lock').touch()
    (profile / 'agent').mkdir()
    (profile / 'agent/config.yml').write_text('composer:\n  predictions: false\n', encoding='utf8')

    release = Event()
    replies = ['首轮流', '重试流', '恢复回答', '队列已交付']
    original, queued, draft = '正在处理的问题', '稍候送达', '尚未提交的草稿'

    def respond(n, emit):
        emit(dict(role='assistant', content=replies[n - 1] + '\n\n'))
        if n <= 2 and not release.wait(18):
            raise TimeoutError('测试窗口没有释放回环请求')

    with fixture() as server:
        server.respond = respond
        ui = Desktop(package, output / 'window', profile, 'fixture', server.server_port)
        try:
            root = ui.wait(lambda s: s['editable'])['root']
            ui.ask(original)
            ui.wait(lambda s: s['stop'] and any(replies[0] in text for text in s['texts']), 8)
            ui.ask(queued)
            controls(ui, ['queue-card'], timeout=5)
            ui.wait(lambda s: not s['draft'] and not s['awaiting'], 5)
            assert replace(ui, draft)['draft'] == draft

            ui.action('key', key='F5')
            ui.wait(lambda s: s['stop'] and len(server.calls) == 2 and not s['awaiting'], 10)
            ui.action('key', key='r', alt=True)
            assert controls(ui, ['queue-card'], timeout=5)['draft'] == draft
            started = [user_texts(call) for call in server.calls]
            assert started == [[original], [original]], started

            ui.action('click', key='send')
            ui.wait(lambda s: not s['stop'] and not s['awaiting'], 8)
            assert controls(ui, ['queue-card', 'queue-retry'], timeout=5)['draft'] == draft
            assert len(server.calls) == 2
            ui.action('shot', name='paused')

            ui.action('key', key='r', alt=True)
            ui.wait(lambda s: not s['stop'] and not s['awaiting'] and replies[3] in '\n'.join(s['texts']), 10)
            assert controls(ui, ['editor'], missing=['queue-card'], timeout=5)['draft'] == draft
            ui.action('shot', name='delivered')
        finally:
            release.set()
            ui.close()

        request_users = [user_texts(call) for call in server.calls]
        assert request_users == [[original], [original], [original], [original, queued]], request_users
        persisted_root, messages = journal(profile)
        assert persisted_root == root
        transcript_users = user_texts(messages)
        assert transcript_users == [original, queued], transcript_users
        evidence = dict(root=root, request_users=request_users, transcript_users=transcript_users)
        (output / 'verified.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf8')
    print('M2.6  F5 只重试一次，停止保留草稿和队列，Alt+R 后才交付待发消息。', flush=True)
