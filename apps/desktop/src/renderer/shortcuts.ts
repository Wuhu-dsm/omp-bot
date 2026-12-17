/** 只从浏览器识别平台，不把宿主依赖引入渲染层。 */
export const isMac = globalThis.navigator?.platform.startsWith('Mac') ?? false;

/** 返回当前平台的主修饰键和按键文案。 */
export function primaryShortcut(key: string): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}
