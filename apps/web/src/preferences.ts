import type { MirroredUiState } from "@omp-bot/contracts";

const prefix = "omp-bot.workbench.";

/** 读取渲染端偏好；沙箱拒绝持久化时不影响控制面。 */
export function readPreference<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(prefix + key);
    return value === null ? fallback : (JSON.parse(value) as T);
  } catch {
    return fallback;
  }
}

/** 保存外观、会话定位和普通编辑框草稿；阻塞卡输入不经过此处。 */
export function writePreference(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(prefix + key, JSON.stringify(value));
  } catch {
    // 宿主不提供 Web Storage 时仍使用当前渲染进程内的状态。
  }
}

/** 读取某个会话独占的编辑器镜像。 */
export function readMirror(id: string): MirroredUiState {
  return readPreference(`editor.${id}`, { editorText: "", toolsExpanded: false, revision: 0 });
}

/** 保存某个会话独占的编辑器镜像。 */
export function saveMirror(id: string, mirror: MirroredUiState): void {
  writePreference(`editor.${id}`, mirror);
}
