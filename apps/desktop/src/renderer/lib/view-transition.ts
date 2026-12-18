import { flushSync } from 'react-dom';

/** 当前文档上尚未结束的视图过渡；类型库未声明时按可选字段读取。 */
function currentViewTransition(): unknown {
  return (document as Document & { activeViewTransition?: unknown }).activeViewTransition;
}

/** 视图切换时启动短过渡；减少动态效果或环境不支持时直接更新，不延迟卸载。 */
export function withViewTransition(update: () => void): void {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    update();
    return;
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  // 上一段过渡尚未结束时直接更新，避免 Chromium 跳过过渡并写入控制台错误。
  if (currentViewTransition()) {
    update();
    return;
  }
  document.startViewTransition(() => {
    flushSync(update);
  });
}
