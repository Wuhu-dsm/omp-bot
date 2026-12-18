/** 用事件时的窗口快照和真实归并结果校验提醒边界。 */
import { expect, test } from 'bun:test';
import type { Request } from '../model';
import { isBlockingRequest, isViewing, settledNotice } from './attention';
import { reduceEvents } from './reduce';

test('只有前台当前会话到底且未被打断才静默', () => {
  const state = { foreground: true, active: '甲', reading: '甲' };
  expect(isViewing(state, '甲')).toBe(true);
  expect(isViewing(state, '乙')).toBe(false);
  expect(isViewing({ ...state, foreground: false }, '甲')).toBe(false);
  expect(isViewing({ ...state, reading: undefined }, '甲')).toBe(false);
  expect(isViewing({ ...state, reading: '乙' }, '甲')).toBe(false);
  expect(isViewing({ ...state, active: '乙' }, '甲')).toBe(false);
  expect(isViewing({ ...state, active: undefined }, '甲')).toBe(false);
  for (const modal of ['search', 'general', 'appearance', 'explore'] as const) {
    expect(isViewing({ ...state, modal }, '甲')).toBe(false);
  }
  const preview = { chatId: '甲', diff: false, snapshot: { path: '记录.txt' } };
  expect(isViewing({ ...state, preview }, '甲')).toBe(false);
});

test('主动停止优先于错误，未知结果只提示核对，断连和最终模型错误提示失败', () => {
  expect(settledNotice(true, undefined, '模型请求失败')).toBeUndefined();
  expect(settledNotice(true, 'unknown', '连接中断')).toBeUndefined();
  expect(settledNotice(false, 'unknown', '连接中断')).toBe('review');
  expect(settledNotice(false, 'offline')).toBe('failed');
  expect(settledNotice(false, undefined, '模型请求失败')).toBe('failed');
});

test('多次模型调用只按归并后的最终回复分类', () => {
  const final = reduceEvents({ id: 'r', user: '检查结果', started: 10, blocks: [] }, [
    { type: 'message_end', role: 'assistant', payload: { error: '模型请求失败' } },
    { type: 'turn_end' },
    { type: 'message_end', role: 'assistant', payload: { text: '已恢复' } },
    { type: 'agent_end' },
  ], 120);
  expect(settledNotice(false, undefined, final.error)).toBe('complete');
});

test('只有需要用户答复的五种方法进入待办，单向调用不进队', () => {
  const route = { kind: 'ui_request', tabId: '甲', requestId: '一', runtimeEpoch: 1 } as const;
  for (const method of ['confirm', 'select', 'input', 'editor', 'form'] as const) {
    const request: Request = { ...route, request: { method } };
    expect(isBlockingRequest(request)).toBe(true);
    expect(isBlockingRequest({ ...route, request: { method, fireAndForget: true } })).toBe(false);
  }
  for (const method of ['notify', 'setStatus'] as const) {
    expect(isBlockingRequest({ ...route, request: { method } })).toBe(false);
  }
});
