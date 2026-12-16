import { expect, test } from 'bun:test';
import type { AgentSettingsAgent, AgentSettingsSnapshot } from '@omp-bot/protocol';
import { definitionDestination, effortOverride, roleReferences } from './catalog-data';

const data: AgentSettingsSnapshot = {
  roles: [], agents: [], projectAgentsPath: '/project/.omp/agents', userAgentsPath: '/profile/agents',
  models: [{ provider: 'local', id: 'native:high', name: '本地模型', reasoning: true, efforts: ['low', 'high'], speeds: [], contextWindow: 4096 }],
};
const inherited: AgentSettingsAgent = {
  name: 'test-reviewer', description: '检查回归', source: 'project', disabled: false,
  model: ['@task'], patterns: ['local/native:high:high'], defaultPatterns: ['local/native:high'],
  overrideModel: '@task:high', globalOverrides: { model: '@task:high' },
};

test('恢复思考档只清除继承模型上额外指定的档位，不固定解析模型', () => {
  expect(effortOverride(inherited, '', data)).toBeNull();
});

test('保留显式换模及 ID 中类似档位的后缀', () => {
  const model = { ...inherited, overrideModel: 'local/native:high:low', globalOverrides: { model: 'local/native:high:low' } };
  expect(effortOverride(model, '', data)).toBe('local/native:high');
  expect(effortOverride(model, 'high', data)).toBe('local/native:high:high');
});

test('已展开的 SDK 候选不能让真正的角色引用消失，也不能把直接指定误报为引用', () => {
  const direct = { ...inherited, name: 'uses-provider', overrideModel: 'local/native:high' };
  const alias = { ...inherited, name: 'uses-role', model: ['pi/smol:low'], overrideModel: undefined, prewalk: undefined };
  expect(roleReferences('smol', { ...data, agents: [direct, alias] }).map(agent => agent.name)).toEqual(['uses-role']);
});

test('修改定义所引用的角色的档位时保留角色别名，而不是保存展开后的 SDK 候选', () => {
  const noGlobalOverride = { ...inherited, overrideModel: undefined, globalOverrides: {} };
  expect(effortOverride(noGlobalOverride, 'low', data)).toBe('@task:low');
  const unspecified = { ...noGlobalOverride, model: undefined };
  expect(effortOverride(unspecified, 'low', data)).toBe('@default:low');
});

test('项目遮蔽全局时，恢复档位不能把项目模型存成全局覆盖', () => {
  const layered = { ...inherited, overrideModel: '@slow:high', globalOverrides: { model: 'local/native:high:low' } };
  expect(effortOverride(layered, '', data)).toBe('local/native:high');
});

test('同名祖先定义不占用当前项目的新建位置，并提示切换发现目录', () => {
  const priorProject = { ...data, agents: [{ ...inherited, inherited: true as const }] };
  const destination = definitionDestination(priorProject, 'project', inherited.name);
  expect(destination.target).toBe('/project/.omp/agents/test-reviewer.md');
  expect(destination.issue).toBeUndefined();
  expect(destination.note).toContain('不再发现上级目录的定义');
});

test('同一目标目录的现有定义不能再次创建', () => {
  const destination = definitionDestination({ ...data, agents: [inherited] }, 'project', inherited.name);
  expect(destination.issue).toContain('已有同名子代理');
});
