/** 回归测试：发送带图消息即时展示、插话带图、结算无缝衔接、改发保留图片，以及用户气泡限高折叠与点击外部缩回。 */
import { beforeAll, beforeEach, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Desktop, HostControlEvent } from '../../../shared/desktop';
import type { Chat, Draft, Turn, Workbench } from '../../model';
import type { WorkspaceModels } from '../../provider-scope';
import { SystemUI } from '../../components/ui';
import { createRuntime } from '../../runtime/session';
import { reduceEvents } from '../../runtime/reduce';
import { commitEdit, messageEdit } from '../../runtime/edit';
import { TurnView } from '../turn';
import { UserMessage } from '../user-message';
import { clearInputImageCache } from '../input-record';
import { bindOutsideCollapse, hasSelectedText, measureBubbleOverflow } from '../user-bubble-collapse';
import type { TurnViewState } from '../tool-group';
import { bootTestWorkbench } from './boot';

const sampleThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
const steerThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACcRAv8m17yBAAAAAElFTkSuQmCC';

beforeAll(bootTestWorkbench);
beforeEach(clearInputImageCache);

function memoryState(): TurnViewState {
  return { groups: new Map(), offsets: new Map(), disclosures: new Map(), live: true };
}

function renderTurn(turn: Turn, theme: 'dark' | 'light' = 'dark') {
  return renderToStaticMarkup(<SystemUI theme={theme}>
    <TurnView chatId="chat-img" turn={turn} pending={false} latest memory={memoryState()}
      editable={false} editReady={false} editSubmitting={false} />
  </SystemUI>);
}

