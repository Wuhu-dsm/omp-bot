"""主轮阻塞时粘贴真实图片并插话。表面丢失后，仅靠 OMP 重建队列和送达消息。"""
import base64
import json
from threading import Event

from agents import has_input
from harness import Lab


PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='


def run():
    hold, release = Event(), Event()
    main, text = '原消息', '带图的插话'

    def images(req):
        return [part['image_url']['url'] for part in req['messages'][-1]['content']
                if isinstance(part, dict) and part['type'] == 'image_url']

    def reply(req):
        if has_input(req, main):
            hold.set()
            return '首轮回复' if release.wait(25) else '等待超时'
        return '收到插图' if images(req) else 'pong'

    with Lab(reply) as lab:
        pic = lab.cwd / 'm0.png'
        pic.write_bytes(base64.b64decode(PNG))
        models = lab.agent / 'models.yml'
        models.write_text(models.read_text() + '        input: [text, image]\n')
        with lab.start() as h:
            def queued():
                # 同一段文字和图片链接必须出现在同一条待送消息中。
                return any(any(s.get('t') == text for s in spans)
                           and any(s.get('href', '').endswith('/m0.png') for s in spans)
                           for spans in (n['p'].get('spans', []) for n in h.nodes.values()))

            h.send(main)
            try:
                h.wait(hold.is_set)
                # TSP send 仅含文本。走原生括号粘贴路径和回车，保留实际图片附件。
                h.raw(text.encode())
                h.raw(b'\x1b[200~' + str(pic).encode() + b'\x1b[201~')
                h.wait(lambda: any(n['p'].get('role') == 'omp.composer.chip' and n['p'].get('kind') == 'image'
                                   for n in h.nodes.values()))
                h.raw(b'\r')
                h.wait(queued)
                count, surface = len(h.opens), h.sf
                previous = h.nodes
                h.event(ev='gone', ids=[surface])
                h.wait(lambda: len(h.opens) > count and h.sf == surface and h.nodes is not previous and queued())
                assert not any(images(r) for r in lab.requests)
            finally:
                release.set()
            h.wait(lambda: '收到插图' in str(h.nodes) and h.editor())

        # 使用同一份经过 OMP 处理的图片数据核对日志和请求，避免只验证附件文字。
        path, = lab.sessions.glob('*.jsonl')
        messages = [row['message'] for row in map(json.loads, path.read_text().splitlines())
                    if row['type'] == 'message']
        assert [m['role'] for m in messages] == ['user', 'assistant', 'user', 'assistant']
        assert '首轮回复' in str(messages[1]['content']) and '收到插图' in str(messages[3]['content'])
        body, image = messages[2]['content']
        assert body['text'].strip() == text and image['type'] == 'image' and image['data']
        sent, = [r for r in lab.requests if images(r)]
        assert text in str(sent['messages'][-1]['content'])
        assert images(sent) == [f"data:{image['mimeType']};base64,{image['data']}"]
        print('带图排队通过，表面重建后原队列仍在，模型和日志各收到一份图文。')


if __name__ == '__main__':
    run()
