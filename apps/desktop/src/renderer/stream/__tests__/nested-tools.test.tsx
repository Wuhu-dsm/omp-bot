/** 验证嵌套子工具复用 ToolRow 渲染、折叠/自动露出规则、审批联动判定、压缩分隔线与缓存保活提示。 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Chat, Request, Tool, Turn } from '../../model';
import type { TurnViewState } from '../tool-group';
import { toolApprovalState } from '../tool-row';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

function memory(): TurnViewState {
  return { live: true, groups: new Map(), offsets: new Map(), disclosures: new Map() };
}

describe('嵌套子工具、审批联动、压缩分隔与缓存保活', () => {
  test('嵌套子工具默认折叠显示最新 1 项并自动露出运行中/失败子调用，复用既有 ToolRow', () => {
    const parent: Tool = {
      id: 'eval-1',
      name: 'eval',
      status: 'running',
      started: 10,
      args: { code: 'tool.read(); tool.bash();' },
      output: '',
      nested: [
        { id: 'sub-1', parentToolCallId: 'eval-1', name: 'read', status: 'success', started: 11, ended: 12, args: { path: 'a.ts' }, output: 'a' },
        { id: 'sub-2', parentToolCallId: 'eval-1', name: 'bash', status: 'running', started: 13, args: { command: 'npm test' }, output: '' },
        { id: 'sub-3', parentToolCallId: 'eval-1', name: 'read', status: 'error', started: 14, ended: 15, args: { path: 'b.ts' }, output: 'err' },
        { id: 'sub-4', parentToolCallId: 'eval-1', name: 'read', status: 'success', started: 16, ended: 17, args: { path: 'c.ts' }, output: 'c' },
      ],
    };
    const turn: Turn = {
      id: 'turn-1',
      user: '执行验证',
      started: 10,
      blocks: [
        { kind: 'tool', tool: parent },
        { kind: 'compaction', tokensBefore: 84200 },
      ],
    };

    const view = memory();
    const html = renderToStaticMarkup(
      <SystemUI theme="dark">
        <TurnView chatId="nested-chat" turn={turn} pending={false} warming latest memory={view}
          editable={false} editReady={false} editSubmitting={false} />
      </SystemUI>,
    );

    // 折叠状态下：sub-1（普通成功）隐藏；sub-2（运行中）、sub-3（失败）、sub-4（最新 1 项）自动露出
    expect(html).toContain('内部调用 · 4 项');
    expect(html).not.toContain('data-call="sub-1"');
    expect(html).toContain('data-call="sub-2"');
    expect(html).toContain('data-call="sub-3"');
    expect(html).toContain('data-call="sub-4"');
    // 复用既有 ToolRow（包含 tool-row 与 stream-fold 标记类）而非自造样式
    expect(html).toMatch(/class="[^"]*\btool-row\b[^"]*\bstream-fold\b[^"]*" data-call="sub-2"/);
    // 压缩分隔线与缓存保活提示
    expect(html).toContain('data-compaction');
    expect(html).toContain('已自动压缩上下文');
    expect(html).toContain('84,200');

    // 手动展开后 4 个子调用全部可见；手动收起后全部隐藏
    view.disclosures.set('nested:eval-1', true);
    const expanded = renderToStaticMarkup(
      <SystemUI theme="dark">
        <TurnView chatId="nested-chat" turn={turn} pending={false} latest memory={view}
          editable={false} editReady={false} editSubmitting={false} />
      </SystemUI>,
    );
    expect(expanded).toContain('data-call="sub-1"');

    view.disclosures.set('nested:eval-1', false);
    const collapsed = renderToStaticMarkup(
      <SystemUI theme="dark">
        <TurnView chatId="nested-chat" turn={turn} pending={false} latest memory={view}
          editable={false} editReady={false} editSubmitting={false} />
      </SystemUI>,
    );
    expect(collapsed).not.toContain('data-call="sub-2"');
    expect(collapsed).not.toContain('data-call="sub-4"');
  });

  test('toolApprovalState 准确区分审批中、待审批与无关联调用', () => {
    const req1: Request = {
      kind: 'ui_request',
      tabId: 'nested-chat',
      runtimeEpoch: 1,
      requestId: 'req-1',
      request: {
        method: 'select',
        title: '批准执行命令',
        options: ['仅允许这一次', '拒绝'],
        meta: { approval: true, scopes: ['once', 'deny'], toolCallId: 'sub-2', parentToolCallId: 'eval-1' },
      },
    };
    const req2: Request = {
      kind: 'ui_request',
      tabId: 'nested-chat',
      runtimeEpoch: 1,
      requestId: 'req-2',
      request: {
        method: 'select',
        title: '批准写入',
        options: ['仅允许这一次', '拒绝'],
        meta: { approval: true, scopes: ['once', 'deny'], toolCallId: 'write-top' },
      },
    };
    const chat: Pick<Chat, 'requests' | 'activeRequestId'> = { requests: [req1, req2], activeRequestId: 'req-2' };
    expect(toolApprovalState(chat, 'write-top')).toEqual({ pendingRequestId: 'req-2', activeRequest: true });
    expect(toolApprovalState(chat, 'sub-2')).toEqual({ pendingRequestId: 'req-1', activeRequest: false });
    expect(toolApprovalState(chat, 'other')).toEqual({ pendingRequestId: undefined, activeRequest: false });
  });

  test('活动工具组与等待态在 warming=true 时显示轻量保活上下文缓存提示', () => {
    const activeTurn: Turn = {
      id: 'turn-warm',
      user: '执行分析',
      started: 10,
      blocks: [],
      progress: { kind: 'waiting' },
    };
    const html = renderToStaticMarkup(
      <SystemUI theme="dark">
        <TurnView chatId="nested-chat" turn={activeTurn} pending={false} warming latest memory={memory()}
          editable={false} editReady={false} editSubmitting={false} />
      </SystemUI>,
    );
    expect(html).toContain('data-cache-warming');
    expect(html).toContain('保活上下文缓存');
  });
});
