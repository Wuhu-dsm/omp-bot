"""运行由原扩展加载器挂载的选择器和纯行画布，核对回调而非只看控件。"""
import json
from harness import Lab

FIXTURE = r"""
import { UiNode } from '@oh-my-pi/pi-tui';
import { appendFileSync } from 'node:fs';

/** 只在测试工作目录中保存原回调的结果。 */
export default function m0(pi) {
    const log = value => appendFileSync('m0-events.jsonl', JSON.stringify(value) + '\n');
    pi.registerCommand('mzerochoices', {
        description: '验证扩展选择器',
        async handler(_args, ctx) {
            log(['选中', await ctx.ui.select('测试扩展', ['甲项', '乙项'])]);
        }
    });
    pi.registerCommand('mzerocanvas', {
        description: '验证画布指针边界',
        async handler(_args, ctx) {
            const result = await ctx.ui.custom((_ui, _theme, _keys, done) =>
                new UiNode('canvas', {
                    paint: () => ['含指针回调的画布'],
                    onMouse: () => { done('鼠标'); return true; },
                    onKey: key => { done(key.raw); return true; }
                })
            );
            log(['画布', result]);
        }
    });
    pi.registerCommand('mzerorows', {
        description: '验证扩展画布',
        async handler(_args, ctx) {
            const result = await ctx.ui.custom((_ui, _theme, _keys, done) => {
                const inputs = [];
                return {
                    render(width) {
                        return ['自绘画布' + inputs.length, 'A'.repeat(width + 10)];
                    },
                    handleInput(data) {
                        if (data === 'q') done(inputs);
                        else inputs.push(data);
                    },
                    dispose() { log(['销毁']); }
                };
            });
            log(['输入', result]);
        }
    });
}
"""


def run():
    """以原生事件选择第二项、取消选择，随后通过原始按键和粘贴驱动行组件。"""
    with Lab() as lab:
        ext = lab.cwd / 'm0.ts'
        ext.write_text(FIXTURE)
        output = lab.cwd / 'm0-events.jsonl'

        def callbacks():
            return [json.loads(line) for line in output.read_text().splitlines()] if output.exists() else []

        with lab.start('-e', str(ext)) as h:
            def selector():
                return next((n for n in h.nodes.values()
                             if n['p'].get('role') == 'omp.hook-select.options'), None)

            h.send('/mzerochoices')
            options = h.wait(selector)
            assert options['k'] == 'list'
            items = [n for n in h.nodes.values() if n['parent'] == options['id'] and n['k'] == 'item']
            assert [n['p']['label'][0]['t'] for n in items] == ['甲项', '乙项']
            assert options['p']['selected'] == items[0]['id']
            h.event(ev='activate', id=options['id'], item=items[1]['id'])
            h.wait(lambda: not selector() and callbacks())
            assert callbacks() == [['选中', '乙项']]
            h.send('/mzerochoices')
            h.wait(selector)
            h.raw(b'\x1b')
            h.wait(lambda: not selector() and len(callbacks()) == 2)
            assert callbacks()[1] == ['选中', None]

            def canvas():
                return next((n['p'] for n in h.nodes.values() if n['k'] == 'rows'
                             and n['p']['lines'][0].startswith('自绘画布')), None)

            h.send('/mzerorows')
            rows = h.wait(canvas)
            width = rows['cols']
            assert rows['lines'] == ['自绘画布0', 'A' * width]
            assert 'actions' not in rows
            h.raw(b'z')
            h.wait(lambda: canvas()['lines'][0] == '自绘画布1')
            paste = '\x1b[200~中文粘贴\x1b[201~'
            h.raw(paste.encode())
            h.wait(lambda: canvas()['lines'][0] == '自绘画布2')
            h.raw(b'q')
            h.wait(lambda: not canvas() and len(callbacks()) >= 4)
            assert callbacks()[2:] == [['销毁'], ['输入', ['z', paste]]], callbacks()
            h.send('/mzerocanvas')
            pointer = h.wait(lambda: next((n for n in h.nodes.values()
                                           if n['p'].get('lines') == ['含指针回调的画布']), None), 4)
            assert pointer['k'] == 'rows' and set(pointer['p']) == {'lines', 'cols'}
            h.raw(b'k')
            h.wait(lambda: pointer['id'] not in h.nodes and len(callbacks()) == 5)
            assert callbacks()[-1] == ['画布', 'k']
            assert not lab.requests
            print(f'扩展通过，选择和取消各一次，自绘画布按 {width} 列裁剪，原始键、中文粘贴、重绘和销毁均生效。含指针回调的画布仅发出列数和行文本。')


if __name__ == '__main__':
    run()
