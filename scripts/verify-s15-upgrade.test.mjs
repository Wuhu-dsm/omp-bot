/** 静态核对实际安装，并以内存候选复现生产门禁拒绝的漂移。 */
import { describe, expect, test } from 'bun:test';
import { differences, observeSelectors, observeStatic, patchStats, sha256 } from './verify-s15-upgrade-static.mjs';
import { assessStatic, expectedRuntime } from './verify-s15-upgrade.mjs';

const patchBlock = (file, added = 1, removed = 1) =>
  `diff --git a/${file} b/${file}\nindex 1111..2222 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,${removed} +1,${added} @@\n` +
  '-old\n'.repeat(removed) + '+new\n'.repeat(added);

const addedBlock = file =>
  `diff --git a/${file} b/${file}\nnew file mode 100644\nindex 0000000..2222\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+new\n`;

describe('SDK 补丁门禁', () => {
  const approved = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/${i}.ts`, { kind: 'modified' }]));
  test('已审核文件无数量门槛，但增删合计 599 行放行、600 行阻断', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => patchBlock(`src/${i}.ts`)).join('');
    expect(patchStats(eleven + patchBlock('src/11.ts', 576), approved).changed).toBe(599);
    expect(() => patchStats(eleven + patchBlock('src/11.ts', 577), approved)).toThrow('少于 600 行');
  });
  test('只允许名单明确登记的新建 TS 和对应类型，不能把修改许可用来新建', () => {
    const source = 'src/task/host-policy.ts';
    const declaration = 'dist/types/task/host-policy.d.ts';
    const paths = { [source]: { kind: 'added' }, [declaration]: { kind: 'added' } };
    const { files } = patchStats(addedBlock(source) + addedBlock(declaration), paths);
    for (const path of [source, declaration]) {
      expect(files[path]).toMatchObject({ kind: 'added', added: 1, removed: 0 });
      expect(() => patchStats(addedBlock(path), {})).toThrow(path);
      expect(() => patchStats(addedBlock(path), { [path]: { kind: 'modified' } })).toThrow(path);
    }
  });
  test('未知 TS、Rust、无关 Markdown、重复块、换名和截断不能通过', () => {
    expect(() => patchStats(patchBlock('src/unknown.ts'), approved)).toThrow('src/unknown.ts');
    for (const path of ['src/new.rs', 'src/unrelated.md']) {
      expect(() => patchStats(patchBlock(path), { [path]: { kind: 'modified' } })).toThrow('已批准');
    }
    expect(() => patchStats(patchBlock('src/0.ts').repeat(2), approved)).toThrow('重复');
    expect(() => patchStats(patchBlock('src/0.ts').replaceAll('b/src/0.ts', 'b/src/1.ts'), approved)).toThrow('更换路径');
    expect(() => patchStats(patchBlock('src/0.ts', 2).replace(/\+new\n$/, ''), approved)).toThrow('未完整');
  });
  test('同一规模的正文改写和安装未命中都能按文件定位', () => {
    const path = 'src/0.ts';
    const patch = patchBlock(path);
    const facts = (diff, installed) => {
      const stats = patchStats(diff, approved);
      stats.files[path].sha256 = sha256(installed);
      return { patch: { ...stats, sha256: sha256(diff) } };
    };
    expect(differences(facts(patch, 'new'), facts(patch.replace('+new', '+NOP'), 'old')).map(row => row.path))
      .toEqual(['patch/files/src/0.ts/diffSha256', 'patch/files/src/0.ts/sha256', 'patch/sha256']);
  });
  test('真实锁定版补丁、实际安装和入口符合逐路径静态清单，改版本则阻断', async () => {
    const expected = await Bun.file(new URL('./verify-s15-upgrade.allowlist.json', import.meta.url)).json();
    const actual = await observeStatic(expected.static);
    expect(assessStatic(expected, actual)).toEqual([]);
    const drifted = expected.static.installedVersion === '19.7.0' ? '19.8.0' : '19.7.0';
    expect(assessStatic(expected, { ...actual, installedVersion: drifted })).toContainEqual({
      path: 'static/installedVersion', change: 'modified', expected: expected.static.installedVersion, actual: drifted,
    });
  });
});

describe('SDK 入口与供应商契约漂移', () => {
  const cli = 'const WORKER = "__omp_worker_a"; if (arg === WORKER) await import("./a");';
  const host = 'const workerEntries = new Map([["__omp_worker_a", () => import("./a")]]); '
    + 'const excludedWorkerEntries = new Set([]); function maybeDispatchInternalWorker() {}';
  test('发现新增 CLI 入口、丢失原生分支和同名桌面路由替换', () => {
    const before = observeSelectors(cli, host, []);
    const after = observeSelectors(cli + 'if (arg === "__omp_worker_b") await import("./b");', host.replace('./a', './b'), []);
    expect(differences(before, after).map(row => [row.path, row.change])).toEqual([
      ['desktop/__omp_worker_a/route', 'modified'], ['native/__omp_worker_b', 'added'],
    ]);
    expect(() => observeSelectors('', host, ['const A = "__omp_worker_a";'])).toThrow('缺少 CLI 派发');
    expect(() => observeSelectors('function runWorkerEntrypoint(arg: string) { if (arg === NEW_IMPORT) boot(); }', host, []))
      .toThrow('无法分类');
  });
  test('只有指纹更新、没有正式处置的选择器仍被门禁拒绝', () => {
    const selectors = observeSelectors(cli, host, []);
    expect(assessStatic({ static: { selectors }, selectorDisposition: {} }, { selectors })).toEqual([{
      path: 'selectorDisposition/__omp_worker_a', change: 'unclassified', expected: null,
      actual: { native: true, status: 'dispatched' },
    }]);
    expect(assessStatic({ static: { selectors }, selectorDisposition: { __omp_worker_a: 'excluded' } }, { selectors }))
      .toContainEqual({ path: 'selectorDisposition/__omp_worker_a', change: 'unclassified', expected: 'excluded',
        actual: { native: true, status: 'dispatched' } });
  });
  test('同名换源、顶层变挂载、扩展出现、设置变更、版本和线协议变化都必须阻断', () => {
    const approved = { version: '19.6.1', catalog: { read: { source: 'builtin', surface: 'top_level' }, old: {} },
      settings: { 'wait.idleTimeout': 60000 }, preludes: {}, wire: { read: { hash: 'approved' } } };
    const drift = { version: '19.7.0', catalog: { read: { source: 'explicit', surface: 'bash_mounted' }, new: {} },
      settings: { 'wait.idleTimeout': 30000 }, preludes: { computer: {} }, wire: { read: { hash: 'new' } } };
    expect(differences(approved, drift).map(({ path, change }) => [path, change])).toEqual([
      ['catalog/new', 'added'], ['catalog/old', 'removed'], ['catalog/read/source', 'modified'],
      ['catalog/read/surface', 'modified'], ['preludes/computer', 'added'], ['settings/wait.idleTimeout', 'modified'],
      ['version', 'modified'], ['wire/read/hash', 'modified'],
    ]);
  });
  test('平台运行时覆盖只允许覆写既有标量字段且保留 Windows 基线', async () => {
    const expected = await Bun.file(new URL('./verify-s15-upgrade.allowlist.json', import.meta.url)).json();
    expect(expectedRuntime(expected, 'win32').wire.declarations.bash.descriptionSha256)
      .toBe(expected.runtime.wire.declarations.bash.descriptionSha256);
    expect(expectedRuntime(expected, 'darwin').wire.declarations.bash.descriptionSha256)
      .toBe('4d0136379f9720dd6dd7743ee80d8c4fb1f98fb02cd86968b99378cd8df8dcf3');
    expect(expectedRuntime(expected, 'darwin').wire.declarations.read)
      .toEqual(expected.runtime.wire.declarations.read);
    expect(() => expectedRuntime({ ...expected, platformOverrides: { darwin: { unknown: true } } }, 'darwin'))
      .toThrow('不得新增字段');
    expect(() => expectedRuntime({ ...expected, platformOverrides: { darwin: { wire: 'bad' } } }, 'darwin'))
      .toThrow('类型不匹配');
  });
});
