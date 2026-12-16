import { expect, test } from 'bun:test';
import { newChatModel, type ModelSummary } from './model';

const first: ModelSummary = {
  provider: 'local', id: 'balanced', name: '本机均衡', reasoning: false, contextWindow: 32000,
  efforts: [], speeds: [],
};
const sameId: ModelSummary = { ...first, id: 'fast', name: '本机快速' };
const preferred: ModelSummary = {
  provider: 'remote', id: 'fast', name: '远程快速', reasoning: true, contextWindow: 64000,
  efforts: ['low', 'high'], defaultLevel: 'high', speeds: [],
};
const selection = { provider: 'remote', id: 'fast' };

test('新会话用提供商和标识匹配当前模型摘要，不把同名标识当成同一个模型', () => {
  const updated = { ...preferred, name: '远程快速新版', contextWindow: 128000 };
  expect(newChatModel([first, sameId, updated], selection)).toEqual(updated);
});

test('默认提供商或模型失效时用首个可用模型，空目录不提供选择', () => {
  expect(newChatModel([first, sameId], selection)).toEqual(first);
  expect(newChatModel([first, { ...preferred, id: 'other' }], selection)).toEqual(first);
  expect(newChatModel([], selection)).toBeUndefined();
});
