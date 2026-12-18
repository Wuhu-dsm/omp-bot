/** 同轮插话必须以 SDK 的交付事件为准，正文仍能独立复制。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import { UserMessage } from '../user-message';
import { bootTestWorkbench } from './boot';

import type { Desktop, HostControlEvent } from '../../../shared/desktop';
import type { Chat, Workbench } from '../../model';
import type { WorkspaceModels } from '../../provider-scope';
import { createRuntime } from '../../runtime/session';
import { Dock } from '../../dock';

beforeAll(bootTestWorkbench);

function bubble(blockIndex?: number) {
  return renderToStaticMarkup(<SystemUI theme="dark"><UserMessage turnId="turn" text="补充任务"
    blockIndex={blockIndex} editable={false} ready={false} submitting={false} /></SystemUI>);
}

test('同轮插话送达时始终显示反馈，首条消息没有插话标记', () => {
  const html = bubble(0);
  expect(html).toContain('stream-steer');
  expect(html).toContain('role="status"');
  expect(html).toContain('插话已送达');
  expect(bubble()).not.toContain('插话已送达');
});

test('用户气泡显示时裁去附件分隔残留的末尾空行，保留正文内部换行', () => {
  const html = renderToStaticMarkup(<SystemUI theme="dark"><UserMessage turnId="turn" text={'第一行\n\n第二行\n\n\n   \n'}
    editable={false} ready={false} submitting={false} /></SystemUI>);
  expect(html).toContain('第一行\n\n第二行</div>');
  expect(html).not.toContain('第二行\n\n');
});
test('命令受理后保留插话进度，收到同轮用户消息才显示送达', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { clearTimeout }) });
  try {
    const head = Promise.withResolvers<void>();
    const sent: string[] = [];
    let receive!: (event: HostControlEvent) => void;
    const client = { host: {
      onEvent(fn: typeof receive) { receive = fn; return () => {}; },
      async sendPrompt(_id: string, params: { /** 模拟宿主收到的投递方式。 */ streamingBehavior?: string }) {
        sent.push(params.streamingBehavior ?? 'main');
        if (!params.streamingBehavior) await head.promise;
      },
    } } as unknown as Desktop;
    const draft = { text: '任务', files: [], choices: {}, permission: 'yolo' as const };
    let chat = { id: 'chat', draft, tab: { status: 'ready', sessionPath: 'log', runtimeEpoch: 1 },
      turns: [], queue: [], requests: [] } as unknown as Chat;
    const get = () => ({ active: chat.id, chats: [chat], notifySession() {} } as unknown as Workbench);
    const runtime = createRuntime(client, get, (_, patch) => { chat = { ...chat, ...patch }; },
      { capture: () => () => {} } as unknown as WorkspaceModels, () => {});
    const dock = () => renderToStaticMarkup(<SystemUI theme="light"><Dock chat={chat} /></SystemUI>);
    const started = runtime.start(chat.id, draft);
    const emit = (event: Extract<HostControlEvent, { kind: 'session_event' }>['event']) =>
      receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event });
    emit({ type: 'agent_start', turnId: 'native' });
    emit({ type: 'message_end', role: 'user', payload: { text: '任务' } });
    chat.queue = [{ ...draft, id: 'more', text: '补充', mode: 'steer' }];
    expect(dock()).toContain('在本轮插话');
    emit({ type: 'turn_start' });
    await Promise.resolve();
    expect(sent).toEqual(['main', 'steer']);
    expect(chat.queue).toHaveLength(0);
    expect(dock()).toContain('等待本轮接收');
    expect(chat.turns![0].blocks).toHaveLength(0);
    emit({ type: 'message_end', role: 'user', payload: { text: '补充\n\n\n' } });
    expect(dock()).not.toContain('等待本轮接收');
    expect(chat.turns![0].blocks).toEqual([{ kind: 'user', text: '补充' }]);
    head.resolve();
    await started;
    expect(chat.turns).toHaveLength(1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
