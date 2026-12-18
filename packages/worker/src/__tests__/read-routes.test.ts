/** 以锁定版 OMP（19.7.1）的实际 details 形状验证结果分类与目标脱敏。 */
import { describe, expect, it } from 'bun:test';
import { classifyRead, cleanReadText, readRequest } from '../adapter/read-routes';

type ReadToolDetails = NonNullable<Parameters<typeof classifyRead>[1]>;

const sanitize = (s: string) => s.replaceAll('generic-secret', '[REDACTED]');
const result = (path: string | undefined, details: ReadToolDetails, hasImage = false, hasText = true) =>
  classifyRead(path, details, hasImage, hasText, false, sanitize);
const physical = (value: string) => ({ meta: { source: { type: 'path' as const, value } }, resolvedPath: value });
const shown = { displayContent: { startLine: 1, text: '内容', lineNumbers: [1] } };

describe('Read 来源身份', () => {
  it('保留内建协议、远程端口及不透明资源，不展示底层路径和查询', () => {
    for (const source of [
      'skill', 'memory', 'agent', 'local', 'vault', 'attachment', 'rule', 'history', 'session', 'cfg',
      'security', 'git', 'omp', 'help', 'conflict', 'proc', 'ssh', 'issue', 'pr', 'mr', 'mcp',
    ]) {
      const target = `${source}://example/item`;
      const path = `${target}?credential=private-query#private-fragment`;
      expect(readRequest(path, sanitize)).toMatchObject({ source, target });
      expect(result(path, { resolvedPath: '/temp/private-mirror', meta: { source: { type: 'internal', value: path } } }))
        .toMatchObject({ source, target, result: 'resource' });
    }
    expect(readRequest('ssh://person:password@host:2222', sanitize)).toEqual({ source: 'ssh', target: 'ssh://host:2222' });
    expect(readRequest('SSH://person:password@[2001:db8::1]:2222/docs/示例.txt:raw:4-6?token=private', sanitize))
      .toEqual({ source: 'ssh', target: 'SSH://[2001:db8::1]:2222/docs/示例.txt', selector: 'raw:4-6' });
    expect(readRequest('skill://plugin:name/docs.md:3-7', sanitize))
      .toEqual({ source: 'skill', target: 'skill://plugin:name/docs.md', selector: '3-7' });
    expect(readRequest('attachment://abc:3-7', sanitize)).toEqual({ source: 'attachment', target: 'attachment://abc:3-7' });
    expect(readRequest('mcp://urn:doc:2', sanitize)).toEqual({ source: 'mcp', target: 'mcp://urn:doc:2' });
    expect(readRequest('mcp://https%3A%2F%2Fuser%3Apw%40server/path?session=secret', sanitize))
      .toEqual({ source: 'mcp', target: 'mcp://https://server/path' });
    expect(readRequest('urn:namespace:2?opaque=private', sanitize)).toEqual({ source: 'resource', target: 'urn:namespace:2' });
    expect(result('custom:opaque:2', { meta: { source: { type: 'internal', value: 'custom:opaque:2' } } }))
      .toMatchObject({ source: 'resource', target: 'custom:opaque:2', result: 'resource' });
    expect(readRequest('extension://service/view:5', sanitize))
      .toEqual({ source: 'resource', target: 'extension://service/view:5' });
    expect(readRequest('git://show/feature/demo:docs/readme.md:7-9?credential=private', sanitize))
      .toEqual({ source: 'git', target: 'git://show/feature/demo:docs/readme.md', selector: '7-9' });
  });

  it('核对带盘符、带冒号、文件 URI 和后缀补全，不把字面名称剥成选择器', () => {
    expect(readRequest('https://host:8080', sanitize)).toEqual({ source: 'web', target: 'https://host:8080' });
    const title = String.raw`C:\project\name.txt:7`;
    expect(result(title, { ...physical(title), ...shown })).toEqual({ source: 'file', target: title, result: 'text' });
    const actual = String.raw`C:\project\name.txt`;
    expect(result('C:/project/name.txt:raw:2-4,18-20', { ...physical(actual), ...shown, raw: true }))
      .toMatchObject({ target: actual, selector: '2-4,18-20:raw', result: 'text' });
    expect(result('file:///C:/project/name.txt:7', { ...physical(actual), ...shown }))
      .toMatchObject({ source: 'file', target: actual, selector: '7' });
    expect(result('name.txt:7', { ...physical('/work/sub/name.txt'), suffixResolution: { from: 'name.txt', to: 'sub/name.txt' }, ...shown }))
      .toMatchObject({ target: '/work/sub/name.txt', selector: '7' });
    expect(result('report:phase:2', { ...physical('/work/report:phase:2'), ...shown }))
      .toEqual({ source: 'file', target: '/work/report:phase:2', result: 'text' });
    expect(result('some#notes.txt', { ...physical('/work/some#notes.txt'), ...shown }).target).toBe('/work/some#notes.txt');
    expect(result('local:/items.json?q=private', { ...physical('/temp/other'),
      meta: { source: { type: 'internal', value: 'local://items.json?q=private' } } }))
      .toMatchObject({ source: 'local', target: 'local://items.json', result: 'filter' });
    // 19.7.1 #23187：git://show 与可定位内部协议同样支持 ?q= JSON 选择器；非 show 或含私有查询键不误判。
    expect(result('git://show/HEAD:package.json?q=.version', {
      meta: { source: { type: 'internal', value: 'git://show/HEAD:package.json?q=.version' } },
    })).toMatchObject({ source: 'git', target: 'git://show/HEAD:package.json', result: 'filter' });
    expect(result('skill://demo/data.json?q=.name', {
      meta: { source: { type: 'internal', value: 'skill://demo/data.json?q=.name' } },
    })).toMatchObject({ source: 'skill', target: 'skill://demo/data.json', result: 'filter' });
    expect(result('git://log?q=foo', {
      meta: { source: { type: 'internal', value: 'git://log?q=foo' } },
    })).toMatchObject({ source: 'git', target: 'git://log', result: 'resource' });
    expect(result('git://show/HEAD:package.json?q=.version&other=1', {
      meta: { source: { type: 'internal', value: 'git://show/HEAD:package.json?q=.version&other=1' } },
    })).toMatchObject({ source: 'git', target: 'git://show/HEAD:package.json', result: 'resource' });
  });
});

