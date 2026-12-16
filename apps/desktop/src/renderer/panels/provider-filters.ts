import type { ProviderBrand, ProviderModel } from '@omp-bot/protocol';

// 只翻译原生名称中的操作和限定语；登录标识、分组键及插件自定义名称保持原样。
const qualifiers: Readonly<Record<string, string>> = {
  'Sign in with Google (AI Ultra)': '使用 Google 登录（AI Ultra）', 'Gemini API key': 'Gemini API 密钥',
  'Codex Subscription': 'Codex 订阅', 'Codex, headless/device': 'Codex 设备码',
  'Claude Pro/Max, 1-year token': 'Claude Pro/Max，一年期令牌',
  'GLM Coding Plan · API key': 'GLM Coding Plan · API 密钥', 'GLM Coding Plan · Sign in': 'GLM Coding Plan · 账号登录',
  'Claude, GPT, etc.': 'Claude、GPT 等', 'at your own risk': '风险自负',
  'adopt CLI credentials': '使用已有命令行凭据', 'SuperGrok or X Premium+': 'SuperGrok 或 X Premium+',
  Global: '国际版', International: '国际版', China: '中国', Singapore: '新加坡', Europe: '欧洲',
  'Fireworks subscription': 'Fireworks 订阅', Subscription: '订阅', 'pay-as-you-go': '按量付费',
  'Local OpenAI-compatible': '本地兼容 OpenAI', 'invite only': '仅限邀请',
  'CoralBricks Subscription': 'CoralBricks 订阅', local: '本地模型', web: '网络搜索',
};

/** 保留品牌名与技术标识，翻译面向用户的补充说明。 */
export function providerLabel(name: string) {
  return Object.hasOwn(qualifiers, name) ? qualifiers[name]! : name.replace(/ \(([^()]+)\)/g,
    (original, text: string) => Object.hasOwn(qualifiers, text) ? `（${qualifiers[text]}）` : original);
}

/** 按品牌及原生入口字段查找供应商，不改变目录顺序。 */
export function matchesProviderBrand({ title, entries }: ProviderBrand, query: string) {
  return title.toLowerCase().includes(query) || entries.some(entry => entry.name.toLowerCase().includes(query)
    || providerLabel(entry.name).toLowerCase().includes(query)
    || entry.id.toLowerCase().includes(query) || entry.target.toLowerCase().includes(query)
    || entry.method.toLowerCase().includes(query));
}

/** 内置本地服务不出现在设置目录，但不改变实际模型选项。 */
export function visibleProvider(id: string) {
  return id !== 'local' && id !== 'web';
}

/** 使用名称、标识、类型和可用状态查找模型，不限制模型种类。 */
export function matchesProviderModel(model: ProviderModel, query: string) {
  return model.id.toLowerCase().includes(query) || model.name.toLowerCase().includes(query)
    || model.type.toLowerCase().includes(query) || (model.available ? '可用' : '不可用') === query;
}
