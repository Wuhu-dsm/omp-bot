/** 验证 B 门禁的请求取证和费用边界，无网络、无模型夹具回复。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { authorize, fingerprint, requestEvidence, usageEvidence } from './s2-magic-wire.mjs';

const mark = 'S2_CHECK_47bc';
const original = `${mark}\n😀请 ultrathink！\n${mark}`;
const signatures = [{ id: 'ultrathink', signature: '一句原生提示' }];
const body = { model: 'local', max_completion_tokens: 512, messages: [
  { role: 'assistant', content: original },
  { role: 'user', content: [{ text: '一句原生提示\n一句原生提示\n' }, { text: original }] },
] };

test('可核验完整 UTF-8 用户原文、提示重复次数及归属，不写入原文或提示', () => {
  const raw = JSON.stringify(body);
  const facts = requestEvidence(raw, body, { check: mark }, signatures);
  assert.deepEqual(facts.originals, { check: [fingerprint(original)] });
  assert.deepEqual(facts.notices, { ultrathink: { count: 2, roles: ['user'] } });
  assert.equal(facts.hash, fingerprint(raw));
  assert.equal(facts.bytes, Buffer.byteLength(raw));
  assert.ok(!JSON.stringify(facts).includes('ultrathink！') && !JSON.stringify(facts).includes('一句原生提示'));
  const notUser = { ...body, messages: [body.messages[0]] };
  assert.deepEqual(requestEvidence(JSON.stringify(notUser), notUser, { check: mark }, signatures).originals, {});
});

test('完整提示而非首句：捕获后续字节、归属和相对位置，签名残段或正文引用不能冒充注入', () => {
  const block = '<system-notice>\n一句原生提示\n请保留动态工具清单。\n</system-notice>';
  const get = (...messages) => requestEvidence('', { messages }, { check: mark }, signatures).blocks;
  const user = { role: 'user', content: original };
  const notice = { role: 'user', content: block };
  const fact = { id: 'ultrathink', role: 'user', position: 'after', hash: fingerprint(block), bytes: Buffer.byteLength(block) };
  assert.deepEqual(get(user, notice), [fact]);
  assert.deepEqual(get({ role: 'user', content: [{ text: original }, { text: block }, { text: block }] }), [fact, fact]);
  assert.deepEqual(get(notice, user), [{ ...fact, position: 'before' }]);
  assert.deepEqual(get(user, { ...notice, role: 'assistant' }), [{ ...fact, role: 'assistant' }]);
  assert.deepEqual(get({ role: 'user', content: `${mark}\n${block}\n${mark}` }), [{ ...fact, position: 'inside' }]);
  assert.deepEqual(get(user, { ...notice, content: block.slice(0, -3) }), []);
  const changed = get(user, { ...notice, content: block.replace('清单', '边界') });
  assert.notEqual(changed[0].hash, fact.hash);
  assert.ok(!JSON.stringify(changed).includes('动态工具'));
});

test('拒绝未标记、超预算、缺失或冲突的输出上限，不按模型回复结算', () => {
  const limits = { maxTokens: 512, maxBytes: 1024 };
  const facts = requestEvidence(JSON.stringify(body), body, { check: mark }, signatures);
  assert.equal(authorize(facts, limits), true);
  for (const patch of [{ originals: {} }, { bytes: 1025 }, { maxTokens: null }, { maxTokens: 513 }]) {
    assert.equal(authorize({ ...facts, ...patch }, limits), false);
  }
  for (const request of [{ ...body, max_tokens: 500 }, { ...body, max_completion_tokens: 0 }]) {
    assert.equal(authorize(requestEvidence(JSON.stringify(request), request, { check: mark }, signatures), limits), false);
  }
});

test('统计各块拼接后的实际供应商用量，不留模型正文或错误载荷', () => {
  const wire = usageEvidence();
  for (const chunk of ['data: {"choices":[{"delta":{"content":"用户正文"}}]}\n\nda',
    'ta: {"usage":{"prompt_tokens":14,"completion_tokens":', '7,"total_tokens":21,"secret":"凭据"}}\r\n\r\ndata: [DONE]\n\n']) {
    wire.push(Buffer.from(chunk));
  }
  assert.deepEqual(wire.result(), { input: 14, output: 7, total: 21 });
  assert.equal(usageEvidence().result(), null);
});

test('真实终止帧和 usage 尾帧均可证明逻辑完成，但模型正文及截断不可以', () => {
  const partial = usageEvidence();
  partial.push(Buffer.from('data: {"choices":[{"delta":{"content":"[DONE]"}}]}\n\n'));
  partial.push(Buffer.from('data: {"choices":[{"finish_reason":"stop"}]}\n\n'));
  assert.equal(partial.terminal(), null, '单独 finish 帧不证明仍然开放的长连接已收完');
  assert.deepEqual(partial.terminal(true), { kind: 'eof-finish', usage: null });

  const drained = usageEvidence();
  drained.push(Buffer.from('data: {"choices":[{"delta":{"content":"已完成"},"finish_reason":"stop"}]}\r\n\r\nda'));
  drained.push(Buffer.from('ta: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19}}\n\n'));
  assert.deepEqual(drained.terminal(), { kind: 'finish-with-usage', usage: { input: 12, output: 7, total: 19 } });

  const sentinel = usageEvidence();
  sentinel.push(Buffer.from('data: {"choices":[{"delta":{"content":"已完成"}}]}\n\ndata: [DO'));
  assert.equal(sentinel.terminal(), null);
  sentinel.push(Buffer.from('NE]\r\n\r\n'));
  assert.deepEqual(sentinel.terminal(), { kind: 'done-sentinel', usage: null });

  const truncated = usageEvidence();
  truncated.push(Buffer.from('data: {"choices":[{"delta":{"content":"停止"},"finish_reason":null}]}\n\n'));
  assert.equal(truncated.terminal(true), null, '无原生终止证据的断连不能升级为成功');
  truncated.push(Buffer.from('data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n'));
  assert.equal(truncated.terminal(), null, '显式截断不能被 [DONE] 改成成功');
  const empty = usageEvidence();
  empty.push(Buffer.from('data: {"choices":[{"finish_reason":"stop","delta":{}}]}\n\ndata: [DONE]\n\n'));
  assert.equal(empty.terminal(true), null, '仅空终止帧不能代替实际回答');
});
