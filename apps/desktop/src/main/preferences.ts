/** 只存工作台偏好，不改写 SDK 会话或持久化单次操作的确认。 */
import { isComputerPreferences } from '@omp-bot/protocol';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Preferences } from '../shared/desktop';

/** 在主进程串行合并小型配置，原子替换避免关窗时留下半份 JSON。 */
export function openPreferences(path: string) {
  const current: Preferences = {
    theme: 'dark', sendKey: 'enter', mode: 'steer', workspaces: [], titles: {}, pinned: [], hidden: [], unread: [],
    ...existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {},
  };
  if (!isComputerPreferences(current.computer)) delete current.computer;
  function save(patch: Partial<Preferences>) {
    writeFileSync(`${path}.tmp`, JSON.stringify({ ...current, ...patch }), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    Object.assign(current, patch);
  }
  return { current, save };
}
