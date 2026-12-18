/** 用真实宿主事件与阅读回执验证探索不会吞掉后台提醒。 */
import { expect, test } from 'bun:test';
import type { EventBody } from '@omp-bot/protocol';
import type { SessionNotice } from '../../../shared/desktop';
import { useWorkbench } from '../../store';
import { bootShellWorkbench } from './boot';

test('探索中完成和待确认仍提醒；返回后仅真正看到末项才撤回提醒', async () => {
  const id = 'C:/history/explore.jsonl';
  const cwd = 'C:/repo';
  const notices: Array<[string, SessionNotice | null]> = [];
  await bootShellWorkbench({
    history: [{ cwd, sessionId: '全景', sessionPath: id, title: '全景', createdAt: '2026-01-01', updatedAtMs: 1, sizeBytes: 80 }],
    onNotice: (chatId, kind) => { notices.push([chatId, kind]); },
    async exercise(emit) {
      const get = useWorkbench.getState;
      const { open, show, reportReading, edit } = get();
      const chat = () => get().chats.find(item => item.id === id)!;
      const sessionEvent = (event: EventBody) => emit({ kind: 'session_event', tabId: id, runtimeEpoch: 1, event });
      await open(id);
      edit({ text: '保留的草稿' });
      emit({ kind: 'tab_status', tabId: id, tab: {
        tabId: id, cwd, status: 'ready', runtimeEpoch: 1, sessionPath: id, pid: 42, isStreaming: false, lastActiveAt: 1,
      } });
      sessionEvent({ type: 'agent_start', advisorContinuation: true, turnId: '第一轮' });
      reportReading(id, true);
      show('explore');

      sessionEvent({ type: 'message_end', role: 'assistant', payload: { text: '后台结果' } });
      sessionEvent({ type: 'agent_end' });
      reportReading(id, true);
      expect(chat().unread).toBe(true);
      expect(get().prefs.unread).toEqual([id]);

      sessionEvent({ type: 'agent_start', advisorContinuation: true, turnId: '第二轮' });
      emit({ kind: 'ui_request', tabId: id, runtimeEpoch: 1, requestId: '许可', request: { method: 'confirm', title: '继续吗？' } });
      reportReading(id, true);
      expect(notices).toEqual([[id, 'complete'], [id, 'request']]);
      expect(chat().requests[0]?.requestId).toBe('许可');

      show();
      reportReading(id, false);
      expect(get().active).toBe(id);
      expect(chat().draft.text).toBe('保留的草稿');
      expect(chat().unread).toBe(true);
      expect(notices.at(-1)).toEqual([id, 'request']);
      reportReading(id, true);
      expect(chat().unread).toBe(false);
      expect(get().prefs.unread).toEqual([]);
      expect(notices.at(-1)).toEqual([id, null]);
      expect(chat().requests[0]?.requestId).toBe('许可');
    },
  });
});
