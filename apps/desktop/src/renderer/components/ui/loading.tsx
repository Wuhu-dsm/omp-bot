/** 桌面端统一棱镜渐变加载态组件：用于面板空态、行内状态条与紧致徽标。 */
import { useId } from 'react';
import './loading.css';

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

/** 渲染带棱镜渐变旋转环与渐变扫光文字的加载状态指示器。 */
export function LoadingState({ label, variant = 'inline', className }: LoadingStateProps) {
  const rawId = useId();
  const gradientId = `omp-loading-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const rootClass = className ? `omp-loading omp-loading--${variant} ${className}` : `omp-loading omp-loading--${variant}`;

  return (
    <span className={rootClass} role="status" aria-live="polite" data-loading-state={variant}>
      <svg className="omp-loading-ring" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--prism-pink)" />
            <stop offset="50%" stopColor="var(--prism-violet)" />
            <stop offset="100%" stopColor="var(--prism-cyan)" />
          </linearGradient>
        </defs>
        <circle className="omp-loading-track" cx="10" cy="10" r="7.5" strokeWidth="2" />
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
      <span className="omp-loading-label">{label}</span>
    </span>
  );
}
