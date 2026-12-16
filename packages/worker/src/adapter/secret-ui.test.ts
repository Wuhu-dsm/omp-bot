import { expect, test } from 'bun:test';
import type { UiRequestBody, UiResponseBody } from '@omp-bot/protocol';
import { createProtocolUiContext } from './ui-bridge.ts';

test('SDK 只在明确提交后取得原始秘密，宿主提问不含值，取消忽略附带答复', async () => {
  const canary = '本地合成的非凭据探针';
  const requests: UiRequestBody[] = [];
  let answer: UiResponseBody = { cancelled: false, value: canary, receipt: [{ title: '密钥', text: '[REDACTED]' }] };
  const ui = createProtocolUiContext(async request => {
    requests.push(request);
    return answer;
  }, text => text);
  expect(await ui.input('密钥', '复制后粘贴', { secret: true }) === canary).toBe(true);
  answer = { cancelled: true, value: canary };
  expect(await ui.input('另一个密钥', undefined, { secret: true })).toBeUndefined();
  expect(requests).toMatchObject([
    { method: 'input', title: '密钥', message: '复制后粘贴', meta: { secret: true } },
    { method: 'input', title: '另一个密钥', meta: { secret: true } },
  ]);
  expect(JSON.stringify(requests).includes(canary)).toBe(false);
});
