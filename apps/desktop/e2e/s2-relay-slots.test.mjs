/** 回环 FIFO 的费用与并发租约使用本地对象测试，不发出网络请求。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { upstreamSlots } from './s2-relay-slots.mjs';

test('两个流占满时保持入站顺序，不把等待或撤销计为上游请求', async () => {
  const take = upstreamSlots(2);
  const releaseOne = await take(AbortSignal.any([]));
  const releaseTwo = await take(AbortSignal.any([]));
  const order = [];
  const signal = new AbortController();
  const cancelled = take(signal.signal).then(() => assert.fail('已取消的任务拿到租约'), error => error.name);
  const job = number => take(AbortSignal.any([])).then(release => { order.push(number); return release; });
  const three = job(3), four = job(4);
  signal.abort();
  assert.equal(await cancelled, 'AbortError');
  assert.deepEqual(order, []);
  releaseTwo();
  const releaseThree = await three;
  releaseTwo();
  await Promise.resolve();
  assert.deepEqual(order, [3]);
  releaseOne();
  const releaseFour = await four;
  releaseThree();
  releaseFour();
  assert.deepEqual(order, [3, 4]);
});
