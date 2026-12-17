/** 验证运行中会话行的状态灯闪烁与标题扫光标记及 Tailwind 样式契约。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Chat } from '../../model';
import { setWorkbenchForTest, useWorkbench } from '../../store';
import { SessionRow } from '../session-row';
import { SESSION_LAMP_RUNNING_CLASS, SESSION_TITLE_RUNNING_CLASS } from '../sidebar.styles';
import { bootShellWorkbench } from './boot';

beforeAll(bootShellWorkbench);

function makeChat(overrides: Partial<Chat>): Chat {
  return {
    id: 'chat-1',
    cwd: 'C:/repo',
    name: 'repo',
    title: '排查工作台动画效果',
    pinned: false,
    updated: 1_700_000_000_000,
    requests: [],
    queue: [],
    running: false,
    paused: false,
    draft: { text: '', files: [], choices: {}, permission: 'yolo' },
    ...overrides,
  };
}

function renderRow(chat: Chat) {
  setWorkbenchForTest({ ...useWorkbench.getState(), chats: [chat], active: chat.id });
  return renderToStaticMarkup(<SystemUI theme="dark">
    <SessionRow id={chat.id} now={1_700_000_000_000} interactive menuOpen={false} hasMenu={false}
      menuChange={() => {}} go={() => {}} hoverLayer={null} menuLayer={null} />
  </SystemUI>);
}

test('活跃运行或流式中的会话标记 data-session-running="true" 并点亮青灯', () => {
  const runningHtml = renderRow(makeChat({ running: true, tab: { tabId: 'chat-1', cwd: 'C:/repo', status: 'ready', isStreaming: false } as Chat['tab'] }));
  expect(runningHtml).toContain('data-session-running="true"');
  expect(runningHtml).toContain('status-lamp active');
  expect(runningHtml).toContain('omp-session-lamp-pulse');
  expect(runningHtml).toContain('omp-session-title-shimmer');

  const streamingHtml = renderRow(makeChat({ running: false, tab: { tabId: 'chat-1', cwd: 'C:/repo', status: 'ready', isStreaming: true } as Chat['tab'] }));
  expect(streamingHtml).toContain('data-session-running="true"');
  expect(streamingHtml).toContain('status-lamp active');
  expect(streamingHtml).toContain('omp-session-lamp-pulse');
  expect(streamingHtml).toContain('omp-session-title-shimmer');
});

test('空闲就绪与待确认阻塞的会话不启用运行中动效标记', () => {
  const idleHtml = renderRow(makeChat({ running: false, tab: { tabId: 'chat-1', cwd: 'C:/repo', status: 'ready', isStreaming: false } as Chat['tab'] }));
  expect(idleHtml).not.toContain('data-session-running');
  expect(idleHtml).not.toContain('omp-session-lamp-pulse');
  expect(idleHtml).not.toContain('omp-session-title-shimmer');

  const requestHtml = renderRow(makeChat({
    running: true,
    requests: [{ kind: 'ui_request', tabId: 'chat-1', runtimeEpoch: 1, requestId: 'req-1', request: { method: 'confirm', title: '确认' } }],
  }));
  expect(requestHtml).not.toContain('data-session-running');
  expect(requestHtml).toContain('status-lamp attention');
  expect(requestHtml).not.toContain('omp-session-lamp-pulse');

  const blockedHtml = renderRow(makeChat({ running: true, blocked: 'unknown' }));
  expect(blockedHtml).not.toContain('data-session-running');
  expect(blockedHtml).toContain('status-lamp attention');
  expect(blockedHtml).not.toContain('omp-session-title-shimmer');
});

test('Tailwind 运行中会话样式定义状态灯呼吸与标题扫光，并遵循减少动态与高对比度', async () => {
  expect(SESSION_LAMP_RUNNING_CLASS).toContain('motion-safe:animate-[omp-session-lamp-pulse_1.6s_ease-in-out_infinite]');
  expect(SESSION_LAMP_RUNNING_CLASS).toContain('forced-colors:animate-none');
  expect(SESSION_TITLE_RUNNING_CLASS).toContain('motion-safe:animate-[omp-session-title-shimmer_2.1s_linear_infinite]');
  expect(SESSION_TITLE_RUNNING_CLASS).toContain('motion-safe:bg-clip-text');
  expect(SESSION_TITLE_RUNNING_CLASS).toContain('motion-safe:text-transparent');
  expect(SESSION_TITLE_RUNNING_CLASS).toContain('forced-colors:text-[CanvasText]');
  expect(SESSION_TITLE_RUNNING_CLASS).toContain('forced-colors:animate-none');

  const tailwindCss = await Bun.file(new URL('../../styles/tailwind.css', import.meta.url)).text();
  expect(tailwindCss).toContain('@keyframes omp-session-lamp-pulse');
  expect(tailwindCss).toContain('@keyframes omp-session-title-shimmer');
});
