/** 旧草稿、冷恢复和实时刷新均以实际可用目录为准。 */
import { expect, test } from 'bun:test';
import type { ModelSummary } from './model';
import type { RecordedTurn } from '@omp-bot/protocol';
import { choicesFromHistory, modelKey, selectedOptions } from './model-options';

const model: ModelSummary = {
  provider: 'one', id: 'shared', name: '同名模型', contextWindow: 4096,
  reasoning: true, supportsOff: true, efforts: ['low', 'max', 'persistent'], defaultLevel: 'max', speeds: ['std', 'fast'],
};

test('按提供商隔离，保留关闭、自动和持续，撤销已下架的档位和速度', () => {
  for (const thinkingLevel of ['off', 'auto', 'persistent'] as const) {
    const choices = { [modelKey(model)]: { thinkingLevel, modelSpeed: 'fast' as const } };
    expect(selectedOptions(model, choices)).toEqual({ thinkingLevel, modelSpeed: 'fast' });
    expect(selectedOptions({ ...model, provider: 'two' }, choices)).toEqual({ thinkingLevel: 'max' });
    expect(selectedOptions({ ...model, reasoning: false, efforts: [], speeds: [] }, choices)).toEqual({});
  }
  expect(selectedOptions(model, { [modelKey(model)]: { thinkingLevel: 'medium', modelSpeed: 'ultrafast' } }))
    .toEqual({ thinkingLevel: 'max' });
});

test('历史选择不能让已经隐藏的关闭、极速或未验证档位重新生效', () => {
  const choices = { [modelKey(model)]: { thinkingLevel: 'off', modelSpeed: 'ultrafast' } } as const;
  expect(selectedOptions({ ...model, supportsOff: false }, choices)).toEqual({ thinkingLevel: 'max' });
  expect(selectedOptions({ ...model, efforts: [], speeds: [] }, choices)).toEqual({});
});

test('历史恢复保留各模型最后一次选择，不用本轮自动判定值覆盖自动模式', () => {
  const second = { ...model, provider: 'two' };
  const entry = (selection: RecordedTurn['selection']) => ({
    recording: { anchorId: 'turn', started: 1, ended: 2, activities: [], selection },
  });
  const choices = choicesFromHistory([
    entry({ provider: 'one', id: 'shared', thinkingLevel: 'persistent', modelSpeed: 'fast' }),
    entry({ provider: 'two', id: 'shared', thinkingLevel: 'low' }),
    entry({ provider: 'one', id: 'shared', thinkingLevel: 'auto', modelSpeed: 'std' }),
    {},
  ]);
  expect(selectedOptions(model, choices)).toEqual({ thinkingLevel: 'auto', modelSpeed: 'std' });
  expect(selectedOptions(second, choices)).toEqual({ thinkingLevel: 'low' });
});
