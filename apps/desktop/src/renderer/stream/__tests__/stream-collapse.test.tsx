import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Tool, Turn } from '../../model';
import { resetGroupExpansions, ToolGroup, type TurnViewState } from '../tool-group';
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

test('问答回执卡不再渲染底部多余操作栏，保留轮末回复操作栏', () => {
  const turn: Turn = {
    id: 'qa', user: '确认部署方式', started: 1, ended: 10000,
    blocks: [
      { kind: 'answers', rows: [{ title: '是否覆盖现有配置？', text: '仅更新差异项' }] },
      { kind: 'text', text: '已按你的选择完成配置。' },
    ],
  };
  const html = renderTurn(turn, state());
  expect(html).toContain('class="dk-receipt stream-answers"');
  expect(html).toContain('是否覆盖现有配置？');
  expect(html).toContain('仅更新差异项');
  expect(html).not.toContain('dk-receipt-actions');
  expect(html).not.toContain('从问答处分支');
  expect(html).not.toContain('复制问答');
  expect(html).toContain('class="stream-footer"');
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
  memory.readBundles = new Map([['r1', true]]);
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
  expect(memory.readBundles.size).toBe(0);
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

test('收起单个工具组时清空该组内子工具、电脑操作、读取段与思考明细展开状态，不影响其他组', () => {
  const t1: Tool = { id: 'r1', name: 'read', status: 'success', started: 1, ended: 2, args: { path: 'a.ts' }, output: '' };
  const t2: Tool = { id: 'r2', name: 'read', status: 'success', started: 2, ended: 3, args: { path: 'b.ts' }, output: '' };
  const t3: Tool = { id: 'c1', name: 'eval', status: 'success', started: 3, ended: 4, args: { code: '1' }, output: '1' };
  const memory = state();
  memory.disclosures.set('r1', true);
  memory.disclosures.set('c1', true);
  memory.disclosures.set('c1:computer', true);
  memory.disclosures.set('other-group-tool', true);
  memory.readBundles = new Map([['r1', true], ['other-bundle', true]]);
  memory.openThoughtKey = '1:100';

  resetGroupExpansions(memory, [t1, t2, t3], '1:100');

  expect(memory.disclosures.has('r1')).toBe(false);
  expect(memory.disclosures.has('c1')).toBe(false);
  expect(memory.disclosures.has('c1:computer')).toBe(false);
  expect(memory.disclosures.get('other-group-tool')).toBe(true);
  expect(memory.readBundles.has('r1')).toBe(false);
  expect(memory.readBundles.get('other-bundle')).toBe(true);
  expect(memory.openThoughtKey).toBeUndefined();

  // 重新展开该组后，内部读取段与工具详情均回到收起态
  memory.groups.set('r1', true);
  const reopened = renderToStaticMarkup(
    <SystemUI theme="light">
      <ToolGroup chatId="g" tools={[t1, t2, t3]} names={new Map()} memory={memory} live={false} active={false} />
    </SystemUI>,
  );
  expect(reopened).toContain('data-read-bundle="r1"');
  expect(reopened).not.toContain('data-call="r1"');
  expect(reopened).toContain('data-call="c1"');
  expect(reopened).toContain('aria-expanded="false"');
});