test('带图片发送后立即展示乐观缩略图，插话带图同步展示，结算后无缝切换且不双份渲染', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { clearTimeout }) });
  try {
    const head = Promise.withResolvers<void>();
    let receive!: (event: HostControlEvent) => void;
    const client = { host: {
      onEvent(fn: typeof receive) { receive = fn; return () => {}; },
      async sendPrompt(_id: string, params: { /** 投递方式。 */ streamingBehavior?: string }) {
        if (!params.streamingBehavior) await head.promise;
      },
    } } as unknown as Desktop;

    const imageDraft: Draft = {
      text: '看看这张截图',
      files: [{ id: 'asset-1', kind: 'image', name: '界面截图.png', thumbnail: sampleThumb }],
      choices: {},
      permission: 'yolo',
    };
    let chat = {
      id: 'chat-img', draft: imageDraft, tab: { status: 'ready', sessionPath: 'log', runtimeEpoch: 1 },
      turns: [], queue: [], requests: [],
    } as unknown as Chat;
    const get = () => ({ active: chat.id, chats: [chat], notifySession() {} } as unknown as Workbench);
    const runtime = createRuntime(client, get, (_, patch) => { chat = { ...chat, ...patch }; },
      { capture: () => () => {} } as unknown as WorkspaceModels, () => {});

    const started = runtime.start(chat.id, imageDraft);
    const emit = (event: Extract<HostControlEvent, { kind: 'session_event' }>['event']) =>
      receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event });

    // 1) 发送瞬间（agent_end 之前）即展示乐观图片缩略图
    expect(chat.turns![0].pendingInputs).toHaveLength(1);
    const liveHtml = renderTurn(chat.turns![0]);
    expect(liveHtml).toContain('data-input-asset="image"');
    expect(liveHtml).toContain('data-input-pending=""');
    expect(liveHtml).toContain(`src="${sampleThumb}"`);
    expect(liveHtml).toContain('界面截图.png');

    // 2) 运行中插话携带图片：交付 user message_end 后立即展示插话缩略图
    emit({ type: 'message_end', role: 'user', payload: { text: '看看这张截图' } });
    chat.queue = [{
      id: 'steer-1', text: '再看这张补充图', mode: 'steer', choices: {}, permission: 'yolo',
      files: [{ id: 'asset-2', kind: 'image', name: '补充图.png', thumbnail: steerThumb }],
    }];
    emit({ type: 'turn_start' });
    await Promise.resolve();
    emit({ type: 'message_end', role: 'user', payload: { text: '再看这张补充图' } });

    const steerHtml = renderTurn(chat.turns![0]);
    expect(steerHtml.match(/data-input-asset="image"/g)?.length).toBe(2);
    expect(steerHtml).toContain('补充图.png');
    expect(steerHtml).toContain(`src="${steerThumb}"`);

    // 3) 整轮结束携带正式 inputs：清理 pendingInputs、无缝保留过渡缩略图、无双份渲染
    const settledTurn = reduceEvents(chat.turns![0], [{
      type: 'agent_end',
      settlement: {
        anchorId: 'u1',
        userEntryIds: ['u1', 'u2'],
        started: chat.turns![0].started,
        ended: Date.now(),
        inputs: [
          { entryId: 'u1', items: [{ kind: 'image', name: '界面截图.png', delivery: 'original', ref: 'local://attached-image-1.png' }] },
          { entryId: 'u2', items: [{ kind: 'image', name: '补充图.png', delivery: 'original', ref: 'local://attached-image-2.png' }] },
        ],
      },
    }], Date.now());

    expect(settledTurn.pendingInputs).toBeUndefined();
    const steerBlock = settledTurn.blocks.find(b => b.kind === 'user');
    expect(steerBlock?.kind === 'user' && steerBlock.pendingInputs).toBeUndefined();
    expect(settledTurn.inputThumbnails).toEqual({
      'local://attached-image-1.png': sampleThumb,
      'local://attached-image-2.png': steerThumb,
    });

    const settledHtml = renderTurn(settledTurn);
    expect(settledHtml.match(/data-input-asset="image"/g)?.length).toBe(2);
    expect(settledHtml).not.toContain('data-input-pending=""');
    expect(settledHtml).toContain('local://attached-image-1.png');
    expect(settledHtml).toContain('local://attached-image-2.png');
    expect(settledHtml).toContain(`src="${sampleThumb}"`);
    expect(settledHtml).toContain(`src="${steerThumb}"`);
    expect(settledHtml).toContain('原生媒体');

    head.resolve();
    await started;
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('仅发送图片无文字时也能在运行中立即渲染乐观图片，插话失败不会错配后续插话附件', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { clearTimeout }) });
  try {
    const head = Promise.withResolvers<void>();
    let receive!: (event: HostControlEvent) => void;
    let steerAttempts = 0;
    const client = { host: {
      onEvent(fn: typeof receive) { receive = fn; return () => {}; },
      async sendPrompt(_id: string, params: { /** 投递方式。 */ streamingBehavior?: string }) {
        if (!params.streamingBehavior) return await head.promise;
        if (++steerAttempts === 1) throw new Error('插话暂时不可用');
      },
    } } as unknown as Desktop;

    const imageOnly: Draft = {
      text: '',
      files: [{ id: 'only-img', kind: 'image', name: '纯图.png', thumbnail: sampleThumb }],
      choices: {},
      permission: 'yolo',
    };
    let chat = {
      id: 'chat-img', draft: imageOnly, tab: { status: 'ready', sessionPath: 'log', runtimeEpoch: 1 },
      turns: [], queue: [], requests: [],
    } as unknown as Chat;
    const get = () => ({ active: chat.id, chats: [chat], notifySession() {} } as unknown as Workbench);
    const runtime = createRuntime(client, get, (_, patch) => { chat = { ...chat, ...patch }; },
      { capture: () => () => {} } as unknown as WorkspaceModels, () => {});

    const started = runtime.start(chat.id, imageOnly);
    const emit = (event: Extract<HostControlEvent, { kind: 'session_event' }>['event']) =>
      receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event });

    const html = renderTurn(chat.turns![0]);
    expect(html).toContain('data-input-asset="image"');
    expect(html).toContain('纯图.png');
    expect(html).not.toContain('user-bubble');

    // 首次插话失败后恢复队列，不误把失败插话的图片绑给后续纯文字插话
    emit({ type: 'message_end', role: 'user', payload: { text: '' } });
    chat.queue = [{
      id: 's-fail', text: '失败插话', mode: 'steer', choices: {}, permission: 'yolo',
      files: [{ id: 'fail-img', kind: 'image', name: '失败图.png', thumbnail: steerThumb }],
    }];
    emit({ type: 'turn_start' });
    await Promise.resolve();
    await Promise.resolve();
    expect(chat.paused).toBeTrue();
    const restored = chat.queue[0]?.files[0];
    expect(restored?.kind === 'image' && restored.name).toBe('失败图.png');

    chat = { ...chat, paused: false, queue: [{ id: 's-ok', text: '纯文字插话', mode: 'steer', choices: {}, permission: 'yolo', files: [] }] };
    emit({ type: 'turn_start' });
    await Promise.resolve();
    emit({ type: 'message_end', role: 'user', payload: { text: '纯文字插话' } });
    expect(chat.turns![0].blocks).toEqual([{ kind: 'user', text: '纯文字插话' }]);

    head.resolve();
    await started;
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('编辑带图片的历史消息保留原附件回执，重发期间乐观展示不丢失', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { clearTimeout }) });
  try {
    const receipt = { kind: 'image' as const, name: '报错.png', delivery: 'original' as const, ref: 'local://attached-image-err.png' };
    const head = Promise.withResolvers<void>();
    let receive!: (event: HostControlEvent) => void;
    const client = { host: {
      onEvent(fn: typeof receive) { receive = fn; return () => {}; },
      async sendPrompt() { await head.promise; },
    } } as unknown as Desktop;

    const draft: Draft = { text: '', files: [], choices: {}, permission: 'yolo' };
    let chat = {
      id: 'chat-edit', name: '项目', cwd: '/project', title: '测试', updated: 1,
      running: false, pinned: false, paused: false, requests: [], queue: [], draft,
      tab: { status: 'ready', sessionPath: 'log', runtimeEpoch: 1 },
      turns: [{
        id: 't1', user: '帮我看图', userEntry: 'u1', started: 1, ended: 2, blocks: [
          { kind: 'text', text: '初版回复' },
          { kind: 'user', text: '旧插话', userEntry: 'u2' },
        ],
        inputs: [
          { entryId: 'u1', items: [receipt] },
          { entryId: 'u2', items: [{ kind: 'file', name: 'a.ts', delivery: 'reference' }] },
        ],
      }],
    } as unknown as Chat;

    // 1) 编辑轮首消息保留图片回执
    const editing = messageEdit(chat, 't1')!;
    expect(editing.inputs).toEqual([receipt]);

    // 2) 编辑插话提交时，保留前半轮轮首自己的附件回执
    const steerEdit = messageEdit(chat, 't1', 1)!;
    const committedPrefix = commitEdit({ ...chat, editing: steerEdit }, { id: 'new', user: '新插话', started: 10, blocks: [] }, {
      type: 'edit_committed', userEntryId: 'u3', partialSettlementId: 'p1',
    });
    expect(committedPrefix.turns![0].inputs).toEqual([{ entryId: 'u1', items: [receipt] }]);

    // 3) 发起编辑重发并在 edit_committed 后检查运行中乐观附件立即存在
    chat = { ...chat, editing: { ...editing, text: '换个问法看图' } };
    const get = () => ({ active: chat.id, chats: [chat], notifySession() {} } as unknown as Workbench);
    const runtime = createRuntime(client, get, (_, patch) => { chat = { ...chat, ...patch }; },
      { capture: () => () => {} } as unknown as WorkspaceModels, () => {});
    const started = runtime.start(chat.id, draft, chat.editing);
    receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event: { type: 'edit_committed', userEntryId: 'u-new' } });
    expect(chat.turns![0].pendingInputs).toEqual([receipt]);
    expect(renderTurn(chat.turns![0])).toContain('local://attached-image-err.png');

    head.resolve();
    await started;
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('用户气泡限高检测：短文不折叠，长文超限折叠，展开后窗口变宽自动退出折叠态', () => {
  // 短消息（未超出最大高度）
  const shortMeasure = measureBubbleOverflow({ scrollHeight: 80, clientHeight: 80 }, false, null);
  expect(shortMeasure).toEqual({ overflowing: false, collapsedHeight: null });

  // 1px 亚像素误差不误判为超限
  const subpixel = measureBubbleOverflow({ scrollHeight: 179, clientHeight: 178 }, false, null);
  expect(subpixel).toEqual({ overflowing: false, collapsedHeight: null });

  // 长消息（超出最大高度）
  const longMeasure = measureBubbleOverflow({ scrollHeight: 360, clientHeight: 178 }, false, null);
  expect(longMeasure).toEqual({ overflowing: true, collapsedHeight: 178 });

  // 展开态下维持溢出标记（仍高于折叠基准高度）
  const stillLong = measureBubbleOverflow({ scrollHeight: 360, clientHeight: 360 }, true, 178);
  expect(stillLong).toEqual({ overflowing: true, collapsedHeight: 178 });

  // 展开态下窗口拉宽使正文不再超限：自动退出可折叠态
  const widened = measureBubbleOverflow({ scrollHeight: 140, clientHeight: 140 }, true, 178);
  expect(widened).toEqual({ overflowing: false, collapsedHeight: null });

  // SSR 默认短气泡不带折叠属性和无障碍展开标记
  const shortHtml = renderToStaticMarkup(<SystemUI theme="dark">
    <UserMessage turnId="t" text="短短一行消息" editable={false} ready={false} submitting={false} />
  </SystemUI>);
  expect(shortHtml).not.toContain('data-collapsed');
  expect(shortHtml).not.toContain('aria-expanded');
});

