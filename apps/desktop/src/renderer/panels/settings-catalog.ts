/** 设置目录供面板导航、面板内搜索和全局搜索共同消费。 */
import { BarChart3, Boxes, Image, Keyboard, KeyRound, Moon, Send, Sun } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { BACKGROUND_THEMES } from '../effects/pixel-bg/types';
import type { Preferences, Setting } from '../model';
import { computerAccess, computerSetting, computerTakeover, takeoverOptions } from './computer-settings/options';
import { primaryShortcut } from '../shortcuts';

const computerSearchFields = {
  computerAccess: [computerAccess.label, computerAccess.hint, ...computerSetting.keywords],
  computerTakeover: [computerTakeover.hint, ...computerTakeover.keywords,
    ...takeoverOptions.flatMap(({ label, detail, value }) => [label, detail, value])],
};

export type PreferenceKey = 'theme' | 'background' | 'mode' | 'sendKey';
export type SettingsPage = 'general' | 'appearance' | 'shortcuts' | keyof typeof directorySettings;

/** 各独立设置页的标题和搜索词，两处搜索共用。 */
export const directorySettings = {
  providers: { title: '供应商', summary: '登录供应商、退出账号或配置自定义供应商。',
    keywords: ['提供商', '账号', '授权', 'API 密钥', 'provider', '自定义供应商', 'openai', 'responses', 'completions', 'claude', 'anthropic', '思考', 'workbuddy'], icon: KeyRound },
  modelCatalog: { title: '模型', summary: '查找模型、刷新目录或管理扩展插件。',
    keywords: ['模型目录', '图片', '语音', '向量', '扩展插件', 'model'], icon: Boxes },
  computer: { ...computerSetting, keywords: [...computerSearchFields.computerAccess, ...computerSearchFields.computerTakeover] },
  usageStats: { title: '用量统计', summary: '查看近期 Token 消耗、每日热力图、账号配额与年度回顾。',
    keywords: ['用量', '统计', 'token', '热力图', '费用', '趋势', '年度回顾', 'wrapped', '配额', '缓存'], icon: BarChart3 },
} as const;

type Choice<V> = {
  /** 与宿主一致的值。 */ value: V;
  /** 用户可见名称。 */ label: string;
  /** 主题卡片图标。 */ icon?: LucideIcon;
};

type PreferenceEntry<K extends PreferenceKey> = {
  /** 设置名称。 */ label: string;
  /** 设置图标。 */ icon: LucideIcon;
  /** 控件说明。 */ hint?: string;
  /** 可选项及其名称。 */ choices: readonly Choice<Preferences[K]>[];
};

export const preferences: { [K in PreferenceKey]: PreferenceEntry<K> } = {
  theme: {
    label: '外观主题', icon: Sun,
    choices: [{ value: 'light', label: '浅色', icon: Sun }, { value: 'dark', label: '深色', icon: Moon }],
  },
  background: {
    label: '动态背景', icon: Image, hint: '低开销 2D 像素主题，自动随深浅色切换昼夜画面。',
    choices: BACKGROUND_THEMES.map(item => ({ value: item.id, label: item.label })),
  },
  mode: {
    label: '运行中发送', icon: Send, hint: '插话在本轮生效，排队在本轮结束后发送。',
    choices: [{ value: 'steer', label: '插话' }, { value: 'followUp', label: '排队' }],
  },
  sendKey: {
    label: '发送快捷键', icon: Keyboard, hint: '按 Shift+Enter 可以换行。',
    choices: [{ value: 'enter', label: 'Enter' }, { value: 'ctrl_enter', label: primaryShortcut('Enter') }],
  },
};

export const preferenceKeys = ['theme', 'background', 'mode', 'sendKey'] as const;
export const bindings = {
  newline: { label: '插入换行', keys: 'Shift+Enter' },
  search: { label: '全局搜索', keys: primaryShortcut('K') },
  sidebar: { label: '切换左侧栏', keys: primaryShortcut('B') },
  settings: { label: '打开设置', keys: primaryShortcut(',') },
  find: { label: '在设置中搜索', keys: primaryShortcut('F') },
  dismiss: { label: '关闭弹窗', keys: 'Esc' },
};

