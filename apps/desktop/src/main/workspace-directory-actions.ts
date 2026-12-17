/** 工作区目录列表的登记、访达定位与移除，严禁删除磁盘文件。 */
import { existsSync } from 'node:fs';
import type { Preferences } from '../shared/desktop';

/** 偏好存储句柄所需的最小接口。 */
export interface PreferencesStore {
  /** 当前内存中的偏好快照。 */ current: Preferences;
  /** 合并并原子写盘偏好补丁。 */ save(patch: Partial<Preferences>): void;
}

/** 构造工作区目录操作所需的宿主依赖。 */
export interface WorkspaceDirectoryDeps {
  /** 白名单校验并规范化工作区目录路径。 */ checkedDirectory(cwd: string): string;
  /** 偏好存储句柄。 */ prefs: PreferencesStore;
  /** 在系统文件管理器中定位显示指定路径。 */ showItemInFolder(path: string): void;
  /** 检查本地路径是否存在（便于单测注入）。 */ pathExists?: (path: string) => boolean;
}

/** 将通过目录选择器添加的工作区记入偏好，并解除此前可能存在的列表隐藏。 */
export function recordPickedDirectory(cwd: string, directories: Set<string>, prefs: PreferencesStore) {
  directories.add(cwd);
  const patch: Partial<Preferences> = {};
  if (!prefs.current.workspaces.includes(cwd)) {
    patch.workspaces = [cwd, ...prefs.current.workspaces];
  }
  const hiddenProjects = prefs.current.hiddenProjects ?? [];
  if (hiddenProjects.includes(cwd)) {
    patch.hiddenProjects = hiddenProjects.filter(item => item !== cwd);
  }
  if (Object.keys(patch).length > 0) prefs.save(patch);
}

/** 创建项目目录的访达定位与安全移除操作。 */
export function createWorkspaceDirectoryActions(deps: WorkspaceDirectoryDeps) {
  const pathExists = deps.pathExists ?? existsSync;
  return {
    revealDirectory: async (cwd: string) => {
      const target = deps.checkedDirectory(cwd);
      if (!pathExists(target)) throw new Error('项目目录不存在，请检查本地路径');
      deps.showItemInFolder(target);
    },
    removeDirectory: async (cwd: string) => {
      const target = deps.checkedDirectory(cwd);
      const { workspaces, pinnedProjects = [], hiddenProjects = [], recentProject } = deps.prefs.current;
      const patch: Partial<Preferences> = {
        workspaces: workspaces.filter(item => item !== target),
        pinnedProjects: pinnedProjects.filter(item => item !== target),
        hiddenProjects: hiddenProjects.includes(target) ? hiddenProjects : [...hiddenProjects, target],
      };
      if (recentProject === target) patch.recentProject = undefined;
      deps.prefs.save(patch);
    },
  };
}
