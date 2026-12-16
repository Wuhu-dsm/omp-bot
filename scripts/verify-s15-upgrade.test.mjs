/** 不改安装目录或 Git：以内存候选复现会被生产门禁拒绝的漂移。 */
import { describe, expect, test } from 'bun:test';
import { differences, observeSelectors, patchStats, sha256 } from './verify-s15-upgrade-static.mjs';
import { assessStatic } from './verify-s15-upgrade.mjs';

const patchBlock = (file, added = 1, removed = 1) =>
  `diff --git a/${file} b/${file}\nindex 1111..2222 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,${removed} +1,${added} @@\n` +
  '-old\n'.repeat(removed) + '+new\n'.repeat(added);

describe('SDK 补丁门禁', () => {
  const approved = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`src/${i}.ts`, {}]));
  test('5 文件、增加与删除合计 99 行可纳入指纹对照，100 行不可', () => {
    const four = [0, 1, 2, 3].map(i => patchBlock(`src/${i}.ts`)).join('');
    expect(patchStats(four + patchBlock('src/4.ts', 90), approved).changed).toBe(99);
    expect(() => patchStats(four + patchBlock('src/4.ts', 91), approved)).toThrow('少于 100 行');
  });
  test('第六个文件、Rust 文件、重复块和截断分块不能通过', () => {
    const five = [0, 1, 2, 3, 4].map(i => patchBlock(`src/${i}.ts`)).join('');
    expect(() => patchStats(five + patchBlock('src/5.ts'), approved)).toThrow('1–5');
    expect(() => patchStats(patchBlock('src/new.rs'), { 'src/new.rs': {} })).toThrow('已批准');
    expect(() => patchStats(patchBlock('src/0.ts').repeat(2), approved)).toThrow('重复');
    expect(() => patchStats(patchBlock('src/0.ts', 2).replace(/\+new\n$/, ''), approved)).toThrow('未完整');
  });
  test('同一规模改写回执、安装未命中补丁均有各自的指纹差异', () => {
    const path = 'src/0.ts';
    const patch = patchBlock(path);
    const before = { patch: { ...patchStats(patch, approved), sha256: sha256(patch), installed: { [path]: sha256('new') } } };
    const second = patch.replace('+new', '+NOP');
    const after = { patch: { ...patchStats(second, approved), sha256: sha256(second), installed: { [path]: sha256('old') } } };
    expect(differences(before, after).map(row => row.path)).toEqual(['patch/installed/src/0.ts', 'patch/sha256']);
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
});
