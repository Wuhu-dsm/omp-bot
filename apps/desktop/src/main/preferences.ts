/** 只存工作台偏好，既不改写 SDK 会话，也不保存任何授权。 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Preferences } from '../shared/desktop';

/** 在主进程串行合并小型配置，原子替换避免关窗时留下半份 JSON。 */
export function openPreferences(path: string) {
  const current: Preferences = {
    theme: 'dark', sendKey: 'enter', mode: 'steer', workspaces: [], titles: {}, pinned: [], hidden: [], unread: [],
    ...existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {},
  };
  function save(patch: Partial<Preferences>) {
    Object.assign(current, patch);
    writeFileSync(`${path}.tmp`, JSON.stringify(current), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }
  return { current, save };
}
