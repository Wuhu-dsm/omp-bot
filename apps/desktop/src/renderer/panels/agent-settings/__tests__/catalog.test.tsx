import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentSettingsSnapshot } from '@omp-bot/protocol';
import { Catalog } from '../catalog';

const data: AgentSettingsSnapshot = {
  projectAgentsPath: '/project/.omp/agents', userAgentsPath: '/profile/agents',
  agents: [
    { name: 'test-reviewer', description: '检查变更后的回归', source: 'project', disabled: false, patterns: ['@task'], defaultPatterns: ['@task'] },
    { name: 'api-reviewer', description: '检查接口回归', source: 'user', disabled: true, patterns: ['@task'], defaultPatterns: ['@task'] },
    { name: 'task', description: '执行任务', source: 'bundled', disabled: false, patterns: [], defaultPatterns: [] },
  ],
  roles: [
    { id: 'task', source: 'default', allowedModels: ['north/chat-fast'], resolved: 'north/chat-fast' },
    { id: 'web', source: 'default', allowedModels: [], kindOnly: true },
    { id: 'custom-review', source: 'default', allowedModels: [] },
  ],
  models: [{ id: 'chat-fast', provider: 'north', name: '高速模型', reasoning: false, efforts: [], speeds: [], contextWindow: 8192 }],
};

function visibleEntries(tab: 'models' | 'agents', query: string) {
  const entries: [string | null, string | null][] = [];
  const html = renderToStaticMarkup(<Catalog tab={tab} data={data} query={query} select={() => {}} clear={() => {}} />);
  new HTMLRewriter().on('button[data-settings-entry]', { element(row) {
    entries.push([row.getAttribute('data-settings-entry'), row.getAttribute('data-source')]);
  } }).transform(html);
  return entries;
}

test('代理目录同时搜索来源和用途，不混入其他来源的同用途代理', () => {
  expect(visibleEntries('agents', '当前项目 回归')).toEqual([['test-reviewer', 'project']]);
});

test('专用与自定义角色保留 SDK 顺序，支持按用途和标识搜索', () => {
  expect(visibleEntries('models', '@')).toEqual([['@task', null], ['@web', null], ['@custom-review', null]]);
  expect(visibleEntries('models', '联网搜索')).toEqual([['@web', null]]);
  expect(visibleEntries('models', '@custom')).toEqual([['@custom-review', null]]);
});

test('模型目录同时搜索供应商和注册表名称', () => {
  expect(visibleEntries('models', 'north 高速模型')).toEqual([['north/chat-fast', null]]);
});
