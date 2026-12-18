/** 动态背景双列单选卡与同源定帧缩略图。 */
import { cn } from '../lib/cn';

/** 2×2 动态背景预览网格容器。 */
export const BG_PICKER_GRID_CLASS = 'settings-choice bg-picker-grid grid grid-cols-2 gap-[14px] select-none max-[640px]:grid-cols-1';

/** 单选卡片外层标签容器。 */
export const BG_PICKER_LABEL_CLASS = 'relative min-w-0 cursor-pointer';

/** 隐藏的原生单选输入（与卡片通过 peer 联动）。 */
export const BG_PICKER_INPUT_CLASS = 'peer absolute inset-0 w-full h-full p-0 m-0 border-0 bg-transparent cursor-pointer opacity-0';

/** 动态背景预览卡片主体。 */
export const BG_PICKER_CARD_CLASS = cn(
  'bg-picker-card flex flex-col h-full rounded-xl border border-border-control bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] overflow-hidden',
  '[transition:background-color_0.13s,border-color_0.13s,box-shadow_0.13s]',
  'peer-[:hover:not(:checked)]:bg-hover peer-[:hover:not(:checked)]:border-[color-mix(in_srgb,var(--ink-muted)_42%,transparent)]',
  'peer-checked:border-[var(--settings-accent)]',
  'peer-checked:bg-[color-mix(in_srgb,var(--settings-accent)_9%,var(--surface-popover))]',
  'peer-checked:shadow-[0_0_0_1px_color-mix(in_srgb,var(--settings-accent)_24%,transparent)]',
  'peer-checked:[&_.settings-tick]:bg-[var(--settings-accent)] peer-checked:[&_.settings-tick]:border-transparent peer-checked:[&_.settings-tick]:text-popover',
  'peer-checked:[&_.settings-tick_svg]:opacity-100',
  'peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--settings-accent)] peer-focus-visible:outline-offset-2',
);

/** 16:9 像素画布预览区域。 */
export const BG_PICKER_THUMB_CLASS = 'bg-picker-thumb relative block aspect-video overflow-hidden border-b border-hairline bg-transparent';

/** 像素画缩略图不使用双线性插值。 */
export const BG_PICKER_IMAGE_CLASS = cn(
  'block w-full h-full object-cover',
  '[[data-bg-option=kingdom]_&]:[image-rendering:pixelated] [[data-bg-option=gameboy]_&]:[image-rendering:pixelated]',
);

/** 预览图右上角主题徽标（深暗默认，浅色主题自适应高对比度底色）。 */
export const BG_PICKER_BADGE_CLASS = cn(
  'bg-picker-badge absolute top-2 right-2 py-[2px] px-[7px] rounded-full',
  'text-[11px] font-medium tracking-[0.02em] text-[#f4f7ff] bg-[rgba(11,13,22,0.72)]',
  'border border-[rgba(255,255,255,0.16)] backdrop-blur-[8px]',
  'light:text-[#162033] light:bg-[rgba(255,255,255,0.86)] light:border-[rgba(15,23,42,0.12)]',
);

/** 卡片底部文案容器。 */
export const BG_PICKER_META_CLASS = 'bg-picker-meta flex flex-col gap-[5px] pt-[11px] px-[13px] pb-[13px]';

/** 卡片标题与勾选标记行。 */
export const BG_PICKER_HEAD_CLASS = 'bg-picker-head flex items-center gap-2 text-ink text-[length:var(--text-base)]';

/** 卡片标题文字（单行省略）。 */
export const BG_PICKER_TITLE_CLASS = 'font-medium min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 卡片简介说明文字。 */
export const BG_PICKER_DESC_CLASS = 'bg-picker-desc text-[var(--settings-note)] text-[length:var(--text-xs)] leading-[1.5]';
