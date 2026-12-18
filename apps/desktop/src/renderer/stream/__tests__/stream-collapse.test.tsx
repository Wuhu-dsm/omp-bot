import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool, Turn } from '../../model';
import { MD_PROSE } from '../../components/markdown/styles';
import { scheduleExpandFollow } from '../index';
import { STREAM_HEAD, STREAM_STAGE, STREAM_TURN, USER_BUBBLE } from '../stream.styles';
import { resetGroupExpansions, syncGroupScroll, ToolGroup, type TurnViewState } from '../tool-group';
import { resetTurnHistoryExpansions, TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function render(memory: TurnViewState, status: Tool['status'] = 'success', another = false, finished = false) {
  const tool: Tool = { id: 'first', name: 'bash', status, started: 1, args: { command: 'echo test' }, output: '' };
  const turn: Turn = { id: 'stream', user: '查看文件', started: 1, ended: finished ? 5 : undefined, blocks: [
    { kind: 'tool', tool },
    ...(another ? [{ kind: 'tool' as const, tool: { ...tool, id: 'second' } }] : []),
    { kind: 'text', text: '继续检查' },
    ...(finished ? [] : [{ kind: 'tool' as const, tool: { ...tool, id: 'next', status: 'running' as const } }]),
  ] };
  return renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="stream" turn={turn}
    pending={false} latest memory={memory} editable={false} editReady={false} editSubmitting={false} /></SystemUI>);
}

function renderTurn(turn: Turn, memory: TurnViewState) {
  return renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="stream" turn={turn}
    pending={false} latest memory={memory} editable={false} editReady={false} editSubmitting={false} /></SystemUI>);
}

function state(): TurnViewState {
  return { live: true, groups: new Map(), offsets: new Map(), disclosures: new Map() };
}

test('流式输出进入新组时，旧组成功后自动收起，当前工具继续显示', () => {
  const memory = state();
  const html = render(memory);
  expect(html).toContain('data-call="next"');
  expect(html).toContain('data-group="first"');
  expect(html).not.toContain('data-call="first"');
});

test('旧组运行中和失败行仍可见，手动收起优先，回看单次操作沿用展开规则', () => {
  const memory = state();
  expect(render(memory, 'running')).toContain('data-call="first"');
  expect(render(memory, 'error')).toContain('data-call="first"');
  expect(render(memory, 'success', true)).not.toContain('data-call="first"');
  memory.historyOpen = true;
  expect(render(memory, 'success', false, true)).toContain('data-call="first"');
  memory.groups.set('first', true);
  expect(render(memory)).toContain('data-call="first"');
  memory.groups.set('first', false);
  expect(render(memory, 'error')).not.toContain('data-call="first"');
});

test('手动查看的工具明细不随旧组自动隐藏，关闭明细或手动收起组后立即隐藏', () => {
  const memory = state();
  memory.disclosures.set('first', true);
  expect(render(memory, 'success', true)).toContain('data-call="first"');
  memory.disclosures.set('first', false);
  expect(render(memory, 'success', true)).not.toContain('data-call="first"');
  memory.disclosures.set('first', true);
  memory.groups.set('first', false);
  expect(render(memory, 'success', true)).not.toContain('data-call="first"');
});

test('问答卡仍只读，只在已结算轮次底部提供可继承的问答分支', () => {
  const asked: Tool = { id: 'ask-config', name: 'ask', status: 'success', started: 2, args: {}, output: '' };
  const turn: Turn = {
    id: 'qa', anchorId: 'qa-anchor', user: '确认部署方式', started: 1, ended: 10000,
    blocks: [
      { kind: 'tool', tool: asked },
      { kind: 'answers', toolCallId: asked.id, rows: [{ title: '是否覆盖现有配置？', text: '仅更新差异项' }] },
      { kind: 'text', text: '已按你的选择完成配置。' },
    ],
  };
  const html = renderTurn(turn, state());
  const card = html.match(/<article class="dk-receipt stream-answers">.*?<\/article>/s)?.[0];
  expect(card).toContain('是否覆盖现有配置？');
  expect(card).toContain('仅更新差异项');
  expect(card).not.toMatch(/<button|从问答处分支|复制问答/);
  expect(html).toMatch(/<footer class="stream-footer">.*aria-label="从此处分支".*aria-label="从问答处分支".*<\/footer>/s);
  expect(renderTurn({ ...turn, ended: undefined }, state())).not.toContain('从问答处分支');
  const answeredOnly = renderTurn({ ...turn, blocks: turn.blocks.slice(0, 2) }, state());
  expect(answeredOnly).toMatch(/<footer class="stream-footer">.*aria-label="从问答处分支".*<\/footer>/s);
  expect(answeredOnly).not.toContain('aria-label="点赞"');

  const skipped: Turn = { ...turn, blocks: [
    { kind: 'tool', tool: asked },
    { kind: 'answers', toolCallId: asked.id, rows: [{ title: '是否覆盖现有配置？', text: '已跳过' }] },
  ] };
  expect(renderTurn(skipped, state())).not.toContain('从问答处分支');
});

