/** 验证并发请求切换条与模型额度回退确认卡片的渲染契约。 */
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Request } from '../../model';
import { parsePrompt } from '../answers';
import { PromptCard } from '../prompt';
import { RequestSwitcher } from '../switcher';

function req(requestId: string, sourceLabel: string, title = '确认操作'): Request {
  return {
    kind: 'ui_request',
    tabId: 'tab-1',
    runtimeEpoch: 1,
    requestId,
    request: {
      method: 'select',
      title,
      options: ['仅允许这一次', '拒绝'],
      meta: { approval: true, scopes: ['once', 'deny'], sourceLabel, toolCallId: `call-${requestId}` },
    },
  };
}

describe('Dock 并发切换条与模型额度回退卡片', () => {
  test('单请求时不渲染切换条；多请求时展示页签、计数与脏态圆点', () => {
    const one = req('r1', '来自 Eval · Bash 审批');
    expect(renderToStaticMarkup(
      <SystemUI theme="dark"><RequestSwitcher requests={[one]} activeId="r1" dirtyIds={new Set()} onSelect={() => {}} /></SystemUI>,
    )).not.toContain('data-request-switcher');

    const two = req('r2', '来自文件写入审批');
    const html = renderToStaticMarkup(
      <SystemUI theme="dark">
        <RequestSwitcher requests={[one, two]} activeId="r2" dirtyIds={new Set(['r1'])} onSelect={() => {}} />
      </SystemUI>,
    );
    expect(html).toContain('data-request-switcher');
    expect(html).toContain('Eval · Bash 审批');
    expect(html).toContain('文件写入审批');
    expect(html).toContain('2 / 2');
    expect(html).toContain('data-dirty');
  });

  test('usage_fallback 渲染结构化原因与当前/备用模型信息块及 3 项中文选项', () => {
    const fallbackReq: Request = {
      kind: 'ui_request',
      tabId: 'tab-1',
      runtimeEpoch: 1,
      requestId: 'rf-1',
      request: {
        method: 'select',
        title: '当前模型额度已触及预留阈值，是否切换备用模型？',
        options: ['本轮切换到备用模型继续', '保持原模型继续', '停止本轮'],
        meta: {
          kind: 'usage_fallback',
          sourceLabel: '模型额度保护 · 确认切换',
          usageFallback: {
            reason: '当前账号剩余可用额度约 5%，已触及预留阈值',
            currentModel: 'claude-opus-4',
            fallbackModel: 'claude-sonnet-4',
          },
        },
      },
    };
    const prompt = parsePrompt(fallbackReq.request)!;
    const html = renderToStaticMarkup(
      <SystemUI theme="dark">
        <PromptCard request={fallbackReq} prompt={prompt} busy={false} reply={() => {}} />
      </SystemUI>,
    );
    expect(html).toContain('data-prompt="usage_fallback"');
    expect(html).toContain('data-usage-fallback');
    expect(html).toContain('claude-opus-4');
    expect(html).toContain('claude-sonnet-4');
    expect(html).toContain('本轮切换到备用模型继续');
    expect(html).toContain('保持原模型继续');
    expect(html).toContain('停止本轮');
  });
});
