/** 模型浮层、思考等级滑轨与提供商标签栏的 Tailwind v4 静态样式集合。 */
import { cpMenuButtonClass } from './composer.styles';

/** 模型浮层明暗主题变量：定义高明度滑轨、滑块阴影与分段底色。 */
export const cpModelsThemeClass = [
  '[--level-ink:#6644c5]',
  '[--level-fill:linear-gradient(100deg,#8952e2,#546cda)]',
  '[--level-track:#e9ebf1]',
  '[--level-dot:#a9aebd]',
  '[--level-highlight:rgb(255_255_255/68%)]',
  '[--level-shadow:0_1px_3px_rgb(32_26_56/13%),0_2px_7px_rgb(32_26_56/12%)]',
  '[--tab-selected:color-mix(in_srgb,var(--surface-popover)_48%,transparent)]',
  '[--tab-base:color-mix(in_srgb,var(--surface-control)_42%,transparent)]',
  'dark:[--level-ink:#c6b3ff]',
  'dark:[--level-fill:linear-gradient(100deg,#925cef,#32bedb)]',
  'dark:[--level-track:#343743]',
  'dark:[--level-dot:#81889b]',
  'dark:[--level-shadow:0_1px_4px_rgb(0_0_0/26%),0_2px_9px_rgb(0_0_0/25%)]',
  'dark:[--tab-selected:color-mix(in_srgb,var(--level-track)_72%,transparent)]',
  'dark:[--tab-base:color-mix(in_srgb,var(--surface-canvas)_36%,transparent)]',
].join(' ');

/** 模型品牌图标：Claude 星芒橙色描边。 */
export const cpSparkIconClass = 'cp-icon cp-spark flex-none w-[16px] h-[16px] align-middle [stroke:var(--cp-orange)] [stroke-width:2px]';

/** 模型品牌图标：Gemini 棱镜渐变填充。 */
export const cpStarIconClass = 'cp-icon cp-star flex-none w-[16px] h-[16px] align-middle stroke-none [fill:url(#m2PrismGrad)]';

/** 模型品牌图标：通用模型紫色。 */
export const cpModelIconClass = 'cp-icon cp-model flex-none w-[16px] h-[16px] align-middle text-prism-violet';

/** 当前模型切换入口行，首图标放大至 18px。 */
export const cpCurrentModelBtnClass = `${cpMenuButtonClass} h-[40px] flex-none text-ink text-md font-medium [&>.cp-icon:first-child]:w-[18px] [&>.cp-icon:first-child]:h-[18px]`;

/** 行内模型提供商名称省略标签。 */
export const cpProviderTagClass = 'cp-provider max-w-[38%] overflow-hidden whitespace-nowrap text-ellipsis text-xs text-[var(--cp-muted)] font-normal';

/** 思考等级与响应速度区块容器。 */
export const cpLevelSectionClass = 'cp-level mt-[6px] pt-[8px] px-[10px] pb-[3px] border-t border-hairline';

/** 无可用模型时的提示文案。 */
export const cpNoEffortClass =
  'cp-no-effort mt-[6px] pt-[8px] px-[10px] pb-[3px] border-t border-hairline text-ink-secondary text-sm only:border-0 only:m-0 only:p-[10px]';

/** 思考/速度分组标题与分段控件头部行。 */
export const cpLevelHeadClass = 'cp-level-head flex items-center justify-between gap-[8px] mb-[4px] text-ink-secondary text-sm [&>span]:flex-none';

/** 等宽分段容器（关闭/自动/手动、响应速度）。 */
export const cpSegmentsClass = 'cp-segments flex flex-1 min-w-0 gap-[2px] p-[2px] rounded-md bg-[var(--tab-base)]';

/** 等宽分段内的单个切换按钮。 */
export const cpSegmentBtnClass = [
  'flex items-center justify-center flex-1 min-h-[24px] rounded-[7px] py-px px-0 text-sm text-[var(--cp-muted)]',
  'transition-[color,background-color] duration-[100ms]',
  'not-aria-pressed:hover:text-ink not-aria-pressed:hover:bg-hover',
  'focus-visible:bg-hover focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
  'aria-pressed:text-[var(--level-ink)] aria-pressed:bg-[var(--tab-selected)] aria-pressed:[box-shadow:var(--level-shadow)] aria-pressed:font-medium',
  'aria-pressed:hover:bg-[var(--tab-selected)]',
].join(' ');

