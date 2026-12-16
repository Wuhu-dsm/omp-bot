/** 生成结果不应越过用户复核，尤其不能替调用者选择写入范围。 */
import { expect, test } from 'bun:test';
import { parseAgentDraft } from './subagent-draft.ts';

const draft = { identifier: 'review-logs', whenToUse: 'Use this agent when reviewing logs.',
  systemPrompt: '只读检查。\n```json\n{"example":1}\n```' };

test('普通、带前言和代码围栏的草稿只保留可复核字段，不接收模型给的路径和权限', () => {
  const json = JSON.stringify({ ...draft, scope: 'user', filePath: '../elsewhere.md', tools: ['bash'], spawns: '*' });
  expect(parseAgentDraft(json)).toEqual(draft);
  expect(parseAgentDraft('建议如下：\n' + json)).toEqual(draft);
  const withoutCode = { ...draft, systemPrompt: '不运行命令。' };
  expect(parseAgentDraft('草稿\n```json\n' + JSON.stringify(withoutCode) + '\n```')).toEqual(withoutCode);
});

test('缺少可用正文、非法标识或不符合原生用途格式的生成结果不能进入保存', () => {
  for (const input of ['{', '[]', 'null', ...[{ identifier: '../logs' }, { identifier: 'one' },
    { identifier: 'one-two-three-four-five-six-seven' }, { whenToUse: '用途' }, { systemPrompt: '  ' },
    { systemPrompt: 2 }].map(change => JSON.stringify({ ...draft, ...change }))]) {
    expect(parseAgentDraft(input)).toBeUndefined();
  }
});
