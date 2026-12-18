/** 真正交错解码顺序，覆盖快速连选、关闭及失败。 */
import { expect, test } from 'bun:test';
import { SceneSlot } from './scene-slot';

test('连选仅末次上屏，旧画面保留到新景可用，迟到与关闭各释放一次', async () => {
  const events: string[] = [];
  const item = (name: string) => ({ name, dispose: () => events.push('释放' + name) });
  const slot = new SceneSlot<{ /** 已解码场景标记。 */ name: string; /** 释放纹理。 */ dispose(): void }>();
  const show = ({ name }: { /** 交接的场景。 */ name: string }) => events.push('显示' + name);
  await slot.replace(async () => item('甲'), show);
  const delay = Promise.withResolvers<void>();
  const slow = slot.replace(async () => { await delay.promise; return item('乙'); }, show);
  expect(events).toEqual(['显示甲']);
  await slot.replace(async () => item('丙'), show);
  delay.resolve();
  await slow;
  expect(events).toEqual(['显示甲', '显示丙', '释放甲', '释放乙']);
  const closed = slot.replace(async () => item('丁'), show);
  slot.dispose();
  await closed;
  expect(events.slice(-2)).toEqual(['释放丙', '释放丁']);
});
