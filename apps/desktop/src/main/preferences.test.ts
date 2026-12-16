import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
