import { expect, test } from 'bun:test';
import type { AdvisorReloadRequest } from '@omp-bot/protocol';
import { applyLiveAdvisors } from '../pool-advisors.ts';
import { createInitialTabSlot } from '../pool-guards.ts';
import type { RunningWorker } from '../process-tree.ts';

function setup() {
  const calls: { id: string; request: AdvisorReloadRequest }[] = [];
  const slots = new Map(['selected', 'unrelated', 'failed', 'cold'].map(id => {
    const slot = createInitialTabSlot(id, `/${id}`, null);
    if (id !== 'cold') {
      slot.status = 'ready';
      slot.worker = { client: { async call(_name: string, request: AdvisorReloadRequest) {
        calls.push({ id, request });
        if (id === 'failed') throw new Error('连接断开');
        return { matched: id === 'selected' || !request.cwd, enabled: true, tools: ['read'] };
      } } } as unknown as RunningWorker;
    }
    return [id, slot];
  }));
  const run: Parameters<typeof applyLiveAdvisors>[3] = (id, operation) => operation(slots.get(id)!);
  return { calls, slots: slots.values(), run };
}

test('项目名册只计入匹配的热会话，保存后的连接失败单独报告', async () => {
  const { slots, calls, run } = setup();
  const request = { mode: 'roster', cwd: '/selected', revision: 'v1' } as const;
  const result = await applyLiveAdvisors(slots, request, undefined, run);
  expect(result.application).toEqual({ applied: 1, failed: 1 });
  expect(calls.map(call => call.id)).toEqual(['selected', 'unrelated', 'failed']);
});

test('切换设置页读取当前热会话原生可用工具，不广播或唤醒', async () => {
  const hot = setup();
  expect((await applyLiveAdvisors(hot.slots, { mode: 'read' }, 'selected', hot.run)).current).toEqual({
    matched: true, enabled: true, tools: ['read'],
  });
  expect(hot.calls.map(call => call.id)).toEqual(['selected']);
  const cold = setup();
  expect((await applyLiveAdvisors(cold.slots, { mode: 'read' }, 'cold', cold.run)).current).toBeUndefined();
  expect(cold.calls).toEqual([]);
});
