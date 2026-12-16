/** 评审用只读快照。用一组带标记的行派生文件、差异和增删计数。 */
window.reviewSnapshots = (() => {
  function file(path, text, from, to, first = 1) {
    const rows = text.split('\n').map((code, i) => ({ code, line: first + i }));
    return { path, rows, from, to };
  }

  function change(path, original, start, remove, insert) {
    let oldLine = 0;
    let line = 0;
    const before = original ? original.split('\n') : [];
    const added = insert.split('\n');
    const rows = [];
    const same = code => rows.push({ code, line: ++line, oldLine: ++oldLine });
    before.slice(0, start - 1).forEach(same);
    before.slice(start - 1, start - 1 + remove).forEach(code => {
      rows.push({ code, op: '-', oldLine: ++oldLine });
    });
    added.forEach(code => rows.push({ code, op: '+', line: ++line }));
    before.slice(start - 1 + remove).forEach(same);
    return { path, rows, added: added.length, removed: remove, from: start, to: start + added.length - 1 };
  }

  const path = 'src/workspace/path.ts';
  const original = String.raw`import { basename, parse } from "node:path/win32";

/** 去掉末尾分隔符，统一工作区的匹配路径。 */
export function normalizePath(path: string) {
  return path.replace(/[\\/]+$/, "");
}

/** 根目录使用盘符，其余目录使用最后一级名称。 */
export function workspaceTitle(path: string) {
  const normalized = normalizePath(path);
  return basename(normalized) || parse(normalized).root;
}

export function sameWorkspace(a: string, b: string) {
  return normalizePath(a) === normalizePath(b);
}`;
  const edit = change(path, original, 5, 1, String.raw`  const { root } = parse(path);
  const relative = path.slice(root.length);
  const trimmed = relative.replace(/[\\/]+$/, "");
  return root + trimmed;`);
  const write = change('tests/workspace-path.test.ts', '', 1, 0, String.raw`import { describe, expect, test } from "bun:test";
import { normalizePath } from "../src/workspace/path";

describe("工作区路径", () => {
  test("保留盘符根目录", () => {
    expect(normalizePath("D:\\")).toBe("D:\\");
  });

  test("去除普通目录的末尾分隔符", () => {
    expect(normalizePath("D:\\demo\\")).toBe("D:\\demo");
  });

  test("保留共享目录的根路径", () => {
    const share = "\\\\server\\share\\";
    expect(normalizePath(share)).toBe(share);
  });

  test("不修改已规范化的路径", () => {
    expect(normalizePath("D:\\demo")).toBe("D:\\demo");
  });
});`);

  const workspace = file('docs/workspace.md', `# 工作区路径

## 路径匹配

打开工作区前统一清理目录末尾的分隔符。
普通目录和带末尾分隔符的目录对应同一个工作区。

## Windows 根目录

- 保留盘符根目录的末尾分隔符。
- 网络共享根目录同样需要保留分隔符。
- 普通子目录仅保留名称。

## 显示名称

目录使用最后一级名称，根目录使用完整的根路径。`, 7, 11);
  const manifest = file('package.json', `{
  "name": "omp-bot",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "bun test",
    "test:workspace": "bun test tests/workspace-path.test.ts"
  },
  "devDependencies": {
    "@types/bun": "^1.3.0",
    "typescript": "^5.9.0"
  }
}`, 5, 8);

  // 历史回放仅包含本次读取的片段，保留源文件的行号。
  const source = file('packages/host-core/src/cold-read.ts', String.raw`  /** 读取并按 (mtimeMs, size) 缓存提取后的纯 user/assistant 文本。 */
  private async readCachedPlainText(
    filePath: string,
    mtimeMs: number,
    size: number,
  ): Promise<string> {
    const cached = this.textCache.get(filePath);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      return cached.plainText;
    }

    const entries = await this.readTranscript(filePath);
    const plainText = entries.map((e) => e.text).join("\n");
    this.textCache.set(filePath, { mtimeMs, size, plainText });
    return plainText;
  }`, 358, 372, 357);
  const tests = file('packages/host-core/src/__tests__/cold-read.test.ts', `      const zhHits = await service.searchSessions("缓存");
      expect(zhHits).toHaveLength(1);
      expect(zhHits[0]?.matchSource).toBe("transcript");
      expect(zhHits[0]?.snippet).toContain("缓存击穿");

      const enHits = await service.searchSessions("namedpipe");
      expect(enHits).toHaveLength(1);
      expect(enHits[0]?.session.sessionId).toBe("sess-a");

      const metaHits = await service.searchSessions("支付");
      expect(metaHits).toHaveLength(1);
      expect(metaHits[0]?.matchSource).toBe("metadata");`, 79, 90, 79);
  const docs = { path: 'docs', short: 'docs/', category: '浏览了 # 个目录', result: 'workspace.md\nspecs/\nplans/', directory: true };
  const outline = { path, suffix: '的代码结构', note: '本次返回结构概览，省略了 3 段，共 5 行。',
    result: original.split('\n').filter(line => line.startsWith('export ')).join('\n') };
  const segments = { ...file(path, original, 3, 6), ranges: [[3, 6], [9, 12]] };
  const worker = { ...manifest, path: 'packages/worker/package.json', short: 'worker/package.json',
    from: 1, to: manifest.rows.length, suffix: `全文（${manifest.rows.length} 行）` };
  const desktop = { path: 'apps/desktop/package.json', short: 'desktop/package.json', suffix: '的内容',
    result: '{\n  "name": "@omp-bot/desktop",\n  "private": true\n}', note: '本次未能核对源文件行号。' };
  const web = { path: 'https://example.org', short: 'example.org', suffix: '的网页', category: '查看了 # 个网页',
    result: '示例域名\n此域名供文档举例使用。', web: true };
  return { original: file(path, original, 3, 6), workspace, manifest, edit, write, source, tests,
    docs, outline, segments, worker, desktop, web };
})();