type SettingItem = PreferenceKey | keyof typeof bindings | 'allKeys' | 'preview' | 'providers' | 'modelCatalog' | 'usageStats' | keyof typeof computerSearchFields;
export interface SettingsGroup {
  /** 分组名称。 */ label: string;
  /** 渲染顺序及设置条目标识。 */ items: readonly SettingItem[];
}

type Page = {
  /** 分类名称。 */ title: string;
  /** 分类说明。 */ summary: string;
  /** 按版式分组的条目。 */ groups: readonly SettingsGroup[];
};

const themes: SettingsGroup = { label: preferences.theme.label, items: ['theme'] };
const backgrounds: SettingsGroup = { label: preferences.background.label, items: ['background'] };
export const settingsPages: Record<SettingsPage, Page> = {
  general: { title: '常规', summary: '调整工作台外观、动态背景和消息发送方式。', groups: [
    themes, backgrounds, { label: '输入框', items: ['mode', 'sendKey', 'allKeys'] },
  ] },
  appearance: { title: '外观', summary: '选择工作台配色与低开销 2D 像素动态背景，实时预览显示效果。', groups: [
    themes, backgrounds, { label: '工作台预览', items: ['preview'] },
  ] },
  computer: { ...computerSetting, groups: [
    { label: '操作权限', items: ['computerAccess'] },
    { label: computerTakeover.label, items: ['computerTakeover'] },
  ] },
  providers: { ...directorySettings.providers, groups: [{ label: directorySettings.providers.title, items: ['providers'] }] },
  modelCatalog: { ...directorySettings.modelCatalog, groups: [{ label: directorySettings.modelCatalog.title, items: ['modelCatalog'] }] },
  shortcuts: { title: '快捷键', summary: '设置消息发送键，查看常用的键盘操作。', groups: [
    { label: '对话', items: ['sendKey', 'newline'] },
    { label: '工作台', items: ['search', 'sidebar', 'settings', 'find', 'dismiss'] },
  ] },
  usageStats: { ...directorySettings.usageStats, groups: [{ label: directorySettings.usageStats.title, items: ['usageStats'] }] },
};

/** 分类链接进入对应页面，偏好链接在常规页定位选中项。 */
export function settingsDestination(setting: Setting): SettingsPage {
  return setting in settingsPages ? setting as SettingsPage : 'general';
}

/** 生成与当前分类相同版式的搜索结果，跨分类复用的控件只出现一次。 */
export function findSettings(query: string): SettingsGroup[] {
  const seen = new Set<SettingItem>();
  const groups = new Map<string, SettingItem[]>();
  for (const page of Object.values(settingsPages)) {
    for (const group of page.groups) {
      for (const item of group.items) {
        if (seen.has(item) || item === 'allKeys') continue;
        const fields = [page.title, group.label];
        if (item === 'providers' || item === 'modelCatalog' || item === 'usageStats') fields.push(directorySettings[item].summary, ...directorySettings[item].keywords);
        else if (item === 'computerAccess' || item === 'computerTakeover') fields.push(...computerSearchFields[item]);
        else if (item === 'preview') fields.push('工作台预览');
        else if (item === 'background') {
          fields.push(preferences.background.label, preferences.background.hint ?? '',
            ...BACKGROUND_THEMES.flatMap(t => [t.label, t.badge, t.description, ...t.keywords]));
        } else if (item === 'theme' || item === 'mode' || item === 'sendKey') {
          const entry = preferences[item];
          fields.push(entry.label, entry.hint ?? '', ...entry.choices.map(option => option.label));
        } else fields.push(bindings[item].label, bindings[item].keys);
        if (!fields.some(value => value.toLowerCase().includes(query))) continue;
        seen.add(item);
        const items = groups.get(group.label);
        if (items) items.push(item);
        else groups.set(group.label, [item]);
      }
    }
  }
  return Array.from(groups, ([label, items]) => ({ label, items }));
}
