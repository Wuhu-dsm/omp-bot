/** 输入辅助只接受公开词形和色域，隐藏提示始终由 SDK 生成与发送。 */
import type { ModelSummary } from './models.ts';

/** 按项目及全局开关筛选后的原生关键词。 */
export interface MagicKeyword {
  /** SDK 约定的大小写敏感原词，不以设置键替代。 */ word: string;
  /** 起止色相；超过一圈时按原方向跨过红色。 */ hue: readonly [number, number];
  /** 原生参考明度，深浅主题分别校准。 */ lightness?: readonly [number, number];
}

/** 同一次离线目录读取的可见数据，不为装饰启动会话。 */
export interface OfflineCatalog {
  /** 可选择的会话模型。 */ models: ModelSummary[];
  /** 当前工作区启用的关键词。 */ magicKeywords: readonly MagicKeyword[];
}
