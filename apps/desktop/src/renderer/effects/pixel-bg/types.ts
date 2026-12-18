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

/** 展示原创场景名；旧称仍可从设置搜索命中。 */
export const BACKGROUND_THEMES: readonly BackgroundThemeInfo[] = [
  {
    id: 'vice',
    label: '潮汐大道',
    badge: '海滨插画',
    description: '会话望向海湾，探索时沿岸跟车，等桥升起让船通过。',
    keywords: ['gta', 'gta6', 'gta 6', '罪恶都市', '罪恶海滨', '迈阿密霓虹', '海滨', '棕榈', '超跑', '警车', '默认'],
  },
  {
    id: 'kingdom',
    label: '风车邮路',
    badge: '像素田园',
    description: '轻点栈道齿轮，让小信使跳上梯田，送达邮章点亮风车。',
    keywords: ['任天堂', '马里奥', '星耀蘑菇王国', '问号砖', '水管', '金币', '星夜', '晴空'],
  },
  {
    id: 'hyrule',
    label: '云脊旷野',
    badge: '山野绘景',
    description: '掠过草坡惊起鸟群，轻点营火，让远方的石塔亮起信标。',
    keywords: ['任天堂', '塞尔达', '海拉鲁静夜', '神庙', '篝火', '大师剑', '萤火虫', '极光'],
  },
  {
    id: 'gameboy',
    label: '掌机星海',
    badge: '四色液晶',
    description: '扫描矿带，派飞船采集，沿着轨道追踪回传的信号。',
    keywords: ['任天堂', 'gameboy', 'dmg', '掌机', '液晶', '太空', '战机', '星海'],
  },
] as const;
