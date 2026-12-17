/** 桌面端高清 PixiJS v8 2D 动态背景主题目录与元信息契约。 */
import type { BackgroundTheme } from '../../../shared/desktop';

/** 单个动态背景主题在设置面板中的展示元信息。 */
export interface BackgroundThemeInfo {
  /** 主题持久化键值。 */
  id: BackgroundTheme;
  /** 主题中文主标题。 */
  label: string;
  /** 风格系列徽标文案。 */
  badge: string;
  /** 设置卡片展示的一句话视觉与互动简介。 */
  description: string;
  /** 设置内检索用的附加中文与专有关键词。 */
  keywords: readonly string[];
}

/** 桌面端正式内置的 4 套原生高清 2D 动态背景（默认 GTA 6 罪恶海滨）。 */
export const BACKGROUND_THEMES: readonly BackgroundThemeInfo[] = [
  {
    id: 'vice',
    label: '罪恶海滨 · 迈阿密霓虹',
    badge: 'GTA 6',
    description: '深色迈阿密紫粉霓虹晚霞与浅色烈日碧海全景，贯穿左右栏的棕榈大道与超跑警灯追逐彩蛋。',
    keywords: ['gta', 'gta6', '罪恶都市', '迈阿密', '海滨', '棕榈', '超跑', '警车', '默认'],
  },
  {
    id: 'kingdom',
    label: '星耀蘑菇王国',
    badge: '任天堂',
    description: '深色星夜关卡与浅色经典晴空全景，左右栏延续翠绿水管与山坡，点击问号砖顶出蘑菇与无敌星。',
    keywords: ['任天堂', '马里奥', '蘑菇', '问号砖', '水管', '金币', '星夜', '晴空'],
  },
  {
    id: 'hyrule',
    label: '海拉鲁静夜',
    badge: '任天堂',
    description: '左栏远望希卡高塔、中景双子峰神庙光柱与右景精灵古树篝火，点击添柴爆火星或放符文波。',
    keywords: ['任天堂', '塞尔达', '海拉鲁', '神庙', '篝火', '大师剑', '萤火虫', '极光'],
  },
  {
    id: 'gameboy',
    label: '掌机星海',
    badge: '任天堂',
    description: '深色背光荧光绿与浅色初代 DMG 高清矢量宇宙，全窗贯通律动声波与星际战机激光碎陨石。',
    keywords: ['任天堂', 'gameboy', 'dmg', '掌机', '液晶', '太空', '战机', '星海'],
  },
] as const;
