/** 验证后台会话和过期目录不能改变当前项目的模型或草稿。 */
import { expect, test } from 'bun:test';
import type { Chat, ModelSummary, Workbench } from './model';
import { currentModel } from './model-options';
import { WorkspaceModels } from './provider-scope';

const first: ModelSummary = { provider: 'old', id: 'chat', name: '甲', contextWindow: 8000,
  reasoning: false, efforts: [], speeds: [] };
const other = { ...first, provider: 'new', name: '乙' };

test('异步切换项目、刷新和后台会话回报按版本隔离，不把同名模型当成旧选择', async () => {
  const loads = [Promise.withResolvers<ModelSummary[]>(), Promise.withResolvers<ModelSummary[]>()];
  const requests: string[] = [];
  const state = {
    project: { cwd: 'a' }, chats: [], prefs: {}, models: [first], welcome: { text: '保留草稿', model: first },
    client: { cold: { models({ cwd }: { cwd: string }) {
      requests.push(cwd);
      return loads[requests.length - 1]!.promise;
    } } },
  } as unknown as Workbench;
  const catalog = new WorkspaceModels('a', [first], () => state, patch => Object.assign(state, patch));
  const a = { cwd: 'a' } as Chat;
  const old = catalog.capture(a);
  state.project = { ...state.project, cwd: 'b' };
  const switching = catalog.sync();
  expect(state.models).toEqual([]);
  const refresh = catalog.sync(2);
  loads[1]!.resolve([other]);
  await refresh;
  old([first]);
  loads[0]!.resolve([first]);
  await switching;
  await catalog.sync(1);
  expect(requests).toEqual(['b', 'b']);
  expect(state.models).toEqual([other]);
  expect(state.welcome.text).toBe('保留草稿');
  const background = catalog.capture(a);
  background([first]);
  expect(await catalog.read(a)).toEqual([first]);
  expect(state.models).toEqual([other]);
  expect(currentModel(state.models, first)).toBeUndefined();
});