test('任务结束后默认折起工具组、中间正文、子代理与审批回执，保留最终正文、插话、问答、生图、报错与改动卡', () => {
  const editTool: Tool = {
    id: 'e1', name: 'edit', status: 'success', started: 1, ended: 2,
    args: { path: 'src/app.ts' }, output: '',
    snapshot: { path: 'src/app.ts', before: 'old\n', text: 'new\n' },
  };
  const imageTool: Tool = {
    id: 'img1', name: 'generate_image', status: 'success', started: 3, ended: 4,
    args: { aspect_ratio: '1:1' }, output: '',
    generatedImages: [{ ref: 'img-ref-1', mimeType: 'image/png' }],
  };
  const turn: Turn = {
    id: 'full-turn', user: '完成重构并生成封面', started: 1000, ended: 16000,
    error: '部分检查已中止',
    blocks: [
      { kind: 'tool', tool: editTool },
      { kind: 'text', text: '中间排查结论：准备继续处理子任务。' },
      { kind: 'answers', rows: [{ title: '允许运行命令', text: '已同意', operation: 'bun test' }] },
      { kind: 'answers', origin: { turnId: 'w1', agentId: 'a1', name: '审计员' }, rows: [{ title: '子代理审批', text: '已允许' }] },
      { kind: 'subagent-batch', batchId: 'b1' },
      { kind: 'subagent-event', event: { id: 'ev1', turnId: 'w1', agentId: 'a1', batchId: 'b1', kind: 'start', at: 2000, name: '审计员', text: '开始检查依赖' } },
      { kind: 'subagent-event', event: { id: 'ev2', turnId: 'w1', agentId: 'a1', batchId: 'b1', kind: 'message', at: 3000, name: '审计员', text: '子代理汇报内容' } },
      { kind: 'subagent-event', event: { id: 'ev3', turnId: 'w1', agentId: 'a1', batchId: 'b1', kind: 'finish', at: 4000, name: '审计员', status: 'done', text: '子代理完成摘要' } },
      { kind: 'user', text: '顺便生成一张封面图' },
      { kind: 'answers', rows: [{ title: '封面风格偏好？', text: '极简暗色' }] },
      { kind: 'tool', tool: imageTool },
      { kind: 'text', text: '最终总结：全部任务已按要求处理完成。' },
    ],
  };

  const memory = state();
  // 默认收起
  const collapsed = renderTurn(turn, memory);
  expect(collapsed).toContain('class="stream-duration"');
  expect(collapsed).toContain('aria-expanded="false"');
  expect(collapsed).toContain('最终总结：全部任务已按要求处理完成。');
  expect(collapsed).toContain('顺便生成一张封面图');
  expect(collapsed).toContain('封面风格偏好？');
  expect(collapsed).toContain('部分检查已中止');
  expect(collapsed).toContain('data-turn-diff');
  expect(collapsed).toContain('generated-image');
  expect(collapsed).not.toContain('data-group="e1"');
  expect(collapsed).not.toContain('中间排查结论：准备继续处理子任务。');
  expect(collapsed).not.toContain('data-subagent-batch="b1"');
  expect(collapsed).not.toContain('data-subagent-message="ev2"');
  expect(collapsed).not.toContain('class="dk-log dk-result"');
  expect(collapsed).not.toContain('子代理审批');

  // 展开后全部过程记录恢复可见
  memory.historyOpen = true;
  const expanded = renderTurn(turn, memory);
  expect(expanded).toContain('aria-expanded="true"');
  expect(expanded).toContain('data-group="e1"');
  expect(expanded).toContain('中间排查结论：准备继续处理子任务。');
  expect(expanded).toContain('data-subagent-batch="b1"');
  expect(expanded).toContain('data-subagent-message="ev2"');
  expect(expanded).toContain('来自 审计员 的消息');
  expect(expanded).toContain('class="dk-log dk-result"');
  expect(expanded).toContain('子代理审批');
  expect(expanded).toContain('最终总结：全部任务已按要求处理完成。');

  // 再次收起时清空所有嵌套展开状态
  memory.groups.set('e1', true);
  memory.disclosures.set('e1', true);
  memory.disclosures.set('batch:b1', true);
  memory.disclosures.set('message:ev2', true);
  memory.openThoughtKey = '0:1000';
  memory.diffOpen = true;
  resetTurnHistoryExpansions(memory);
  memory.historyOpen = false;
  expect(memory.groups.size).toBe(0);
  expect(memory.disclosures.size).toBe(0);
  expect(memory.openThoughtKey).toBeUndefined();
  expect(memory.diffOpen).toBe(true);
  const recollapsed = renderTurn(turn, memory);
  expect(recollapsed).not.toContain('data-group="e1"');
  expect(recollapsed).not.toContain('中间排查结论：准备继续处理子任务。');
  expect(recollapsed).not.toContain('data-subagent-batch="b1"');
  expect(recollapsed).not.toContain('data-subagent-message="ev2"');
});

