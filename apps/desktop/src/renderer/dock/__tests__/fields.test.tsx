import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Request } from '../../model';
import { FieldsCard } from '../fields';
import { secretInput } from '../secret-input';

function card(secret?: true) {
  const request: Request = { kind: 'ui_request', requestId: 'question', tabId: 'tab', runtimeEpoch: 1,
    request: { method: 'input', title: '填写回复', meta: secret && { secret } } };
  return renderToStaticMarkup(<FieldsCard request={request} busy={false} reply={() => {}} />);
}

test('SDK 秘密输入禁用补全与拼写缓存，普通回复仍可用文本输入', () => {
  const password = card(true).match(/<input[^>]*>/)?.[0];
  expect(password).toContain('type="password"');
  expect(password).toContain('autoComplete="off"');
  expect(password).toContain('spellCheck="false"');
  expect(password).not.toContain('value=');
  expect(card()).toContain('type="text"');
});

test('密码输入拦截复制、剪切和拖出，粘贴不受影响', () => {
  for (const send of [secretInput.onCopy, secretInput.onCut, secretInput.onDragStart]) {
    const event = new Event('export', { cancelable: true });
    send(event);
    expect(event.defaultPrevented).toBe(true);
  }
  expect(secretInput).not.toHaveProperty('onPaste');
});
