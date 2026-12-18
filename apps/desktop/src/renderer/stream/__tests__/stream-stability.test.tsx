/** 验证思考过程在多阶段流转中的工具组归属与 DOM 稳定性（7a），以及滚动条仅响应用户手动滚动的规则（7b）。 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool, Turn } from '../../model';
import { reduceEvents } from '../../runtime/reduce';
import { resolveLiveProcess, segments } from '../groups';
import {
  createDemandScrollbarController,
  SCROLLBAR_IDLE_MS,
  USER_SCROLL_INTENT_MS,
  type ScrollbarClock,
  type ScrollbarTarget,
} from '../scrollbar';
import { STREAM_STAGE } from '../stream.styles';
import type { TurnViewState } from '../tool-group';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function createMemory(): TurnViewState {
  return { live: true, groups: new Map(), offsets: new Map(), disclosures: new Map() };
}

function renderTurn(turn: Turn, memory = createMemory(), pending = false) {
  return renderToStaticMarkup(
    <SystemUI theme="light">
      <TurnView chatId="stability" turn={turn} pending={pending} latest memory={memory}
        editable={false} editReady={false} editSubmitting={false} />
    </SystemUI>,
  );
}

/** 构造可控虚拟时钟与定时器，用于精确测试滚动条空闲淡出与用户意图时间窗。 */
function createFakeClock(start = 1000) {
  let now = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; cb: () => void }>();
  const clock: ScrollbarClock = {
    now: () => now,
    setTimeout(cb, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, cb });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  return {
    clock,
    pendingTimers: () => timers.size,
    advance(ms: number) {
      now += ms;
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.at <= now) {
          timers.delete(id);
          entry.cb();
        }
      }
    },
  };
}

function createFakeArea(overrides?: Partial<ScrollbarTarget>): ScrollbarTarget {
  return {
    scrollTop: 400,
    scrollLeft: 0,
    scrollHeight: 1000,
    clientHeight: 400,
    scrollWidth: 600,
    clientWidth: 600,
    dataset: {},
    getBoundingClientRect: () => ({ right: 600 }),
    ...overrides,
  };
}