test('仅有子代理与中间正文而无直接工具组时，仍提供折叠入口并可正常收展', () => {
  const turn: Turn = {
    id: 'subagent-only', user: '并行审查', started: 1000, ended: 8000,
    blocks: [
      { kind: 'text', text: '我先派发子代理检查。' },
      { kind: 'subagent-batch', batchId: 'b2' },
      { kind: 'subagent-event', event: { id: 'ev10', turnId: 'w2', agentId: 'a2', batchId: 'b2', kind: 'start', at: 2000, name: '评审员', text: '检查测试' } },
      { kind: 'subagent-event', event: { id: 'ev11', turnId: 'w2', agentId: 'a2', batchId: 'b2', kind: 'finish', at: 5000, name: '评审员', status: 'done', text: '无异常' } },
      { kind: 'text', text: '审查结论：代码无阻塞问题。' },
    ],
  };
  const memory = state();
  const collapsed = renderTurn(turn, memory);
  expect(collapsed).toContain('class="stream-duration"');
  expect(collapsed).toContain('审查结论：代码无阻塞问题。');
  expect(collapsed).not.toContain('我先派发子代理检查。');
  expect(collapsed).not.toContain('data-subagent-batch="b2"');

  memory.historyOpen = true;
  const expanded = renderTurn(turn, memory);
  expect(expanded).toContain('我先派发子代理检查。');
  expect(expanded).toContain('data-subagent-batch="b2"');
  expect(expanded).toContain('审查结论：代码无阻塞问题。');
});

test('纯单段正文回复没有过程记录时不显示折叠按钮', () => {
  const turn: Turn = {
    id: 'plain', user: '你好', started: 1000, ended: 4000,
    blocks: [{ kind: 'text', text: '你好，请问有什么需要帮忙？' }],
  };
  const html = renderTurn(turn, state());
  expect(html).not.toContain('class="stream-duration"');
  expect(html).toContain('你好，请问有什么需要帮忙？');
});

test('收起单个工具组时清空该组内子工具、电脑操作、思考明细展开状态及滚动记忆，不影响其他组', () => {
  const t1: Tool = { id: 'r1', name: 'read', status: 'success', started: 1, ended: 2, args: { path: 'a.ts' }, output: '' };
  const t2: Tool = { id: 'r2', name: 'read', status: 'success', started: 2, ended: 3, args: { path: 'b.ts' }, output: '' };
  const t3: Tool = { id: 'c1', name: 'eval', status: 'success', started: 3, ended: 4, args: { code: '1' }, output: '1' };
  const memory = state();
  memory.disclosures.set('r1', true);
  memory.disclosures.set('c1', true);
  memory.disclosures.set('c1:computer', true);
  memory.disclosures.set('other-group-tool', true);
  memory.offsets.set('r1', 120);
  memory.offsets.set('other-group', 64);
  memory.openThoughtKey = '1:100';

  resetGroupExpansions(memory, [t1, t2, t3], '1:100');

  expect(memory.disclosures.has('r1')).toBe(false);
  expect(memory.disclosures.has('c1')).toBe(false);
  expect(memory.disclosures.has('c1:computer')).toBe(false);
  expect(memory.disclosures.get('other-group-tool')).toBe(true);
  expect(memory.offsets.has('r1')).toBe(false);
  expect(memory.offsets.get('other-group')).toBe(64);
  expect(memory.openThoughtKey).toBeUndefined();

  // 重新展开该组后，所有读取与执行工具均按顺序平铺，且工具详情回到收起态
  memory.groups.set('r1', true);
  const reopened = renderToStaticMarkup(
    <SystemUI theme="light">
      <ToolGroup chatId="g" tools={[t1, t2, t3]} names={new Map()} memory={memory} live={false} active={false} />
    </SystemUI>,
  );
  expect(reopened).not.toContain('data-read-bundle');
  expect(reopened).toContain('data-call="r1"');
  expect(reopened).toContain('data-call="r2"');
  expect(reopened).toContain('data-call="c1"');
  expect(reopened).toContain('aria-expanded="false"');
});