describe('Read 返回证据', () => {
  it('分别记录目录、普通文本、结构折叠、空白、截断和越界', () => {
    expect(result('docs:-5', { ...physical('/work/docs'), isDirectory: true }))
      .toMatchObject({ source: 'directory', target: '/work/docs', selector: '-5', result: 'directory' });
    expect(result('.', { ...physical('/work/project'), isDirectory: true }))
      .toMatchObject({ target: '/work/project', result: 'directory' });
    expect(result('code.ts', { ...physical('/work/code.ts'), ...shown, summary: { lines: 4, elidedSpans: 2, elidedLines: 10 } }))
      .toMatchObject({ result: 'code', elidedSpans: 2, elidedLines: 10 });
    expect(result('notes.md', { ...physical('/work/notes.md'), summary: { lines: 1, elidedSpans: 1, elidedLines: 3 } }).result).toBe('structure');
    expect(result('log.txt', { ...physical('/work/log.txt'), ...shown, fileSize: 512_000 }).result).toBe('text');
    expect(result('log.txt', { ...physical('/work/log.txt'), ...shown, truncation: { truncated: true } } as ReadToolDetails))
      .toMatchObject({ result: 'partial', truncated: true });
    expect(result('log.txt', { ...physical('/work/log.txt'), fileSize: 0, displayContent: { text: '', startLine: 1 } }, false, false).result).toBe('empty');
    expect(result('log.txt:99', { resolvedPath: '/work/log.txt' }).result).toBe('notice');
    expect(result('log.txt', {}, false, false).result).toBe('none');
    expect(result('code.ts:conflicts', { ...physical('/work/code.ts'), conflictCount: 0 }))
      .toMatchObject({ result: 'conflicts', conflicts: 0 });
    expect(result('code.ts:5,9:raw', { ...physical('/work/code.ts'), raw: true, totalLines: 10 }))
      .toEqual({ source: 'file', target: '/work/code.ts', selector: '5,9:raw', result: 'unknown' });
    expect(result('code.ts', { ...physical('/work/code.ts'), ...shown, conflictCount: 1 }))
      .toMatchObject({ result: 'text', conflicts: 1 });
  });

  it('使用 URL 渲染方式、MIME 和实际媒体块，不把 HTTP 提示当正文', () => {
    const html = { kind: 'url', url: 'https://site.org:123/a?secret=foo', finalUrl: 'https://new.org/t?signed=b', contentType: 'text/html; charset=UTF-8' } as const;
    expect(result('https://site.org:123/a:raw', { ...html, method: 'raw', raw: true }))
      .toMatchObject({ result: 'html', target: 'https://site.org:123/a' });
    expect(result('www.site.org/a', { ...html, method: 'local' }).result).toBe('page');
    expect(result('www.site.org/a:59', { ...html, url: 'https://www.site.org/a:59', method: 'local' }).target)
      .toBe('https://www.site.org/a:59');
    expect(result('https://site.org/thing.pdf:raw', { ...html, contentType: 'application/pdf', method: 'binary', raw: true }).result).toBe('metadata');
    for (const [method, expected] of [['blocked', 'notice'], ['failed', 'notice'], ['no-content', 'none'],
      ['sqlite', 'tables'], ['notebook', 'cells'], ['markit', 'document'], ['image-too-large', 'imageInfo'], ['image-invalid', 'notice']] as const) {
      expect(result('https://site.org/download', { ...html, method }).result).toBe(expected);
    }
    const archive = 'https://site.org/bundle.zip:pkg/main.py';
    expect(result(archive, { ...html, url: archive, method: 'archive', contentType: 'text/plain' }))
      .toMatchObject({ source: 'web', target: 'https://site.org/bundle.zip', member: 'pkg/main.py', result: 'member' });
  });

  it('归档、数据库、提取文档、笔记本和分析不按后缀伪造成功', () => {
    expect(result('bundle.zip:sub/main.ts:7', { ...physical('/work/bundle.zip'), ...shown }))
      .toMatchObject({ source: 'archive', target: '/work/bundle.zip', result: 'member', member: 'sub/main.ts', selector: '7' });
    expect(result('bundle.zip:sub', { ...physical('/work/bundle.zip'), isDirectory: true }))
      .toMatchObject({ source: 'archive', result: 'archive', member: 'sub' });
    expect(result('bundle.zip', { ...physical('/work/bundle.zip'), isDirectory: true })).toMatchObject({ source: 'directory' });
    expect(result('bundle.zip:member', { ...physical('/work/bundle.zip:member'), ...shown, fileSize: 8 })).toMatchObject({ source: 'file', result: 'text' });
    expect(result('History:users:key-to-hide', physical('/work/History')))
      .toEqual({ source: 'database', target: '/work/History', result: 'query', table: 'users' });
    expect(result('History', { ...physical('/work/History'), meta: { ...physical('/work/History').meta, limits: { resultLimit: { reached: 500 } } } }))
      .toMatchObject({ source: 'database', result: 'tables' });
    expect(result('data?q=.someField', physical('/work/data'))).toMatchObject({ result: 'filter', target: '/work/data' });
    expect(result('History?q=SELECT+title+FROM+urls', physical('/work/History')))
      .toEqual({ source: 'database', result: 'query', target: '/work/History' });
    expect(result('data?q=select%20(.someField)', physical('/work/data')).result).toBe('filter');
    expect(result('data?q=.left+.right?', physical('/work/data')))
      .toEqual({ source: 'file', result: 'filter', target: '/work/data' });
    expect(result('data?q=password.txt', { ...physical('/work/data?q=password.txt'), ...shown, fileSize: 9 }))
      .toMatchObject({ source: 'file', result: 'text', target: '/work/data' });
    expect(result('doc.pdf', { ...physical('/work/doc.pdf'), fileSize: 80 }).result).toBe('unknown');
    expect(result('doc.pdf', { ...physical('/work/doc.pdf'), ...shown }).result).toBe('document');
    expect(result('notes.ipynb', { ...physical('/work/notes.ipynb'), ...shown }).result).toBe('cells');
    expect(result('notes.ipynb:raw', { ...physical('/work/notes.ipynb'), ...shown, raw: true, fileSize: 80 }).result).toBe('json');
    expect(result('sample.cpuprofile', physical('/work/sample.cpuprofile')).result).toBe('unknown');
    expect(result('prog:entry:asm', { ...physical('/work/prog'), ...shown })).toMatchObject({ result: 'analysis', target: '/work/prog' });
  });

  it('区分图片、没有像素的说明、问图、视频帧和音视频信息', () => {
    expect(result('pic.webp', { ...physical('/work/pic.webp') }, true)).toMatchObject({ result: 'image' });
    expect(result('pic.webp', { mediaPath: '/work/pic.webp', fileSize: 77 })).toMatchObject({ target: '/work/pic.webp', result: 'unknown' });
    expect(result('pic.webp?q=private-question', { resolvedPath: '/work/pic.webp', contentType: 'image/webp' }))
      .toEqual({ source: 'file', target: '/work/pic.webp', result: 'answer' });
    expect(result('doc.pdf:page2.png', { ...physical('/temp/screenshot.png'), resolvedPath: '/work/doc.pdf', contentType: 'image/png' }, true))
      .toMatchObject({ target: '/work/doc.pdf', result: 'screenshot', page: 2 });
    expect(result('doc.pdf:page2.png', { resolvedPath: '/work/doc.pdf', contentType: 'image/png' }))
      .toMatchObject({ result: 'imageInfo' });
    const video = { resolvedPath: '/work/clip.mp4', contentType: 'video/mp4' };
    expect(result('clip.mp4:0', video, true)).toMatchObject({ result: 'frame', frame: 0, target: '/work/clip.mp4' });
    expect(result('clip.mp4:0:05', video, true)).toMatchObject({ result: 'frame', timestamp: '0:05' });
    expect(result('clip.mp4:90s', video)).toEqual({ source: 'file', target: '/work/clip.mp4', result: 'video' });
    expect(result('track.webm', { contentType: 'audio/webm', resolvedPath: '/work/track.webm' }).result).toBe('audio');
  });

  it('只有 SDK 报告的复合目标进批量记录，错误优先且不暴露地址秘密', () => {
    const list = 'docs/a.ts;ssh://name:pw@host:2222/path?q=private';
    expect(readRequest(list, sanitize).target).toBe('docs/a.ts;ssh://host:2222/path');
    const details = { displayReadTargets: ['docs/a.ts', 'ssh://name:pw@host:2222/path?q=private'] };
    expect(result(list, details, true)).toEqual({ source: 'batch', result: 'batch', targets: ['docs/a.ts', 'ssh://host:2222/path'] });
    expect(classifyRead(list, details, true, true, true, sanitize).result).toBe('error');
    expect(classifyRead(undefined, undefined, false, false, true, sanitize)).toMatchObject({ result: 'error', target: undefined });
  });
});

