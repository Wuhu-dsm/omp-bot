import { expect, test } from 'bun:test';
import { contextMap, share } from './context-map';

const snapshot = { provider: 'local', modelId: 'test', tokens: 240, contextWindow: 25600 };

test('方格按 SDK 分类顺序而非数据字段顺序；跨界格取最大覆盖，平分取前一类', () => {
  const map = contextMap({ ...snapshot, categories: {
    'tool-output': 90, skills: 100, 'system-prompt': 50,
  }, reserve: 150 }, snapshot.contextWindow);
  const first = map.cells.slice(0, 4).map(({ owner, full }) => [owner.id, full]);
  expect(first).toEqual([['system-prompt', false], ['skills', false], ['free', false], ['free', true]]);
  expect(map.cells[254].owner.id).toBe('free');
  expect(map.cells[255].owner.id).toBe('reserve');
  expect(map.free.tokens).toBe(25210);
  expect(map.used.find(row => row.id === 'tool-output')?.tokens).toBe(90);
});

test('缺少分类时不伪造明细，七成覆盖为实色；无窗口不绘制，超限不挤出额外方格', () => {
  const { cells } = contextMap({ ...snapshot, tokens: 70 }, snapshot.contextWindow);
  expect(cells[0].owner.id).toBe('used');
  expect(cells[0].full).toBe(true);
  expect(contextMap(snapshot, 0).cells).toEqual([]);
  const overflow = contextMap(snapshot, 150);
  expect(overflow.cells.filter(c => c.owner.id === 'used')).toHaveLength(256);
  expect(overflow.free.tokens).toBe(0);
  expect(share(1, 1000000)).toBe('<0.1%');
  expect(share(999999, 1000000)).toBe('>99.9%');
});
