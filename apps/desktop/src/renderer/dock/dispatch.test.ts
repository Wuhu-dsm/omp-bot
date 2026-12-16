import { expect, test } from 'bun:test';
import { parsePrompt } from './answers';

test('委派审批按原顺序展示同名批次的每项实际职责和步骤，不显示英文摘要', () => {
  const parsed = parsePrompt({ method: 'select', options: ['仅允许这一次', '拒绝'], message: 'Batch agents: scout ×2',
    meta: { approval: true, toolName: 'task', scopes: ['once', 'deny'], delegation: {
      context: '隔离项目', tasks: [{ name: '同名', agent: 'scout', task: '读取甲' },
        { name: '同名', agent: 'scout', tools: ['read'], steps: ['检查乙', '核对丙'] }],
    } },
  });
  expect(parsed?.message).toMatch(/隔离项目.*同名.*scout.*读取甲.*同名.*scout.*read.*检查乙.*核对丙/s);
  expect(parsed?.message).not.toContain('Batch agents:');
  expect(parsed?.scopes).toEqual(['once', 'deny']);
});