describe('Read 文本脱敏', () => {
  it('去掉回显的 SQL 键、URL 凭据和携带私密值的过滤选择器，不破坏正常代码', () => {
    const code = 'const name = flag ? 1 : 2; const x = /h?e/; C:\\profile; report:phase';
    const text = [code, '[链接](https://name:pw@[fd00::1]:8080/a?x=private#part)',
      '读取 `ds.sqlite:people:private-key`', '读取 `data.json?q=.private`', '连接 urn:project:item?x=private'].join('\n');
    expect(cleanReadText(text)).toBe([code, '[链接](https://[fd00::1]:8080/a)',
      '读取 `ds.sqlite`', '读取 `data.json`', '连接 urn:project:item'].join('\n'));
    expect(cleanReadText("SQL 'SELECT * FROM t' 与键 'private record'", 'db.sqlite?q=SELECT%20*%20FROM%20t'))
      .toBe("SQL '[REDACTED]' 与键 'private record'");
    expect(cleanReadText('missing key: private record', 'History:users:private record'))
      .toBe('missing key: [REDACTED]');
    expect(cleanReadText('返回 `History:users:123456` (key 123456)', 'History:users:123456'))
      .toBe('返回 `History` (key [REDACTED])');
    expect(cleanReadText('参见 `config.ts:4` 和 `flag?query:other`', 'config.ts:4'))
      .toBe('参见 `config.ts:4` 和 `flag?query:other`');
    expect(cleanReadText('[结果](https://site.org/data?q=[.private]) 和 `data.json?q=[.private]`'))
      .toBe('[结果](https://site.org/data) 和 `data.json`');
  });
});
