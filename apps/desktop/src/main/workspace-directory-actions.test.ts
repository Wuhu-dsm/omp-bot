import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openPreferences, sanitizePreferencesPatch } from './preferences';
import { createWorkspaceDirectoryActions, recordPickedDirectory } from './workspace-directory-actions';

describe('workspace-directory-actions', () => {
  test('revealDirectory 仅允许已登记且存在的目录，并拒绝越权路径与缺失路径', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omp-dir-reveal-'));
    const validDir = join(root, 'repo-a');
    const missingDir = join(root, 'repo-missing');
    const outsideDir = join(root, 'repo-outside');
    mkdirSync(validDir);
    mkdirSync(outsideDir);
    const revealed: string[] = [];
    const allowed = new Set([resolve(validDir), resolve(missingDir)]);
    const checkedDirectory = (cwd: string) => {
      const target = resolve(cwd);
      if (!allowed.has(target)) throw new Error('请先添加该工作区');
      return target;
    };
    const prefs = openPreferences(join(root, 'prefs.json'));
    const actions = createWorkspaceDirectoryActions({
      checkedDirectory,
      prefs,
      showItemInFolder: path => revealed.push(path),
    });

    try {
      await actions.revealDirectory(validDir);
      expect(revealed).toEqual([resolve(validDir)]);

      await expect(actions.revealDirectory(outsideDir)).rejects.toThrow('请先添加该工作区');
      await expect(actions.revealDirectory(missingDir)).rejects.toThrow('项目目录不存在');
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test('removeDirectory 仅移除工作区关联与置顶配置，绝不删除磁盘文件，且可重新添加恢复', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omp-dir-remove-'));
    const repoDir = join(root, 'my-project');
    const markerFile = join(repoDir, 'README.md');
    mkdirSync(repoDir);
    writeFileSync(markerFile, '# keep me');
    const resolvedRepo = resolve(repoDir);
    const directories = new Set([resolvedRepo]);
    const checkedDirectory = (cwd: string) => {
      const target = resolve(cwd);
      if (!directories.has(target)) throw new Error('请先添加该工作区');
      return target;
    };
    const prefsPath = join(root, 'prefs.json');
    const prefs = openPreferences(prefsPath);
    prefs.save({
      workspaces: [resolvedRepo],
      pinnedProjects: [resolvedRepo],
      recentProject: resolvedRepo,
    });
    const actions = createWorkspaceDirectoryActions({
      checkedDirectory,
      prefs,
      showItemInFolder: () => {},
    });

    try {
      await actions.removeDirectory(repoDir);
      // 磁盘目录与文件必须完好无损
      expect(existsSync(repoDir)).toBe(true);
      expect(existsSync(markerFile)).toBe(true);
      // 偏好持久化移除关联并记录隐藏列表防止重启复活
      const persisted = openPreferences(prefsPath).current;
      expect(persisted.workspaces).toEqual([]);
      expect(persisted.pinnedProjects).toEqual([]);
      expect(persisted.hiddenProjects).toEqual([resolvedRepo]);
      expect(persisted.recentProject).toBeUndefined();

      // 重新选择同一目录后应解除隐藏并恢复到 workspaces
      recordPickedDirectory(resolvedRepo, directories, prefs);
      const restored = openPreferences(prefsPath).current;
      expect(restored.workspaces).toEqual([resolvedRepo]);
      expect(restored.hiddenProjects).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test('sanitizePreferencesPatch 校验 pinnedProjects 和 projectNames 白名单并清洗空白别名', () => {
    const allowed = new Set(['/repo/a', '/repo/b']);
    const checked = (cwd: string) => {
      if (!allowed.has(cwd)) throw new Error('请先添加该工作区');
      return cwd;
    };
    const clean = sanitizePreferencesPatch({
      pinnedProjects: ['/repo/a', '/repo/a', '/repo/b'],
      projectNames: { '/repo/a': '  核心服务  ', '/repo/b': '   ' },
    }, checked);
    expect(clean).toEqual({
      pinnedProjects: ['/repo/a', '/repo/b'],
      projectNames: { '/repo/a': '核心服务' },
    });

    expect(() => sanitizePreferencesPatch({ pinnedProjects: ['/outside'] }, checked)).toThrow('请先添加该工作区');
    expect(() => sanitizePreferencesPatch({ projectNames: { '/outside': '恶意别名' } }, checked)).toThrow('请先添加该工作区');
  });
});