test('展开已结算工具组时在未手动上翻的情况下自动滚到底部；手动上翻保留位置，收起后重置', () => {
  const memory = state();
  const area = { scrollTop: 0, scrollHeight: 420, clientHeight: 170 };

  // 已结算组（active=false）首次展开且无手动上翻偏移：应自动滚到底部
  const expanded = syncGroupScroll({
    area, id: 'g1', active: false, opening: true, failures: 0, choice: true,
    memory, following: true, revealed: false,
  });
  expect(area.scrollTop).toBe(420);
  expect(expanded.following).toBe(true);

  // 用户手动上翻至 80px 并保存偏移后重新挂载/展开：应恢复到 80px 且不抢滚到底部
  area.scrollTop = 0;
  memory.offsets.set('g1', 80);
  const restored = syncGroupScroll({
    area, id: 'g1', active: false, opening: true, failures: 0, choice: true,
    memory, following: false, revealed: false,
  });
  expect(area.scrollTop).toBe(80);
  expect(restored.following).toBe(false);

  // 仍打开且用户未回到底部（following=false）时新增渲染不抢滚动
  const kept = syncGroupScroll({
    area, id: 'g1', active: true, opening: false, failures: 0, choice: true,
    memory, following: false, revealed: false,
  });
  expect(area.scrollTop).toBe(80);
  expect(kept.following).toBe(false);

  // 收起整轮时同步清空组内滚动偏移记忆
  resetTurnHistoryExpansions(memory);
  expect(memory.offsets.size).toBe(0);
});

test('外层对话流展开分组时仅在贴底跟随态同步滚底，用户已上翻时不抢滚动', () => {
  let pinned = false;
  let scrolls = 0;
  const frames = new Map<number, () => void>();
  let nextId = 1;
  const ctx = {
    isFollowing: () => pinned,
    scrollToBottom: () => { scrolls++; },
    requestFrame: (cb: () => void) => { const id = nextId++; frames.set(id, cb); return id; },
    cancelFrame: (id: number) => { frames.delete(id); },
  };

  // 用户已上翻（pinned=false）：绝不触发滚底
  scheduleExpandFollow(ctx);
  expect(scrolls).toBe(0);
  expect(frames.size).toBe(0);

  // 用户位于底部（pinned=true）：展开后立即及后续重排帧同步滚到底部
  pinned = true;
  const cancel = scheduleExpandFollow(ctx);
  expect(scrolls).toBe(1);
  expect(frames.size).toBe(1);
  const f1 = [...frames.values()][0];
  frames.clear();
  f1();
  expect(scrolls).toBe(2);
  expect(frames.size).toBe(1);

  // 若在第二帧前用户手动上翻，第二帧停止抢滚
  pinned = false;
  const f2 = [...frames.values()][0];
  frames.clear();
  f2();
  expect(scrolls).toBe(2);
  cancel();
});

test('对话流字号层级单调递减：顶部过程标题(15px) > 工具组标题(14px) > 工具明细行(13.5px) > 底部指标(12.5px)', () => {
  expect(STREAM_HEAD).toContain('text-[15px]');
  expect(STREAM_HEAD).toContain('font-medium');
  expect(STREAM_HEAD).toContain('[&_time]:text-[15px]');
  expect(STREAM_STAGE).toContain('[&_.mixed-flow_.mixed-title]:text-[14px]');
  expect(STREAM_STAGE).toContain('[&_.mixed-flow_.mixed-title]:font-medium');
  expect(STREAM_STAGE).toContain('[&_.tool-row]:text-[var(--text-base)]');
  expect(MD_PROSE).toContain('[.desktop-stream_&]:text-[15px]');
  expect(USER_BUBBLE).toContain('text-[15px]');
  expect(STREAM_TURN).toContain('[&_.stream-metrics]:text-[12.5px]');
});