describe('Bug 7a：思考过程始终归属统一工具组，不外置跳变与无端漂移', () => {
  test('首段等待与思考直接渲染在统一 .mixed-group 容器内，不产生外置 .mixed-prompt', () => {
    const waitingTurn: Turn = {
      id: 't-wait', user: '检查配置', started: 1000,
      progress: { kind: 'waiting' },
      blocks: [],
    };
    const waitingHtml = renderTurn(waitingTurn);
    expect(waitingHtml).toMatch(/class="mixed-group(?:"| )/);
    expect(waitingHtml).not.toMatch(/class="mixed-prompt(?:"| )/);

    const thinkingTurn: Turn = {
      id: 't-think', user: '检查配置', started: 1000,
      progress: { kind: 'thinking', id: 0, started: 1000, text: '先查看配置文件，再确认端口监听状态。' },
      blocks: [],
    };
    const thinkingHtml = renderTurn(thinkingTurn);
    expect(thinkingHtml).toMatch(/class="mixed-group(?:"| )/);
    expect(thinkingHtml).not.toMatch(/class="mixed-prompt(?:"| )/);
    expect(thinkingHtml).toMatch(/class="mixed-list(?:"| )/);
    expect(thinkingHtml).toMatch(/class="mixed-thought(?:"| )/);
  });

  test('Write 草稿优先于前一次完成标题，不进入执行列表，审批、停止和实际执行均撤下计数', () => {
    const base: Turn = { id: 'draft', user: '写入记录', started: 100, blocks: [] };
    const draft = reduceEvents(base, [
      { type: 'tool_start', toolName: 'read', toolCallId: 'r', payload: { path: 'old.txt' } },
      { type: 'tool_end', toolName: 'read', toolCallId: 'r' },
      { type: 'message_delta', deltaKind: 'tool_call', toolName: 'write', toolCallId: 'w', writeLines: 1 },
    ], 200);
    expect(renderTurn(draft)).toContain('正在生成写入内容');
    expect(draft.blocks).toHaveLength(1);
    expect(renderTurn(draft, createMemory(), true)).not.toContain('正在生成写入内容');
    for (const event of [
      { type: 'agent_end' }, { type: 'message_end', role: 'assistant', payload: { error: '模型请求失败' } },
      { type: 'tool_start', toolName: 'write', toolCallId: 'w', payload: { path: 'new.txt' } },
      { type: 'message_delta', deltaKind: 'tool_call', toolName: 'bash' },
    ] as const) {
      expect(renderTurn(reduceEvents(draft, [event], 300))).not.toContain('正在生成写入内容');
    }
  });

  test('整轮多阶段流转中过程槽位键稳定一致，首条工具到达与跨段思考均不触发卸载重挂', () => {
    const base: Turn = { id: 'lifecycle', user: '排查构建', started: 1000, blocks: [] };

    // 1. waiting -> thinking -> tool_call 均共享 process:start 槽位键
    const waiting = reduceEvents(base, [{ type: 'turn_start' }], 1010);
    expect(resolveLiveProcess(segments(waiting.blocks), {
      finished: false, hasError: false, pending: false, progress: waiting.progress,
    })).toEqual({ pendingSlotKey: 'process:start' });

    const thinking1 = reduceEvents(waiting, [
      { type: 'message_delta', deltaKind: 'thinking', thinkingId: 0, delta: '先读取入口文件。' },
    ], 1020);
    expect(resolveLiveProcess(segments(thinking1.blocks), {
      finished: false, hasError: false, pending: false, progress: thinking1.progress,
    })).toEqual({ pendingSlotKey: 'process:start' });

    const preparing = reduceEvents(thinking1, [
      { type: 'message_delta', deltaKind: 'tool_call', toolName: 'read' },
    ], 1030);
    expect(resolveLiveProcess(segments(preparing.blocks), {
      finished: false, hasError: false, pending: false, progress: preparing.progress,
    })).toEqual({ pendingSlotKey: 'process:start' });

    // 2. 第一条工具到达：与前导等待/思考共享完全相同的 slotKey（process:start），原地更新不重挂
    const tool1Start = reduceEvents(preparing, [
      { type: 'tool_start', toolName: 'read', toolCallId: 't1', payload: { path: 'src/index.ts' } },
    ], 1040);
    const tool1Parts = segments(tool1Start.blocks);
    const tool1Live = resolveLiveProcess(tool1Parts, {
      finished: false, hasError: false, pending: false, progress: tool1Start.progress,
    });
    expect(tool1Live.pendingSlotKey).toBeUndefined();
    expect(tool1Live.activeGroup?.id).toBe('t1');
    expect(tool1Live.activeGroup?.slotKey).toBe('process:start');

    // 3. 工具结束 -> 关联审批回执 -> 子代理消息 -> 继续思考 -> 第二条工具，始终留在同一活动工具组
    const tool1End = reduceEvents(tool1Start, [
      { type: 'tool_end', toolName: 'read', toolCallId: 't1' },
    ], 1050);
    const withReceipts: Turn = {
      ...tool1End,
      blocks: [
        ...tool1End.blocks,
        { kind: 'answers', toolCallId: 't1', rows: [{ title: '允许读取', text: '已允许', operation: 'read src/index.ts' }] },
        {
          kind: 'subagent-event',
          event: { id: 'ev-1', turnId: 'w1', agentId: 'a1', batchId: 'b1', kind: 'message', at: 1060, name: '核查员', text: '同步结果' },
        },
      ],
    };
    const thinking2 = reduceEvents(withReceipts, [
      { type: 'message_delta', deltaKind: 'thinking', thinkingId: 1, delta: '根据读取结果准备运行测试。' },
    ], 1070);
    const thinking2Live = resolveLiveProcess(segments(thinking2.blocks), {
      finished: false, hasError: false, pending: false, progress: thinking2.progress,
    });
    expect(thinking2Live.pendingSlotKey).toBeUndefined();
    expect(thinking2Live.activeGroup?.id).toBe('t1');
    expect(thinking2Live.activeGroup?.slotKey).toBe('process:start');

    const tool2Start = reduceEvents(thinking2, [
      { type: 'tool_start', toolName: 'bash', toolCallId: 't2', intent: '运行单测' },
      { type: 'tool_end', toolName: 'bash', toolCallId: 't2', payload: { exitCode: 0 } },
    ], 1080);
    const tool2Live = resolveLiveProcess(segments(tool2Start.blocks), {
      finished: false, hasError: false, pending: false, progress: tool2Start.progress,
    });
    expect(tool2Live.activeGroup?.tools.map(t => t.id)).toEqual(['t1', 't2']);
    expect(tool2Live.activeGroup?.slotKey).toBe('process:start');

    // 4. 中间正文出现：结算上一组，不提前生成空组
    const midText = reduceEvents(tool2Start, [
      { type: 'message_delta', delta: '第一步排查完成，继续生成示意图。' },
      { type: 'message_end', role: 'assistant', payload: { text: '第一步排查完成，继续生成示意图。' } },
    ], 1090);
    expect(resolveLiveProcess(segments(midText.blocks), {
      finished: false, hasError: false, pending: false, progress: midText.progress,
    })).toEqual({});

    // 5. 中间正文后继续思考 -> 下批工具（含生图）：同样共享一致的 slotKey
    const thinking3 = reduceEvents(midText, [
      { type: 'message_start', role: 'assistant' },
      { type: 'message_delta', deltaKind: 'thinking', thinkingId: 2, delta: '准备调用生图工具。' },
    ], 1100);
    const thinking3Live = resolveLiveProcess(segments(thinking3.blocks), {
      finished: false, hasError: false, pending: false, progress: thinking3.progress,
    });
    expect(thinking3Live.activeGroup).toBeUndefined();
    expect(thinking3Live.pendingSlotKey).toMatch(/^process:after:\d+$/);

    const imgStart = reduceEvents(thinking3, [
      { type: 'tool_start', toolName: 'generate_image', toolCallId: 'img-1' },
    ], 1110);
    const imgStartLive = resolveLiveProcess(segments(imgStart.blocks), {
      finished: false, hasError: false, pending: false, progress: imgStart.progress,
    });
    expect(imgStartLive.activeGroup?.id).toBe('img-1');
    expect(imgStartLive.activeGroup?.slotKey).toBe(thinking3Live.pendingSlotKey);

    // 6. 生图完成后继续思考 -> 后续工具：共享 process:after-img:img-1 槽位键
    const imgDone = reduceEvents(imgStart, [
      { type: 'tool_end', toolName: 'generate_image', toolCallId: 'img-1', payload: { generatedImages: [{ ref: 'r1', mimeType: 'image/png' }] } },
      { type: 'message_start', role: 'assistant' },
      { type: 'message_delta', deltaKind: 'thinking', thinkingId: 3, delta: '图片已生成，检查输出文件。' },
    ], 1120);
    const afterImgLive = resolveLiveProcess(segments(imgDone.blocks), {
      finished: false, hasError: false, pending: false, progress: imgDone.progress,
    });
    expect(afterImgLive.activeGroup).toBeUndefined();
    expect(afterImgLive.pendingSlotKey).toBe('process:after-img:img-1');

    const postImgTool = reduceEvents(imgDone, [
      { type: 'tool_start', toolName: 'read', toolCallId: 't4', payload: { path: 'out.txt' } },
    ], 1130);
    const postImgLive = resolveLiveProcess(segments(postImgTool.blocks), {
      finished: false, hasError: false, pending: false, progress: postImgTool.progress,
    });
    expect(postImgLive.activeGroup?.id).toBe('t4');
    expect(postImgLive.activeGroup?.slotKey).toBe('process:after-img:img-1');

    // 7. 整轮结束：无活动组与空槽位
    const finished = reduceEvents(postImgTool, [{ type: 'agent_end' }], 1200);
    expect(resolveLiveProcess(segments(finished.blocks), {
      finished: true, hasError: false, pending: false, progress: finished.progress,
    })).toEqual({});
  });

  test('关联审批回执与子代理消息后继续思考时，思考仍留在原工具组内，不跳出到末尾独立渲染', () => {
    const bashTool: Tool = {
      id: 'call-1', name: 'bash', status: 'success', started: 1000, ended: 2000,
      intent: '运行检查命令', args: { command: 'echo ok' }, output: 'ok',
    };
    const afterApprovalTurn: Turn = {
      id: 't-approval', user: '执行检查', started: 1000,
      progress: { kind: 'thinking', id: 1, started: 2100, text: '命令已通过审批并执行完成，接下来汇总结果。' },
      blocks: [
        { kind: 'tool', tool: bashTool },
        { kind: 'answers', toolCallId: 'call-1', rows: [{ title: '允许运行检查命令', text: '已允许', operation: 'echo ok' }] },
      ],
    };
    const approvalHtml = renderTurn(afterApprovalTurn);
    expect(approvalHtml).not.toMatch(/class="mixed-prompt(?:"| )/);
    expect(approvalHtml.match(/class="mixed-group(?:"| )/g)).toHaveLength(1);
    const receiptPos = approvalHtml.indexOf('<details class="dk-log dk-result">');
    const thoughtPos = approvalHtml.search(/class="mixed-thought(?:"| )/);
    expect(thoughtPos).toBeGreaterThan(-1);
    expect(receiptPos).toBeGreaterThan(-1);
    expect(thoughtPos).toBeLessThan(receiptPos);

    const afterSubagentTurn: Turn = {
      id: 't-subagent', user: '并行核查', started: 1000,
      progress: { kind: 'thinking', id: 2, started: 2500, text: '已收到子代理同步消息，继续分析。' },
      blocks: [
        { kind: 'tool', tool: bashTool },
        {
          kind: 'subagent-event',
          event: { id: 'ev-1', turnId: 'w1', agentId: 'a1', batchId: 'b1', kind: 'message', at: 2200, name: '核查员', text: '发现一处配置差异' },
        },
      ],
    };
    const subagentHtml = renderTurn(afterSubagentTurn);
    expect(subagentHtml).not.toMatch(/class="mixed-prompt(?:"| )/);
    expect(subagentHtml.match(/class="mixed-group(?:"| )/g)).toHaveLength(1);
    expect(subagentHtml).toMatch(/class="mixed-thought(?:"| )/);
  });

  test('中间正文后再次思考也在统一 .mixed-group 内，不落入外置 .mixed-prompt', () => {
    const readTool: Tool = {
      id: 'read-1', name: 'read', status: 'success', started: 1000, ended: 1500,
      args: { path: 'a.ts' }, output: '',
    };
    const midThinkingTurn: Turn = {
      id: 't-mid', user: '逐步排查', started: 1000,
      progress: { kind: 'thinking', id: 3, started: 2000, text: '准备读取下一个文件进行对比。' },
      blocks: [
        { kind: 'tool', tool: readTool },
        { kind: 'text', text: '已确认第一个文件无异常。' },
      ],
    };
    const html = renderTurn(midThinkingTurn);
    expect(html).not.toMatch(/class="mixed-prompt(?:"| )/);
    expect(html.match(/class="mixed-group(?:"| )/g)).toHaveLength(2);
  });

  test('对话流样式禁止 .mixed-group 挂载位移抖动并稳定思考容器锚定', () => {
    expect(STREAM_STAGE).toContain('[&_.mixed-group]:animate-none');
    expect(STREAM_STAGE).toContain('[&_.stream-thought]:[overflow-anchor:none]');
  });
});

