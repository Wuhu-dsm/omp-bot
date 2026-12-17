/** 魔术关键词流光字形与原生输入镜像层的 Tailwind CSS 工具类集合。 */

/** 命中原词的字形裁剪色谱与流光动效样式（兼容双主题、减动效与高对比度模式）。 */
export const MAGIC_WORD = [
  '[--magic-static:var(--magic-light)]',
  '[--magic-flow:var(--magic-light-flow)]',
  'dark:[--magic-static:var(--magic-dark)]',
  'dark:[--magic-flow:var(--magic-dark-flow)]',
  '[background-image:repeating-linear-gradient(90deg,var(--magic-flow))]',
  '[background-size:200%_100%]',
  'bg-clip-text',
  'text-transparent',
  '[animation:magic-ink-flow_1.8s_linear_infinite_paused]',
  'motion-safe:data-[magic-running]:[animation-play-state:running]',
  'selection:text-ink',
  'selection:bg-selected',
  'motion-reduce:[animation-name:none]',
  'motion-reduce:[animation-play-state:paused]',
  'motion-reduce:[background-image:linear-gradient(90deg,var(--magic-static))]',
  'motion-reduce:[background-size:100%_100%]',
  'forced-colors:[animation:none]',
  'forced-colors:text-inherit',
  'forced-colors:[background:none]',
].join(' ');

/** 原生输入与字形镜像外层容器样式（包含定向输入只读色与待发队列行内弹性布局）。 */
export const MAGIC_TEXTAREA = [
  'relative min-w-0',
  '[&:has(>[data-magic-preview]:not([hidden]))>textarea]:[-webkit-text-fill-color:transparent]',
  'forced-colors:[&:has(>[data-magic-preview]:not([hidden]))>textarea]:[-webkit-text-fill-color:currentColor]',
  '[.sa-composer_&:has(>textarea:read-only)>[data-magic-preview]]:text-ink-secondary',
  '[.dk-row>&]:flex-1',
  '[.dk-row>&>textarea]:block',
  '[.dk-row>&>textarea]:w-full',
].join(' ');

/** 覆盖在原生 textarea 之上的只读字形预览层样式。 */
export const MAGIC_PREVIEW = 'absolute overflow-clip pointer-events-none select-none text-ink [&[hidden]]:hidden forced-colors:hidden';

/** 与原生 textarea 排版同步的内部镜像盒样式。 */
export const MAGIC_PREVIEW_MIRROR = 'box-border [unicode-bidi:plaintext]';
