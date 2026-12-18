/** 玻璃感原型共用 Tailwind CSS v4 工具类：高透填充、强磨砂、折射边高光与浮起层次。 */
import { cn } from './cn';

/** 减少动态时减弱模糊与饱和，表面略收但背景仍可辨认。 */
const GLASS_FILTER_WEAKEN = cn(
  'motion-reduce:backdrop-blur-[8px] motion-reduce:backdrop-saturate-[112%]',
  'motion-reduce:[-webkit-backdrop-filter:blur(8px)_saturate(1.12)]',
);

/** 液态玻璃共用的边缘高光、细边与浮起阴影。 */
const GLASS_RIM = cn(
  'border border-[rgb(255_255_255/0.42)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.62),inset_0_-1px_0_rgb(255_255_255/0.12),0_12px_40px_rgb(15_23_42/0.14)]',
  'dark:border-[rgb(255_255_255/0.16)]',
  'dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.28),inset_0_-1px_0_rgb(0_0_0/0.28),0_18px_48px_rgb(0_0_0/0.38)]',
  'motion-reduce:shadow-[inset_0_1px_0_rgb(255_255_255/0.28)]',
);

/** 壳层玻璃：顶栏、状态栏等通栏表面。 */
export const GLASS_CHROME_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-chrome)_26%,transparent)]',
  'backdrop-blur-[32px] backdrop-saturate-[180%]',
  '[-webkit-backdrop-filter:blur(32px)_saturate(1.8)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.38)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-chrome)_22%,transparent)]',
  'light:bg-[color-mix(in_srgb,#ffffff_30%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-chrome)_58%,transparent)]',
  GLASS_FILTER_WEAKEN,
);

/** 左侧栏浮起玻璃：留边、大圆角，和主区分开。 */
export const GLASS_SIDEBAR_CLASS = cn(
  GLASS_CHROME_CLASS,
  GLASS_RIM,
  'my-[8px] mx-[8px] h-[calc(100%-16px)] rounded-[22px] overflow-hidden',
  'max-[850px]:my-[8px] max-[850px]:mx-[8px] max-[850px]:h-[calc(100%-16px)]',
);

/** 主舞台保持通透，只让背景完整露出来。 */
export const GLASS_PANEL_CLASS = 'bg-transparent shadow-none';

/** 对话阅读遮光改为轻玻璃，避免把会话背景盖死。 */
export const GLASS_READING_CLASS = cn(
  'before:bg-[color-mix(in_srgb,var(--surface-canvas)_22%,transparent)]',
  'before:backdrop-blur-[18px] before:backdrop-saturate-[140%]',
  'before:[-webkit-backdrop-filter:blur(18px)_saturate(1.4)]',
  'dark:before:bg-[color-mix(in_srgb,var(--surface-canvas)_18%,transparent)]',
  'light:before:bg-[color-mix(in_srgb,#ffffff_24%,transparent)]',
  'motion-reduce:before:bg-[color-mix(in_srgb,var(--surface-canvas)_48%,transparent)]',
  'motion-reduce:before:backdrop-blur-[6px] motion-reduce:before:backdrop-saturate-[108%]',
);

/** 右侧抽屉浮起玻璃面板。 */
export const GLASS_DRAWER_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-canvas)_24%,transparent)]',
  'backdrop-blur-[30px] backdrop-saturate-[175%]',
  '[-webkit-backdrop-filter:blur(30px)_saturate(1.75)]',
  GLASS_RIM,
  'my-[8px] mr-[8px] ml-[4px] h-[calc(100%-16px)] rounded-[22px] overflow-hidden',
  'dark:bg-[color-mix(in_srgb,var(--surface-canvas)_20%,transparent)]',
  'light:bg-[color-mix(in_srgb,#ffffff_28%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-canvas)_56%,transparent)]',
  'data-[expanded=true]:m-[8px] data-[expanded=true]:h-[calc(100%-16px)]',
  "[.sa-workspace[data-workspace-layout='narrow']>&]:m-[8px] [.sa-workspace[data-workspace-layout='narrow']>&]:h-[calc(100%-16px)]",
  GLASS_FILTER_WEAKEN,
);

/** 抽屉与文件面板内部清空不透明底，让外壳玻璃透出背景。 */
export const GLASS_CLEAR_INNER_CLASS = 'bg-transparent';

/** 按钮玻璃。 */
export const GLASS_CONTROL_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-control)_32%,transparent)]',
  'backdrop-blur-[18px] backdrop-saturate-[160%]',
  '[-webkit-backdrop-filter:blur(18px)_saturate(1.6)]',
  'border border-[rgb(255_255_255/0.34)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.5),0_4px_14px_rgb(15_23_42/0.08)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-control)_28%,transparent)]',
  'dark:border-[rgb(255_255_255/0.14)]',
  'light:bg-[color-mix(in_srgb,#ffffff_38%,transparent)]',
  'hover:bg-[color-mix(in_srgb,var(--surface-control-hover)_42%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-control)_62%,transparent)]',
  GLASS_FILTER_WEAKEN,
);

/** 图标按钮轻玻璃。 */
export const GLASS_ICON_BTN_CLASS = cn(
  'bg-[color-mix(in_srgb,#ffffff_16%,transparent)]',
  'backdrop-blur-[12px] backdrop-saturate-[150%]',
  '[-webkit-backdrop-filter:blur(12px)_saturate(1.5)]',
  'border border-[rgb(255_255_255/0.22)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.35)]',
  'dark:bg-[color-mix(in_srgb,#ffffff_8%,transparent)]',
  'motion-reduce:bg-transparent motion-reduce:shadow-none',
  GLASS_FILTER_WEAKEN,
);

/** 气泡玻璃。 */
export const GLASS_BUBBLE_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-popover)_30%,transparent)]',
  'backdrop-blur-[24px] backdrop-saturate-[170%]',
  '[-webkit-backdrop-filter:blur(24px)_saturate(1.7)]',
  GLASS_RIM,
  'rounded-[18px]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_26%,transparent)]',
  'light:bg-[color-mix(in_srgb,#ffffff_34%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-popover)_60%,transparent)]',
  GLASS_FILTER_WEAKEN,
);

/** 弹层玻璃：只铺一层，避免内外叠加后变成实心底。 */
export const GLASS_POPOVER_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-popover)_28%,transparent)]',
  'backdrop-blur-[36px] backdrop-saturate-[185%]',
  '[-webkit-backdrop-filter:blur(36px)_saturate(1.85)]',
  GLASS_RIM,
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_24%,transparent)]',
  'light:bg-[color-mix(in_srgb,#ffffff_32%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-popover)_62%,transparent)]',
  GLASS_FILTER_WEAKEN,
);

/** 输入器编辑面玻璃。 */
export const GLASS_COMPOSER_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--cp-field)_28%,transparent)]',
  'backdrop-blur-[26px] backdrop-saturate-[170%]',
  '[-webkit-backdrop-filter:blur(26px)_saturate(1.7)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.48)]',
  'dark:bg-[color-mix(in_srgb,var(--cp-field)_22%,transparent)]',
  'light:bg-[color-mix(in_srgb,#ffffff_32%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--cp-field)_58%,transparent)]',
  GLASS_FILTER_WEAKEN,
);
