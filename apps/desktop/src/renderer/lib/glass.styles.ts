/** 玻璃感原型共用 Tailwind CSS v4 工具类：半透明填充、磨砂模糊与内高光；减少动态时改用更实的表面。 */
import { cn } from './cn';

/** 减少动态时减弱模糊与饱和，避免强磨砂在辅助模式下过重。 */
const GLASS_FILTER_WEAKEN = cn(
  'motion-reduce:backdrop-blur-[6px] motion-reduce:backdrop-saturate-[108%]',
  'motion-reduce:[-webkit-backdrop-filter:blur(6px)_saturate(1.08)]',
);

/** 壳层玻璃：侧栏、顶栏、状态栏共用。 */
export const GLASS_CHROME_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-chrome)_58%,transparent)]',
  'backdrop-blur-[22px] backdrop-saturate-[155%]',
  '[-webkit-backdrop-filter:blur(22px)_saturate(1.55)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.22),inset_0_-1px_0_rgb(255_255_255/0.04)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-chrome)_52%,transparent)]',
  'dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.14),inset_0_-1px_0_rgb(0_0_0/0.28)]',
  'light:bg-[color-mix(in_srgb,var(--surface-chrome)_62%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-chrome)_88%,transparent)]',
  'motion-reduce:shadow-none',
  GLASS_FILTER_WEAKEN,
);

/** 主面板玻璃：欢迎舞台与对话阅读层。 */
export const GLASS_PANEL_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-canvas)_46%,transparent)]',
  'backdrop-blur-[18px] backdrop-saturate-[140%]',
  '[-webkit-backdrop-filter:blur(18px)_saturate(1.4)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.16)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-canvas)_42%,transparent)]',
  'light:bg-[color-mix(in_srgb,var(--surface-canvas)_50%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-canvas)_86%,transparent)]',
  'motion-reduce:shadow-none',
  GLASS_FILTER_WEAKEN,
);

/** 对话阅读遮光层的玻璃模糊，挂在既有 before 伪元素上。 */
export const GLASS_READING_CLASS = cn(
  'before:backdrop-blur-[16px] before:backdrop-saturate-[135%]',
  'before:[-webkit-backdrop-filter:blur(16px)_saturate(1.35)]',
  'motion-reduce:before:backdrop-blur-[5px] motion-reduce:before:backdrop-saturate-[108%]',
  'motion-reduce:before:[-webkit-backdrop-filter:blur(5px)_saturate(1.08)]',
);

/** 右侧抽屉玻璃。 */
export const GLASS_DRAWER_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-canvas)_56%,transparent)]',
  'backdrop-blur-[20px] backdrop-saturate-[148%]',
  '[-webkit-backdrop-filter:blur(20px)_saturate(1.48)]',
  'shadow-[inset_1px_0_0_rgb(255_255_255/0.16)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-canvas)_50%,transparent)]',
  'light:bg-[color-mix(in_srgb,var(--surface-canvas)_60%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-canvas)_90%,transparent)]',
  'motion-reduce:shadow-none',
  GLASS_FILTER_WEAKEN,
);

/** 按钮玻璃：半透明控制面与细高光，不改按下反馈。 */
export const GLASS_CONTROL_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-control)_64%,transparent)]',
  'backdrop-blur-[14px] backdrop-saturate-[140%]',
  '[-webkit-backdrop-filter:blur(14px)_saturate(1.4)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.28),var(--shadow-control)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-control)_58%,transparent)]',
  'light:bg-[color-mix(in_srgb,var(--surface-control)_70%,transparent)]',
  'hover:bg-[color-mix(in_srgb,var(--surface-control-hover)_72%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-control)_92%,transparent)]',
  'motion-reduce:shadow-ui-control',
  GLASS_FILTER_WEAKEN,
);

/** 图标按钮的轻玻璃底，悬停仍走既有 hover 填充。 */
export const GLASS_ICON_BTN_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-control)_28%,transparent)]',
  'backdrop-blur-[10px] backdrop-saturate-[130%]',
  '[-webkit-backdrop-filter:blur(10px)_saturate(1.3)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]',
  'motion-reduce:bg-transparent motion-reduce:shadow-none',
  GLASS_FILTER_WEAKEN,
);

/** 气泡玻璃：会话悬停卡与用户提问气泡。 */
export const GLASS_BUBBLE_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-popover)_62%,transparent)]',
  'backdrop-blur-[20px] backdrop-saturate-[150%]',
  '[-webkit-backdrop-filter:blur(20px)_saturate(1.5)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.26),var(--shadow-popover)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_56%,transparent)]',
  'light:bg-[color-mix(in_srgb,var(--surface-popover)_68%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-popover)_92%,transparent)]',
  'motion-reduce:shadow-ui-popover',
  GLASS_FILTER_WEAKEN,
);

/** 弹层玻璃：菜单、对话框、搜索与设置面板。 */
export const GLASS_POPOVER_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--surface-popover)_66%,transparent)]',
  'backdrop-blur-[24px] backdrop-saturate-[160%]',
  '[-webkit-backdrop-filter:blur(24px)_saturate(1.6)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.24),var(--shadow-popover)]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_58%,transparent)]',
  'light:bg-[color-mix(in_srgb,var(--surface-popover)_70%,transparent)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--surface-popover)_94%,transparent)]',
  'motion-reduce:shadow-ui-popover',
  GLASS_FILTER_WEAKEN,
);

/** 输入器编辑面玻璃。 */
export const GLASS_COMPOSER_CLASS = cn(
  'bg-[color-mix(in_srgb,var(--cp-field)_60%,transparent)]',
  'backdrop-blur-[18px] backdrop-saturate-[145%]',
  '[-webkit-backdrop-filter:blur(18px)_saturate(1.45)]',
  'shadow-[inset_0_1px_0_rgb(255_255_255/0.2)]',
  'motion-reduce:bg-[color-mix(in_srgb,var(--cp-field)_90%,transparent)]',
  'motion-reduce:shadow-none',
  GLASS_FILTER_WEAKEN,
);