describe('Bug 7b：代码滚底不显滚动条，仅用户手动滚动显示并在空闲后淡出', () => {
  test('对话流滚动条显隐规则不含容器 :active，且覆盖内部可滚区域', () => {
    expect(STREAM_STAGE).not.toMatch(/stream-scroll[^ ]*:active[^ ]*::-webkit-scrollbar-thumb/);
    expect(STREAM_STAGE).toContain('[data-scrolling="true"]');
    expect(STREAM_STAGE).toContain('.mixed-list.is-full');
    expect(STREAM_STAGE).toContain('.stream-thought');
    expect(STREAM_STAGE).toContain('.tool-output');
    expect(STREAM_STAGE).not.toContain('[&_.stream-thought]:[scrollbar-width:thin]');
  });

  test('程序化滚动（流式撑高贴底/切换会话/展开自动滚底）不触发 data-scrolling', () => {
    const fake = createFakeClock();
    const controller = createDemandScrollbarController({ clock: fake.clock });
    const area = createFakeArea({ scrollTop: 600 });

    // 直接触发 scroll 事件（无 wheel/touch/keyboard/drag 意图）
    expect(controller.onScroll(area)).toBe(false);
    expect(area.dataset.scrolling).toBeUndefined();

    // 模拟流式连续撑高并程序化贴底
    for (let i = 0; i < 10; i++) {
      fake.advance(50);
      area.scrollTop += 40;
      expect(controller.onScroll(area)).toBe(false);
    }
    expect(area.dataset.scrolling).toBeUndefined();
    expect(fake.pendingTimers()).toBe(0);
    controller.dispose();
  });

  test('用户滚轮滚动触发 data-scrolling，空闲后自动淡出，且流式自动滚底不延长显隐计时', () => {
    const fake = createFakeClock();
    const controller = createDemandScrollbarController({ clock: fake.clock });
    const area = createFakeArea({ scrollTop: 400 });

    // 用户向上滚轮并触发 scroll
    controller.onWheel(area, { deltaY: -120 });
    expect(controller.onScroll(area)).toBe(true);
    expect(area.dataset.scrolling).toBe('true');

    // 超过用户意图窗口后，程序化自动滚底触发 scroll 不应续命滚动条
    fake.advance(USER_SCROLL_INTENT_MS + 100);
    expect(area.dataset.scrolling).toBe('true');
    expect(controller.onScroll(area)).toBe(false);

    // 距上次用户滚动到达 SCROLLBAR_IDLE_MS 后准时消失
    fake.advance(SCROLLBAR_IDLE_MS - (USER_SCROLL_INTENT_MS + 100) - 1);
    expect(area.dataset.scrolling).toBe('true');
    fake.advance(1);
    expect(area.dataset.scrolling).toBeUndefined();
    controller.dispose();
  });

  test('在底部继续向下误触滚轮不会误记滚动意图，不导致随后自动滚底闪出滚动条', () => {
    const fake = createFakeClock();
    const controller = createDemandScrollbarController({ clock: fake.clock });
    const area = createFakeArea({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 });

    controller.onWheel(area, { deltaY: 120 });
    expect(controller.onScroll(area)).toBe(false);
    expect(area.dataset.scrolling).toBeUndefined();
    controller.dispose();
  });

  test('键盘滚动按键与触控拖动触发滚动条并在空闲后隐藏，输入框按键与非滚动按键不误触发', () => {
    const fake = createFakeClock();
    const controller = createDemandScrollbarController({ clock: fake.clock });
    const area = createFakeArea({ scrollTop: 200 });

    // 输入框内按空格/方向键不触发对话区滚动条
    controller.onKeyDown(area, { key: ' ', target: { tagName: 'TEXTAREA' } as unknown as EventTarget });
    expect(controller.onScroll(area)).toBe(false);
    expect(area.dataset.scrolling).toBeUndefined();

    // 普通非滚动按键不触发
    controller.onKeyDown(area, { key: 'Escape' });
    expect(controller.onScroll(area)).toBe(false);
    expect(area.dataset.scrolling).toBeUndefined();

    // 在容器上按 PageDown 触发显示，空闲后消失
    controller.onKeyDown(area, { key: 'PageDown', target: { tagName: 'DIV' } as unknown as EventTarget });
    expect(controller.onScroll(area)).toBe(true);
    expect(area.dataset.scrolling).toBe('true');
    fake.advance(SCROLLBAR_IDLE_MS);
    expect(area.dataset.scrolling).toBeUndefined();

    // 触控拖动触发显示，空闲后消失
    controller.onTouchMove(area);
    expect(controller.onScroll(area)).toBe(true);
    expect(area.dataset.scrolling).toBe('true');
    fake.advance(SCROLLBAR_IDLE_MS);
    expect(area.dataset.scrolling).toBeUndefined();
    controller.dispose();
  });

  test('拖曳滚动条期间保持显示、松手后空闲淡出；点击内容区选字不亮起滚动条', () => {
    const fake = createFakeClock();
    const controller = createDemandScrollbarController({ clock: fake.clock });
    const area = createFakeArea({ scrollTop: 200 });
    let releaseCallback: (() => void) | undefined;
    let cleanedUp = false;
    const bindRelease = (onEnd: () => void) => {
      releaseCallback = onEnd;
      return () => { cleanedUp = true; };
    };

    // 点击内容区中部（远离右侧热区）：不设置悬停也不设置滚动态
    controller.onPointerDown(area, { clientX: 250, button: 0 }, bindRelease);
    expect(area.dataset.scrollbarHover).toBeUndefined();
    expect(area.dataset.scrolling).toBeUndefined();
    expect(releaseCallback).toBeUndefined();

    // 右键点击右侧热区也不进入拖曳
    controller.onPointerDown(area, { clientX: 592, button: 2 }, bindRelease);
    expect(area.dataset.scrollbarHover).toBeUndefined();
    expect(area.dataset.scrolling).toBeUndefined();

    // 左键按下右侧热区开始拖曳：即使超过空闲时间仍保持显示
    controller.onPointerDown(area, { clientX: 592, button: 0 }, bindRelease);
    expect(area.dataset.scrollbarHover).toBe('true');
    expect(area.dataset.scrolling).toBe('true');
    fake.advance(SCROLLBAR_IDLE_MS * 2);
    expect(area.dataset.scrolling).toBe('true');
    expect(controller.onScroll(area)).toBe(true);

    // 松手后清除悬停态，再等待空闲时间后淡出滚动条
    releaseCallback?.();
    expect(area.dataset.scrollbarHover).toBeUndefined();
    expect(area.dataset.scrolling).toBe('true');
    fake.advance(SCROLLBAR_IDLE_MS);
    expect(area.dataset.scrolling).toBeUndefined();

    // 卸载销毁时清理挂起定时器与拖曳监听
    controller.onPointerDown(area, { clientX: 592, button: 0 }, bindRelease);
    controller.dispose();
    expect(cleanedUp).toBe(true);
    expect(fake.pendingTimers()).toBe(0);
  });

  test('无溢出容器不显示滚动条也不亮起热区悬停态', () => {
    const fake = createFakeClock();
    const controller = createDemandScrollbarController({ clock: fake.clock });
    const area = createFakeArea({ scrollTop: 0, scrollHeight: 400, clientHeight: 400 });

    controller.onPointerMove(area, 595);
    controller.onWheel(area, { deltaY: 120 });
    expect(controller.onScroll(area)).toBe(false);
    expect(area.dataset.scrollbarHover).toBeUndefined();
    expect(area.dataset.scrolling).toBeUndefined();
    controller.dispose();
  });
});