/** 固定单一等级时的提示说明。 */
export const cpOptionNoteClass = 'cp-option-note text-ink-secondary text-xs leading-[1.5] mt-[5px] mb-[2px]';

/** 复位思考等级与返回模型首页的 28x28 图标按钮。 */
export const cpMiniIconBtnClass = [
  'flex items-center justify-center w-[28px] min-h-[28px] flex-none p-0 rounded-[8px] text-ink-secondary',
  'transition-[color,background-color] duration-[100ms]',
  'hover:text-ink hover:bg-hover focus-visible:bg-hover',
  'focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
  'disabled:opacity-[0.57] disabled:bg-transparent disabled:text-ink-secondary disabled:cursor-default',
].join(' ');

/** 复位等级按钮右边缘视觉对齐修正。 */
export const cpResetEffortBtnClass = `${cpMiniIconBtnClass} -mr-[5px]`;

/** 思考等级刻度与滑轨外框；内部获焦时为滑轨渲染 2px 外轮廓。 */
export const cpScaleClass = [
  'cp-scale [--cap:12px] [--knob-size:28px] [--overhang:calc(var(--knob-size)/2_-_var(--cap))] [--stop-size:40px]',
  'relative pt-[5px] select-none',
  'has-[:focus-visible]:[&_.cp-track]:outline-2 has-[:focus-visible]:[&_.cp-track]:outline-[var(--level-ink)] has-[:focus-visible]:[&_.cp-track]:outline-offset-[3px]',
].join(' ');

/** 滑轨槽：圆心坐标 `--center` 与两端半圆几何严格对齐。 */
export const cpTrackClass = [
  'cp-track [--center:calc(var(--cap)_+_(100%_-_2_*_var(--cap))_*_var(--ratio,0))]',
  'relative h-[calc(2*var(--cap))] rounded-[var(--cap)] bg-[var(--level-track)]',
  '[box-shadow:inset_0_0_0_1px_var(--border-hairline)]',
].join(' ');

/** 滑轨渐变填充层，按 `--center` 裁切至滑块中心。 */
export const cpFillClass = [
  'cp-fill absolute inset-0 rounded-[inherit] [background:var(--level-fill)] overflow-hidden',
  '[clip-path:inset(0_calc(100%_-_var(--center))_0_0)]',
  'motion-safe:transition-[clip-path] motion-safe:duration-[120ms] motion-safe:ease-out',
].join(' ');

/** 高/极高档位流光星点层，使用全局 `@keyframes cp-flow`。 */
export const cpFillFlowClass = [
  "motion-safe:before:content-[''] motion-safe:before:absolute motion-safe:before:inset-y-0 motion-safe:before:left-0 motion-safe:before:-right-full",
  'motion-safe:before:[background-size:50%_100%] motion-safe:before:bg-repeat-x motion-safe:before:animate-[cp-flow_9s_linear_infinite] motion-safe:before:opacity-[0.44]',
  'motion-safe:before:[background-image:radial-gradient(circle_at_7%_60%,white_1.5px,transparent_2.2px),radial-gradient(circle_at_23%_32%,white_1px,transparent_1.7px),radial-gradient(circle_at_39%_52%,white_1.8px,transparent_2.5px),radial-gradient(circle_at_56%_26%,white_1.3px,transparent_2px),radial-gradient(circle_at_73%_66%,white_1px,transparent_1.7px),radial-gradient(circle_at_89%_48%,white_1.5px,transparent_2.2px)]',
  "motion-safe:after:content-[''] motion-safe:after:absolute motion-safe:after:inset-y-0 motion-safe:after:left-0 motion-safe:after:-right-full",
  'motion-safe:after:[background-size:50%_100%] motion-safe:after:bg-repeat-x motion-safe:after:animate-[cp-flow_6.12s_linear_-1.2s_infinite] motion-safe:after:opacity-[0.56]',
  'motion-safe:after:[background-image:radial-gradient(circle_at_4%_30%,white_0.8px,transparent_1.4px),radial-gradient(circle_at_18%_68%,white_1px,transparent_1.7px),radial-gradient(circle_at_35%_41%,white_0.8px,transparent_1.5px),radial-gradient(circle_at_51%_60%,white_1px,transparent_1.6px),radial-gradient(circle_at_69%_24%,white_0.8px,transparent_1.4px),radial-gradient(circle_at_82%_70%,white_1px,transparent_1.6px),radial-gradient(circle_at_95%_43%,white_0.8px,transparent_1.4px)]',
].join(' ');

