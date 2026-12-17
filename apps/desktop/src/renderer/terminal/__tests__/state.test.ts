/** M3-S3 渲染层多标签终端状态机单测：连续新建、按会话隔离、代理 PTY 自动展开与服务只读语义。 */
import { beforeEach, describe, expect, it } from 'bun:test';
import type { ServiceItem } from '@omp-bot/protocol';
import type { Desktop } from '../../../shared/desktop';
import { readTerminalBuffer, useTerminalStore } from '../state';

function makeClient() {
  let seq = 0;
  const closedLocal: string[] = [];
  const killedPty: string[] = [];
  const client = {
    terminal: {
      async open(chatId: string, cwd: string) {
        seq += 1;
        return { id: `local-${seq}`, chatId, shell: 'zsh', cwd, pid: 1000 + seq, status: 'running' as const };
      },
      async write() { return true; },
      async resize() { return true; },
      async close(id: string) {
        closedLocal.push(id);
        return true;
      },
      async closeChat() {},
      onEvent() { return () => {}; },
    },
    host: {
      async terminalKill(_chatId: string, _epoch: number, params: { terminalId: string }) {
        killedPty.push(params.terminalId);
        return true;
      },
    },
  } as unknown as Desktop;
  return { client, closedLocal, killedPty };
}

describe('useTerminalStore', () => {
  beforeEach(() => {
    useTerminalStore.setState({ sessions: {} });
  });

  it('连续三次点击新建本机终端生成三个独立标签，并按会话隔离保活', async () => {
    const { client, closedLocal } = makeClient();
    const store = useTerminalStore.getState();

    await store.openNewLocal(client, 'chat-a', '/repo/a');
    await store.openNewLocal(client, 'chat-a', '/repo/a');
    await store.openNewLocal(client, 'chat-a', '/repo/a');
    await store.openNewLocal(client, 'chat-b', '/repo/b');

    const chatA = useTerminalStore.getState().sessions['chat-a'];
    const chatB = useTerminalStore.getState().sessions['chat-b'];
    expect(chatA?.tabs.map(t => t.title)).toEqual(['zsh', 'zsh 2', 'zsh 3']);
    expect(chatA?.openSeq).toBe(3);
    expect(chatB?.tabs.map(t => t.title)).toEqual(['zsh']);

    await useTerminalStore.getState().closeTab(client, 'chat-a', 'local-2');
    expect(closedLocal).toEqual(['local-2']);
    expect(useTerminalStore.getState().sessions['chat-a']?.tabs.map(t => t.id)).toEqual(['local-1', 'local-3']);
  });

  it('Agent 交互 PTY 开启时自动切至前台且运行中不可误关，终止并结束后允许关闭', async () => {
    const { client, killedPty } = makeClient();
    const store = useTerminalStore.getState();

    store.onPtyOpened('chat-a', 2, {
      terminalId: 'pty-1',
      toolCallId: 'call-9',
      command: 'gh auth login --web',
      cwd: '/repo/a',
      cols: 100,
      rows: 28,
      startedAt: Date.now(),
    });
    store.onLocalEvent({ type: 'data', id: 'pty-1', chatId: 'chat-a', chunk: 'Prompt?' });

    let session = useTerminalStore.getState().sessions['chat-a'];
    expect(session?.activeTabId).toBe('pty-1');
    expect(session?.openSeq).toBe(1);
    expect(readTerminalBuffer('pty-1')).toBe('Prompt?');

    // 运行中不允许通过关闭标签误杀
    await useTerminalStore.getState().closeTab(client, 'chat-a', 'pty-1');
    expect(useTerminalStore.getState().sessions['chat-a']?.tabs.length).toBe(1);

    await useTerminalStore.getState().killPty(client, 'chat-a', 'pty-1');
    expect(killedPty).toEqual(['pty-1']);

    useTerminalStore.getState().onPtyClosed('chat-a', {
      terminalId: 'pty-1',
      toolCallId: 'call-9',
      cancelled: true,
      timedOut: false,
    });
    session = useTerminalStore.getState().sessions['chat-a'];
    expect(session?.tabs[0]?.kind === 'pty' && session.tabs[0].status).toBe('aborted');

    await useTerminalStore.getState().closeTab(client, 'chat-a', 'pty-1');
    expect(useTerminalStore.getState().sessions['chat-a']?.tabs.length).toBe(0);
  });

  it('后台服务只读标签关闭仅关闭视图，不触发本机终端清理', async () => {
    const { client, closedLocal } = makeClient();
    const svc: ServiceItem = {
      id: 'svc-1', generation: 'g1', name: 'web-dev', project: '/repo/a', leases: 1, status: 'running', canStop: true,
    };
    useTerminalStore.getState().openServiceTab('chat-a', 1, svc);
    expect(useTerminalStore.getState().sessions['chat-a']?.tabs[0]?.kind).toBe('service');

    await useTerminalStore.getState().closeTab(client, 'chat-a', 'svc:svc-1:g1');
    expect(closedLocal).toEqual([]);
    expect(useTerminalStore.getState().sessions['chat-a']?.tabs.length).toBe(0);
  });
});
