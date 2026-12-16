/** 验证后台会话和过期目录不能改变当前项目的模型、词谱或草稿。 */
import { expect, test } from 'bun:test';
import type { MagicKeyword, OfflineCatalog } from '@omp-bot/protocol';
import type { Chat, ModelSummary, Workbench } from './model';
import { currentModel } from './model-options';
import { WorkspaceModels } from './provider-scope';

const first: ModelSummary = { provider: 'old', id: 'chat', name: '甲', contextWindow: 8000,
  reasoning: false, efforts: [], speeds: [] };
const other = { ...first, provider: 'new', name: '乙' };

const rainbow: MagicKeyword = { word: 'ultrathink', hue: [0, 330] };
const cyan: MagicKeyword = { word: 'chillax', hue: [180, 235], lightness: [62, 45] };

test('异步切换项目、刷新和热态回报隔离版本，热态换模型不覆盖开关', async () => {
  const loads = [Promise.withResolvers<OfflineCatalog>(), Promise.withResolvers<OfflineCatalog>()];
  const requests: string[] = [];
  const state = {
    project: { cwd: 'a' }, chats: [], prefs: {}, models: [], magicKeywords: [], welcome: { text: '保留草稿' },
    client: { cold: { models({ cwd }: { cwd: string }) {
      requests.push(cwd);
      return cwd === 'a' ? Promise.resolve({ models: [first], magicKeywords: [rainbow] }) : loads[requests.length - 2]!.promise;
    } } },
  } as unknown as Workbench;
  const catalog = new WorkspaceModels(() => state, patch => Object.assign(state, patch));
  const a = { cwd: 'a' } as Chat;
  const b = { cwd: 'b' } as Chat;
  await catalog.sync();
  expect(state.magicKeywords).toEqual([rainbow]);
  const old = catalog.capture(a);
  state.project = { ...state.project, cwd: 'b' };
  const switching = catalog.sync();
  expect(state.loadingModels).toBe(true);
  expect(state.models).toEqual([]);
  expect(state.magicKeywords).toEqual([]);
  const refresh = catalog.sync(2);
  const hot = { ...other, contextWindow: 16000 };
  catalog.capture(b)([hot]);
  loads[1]!.resolve({ models: [other], magicKeywords: [cyan] });
  await refresh;
  expect(state.loadingModels).toBe(false);
  old([first]);
  loads[0]!.resolve({ models: [first], magicKeywords: [rainbow] });
  await switching;
  await catalog.sync(1);
  expect(requests).toEqual(['a', 'b', 'b']);
  expect(state.models).toEqual([hot]);
  expect(state.magicKeywords).toEqual([cyan]);
  expect(state.welcome).toMatchObject({ text: '保留草稿', model: hot });
  const background = catalog.capture(a);
  background([first]);
  expect(await catalog.read(a)).toEqual([first]);
  expect(state.models).toEqual([hot]);
  expect(currentModel(state.models, first)).toBeUndefined();
});

test('刷新后迟到的旧项目目录不会发起第二次冷读', async () => {
  const old = Promise.withResolvers<OfflineCatalog>();
  const requests: string[] = [];
  const state = {
    project: { cwd: 'a' }, chats: [], prefs: {}, models: [], magicKeywords: [], welcome: {},
    client: { cold: { async models({ cwd }: { cwd: string }) {
      requests.push(cwd);
      return cwd === 'a' ? old.promise : { models: [other], magicKeywords: [cyan] };
    } } },
  } as unknown as Workbench;
  const catalog = new WorkspaceModels(() => state, patch => Object.assign(state, patch));
  const initial = catalog.sync();
  state.project = { ...state.project, cwd: 'b' };
  await catalog.sync(1);
  old.resolve({ models: [first], magicKeywords: [rainbow] });
  await initial;
  expect(requests).toEqual(['a', 'b']);
  expect(state.magicKeywords).toEqual([cyan]);
});

test('临时会话首次登记沿用原冷目录，下一个欢迎页读取新的工作区', async () => {
  const chat = { id: 'new', cwd: '' } as Chat;
  let reads = 0;
  const state = {
    project: { cwd: '' }, chats: [chat], prefs: {}, models: [], magicKeywords: [], welcome: {},
    client: { cold: { async models() {
      return ++reads === 1 ? { models: [first], magicKeywords: [rainbow] } : { models: [other], magicKeywords: [] };
    } } },
  } as unknown as Workbench;
  const catalog = new WorkspaceModels(() => state, patch => Object.assign(state, patch));
  await catalog.sync();
  state.active = chat.id;
  const hot = catalog.capture(chat);
  // 首次登记消耗欢迎页的暂存工作区；会话随后落盘不改变该工作区。
  catalog.attachTemporary(chat.id);
  chat.tab = { tabId: chat.id } as Chat['tab'];
  const registered = catalog.sync();
  expect(state.magicKeywords).toEqual([rainbow]);
  await registered;
  chat.path = 'new.jsonl';
  await catalog.sync();
  expect(state.magicKeywords).toEqual([rainbow]);
  expect(reads).toBe(1);
  state.active = undefined;
  await catalog.sync();
  hot([first]);
  expect(reads).toBe(2);
  expect(state.models).toEqual([other]);
  expect(state.magicKeywords).toEqual([]);
});

test('临时欢迎页与已索引临时会话各自使用原工作区冷目录', async () => {
  const left = { id: 'a', cwd: '', path: 'a.jsonl' } as Chat;
  const right = { id: 'b', cwd: '', path: 'b.jsonl' } as Chat;
  const requests: (string | undefined)[] = [];
  const state = {
    project: { cwd: '' }, chats: [left, right], prefs: {}, models: [], magicKeywords: [], welcome: {},
    client: { cold: { async models({ sessionPath }: { sessionPath?: string }) {
      requests.push(sessionPath);
      return { models: [first], magicKeywords: sessionPath === left.path ? [] : [sessionPath ? cyan : rainbow] };
    } } },
  } as unknown as Workbench;
  const catalog = new WorkspaceModels(() => state, patch => Object.assign(state, patch));
  await catalog.sync();
  expect(state.magicKeywords).toEqual([rainbow]);
  state.active = left.id;
  await catalog.sync();
  expect(state.magicKeywords).toEqual([]);
  state.active = right.id;
  await Promise.all([catalog.sync(), catalog.read(right)]);
  catalog.capture(right)([other]);
  expect(state.magicKeywords).toEqual([cyan]);
  state.active = undefined;
  await catalog.sync();
  expect(state.magicKeywords).toEqual([rainbow]);
  expect(requests).toEqual([undefined, left.path, right.path]);
});
