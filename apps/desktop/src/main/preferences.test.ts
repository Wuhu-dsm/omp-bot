import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPreferences } from './preferences';

test('电脑权限在冷启动拒绝非法策略，写盘失败不撤销或扩大已确认的偏好', () => {
  const root = mkdtempSync(join(tmpdir(), 'omp-pref-'));
  const path = join(root, 'settings.json');
  try {
    expect(openPreferences(path).current.computer).toBeUndefined();
    writeFileSync(path, JSON.stringify({ computer: { enabled: true, takeover: 'auto' }, theme: 'light' }));
    const prefs = openPreferences(path);
    expect(prefs.current.computer).toBeUndefined();
    const computer = { enabled: true, takeover: 'refuse' } as const;
    prefs.save({ computer });
    expect(openPreferences(path).current).toMatchObject({ computer, theme: 'light' });
    mkdirSync(`${path}.tmp`);
    expect(() => prefs.save({ computer: { enabled: false, takeover: 'always' } })).toThrow();
    expect(prefs.current.computer).toEqual(computer);
    expect(openPreferences(path).current.computer).toEqual(computer);
  } finally { rmSync(root, { force: true, recursive: true }); }
});

test('偏好文件 JSON 损坏或字段类型非法时自动备份并回退默认值，不阻断启动', () => {
  const root = mkdtempSync(join(tmpdir(), 'omp-pref-corrupt-'));
  const path = join(root, 'preferences.json');
  try {
    writeFileSync(path, '{broken-json');
    const recovered = openPreferences(path);
    expect(recovered.current).toMatchObject({
      theme: 'dark', background: 'vice', sendKey: 'enter', mode: 'steer', workspaces: [], titles: {}, pinned: [], hidden: [], unread: [],
    });
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(root).some(name => name.startsWith('preferences.json.corrupt.'))).toBe(true);

    // 正常保存新偏好后应可重新读取
    recovered.save({ theme: 'light', background: 'hyrule', workspaces: ['D:\\work\\a'] });
    expect(openPreferences(path).current).toMatchObject({ theme: 'light', background: 'hyrule', workspaces: ['D:\\work\\a'] });

    // 非法数组/字典与非法背景字段不会导致启动崩溃，自动回退默认 GTA 6 罪恶海滨
    writeFileSync(path, JSON.stringify({ theme: 'unknown', background: 'invalid-bg', workspaces: 'bad', titles: ['bad'], pinned: [123, 'ok'] }));
    const sanitized = openPreferences(path);
    expect(sanitized.current.theme).toBe('dark');
    expect(sanitized.current.background).toBe('vice');
    expect(sanitized.current.workspaces).toEqual([]);
    expect(sanitized.current.titles).toEqual({});
    expect(sanitized.current.pinned).toEqual(['ok']);
    expect(sanitized.current.pinnedProjects).toEqual([]);
    expect(sanitized.current.projectNames).toEqual({});
    expect(sanitized.current.hiddenProjects).toEqual([]);

    // 项目置顶、自定义别名与隐藏项目可正常持久化读写
    sanitized.save({
      pinnedProjects: ['/work/a'],
      projectNames: { '/work/a': '主仓库' },
      hiddenProjects: ['/work/old'],
    });
    expect(openPreferences(path).current).toMatchObject({
      pinnedProjects: ['/work/a'],
      projectNames: { '/work/a': '主仓库' },
      hiddenProjects: ['/work/old'],
    });
  } finally { rmSync(root, { force: true, recursive: true }); }
});
