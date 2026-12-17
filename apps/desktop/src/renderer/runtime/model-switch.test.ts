/** 同一会话内切换模型的前端复现与回归测试（Toast 友好提示、运行中切模降级排队、队列切换防呆、下轮立即生效、无英文报错）。 */
import { describe, expect, spyOn, test } from 'bun:test';
import type { ModelSummary } from '@omp-bot/protocol';
import type { Desktop, HostControlEvent } from '../../shared/desktop';
import { message } from '../components/ui';
import type { Chat, Workbench } from '../model';
import { modelKey } from '../model-options';
import type { WorkspaceModels } from '../provider-scope';
import { createRuntime } from './session';
import { bindSubmit } from './submit';
import { boot, useWorkbench } from '../store';

const modelA: ModelSummary = {
  provider: 'providerA',
  id: 'alpha-think',
  name: 'Alpha Think',
  contextWindow: 64000,
  reasoning: true,
  efforts: ['low', 'high'],
  supportsOff: true,
  defaultLevel: 'high',
  speeds: [],
};

const modelB: ModelSummary = {
  provider: 'providerB',
  id: 'beta-plain',
  name: 'Beta Plain',
  contextWindow: 128000,
  reasoning: false,
  efforts: [],
  supportsOff: false,
  speeds: [],
};

