import type { ProviderBrand, ProviderModel } from '@omp-bot/protocol';

/** 按品牌及原生入口字段查找供应商，不改变目录顺序。 */
export function matchesProviderBrand({ title, entries }: ProviderBrand, query: string) {
  return title.toLowerCase().includes(query) || entries.some(entry => entry.name.toLowerCase().includes(query)
    || entry.id.toLowerCase().includes(query) || entry.target.toLowerCase().includes(query)
    || entry.source.toLowerCase().includes(query) || entry.method.toLowerCase().includes(query));
}

/** 使用名称、标识、类型和可用状态查找模型，不限制模型种类。 */
export function matchesProviderModel(model: ProviderModel, query: string) {
  return model.id.toLowerCase().includes(query) || model.name.toLowerCase().includes(query)
    || model.type.toLowerCase().includes(query) || (model.available ? '可用' : '不可用') === query;
}