/** 滑轨刻度圆点行。 */
export const cpPointsClass = 'cp-points flex items-center justify-between absolute inset-y-0 inset-x-[calc(var(--cap)_-_2.5px)]';

/** 未填充刻度圆点。 */
export const cpPointClass = 'w-[5px] h-[5px] rounded-full bg-[var(--level-dot)]';

/** 已填充刻度圆点。 */
export const cpPointFilledClass = 'filled w-[5px] h-[5px] rounded-full bg-[var(--level-highlight)]';

/** 28px 圆形白色滑块，中心精确落在 `--center`。 */
export const cpKnobClass = [
  'cp-knob absolute box-border top-1/2 left-[var(--center)] w-[var(--knob-size)] h-[var(--knob-size)]',
  '-translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--cp-white)] border border-hairline [box-shadow:var(--level-shadow)]',
  'motion-safe:transition-[left] motion-safe:duration-[120ms] motion-safe:ease-out',
].join(' ');

/** 覆盖在滑轨上的透明原生 range 控件，与滑块外延行程对齐。 */
export const cpEffortSliderClass = [
  'appearance-none absolute top-0 left-[calc(-1*var(--overhang))] w-[calc(100%_+_2*var(--overhang))] h-[34px]',
  'm-0 border-0 p-0 opacity-0 cursor-pointer touch-pan-y',
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-[var(--knob-size)] [&::-webkit-slider-thumb]:h-[32px]',
  '[&::-moz-range-thumb]:w-[var(--knob-size)] [&::-moz-range-thumb]:h-[32px] [&::-moz-range-thumb]:border-0',
].join(' ');

/** 滑轨下方档位标签行。 */
export const cpStopsClass = 'cp-stops flex items-center justify-between mt-[6px] mx-[calc(var(--cap)_-_var(--stop-size)/2)] mb-0';

/** 档位快捷点选按钮。 */
export const cpStopBtnClass = [
  'flex items-center justify-center min-h-[26px] w-[var(--stop-size)] p-0 rounded-[8px] text-[var(--cp-muted)] text-sm',
  'transition-[color,background-color] duration-[100ms]',
  'hover:bg-hover hover:text-ink focus-visible:bg-hover focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
  'aria-pressed:text-[var(--level-ink)] aria-pressed:font-medium',
].join(' ');

/** 模型列表顶部导航栏（返回键 + 提供商标签条）。 */
export const cpModelNavClass = 'cp-model-nav flex items-center gap-[5px] pt-[3px] pr-[3px] pb-[4px] pl-0';

/** 提供商水平可滚动标签组。 */
export const cpProvidersClass =
  'cp-providers flex-1 min-w-0 flex gap-[2px] p-[3px] rounded-md bg-[var(--tab-base)] overflow-x-auto [scrollbar-width:thin] overscroll-contain';

/** 单个提供商筛选标签按钮。 */
export const cpProviderTabClass = [
  'flex-[1_0_auto] w-auto min-h-[26px] max-w-[166px] block text-center overflow-hidden whitespace-nowrap text-ellipsis',
  'py-[2px] px-[9px] text-sm rounded-[7px] text-ink-secondary transition-[color,background-color] duration-[100ms]',
  'hover:text-ink hover:bg-hover focus-visible:bg-hover focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
  'aria-selected:bg-[var(--tab-selected)] aria-selected:text-ink aria-selected:shadow-ui-control aria-selected:font-medium aria-selected:hover:bg-[var(--tab-selected)]',
].join(' ');

/** 模型目录滚动列表容器。 */
export const cpModelListClass = 'cp-list min-h-0 overflow-y-auto max-h-[324px] overscroll-contain [scrollbar-width:thin]';

/** 模型目录中的单条模型选项按钮。 */
export const cpModelRowBtnClass = `${cpMenuButtonClass} min-h-[36px] aria-pressed:bg-hover`;
