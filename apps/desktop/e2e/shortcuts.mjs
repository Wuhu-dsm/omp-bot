/** 以真实离屏宿主独立推导期望，不读取渲染端的文案或平台判断。 */
export const mac = process.platform === 'darwin';
export const primaryName = key => mac ? `⌘${key}` : `Ctrl+${key}`;
export const firstMessage = mac ? 'Meta+ArrowUp' : 'Control+Home';
export const lastMessage = mac ? 'Meta+ArrowDown' : 'Control+End';