async function withMockBrowser<T>(fn: () => Promise<T>): Promise<T> {
  const target = new EventTarget();
  const globals = {
    window: Object.assign(target, { clearTimeout, setTimeout }),
    document: { documentElement: { dataset: {} }, getElementById: () => null },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb: FrameRequestCallback) => { cb(0); return 0; },
  };
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  try {
    return await fn();
  } finally {
    target.dispatchEvent(new Event('pagehide'));
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

describe('同一会话切换模型前端交互与调度测试', () => {
  test('场景 D：空闲或运行中在会话内切换模型均弹出中文 Toast，重复点击不刷屏，且无英文文案', async () => {
    await withMockBrowser(async () => {
      const infos: string[] = [];
      const errors: string[] = [];
      const infoSpy = spyOn(message, 'info').mockImplementation((text) => { infos.push(String(text)); return 1; });
      const errorSpy = spyOn(message, 'error').mockImplementation((text) => { errors.push(String(text)); return 1; });
      try {
        const unsubscribe = () => () => {};
        await boot({
          prefs: {
            get: async () => ({ workspaces: [], unread: [], hidden: [], pinned: [], titles: {}, theme: 'dark', sendKey: 'enter', mode: 'steer' }),
            update: async () => {},
          },
          workspace: { current: async () => '/repo', repository: async () => null },
          cold: { listSessions: async () => [], models: async () => ({ models: [modelA, modelB], magicKeywords: [] }) },
          providers: { onChange: unsubscribe },
          host: { onEvent: unsubscribe },
          window: {
            onForeground: unsubscribe, onSessionNoticeClick: unsubscribe, onMaximized: unsubscribe,
            isForeground: async () => true, isMaximized: async () => false,
            minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, setSessionNotice: async () => {},
          },
        } as unknown as Desktop);

        const chat: Chat = {
          id: 'chat-1', cwd: '/repo', name: 'repo', title: '测试会话', pinned: false, updated: Date.now(),
          turns: [{ id: 't1', user: '你好', started: 1, ended: 2, blocks: [{ kind: 'text', text: '在' }] }],
          draft: { text: '', files: [], model: modelA, choices: {}, permission: 'yolo' },
          requests: [], queue: [], running: false, paused: false,
        };
        useWorkbench.setState({ chats: [chat], active: chat.id, models: [modelA, modelB] });

        // 空闲态切换模型 -> 简体中文友好提示
        useWorkbench.getState().chooseModel(modelB);
        expect(errors).toEqual([]);
        expect(infos).toEqual(['已切换至 Beta Plain，将在下一轮生效']);
        expect(infos[0]!.replace('Beta Plain', '')).not.toMatch(/[A-Za-z]/);

        // 重复点击相同模型不重复提示
        useWorkbench.getState().chooseModel(modelB);
        expect(infos).toHaveLength(1);

        // 运行态切回 modelA -> 同样弹出中文 Toast，且尝试把已切换模型的排队项切回插话时给予中文提示不报错
        useWorkbench.setState({
          chats: [{
            ...useWorkbench.getState().chats[0]!,
            running: true,
            runningConfig: { provider: modelB.provider, modelId: modelB.id, permission: 'yolo' },
            queue: [{ id: 'q1', text: '下一轮消息', files: [], model: modelA, choices: {}, permission: 'yolo', mode: 'followUp' }],
          }],
        });
        useWorkbench.getState().chooseModel(modelA);
        expect(infos.at(-1)).toBe('已切换至 Alpha Think，将在下一轮生效');

        useWorkbench.getState().pending('q1', { mode: 'steer' });
        expect(useWorkbench.getState().chats[0]!.queue[0]!.mode).toBe('followUp');
        expect(infos.at(-1)).toBe('该消息已切换模型，将在下一轮生效后发送');
        expect(errors).toEqual([]);
      } finally {
        infoSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });
  });

  test('场景 B：运行中切换模型（或思考等级）并在默认插话模式发送，自动排入下一轮并使用新模型，不弹错也不暂停队列', async () => {
    await withMockBrowser(async () => {
      const infos: string[] = [];
      const errors: string[] = [];
      const infoSpy = spyOn(message, 'info').mockImplementation((text) => { infos.push(String(text)); return 1; });
      const errorSpy = spyOn(message, 'error').mockImplementation((text) => { errors.push(String(text)); return 1; });
      try {
        const turn1Gate = Promise.withResolvers<void>();
        const sentCalls: Array<{ message: string; provider?: string; modelId?: string; thinkingLevel?: string; streamingBehavior?: string }> = [];
        let receive!: (event: HostControlEvent) => void;
        const client = {
          host: {
            onEvent(fn: typeof receive) { receive = fn; return () => {}; },
            async sendPrompt(_id: string, params: { message: string; provider?: string; modelId?: string; thinkingLevel?: string; streamingBehavior?: string }) {
              sentCalls.push({
                message: params.message,
                provider: params.provider,
                modelId: params.modelId,
                thinkingLevel: params.thinkingLevel,
                streamingBehavior: params.streamingBehavior,
              });
              if (params.streamingBehavior === 'steer' && (params.modelId !== modelA.id || params.thinkingLevel !== 'high')) {
                throw new Error('COMMAND_FAILED: 请在当前轮结束后切换模型、思考等级、响应速度或工具权限');
              }
              if (params.message === '第一轮任务') await turn1Gate.promise;
            },
          },
        } as unknown as Desktop;

        let chat: Chat = {
          id: 'chat-run', cwd: '/repo', name: 'repo', title: '运行中切模', pinned: false, updated: Date.now(),
          tab: { tabId: 'chat-run', cwd: '/repo', status: 'ready', sessionPath: '/tmp/s.jsonl', runtimeEpoch: 1, isStreaming: false, pid: 1001, lastActiveAt: 1 },
          turns: [],
          draft: { text: '第一轮任务', files: [], model: modelA, choices: {}, permission: 'yolo' },
          requests: [], queue: [], running: false, paused: false,
        };
        const state = {
          active: chat.id,
          worktreeBusy: false,
          models: [modelA, modelB],
          prefs: { mode: 'steer' as const },
          get chats() { return [chat]; },
          notifySession() {},
        } as unknown as Workbench;
        const change = (_id: string, patch: Partial<Chat>) => { chat = { ...chat, ...patch }; };
        const catalogs = {
          capture: () => () => {},
          read: async () => [modelA, modelB],
        } as unknown as WorkspaceModels;
        const runtime = createRuntime(client, () => state, change, catalogs, () => {});
        const submit = bindSubmit({
          get: () => state,
          set: () => {},
          change,
          remember: () => {},
          start: runtime.start,
          firstSend: async () => {},
          narrow: { matches: false } as MediaQueryList,
        });

        // 1. 以 modelA 发起第一轮（尚未结束）
        submit();
        expect(chat.running).toBe(true);
        receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event: { type: 'message_end', role: 'user', payload: { text: '第一轮任务' } } });

        // 2. 运行中切换模型为 modelB，并在默认 steer 模式下发送
        change(chat.id, { draft: { ...chat.draft, model: modelB, text: '第二轮用新模型' } });
        submit();
        expect(infos).toContain('已切换模型，消息已排入下一轮发送');

        // 3. 运行中同时再调整思考等级并发送另一条消息，也应排入下一轮不报错
        change(chat.id, {
          draft: { ...chat.draft, model: modelA, choices: { [modelKey(modelA)]: { thinkingLevel: 'low' } }, text: '第三轮低思考' },
        });
        submit();
        expect(infos).toContain('配置已变更，消息已排入下一轮发送');

        // 4. 触发本轮内部 turn_start：不应向 Worker 发 steer，也不应弹错或暂停
        receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event: { type: 'turn_start' } });
        await Promise.resolve();
        await Promise.resolve();

        expect(errors).toEqual([]);
        expect(chat.paused).toBe(false);
        expect(chat.queue.map(q => q.mode)).toEqual(['followUp', 'followUp']);

        // 5. 放行第一轮结束后，第二轮和第三轮自动依次发出并立即生效对应模型与思考等级
        turn1Gate.resolve();
        await new Promise(resolve => setTimeout(resolve, 30));

        expect(errors).toEqual([]);
        expect(sentCalls).toHaveLength(3);
        expect(sentCalls[0]).toMatchObject({ message: '第一轮任务', provider: 'providerA', modelId: 'alpha-think', thinkingLevel: 'high' });
        expect(sentCalls[1]).toMatchObject({ message: '第二轮用新模型', provider: 'providerB', modelId: 'beta-plain' });
        expect(sentCalls[2]).toMatchObject({ message: '第三轮低思考', provider: 'providerA', modelId: 'alpha-think', thinkingLevel: 'low' });
      } finally {
        infoSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });
  });

  test('场景 B 兜底：外部轮次无 runningConfig 时收到 Worker 切模拒绝，仍平滑降级为下一轮排队且剥离英文错误码', async () => {
    await withMockBrowser(async () => {
      const infos: string[] = [];
      const errors: string[] = [];
      const infoSpy = spyOn(message, 'info').mockImplementation((text) => { infos.push(String(text)); return 1; });
      const errorSpy = spyOn(message, 'error').mockImplementation((text) => { errors.push(String(text)); return 1; });
      try {
        let receive!: (event: HostControlEvent) => void;
        let failMode: 'switch' | 'other' = 'switch';
        const client = {
          host: {
            onEvent(fn: typeof receive) { receive = fn; return () => {}; },
            async sendPrompt(_id: string, params: { streamingBehavior?: string }) {
              if (params.streamingBehavior === 'steer') {
                if (failMode === 'switch') {
                  throw new Error('COMMAND_FAILED: 请在当前轮结束后切换模型、思考等级、响应速度或工具权限');
                }
                throw new Error('COMMAND_FAILED: 连接已断开');
              }
            },
          },
        } as unknown as Desktop;

        const baseDraft = { text: '跟进', files: [], model: modelB, choices: {}, permission: 'yolo' as const };
        let chat: Chat = {
          id: 'chat-ext', cwd: '/repo', name: 'repo', title: '外部轮次', pinned: false, updated: Date.now(),
          tab: { tabId: 'chat-ext', cwd: '/repo', status: 'ready', sessionPath: '/tmp/ext.jsonl', runtimeEpoch: 1, isStreaming: true, pid: 1002, lastActiveAt: 1 },
          turns: [],
          draft: baseDraft,
          requests: [], queue: [], running: false, paused: false,
        };
        const state = { active: chat.id, chats: [chat], notifySession() {} } as unknown as Workbench;
        const change = (_id: string, patch: Partial<Chat>) => { chat = { ...chat, ...patch }; };
        const runtime = createRuntime(client, () => ({ ...state, chats: [chat] }), change,
          { capture: () => () => {}, read: async () => [modelA, modelB] } as unknown as WorkspaceModels, () => {});

        await runtime.runExternal(chat.id, '外部任务', async () => ({ dispatched: true }));
        chat = { ...chat, queue: [{ ...baseDraft, id: 's1', mode: 'steer' }] };
        receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event: { type: 'turn_start' } });
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(errors).toEqual([]);
        expect(chat.paused).toBe(false);
        expect(chat.queue[0]?.mode).toBe('followUp');
        expect(infos).toContain('当前轮次结束后将自动切换模型并发送该消息');

        // 非切模异常时应剥离 COMMAND_FAILED: 英文前缀
        failMode = 'other';
        chat = { ...chat, queue: [{ ...baseDraft, id: 's2', mode: 'steer' }] };
        receive({ kind: 'session_event', tabId: chat.id, runtimeEpoch: 1, event: { type: 'turn_start' } });
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(chat.paused).toBe(true);
        expect(errors).toEqual(['插话未送达，待发消息已暂停：连接已断开']);
      } finally {
        infoSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });
  });
});
