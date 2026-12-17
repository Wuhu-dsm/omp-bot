import type { ProviderBrand, ProviderModel } from '@omp-bot/protocol';
import { expect, test } from 'bun:test';
import { matchesProviderBrand, matchesProviderModel, providerLabel } from './provider-filters';
import { searchGroups } from './search-data';
import { findSettings, settingsDestination, settingsPages } from './settings-catalog';

test('设置内搜索和全局搜索各自打开认证和模型目录，而非模型角色', () => {
  expect('customProviders' in settingsPages).toBe(false);
  for (const [query, destination] of [['供应商', 'providers'], ['自定义供应商', 'providers'], ['provider', 'providers'], ['模型目录', 'modelCatalog'], ['向量', 'modelCatalog']] as const) {
    expect(findSettings(query).flatMap(group => group.items)).toEqual([destination]);
    const rows = searchGroups({ scope: 'all', query, project: '', theme: 'dark', chats: [], files: [], projects: [], cold: [] })
      .flatMap(group => group.rows);
    expect(rows.map(row => row.kind === 'settings' && settingsDestination(row.setting))).toEqual([destination]);
  }
});

test('品牌查询保留暂不可用的原生方式，并可按存储别名查找', () => {
  const brands: ProviderBrand[] = [
    { title: '甲', entries: [{ name: '设备授权', id: 'native-device', target: 'native', source: '内置', method: '设备码' }] },
    { title: '乙', entries: [{ name: '企业账号', id: 'enterprise', target: 'enterprise', source: '项目插件', method: '浏览器授权',
      unavailable: '暂不可用' }] },
  ];
  expect(brands.filter(brand => matchesProviderBrand(brand, 'native-device')).map(brand => brand.title)).toEqual(['甲']);
  expect(brands.filter(brand => matchesProviderBrand(brand, '浏览器授权')).map(brand => brand.title)).toEqual(['乙']);
});

test('接入方式的原生名称与中文说明都可检索', () => {
  const name = 'Anthropic (Claude Pro/Max, 1-year token)';
  const brand = { title: 'Anthropic', entries: [{ name, id: 'anthropic-long-lived', target: 'anthropic', source: '内置', method: '浏览器授权' }] };
  expect(providerLabel(name)).toContain('一年期令牌');
  expect(matchesProviderBrand(brand, '一年期')).toBe(true);
  expect(matchesProviderBrand(brand, '1-year')).toBe(true);
});

test('模型搜索不漏掉不可用的非对话模型，并准确区分可用和不可用', () => {
  const models: ProviderModel[] = [
    { name: '对话', id: 'chat', type: '对话', available: true },
    { name: '绘图', id: 'image-v2', type: '图片', available: false },
    { name: '语音', id: 'speech', type: '语音', available: true },
  ];
  const ids = (query: string) => models.filter(model => matchesProviderModel(model, query)).map(model => model.id);
  expect(ids('图片')).toEqual(['image-v2']);
  expect(ids('image-v2')).toEqual(['image-v2']);
  expect(ids('可用')).toEqual(['chat', 'speech']);
});
