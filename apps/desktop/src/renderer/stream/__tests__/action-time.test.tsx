import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool, Turn } from '../../model';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function render(progress?: Turn['progress'], tool?: Tool, pending = false, duration?: number) {
  const started = Date.now() - 602000;
  const turn: Turn = { id: 'clock', started, user: '检查', progress,
    ended: duration === undefined ? undefined : started + duration,
    blocks: tool ? [{ kind: 'tool', tool }] : [] };
  return renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="clock" turn={turn}
    pending={pending} latest editable={false} editReady={false} editSubmitting={false}
    memory={{ live: true, groups: new Map(), offsets: new Map(), disclosures: new Map() }} /></SystemUI>);
}

test('整轮已过 602 秒时只显示当前思考的 8 秒，末帧停表且明细不重复', () => {
  const html = render({ kind: 'thinking', started: 1000, ended: 9000, text: '核对文件' });
  expect(html).toContain('<time>8 秒</time>');
  expect(html.match(/<time>/g)).toHaveLength(1);
  expect(html).not.toContain('602 秒');
});

test('切换工具后只计当前调用，等待和短动作没有累计计时', () => {
  const tool: Tool = { id: 'cmd', name: 'bash', started: Date.now() - 65000, status: 'running', args: {}, output: '' };
  expect(render(undefined, tool)).toContain('<time>1 分 05 秒</time>');
  expect(render(undefined, tool, true)).not.toContain('<time>');
  expect(render(undefined, { ...tool, status: 'success' })).not.toContain('<time>');
  expect(render({ kind: 'thinking', started: Date.now(), text: '' }, tool)).not.toContain('<time>');
  expect(render({ kind: 'waiting' })).not.toContain('<time>');
});

test('结算后才显示整轮分秒和小时', () => {
  expect(render(undefined, undefined, false, 602000)).toContain('用时 10 分 02 秒');
  expect(render(undefined, undefined, false, 4320000)).toContain('用时 1 小时 12 分');
});
