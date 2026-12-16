import { expect, test } from 'bun:test';
import type { KeyboardEvent } from 'react';
import { composerKeystroke } from './send-key';

function key(value: string, patch: Partial<KeyboardEvent<HTMLTextAreaElement>> = {}) {
  return { key: value, keyCode: 0, defaultPrevented: false, repeat: false, ctrlKey: false, metaKey: false, altKey: false,
    shiftKey: false, nativeEvent: { isComposing: false }, ...patch } as KeyboardEvent<HTMLTextAreaElement>;
}

test('空草稿使用停止按钮时，发送键只拦截换行，不能停止主轮或子代理', () => {
  expect(composerKeystroke(key('Enter'), 'enter', 'stop', true, true)).toBe('prevent');
  expect(composerKeystroke(key('Enter', { ctrlKey: true }), 'ctrl_enter', 'stop', true, true)).toBe('prevent');
  expect(composerKeystroke(key('Escape'), 'enter', 'stop', true, true)).toBe('stop');
  expect(composerKeystroke(key('Escape'), 'enter', 'stop', true, false)).toBeUndefined();
  expect(composerKeystroke(key('Escape'), 'enter', 'stop', false, true)).toBeUndefined();
});

test('定向补充遵循主输入器的发送偏好，忽略输入法确认和重复按键', () => {
  expect(composerKeystroke(key('Enter'), 'ctrl_enter', 'send', true, true)).toBeUndefined();
  expect(composerKeystroke(key('Enter', { ctrlKey: true }), 'ctrl_enter', 'send', true, true)).toBe('submit');
  expect(composerKeystroke(key('Enter', { shiftKey: true }), 'enter', 'send', true, true)).toBeUndefined();
  expect(composerKeystroke(key('Enter', { keyCode: 229 }), 'enter', 'send', true, true)).toBeUndefined();
  expect(composerKeystroke(key('Enter', { repeat: true }), 'enter', 'send', true, true)).toBe('prevent');
});