test('用户气泡展开态：点击外部区域缩回，气泡内点击/拖选文字及点击复制编辑按钮不误触缩回', () => {
  const listeners = new Map<string, Set<EventListener>>();
  const doc = {
    addEventListener(type: string, fn: EventListener) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, set = new Set());
      set.add(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn);
    },
  };
  const emit = (type: string, event: Partial<Event & KeyboardEvent>) => {
    for (const fn of listeners.get(type) ?? []) fn(event as Event);
  };

  const bubbleNode = {} as Node;
  const actionNode = {} as Node;
  const outsideNode = {} as Node;
  let collapsed = 0;

  const unbind = bindOutsideCollapse({
    doc,
    bubble: () => ({ contains: node => node === bubbleNode }),
    actions: () => ({ contains: node => node === actionNode }),
    onCollapse: () => { collapsed++; },
  });

  // 1) 点击气泡内部 -> 不缩回
  emit('mousedown', { target: bubbleNode });
  emit('click', { target: bubbleNode });
  expect(collapsed).toBe(0);

  // 2) 在气泡内按下拖动选中文字并在气泡外松开 -> 不误触缩回
  emit('mousedown', { target: bubbleNode });
  emit('click', { target: outsideNode });
  expect(collapsed).toBe(0);

  // 3) 点击下方「复制消息 / 编辑消息」操作栏 -> 不中断按钮点击
  emit('mousedown', { target: actionNode });
  emit('click', { target: actionNode });
  expect(collapsed).toBe(0);

  // 4) 点击气泡外部任意区域 -> 自动缩回
  emit('mousedown', { target: outsideNode });
  emit('click', { target: outsideNode });
  expect(collapsed).toBe(1);

  // 5) 按 Escape 键 -> 自动缩回
  emit('keydown', { key: 'Escape' });
  expect(collapsed).toBe(2);

  // 6) 解绑后不再响应
  unbind();
  emit('mousedown', { target: outsideNode });
  emit('click', { target: outsideNode });
  expect(collapsed).toBe(2);

  // 7) 选区守卫辅助函数
  expect(hasSelectedText({ getSelection: () => ({ toString: () => '选中内容' } as Selection) })).toBeTrue();
  expect(hasSelectedText({ getSelection: () => ({ toString: () => '' } as Selection) })).toBeFalse();
});

test('用户气泡与已发送附件样式同时兼容亮色与暗色双主题', async () => {
  const userCss = await Bun.file(new URL('../user-message.css', import.meta.url)).text();
  expect(userCss).toContain('--user-bubble-max-height');
  expect(userCss).toContain('[data-collapsed="true"]');
  expect(userCss).toContain('[data-collapsed="true"]::after');
  expect(userCss).toContain('[data-expanded="true"]');
  expect(userCss).toContain('html[data-theme=dark]');
  expect(userCss).toContain('html[data-theme=light]');
  expect(userCss).toContain('linear-gradient');

  const inputCss = await Bun.file(new URL('../input-record.css', import.meta.url)).text();
  expect(inputCss).toContain('.sent-assets');
  expect(inputCss).toContain('justify-content: flex-end');
  expect(inputCss).toContain('html[data-theme=dark]');
  expect(inputCss).toContain('html[data-theme=light]');
});
