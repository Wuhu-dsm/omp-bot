/** 桌面端统一棱镜渐变加载态组件：用于面板空态、行内状态条与紧致徽标。 */
import { useId } from 'react';
import { cn } from '../../lib/cn';

/** 加载态视觉尺寸与排版变体。 */
export type LoadingStateVariant = 'inline' | 'panel' | 'compact';

/** 加载态组件属性。 */
export interface LoadingStateProps {
  /** 面向用户的简体中文加载提示文案，始终保留在 DOM 中供读屏与测试匹配。 */
  label: string;
  /** 布局与尺寸变体：panel 居中留白块、inline 行内状态（默认）、compact 12px 紧致态。 */
  variant?: LoadingStateVariant;
  /** 附加到根节点的可选样式类名，用于保持宿主容器排版对齐。 */
  className?: string;
}

const ROOT_BASE_CLASS = cn(
  'omp-loading max-w-full text-ink-secondary font-sans font-[450]',
  '[--omp-loading-pink:var(--prism-pink)] [--omp-loading-violet:var(--prism-violet)] [--omp-loading-cyan:var(--prism-cyan)]',
  'light:[--omp-loading-pink:color-mix(in_srgb,var(--prism-pink)_82%,var(--ink-primary))]',
  'light:[--omp-loading-violet:color-mix(in_srgb,var(--prism-violet)_86%,var(--ink-primary))]',
  'light:[--omp-loading-cyan:color-mix(in_srgb,var(--prism-cyan)_76%,var(--ink-primary))]',
);

const ROOT_VARIANT_CLASS: Record<LoadingStateVariant, string> = {
  panel: 'omp-loading--panel flex w-full min-h-[88px] py-7 px-4 justify-center items-center gap-[10px] text-[length:var(--text-sm)] leading-[1.45]',
  inline: 'omp-loading--inline inline-flex items-center gap-[7px] text-[length:var(--text-sm)] leading-[1.45]',
  compact: 'omp-loading--compact inline-flex items-center gap-[6px] text-[length:var(--text-xs)] leading-[1.35]',
};

const RING_BASE_CLASS = cn(
  'omp-loading-ring flex-none block origin-center animate-[omp-loading-spin_1.1s_linear_infinite]',
  'dark:[filter:drop-shadow(0_0_4px_color-mix(in_srgb,var(--prism-violet)_48%,transparent))]',
  'motion-reduce:animate-none forced-colors:[filter:none]',
);

const RING_SIZE_CLASS: Record<LoadingStateVariant, string> = {
  panel: 'w-[18px] h-[18px]',
  inline: 'w-[15px] h-[15px]',
  compact: 'w-3 h-3',
};

const TRACK_CLASS = 'omp-loading-track [stroke:color-mix(in_srgb,var(--ink-faint)_30%,transparent)] forced-colors:[stroke:GrayText]';

const LABEL_CLASS = cn(
  'omp-loading-label text-ink-secondary',
  '[background-image:linear-gradient(100deg,var(--ink-secondary)_0%,var(--ink-secondary)_34%,var(--omp-loading-pink)_44%,var(--omp-loading-violet)_51%,var(--omp-loading-cyan)_58%,var(--ink-secondary)_68%,var(--ink-secondary)_100%)]',
  '[background-size:260%_100%] [background-position:100%_50%] [-webkit-background-clip:text] bg-clip-text [-webkit-text-fill-color:transparent]',
  'animate-[omp-loading-shimmer_2.1s_ease-in-out_infinite]',
  'motion-reduce:animate-none motion-reduce:[background-image:none] motion-reduce:[-webkit-background-clip:border-box] motion-reduce:bg-clip-border motion-reduce:[-webkit-text-fill-color:currentColor] motion-reduce:text-ink-secondary',
  'forced-colors:animate-none! forced-colors:[background-image:none]! forced-colors:[-webkit-background-clip:border-box]! forced-colors:bg-clip-border! forced-colors:[-webkit-text-fill-color:CanvasText]! forced-colors:text-[CanvasText]!',
);

/** 渲染带棱镜渐变旋转环与渐变扫光文字的加载状态指示器。 */
export function LoadingState({ label, variant = 'inline', className }: LoadingStateProps) {
  const rawId = useId();
  const gradientId = `omp-loading-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <span className={cn(ROOT_BASE_CLASS, ROOT_VARIANT_CLASS[variant], className)} role="status" aria-live="polite" data-loading-state={variant}>
      <svg className={cn(RING_BASE_CLASS, RING_SIZE_CLASS[variant])} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--prism-pink)" />
            <stop offset="50%" stopColor="var(--prism-violet)" />
            <stop offset="100%" stopColor="var(--prism-cyan)" />
          </linearGradient>
        </defs>
        <circle className={TRACK_CLASS} cx="10" cy="10" r="7.5" strokeWidth="2" />
        <circle
          cx="10"
          cy="10"
          r="7.5"
          stroke={`url(#${gradientId})`}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="30 20"
        />
      </svg>
      <span className={LABEL_CLASS}>{label}</span>
    </span>
  );
}
