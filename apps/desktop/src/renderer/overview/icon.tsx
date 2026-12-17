/** 概览统一图标：圆角方框内三条横线（第三条略短），用于顶栏切换与概览标题。 */
export function OverviewIcon({ size = 16 }: { /** 图标宽高像素值。 */ size?: number }) {
  return <svg viewBox="0 0 18 18" width={size} height={size} fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="2.5" width="13" height="13" rx="2.7" />
    <line x1="5.6" y1="6.3" x2="12.4" y2="6.3" />
    <line x1="5.6" y1="9.2" x2="12.4" y2="9.2" />
    <line x1="5.6" y1="12.1" x2="9.8" y2="12.1" />
  </svg>;
}
