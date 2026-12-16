/** 所有词形共用一个可见性观察器；离屏和窗口隐藏时原位停相。 */
let observer: IntersectionObserver | undefined;
const visibility = new Map<Element, boolean>();

function onVisibilityChange() {
  for (const [word, visible] of visibility) {
    if (visible) word.toggleAttribute('data-magic-running', !document.hidden);
  }
}

/** 链接到真实字形范围，已被输入框滚动裁剪的词也不继续跑动画。 */
export function watchMagicWord(word: HTMLSpanElement | null) {
  if (!word) return;
  if (!observer) {
    observer = new IntersectionObserver(entries => {
      for (const { target, intersectionRect: { width, height } } of entries) {
        if (!visibility.has(target)) continue;
        const visible = width > 0 && height > 0;
        visibility.set(target, visible);
        target.toggleAttribute('data-magic-running', visible && !document.hidden);
      }
    });
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  visibility.set(word, false);
  observer.observe(word);
  return () => {
    observer!.unobserve(word);
    visibility.delete(word);
    word.removeAttribute('data-magic-running');
    if (!visibility.size) {
      observer!.disconnect();
      observer = undefined;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}
