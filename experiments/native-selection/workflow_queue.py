"""F07。实际图片交给原输入控制器。测试侧不解析图片内容，不创建本地队列。"""
import base64
import hashlib
from threading import Event
from urllib.parse import unquote

from agents import has_input
from harness import Lab
from ownership_test import journal
from queue_reload import PNG
from workflow_live import session


def images(req):
    return [item['image_url']['url'] for item in req['messages'][-1]['content']
            if isinstance(item, dict) and item.get('type') == 'image_url']


def queued(host, text, filename):
    """同一待送消息中必须同时含有目标文字和附件原生链接。"""
    for item in host.nodes.values():
        spans = item['p'].get('spans', [])
        if any(s.get('t') == text for s in spans) and any(
                unquote(s.get('href', '')).replace('\\', '/').endswith('/' + filename) for s in spans):
            return item['id']


def queue(exe, output, ui):
    """在第一轮仍挂起时重建表面。释放前确认队列存在、附件尚未发送。"""
    first, text = '原消息', '带图的插话'
    hold, release = Event(), Event()

    def reply(req):
        if has_input(req, first):
            hold.set()
            return '首轮回复' if release.wait(50) else '等待超时'
        return '收到插图' if images(req) else 'pong'

    with Lab(reply) as lab:
        models = lab.agent / 'models.yml'
        with models.open('a', encoding='utf-8') as stream:
            stream.write('        input: [text, image]\n')
        pic = lab.cwd / 'm0.png'
        pic.write_bytes(base64.b64decode(PNG))
        with session(lab, exe, output / 'queue', ui) as h:
            h.input('send', first)
            try:
                h.wait(hold.is_set)
                h.input('paste', text)
                h.wait(lambda: h.editor() and h.nodes[h.editor()]['p'].get('text') == text)
                h.input('paste', str(pic))
                h.wait(lambda: any(n['p'].get('role') == 'omp.composer.chip' and n['p'].get('kind') == 'image'
                                   for n in h.nodes.values()))
                h.snapshot('attached', text=text, file=pic.name)
                h.input('enter', '\r')
                before = h.wait(lambda: queued(h, text, pic.name))
                h.snapshot('queued', text=text, file=pic.name, node=before)
                h.rebuild()
                after = h.wait(lambda: queued(h, text, pic.name))
                h.snapshot('rebuilt', text=text, file=pic.name, node=after)
                assert not any(images(req) for req in lab.requests)
            finally:
                release.set()
            h.wait(lambda: h.message('收到插图') and h.editor())
            h.snapshot('delivered', text=text)
        path, = lab.sessions.glob('*.jsonl')
        root, log = journal(path)
        assert root == h.grant['root']
        assert [m['role'] for m in log] == ['user', 'assistant'] * 2
        assert has_input({'messages': log[:1]}, first)
        assert '首轮回复' in str(log[1]['content']) and '收到插图' in str(log[3]['content'])
        body, image = log[2]['content']
        assert body['text'].strip() == text and image['type'] == 'image' and image['data']
        assert sum(has_input(req, first) for req in lab.requests) == 1
        sent, = [req for req in lab.requests if images(req)]
        assert text in str(sent['messages'][-1]['content'])
        assert images(sent) == [f"data:{image['mimeType']};base64,{image['data']}"]
        payload = base64.b64decode(image['data'], validate=True)
        return dict(root=root, before=before, after=after, roles=[m['role'] for m in log],
                    file_sha256=hashlib.sha256(pic.read_bytes()).hexdigest(),
                    image_sha256=hashlib.sha256(payload).hexdigest(), image_bytes=len(payload),
                    images_in_model=1, images_in_log=1, delivered_before_release=0)
