/** 写入草稿的数字只追赶已收到的行数，不推断进度，也不延缓真实工具切换。 */
import { useLayoutEffect, useRef, useState } from 'react';

/** 小批量逐行显示，大批量最多用十二帧追上；卸载即取消。 */
export function WriteCounter({ lines }: { /** 本次调用已生成的行数。 */ lines: number }) {
  const [shown, setShown] = useState(1);
  const current = useRef(1);
  useLayoutEffect(() => {
    if (current.current === lines) return;
    if (lines < current.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(current.current = lines);
      return;
    }
    const step = Math.ceil((lines - current.current) / 12);
    function advance() {
      current.current = Math.min(lines, current.current + step);
      setShown(current.current);
      if (current.current < lines) frame = requestAnimationFrame(advance);
    }
    let frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [lines]);
  return <b className="shrink-0 font-mono font-medium text-[var(--tool-good)] tabular-nums" aria-live="off"
    title="已生成的草稿行数，实际增删以写入结果为准">+{shown}</b>;
}
